"""Goals (0.33), the whole way round: the real Apps Script files record a goal in the stand-in sheet, the
job copies it to a real PostgreSQL (migration 0009) and checks it, an edit and a close arrive as the same
row made newer, a restore puts the tab back cell for cell, and a reset clears it on both sides. Nothing
here reaches the real sheet, backend or database.
"""

from __future__ import annotations

import importlib.util
from datetime import date
from decimal import Decimal
from pathlib import Path

from database.rules import needs
from database.tables import ACCOUNTS, TABLES, columns
from sync.reset import CONFIRM_TEXT as RESET_WORDS
from sync.reset import EMPTIED, reset
from sync.restore import CONFIRM_TEXT as RESTORE_WORDS
from sync.restore import restore
from sync.run import run_sync
from tests.support import FakeRates

TABLE = "goals"
ALL_DONE = ["done"] * 6
_SET = {"GBP": Decimal("69.12345678"), "INR": Decimal("8001.5")}
REQUEST = "7c1f8d2b-3a5e-4d9f-8b62-1d3e4f5a6b7c"
MIGRATION = Path(__file__).resolve().parents[2] / "migrations" / "0009_create_goals.py"
HELD = "SELECT id::text, name, kind, account_id::text, target_amount, start_amount, target_on::text, currency_code, closed_on::text, outcome, request_id::text, deleted_at FROM goals ORDER BY name"


def _sync(live, connect):
    rates = FakeRates({date(2026, 6, 2): _SET, date(2026, 7, 3): _SET, date(2026, 10, 20): _SET})
    return [step["status"] for step in run_sync(live.sources(connect, rates))]


def _save_up(live, **more):
    return live.post(action="create_goal", name="Diwali trip", kind="save", account_id=live.ids["rupees"], target_amount="250000", start_amount="35200", target_on="2027-10-15", **more)


def _goals(live) -> list[dict]:
    answer = live.get(action="view_goals")
    assert answer["ok"] is True, answer
    return answer["data"]["goals"]


def _stamp(live, goal_id: str) -> str:
    return next(goal["updated_at"] for goal in _goals(live) if goal["id"] == goal_id)


def test_the_job_knows_the_tab_its_columns_and_where_it_comes_in_a_pull():
    assert TABLES[TABLE] == {
        "name": "text",
        "kind": "text",
        "account_id": "uuid",
        "target_amount": "money",
        "start_amount": "money",
        "target_on": "date",
        "currency_code": "text",
        "closed_on": "date",
        "outcome": "text",
        "request_id": "uuid",
    }
    assert [list(columns(TABLE))[0], *list(columns(TABLE))[-3:]] == ["id", "created_at", "updated_at", "deleted_at"]
    assert list(columns(TABLE))[1:-3] == list(TABLES[TABLE])
    # A row names an account and a currency: both are pulled before it.
    order = list(TABLES)
    assert order.index(ACCOUNTS) < order.index(TABLE) and order.index("currencies") < order.index(TABLE)
    assert order.index("reconciliations") + 1 == order.index(TABLE)
    assert TABLE in EMPTIED


def test_the_sheets_own_columns_are_the_jobs(live):
    created = _save_up(live)
    assert created["ok"] is True, created
    (row,) = live.tabs()[TABLE]
    assert list(row) == list(columns(TABLE))


def test_migration_0009_makes_the_table_with_its_keys_and_can_be_run_again(connect, query):
    found = dict(query("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = %s", (TABLE,)))
    assert found == {
        "name": "text",
        "kind": "text",
        "account_id": "uuid",
        "target_amount": "numeric",
        "start_amount": "numeric",
        "target_on": "date",
        "currency_code": "text",
        "closed_on": "date",
        "outcome": "text",
        "request_id": "uuid",
        "id": "uuid",
        "created_at": "timestamp with time zone",
        "updated_at": "timestamp with time zone",
        "deleted_at": "timestamp with time zone",
    }
    scales = query("SELECT column_name, numeric_precision, numeric_scale FROM information_schema.columns WHERE table_name = %s AND data_type = 'numeric' ORDER BY column_name", (TABLE,))
    assert scales == [("start_amount", 18, 2), ("target_amount", 18, 2)]
    nullable = dict(query("SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name = %s", (TABLE,)))
    assert {name for name, value in nullable.items() if value == "NO"} == {"id", "updated_at", *needs(TABLE)}
    keys = query("SELECT conname, contype::text, condeferrable, condeferred FROM pg_constraint WHERE conrelid = %s::regclass AND contype IN ('p', 'f') ORDER BY conname", (TABLE,))
    assert keys == [("fk_goals_account", "f", True, True), ("fk_goals_currency", "f", True, True), ("pk_goals", "p", False, False)]
    assert query("SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_goals_account'")[0][0].endswith("(account_id)")

    # Run again over a table that holds a row: nothing is lost and nothing is refused.
    spec = importlib.util.spec_from_file_location("ledger_jobs_migration_0009_again", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    query(
        """SET session_replication_role = replica;
           INSERT INTO goals (id, created_at, updated_at, name, kind, account_id, target_amount, start_amount, currency_code)
           VALUES ('00000000-0000-4000-8000-000000000001', now(), now(), 'Kept', 'save', '00000000-0000-4000-8000-0000000000aa', 12.34, 0, 'GBP')"""
    )
    connection = connect(admin=True)
    try:
        module.upgrade(connection)
        module.upgrade(connection)
    finally:
        connection.close()
    assert query("SELECT name, target_amount FROM goals") == [("Kept", Decimal("12.34"))]


def test_a_goal_reaches_postgres_is_verified_comes_back_from_a_restore_and_is_cleared_by_a_reset(live, connect, query):
    assert TABLE not in live.tabs()
    saved = _save_up(live, request_id=REQUEST)
    assert saved["ok"] is True, saved
    # A debt to pay off completely: the server records what it owes today as the start.
    debt = live.post(action="create_goal", name="Blue Card gone", kind="pay-off", account_id=live.ids["card"])
    assert debt["ok"] is True, debt
    owed = -Decimal(live.balances()[live.ids["card"]])
    assert owed > 0
    rows = {row["name"]: row for row in live.tabs()[TABLE]}
    trip, card = rows["Diwali trip"], rows["Blue Card gone"]
    assert (trip["id"], trip["kind"], trip["account_id"]) == (saved["data"]["id"], "save", live.ids["rupees"])
    assert (trip["target_on"], trip["currency_code"], trip["request_id"]) == ("2027-10-15", "INR", REQUEST)
    assert (Decimal(str(trip["target_amount"])), Decimal(str(trip["start_amount"]))) == (Decimal("250000"), Decimal("35200"))
    assert (card["kind"], card["currency_code"], Decimal(str(card["target_amount"])), Decimal(str(card["start_amount"]))) == ("pay-off", "GBP", Decimal("0"), owed)

    # Pull copies them and Verify, which compares every table, passes; a second sync finds nothing to move.
    assert _sync(live, connect) == ALL_DONE
    assert query(HELD) == [
        (card["id"], "Blue Card gone", "pay-off", live.ids["card"], Decimal("0.00"), owed, None, "GBP", None, None, None, None),
        (trip["id"], "Diwali trip", "save", live.ids["rupees"], Decimal("250000.00"), Decimal("35200.00"), "2027-10-15", "INR", None, None, REQUEST, None),
    ]
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT count(*) FROM goals")[0][0] == 2

    # The goal is edited, and the other is closed: the same rows, newer. A closed goal is kept, not deleted.
    changes = {"name": "Diwali in Pune", "kind": "save", "account_id": live.ids["rupees"], "target_amount": "300000.50", "start_amount": "35200", "target_on": "2027-11-01"}
    edited = live.post(action="update_goal", id=trip["id"], expected_updated_at=_stamp(live, trip["id"]), **changes)
    assert edited["ok"] is True, edited
    closed = live.post(action="close_goal", id=card["id"], expected_updated_at=_stamp(live, card["id"]))
    assert closed["ok"] is True and closed["data"]["outcome"] == "closed", closed
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT id::text, name, target_amount, target_on::text, closed_on::text, outcome, deleted_at, updated_at > created_at FROM goals ORDER BY name") == [
        (card["id"], "Blue Card gone", Decimal("0.00"), None, "2026-10-20", "closed", None, True),
        (trip["id"], "Diwali in Pune", Decimal("300000.50"), "2027-11-01", None, None, None, True),
    ]

    # The sheet is lost and restored from PostgreSQL: the tab is back cell for cell, and the screen says what it said.
    tabs, screen = live.tabs(), live.get(action="view_goals")["data"]
    live.wipe()
    assert live.tabs().get(TABLE, []) == []
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    restore(connect, live.backend, "yes", RESTORE_WORDS)
    assert live.tabs()[TABLE] == tabs[TABLE]
    again = live.get(action="view_goals")["data"]
    assert [(goal["id"], goal["name"], goal["progress_text"], goal["percent"], goal["date_text"]) for goal in again["goals"]] == [
        (goal["id"], goal["name"], goal["progress_text"], goal["percent"], goal["date_text"]) for goal in screen["goals"]
    ]
    assert again["closed"] == screen["closed"] and [row["name"] for row in again["closed"]] == ["Blue Card gone"]
    # And the sheet and PostgreSQL still agree.
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT count(*) FROM goals")[0][0] == 2

    # Going live: a reset clears it on both sides.
    live.property("LEDGER_RESET_ALLOWED", "yes")
    removed = reset(connect, live.backend, "yes", RESET_WORDS)
    assert removed["postgres"][TABLE] == 2 and removed["sheet"][TABLE] == 2
    assert query("SELECT count(*) FROM goals")[0][0] == 0
    assert live.tabs().get(TABLE, []) == []
    assert _sync(live, connect) == ALL_DONE


def test_the_request_id_survives_the_round_trip_so_the_same_save_is_still_one_goal(live, connect, query):
    first = _save_up(live, request_id=REQUEST)
    assert first["ok"] is True, first
    assert _sync(live, connect) == ALL_DONE
    live.wipe()
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    restore(connect, live.backend, "yes", RESTORE_WORDS)
    # The same save, sent again after the sheet was rebuilt, is answered with the goal it already made.
    again = _save_up(live, request_id=REQUEST)
    assert again["ok"] is True and again["data"]["already_saved"] is True and again["data"]["id"] == first["data"]["id"], again
    assert len(live.tabs()[TABLE]) == 1
    # And the rule that an account backs one open goal holds over the restored rows.
    second = live.post(action="create_goal", name="Another", kind="save", account_id=live.ids["rupees"], target_amount="10")
    assert (second["ok"], second["error"]) == (False, "goal_account_taken"), second
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT count(*) FROM goals")[0][0] == 1
