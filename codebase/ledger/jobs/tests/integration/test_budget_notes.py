"""budgets.notes (0.62): a note typed on a target reaches a real PostgreSQL (migration 0013), survives a
restore, and a sheet made before the column syncs without it. Nothing here reaches the real sheet.
"""

from __future__ import annotations

import importlib.util
from datetime import date
from decimal import Decimal
from pathlib import Path

from sync.restore import CONFIRM_TEXT, restore
from sync.run import run_sync
from tests.support import FakeRates

ALL_DONE = ["done"] * 6
_SET = {"GBP": Decimal("69.12345678"), "INR": Decimal("8001.5")}
MIGRATION = Path(__file__).resolve().parents[2] / "migrations" / "0013_add_budget_notes.py"
NOTED = "SELECT notes FROM budgets WHERE notes IS NOT NULL AND deleted_at IS NULL"


def _sync(live, connect):
    rates = FakeRates({date(2026, 6, 2): _SET, date(2026, 7, 3): _SET, date(2026, 10, 20): _SET})
    return [step["status"] for step in run_sync(live.sources(connect, rates))]


def _note(live, text: str) -> None:
    answer = live.post(action="set_budget", subcategory_key="groceries", amount="150", month="2027-03", notes=text)
    assert answer["ok"] is True, answer


def test_a_note_reaches_postgres_and_survives_a_restore_and_the_migration_run_again(live, connect, query):
    _note(live, "Two shops, £20 each")
    assert _sync(live, connect) == ALL_DONE
    assert query(NOTED) == [("Two shops, £20 each",)]
    spec = importlib.util.spec_from_file_location("ledger_jobs_migration_0013_again", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with connect(admin=True) as client:
        module.upgrade(client)
    assert query(NOTED) == [("Two shops, £20 each",)]

    before = live.tabs()["budgets"]
    live.wipe()
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    restore(connect, live.backend, "yes", CONFIRM_TEXT)
    assert live.tabs()["budgets"] == before
    assert _sync(live, connect) == ALL_DONE


def test_a_sheet_made_before_the_column_syncs_and_the_first_note_adds_it(live, connect, query):
    assert live.post(action="set_budget", subcategory_key="rent", amount="900", month="2026-10")["ok"] is True
    live.control(op="dropcolumn", tabs=["budgets"], column="notes")
    assert not any("notes" in row for row in live.tabs()["budgets"])
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT count(*) > 0 FROM budgets") == [(True,)]
    assert query(NOTED) == []
    _note(live, "First one")
    assert _sync(live, connect) == ALL_DONE
    assert query(NOTED) == [("First one",)]
