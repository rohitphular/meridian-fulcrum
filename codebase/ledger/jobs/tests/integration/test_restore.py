"""`make restore` end to end: the job against a real PostgreSQL, and the real Apps Script files serving
an in-memory sheet over loopback (tests/fixtures/sheet-server.cjs). Nothing here reaches the real
sheet, the real backend or a configured database.

The story each test starts from: a sync in October, a second in November that moves the cut-off to
1 August and prunes July, and a third that finds nothing to do. The sheet is then lost.
"""

from __future__ import annotations

import json
from datetime import UTC, date, datetime
from decimal import Decimal

import pytest

from database.tables import TABLES
from sheets.backend import BackendError
from sync.restore import CONFIRM_TEXT, RestoreRefused, restore
from sync.run import run_sync
from tests.support import FakeRates

ALLOWED = "LEDGER_RESTORE_ALLOWED"
NOVEMBER = datetime(2026, 11, 19, 12, 0, tzinfo=UTC)
ALL_DONE = ["done"] * 6
_SET = {"GBP": Decimal("69.12345678"), "INR": Decimal("8001.5")}
# Tables the job counts in PostgreSQL; a restore must leave every one exactly as it was.
COUNTED = (*TABLES, "sync_state", "sync_checks", "reports")


def _rates() -> FakeRates:
    return FakeRates({date(2026, 6, 2): _SET, date(2026, 7, 3): _SET, date(2026, 10, 20): _SET, date(2026, 11, 19): _SET})


def _sync(live, connect):
    return run_sync(live.sources(connect, _rates()))


def _statuses(steps):
    return [step["status"] for step in steps]


def _pruned(live, connect):
    """October, then November: July has left the sheet, and a last sync has nothing to do."""
    assert _statuses(_sync(live, connect)) == ALL_DONE
    live.clock(NOVEMBER)
    steps = _sync(live, connect)
    assert _statuses(steps) == ALL_DONE
    assert "removed from the sheet" in {step["key"]: step["text"] for step in steps}["prune"]
    steps = _sync(live, connect)
    assert _statuses(steps) == ALL_DONE
    assert steps[0]["text"] == "Nothing new to copy"


def _postgres(query):
    """Every row of every table the job keeps, as text: a restore may not change one of them."""
    return {table: query(f"SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')), count(*) FROM {table} t")[0] for table in COUNTED}


def _reports(rows):
    """The reports tab without what a write gives each row anew (its own id and times), payloads parsed,
    by report and period: a report is read by its key, and PostgreSQL keeps no order of the rows."""
    return sorted(((row["report_key"], row["period"], row["generated_at"], json.loads(row["payload"])) for row in rows), key=lambda row: row[:2])


def _same_rows(rows):
    """Rows by id: where two rows were written in the same instant, their order in the tab is not kept."""
    return {row["id"]: row for row in rows}


def _held(live):
    """Every tab that holds rows. A tab the sheet never had is made, with its header row alone, as soon
    as the server looks for it: that is not a row written."""
    return {name: rows for name, rows in live.tabs().items() if rows}


def _restore(live, connect):
    live.property(ALLOWED, "yes")
    return restore(connect, live.backend, "yes", CONFIRM_TEXT)


@pytest.mark.parametrize("drop", [False, True])
def test_a_lost_sheet_comes_back_cell_for_cell_and_the_next_sync_has_nothing_to_do(live, connect, query, drop):
    _pruned(live, connect)
    before, balances, kept = live.tabs(), live.balances(), _postgres(query)
    assert [row for row in before["transactions"] if str(row["occurred_at"]) < "2026-08"] == []
    assert len(before["account_checkpoints"]) == 4 and len(before["reports"]) > 0

    # Emptied under the headers, or gone altogether as in a new spreadsheet.
    live.wipe(drop=drop)
    assert all(rows == [] for rows in live.tabs().values())

    result = _restore(live, connect)
    assert result["cutoff"] == date(2026, 8, 1) and result["skipped"] == []
    after = live.tabs()
    # A tab the sheet never had is made with its header and no rows.
    assert set(after) >= set(before) and all(after[name] == [] for name in set(after) - set(before))
    for table in TABLES:
        # Every cell of every row: the ids, the four times, the amounts, the text.
        assert _same_rows(after[table]) == _same_rows(before.get(table, [])), table
        assert len(after[table]) == len(before.get(table, [])) == result["written"][table], table
    # What has an order of its own comes back in it.
    for table in ("transactions", "transaction_beneficiaries", "accounts", "payees", "account_checkpoints", "categories", "account_types", "currencies", "beneficiaries"):
        assert [row["id"] for row in after[table]] == [row["id"] for row in before[table]], table
    assert _reports(after["reports"]) == _reports(before["reports"])
    assert live.balances() == balances
    # Only read: PostgreSQL is exactly as it was, and the server's switch is off again.
    assert _postgres(query) == kept
    assert live.property(ALLOWED) is None

    steps = _sync(live, connect)
    assert _statuses(steps) == ALL_DONE
    texts = {step["key"]: step["text"] for step in steps}
    assert texts["pull"] == "Nothing new to copy"
    assert "all present in Postgres" in texts["verify"]
    assert texts["prune"] == "Nothing to remove"
    assert live.balances() == balances
    assert {table: _same_rows(live.tabs()[table]) for table in TABLES} == {table: _same_rows(before.get(table, [])) for table in TABLES}


def test_only_the_window_goes_back_and_the_history_stays_in_postgres(live, connect, query):
    _pruned(live, connect)
    live.wipe()
    result = _restore(live, connect)
    tabs = live.tabs()
    assert query("SELECT count(*) FROM transactions WHERE occurred_at < '2026-08-01'")[0][0] > 0
    assert result["written"]["transactions"] == query("SELECT count(*) FROM transactions WHERE occurred_at >= '2026-08-01'")[0][0] < query("SELECT count(*) FROM transactions")[0][0]
    assert all(str(row["occurred_at"]) >= "2026-08-01" for row in tabs["transactions"])
    present = {row["id"] for row in tabs["transactions"]}
    assert all(row["transaction_id"] in present for row in tabs["transaction_beneficiaries"])
    # Each currency keeps its latest rate on or before the cut-off, and nothing older.
    for code in {row["currency_code"] for row in tabs["exchange_rates"]}:
        days = sorted(str(row["rate_on"]) for row in tabs["exchange_rates"] if row["currency_code"] == code)
        assert len([day for day in days if day <= "2026-08-01"]) == 1, code
    assert len(tabs["exchange_rates"]) < query("SELECT count(*) FROM exchange_rates")[0][0]
    assert {str(row["checkpoint_on"]) for row in tabs["account_checkpoints"]} == {"2026-08-01"}
    assert query("SELECT count(DISTINCT checkpoint_on) FROM account_checkpoints")[0][0] == 2


def test_a_sheet_that_was_never_pruned_comes_back_whole(live, connect, query):
    assert _statuses(_sync(live, connect)) == ALL_DONE
    assert _statuses(_sync(live, connect)) == ALL_DONE
    before, balances = live.tabs(), live.balances()
    live.wipe()
    _restore(live, connect)
    after = live.tabs()
    for table in TABLES:
        assert _same_rows(after[table]) == _same_rows(before.get(table, [])), table
    assert live.balances() == balances
    steps = _sync(live, connect)
    assert _statuses(steps) == ALL_DONE and steps[0]["text"] == "Nothing new to copy"


@pytest.mark.parametrize(("switch", "confirm"), [(None, CONFIRM_TEXT), ("no", CONFIRM_TEXT), ("yes", None), ("yes", "restore ledger sheet"), ("yes", "CLEAR ALL LEDGER DATA")])
def test_a_restore_without_the_switch_or_the_words_writes_nothing(live, connect, query, switch, confirm):
    _pruned(live, connect)
    live.wipe()
    live.property(ALLOWED, "yes")
    with pytest.raises(RestoreRefused):
        restore(connect, live.backend, switch, confirm)
    assert all(rows == [] for rows in live.tabs().values())
    assert live.property(ALLOWED) == "yes"


def test_the_sheets_server_refuses_while_its_own_switch_is_off(live, connect, query):
    _pruned(live, connect)
    kept = _postgres(query)
    live.wipe()
    assert live.property(ALLOWED) is None
    with pytest.raises(BackendError, match="switched off"):
        restore(connect, live.backend, "yes", CONFIRM_TEXT)
    live.property(ALLOWED, "YES")
    with pytest.raises(BackendError, match="switched off"):
        restore(connect, live.backend, "yes", CONFIRM_TEXT)
    assert all(rows == [] for rows in live.tabs().values())
    assert _postgres(query) == kept


def test_the_sheets_server_refuses_anyone_without_the_jobs_secret_and_the_app_cannot_ask(live, connect, query):
    _pruned(live, connect)
    live.wipe()
    live.property(ALLOWED, "yes")
    with pytest.raises(BackendError):
        restore(connect, lambda: live.backend("not-the-secret-0123456789abcdef"), "yes", CONFIRM_TEXT)
    # As the signed-in app would send it: a session, the words, and no secret.
    answer = live.post(action="restore_data", confirm=CONFIRM_TEXT, cutoff="", tabs={}, reports=[])
    assert answer["ok"] is False and answer["error"] == "job_only"
    assert all(rows == [] for rows in live.tabs().values())
    assert live.property(ALLOWED) == "yes"


@pytest.mark.parametrize("tab", ["transactions", "payees", "categories", "reports", "account_checkpoints"])
def test_a_restore_never_writes_over_a_tab_that_holds_rows(live, connect, query, tab):
    _pruned(live, connect)
    whole = live.tabs()
    # Everything is lost but one tab.
    live.wipe([name for name in whole if name != tab])
    before = live.tabs()
    assert before[tab] == whole[tab] and len(before[tab]) > 0
    if tab != "reports":
        # Not the rows PostgreSQL holds: one was changed since.
        live.cell(tab, before[tab][0]["id"], "updated_at", "2026-11-19T12:30:00.000Z")
        before = live.tabs()
    else:
        live.cell(tab, before[tab][0]["id"], "generated_at", "2026-11-19T12:30:00.000Z")
        before = live.tabs()
    live.property(ALLOWED, "yes")
    with pytest.raises(BackendError, match=f"these hold rows: {tab}"):
        restore(connect, live.backend, "yes", CONFIRM_TEXT)
    assert _held(live) == {name: rows for name, rows in before.items() if rows}
    # Nothing was written, so the switch is still on for the run that follows the clearing.
    assert live.property(ALLOWED) == "yes"


def test_a_restore_into_a_sheet_in_use_is_refused_whole(live, connect, query):
    _pruned(live, connect)
    assert live.post(action="update_setting", key="home_timezone", value="Asia/Kolkata")["ok"] is True
    before = _held(live)
    live.property(ALLOWED, "yes")
    with pytest.raises(BackendError, match="A restore only fills empty tabs"):
        restore(connect, live.backend, "yes", CONFIRM_TEXT)
    assert _held(live) == before


def test_a_restore_that_stops_part_way_is_finished_by_running_it_again(live, connect, query):
    _pruned(live, connect)
    before, balances = live.tabs(), live.balances()
    live.wipe()
    live.break_write("payees")
    live.property(ALLOWED, "yes")
    with pytest.raises(BackendError):
        restore(connect, live.backend, "yes", CONFIRM_TEXT)
    # The tabs before payees are whole, the rest are still empty, and the switch is still on.
    part = live.tabs()
    assert part["accounts"] != [] and part["payees"] == [] and part["transactions"] == []
    assert live.property(ALLOWED) == "yes"

    result = restore(connect, live.backend, "yes", CONFIRM_TEXT)
    assert "accounts" in result["skipped"] and "payees" in result["written"] and "accounts" not in result["written"]
    after = live.tabs()
    for table in TABLES:
        assert _same_rows(after[table]) == _same_rows(before.get(table, [])), table
    assert live.balances() == balances
    assert live.property(ALLOWED) is None
    steps = _sync(live, connect)
    assert _statuses(steps) == ALL_DONE and steps[0]["text"] == "Nothing new to copy"


def test_a_second_restore_is_refused_because_the_switch_was_used_up(live, connect, query):
    _pruned(live, connect)
    live.wipe()
    _restore(live, connect)
    before = live.tabs()
    with pytest.raises(BackendError, match="switched off"):
        restore(connect, live.backend, "yes", CONFIRM_TEXT)
    assert live.tabs() == before


def test_with_nothing_in_postgres_nothing_is_written(live, connect, query):
    live.wipe()
    live.property(ALLOWED, "yes")
    with pytest.raises(RestoreRefused, match="Postgres holds no rows"):
        restore(connect, live.backend, "yes", CONFIRM_TEXT)
    assert all(rows == [] for rows in live.tabs().values())
    assert live.property(ALLOWED) == "yes"
