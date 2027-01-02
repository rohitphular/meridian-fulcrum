"""A bank statement imported in the app (0.29), end to end: the real Apps Script files import an invented
CSV file into the stand-in sheet, the job copies it to a real PostgreSQL, and a restore puts it back.
`import_ref` (migration 0007) is what keeps a second import of the same file from adding anything, so it
has to survive the whole way round. Nothing here reaches the real sheet, backend or database.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from database.tables import TABLES, columns
from sync.restore import CONFIRM_TEXT, restore
from sync.run import run_sync
from tests.support import FakeRates

ALL_DONE = ["done"] * 6
_SET = {"GBP": Decimal("69.12345678"), "INR": Decimal("8001.5")}
REQUEST = "3f2b8c1e-5a47-4d0b-9c6e-0123456789ab"
# Invented: two identical coffees on one day, a shop and a salary.
STATEMENT = 'Date,Description,Amount\n12/10/2026,Corner Coffee,-3.00\n12/10/2026,Corner Coffee,-3.00\n14/10/2026,Hill Street Market,-41.25\n15/10/2026,Acme Works,"2,100.10"\n'


def _sync(live, connect):
    rates = FakeRates({date(2026, 6, 2): _SET, date(2026, 7, 3): _SET, date(2026, 10, 20): _SET})
    return [step["status"] for step in run_sync(live.sources(connect, rates))]


def _preview(live):
    answer = live.post(action="preview_import", account_id=live.ids["bank"], text=STATEMENT)
    assert answer["ok"] is True, answer
    return answer["data"]


def _import(live):
    preview = _preview(live)
    assert [row["status"] for row in preview["rows"]] == ["new"] * 4
    rows = [{"n": row["n"], "selected": True, "subcategory_key": "groceries" if row["direction"] == "out" else "monthly-pay", "payee_name": "", "other_account_id": ""} for row in preview["rows"]]
    answer = live.post(action="commit_import", account_id=live.ids["bank"], text=STATEMENT, mapping=preview["mapping"], preview_id=preview["preview_id"], rows=rows, request_id=REQUEST)
    assert answer["ok"] is True and answer["data"]["imported"] == 4, answer


def test_the_job_knows_the_column_the_import_writes():
    assert TABLES["transactions"]["import_ref"] == "text"
    assert columns("transactions")["import_ref"] == "text"


def test_imported_rows_reach_postgres_with_their_reference_and_come_back_from_a_restore_still_known(live, connect, query):
    # One added in the app has the Ref the app gave it (1.19): only what came from the file is counted here.
    before = len(live.tabs()["transactions"])
    _import(live)
    imported = [row for row in live.tabs()["transactions"] if row["import_ref"].startswith("imp_")]
    assert len(imported) == 4 and len(live.tabs()["transactions"]) == before + 4
    assert len({row["import_ref"] for row in imported}) == 4 and all(row["request_id"] == REQUEST for row in imported)

    # The sync copies the column as it copies every other, and its own check finds nothing missing.
    assert _sync(live, connect) == ALL_DONE
    held = dict(query("SELECT id::text, import_ref FROM transactions WHERE import_ref LIKE 'imp!_%' ESCAPE '!'"))
    assert held == {row["id"]: row["import_ref"] for row in imported}
    assert query("SELECT count(*) FROM transactions WHERE import_ref LIKE 'app!_a%' ESCAPE '!'")[0][0] == before
    assert query("SELECT count(*) FROM transactions WHERE request_id = %s", (REQUEST,))[0][0] == 4
    assert _sync(live, connect) == ALL_DONE

    # The sheet is lost and restored: the rows are back cell for cell, reference included.
    tabs, balances = live.tabs(), live.balances()
    live.wipe()
    assert live.tabs()["transactions"] == []
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    restore(connect, live.backend, "yes", CONFIRM_TEXT)
    after = live.tabs()
    assert {row["id"]: row for row in after["transactions"]} == {row["id"]: row for row in tabs["transactions"]}
    assert live.balances() == balances

    # So the same statement, chosen again after all that, still adds nothing.
    again = _preview(live)
    assert [(row["status"], row["selected"]) for row in again["rows"]] == [("duplicate", False)] * 4
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT count(*) FROM transactions WHERE import_ref LIKE 'imp!_%' ESCAPE '!'")[0][0] == 4
