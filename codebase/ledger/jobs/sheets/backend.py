"""The sheet's own server (the Apps Script web app): the balances it computes, for Verify, and the four
things only this job may ask of it: add missing rates, replace the checkpoints, prune the sheet, replace
the reports. `make reset` also asks it, once, to clear the data (reset_data), and `make restore` to
fill an empty sheet from PostgreSQL (restore_data).

The job needs a session to ask. The app passes its own when Sync now is pressed; a run from the
terminal signs in with the PIN and the authenticator secret from the environment. The four writes
also carry the job's own secret, which the app never has. Neither a token, a PIN nor a secret is ever
logged, and each travels only in a request body, never in an address, except the session on a read,
exactly as the app sends it.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID

from py_logging import get_logger

logger = get_logger(__name__)

_TIMEOUT_SECONDS = 60
# A prune deletes rows one run at a time; Apps Script allows a request six minutes.
_WRITE_TIMEOUT_SECONDS = 360


class BackendError(RuntimeError):
    """The sheet's server could not be asked, or refused. The message is safe to show.

    `refused` is True when the server answered and said no: nothing was done. When it is False the
    request may or may not have been carried out: no answer came back, or not one that could be read."""

    def __init__(self, message: str, refused: bool = False) -> None:
        super().__init__(message)
        self.refused = refused


def totp(secret: str, at: float | None = None) -> str:
    """The 6-digit authenticator code for a base32 secret (RFC 6238: SHA-1, 30 seconds)."""
    text = secret.replace(" ", "").upper()
    key = base64.b32decode(text + "=" * (-len(text) % 8))
    counter = int((time.time() if at is None else at) // 30)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    return f"{(struct.unpack('>I', digest[offset : offset + 4])[0] & 0x7FFFFFFF) % 1_000_000:06d}"


def _call(request: urllib.request.Request, what: str = "the balance check", timeout: int = _TIMEOUT_SECONDS) -> dict[str, Any]:
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = json.loads(response.read().decode("utf-8"), parse_float=Decimal)
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        logger.warning(f"_call: reason={type(error).__name__}")
        raise BackendError(f"The sheet's server could not be reached for {what}.") from error
    if not isinstance(body, dict) or not isinstance(body.get("ok"), bool):
        raise BackendError("The sheet's server sent an answer that could not be read.")
    if body["ok"] is not True:
        logger.warning(f"_call: refused={body.get('error')}")
        raise BackendError(f"The sheet's server refused {what}: {body.get('message') or body.get('error')}", refused=True)
    return body.get("data") or {}


def _post(script_url: str, fields: dict[str, Any], what: str, timeout: int = _TIMEOUT_SECONDS) -> dict[str, Any]:
    payload = json.dumps(fields).encode("utf-8")
    return _call(urllib.request.Request(script_url, data=payload, headers={"Content-Type": "text/plain"}, method="POST"), what, timeout)


def sign_in(script_url: str, pin: str, secret: str) -> str:
    """A session token, from the PIN and the current authenticator code.

    No address is sent, here or with any write: the server's audit log then has no row for the job,
    so nobody can lock the job out by failing sign-ins under a name it would share."""
    data = _post(script_url, {"action": "verify", "pin": pin, "totp": totp(secret), "ua": "ledger-jobs"}, "the sign-in")
    token = data.get("token")
    if not isinstance(token, str) or token == "":
        raise BackendError("The sheet's server sent an answer that could not be read.")
    logger.info("sign_in: ok=true")
    return token


def parse_balances(data: dict[str, Any]) -> dict[str, Decimal]:
    """check_balances' answer as {account id: balance}. Balances arrive as exact decimal text."""
    balances: dict[str, Decimal] = {}
    try:
        for entry in data["balances"]:
            if not isinstance(entry["balance"], str):
                raise TypeError("balance_not_text")
            balances[str(UUID(entry["account_id"]))] = Decimal(entry["balance"])
    except (KeyError, TypeError, ValueError, InvalidOperation) as error:
        raise BackendError("The sheet's server sent balances that could not be read.") from error
    return balances


def check_balances(script_url: str, token: str) -> dict[str, Decimal]:
    """Every account's balance as the sheet works it out."""
    query = urllib.parse.urlencode({"action": "check_balances", "token": token})
    balances = parse_balances(_call(urllib.request.Request(f"{script_url}?{query}", method="GET")))
    logger.info(f"check_balances: accounts={len(balances)}")
    return balances


def stamp_text(moment: Any) -> str:
    """An instant as the sheet writes one: UTC, ISO 8601, milliseconds, Z."""
    moment = moment.astimezone(UTC)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"


class SheetBackend:
    """One run's conversation with the sheet's server. `token` is asked for once, when first needed: the
    session the app sent, or a sign-in from the terminal."""

    def __init__(self, script_url: str, token: Callable[[], str], job_secret: str) -> None:
        self._url, self._token_source, self._secret = script_url, token, job_secret
        self._token: str | None = None

    def _session(self) -> str:
        if self._token is None:
            self._token = self._token_source()
        return self._token

    def _write(self, action: str, fields: dict[str, Any], what: str) -> dict[str, Any]:
        return _post(self._url, {"action": action, "token": self._session(), "job_secret": self._secret, "ua": "ledger-jobs", **fields}, what, _WRITE_TIMEOUT_SECONDS)

    def check_balances(self) -> dict[str, Decimal]:
        return check_balances(self._url, self._session())

    def write_rates(self, sets: dict[date, dict[str, Decimal]]) -> list[date]:
        """Add whole rate sets for days the sheet has none for. Returns the days it added."""
        body = [{"rate_on": day.isoformat(), "rates": {code: format(rate, "f") for code, rate in rates.items()}} for day, rates in sorted(sets.items())]
        data = self._write("write_rates", {"sets": body}, "the missing rates")
        try:
            added = [date.fromisoformat(day) for day in data["added"]]
        except (KeyError, TypeError, ValueError) as error:
            raise BackendError("The sheet's server sent an answer that could not be read.") from error
        logger.info(f"write_rates: asked={len(body)} added={len(added)}")
        return added

    def write_checkpoints(self, checkpoint_on: date, balances: dict[str, Decimal]) -> None:
        """Replace every checkpoint row. The server refuses unless no balance changes."""
        rows = [{"account_id": account, "balance": f"{balance:.2f}"} for account, balance in balances.items()]
        self._write("write_checkpoints", {"checkpoint_on": checkpoint_on.isoformat(), "checkpoints": rows}, "the checkpoints")
        logger.info(f"write_checkpoints: checkpoint_on={checkpoint_on.isoformat()} accounts={len(rows)}")

    def prune_before(self, cutoff: date, proven: dict[str, dict[str, Any]]) -> dict[str, int]:
        """Remove the sheet's rows before the cut-off. `proven` is {tab: {id: (updated_at, {column:
        text})}}: each row as PostgreSQL holds it, which the server compares with the row it has.
        Returns rows removed per tab."""
        rows = {tab: {row_id: {"updated_at": stamp_text(moment), "values": values} for row_id, (moment, values) in held.items()} for tab, held in proven.items()}
        data = self._write("prune_before", {"cutoff": cutoff.isoformat(), "rows": rows}, "the prune")
        try:
            removed = {tab: int(count) for tab, count in data["removed"].items()}
            removed["live_transactions"] = int(data["live_transactions"])
        except (KeyError, TypeError, ValueError, AttributeError) as error:
            raise BackendError("The sheet's server sent an answer that could not be read.") from error
        logger.info(f"prune_before: cutoff={cutoff.isoformat()} " + " ".join(f"{tab}={count}" for tab, count in removed.items()))
        return removed

    def write_reports(self, generated_at: datetime, rows: list[tuple[str, str, dict[str, Any]]]) -> int:
        """Replace every report row with `rows` (report_key, period, payload), all stamped `generated_at`.
        Returns how many rows the sheet now holds."""
        body = [{"report_key": key, "period": period, "payload": payload} for key, period, payload in rows]
        data = self._write("write_reports", {"generated_at": stamp_text(generated_at), "reports": body}, "the reports")
        try:
            written = int(data["written"])
        except (KeyError, TypeError, ValueError) as error:
            raise BackendError("The sheet's server sent an answer that could not be read.") from error
        logger.info(f"write_reports: sent={len(body)} written={written}")
        return written

    def write_archive(self, rows: list[list[str]]) -> int:
        """Replace the older transactions the search over all months reads (reports/archive.py). Returns how many were taken."""
        data = self._write("write_archive", {"rows": rows}, "the older transactions")
        try:
            written = int(data["written"])
        except (KeyError, TypeError, ValueError) as error:
            raise BackendError("The sheet's server sent an answer that could not be read.") from error
        logger.info(f"write_archive: sent={len(rows)} written={written}")
        return written

    def reset_data(self, confirm: str, reset_id: str = "") -> dict[str, int]:
        """Clear the sheet's data tabs and put its lists back to the seed (sync/reset.py). The server
        refuses unless its own switch is on. Returns the rows removed per tab.

        `reset_id` names this reset: asked again with the same id after it was done, the server answers
        that it was (no rows, nothing touched) instead of refusing."""
        data = self._write("reset_data", {"confirm": confirm, "reset_id": reset_id}, "the reset")
        try:
            emptied = {str(tab): int(count) for tab, count in data["emptied"].items()}
        except (KeyError, TypeError, ValueError, AttributeError) as error:
            raise BackendError("The sheet's server sent an answer that could not be read.") from error
        logger.info(f"reset_data: tabs={len(emptied)} rows={sum(emptied.values())}")
        return emptied

    def check_reset(self) -> tuple[str, str]:
        """The mark a factory reset leaves for this job: (its id, its state), or ("", "") when there is none."""
        query = urllib.parse.urlencode({"action": "check_reset", "token": self._session()})
        data = _call(urllib.request.Request(f"{self._url}?{query}", method="GET"), "the reset check")
        reset_id, state = data.get("id"), data.get("state")
        if not isinstance(reset_id, str) or not isinstance(state, str):
            raise BackendError("The sheet's server sent an answer that could not be read.")
        return reset_id, state

    def finish_reset(self, reset_id: str) -> None:
        """Say that the database is empty, so the server takes that reset's mark away."""
        data = self._write("finish_reset", {"reset_id": reset_id}, "the end of the reset")
        logger.info(f"finish_reset: finished={data.get('finished') is True}")

    def restore_data(self, confirm: str, cutoff: date | None, tabs: dict[str, dict[str, Any]], reports: list[tuple[str, str, datetime, dict[str, Any]]]) -> dict[str, Any]:
        """Fill the sheet's empty tabs with the rows PostgreSQL holds (sync/restore.py). `tabs` is {tab:
        {"columns": [name], "rows": [[cell]]}}; `reports` are (report_key, period, generated_at,
        payload). The server refuses unless its own switch is on and every tab is empty under its
        header, or already holds exactly these rows. Returns {"written": rows per tab, "skipped": tabs}."""
        fields = {
            "confirm": confirm,
            "cutoff": "" if cutoff is None else cutoff.isoformat(),
            "tabs": tabs,
            "reports": [{"report_key": key, "period": period, "payload": payload} for key, period, _, payload in reports],
            "reports_generated_at": stamp_text(max(generated for _, _, generated, _ in reports)) if reports else "",
        }
        data = self._write("restore_data", fields, "the restore")
        try:
            written = {str(name): int(count) for name, count in data["written"].items()}
            skipped = [str(name) for name in data["skipped"]]
        except (KeyError, TypeError, ValueError, AttributeError) as error:
            raise BackendError("The sheet's server sent an answer that could not be read.") from error
        logger.info(f"restore_data: tabs={len(written)} rows={sum(written.values())} skipped={len(skipped)}")
        return {"written": written, "skipped": skipped}
