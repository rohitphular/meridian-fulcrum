"""The rules (database/rules.py) hold in three places alike: the job's check of the sheet, the app's own check
of it (api/sheet-rules.gs), and PostgreSQL. Every rule is broken once, in a book with a row in every tab."""

from __future__ import annotations

import json
from datetime import timedelta
from decimal import Decimal
from typing import Any
from uuid import uuid4

import pytest

from database.rules import RULES, needs
from database.tables import TABLES
from sheets.check import check
from sheets.client import read_tables
from sync.run import Sources, run_sync
from tests.integration.conftest import database, psycopg2, stand_in
from tests.rule_cases import breaking, cases
from tests.support import no_rates


def _ok(answer):
    assert answer["ok"] is True, answer
    return answer["data"]


@pytest.fixture(scope="module")
def book():
    """A stand-in sheet with at least one live row in every tab."""
    with stand_in() as live:
        ids = live.ids
        _ok(live.post(action="create_project", name="Lakes trip", type_key="trip", starts_on="2026-10-01", request_id=str(uuid4())))
        _ok(live.post(action="create_goal", name="Trip", kind="save", account_id=ids["rupees"], target_amount="250000", start_amount="0", request_id=str(uuid4())))
        _ok(live.post(action="set_budget", subcategory_key="groceries", amount="150", month="2026-10"))
        owed = _ok(live.post(action="create_owed", person="Mina", reason="Dinner", amount="84.50", currency_code="GBP", owed_on="2026-10-01", request_id=str(uuid4())))
        _ok(live.post(action="repay_owed", id=owed["id"], amount="20", paid_on="2026-10-02", request_id=str(uuid4())))
        rent = _ok(
            live.post(
                action="create_recurring",
                name="Rent",
                subcategory_key="rent",
                from_account_id=ids["bank"],
                amount="900",
                frequency="monthly",
                day_of_month="1",
                start_on="2026-06-01",
                end_on="",
                request_id=str(uuid4()),
            )
        )
        _ok(live.post(action="skip_recurring", id=rent["id"], date="2026-11-01"))
        live.control(op="make", tab="recurring_exclusions")
        live.control(op="row", tab="recurring_exclusions", row={"recurring_id": rent["id"], "transaction_id": live.tabs()["transactions"][0]["id"]})
        _ok(live.post(action="save_reconciliation", account_id=ids["fresh"], statement_date="2026-10-18", statement_balance="195.80", request_id=str(uuid4())))
        _ok(live.post(action="update_setting", key="home_timezone", value="Europe/London"))
        for tab, row in (
            ("account_checkpoints", {"account_id": ids["bank"], "checkpoint_on": "2026-06-01", "balance": 1000.10}),
            (
                "account_terms",
                {
                    "account_id": ids["bank"],
                    "valid_from": "2026-06-01",
                    "interest_rate": 21.9,
                    "rate_type": "variable",
                    "credit_limit": 3000,
                    "statement_day": 12,
                    "term_months": 12,
                    "original_principal": 100,
                },
            ),
        ):
            live.control(op="make", tab=tab)
            live.control(op="row", tab=tab, row=row)
        yield live


def _said_by_both(live):
    """What the job's check and the app's say of the sheet: [(tab, row, what)], once each, and alike."""
    job = [(problem.table, problem.row, problem.what) for problem in check(read_tables(live.sheet()))]
    app = [(problem["tab"], problem["row"], problem["what"]) for problem in live.control(op="rules")["problems"]]
    assert sorted(job) == sorted(app)
    return job


def test_the_two_lists_of_rules_are_one(book):
    rules = book.control(op="rules")["rules"]
    assert rules == json.loads(json.dumps(RULES))
    assert list(rules) == list(TABLES) or set(rules) == set(TABLES)


def test_a_book_the_app_wrote_breaks_no_rule(book):
    assert all(book.tabs()[table] for table in TABLES)
    assert _said_by_both(book) == []


@pytest.mark.parametrize(("table", "name", "rule"), cases(), ids=lambda value: value if isinstance(value, str) else "")
def test_a_broken_rule_is_named_alike_by_the_job_and_the_app(book, table, name, rule):
    row = next(row for row in book.tabs()[table] if row["deleted_at"] == "")
    change = {name: None} if rule is None else breaking(rule, row)
    for column, value in change.items():
        book.cell(table, row["id"], column, "" if value is None else value)
    try:
        said = _said_by_both(book)
    finally:
        for column in change:
            book.cell(table, row["id"], column, row[column] if not isinstance(row[column], Decimal) else float(row[column]))
    column = name if rule is None else rule[2]
    assert any(tab == table and what.startswith(column) for tab, _, what in said), said
    assert _said_by_both(book) == []


def _copy(row, **more):
    return {**{column: float(value) if isinstance(value, Decimal) else value for column, value in row.items() if column not in ("id", "created_at", "updated_at")}, **more}


@pytest.mark.parametrize(("table", "unique"), [(table, unique) for table in RULES for unique in RULES[table].get("unique", [])], ids=lambda value: value if isinstance(value, str) else value[0])
def test_a_repeat_is_named_alike_and_a_deleted_row_counts_only_where_it_should(book, table, unique):
    _, columns, among = unique
    row = next(row for row in book.tabs()[table] if row["deleted_at"] == "" and all(row[column] != "" for column in columns))
    for deleted in (False, True):
        book.control(op="row", tab=table, row=_copy(row, **({"deleted_at": "2026-10-20T10:00:00.000Z"} if deleted else {})))
        said = [what for tab, _, what in _said_by_both(book) if tab == table and what.startswith(" and ".join(columns))]
        book.control(op="unrow", tab=table)
        assert len(said) == (0 if deleted and among != "all" else 1), said


def test_what_only_the_app_can_compare_is_named_too(book):
    tabs = book.tabs()
    budget = next(row for row in tabs["budgets"] if row["deleted_at"] == "")
    shop = next(row for row in tabs["transactions"] if row["subcategory_key"] == "groceries" and row["deleted_at"] == "")
    for table, row, what in (
        ("budgets", _copy(budget, start_month="2026-12-01"), "start_month is inside the period of row"),
        ("payees", _copy(tabs["payees"][0], name=f"  {tabs['payees'][0]['name'].upper()}! "), "name is the same as on row"),
        ("projects", _copy(tabs["projects"][0], name="L\u00e0kes-Trip", request_id=""), "name is the same as on row"),
        ("accounts", _copy(tabs["accounts"][0]), "name is the same as on row"),
        ("account_terms", _copy(tabs["account_terms"][0]), "valid_from is inside the period of row"),
        ("transactions", _copy(shop, request_id="", import_ref=""), "it has no live row in transaction_beneficiaries"),
    ):
        book.control(op="row", tab=table, row=row)
        said = _said_by_both(book)
        book.control(op="unrow", tab=table)
        assert [(tab, text[: len(what)]) for tab, _, text in said] == [(table, what)], said
    split = next(row for row in tabs["transaction_beneficiaries"] if row["deleted_at"] == "")
    book.cell("transaction_beneficiaries", split["id"], "share_percent", 40)
    said = _said_by_both(book)
    book.cell("transaction_beneficiaries", split["id"], "share_percent", float(split["share_percent"]))
    assert [what for _, _, what in said] == ["its shares in transaction_beneficiaries do not come to 100"]


def test_everything_postgres_would_refuse_is_named_at_once_and_nothing_is_copied(live, connect, query):
    shop = next(row for row in live.tabs()["transactions"] if row["subcategory_key"] == "groceries")
    live.cell("transactions", shop["id"], "subcategory_key", "secret-word")
    live.cell("accounts", live.ids["card"], "currency_code", "XXX")
    steps = run_sync(Sources(connect=connect, sheet=live.sheet, backend=live.backend, rates=no_rates, now=lambda: live.now))
    assert steps[0]["status"] == "failed"
    assert "currency_code is not in currencies" in steps[0]["text"] and "subcategory_key is not in categories" in steps[0]["text"]
    assert "secret" not in steps[0]["text"] and "Nothing was copied" in steps[0]["text"]
    assert query("SELECT count(*) FROM accounts") == [(0,)]


def test_a_row_that_can_be_kept_but_counts_wrongly_is_said_and_the_sync_goes_on(live, connect, query):
    split = live.tabs()["transaction_beneficiaries"][0]
    live.cell("transaction_beneficiaries", split["id"], "share_percent", 40)
    steps = run_sync(Sources(connect=connect, sheet=live.sheet, backend=live.backend, rates=no_rates, now=lambda: live.now))
    assert [step["status"] for step in steps] == ["done"] * 6
    assert "1 row needs a look in the sheet: transactions row" in steps[0]["text"]


def test_rows_only_postgres_still_has_can_be_named_and_can_be_repeated(live, connect):
    """History leaves the sheet: what stays may name it, and may not repeat it."""
    sources = Sources(connect=connect, sheet=live.sheet, backend=live.backend, rates=no_rates, now=lambda: live.now)
    assert run_sync(sources)[0]["status"] == "done"
    rate = live.tabs()["exchange_rates"][0]
    live.cell("exchange_rates", rate["id"], "updated_at", (live.now + timedelta(days=1)).isoformat())
    live.control(op="cell", tab="exchange_rates", id=rate["id"], column="id", value=str(uuid4()))
    steps = run_sync(sources)
    assert steps[0]["status"] == "failed" and "are the same as on a row only Postgres still has" in steps[0]["text"]


# ── PostgreSQL itself ─────────────────────────────────────────────────────────


@pytest.fixture(scope="module")
def copied(book, postgres_cluster):
    """A database with the whole book in it, and what runs one statement in a transaction that is always undone."""
    with database(postgres_cluster) as connect:
        steps = run_sync(Sources(connect=connect, sheet=book.sheet, backend=book.backend, rates=no_rates, now=lambda: book.now))
        assert [step["status"] for step in steps[:2]] == ["done", "done"], steps
        connection = connect()

        def refused(statement: str, parameters: tuple) -> Any:
            """What PostgreSQL says of a change by the time it would be kept; None when it takes it."""
            try:
                with connection.cursor() as cursor:
                    cursor.execute(statement, parameters)
                    cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
                return None
            except psycopg2.Error as error:
                return error.diag
            finally:
                connection.rollback()

        def rows(statement: str, parameters: tuple = ()) -> list[tuple]:
            with connection.cursor() as cursor:
                cursor.execute(statement, parameters)
                found = cursor.fetchall()
            connection.rollback()
            return found

        yield refused, rows


@pytest.mark.parametrize(("table", "name", "rule"), cases(), ids=lambda value: value if isinstance(value, str) else "")
def test_postgres_refuses_what_the_rules_refuse(copied, table, name, rule):
    refused, rows = copied
    names = [column for (column,) in rows("SELECT column_name FROM information_schema.columns WHERE table_name = %s", (table,))]
    (found,) = rows(f"SELECT {', '.join(f'{column}::text' for column in names)} FROM {table} WHERE deleted_at IS NULL ORDER BY created_at, id LIMIT 1")
    row = dict(zip(names, found, strict=True))
    change = {name: None} if rule is None else breaking(rule, row)
    said = refused(f"UPDATE {table} SET {', '.join(f'{column} = %s' for column in change)} WHERE id = %s", (*change.values(), row["id"]))
    if rule is None:
        assert (said.column_name, said.table_name) == (name, table)
    elif rule[1] in ("whole", "places"):
        # PostgreSQL would round these: the job refuses them before it is asked.
        assert said is None or said.constraint_name is not None
    else:
        assert said is not None and said.table_name == table
        broken = {f"ck_{table}_{other[0]}" for other in RULES[table]["checks"] if change.keys() & {other[2], *(part for part in other[3:] if isinstance(part, str))}}
        assert said.constraint_name in broken, said.constraint_name


def test_postgres_has_exactly_these_rules(copied):
    _, rows = copied
    checks = {name for (name,) in rows("SELECT conname FROM pg_constraint WHERE contype = 'c' AND connamespace = 'public'::regnamespace AND conrelid <> 'change_log'::regclass")}
    assert checks == {f"ck_{table}_{rule[0]}" for table in RULES for rule in RULES[table].get("checks", []) if rule[1] not in ("whole", "places")}
    required = set(rows("SELECT table_name::text, column_name::text FROM information_schema.columns WHERE table_schema = 'public' AND is_nullable = 'NO'"))
    assert {(table, column) for table, column in required if table in RULES} == {(table, column) for table in RULES for column in [*needs(table), "id", "updated_at"]}
    once = {name[3:] for (name,) in rows("SELECT conname FROM pg_constraint WHERE contype IN ('u', 'x') AND connamespace = 'public'::regnamespace")}
    once |= {name[3:] for (name,) in rows("SELECT indexname FROM pg_indexes WHERE indexname LIKE 'uq\\_%%'")}
    assert once == {f"{table}_{rule[0]}" for table in RULES for rule in RULES[table].get("unique", [])} - {"budgets_subcategory_start"} | {
        "budgets_one_at_a_time",
        "account_terms_one_at_a_time",
        "accounts_id_currency",
        "category_groups_category_key_kind_key",
    }
    refs = {
        (table, column, target)
        for table, column, target in rows(
            """SELECT c.conrelid::regclass::text, a.attname::text, c.confrelid::regclass::text FROM pg_constraint c
           JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey) WHERE c.contype = 'f'"""
        )
    }
    assert refs == {(table, column, target[0]) for table in RULES for column, target in RULES[table].get("refs", {}).items()} | {
        ("goals", "currency_code", "accounts"),
        ("reconciliations", "currency_code", "accounts"),
        ("categories", "kind_key", "category_groups"),
    }


@pytest.mark.parametrize(("table", "unique"), [(table, unique) for table in RULES for unique in RULES[table].get("unique", [])], ids=lambda value: value if isinstance(value, str) else value[0])
def test_postgres_refuses_a_repeat_and_takes_one_that_is_deleted(copied, table, unique):
    refused, rows = copied
    _, columns, among = unique
    names = [column for (column,) in rows("SELECT column_name FROM information_schema.columns WHERE table_name = %s", (table,)) if column not in ("id", "deleted_at")]
    full = " AND ".join(f"{column} IS NOT NULL" for column in columns)
    again = f"INSERT INTO {table} (id, deleted_at, {', '.join(names)}) SELECT gen_random_uuid(), %s, {', '.join(names)} FROM {table} WHERE deleted_at IS NULL AND {full} LIMIT 1"
    live = refused(again, (None,))
    assert live is not None and live.table_name == table and live.constraint_name[:3] in ("uq_", "ex_")
    assert (refused(again, ("2026-10-20T10:00:00Z",)) is None) is (among != "all")


def test_a_budget_shortened_and_the_next_one_begun_arrive_together(copied, postgres_cluster):
    """The order the rows come in does not matter; what is left at the end does."""
    refused, rows = copied
    (budget,) = rows("SELECT id::text FROM budgets WHERE deleted_at IS NULL LIMIT 1")[0]
    after = """INSERT INTO budgets (id, created_at, updated_at, subcategory_key, amount, currency_code, start_month)
               SELECT gen_random_uuid(), now(), now(), subcategory_key, 200, currency_code, '2027-03-01' FROM budgets WHERE id = %s"""
    assert refused(after, (budget,)).constraint_name == "ex_budgets_one_at_a_time"
    assert refused(after + "; UPDATE budgets SET end_month = '2027-02-01' WHERE id = %s", (budget, budget)) is None
    assert refused(after + "; UPDATE budgets SET end_month = '2027-03-01' WHERE id = %s", (budget, budget)).constraint_name == "ex_budgets_one_at_a_time"


@pytest.mark.parametrize("table", ["goals", "reconciliations"])
def test_an_amount_in_another_currency_than_its_account_is_refused_everywhere(book, copied, table):
    refused, rows = copied
    row = next(row for row in book.tabs()[table] if row["deleted_at"] == "")
    other = next(code for code in ("INR", "GBP") if code != row["currency_code"])
    book.cell(table, row["id"], "currency_code", other)
    try:
        said = _said_by_both(book)
    finally:
        book.cell(table, row["id"], "currency_code", row["currency_code"])
    assert [(tab, what) for tab, _, what in said] == [(table, "currency_code is not that of the row in accounts")]
    assert refused(f"UPDATE {table} SET currency_code = %s WHERE id = %s", (other, row["id"])).constraint_name == f"fk_{table}_account"
    # The account cannot move away from them either.
    assert refused("UPDATE accounts SET currency_code = %s WHERE id = %s", (other, row["account_id"])).constraint_name.endswith("_account")
