"""The sheet's own server (the Apps Script web app): the balances it computes, for Verify.

The job needs a session to ask. The app passes its own when Sync now is pressed; a run from the
terminal signs in with the PIN and the authenticator secret from the environment. Neither a token, a
PIN nor a secret is ever logged.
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
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID

from py_logging import get_logger

logger = get_logger(__name__)

_TIMEOUT_SECONDS = 60


class BackendError(RuntimeError):
    """The sheet's server could not be asked, or refused. The message is safe to show."""


def totp(secret: str, at: float | None = None) -> str:
    """The 6-digit authenticator code for a base32 secret (RFC 6238: SHA-1, 30 seconds)."""
    text = secret.replace(" ", "").upper()
    key = base64.b32decode(text + "=" * (-len(text) % 8))
    counter = int((time.time() if at is None else at) // 30)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    return f"{(struct.unpack('>I', digest[offset : offset + 4])[0] & 0x7FFFFFFF) % 1_000_000:06d}"


def _call(request: urllib.request.Request) -> dict[str, Any]:
    try:
        with urllib.request.urlopen(request, timeout=_TIMEOUT_SECONDS) as response:
            body = json.loads(response.read().decode("utf-8"), parse_float=Decimal)
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        logger.warning(f"_call: reason={type(error).__name__}")
        raise BackendError("The sheet's server could not be reached for the balance check.") from error
    if not isinstance(body, dict) or not isinstance(body.get("ok"), bool):
        raise BackendError("The sheet's server sent an answer that could not be read.")
    if body["ok"] is not True:
        logger.warning(f"_call: refused={body.get('error')}")
        raise BackendError(f"The sheet's server refused the balance check: {body.get('message') or body.get('error')}")
    return body.get("data") or {}


def sign_in(script_url: str, pin: str, secret: str) -> str:
    """A session token, from the PIN and the current authenticator code."""
    payload = json.dumps({"action": "verify", "pin": pin, "totp": totp(secret), "ip": "local-job", "ua": "ledger-jobs"}).encode("utf-8")
    data = _call(urllib.request.Request(script_url, data=payload, headers={"Content-Type": "text/plain"}, method="POST"))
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
