"""The reports: figures that need more history than the sheet keeps, worked out from PostgreSQL.

Each report is one function, `(connection, today, display_currency) → [(period, payload)]`. It reads the
full history, writes nothing and ends its own read transaction. `period` is a month (yyyy-MM) or `all`;
a report too long for one cell continues on further rows, `all-2`, `all-3`… (`paged`).
A payload is plain JSON, ready to be shown: every amount is decimal text with its currency code beside
it (`currency`), and every payload names the `display_currency` it was worked out in. An amount in
another currency is converted at the rate on its own transaction's day, as the sheet's screens do.

A new report is a new function and a new entry in REPORTS; no table changes.

The arithmetic is the sheet's own (views/figures.py), so a month reads here exactly as Home showed it
while the sheet still held it.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import database.store as store
from reports.archive import ARCHIVE, archive_rows
from reports.history import HISTORY, HISTORY_COLUMNS, add_lines, history_pages
from views.figures import (
    BORROWING,
    DEBT_COST_CATEGORY,
    DEBT_REPAYMENT,
    INCOME,
    INVESTMENT_TYPE,
    LIABILITY_TYPE,
    SELF_RELATIONSHIP,
    SPENDING,
    Book,
    NoRate,
    amount_text,
    js_round,
    load,
    month_figures,
    number,
    round_money,
    text_of,
)

MONTHLY, NET_WORTH, PAYEES, BENEFICIARIES, DEBTS, RECURRING = "monthly-summary", "net-worth", "payee-totals", "beneficiary-totals", "debt-cost", "recurring-use"
VALUATION_CARRY = "valuation-carry"
PERIOD_ALL = "all"
# payee-totals names every payee that was ever used. The three `_before` columns cover only the
# transactions dated before the cut-off: what the sheet no longer holds.
PAYEE_COLUMNS = ("id", "name", "used", "spent", "received", "first_on", "last_on", "used_before", "spent_before", "received_before")
RECURRING_COLUMNS = ("id", "used")
# A sheet cell holds 50,000 characters and the sheet's server takes 45,000; a payload stays well inside.
PAYLOAD_LIMIT = 40_000
# What a page of a long report may spend on its rows; the rest of the limit is for everything around them.
PAGE_ROOM = PAYLOAD_LIMIT - 2_000

Payload = dict[str, Any]
Report = Callable[[Any, date, str], list[tuple[str, Payload]]]


def payload_size(payload: Payload) -> int:
    """The length of a payload as the sheet's cell will hold it."""
    return len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))


def _book(conn: Any, today: date, display: str) -> Book:
    try:
        with conn.cursor() as cursor:
            return load(cursor, today, display)
    finally:
        conn.rollback()


def _cutoff(conn: Any) -> date | None:
    """The sheet's cut-off as PostgreSQL knows it: the date its newest checkpoints carry."""
    try:
        with conn.cursor() as cursor:
            return store.checkpoint_cutoff(cursor)
    finally:
        conn.rollback()


def page_period(page: int) -> str:
    """The period a page of a long report is stored under: `all`, then `all-2`, `all-3`…"""
    return PERIOD_ALL if page == 1 else f"{PERIOD_ALL}-{page}"


def paged(rows: list[list[Any]], room: int = PAGE_ROOM) -> list[list[list[Any]]]:
    """Rows in their order, cut into pages whose text each fits `room`. Always at least one page."""
    pages: list[list[list[Any]]] = [[]]
    size = 0
    for row in rows:
        length = len(json.dumps(row, ensure_ascii=False, separators=(",", ":"))) + 1
        if pages[-1] and size + length > room:
            pages.append([])
            size = 0
        pages[-1].append(row)
        size += length
    return pages


def _pence(amount: float) -> Decimal:
    """An amount already rounded to the penny, as an exact decimal."""
    return Decimal(amount_text(amount))


def _money(amount: Decimal) -> str:
    return f"{amount:.2f}"


def _in(book: Book, amount: float, account_id: str | None, target: str, day: date, missing: dict[str, bool]) -> float | None:
    """An amount of an account's currency in `target` at the rate on `day`; None (and the currency
    remembered) when there is no account or no rate."""
    account = book.account_of.get(account_id or "")
    if account is None:
        return None
    currency = text_of(account["currency_code"])
    try:
        return book.convert(amount, currency, target, day)
    except NoRate:
        missing[currency] = True
        return None


# ── monthly-summary ───────────────────────────────────────────────────────────


def _months_between(first: str, last: str) -> list[str]:
    """Every month (yyyy-MM) from `first` to `last`, both included."""
    start, end = (int(month[:4]) * 12 + int(month[5:7]) - 1 for month in (first, last))
    return [f"{index // 12:04d}-{index % 12 + 1:02d}" for index in range(start, end + 1)]


def monthly_summary(conn: Any, today: date, display: str) -> list[tuple[str, Payload]]:
    """One row per month from the first with a transaction to the last: exactly Home's figures for that month.
    A month in between with nothing in it has a row of zeros, so the sheet can tell it from one it knows nothing of."""
    book = _book(conn, today, display)
    rows = []
    recorded = sorted({row["at"][:7] for row in book.transactions if row["at"] != ""})
    for month in _months_between(recorded[0], recorded[-1]) if recorded else []:
        figures = month_figures(book, month)
        categories = [{"key": entry["key"], "label": entry["label"], "amount": round_money(entry["amount"])} for entry in figures["categories"]]
        # Largest first, then by name, as Home lists them.
        categories = sorted(sorted((entry for entry in categories if entry["amount"] > 0), key=lambda entry: entry["label"]), key=lambda entry: -entry["amount"])
        rows.append(
            (
                month,
                {
                    "display_currency": display,
                    "currency": display,
                    "month": month,
                    "count": figures["count"],
                    "income": amount_text(figures["income"]),
                    "spending": amount_text(figures["spending"]),
                    "essential": amount_text(figures["essential"]),
                    "discretionary": amount_text(figures["discretionary"]),
                    "debt_repaid": amount_text(figures["repaid"]),
                    # Paid to cards: not in debt_repaid, and not taken off left_over.
                    "paid_to_cards": amount_text(figures["cards"]),
                    # Repayments that paid interest and fees added to a debt: in spending, so not in debt_repaid.
                    "cost_repaid": amount_text(figures["cost_repaid"]),
                    "invested": amount_text(figures["invested"]),
                    "borrowed": amount_text(figures["borrowed"]),
                    "left_over": amount_text(figures["left"]),
                    "categories": [{**entry, "amount": amount_text(entry["amount"])} for entry in categories],
                    "missing_rates": sorted(figures["missing"]),
                },
            )
        )
    return rows


# ── net-worth ─────────────────────────────────────────────────────────────────


def _month_end(year: int, month: int) -> date:
    return (date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)) - timedelta(days=1)


def net_worth(conn: Any, today: date, display: str) -> list[tuple[str, Payload]]:
    """One row per month from the first day anything is tracked to this month: what was owned, what was
    owed and the difference at the month's end (today, for this month).

    An account counts from its tracking day until it is closed. Its value on the day is its balance
    then (opening balance + received − sent up to and including the day), or for an investment the
    latest valuation on or before the day plus what moved on the days after that valuation; your share
    of it is converted at that day's rate.
    """
    book = _book(conn, today, display)
    moves = sorted((row for row in book.transactions if row["occurred_at"] is not None), key=lambda row: row["occurred_at"])
    starts = [account["tracking_from"].date() for account in book.accounts if account["tracking_from"] is not None] + [row["occurred_at"].date() for row in moves[:1]]
    if not starts or min(starts) > today:
        return []
    balances: dict[str, Decimal] = {account["id"]: account["opening_balance"] or Decimal(0) for account in book.accounts}
    rows, moved = [], 0
    year, month = min(starts).year, min(starts).month
    while (year, month) <= (today.year, today.month):
        as_of = min(_month_end(year, month), today)
        while moved < len(moves) and moves[moved]["occurred_at"].date() <= as_of:
            row = moves[moved]
            if row["to_account_id"] in balances:
                balances[row["to_account_id"]] += row["to_amount"] or Decimal(0)
            if row["from_account_id"] in balances:
                balances[row["from_account_id"]] -= row["from_amount"] or Decimal(0)
            moved += 1
        owned = owed = 0.0
        missing: dict[str, bool] = {}
        for account in book.accounts:
            type_key = book.subtype_types.get(text_of(account["subtype_key"]), "")
            started, closed = account["tracking_from"], account["closed_on"]
            if type_key == "" or (started is not None and started.date() > as_of):
                continue
            if (closed is not None and closed <= as_of) or (closed is None and account["is_active"] is not True):
                continue
            value = float(balances[account["id"]])
            if type_key == INVESTMENT_TYPE:
                valued = book.valued(account["id"], as_of)
                value = value if valued is None else valued
            share = _in(book, value * number(account["ownership_percent"]) / 100, account["id"], display, as_of, missing)
            if share is None:
                continue
            # To the penny before it is added, as the sheet's server adds it (netWorthContribution_).
            share = round_money(share)
            if type_key == LIABILITY_TYPE:
                owed -= share
            else:
                owned += share
        owned, owed = round_money(owned), round_money(owed)
        period = f"{year:04d}-{month:02d}"
        rows.append(
            (
                period,
                {
                    "display_currency": display,
                    "currency": display,
                    "month": period,
                    "as_of": as_of.isoformat(),
                    "owned": amount_text(owned),
                    "owed": amount_text(owed),
                    "net_worth": amount_text(round_money(owned - owed)),
                    "missing_rates": sorted(missing),
                },
            )
        )
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return rows


# ── payee-totals ──────────────────────────────────────────────────────────────


def payee_pages(display: str, ranked: list[dict[str, Any]], cutoff: date | None, missing: dict[str, bool], room: int = PAGE_ROOM) -> list[tuple[str, Payload]]:
    """payee-totals as its rows: every payee, most spent first, over as many pages as that takes. The
    first page (`all`) says how many pages there are, the cut-off the `_before` columns were worked
    out at, and the total over everyone."""
    rows = [
        [
            entry["id"],
            entry["name"],
            entry["used"],
            _money(entry["spent"]),
            _money(entry["received"]),
            entry["first"].isoformat(),
            entry["last"].isoformat(),
            entry["used_before"],
            _money(entry["spent_before"]),
            _money(entry["received_before"]),
        ]
        for entry in ranked
    ]
    pages = paged(rows, room)
    total = {
        "payees": len(ranked),
        "used": sum(entry["used"] for entry in ranked),
        "spent": _money(sum((entry["spent"] for entry in ranked), Decimal(0))),
        "received": _money(sum((entry["received"] for entry in ranked), Decimal(0))),
    }
    first: Payload = {
        "display_currency": display,
        "currency": display,
        "cutoff": "" if cutoff is None else cutoff.isoformat(),
        "columns": list(PAYEE_COLUMNS),
        "pages": len(pages),
        "rows": pages[0],
        "total": total,
        "missing_rates": sorted(missing),
    }
    return [(PERIOD_ALL, first)] + [(page_period(number + 2), {"display_currency": display, "currency": display, "page": number + 2, "rows": page}) for number, page in enumerate(pages[1:])]


def payee_totals(conn: Any, today: date, display: str) -> list[tuple[str, Payload]]:
    """Per payee, how often it was used, what was spent with it and received from it, and the first and
    last day it was used, over the whole history; and the same three figures over the transactions
    before the cut-off alone, so the sheet can add what it still holds to what it no longer does. A
    payee that was merged away counts as the payee it was merged into. Every payee is named: a list too
    long for one cell continues on `all-2`, `all-3`… Each amount is rounded to the penny before it is
    added, as the sheet's Payees screen does.
    """
    book = _book(conn, today, display)
    cutoff = _cutoff(conn)
    missing: dict[str, bool] = {}
    stats: dict[str, dict[str, Any]] = {}
    for row in book.transactions:
        payee = book.payee_ids.get(row["payee_id"] or "")
        if payee is None or row["occurred_at"] is None:
            continue
        day = row["occurred_at"].date()
        entry = stats.setdefault(
            payee, {"id": payee, "name": book.payees[payee], "used": 0, "spent": 0.0, "received": 0.0, "first": day, "last": day, "used_before": 0, "spent_before": 0.0, "received_before": 0.0}
        )
        before = cutoff is not None and day < cutoff
        entry["used"] += 1
        entry["used_before"] += 1 if before else 0
        entry["first"], entry["last"] = min(entry["first"], day), max(entry["last"], day)
        category = book.categories.get(text_of(row["subcategory_key"]))
        kind = "" if category is None else text_of(category["kind_key"])
        if kind == SPENDING:
            amount = round_money(_in(book, number(row["from_amount"]), row["from_account_id"], display, day, missing) or 0.0)
            entry["spent"] += amount
            entry["spent_before"] += amount if before else 0.0
        if kind == INCOME:
            amount = round_money(_in(book, number(row["to_amount"]), row["to_account_id"], display, day, missing) or 0.0)
            entry["received"] += amount
            entry["received_before"] += amount if before else 0.0
    for entry in stats.values():
        for figure in ("spent", "received", "spent_before", "received_before"):
            entry[figure] = _pence(round_money(entry[figure]))
    ranked = sorted(stats.values(), key=lambda entry: (-entry["spent"], -entry["received"], entry["name"].lower(), entry["id"]))
    return payee_pages(display, ranked, cutoff, missing)


# ── beneficiary-totals ────────────────────────────────────────────────────────


def beneficiary_parts(amount: float, split: list[dict[str, Any]]) -> list[int]:
    """Each beneficiary's part of an amount in pence, in the split's order: the parts add up to the
    amount exactly, and a penny lost or gained in rounding goes to the first (beneficiaryAmounts_ in
    api/beneficiaries-core.gs). £10.00 at 34, 33, 33 is 340, 330, 330. No part is less than nothing:
    when rounding gave out more pennies than the first has, the rest come off the next in turn."""
    whole = js_round(round_money(amount) * 100)
    parts = [js_round(whole * part["share_percent"] / 100) for part in split]
    over = sum(parts) - whole
    if parts and over < 0:
        parts[0] -= over
    for index in range(len(parts)):
        if over <= 0:
            break
        taken = min(over, max(parts[index], 0))
        parts[index] -= taken
        over -= taken
    return parts


def beneficiary_totals(conn: Any, today: date, display: str) -> list[tuple[str, Payload]]:
    """One row, `all`: per beneficiary, their relationship and what was spent for them, in total and by
    year; and what was spent before the cut-off alone, so the sheet can add what it still holds to what
    it no longer does. Spending with no split rows was for yourself."""
    book = _book(conn, today, display)
    cutoff = _cutoff(conn)
    before: dict[str, int] = {}
    missing: dict[str, bool] = {}
    known = {text_of(row["beneficiary_key"]): row for row in book.beneficiaries}
    self_key = next((key for key, row in known.items() if row["is_active"] is True and text_of(row["relationship_key"]) == SELF_RELATIONSHIP), "")
    pence: dict[str, dict[str, int]] = {}
    for row in book.transactions:
        category = book.categories.get(text_of(row["subcategory_key"]))
        if category is None or text_of(category["kind_key"]) != SPENDING or row["occurred_at"] is None:
            continue
        amount = _in(book, number(row["from_amount"]), row["from_account_id"], display, row["occurred_at"].date(), missing)
        if amount is None:
            continue
        old = cutoff is not None and row["occurred_at"].date() < cutoff
        split = book.splits.get(row["id"]) or ([] if self_key == "" else [{"beneficiary_key": self_key, "share_percent": 100.0}])
        for part, share in zip(split, beneficiary_parts(amount, split), strict=True):
            years = pence.setdefault(part["beneficiary_key"], {})
            years[row["at"][:4]] = years.get(row["at"][:4], 0) + share
            before[part["beneficiary_key"]] = before.get(part["beneficiary_key"], 0) + (share if old else 0)

    def name_of(key: str) -> str:
        return text_of(known[key]["beneficiary_value"]) if key in known else key

    rows = [
        {
            "key": key,
            "name": name_of(key),
            "relationship": text_of(known[key]["relationship_key"]) if key in known else "",
            "spent": _money(Decimal(sum(years.values())) / 100),
            "by_year": {year: _money(Decimal(years[year]) / 100) for year in sorted(years)},
            "spent_before": _money(Decimal(before[key]) / 100),
        }
        for key, years in sorted(pence.items(), key=lambda item: (-sum(item[1].values()), name_of(item[0]).lower(), item[0]))
    ]
    total = sum(sum(years.values()) for years in pence.values())
    return [
        (
            PERIOD_ALL,
            {
                "display_currency": display,
                "currency": display,
                "cutoff": "" if cutoff is None else cutoff.isoformat(),
                "rows": rows,
                "total": _money(Decimal(total) / 100),
                "missing_rates": sorted(missing),
            },
        )
    ]


# ── debt-cost ─────────────────────────────────────────────────────────────────


def debt_cost(conn: Any, today: date, display: str) -> list[tuple[str, Payload]]:
    """One row, `all`: per debt, in the debt's own currency, what was borrowed from it, what was repaid
    to it, and its interest and fees so far. Interest and fees are cost-of-debt spending counted once:
    to the debt the money left, else to the debt its payee is linked to (api/debts-core.gs).
    `interest_before` is the part of it from before the cut-off, which the sheet no longer holds."""
    book = _book(conn, today, display)
    cutoff = _cutoff(conn)
    missing: dict[str, bool] = {}
    debts = {account["id"]: account for account in book.accounts if book.subtype_types.get(text_of(account["subtype_key"]), "") == LIABILITY_TYPE}
    borrowed = {debt: Decimal(0) for debt in debts}
    repaid = {debt: Decimal(0) for debt in debts}
    cost = {debt: 0.0 for debt in debts}
    cost_before = {debt: 0.0 for debt in debts}
    for row in book.transactions:
        key = text_of(row["subcategory_key"])
        if key == DEBT_REPAYMENT and row["to_account_id"] in debts:
            repaid[row["to_account_id"]] += row["to_amount"] or Decimal(0)
        if key == BORROWING and row["from_account_id"] in debts:
            borrowed[row["from_account_id"]] += row["from_amount"] or Decimal(0)
        category = book.categories.get(key)
        if category is None or text_of(category["kind_key"]) != SPENDING or text_of(category["category_key"]) != DEBT_COST_CATEGORY or row["occurred_at"] is None:
            continue
        source = row["from_account_id"]
        # Added to the debt itself, or paid from the bank to the lender.
        debt = source if source in debts else book.payee_debts.get(row["payee_id"] or "", "")
        if debt not in debts:
            continue
        amount = _in(book, round_money(number(row["from_amount"])), source, text_of(debts[debt]["currency_code"]), row["occurred_at"].date(), missing)
        cost[debt] += 0.0 if amount is None else round_money(amount)
        if amount is not None and cutoff is not None and row["occurred_at"].date() < cutoff:
            cost_before[debt] += round_money(amount)
    rows = [
        {
            "id": debt,
            "name": text_of(account["name"]),
            "currency": text_of(account["currency_code"]),
            "borrowed": _money(borrowed[debt]),
            "repaid": _money(repaid[debt]),
            "interest_and_fees": amount_text(cost[debt]),
            "interest_before": amount_text(cost_before[debt]),
        }
        for debt, account in sorted(debts.items(), key=lambda item: (text_of(item[1]["name"]).lower(), item[0]))
    ]
    return [(PERIOD_ALL, {"display_currency": display, "cutoff": "" if cutoff is None else cutoff.isoformat(), "rows": rows, "missing_rates": sorted(missing)})]


# ── recurring-use ─────────────────────────────────────────────────────────────


def recurring_use(conn: Any, today: date, display: str) -> list[tuple[str, Payload]]:
    """One row, `all`: every recurring transaction that was ever confirmed, with how many transactions
    that are not deleted carry its id, over the whole history. The sheet locks the amount of one that
    has been confirmed; the transactions that say so may have left it. `cutoff` is the sheet's cut-off
    when this was worked out: the sheet trusts the list only while that is still its own."""
    cutoff = _cutoff(conn)
    try:
        with conn.cursor() as cursor:
            uses = store.recurring_uses(cursor)
    finally:
        conn.rollback()
    return [
        (PERIOD_ALL, {"display_currency": display, "cutoff": "" if cutoff is None else cutoff.isoformat(), "columns": list(RECURRING_COLUMNS), "rows": [[recurring, used] for recurring, used in uses]})
    ]


# report_key → its function. Reports are made in this order.
def valuation_carry(conn: Any, today: date, display: str) -> list[tuple[str, Payload]]:
    """For each valued account, what moved between its latest valuation before the cut-off and the
    cut-off. The sheet no longer holds those transactions, and an account's value is its valuation plus
    what moved after it (valuedAt_ in api/accounts-core.gs), so the sheet reads this figure.

    The same figure is carried for each valuation before that one (`earlier`, by day; left out when
    there is none): when the latest valuation is deleted in the sheet, the one before it becomes the
    latest, and the sheet must not have to wait for a sync to value the account from it.

    One row, `all`; no row while nothing has left the sheet or no account has such a valuation.
    """
    cutoff = _cutoff(conn)
    if cutoff is None:
        return []
    book = _book(conn, today, display)
    accounts: dict[str, dict[str, Any]] = {}
    last = cutoff - timedelta(days=1)
    for account in book.accounts:
        if book.subtype_types.get(text_of(account["subtype_key"]), "") != INVESTMENT_TYPE:
            continue
        before = [valued_on for valued_on, _ in book.valuations.get(account["id"], []) if valued_on < cutoff]
        if not before:
            continue
        valued_on = before[-1]
        accounts[account["id"]] = {"valued_on": valued_on.isoformat(), "moved": amount_text(book.moved(account["id"], valued_on, last))}
        earlier = {day.isoformat(): amount_text(book.moved(account["id"], day, last)) for day in before[:-1] if day != valued_on}
        if earlier:
            accounts[account["id"]]["earlier"] = earlier
    if not accounts:
        return []
    return [(PERIOD_ALL, {"display_currency": display, "cutoff": cutoff.isoformat(), "accounts": accounts})]


def history_lines(conn: Any, today: date, display: str) -> list[tuple[str, Payload]]:
    """Every day before the cut-off as lines to be added up (reports/history.py), over as many pages as
    that takes; no row while nothing has left the sheet."""
    cutoff = _cutoff(conn)
    if cutoff is None:
        return []
    book = _book(conn, today, display)
    missing: dict[str, bool] = {}
    pages = history_pages(add_lines(book, cutoff, lambda amount, account, day: _in(book, amount, account, display, day, missing), beneficiary_parts), PAGE_ROOM)
    first = {"cutoff": cutoff.isoformat(), "columns": list(HISTORY_COLUMNS), "pages": len(pages), "missing_rates": sorted(missing)}
    return [(page_period(n + 1), {"display_currency": display, "currency": display, **(first if n == 0 else {"page": n + 1}), "names": names, "rows": rows}) for n, (names, rows) in enumerate(pages)]


def older_transactions(conn: Any, today: date, display: str) -> list[list[str]]:
    """What the search over all months reads for the months the sheet no longer holds (reports/archive.py)."""
    book = _book(conn, today, display)
    self_key = next((text_of(row["beneficiary_key"]) for row in book.beneficiaries if row["is_active"] is True and text_of(row["relationship_key"]) == SELF_RELATIONSHIP), "")
    spending = {key for key, category in book.categories.items() if text_of(category["kind_key"]) == SPENDING}
    return archive_rows(book, _cutoff(conn), self_key, spending)


def older_index(conn: Any, today: date, display: str) -> list[tuple[str, Payload]]:
    """How many older transactions were written and up to which cut-off; no row while nothing has left the sheet."""
    cutoff = _cutoff(conn)
    return [] if cutoff is None else [(PERIOD_ALL, {"display_currency": display, "cutoff": cutoff.isoformat(), "count": len(older_transactions(conn, today, display))})]


REPORTS: dict[str, Report] = {MONTHLY: monthly_summary, NET_WORTH: net_worth, PAYEES: payee_totals, BENEFICIARIES: beneficiary_totals, DEBTS: debt_cost, RECURRING: recurring_use}
# Figures the sheet's server needs from the full history and no screen shows as a report. They travel
# with the reports, in the same tab, and are replaced with them.
CARRIED: dict[str, Report] = {VALUATION_CARRY: valuation_carry, HISTORY: history_lines, ARCHIVE: older_index}
