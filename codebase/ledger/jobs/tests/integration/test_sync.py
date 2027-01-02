"""Pull and Verify against a real PostgreSQL, with the sheet faked by the fixture."""

from __future__ import annotations

import re
from datetime import datetime
from decimal import Decimal

import pytest

import database.store as store
from database.tables import TABLES, columns
from sheets.client import read_tables
from sync.pull import pull, pull_text
from sync.run import run_sync
from sync.verify import VerifyFailure, verify
from tests.integration.conftest import MODULE_ROOT
from tests.support import plain_sources


def _pull(connect, ledger, name):
    return pull(connect(), read_tables(ledger.sheet(name)))


def _moved(counts):
    return {table: count for table, count in counts.items() if count > 0}


def _state(query):
    return {name: pulled for name, pulled in query("SELECT table_name, last_pulled_at FROM sync_state")}


def test_the_migration_makes_every_table_with_the_sheets_columns_and_types(query):
    kinds = {
        "uuid": "uuid",
        "text": "text",
        "money": "numeric",
        "rate": "numeric",
        "number": "numeric",
        "whole": "integer",
        "date": "date",
        "utc": "timestamp with time zone",
        "wall": "timestamp without time zone",
        "boolean": "boolean",
    }
    found: dict[str, dict[str, str]] = {}
    tables = "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'"
    for table, column, data_type in query(
        f"SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ({tables}) ORDER BY table_name, ordinal_position"
    ):
        # Small or not, a whole number is one.
        found.setdefault(table, {})[column] = "integer" if data_type == "smallint" else data_type
    assert set(found) == set(TABLES) | {"sync_state", "sync_checks", "reports", "sheet_positions", "change_log"}
    assert found["sheet_positions"] == {"table_name": "text", "row_id": "uuid", "position": "integer"}
    assert found["reports"] == {"report_key": "text", "period": "text", "generated_at": "timestamp with time zone", "payload": "jsonb"}
    assert set(found["sync_checks"]) == {"check_key", "passed", "detail", "checked_at"}
    for table in TABLES:
        assert found[table] == {column: kinds[kind] for column, kind in columns(table).items()}, table
        assert list(found[table]) == list(columns(table)), f"{table}: the order of its columns"
    assert set(found["sync_state"]) == {"table_name", "last_pulled_at", "last_run_at", "rows_moved"}
    scales = {
        (table, column): (precision, scale)
        for table, column, precision, scale in query("SELECT table_name, column_name, numeric_precision, numeric_scale FROM information_schema.columns WHERE table_schema = 'public'")
    }
    for table in TABLES:
        for column, kind in columns(table).items():
            if kind == "money":
                assert scales[(table, column)] == (18, 2), (table, column)
            if kind == "rate":
                assert scales[(table, column)] == (20, 8), (table, column)


def test_every_foreign_key_is_deferred_and_the_soft_delete_keys_are_partial(query):
    keys = query("SELECT conrelid::regclass::text, condeferrable, condeferred FROM pg_constraint WHERE contype = 'f'")
    assert len(keys) == 44 and all(deferrable and deferred for _, deferrable, deferred in keys)
    assert {table for table, _, _ in keys} == {
        "account_types",
        "category_groups",
        "categories",
        "account_scopes",
        "exchange_rates",
        "accounts",
        "account_terms",
        "account_valuations",
        "account_checkpoints",
        "reconciliations",
        "goals",
        "owed",
        "owed_repayments",
        "recurring_skips",
        "recurring_exclusions",
        "payees",
        "recurring_transactions",
        "budgets",
        "transactions",
        "transaction_beneficiaries",
    }
    partial = dict(query("SELECT indexname, indexdef FROM pg_indexes WHERE indexdef LIKE '%UNIQUE%' AND indexdef LIKE '%WHERE%'"))
    assert set(partial) == {"uq_exchange_rates_day_currency", "uq_settings_key", "uq_transaction_beneficiaries_live"}
    assert "(transaction_id, beneficiary_key) WHERE (deleted_at IS NULL)" in partial["uq_transaction_beneficiaries_live"]
    unique = {name for (name,) in query("SELECT conname FROM pg_constraint WHERE contype = 'u' AND connamespace = 'public'::regnamespace")}
    assert unique == {
        "uq_account_type_groups_type_key",
        "uq_scopes_scope_key",
        "uq_category_kinds_kind_key",
        "uq_category_groups_category_key",
        "uq_category_groups_category_key_kind_key",
        "uq_account_types_subtype_key",
        "uq_categories_subcategory_key",
        "uq_currencies_currency_code",
        "uq_beneficiaries_beneficiary_key",
        "uq_accounts_id_currency",
    }


def test_first_pull_of_the_full_fixture_copies_every_row_of_every_table(connect, query, ledger):
    tables = read_tables(ledger.sheet("base"))
    moved = pull(connect(), tables)
    assert moved == {table: len(rows) for table, rows in tables.items()}
    assert moved["transactions"] == 7 and moved["categories"] == 66 and all(count > 0 for table, count in moved.items() if table != "account_checkpoints")
    for table in TABLES:
        assert query(f"SELECT count(*) FROM {table}")[0][0] == len(tables[table]), table
    assert pull_text(moved) == f"{sum(moved.values())} changed rows copied to Postgres (7 transactions)"
    assert _state(query) == {table: max((row["updated_at"] for row in rows), default=None) for table, rows in tables.items()}
    assert {moved for (moved,) in query("SELECT rows_moved FROM sync_state WHERE table_name = 'transactions'")} == {7}


def test_values_survive_the_round_trip_exactly(connect, query, ledger):
    tables = read_tables(ledger.sheet("base"))
    pull(connect(), tables)
    for table in TABLES:
        names = list(columns(table))
        stored = {
            row[names.index("id")]: dict(zip(names, row)) for row in query(f"SELECT {', '.join(name + '::text' if kind == 'uuid' else name for name, kind in columns(table).items())} FROM {table}")
        }
        assert stored == {row["id"]: row for row in tables[table]}, table
    transfer = query("SELECT from_amount, to_amount, occurred_at, payee_id, description, deleted_at FROM transactions WHERE id = %s", (ledger.ids["tx"]["transfer"],))[0]
    assert transfer == (Decimal("500.00"), Decimal("52750.55"), datetime(2026, 11, 6, 10, 0), None, None, None)
    assert type(transfer[0]) is Decimal and str(transfer[0]) == "500.00"
    assert query("SELECT is_active, opening_balance FROM accounts WHERE id = %s", (ledger.ids["bank"],)) == [(True, Decimal("1234.50"))]
    assert query("SELECT rate::text FROM exchange_rates ORDER BY rate_on DESC LIMIT 1") == [("8210.40123456",)]
    # An instant is stored in UTC whatever zone the session shows it in.
    assert query("SELECT to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS') FROM transactions WHERE id = %s", (ledger.ids["tx"]["salary"],)) == [("2026-11-19T12:00:12.000",)]


def test_second_pull_with_nothing_changed_moves_no_rows_and_leaves_the_cursors(connect, query, ledger):
    _pull(connect, ledger, "base")
    before = _state(query)
    moved = _pull(connect, ledger, "base")
    assert sum(moved.values()) == 0 and pull_text(moved) == "Nothing new to copy"
    assert _state(query) == before
    assert query("SELECT sum(rows_moved) FROM sync_state") == [(0,)]


def test_one_transactions_amount_changed_in_the_sheet_moves_one_row(connect, query, ledger):
    _pull(connect, ledger, "base")
    groceries = ledger.ids["tx"]["groceries"]
    assert query("SELECT from_amount FROM transactions WHERE id = %s", (groceries,)) == [(Decimal("54.20"),)]
    moved = _pull(connect, ledger, "amount_changed")
    assert _moved(moved) == {"transactions": 1}
    assert query("SELECT from_amount FROM transactions WHERE id = %s", (groceries,)) == [(Decimal("60.00"),)]
    assert query("SELECT count(*) FROM transactions") == [(7,)]


def test_a_transaction_soft_deleted_in_the_sheet_stays_with_deleted_at_and_leaves_the_balance(connect, query, ledger):
    _pull(connect, ledger, "amount_changed")
    card, dinner = ledger.ids["card"], ledger.ids["tx"]["dinner"]
    with connect().cursor() as cursor:
        assert store.balances(cursor)[card] == Decimal("-317.30")
    moved = _pull(connect, ledger, "deleted")
    assert _moved(moved) == {"transactions": 1}
    [(deleted_at, amount)] = query("SELECT deleted_at, from_amount FROM transactions WHERE id = %s", (dinner,))
    assert deleted_at is not None and amount == Decimal("31.00")
    assert query("SELECT count(*) FROM transactions") == [(7,)]
    with connect().cursor() as cursor:
        # 31.00 no longer counts against the card.
        assert store.balances(cursor)[card] == Decimal("-286.30") == ledger.balances("deleted")[card]


def test_a_split_changed_from_one_to_three_beneficiaries_has_exactly_three_rows(connect, query, ledger):
    groceries = ledger.ids["tx"]["groceries"]
    _pull(connect, ledger, "deleted")
    assert query("SELECT beneficiary_key, share_percent FROM transaction_beneficiaries WHERE transaction_id = %s AND deleted_at IS NULL", (groceries,)) == [("rohit", Decimal("100"))]
    moved = _pull(connect, ledger, "split_changed")
    assert _moved(moved) == {"transactions": 1, "transaction_beneficiaries": 4}
    live = query("SELECT beneficiary_key, share_percent FROM transaction_beneficiaries WHERE transaction_id = %s AND deleted_at IS NULL ORDER BY share_percent DESC, beneficiary_key", (groceries,))
    assert live == [("rohit", Decimal("34")), ("aryan", Decimal("33")), ("reena", Decimal("33"))]
    # The row it had before is kept, marked removed, as it is in the sheet.
    assert query("SELECT count(*) FROM transaction_beneficiaries WHERE transaction_id = %s AND deleted_at IS NOT NULL", (groceries,)) == [(1,)]


def test_a_changed_transactions_split_is_replaced_as_a_set(connect, query, ledger):
    groceries = ledger.ids["tx"]["groceries"]
    _pull(connect, ledger, "deleted")
    # A row PostgreSQL has for this transaction that the sheet does not.
    query(
        "INSERT INTO transaction_beneficiaries (transaction_id, beneficiary_key, share_percent, id, created_at, updated_at, deleted_at) "
        "VALUES (%s, 'aryan', 1, gen_random_uuid(), now(), now(), now())",
        (groceries,),
    )
    _pull(connect, ledger, "split_changed")
    sheet_rows = [row for row in read_tables(ledger.sheet("split_changed"))["transaction_beneficiaries"] if row["transaction_id"] == groceries]
    assert query("SELECT count(*) FROM transaction_beneficiaries WHERE transaction_id = %s", (groceries,)) == [(len(sheet_rows),)] == [(4,)]


def test_a_payee_merged_in_the_sheet_is_named_by_no_transaction_in_postgres(connect, query, ledger):
    merged, kept = ledger.ids["payee_merged"], ledger.ids["payee_kept"]
    _pull(connect, ledger, "split_changed")
    assert query("SELECT count(*) FROM transactions WHERE payee_id = %s", (merged,)) == [(1,)]
    assert query("SELECT count(*) FROM recurring_transactions WHERE payee_id = %s", (merged,)) == [(1,)]
    # An older transaction that only PostgreSQL holds: the sheet no longer has its row to repoint.
    query(
        """INSERT INTO transactions (occurred_at, timezone, subcategory_key, from_account_id, from_amount, payee_id, id, created_at, updated_at)
           VALUES ('2025-01-05T10:00', 'Europe/London', 'groceries', %s, 9.99, %s, gen_random_uuid(), now(), now())""",
        (ledger.ids["bank"], merged),
    )
    moved = _pull(connect, ledger, "merged")
    assert _moved(moved) == {"payees": 1, "transactions": 1, "recurring_transactions": 1}
    assert query("SELECT count(*) FROM transactions WHERE payee_id = %s", (merged,)) == [(0,)]
    assert query("SELECT count(*) FROM recurring_transactions WHERE payee_id = %s", (merged,)) == [(0,)]
    assert query("SELECT count(*) FROM transactions WHERE payee_id = %s", (kept,)) == [(3,)]
    assert query("SELECT merged_into_id::text, deleted_at IS NOT NULL FROM payees WHERE id = %s", (merged,)) == [(kept, True)]


def test_a_pull_that_fails_on_the_last_table_commits_nothing_and_a_rerun_succeeds(connect, query, ledger, monkeypatch):
    _pull(connect, ledger, "base")
    before = _state(query)
    real = store.upsert

    def fail_on_last(cursor, table, rows):
        if table == list(TABLES)[-1]:
            raise RuntimeError("injected")
        real(cursor, table, rows)

    monkeypatch.setattr(store, "upsert", fail_on_last)
    with pytest.raises(RuntimeError, match="injected"):
        _pull(connect, ledger, "split_changed")
    # The transactions table was written before the failure, and none of it is there.
    assert query("SELECT from_amount FROM transactions WHERE id = %s", (ledger.ids["tx"]["groceries"],)) == [(Decimal("54.20"),)]
    assert query("SELECT count(*) FROM transactions WHERE deleted_at IS NOT NULL") == [(0,)]
    assert _state(query) == before
    monkeypatch.undo()
    moved = _pull(connect, ledger, "split_changed")
    assert _moved(moved) == {"transactions": 2, "transaction_beneficiaries": 4}
    assert query("SELECT from_amount FROM transactions WHERE id = %s", (ledger.ids["tx"]["groceries"],)) == [(Decimal("60.00"),)]


def test_a_first_pull_that_fails_leaves_the_database_empty(connect, query, ledger, monkeypatch):
    monkeypatch.setattr(store, "replace_splits", lambda *args: (_ for _ in ()).throw(RuntimeError("injected")))
    with pytest.raises(RuntimeError):
        _pull(connect, ledger, "base")
    assert all(query(f"SELECT count(*) FROM {table}") == [(0,)] for table in [*TABLES, "sync_state"])


def test_a_row_that_breaks_a_reference_stops_the_pull_and_copies_nothing(connect, query, ledger):
    sheet = ledger.sheet("base")
    headers = sheet.grids["transactions"][0]
    sheet.grids["transactions"][1][headers.index("subcategory_key")] = "no-such-category"
    with pytest.raises(Exception) as raised:
        pull(connect(), read_tables(sheet))
    assert raised.value.diag.constraint_name == "fk_transactions_subcategory"
    assert query("SELECT count(*) FROM accounts") == [(0,)]


@pytest.mark.parametrize("name", ["base", "amount_changed", "deleted", "split_changed", "merged"])
def test_postgres_and_sheet_balances_agree_to_the_penny_for_every_account(connect, ledger, name):
    tables = read_tables(ledger.sheet(name))
    pull(connect(), tables)
    sheet_balances = ledger.balances(name)
    with connect().cursor() as cursor:
        computed = store.balances(cursor)
    # The sheet's side was worked out by the real Apps Script balance code when the fixture was made.
    assert computed == sheet_balances and len(computed) == 4
    assert all(str(value) == f"{value:.2f}" for value in computed.values())
    # The two-currency transfer: 500.00 pounds left the bank, 52,750.55 rupees arrived.
    assert computed[ledger.ids["rupees"]] == Decimal("87950.55")
    assert verify(connect(), tables, sheet_balances) == "7 sheet transactions all present in Postgres; row counts and 4 account balances agree"


def test_verify_with_a_tampered_postgres_row_fails_naming_the_table_the_id_and_both_values(connect, query, ledger):
    tables = read_tables(ledger.sheet("base"))
    pull(connect(), tables)
    salary = ledger.ids["tx"]["salary"]
    query("UPDATE transactions SET updated_at = updated_at + interval '1 second' WHERE id = %s", (salary,))
    with pytest.raises(VerifyFailure) as raised:
        verify(connect(), tables, ledger.balances("base"))
    assert str(raised.value) == f"transactions {salary}: updated_at is 2026-11-19T12:00:12.000+00:00 in the sheet and 2026-11-19T12:00:13.000+00:00 in Postgres"
    assert (raised.value.table, raised.value.row_id) == ("transactions", salary)


def test_verify_fails_on_a_missing_transaction_a_wrong_count_and_a_wrong_balance(connect, query, ledger):
    tables = read_tables(ledger.sheet("base"))
    balances = ledger.balances("base")
    pull(connect(), tables)
    bank = ledger.ids["bank"]

    # An amount changed behind sync's back: the stamps and counts still match, the balance does not.
    query("UPDATE transactions SET to_amount = to_amount + 0.01 WHERE id = %s", (ledger.ids["tx"]["salary"],))
    with pytest.raises(VerifyFailure) as raised:
        verify(connect(), tables, balances)
    assert str(raised.value) == f"Northern Current (accounts {bank}): the balance is 6880.23 in the sheet and 6880.24 in Postgres"
    query("UPDATE transactions SET to_amount = to_amount - 0.01 WHERE id = %s", (ledger.ids["tx"]["salary"],))
    verify(connect(), tables, balances)

    # An account the sheet reports that PostgreSQL does not have, and the other way round.
    with pytest.raises(VerifyFailure, match="the balance is 1.00 in the sheet and missing in Postgres"):
        verify(connect(), tables, {**balances, "00000000-0000-4000-8000-00000000000a": Decimal("1")})
    with pytest.raises(VerifyFailure, match=re.escape(f"Northern Current (accounts {bank}): the balance is missing in the sheet and 6880.23 in Postgres")):
        verify(connect(), tables, {account: value for account, value in balances.items() if account != bank})

    query("UPDATE budgets SET deleted_at = now() WHERE start_month = '2026-12-01'")
    with pytest.raises(VerifyFailure) as raised:
        verify(connect(), tables, balances)
    assert str(raised.value) == "budgets: the number of rows is 2 in the sheet and 1 in Postgres"
    query("UPDATE budgets SET deleted_at = NULL")

    query("DELETE FROM transaction_beneficiaries")
    query("DELETE FROM transactions WHERE id = %s", (ledger.ids["tx"]["adjustment"],))
    with pytest.raises(VerifyFailure) as raised:
        verify(connect(), tables, balances)
    assert str(raised.value) == f"transactions {ledger.ids['tx']['adjustment']}: updated_at is 2026-11-19T12:00:18.000+00:00 in the sheet and missing in Postgres"


def test_only_the_splits_of_live_transactions_count(connect, query, ledger):
    tables = read_tables(ledger.sheet("base"))
    pull(connect(), tables)
    transaction = query("SELECT transaction_id::text FROM live_transaction_beneficiaries ORDER BY created_at, id LIMIT 1")[0][0]
    held, live = (query(f"SELECT count(*) FROM {name}")[0][0] for name in ("transaction_beneficiaries", "live_transaction_beneficiaries"))
    shares = query("SELECT count(*) FROM live_transaction_beneficiaries WHERE transaction_id = %s", (transaction,))[0][0]

    # The splits of a deleted transaction stay, and nothing counts them.
    query("UPDATE transactions SET deleted_at = now() WHERE id = %s", (transaction,))
    with connect().cursor() as cursor:
        assert store.row_counts(cursor)["transaction_beneficiaries"] == held
        assert store.row_counts(cursor, live_only=True)["transaction_beneficiaries"] == store.window_counts(cursor, None)["transaction_beneficiaries"] == live - shares
    # Verify counts both sides so: one split too few on a live transaction is a difference.
    query("UPDATE transactions SET deleted_at = NULL WHERE id = %s", (transaction,))
    query("UPDATE transaction_beneficiaries SET deleted_at = now() WHERE transaction_id = %s", (transaction,))
    with pytest.raises(VerifyFailure, match=f"transaction_beneficiaries: the number of rows is {live} in the sheet and {live - shares} in Postgres"):
        verify(connect(), tables, ledger.balances("base"))


def test_what_counts_splits_reads_the_view():
    # Only what copies, replaces or removes rows names the table itself.
    for folder in ("views", "reports"):
        for path in (MODULE_ROOT / folder).glob("*.py"):
            assert "transaction_beneficiaries" not in path.read_text(encoding="utf-8").replace("live_transaction_beneficiaries", ""), path.name


def test_a_whole_run_pulls_then_verifies_and_a_second_run_finds_nothing(connect, query, ledger):
    sources = plain_sources(connect, lambda: ledger.sheet("merged"), lambda: ledger.balances("merged"))
    first = run_sync(sources)
    assert [(step["name"], step["status"]) for step in first] == [("Pull", "done"), ("Verify", "done"), ("Rates", "done"), ("Checkpoint", "done"), ("Prune", "done"), ("Reports", "done")]
    # Nothing is before the cut-off yet, so nothing is frozen and nothing leaves the sheet.
    assert [step["text"] for step in first[3:5]] == ["No account has history before 1 Jul 2026: nothing to move out of the sheet", "Nothing to remove"]
    assert first[0]["text"].endswith("changed rows copied to Postgres (7 transactions)")
    assert first[1]["text"] == "7 sheet transactions all present in Postgres; row counts and 4 account balances agree"
    second = run_sync(sources)
    assert [(step["status"], step["text"]) for step in second][0] == ("done", "Nothing new to copy")
    assert second[1]["status"] == "done"
    with connect().cursor() as cursor:
        assert store.months(cursor) == ["2026-11"]


def test_a_run_whose_verify_fails_keeps_the_pull_and_says_what_differs(connect, query, ledger):
    wrong = {**ledger.balances("base"), ledger.ids["card"]: Decimal("-300.00")}
    steps = run_sync(plain_sources(connect, lambda: ledger.sheet("base"), lambda: wrong))
    assert [step["status"] for step in steps] == ["done", "failed", "not_run", "not_run", "not_run", "not_run"]
    assert steps[1]["text"] == f"Blue Card (accounts {ledger.ids['card']}): the balance is -300.00 in the sheet and -317.30 in Postgres"
    assert query("SELECT passed, detail FROM sync_checks WHERE check_key = 'balances'") == [(False, steps[1]["text"])]
    # A failure stops the run without undoing earlier steps.
    assert query("SELECT count(*) FROM transactions") == [(7,)]


def test_a_sheet_row_that_cannot_be_read_fails_pull_before_anything_is_written(connect, query, ledger):
    sheet = ledger.sheet("base")
    headers = sheet.grids["transactions"][0]
    sheet.grids["transactions"][3][headers.index("from_amount")] = "twenty"
    steps = run_sync(plain_sources(connect, lambda: sheet, dict))
    assert [(step["status"], step["text"]) for step in steps] == [("failed", "transactions row 4: from_amount is not an amount with at most 2 decimal places")] + [("not_run", "Not run")] * 5
    assert query("SELECT count(*) FROM account_types") == [(0,)]


def test_a_reference_postgres_would_refuse_stops_the_sync_by_tab_row_and_column_never_by_value(connect, ledger):
    sheet = ledger.sheet("base")
    headers = sheet.grids["transactions"][0]
    sheet.grids["transactions"][1][headers.index("subcategory_key")] = "no-such-category"
    steps = run_sync(plain_sources(connect, lambda: sheet, dict))
    assert steps[0] == {
        "key": "pull",
        "name": "Pull",
        "status": "failed",
        "text": "transactions row 2: subcategory_key is not in categories. Nothing was copied. Correct it in the sheet, then sync again",
    }
    assert "no-such-category" not in steps[0]["text"]


def test_each_pull_keeps_where_every_row_sits_in_its_tab(live, connect, query):
    """A restore puts rows back in this order: for account_scopes and exchange_rates the order of the
    tab is the order the app lists them in."""
    from tests.stress import ALL_DONE, statuses, sync

    def held(table: str, tabs: dict) -> list[str]:
        # Rows that left the sheet in the same run (old rates) keep the place they had; they are not restored.
        there = {row["id"] for row in tabs[table]}
        return [row_id for (row_id,) in query("SELECT row_id::text FROM sheet_positions WHERE table_name = %s ORDER BY position", (table,)) if row_id in there]

    assert statuses(sync(live, connect)) == ALL_DONE
    tabs = live.tabs()
    for table in ("account_scopes", "exchange_rates", "transactions", "categories"):
        assert held(table, tabs) == [row["id"] for row in tabs[table]], table
        assert len(tabs[table]) > 1, table
    # A row added: the next pull has it, last.
    made = live.post(action="create_transaction", subcategory_key="groceries", from_account_id=live.ids["bank"], from_amount="1", occurred_at="2026-10-20T10:00")
    assert made["ok"] is True
    assert statuses(sync(live, connect)) == ALL_DONE
    tabs = live.tabs()
    assert held("transactions", tabs) == [row["id"] for row in tabs["transactions"]]
    assert held("transactions", tabs)[-1] == made["data"]["id"]
