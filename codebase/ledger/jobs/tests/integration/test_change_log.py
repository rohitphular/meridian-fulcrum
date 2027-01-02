"""What a row was before it changed: change_log, written by the pull in the same transaction as the change."""

from datetime import UTC, datetime

import pytest

from database.tables import TABLES
from sheets.client import read_tables
from sync.pull import pull


def _pull(connect, ledger, name):
    return pull(connect(), read_tables(ledger.sheet(name)))


def _log(query, more=""):
    return query(f"SELECT table_name, action, before, after FROM change_log {more} ORDER BY id")


def test_a_first_sync_and_one_that_changes_nothing_write_no_line(connect, query, ledger):
    _pull(connect, ledger, "base")
    _pull(connect, ledger, "base")
    assert _log(query) == []


def test_every_row_a_sync_overwrites_is_kept_as_it_was(connect, query, ledger):
    """Whatever the sheet changed: what the tables held before can be read back from the log, row by row."""
    _pull(connect, ledger, "base")
    for name in ("split_changed", "merged"):
        held = {table: dict(query(f"SELECT id::text, to_jsonb(t) FROM {table} t")) for table in TABLES}
        (last,) = query("SELECT coalesce(max(id), 0) FROM change_log")[0]
        _pull(connect, ledger, name)
        now = {table: dict(query(f"SELECT id::text, to_jsonb(t) FROM {table} t")) for table in TABLES}
        plain = lambda row: None if row is None else {key: value for key, value in row.items() if key != "updated_at"}  # noqa: E731
        expected = {(table, row_id): (row, now[table].get(row_id)) for table in TABLES for row_id, row in held[table].items() if plain(row) != plain(now[table].get(row_id))}
        found = {(table, row_id): (before, after) for table, row_id, before, after in query("SELECT table_name, row_id::text, before, after FROM change_log WHERE id > %s", (last,))}
        assert found == expected and expected, name


def test_an_older_row_moved_to_a_merged_payee_has_a_line_too(connect, query, ledger):
    merged, kept = ledger.ids["payee_merged"], ledger.ids["payee_kept"]
    _pull(connect, ledger, "split_changed")
    query(
        """INSERT INTO transactions (occurred_at, timezone, subcategory_key, from_account_id, from_amount, payee_id, id, created_at, updated_at)
           VALUES ('2025-01-05T10:00', 'Europe/London', 'groceries', %s, 9.99, %s, '00000000-0000-4000-8000-000000000001', now(), now())""",
        (ledger.ids["bank"], merged),
    )
    _pull(connect, ledger, "merged")
    ((_, action, before, after),) = _log(query, "WHERE row_id = '00000000-0000-4000-8000-000000000001'")
    assert (action, before["payee_id"], after["payee_id"]) == ("update", merged, kept)


def test_a_row_taken_away_is_kept_and_a_failed_sync_leaves_no_line(connect, query, ledger):
    groceries = ledger.ids["tx"]["groceries"]
    _pull(connect, ledger, "deleted")
    query(
        """INSERT INTO transaction_beneficiaries (transaction_id, beneficiary_key, share_percent, id, created_at, updated_at, deleted_at)
           VALUES (%s, 'aryan', 1, '00000000-0000-4000-8000-000000000002', now(), now(), now())""",
        (groceries,),
    )
    broken = read_tables(ledger.sheet("split_changed"))
    broken["transactions"][0].update(subcategory_key="nowhere", updated_at=datetime(2026, 12, 30, tzinfo=UTC))
    lines = len(_log(query))
    with pytest.raises(Exception, match="violates foreign key"):
        pull(connect(), broken)
    assert len(_log(query)) == lines
    _pull(connect, ledger, "split_changed")
    ((_, action, before, after),) = _log(query, "WHERE row_id = '00000000-0000-4000-8000-000000000002'")
    assert (action, before["transaction_id"], after) == ("delete", groceries, None)
