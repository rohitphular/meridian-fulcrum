from datetime import UTC, datetime

from api.server import allowed, route
from api.service import SyncService, moment_text, waiting_text
from database.tables import TABLES
from sync.pull import latest, payee_merges, pull_text
from sync.run import STEPS, Sources, blank_steps, run_sync, summary
from sync.verify import VerifyFailure
from tests.support import no_rates

ORIGINS = ("http://localhost:8001", "http://127.0.0.1:8001")


def _counts(**given):
    return {table: given.get(table, 0) for table in TABLES}


def test_a_chain_of_payee_merges_ends_at_the_payee_that_was_kept():
    payees = [{"id": "a", "merged_into_id": "b"}, {"id": "b", "merged_into_id": "c"}, {"id": "c", "merged_into_id": None}, {"id": "d", "merged_into_id": None}]
    assert payee_merges(payees) == {"a": "c", "b": "c"}
    # A loop (only possible by hand in the sheet) repoints nothing instead of spinning.
    assert payee_merges([{"id": "a", "merged_into_id": "b"}, {"id": "b", "merged_into_id": "a"}]) == {}


def test_the_cursor_moves_to_the_latest_change_seen_and_never_back():
    early, late = datetime(2026, 11, 1, tzinfo=UTC), datetime(2026, 11, 2, tzinfo=UTC)
    assert latest([{"updated_at": early}, {"updated_at": late}], None) == late
    assert latest([{"updated_at": early}], late) == late
    assert latest([], late) == late and latest([], None) is None


def test_the_words_for_what_moved_and_what_is_waiting():
    assert pull_text(_counts()) == "Nothing new to copy"
    assert pull_text(_counts(transactions=1)) == "1 changed row copied to Postgres (1 transaction)"
    assert pull_text(_counts(transactions=2, payees=1, categories=1200)) == "1,203 changed rows copied to Postgres (2 transactions)"
    assert waiting_text(_counts()) == "Nothing"
    assert waiting_text(_counts(transactions=2)) == "2 transactions"
    assert waiting_text(_counts(transactions=1, payees=2)) == "1 transaction and 2 other rows"
    assert waiting_text(_counts(payees=1)) == "1 row"
    assert moment_text(None) == "Never"
    assert moment_text(datetime(2026, 12, 22, 10, 4, tzinfo=UTC).astimezone()).endswith("Dec 2026, " + datetime(2026, 12, 22, 10, 4, tzinfo=UTC).astimezone().strftime("%H:%M"))


def test_a_difference_names_the_table_the_id_and_both_values():
    failure = VerifyFailure("transactions", "abc", "updated_at", "2026-11-19T12:00:11.000+00:00", "missing")
    assert str(failure) == "transactions abc: updated_at is 2026-11-19T12:00:11.000+00:00 in the sheet and missing in Postgres"
    # A balance that differs names the account as the owner knows it, and by its id.
    assert str(VerifyFailure("accounts", "abc", "the balance", "1.00", "2.00", "Blue Card")) == "Blue Card (accounts abc): the balance is 1.00 in the sheet and 2.00 in Postgres"
    assert str(VerifyFailure("budgets", "", "the number of rows", 2, 1)) == "budgets: the number of rows is 2 in the sheet and 1 in Postgres"


def test_a_step_that_fails_stops_the_run_and_the_next_step_is_not_run():
    seen = []

    def refuse():
        raise ConnectionError("password=hunter2 host=10.0.0.1")

    steps = run_sync(Sources(connect=refuse, sheet=lambda: None, backend=lambda: None, rates=no_rates), seen.append)
    assert [step["name"] for step in steps] == ["Pull", "Verify", "Rates", "Checkpoint", "Prune", "Reports"] == [name for _, name in STEPS]
    assert [step["status"] for step in steps] == ["failed"] + ["not_run"] * 5
    # What went wrong inside is never shown: an error's own text can hold anything.
    assert steps[0]["text"] == "It could not be completed, and nothing was changed. The job's log has the reason." and steps[1]["text"] == "Not run"
    assert [[step["status"] for step in snapshot] for snapshot in seen][:2] == [["running"] + ["waiting"] * 5, ["failed"] + ["waiting"] * 5]
    assert [step["status"] for step in seen[-1]] == ["failed"] + ["not_run"] * 5
    assert summary(steps) == "Sync stopped at Pull. Nothing after it was run."
    assert [step["status"] for step in blank_steps()] == ["waiting"] * 6


def test_only_the_local_app_addressing_this_machine_is_answered():
    assert allowed("http://localhost:8001", "127.0.0.1:8003", ORIGINS, 8003) is True
    assert allowed("http://127.0.0.1:8001", "localhost:8003", ORIGINS, 8003) is True
    for origin, host in (
        (None, "127.0.0.1:8003"),
        ("null", "127.0.0.1:8003"),
        ("https://rohitphular.github.io", "127.0.0.1:8003"),
        ("http://localhost:9999", "127.0.0.1:8003"),
        ("http://localhost:8001", "evil.example:8003"),
        ("http://localhost:8001", None),
    ):
        assert allowed(origin, host, ORIGINS, 8003) is False, (origin, host)


class _Service:
    def __init__(self):
        self.tokens = []

    def status(self):
        return {"ok": True, "data": "status"}

    def months(self):
        return {"ok": True, "data": "months"}

    def sync(self, token):
        self.tokens.append(token)
        return {"ok": True, "data": "sync"}

    def view_home(self, month):
        return {"ok": True, "data": ("home", month)}

    def view_transactions(self, params):
        return {"ok": True, "data": ("transactions", params)}


def test_the_addresses_and_nothing_else():
    service = _Service()
    assert route(service, "GET", "/status", b"") == (200, {"ok": True, "data": "status"})
    assert route(service, "GET", "/months?x=1", b"") == (200, {"ok": True, "data": "months"})
    assert route(service, "POST", "/sync", b'{"token": "abc"}') == (200, {"ok": True, "data": "sync"})
    assert route(service, "POST", "/sync", b"") == (200, {"ok": True, "data": "sync"})
    assert route(service, "POST", "/sync", b'{"token": 5}')[1]["ok"] is True
    assert service.tokens == ["abc", "", ""]
    assert route(service, "POST", "/sync", b"{not json")[1]["error"] == "invalid_json"
    assert route(service, "GET", "/view/home?month=2026-07", b"")[1]["data"] == ("home", "2026-07")
    assert route(service, "GET", "/view/home", b"")[1]["data"] == ("home", "")
    assert route(service, "GET", "/view/transactions?month=2026-07&q=corner%20shop&kind=", b"")[1]["data"] == ("transactions", {"month": "2026-07", "q": "corner shop", "kind": ""})
    for method, path in (("GET", "/sync"), ("POST", "/status"), ("GET", "/"), ("GET", "/.env"), ("DELETE", "/status"), ("POST", "/view/home"), ("GET", "/view"), ("GET", "/view/accounts")):
        status, body = route(service, method, path, b"")
        assert (status, body["ok"], body["error"]) == (404, False, "unknown_action")


def test_status_says_so_when_postgres_cannot_be_reached_without_passing_on_why():
    def refuse():
        raise ConnectionError("password=hunter2")

    answer = SyncService(refuse, lambda: None, lambda token: None, no_rates).status()
    assert answer == {"ok": False, "error": "database_unavailable", "message": "Postgres could not be reached. Start it, check its settings, then try again."}
    assert SyncService(refuse, lambda: None, lambda token: None, no_rates).months()["error"] == "database_unavailable"
    assert SyncService(refuse, lambda: None, lambda token: None, no_rates).view_home("2026-07")["error"] == "database_unavailable"
    # A month that is not a month is refused before PostgreSQL is asked.
    assert SyncService(refuse, lambda: None, lambda token: None, no_rates).view_transactions({"month": "July"})["error"] == "invalid_month"
