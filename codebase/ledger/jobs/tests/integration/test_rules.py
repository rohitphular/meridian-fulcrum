"""The rules (database/rules.py) hold in three places alike: the job's check of the sheet, the app's own check
of it (api/sheet-rules.gs), and PostgreSQL. Every rule is broken once, in a book with a row in every tab."""

from __future__ import annotations

import json
from datetime import timedelta
from decimal import Decimal
from uuid import uuid4

import pytest

from database.rules import RULES
from database.tables import TABLES
from sheets.check import check
from sheets.client import read_tables
from sync.run import Sources, run_sync
from tests.integration.conftest import stand_in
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
        _ok(live.post(action="create_owed", person="Mina", reason="Dinner", amount="84.50", currency_code="GBP", owed_on="2026-10-01"))
        _ok(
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
        _ok(live.post(action="save_reconciliation", account_id=ids["fresh"], statement_date="2026-10-18", statement_balance="195.80", request_id=str(uuid4())))
        _ok(live.post(action="update_setting", key="home_timezone", value="Europe/London"))
        for tab, row in (
            ("account_checkpoints", {"account_id": ids["bank"], "checkpoint_on": "2026-06-01", "balance": 1000.10}),
            ("account_terms", {"account_id": ids["card"], "interest_rate": 21.9, "rate_type": "variable", "credit_limit": 3000, "statement_day": 12, "term_months": 12, "original_principal": 100}),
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
        ("account_terms", _copy(tabs["account_terms"][0]), "account_id is the same as on row"),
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
