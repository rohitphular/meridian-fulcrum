"""Projects (0.61), the whole way round: the real Apps Script files record a project and what belongs to
it in the stand-in sheet, the job copies all of it to a real PostgreSQL (migration 0012) and checks it, a
close arrives as the same row made newer, a restore puts every tab back cell for cell, and a reset clears
it on both sides. Nothing here reaches the real sheet, backend or database.
"""

from __future__ import annotations

import importlib.util
from datetime import date
from decimal import Decimal
from pathlib import Path

from database.tables import PRUNED, TABLES, columns
from sync.reset import CONFIRM_TEXT as RESET_WORDS
from sync.reset import EMPTIED, reset
from sync.restore import CONFIRM_TEXT as RESTORE_WORDS
from sync.restore import restore
from sync.run import run_sync
from tests.support import FakeRates

TABLE = "projects"
NAMING = ("accounts", "payees", "recurring_transactions", "transactions")
ALL_DONE = ["done"] * 6
_SET = {"GBP": Decimal("69.12345678"), "INR": Decimal("8001.5")}
MIGRATION = Path(__file__).resolve().parents[2] / "migrations" / "0012_create_projects.py"


def _sync(live, connect):
    rates = FakeRates({date(2026, 6, 2): _SET, date(2026, 7, 3): _SET, date(2026, 10, 20): _SET})
    return [step["status"] for step in run_sync(live.sources(connect, rates))]


def _made(answer: dict) -> dict:
    assert answer["ok"] is True, answer
    return answer["data"]


def _project(live, name: str) -> dict:
    return next(row for row in _made(live.get(action="view_projects"))["rows"] if row["name"] == name)


def test_the_job_knows_the_tab_and_the_column_on_the_four_tables_that_name_it():
    order = list(TABLES)
    assert list(columns(TABLE))[-4:] == ["id", "created_at", "updated_at", "deleted_at"]
    assert order.index("currencies") < order.index(TABLE)
    for table in NAMING:
        assert order.index(TABLE) < order.index(table) and list(TABLES[table])[-1] == "project_id" and TABLES[table]["project_id"] == "uuid"
    assert TABLE in EMPTIED and TABLE not in PRUNED


def test_migration_0012_can_be_run_again_over_rows(connect, query):
    keys = query("SELECT conname, condeferrable, condeferred FROM pg_constraint WHERE confrelid = 'projects'::regclass ORDER BY conname")
    assert keys == [(f"fk_{table}_project", True, True) for table in NAMING]
    spec = importlib.util.spec_from_file_location("ledger_jobs_migration_0012_again", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    query("INSERT INTO projects (id, created_at, updated_at, name, type_key, notes) VALUES ('00000000-0000-4000-8000-000000000001', now(), now(), 'Kept', 'trip', 'All of it')")
    query(
        "INSERT INTO payees (id, created_at, updated_at, name, is_active, project_id) "
        "VALUES ('00000000-0000-4000-8000-000000000002', now(), now(), 'Builder', TRUE, '00000000-0000-4000-8000-000000000001')"
    )
    connection = connect(admin=True)
    try:
        module.upgrade(connection)
        module.upgrade(connection)
    finally:
        connection.close()
    assert query("SELECT p.name, r.name, r.notes FROM payees p JOIN projects r ON r.id = p.project_id") == [("Builder", "Kept", "All of it")]
    assert len(query("SELECT conname FROM pg_constraint WHERE confrelid = 'projects'::regclass")) == len(NAMING)


def test_a_sheet_that_still_has_the_budget_columns_syncs_without_them(live, connect, query):
    _made(live.post(action="create_project", name="Flat works", type_key="property", notes="New windows"))
    for column, value in (("budget_amount", 900), ("currency_code", "GBP")):
        live.control(op="addcolumn", tab=TABLE, column=column, value=value)
    assert _sync(live, connect) == ALL_DONE
    assert ("Flat works", "New windows") in query("SELECT name, notes FROM projects")
    assert not query("SELECT 1 FROM information_schema.columns WHERE table_name = 'projects' AND column_name IN ('budget_amount', 'currency_code')")
    second = _made(live.post(action="create_project", name="Lakes trip", type_key="trip", starts_on="2026-10-01"))["id"]
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT name, starts_on::text FROM projects WHERE id = %s", (second,)) == [("Lakes trip", "2026-10-01")]


def test_a_project_and_what_names_it_reach_postgres_survive_a_restore_and_are_cleared_by_a_reset(live, connect, query):
    works = _made(live.post(action="create_project", name="Flat works", type_key="property", starts_on="2026-09-01", notes="New windows"))["id"]
    trip = _made(live.post(action="create_project", name="Lakes trip", type_key="trip"))["id"]
    _made(live.post(action="create_payee", name="Window Fitters", project_id=works))
    _made(
        live.post(
            action="create_recurring",
            name="Site rent",
            subcategory_key="groceries",
            from_account_id=live.ids["bank"],
            amount="20",
            frequency="monthly",
            day_of_month="3",
            start_on="2026-10-01",
            project_id=trip,
        )
    )
    spend = {"action": "create_transaction", "subcategory_key": "groceries", "from_account_id": live.ids["bank"], "from_amount": "30", "occurred_at": "2026-10-10T10:00"}
    # Nothing is said about the project: the payee's is taken. One said to have none has none.
    filled = _made(live.post(**spend, payee_name="Window Fitters"))["id"]
    none = _made(live.post(**spend, payee_name="Window Fitters", project_id=""))["id"]
    of = {row["id"]: row["project_id"] for row in live.tabs()["transactions"]}
    assert (of[filled], of[none] or "") == (works, "")

    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT id::text, name, type_key, starts_on::text, notes, closed_on FROM projects WHERE id = %s", (works,)) == [(works, "Flat works", "property", "2026-09-01", "New windows", None)]
    assert query("SELECT id::text, project_id::text FROM transactions WHERE id IN (%s, %s) ORDER BY project_id NULLS LAST", (filled, none)) == [(filled, works), (none, None)]
    assert query("SELECT project_id::text FROM payees WHERE name = 'Window Fitters'") == [(works,)]
    assert query("SELECT project_id::text FROM recurring_transactions WHERE name = 'Site rent'") == [(trip,)]

    _made(live.post(action="close_project", id=works, expected_updated_at=_project(live, "Flat works")["updated_at"]))
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT closed_on::text, updated_at > created_at, deleted_at FROM projects WHERE id = %s", (works,)) == [("2026-10-20", True, None)]

    tabs, screen = live.tabs(), _made(live.get(action="view_projects"))
    live.wipe()
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    restore(connect, live.backend, "yes", RESTORE_WORDS)
    again = live.tabs()
    for table in (TABLE, *NAMING):
        assert again[table] == tabs[table], table
    assert _made(live.get(action="view_projects"))["rows"] == screen["rows"]
    assert _sync(live, connect) == ALL_DONE

    live.property("LEDGER_RESET_ALLOWED", "yes")
    removed = reset(connect, live.backend, "yes", RESET_WORDS)
    assert removed["postgres"][TABLE] == removed["sheet"][TABLE] >= 2
    assert query("SELECT count(*) FROM projects")[0][0] == 0
    assert _sync(live, connect) == ALL_DONE


def test_a_sheet_made_before_projects_syncs_and_the_first_project_follows(live, connect, query):
    live.wipe(["projects"], drop=True)
    live.control(op="dropcolumn", tabs=list(NAMING), column="project_id")
    tabs = live.tabs()
    assert TABLE not in tabs and not any("project_id" in row for name in NAMING for row in tabs.get(name, []))
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT count(*) FROM projects") == [(0,)]
    assert query("SELECT count(*) FROM transactions WHERE project_id IS NOT NULL") == [(0,)]
    assert query("SELECT count(*) > 0 FROM transactions") == [(True,)]
    # The first project, and the first transaction that names it, add the tab and the column.
    works = _made(live.post(action="create_project", name="Flat works", type_key="property"))["id"]
    _made(live.post(action="create_transaction", subcategory_key="groceries", from_account_id=live.ids["bank"], from_amount="30", occurred_at="2026-10-10T10:00", project_id=works))
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT p.name FROM transactions t JOIN projects p ON p.id = t.project_id") == [("Flat works",)]
