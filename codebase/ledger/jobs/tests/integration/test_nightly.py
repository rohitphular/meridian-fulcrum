"""The nightly run against a real PostgreSQL and the real Apps Script files: a sync, then a copy of the
database, how it ended kept in a file, and never two syncs at once."""

from __future__ import annotations

import csv
from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest

from api.service import SyncService
from database.tables import TABLES
from sheets.backend import BackendError
from sync.backup import NIGHTLY_KEPT
from sync.nightly import nightly, read_status
from sync.run import Sources, run_sync
from tests.support import no_rates

NIGHT = datetime(2026, 11, 20, 2, 30, tzinfo=UTC)


@pytest.fixture
def sources(live, connect):
    return Sources(connect=connect, sheet=live.sheet, backend=live.backend, rates=no_rates, now=lambda: live.now)


def folders(place):
    return sorted(path.name for path in place.iterdir() if path.is_dir())


def test_a_night_syncs_copies_every_table_and_says_so(sources, query, tmp_path):
    assert nightly(sources, lambda: "token", NIGHT, tmp_path) is True
    assert folders(tmp_path) == ["nightly-20261120-023000"]
    for table in TABLES:
        with (tmp_path / "nightly-20261120-023000" / f"{table}.csv").open(encoding="utf-8", newline="") as file:
            assert len(list(csv.reader(file))) - 1 == query(f"SELECT count(*) FROM {table}")[0][0], table
    status = read_status(tmp_path)
    assert status["ok"] is True and status["held"] is False
    assert status["text"] == f"Sync finished. Every step succeeded. Backed up; the last {NIGHTLY_KEPT} are kept."


def test_only_the_oldest_nightly_copies_go(sources, tmp_path):
    kept = ["factory-reset-20250101-000000-aaaaaaaa", "nightly-notes"]
    for name in kept + [f"nightly-{NIGHT - timedelta(days=days):%Y%m%d-%H%M%S}" for days in range(1, NIGHTLY_KEPT + 3)]:
        (tmp_path / name).mkdir()
    assert nightly(sources, lambda: "token", NIGHT, tmp_path) is True
    left = folders(tmp_path)
    assert [name for name in left if name in kept] == kept
    copies = [name for name in left if name not in kept]
    assert len(copies) == NIGHTLY_KEPT
    assert copies[-1] == "nightly-20261120-023000" and copies[0] == f"nightly-{NIGHT - timedelta(days=NIGHTLY_KEPT - 1):%Y%m%d-%H%M%S}"


def test_a_refused_sign_in_asks_once_holds_the_next_nights_and_still_copies(sources, connect, tmp_path):
    run_sync(sources)
    asked = []

    def refused():
        asked.append(1)
        raise BackendError("The sheet's server refused the sign-in: Wrong PIN or code.", refused=True)

    assert nightly(sources, refused, NIGHT, tmp_path) is False
    assert len(asked) == 1
    status = read_status(tmp_path)
    assert status["held"] is True and "make ledger-nightly-on" in status["text"] and "Backed up" in status["text"]
    assert len(folders(tmp_path)) == 1


def test_a_server_that_does_not_answer_does_not_hold_the_next_nights(sources, tmp_path):
    def silent():
        raise BackendError("The sheet's server could not be reached for the sign-in.")

    assert nightly(sources, silent, NIGHT, tmp_path) is False
    assert read_status(tmp_path)["held"] is False


def test_two_syncs_never_run_at_once_and_the_second_leaves_no_mark(sources, connect, query):
    run_sync(sources)
    before = query("SELECT check_key, passed, detail, checked_at FROM sync_checks ORDER BY 1")
    other = connect()
    try:
        with other.cursor() as cursor:
            cursor.execute("SELECT pg_try_advisory_lock(hashtext('ledger-sync'))")
        steps = run_sync(sources)
        assert steps[0]["status"] == "failed" and steps[0]["text"].startswith("Another sync is running.")
        assert query("SELECT check_key, passed, detail, checked_at FROM sync_checks ORDER BY 1") == before
        with other.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_unlock_all()")
    finally:
        other.close()
    assert all(step["status"] == "done" for step in run_sync(sources))


def test_a_sync_gives_its_lock_back_before_postgres_notices_it_has_gone(sources, connect):
    class Lingering:
        """A connection that PostgreSQL still sees after it was closed here."""

        def __init__(self, real):
            self.real = real

        def __getattr__(self, name):
            return getattr(self.real, name)

        def close(self):
            pass

    first = Lingering(connect())
    assert all(step["status"] == "done" for step in run_sync(replace(sources, connect=lambda: first)))
    assert all(step["status"] == "done" for step in run_sync(sources))
    first.real.close()


def test_the_sync_card_says_how_the_last_night_went(live, connect, sources, tmp_path):
    service = SyncService(connect, live.sheet, lambda token: live.backend(), no_rates, backups=tmp_path)
    run_sync(sources)
    assert "Nightly run" not in [row["label"] for row in service.status()["data"]["rows"]]
    nightly(sources, lambda: "token", NIGHT, tmp_path)
    row = next(row for row in service.status()["data"]["rows"] if row["label"] == "Nightly run")
    assert row["tone"] == "pos" and "20 Nov 2026" in row["text"] and "Backed up" in row["text"]
