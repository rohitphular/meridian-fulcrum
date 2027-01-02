"""The button in Settings, end to end: the real Apps Script files clear an in-memory sheet and leave a mark,
and the next sync backs a real PostgreSQL up, empties it and carries on. A cut at every step recovers."""

from __future__ import annotations

import csv
from uuid import uuid4

import pytest

from database.tables import TABLES
from sheets.backend import BackendError
from sync.reset import EMPTIED
from sync.run import DATABASE_CLEARED, Sources, run_sync
from tests.stress import FlakyBackend
from tests.support import no_rates

WORDS = "CLEAR ALL LEDGER DATA"
MARK = "LEDGER_FACTORY_RESET"
PIN = "9135"
GONE = (
    "accounts",
    "account_terms",
    "account_valuations",
    "payees",
    "transactions",
    "transaction_beneficiaries",
    "recurring_transactions",
    "budgets",
    "account_checkpoints",
    "reconciliations",
    "goals",
    "owed",
    "owed_repayments",
    "recurring_skips",
    "recurring_exclusions",
    "projects",
)
ALL_DONE = ["done"] * 6
ACCOUNT = dict(name="First real account", institution="", subtype_key="current", currency_code="GBP", ownership_percent="100", tracking_from="2026-10-01", opening_balance="10")


@pytest.fixture
def book(live, connect, query, tmp_path):
    """A sheet and a database that agree, and what a test does with them."""

    class Book:
        folder = tmp_path / "backups"

        def sync(self, backend=None, sheet=None):
            return run_sync(Sources(connect=connect, sheet=sheet or live.sheet, backend=backend or live.backend, rates=no_rates, now=lambda: live.now, backups=self.folder))

        def press(self, reset_id=None, pin=PIN):
            return live.post(action="factory_reset", confirm=WORDS, reset_id=reset_id or str(uuid4()), pin=pin)

        def counts(self):
            return {table: query(f"SELECT count(*) FROM {table}")[0][0] for table in EMPTIED}

        def kept(self):
            return sorted(path.name for path in self.folder.iterdir()) if self.folder.exists() else []

        def agree(self):
            sheet, counts = live.tabs(), self.counts()
            assert {table: counts[table] for table in TABLES} == {table: len(sheet.get(table, [])) for table in TABLES}

    live.property("MERIDIAN_FULCRUM_PIN", PIN)
    made = Book()
    assert [step["status"] for step in made.sync()] == ALL_DONE
    assert made.counts()["transactions"] > 0
    return made


def statuses(steps):
    return [step["status"] for step in steps]


def test_the_button_then_a_sync_leaves_both_sides_empty_and_equal_with_a_backup_that_loads_back(live, book, connect, query):
    before = book.counts()
    held = query("SELECT * FROM transactions ORDER BY id")
    assert book.press()["ok"] is True
    assert all(live.tabs().get(tab, []) == [] for tab in GONE)
    assert book.counts() == before, "the database waits for the sync"

    steps = book.sync()
    assert statuses(steps) == ALL_DONE
    assert steps[0]["text"].startswith(DATABASE_CLEARED)
    book.agree()
    assert all(book.counts()[table] == 0 for table in GONE)
    assert live.property(MARK) is None

    # The backup holds every row, and goes back in as it is.
    (name,) = book.kept()
    for table in EMPTIED:
        with (book.folder / name / f"{table}.csv").open(newline="") as file:
            rows = sum(1 for _ in csv.reader(file)) - 1
        assert rows >= before[table] if table == "sync_checks" else rows == before[table], table
    conn = connect(admin=True)
    with conn.cursor() as cursor:
        cursor.execute("SET session_replication_role = replica")
        cursor.execute("TRUNCATE transactions CASCADE")
        with (book.folder / name / "transactions.csv").open() as file:
            cursor.copy_expert("COPY transactions FROM STDIN WITH (FORMAT csv, HEADER)", file)
        cursor.execute("SELECT * FROM transactions ORDER BY id")
        assert cursor.fetchall() == held
    conn.rollback()

    # The next sync is an ordinary one.
    steps = book.sync()
    assert statuses(steps) == ALL_DONE and DATABASE_CLEARED not in steps[0]["text"]
    assert book.kept() == [name]


def test_what_is_entered_between_the_reset_and_the_sync_is_kept(live, book, query):
    assert book.press()["ok"] is True
    assert live.post(action="create_account", **ACCOUNT)["ok"] is True
    assert statuses(book.sync()) == ALL_DONE
    assert query("SELECT name FROM accounts") == [("First real account",)]
    book.agree()


@pytest.mark.parametrize("when", ["before", "after"])
def test_a_cut_before_the_mark_goes_is_finished_by_the_next_sync_without_emptying_twice(live, book, query, when):
    assert book.press()["ok"] is True
    flaky = FlakyBackend(live.backend(), "finish_reset", 1, when)
    assert statuses(book.sync(backend=lambda: flaky)) == ["failed"] + ["not_run"] * 5
    assert book.counts()["transactions"] == 0
    kept = book.kept()
    assert len(kept) == 1
    assert live.post(action="create_account", **ACCOUNT)["ok"] is True
    assert statuses(book.sync()) == ALL_DONE
    assert book.kept() == kept, "a good backup is not followed by an empty one"
    assert query("SELECT name FROM accounts") == [("First real account",)]
    assert live.property(MARK) is None


def test_a_backup_that_cannot_be_written_stops_the_sync_with_nothing_emptied(live, book):
    before = book.counts()
    assert book.press()["ok"] is True
    book.folder.write_text("a file where the folder should be")
    assert statuses(book.sync()) == ["failed"] + ["not_run"] * 5
    assert book.counts()["transactions"] == before["transactions"]
    assert live.property(MARK) is not None
    book.folder.unlink()
    assert statuses(book.sync()) == ALL_DONE
    book.agree()


def test_a_reset_cut_short_on_the_sheet_stops_the_sync_until_it_is_pressed_again(live, book):
    before = book.counts()
    live.break_tab("accounts")
    assert book.press()["ok"] is False
    steps = book.sync()
    assert statuses(steps) == ["failed"] + ["not_run"] * 5
    assert "press Factory reset again" in steps[0]["text"]
    assert book.counts()["transactions"] == before["transactions"]
    assert book.press()["ok"] is True
    assert statuses(book.sync()) == ALL_DONE
    book.agree()


def test_a_reset_pressed_while_a_sync_runs_lets_it_write_nothing_back(live, book):
    """Pressed right after the sheet was read: the old rows are pulled, and nothing of them goes back."""

    class Pressed:
        def __init__(self):
            self._real = live.sheet()
            self.timezone = "UTC"

        def read_tabs(self, names):
            grids = self._real.read_tabs(names)
            self.timezone = self._real.timezone
            if not getattr(self, "done", False):
                self.done = True
                assert book.press()["ok"] is True
            return grids

    assert "failed" in statuses(book.sync(sheet=Pressed))
    assert all(live.tabs().get(tab, []) == [] for tab in (*GONE, "reports"))
    assert statuses(book.sync()) == ALL_DONE
    book.agree()


def test_the_job_may_write_nothing_back_while_the_mark_is_there(live, book):
    assert book.press()["ok"] is True
    from datetime import date

    with pytest.raises(BackendError, match="factory reset"):
        live.backend().prune_before(date(2026, 7, 1), {})
    with pytest.raises(BackendError, match="factory reset"):
        live.backend().write_checkpoints(date(2026, 7, 1), {})
    with pytest.raises(BackendError, match="factory reset"):
        live.backend().write_reports(live.now, [])
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    with pytest.raises(BackendError, match="factory reset"):
        live.backend().restore_data("RESTORE LEDGER SHEET", None, {}, [])


def test_the_mark_goes_only_for_the_reset_it_names(live, book):
    assert book.press()["ok"] is True
    live.backend().finish_reset(str(uuid4()))
    assert live.property(MARK) is not None
