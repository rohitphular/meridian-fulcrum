"""The local API over real HTTP on 127.0.0.1 (a free port), with PostgreSQL real and the sheet faked."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from collections.abc import Iterator
from typing import Any

import pytest

from api.server import make_server
from api.service import SyncService
from tests.support import BEFORE_ANY_CUTOFF, FakeBackend, no_rates

ORIGIN = "http://localhost:8001"


def _service(connect, sheet, balances) -> SyncService:
    """The service over the fixture: `balances(token)` is all the sheet's server is asked for."""
    return SyncService(connect, sheet, lambda token: FakeBackend(lambda: balances(token)), no_rates, lambda: BEFORE_ANY_CUTOFF)


class _Api:
    def __init__(self, service: SyncService) -> None:
        self.server = make_server(service, (ORIGIN, "http://127.0.0.1:8001"), "127.0.0.1", 0)
        self.address = self.server.server_address
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def call(self, method: str, path: str, body: dict[str, Any] | None = None, origin: str | None = ORIGIN, host: str | None = None) -> tuple[int, dict[str, Any], dict[str, str]]:
        headers = {"Content-Type": "text/plain"}
        if origin is not None:
            headers["Origin"] = origin
        if host is not None:
            headers["Host"] = host
        request = urllib.request.Request(f"http://127.0.0.1:{self.address[1]}{path}", data=None if body is None else json.dumps(body).encode(), headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                text = response.read().decode()
                return response.status, json.loads(text) if text else {}, dict(response.headers)
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read().decode()), dict(error.headers)

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)


@pytest.fixture
def api_for() -> Iterator[Any]:
    started: list[_Api] = []

    def start(service: SyncService) -> _Api:
        started.append(_Api(service))
        return started[-1]

    yield start
    for api in started:
        api.close()


def test_it_listens_on_this_machine_only(connect, ledger, api_for):
    api = api_for(_service(connect, lambda: ledger.sheet("base"), lambda token: ledger.balances("base")))
    assert api.address[0] == "127.0.0.1"


def test_status_then_sync_then_status_then_a_second_sync_that_finds_nothing(connect, ledger, api_for):
    tokens = []

    def balances(token):
        tokens.append(token)
        return ledger.balances("base")

    api = api_for(_service(connect, lambda: ledger.sheet("base"), balances))
    status, body, headers = api.call("GET", "/status")
    assert (status, body["ok"], headers["Access-Control-Allow-Origin"], headers["Cache-Control"]) == (200, True, ORIGIN, "no-store")
    assert body["data"]["rows"] == [{"label": "In Postgres", "text": "0"}, {"label": "Waiting to sync", "text": "7 transactions and 150 other rows"}, {"label": "Last synced", "text": "Never"}]
    assert body["data"]["sync"] == {"running": False, "runs": 0, "steps": [], "message": ""}
    waiting = {entry["table_name"]: (entry["rows"], entry["waiting"], entry["last_pulled_at"]) for entry in body["data"]["tables"]}
    assert waiting["transactions"] == (0, 7, None) and waiting["categories"] == (0, 66, None) and len(waiting) == 17

    status, body, _ = api.call("POST", "/sync", {"token": "the-apps-session"})
    assert (status, body["ok"], body["data"]["passed"], body["data"]["message"]) == (200, True, True, "Sync finished. Every step succeeded.")
    assert [(step["key"], step["name"], step["status"]) for step in body["data"]["steps"]] == [
        ("pull", "Pull", "done"),
        ("verify", "Verify", "done"),
        ("rates", "Rates", "done"),
        ("checkpoint", "Checkpoint", "done"),
        ("prune", "Prune", "done"),
        ("reports", "Reports", "done"),
    ]
    assert body["data"]["steps"][0]["text"] == "157 changed rows copied to Postgres (7 transactions)"
    assert tokens == ["the-apps-session"]

    _, body, _ = api.call("GET", "/status")
    rows = {row["label"]: row["text"] for row in body["data"]["rows"]}
    assert (rows["In Postgres"], rows["Waiting to sync"]) == ("7", "Nothing") and rows["Last synced"] != "Never"
    assert [step["status"] for step in body["data"]["sync"]["steps"]] == ["done"] * 6 and body["data"]["sync"]["message"] == "Sync finished. Every step succeeded."
    # The checkpoints tab is empty until a cut-off is set, so it alone has no last pull.
    assert all(entry["waiting"] == 0 and (entry["last_pulled_at"] is not None or entry["table_name"] == "account_checkpoints") for entry in body["data"]["tables"])

    _, body, _ = api.call("POST", "/sync", {"token": "the-apps-session"})
    assert [step["text"] for step in body["data"]["steps"]][0] == "Nothing new to copy" and body["data"]["passed"] is True

    assert rows["Balance check"] == "Sheet and Postgres agree on every account"
    # No checkpoint yet: every month is still in the sheet, so none is offered as held in Postgres.
    assert api.call("GET", "/months")[1] == {"ok": True, "data": {"months": ["2026-11"], "cutoff": None, "older": []}}


def test_rows_changed_in_the_sheet_since_the_last_pull_are_waiting(connect, ledger, api_for):
    name = {"now": "base"}
    api = api_for(_service(connect, lambda: ledger.sheet(name["now"]), lambda token: ledger.balances(name["now"])))
    api.call("POST", "/sync", {})
    name["now"] = "deleted"
    rows = {row["label"]: row["text"] for row in api.call("GET", "/status")[1]["data"]["rows"]}
    assert rows["Waiting to sync"] == "2 transactions"
    # In Postgres counts what is not deleted; the deleted one has not arrived yet.
    assert rows["In Postgres"] == "7"
    assert api.call("POST", "/sync", {})[1]["data"]["steps"][0]["text"] == "2 changed rows copied to Postgres (2 transactions)"
    assert {row["label"]: row["text"] for row in api.call("GET", "/status")[1]["data"]["rows"]}["In Postgres"] == "6"


def test_a_second_sync_while_one_runs_is_answered_sync_running(connect, ledger, api_for):
    reading, release = threading.Event(), threading.Event()

    def slow_sheet():
        reading.set()
        assert release.wait(timeout=30)
        return ledger.sheet("base")

    api = api_for(_service(connect, slow_sheet, lambda token: ledger.balances("base")))
    first: dict[str, Any] = {}
    thread = threading.Thread(target=lambda: first.update(answer=api.call("POST", "/sync", {})))
    thread.start()
    try:
        assert reading.wait(timeout=30)
        status, body, _ = api.call("POST", "/sync", {})
        assert (status, body) == (200, {"ok": False, "error": "sync_running", "message": "A sync is already running. Wait for it to finish."})
        # While it runs, status shows the steps so far and reads neither the sheet nor the database.
        _, body, _ = api.call("GET", "/status")
        assert body["data"]["sync"]["running"] is True and body["data"]["rows"] == []
        # The run is counted as soon as it starts; a call refused because one is running is not a run.
        assert body["data"]["sync"]["runs"] == 1
        assert [(step["name"], step["status"], step["text"]) for step in body["data"]["sync"]["steps"]] == [("Pull", "running", "Running\u2026")] + [
            (name, "waiting", "Waiting") for name in ("Verify", "Rates", "Checkpoint", "Prune", "Reports")
        ]
    finally:
        release.set()
        thread.join(timeout=60)
    assert first["answer"][1]["data"]["passed"] is True
    # The lock is free again.
    assert api.call("POST", "/sync", {})[1]["ok"] is True
    assert api.call("GET", "/status")[1]["data"]["sync"]["runs"] == 2


def test_a_request_from_another_origin_is_refused(connect, ledger, api_for):
    reads = []

    def sheet():
        reads.append(1)
        return ledger.sheet("base")

    api = api_for(_service(connect, sheet, lambda token: ledger.balances("base")))
    for method, path in (("GET", "/status"), ("POST", "/sync"), ("GET", "/months"), ("OPTIONS", "/sync")):
        for origin in ("https://rohitphular.github.io", "http://localhost:8002", "null", None):
            status, body, headers = api.call(method, path, {} if method == "POST" else None, origin=origin)
            assert (status, body["error"]) == (403, "origin_refused"), (method, path, origin)
            assert "Access-Control-Allow-Origin" not in headers
    # The right origin, but the request was addressed to another name (a page pointing its own hostname here).
    assert api.call("GET", "/status", host="evil.example:8003")[0] == 403
    assert reads == []
    # The app's own origins are answered, and a preflight too.
    assert api.call("GET", "/status", origin="http://127.0.0.1:8001")[0] == 200
    status, _, headers = api.call("OPTIONS", "/sync")
    assert (status, headers["Access-Control-Allow-Origin"], headers["Access-Control-Allow-Methods"]) == (204, ORIGIN, "GET, POST, OPTIONS")


def test_an_unknown_address_and_an_oversized_body_are_refused(connect, ledger, api_for):
    api = api_for(_service(connect, lambda: ledger.sheet("base"), lambda token: ledger.balances("base")))
    assert api.call("GET", "/.env")[0] == 404
    assert api.call("POST", "/sync", {"token": "x" * 5000})[0] == 413


def test_a_refused_balance_check_fails_verify_with_the_servers_sentence(connect, ledger, api_for):
    from sheets.backend import BackendError

    def refuse(token):
        raise BackendError("The sheet's server refused the balance check: You are no longer signed in. Unlock again.")

    api = api_for(_service(connect, lambda: ledger.sheet("base"), refuse))
    body = api.call("POST", "/sync", {})[1]
    assert (body["ok"], body["data"]["passed"], body["data"]["message"]) == (True, False, "Sync stopped at Verify. Nothing after it was run.")
    assert [(step["status"], step["text"]) for step in body["data"]["steps"]][1] == ("failed", "The sheet's server refused the balance check: You are no longer signed in. Unlock again.")


def test_a_method_the_job_does_not_answer_is_refused_in_the_apps_own_shape(connect, ledger, api_for):
    """PUT, DELETE and PATCH used to get the HTTP library's HTML error page, which the app cannot read."""
    api = api_for(_service(connect, lambda: ledger.sheet("base"), lambda token: ledger.balances("base")))
    for method in ("PUT", "DELETE", "PATCH"):
        status, body, headers = api.call(method, "/sync", {})
        assert (status, body) == (405, {"ok": False, "error": "method_not_allowed", "message": "The local job answers GET and POST only."}), method
        assert headers["Content-Type"].startswith("application/json")
    # Nothing ran.
    assert api.call("GET", "/status")[1]["data"]["sync"]["runs"] == 0


def test_a_run_that_stopped_is_not_the_last_sync_and_the_card_says_where_it_stopped(connect, ledger, api_for, query):
    """Last synced used to be the time of the last pull, so a run that pulled and then failed Verify
    read as a sync that had just happened."""
    from sheets.backend import BackendError

    state = {"refuse": False}

    def balances(token):
        if state["refuse"]:
            raise BackendError("The sheet's server could not be reached.")
        return ledger.balances("base")

    api = api_for(_service(connect, lambda: ledger.sheet("base"), balances))

    def rows():
        return {row["label"]: row for row in api.call("GET", "/status")[1]["data"]["rows"]}

    assert api.call("POST", "/sync", {})[1]["data"]["passed"] is True
    good = rows()
    assert "Last attempt" not in good and good["Last synced"]["text"] != "Never"
    completed = query("SELECT checked_at FROM sync_checks WHERE check_key = 'run_completed'")[0][0]

    state["refuse"] = True
    assert api.call("POST", "/sync", {})[1]["data"]["passed"] is False
    stopped = rows()
    assert stopped["Last synced"] == good["Last synced"], "a run that stopped did not sync"
    assert query("SELECT checked_at FROM sync_checks WHERE check_key = 'run_completed'")[0][0] == completed
    assert stopped["Last attempt"]["tone"] == "neg"
    assert stopped["Last attempt"]["text"].startswith("Stopped at Verify, ") and stopped["Last attempt"]["text"].endswith(". Nothing after that step was run.")

    # A run that was cut short (the job closed mid-run) left only its start behind.
    query("UPDATE sync_checks SET checked_at = now() + interval '1 minute' WHERE check_key = 'run_started'")
    assert rows()["Last attempt"]["text"].endswith(" and did not finish. Sync again.")

    state["refuse"] = False
    assert api.call("POST", "/sync", {})[1]["data"]["passed"] is True
    assert "Last attempt" not in rows()


def test_a_database_from_before_runs_were_recorded_shows_its_last_pull_as_the_last_sync(connect, ledger, api_for, query):
    api = api_for(_service(connect, lambda: ledger.sheet("base"), lambda token: ledger.balances("base")))
    assert api.call("POST", "/sync", {})[1]["data"]["passed"] is True
    query("DELETE FROM sync_checks WHERE check_key IN ('run_started', 'run_completed', 'run_failed')")
    rows = {row["label"]: row["text"] for row in api.call("GET", "/status")[1]["data"]["rows"]}
    assert rows["Last synced"] != "Never" and "Last attempt" not in rows
