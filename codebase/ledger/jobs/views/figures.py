"""A month's figures from PostgreSQL: the one implementation the local screens and the reports share.

These are the sheet's own rules (api/home-core.gs, api/transactions-view.gs), carried over step for
step, so a month reads the same here as it did in the sheet before it was pruned: a transaction belongs
to the month of its occurred_at as written; each amount is converted at the latest rate on or before
its own day and rounded to the penny before it is added. The sheet's server works in binary floating
point and rounds as JavaScript's toFixed does, so this file does the same on purpose: `fixed` and
`round_money` reproduce it exactly. Nothing here is written back anywhere.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from psycopg2 import sql

import database.store as store
from database.tables import LIVE_SPLITS

GOLD_CODE = "XAU"
INDIAN_GROUPING = ("INR",)
INCOME, SPENDING, TRANSFER = "income", "spending", "transfer"
INVESTMENT_TYPE = "investment"
LIABILITY_TYPE = "liability"
DEBT_COST_CATEGORY = "cost-of-debt"
SELF_RELATIONSHIP = "self"
DEBT_REPAYMENT, INVEST, WITHDRAW, BORROWING = "debt-repayment", "invest", "investment-withdrawal", "borrowing"
ESSENTIAL, DISCRETIONARY = "essential", "discretionary"
DISPLAY_FALLBACK = "GBP"
MONTH_NAMES = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")


class NoRate(Exception):
    """No rate on or before the day for a currency."""


def fixed(value: float, places: int = 2) -> str:
    """JavaScript's Number.prototype.toFixed: the exact binary value, halves away from zero."""
    return format(Decimal(value).quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP), "f")


def round_money(value: float) -> float:
    rounded = float(fixed(value))
    return 0.0 if rounded == 0 else rounded


def amount_text(value: float) -> str:
    return fixed(round_money(value))


def js_round(value: float) -> int:
    """JavaScript's Math.round: halves go up."""
    return math.floor(value + 0.5)


def number(value: Any) -> float:
    return 0.0 if value is None else float(value)


def text_of(value: Any) -> str:
    return "" if value is None else str(value).strip()


def month_label(month: str) -> str:
    return f"{MONTH_NAMES[int(month[5:7]) - 1]} {month[:4]}"


def _group(digits: str, indian: bool) -> str:
    if not indian:
        return f"{int(digits):,}" if digits.isdigit() else digits
    if len(digits) <= 3:
        return digits
    head, tail = digits[:-3], digits[-3:]
    pairs = []
    while len(head) > 2:
        pairs.insert(0, head[-2:])
        head = head[:-2]
    return ",".join([head, *pairs] if head else pairs) + "," + tail


@dataclass
class Book:
    """Everything a month's figures are worked out from, read once in one transaction."""

    display: str
    today: date
    symbols: dict[str, str] = field(default_factory=dict)
    categories: dict[str, dict[str, Any]] = field(default_factory=dict)
    subtype_types: dict[str, str] = field(default_factory=dict)
    # Each subtype's label, in list order (sort_order).
    subtype_labels: dict[str, str] = field(default_factory=dict)
    # Subtype keys by scope_key: the account groups a category may be paid from or into.
    scopes: dict[str, list[str]] = field(default_factory=dict)
    accounts: list[dict[str, Any]] = field(default_factory=list)
    balances: dict[str, float] = field(default_factory=dict)
    valuations: dict[str, list[tuple[date, float]]] = field(default_factory=dict)
    rates: dict[str, list[tuple[date, float]]] = field(default_factory=dict)
    payees: dict[str, str] = field(default_factory=dict)
    # Each project's name by its id, closed ones included.
    projects: dict[str, str] = field(default_factory=dict)
    # Each payee id as the id it ends up as after merges, and the debt a payee's interest and fees belong to.
    payee_ids: dict[str, str] = field(default_factory=dict)
    payee_debts: dict[str, str] = field(default_factory=dict)
    beneficiaries: list[dict[str, Any]] = field(default_factory=list)
    splits: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    transactions: list[dict[str, Any]] = field(default_factory=list)

    def __post_init__(self) -> None:
        self.account_of: dict[str, dict[str, Any]] = {account["id"]: account for account in self.accounts}

    def spendable_debts(self) -> set[str]:
        """The subtypes of the debts spending can be paid from (a credit card, buy now pay later): a
        liability subtype in an account group some spending category names as where it is paid from
        (spendableDebtSubtypes_ in api/accounts-core.gs). The cost of a debt itself, which any debt can
        add to itself, decides nothing. What is bought on such a debt is Spending when it is bought, so
        paying it off is not counted a second time."""
        found: set[str] = set()
        for category in self.categories.values():
            if text_of(category["kind_key"]) != SPENDING or text_of(category["category_key"]) == DEBT_COST_CATEGORY:
                continue
            for subtype in self.scopes.get(text_of(category["from_scope_key"]), []):
                if self.subtype_types.get(subtype) == LIABILITY_TYPE:
                    found.add(subtype)
        return found

    def subtype_words(self, found: set[str]) -> str:
        """The words for the kinds of account in `found`, from their own labels in the lookups, in list
        order: 'credit card accounts', 'credit card and buy now pay later accounts'; "" for none
        (subtypeWords_ in api/accounts-core.gs)."""
        labels = [(label.lower() if label != "" else key) for key, label in self.subtype_labels.items() if key in found]
        labels += sorted(key for key in found if key not in self.subtype_labels)
        if not labels:
            return ""
        return (labels[0] if len(labels) == 1 else ", ".join(labels[:-1]) + " and " + labels[-1]) + " accounts"

    def money(self, amount: float, code: str, places: int = 2) -> str:
        """'£127.91', '−£1,510.00', '₹1,25,00,000', as the sheet's server writes money."""
        # Gold always keeps its two places (moneyFormatter_ in api/app-money.gs): a whole gram is too much to round a total to.
        parts = fixed(abs(float(amount)), 2 if code == GOLD_CODE else places).split(".")
        negative = float(amount) < 0 and float(".".join(parts)) != 0
        parts[0] = _group(parts[0], code in INDIAN_GROUPING)
        symbol = self.symbols[code] if code in self.symbols else f"{code} "
        if code == GOLD_CODE:  # a weight: the unit follows the figure, as moneyFormatter_ writes it (0.48)
            return ("\u2212" if negative else "") + ".".join(parts) + "\u00a0" + symbol
        return ("\u2212" if negative else "") + symbol + ".".join(parts)

    def rate_on(self, currency: str, day: date) -> float:
        if currency == GOLD_CODE:
            return 1.0
        for rate_day, rate in reversed(self.rates.get(currency, [])):
            if rate_day <= day:
                return rate
        raise NoRate(currency)

    def rate_pair(self, source: str, target: str, day: date) -> tuple[float, float]:
        """The two rates an amount is converted with, both from the same day: the latest day on or before
        `day` on which both currencies have a rate (ratePair_ in api/rates-utils.gs). Gold is always 1."""
        if source == GOLD_CODE:
            return 1.0, self.rate_on(target, day)
        if target == GOLD_CODE:
            return self.rate_on(source, day), 1.0
        a, b = self.rates.get(source, []), self.rates.get(target, [])
        i, j = len(a) - 1, len(b) - 1
        while i >= 0 and a[i][0] > day:
            i -= 1
        while j >= 0 and b[j][0] > day:
            j -= 1
        while i >= 0 and j >= 0:
            if a[i][0] == b[j][0]:
                return a[i][1], b[j][1]
            if a[i][0] > b[j][0]:
                i -= 1
            else:
                j -= 1
        raise NoRate(source if i < 0 else target)

    def convert(self, amount: float, source: str, target: str, day: date) -> float:
        if source == target:
            return amount
        rate_from, rate_to = self.rate_pair(source, target, day)
        return amount * rate_to / rate_from

    def moved(self, account_id: str, after: date, upto: date | None = None) -> float:
        """What was paid into an account less what was taken out, on the days after `after` (and up to
        and including `upto` when given)."""
        total = 0.0
        for row in self.transactions:
            if row["occurred_at"] is None:
                continue
            day = row["occurred_at"].date()
            if day <= after or (upto is not None and day > upto):
                continue
            if row["to_account_id"] == account_id:
                total += number(row["to_amount"])
            if row["from_account_id"] == account_id:
                total -= number(row["from_amount"])
        return total

    def valued(self, account_id: str, as_of: date) -> float | None:
        """What a valued account is worth on a day: its latest valuation on or before the day plus what
        moved on the days after the valuation (valuedAt_ in api/accounts-core.gs). None when it has no
        valuation by then."""
        for valued_on, value in reversed(self.valuations.get(account_id, [])):
            if valued_on <= as_of:
                return round_money(value + self.moved(account_id, valued_on, None if as_of == self.today else as_of))
        return None

    def net_worth(self, missing: dict[str, bool]) -> float:
        """Your share of every active account's value today, in the display currency."""
        total = 0.0
        for account in self.accounts:
            type_key = self.subtype_types.get(text_of(account["subtype_key"]), "")
            if account["is_active"] is not True or type_key == "":
                continue
            value = self.balances.get(account["id"], 0.0)
            if type_key == INVESTMENT_TYPE:
                valued = self.valued(account["id"], self.today)
                value = value if valued is None else valued
            try:
                # Each account's share to the penny before it is added (netWorthContribution_ in api/accounts-core.gs).
                total += round_money(self.convert(value * number(account["ownership_percent"]) / 100, text_of(account["currency_code"]), self.display, self.today))
            except NoRate:
                missing[text_of(account["currency_code"])] = True
        return round_money(total)


def _rows(cursor: Any, table: str, columns: list[str], where: str = "deleted_at IS NULL", order: str = "created_at, id") -> list[dict[str, Any]]:
    cursor.execute(sql.SQL("SELECT {} FROM {} WHERE " + where + " ORDER BY " + order).format(sql.SQL(", ").join(sql.Identifier(column) for column in columns), sql.Identifier(table)))
    return [dict(zip(columns, row, strict=True)) for row in cursor.fetchall()]


def _text_ids(rows: list[dict[str, Any]], *columns: str) -> list[dict[str, Any]]:
    for row in rows:
        for column in columns:
            row[column] = None if row[column] is None else str(row[column])
    return rows


# The icons two categories were first seeded with, read as the ones they have since 0.41
# (upgradeCategoryIcon_ in api/lookups-core.gs does the same for the sheet).
CATEGORY_ICON_UPGRADES = {"investment-income": ("chart", "coins"), "other": ("dot", "box")}


def _upgrade_icon(row: dict[str, Any]) -> dict[str, Any]:
    upgrade = CATEGORY_ICON_UPGRADES.get(text_of(row["category_key"]))
    if upgrade is not None and text_of(row["icon"]) == upgrade[0]:
        return {**row, "icon": upgrade[1]}
    return row


def load(cursor: Any, today: date, display: str | None = None) -> Book:
    """Read the book. Rows come in the order they were created, which is the order the sheet holds them.
    `display` is the currency to work in; left out, it is the display currency setting."""
    book = Book(display=display or store.setting(cursor, "display_currency") or DISPLAY_FALLBACK, today=today)
    book.symbols = {text_of(row["currency_code"]): text_of(row["symbol"]) for row in _rows(cursor, "currencies", ["currency_code", "symbol"])}
    # A subcategory with the names of its category and kind, as readLookup_ gives it on the server (api/lookups-parents.gs).
    kinds = {row["kind_key"]: {"kind_value": row["kind_value"]} for row in _rows(cursor, "category_kinds", ["kind_key", "kind_value"])}
    groups = {row["category_key"]: {"category_value": row["category_value"], "icon": row["icon"]} for row in _rows(cursor, "category_groups", ["category_key", "category_value", "icon"])}
    nameless = {"kind_value": None, "category_value": None, "icon": None}
    book.categories = {
        text_of(row["subcategory_key"]): _upgrade_icon({**row, **nameless, **kinds.get(row["kind_key"], {}), **groups.get(row["category_key"], {})})
        for row in _rows(cursor, "categories", ["kind_key", "category_key", "subcategory_key", "subcategory_value", "from_scope_key", "necessity"])
    }
    subtypes = _rows(cursor, "account_types", ["subtype_key", "type_key", "subtype_value", "sort_order"])
    book.subtype_types = {text_of(row["subtype_key"]): text_of(row["type_key"]) for row in subtypes}
    # In list order, as bySortOrder_ gives them on the server: a stable sort by sort_order.
    book.subtype_labels = {text_of(row["subtype_key"]): text_of(row["subtype_value"]) for row in sorted(subtypes, key=lambda row: number(row["sort_order"]))}
    for row in _rows(cursor, "account_scopes", ["scope_key", "subtype_key"]):
        book.scopes.setdefault(text_of(row["scope_key"]), []).append(text_of(row["subtype_key"]))
    book.accounts = _text_ids(_rows(cursor, "accounts", ["id", "name", "subtype_key", "currency_code", "ownership_percent", "is_active", "opening_balance", "tracking_from", "closed_on"]), "id")
    book.account_of = {account["id"]: account for account in book.accounts}
    book.balances = {account: float(balance) for account, balance in store.balances(cursor).items()}
    for row in _rows(cursor, "account_valuations", ["account_id", "valued_on", "value"], "deleted_at IS NULL AND valued_on IS NOT NULL AND value IS NOT NULL", "valued_on, created_at, id"):
        book.valuations.setdefault(str(row["account_id"]), []).append((row["valued_on"], float(row["value"])))
    for row in _rows(cursor, "exchange_rates", ["currency_code", "rate_on", "rate"], "deleted_at IS NULL AND rate_on IS NOT NULL AND rate > 0", "rate_on, created_at NULLS FIRST, id"):
        book.rates.setdefault(text_of(row["currency_code"]), []).append((row["rate_on"], float(row["rate"])))
    # A payee that was merged away shows as the payee it was merged into: a pruned transaction still
    # carries the old id, because the sheet could no longer re-point it.
    payees = {str(row["id"]): row for row in _rows(cursor, "payees", ["id", "name", "merged_into_id", "linked_account_id", "deleted_at"], "TRUE")}
    for payee_id in payees:
        seen, current = set(), payee_id
        while payees[current]["merged_into_id"] is not None and str(payees[current]["merged_into_id"]) in payees and current not in seen:
            seen.add(current)
            current = str(payees[current]["merged_into_id"])
        book.payees[payee_id] = text_of(payees[current]["name"])
        book.payee_ids[payee_id] = current
        # Only a payee that is still there links to a debt, as on the sheet's Debts screen.
        if payees[current]["deleted_at"] is None and payees[current]["linked_account_id"] is not None:
            book.payee_debts[payee_id] = str(payees[current]["linked_account_id"])
    book.projects = {str(row["id"]): text_of(row["name"]) for row in _rows(cursor, "projects", ["id", "name"])}
    book.beneficiaries = _rows(cursor, "beneficiaries", ["beneficiary_key", "beneficiary_value", "relationship_key", "is_active"])
    # In the order written (the sheet stamps a split's rows a millisecond apart): the first part takes the rounding penny.
    for row in _rows(cursor, LIVE_SPLITS, ["transaction_id", "beneficiary_key", "share_percent"]):
        book.splits.setdefault(str(row["transaction_id"]), []).append({"beneficiary_key": text_of(row["beneficiary_key"]), "share_percent": number(row["share_percent"])})
    book.transactions = _text_ids(
        _rows(
            cursor,
            "transactions",
            ["id", "occurred_at", "subcategory_key", "from_account_id", "from_amount", "to_account_id", "to_amount", "payee_id", "project_id", "description", "created_at", "updated_at"],
        ),
        "id",
        "from_account_id",
        "to_account_id",
        "payee_id",
        "project_id",
    )
    for row in book.transactions:
        row["at"] = "" if row["occurred_at"] is None else row["occurred_at"].isoformat(timespec="seconds")
    return book


def month_figures(book: Book, month: str) -> dict[str, Any]:
    """What a month's money did, in the display currency: income, spending (and by category, essential,
    discretionary), debt repaid, invested, borrowed, left over, and how many transactions it has.

    A repayment to a debt that spending can be paid from (a card: `Book.spendable_debts`) is not debt
    repaid and is not taken off what is left over: what was bought on it was spending when it was
    bought. Those are added up on their own, as `cards`.

    Interest or a fee added to any other debt itself is spending when it is added, so, debt by debt, the
    month's repayments are debt repaid only for what is over the interest and fees added to that debt in
    the month; the part left out is `cost_repaid` (monthSums_ in api/home-core.gs).

    `missing` lists the currencies that had no rate on some day; those amounts count as nothing.
    """
    missing: dict[str, bool] = {}

    def in_display(amount: Any, account_id: str | None, day: date) -> float:
        account = book.account_of.get(account_id or "")
        if account is None:
            return 0.0
        currency = text_of(account["currency_code"])
        try:
            return round_money(book.convert(number(amount), currency, book.display, day))
        except NoRate:
            missing[currency] = True
            return 0.0

    income = spending = essential = discretionary = repaid = cards = invested = borrowed = 0.0
    card_like = book.spendable_debts()
    card_kinds: set[str] = set()
    count = 0
    by_category: dict[str, dict[str, Any]] = {}
    repaid_to: dict[str, float] = {}
    cost_on: dict[str, float] = {}
    for row in book.transactions:
        if row["at"][:7] != month:
            continue
        count += 1
        key = text_of(row["subcategory_key"])
        category = book.categories.get(key)
        if category is None:
            continue
        kind, day = text_of(category["kind_key"]), row["occurred_at"].date()
        if kind == INCOME:
            income += in_display(row["to_amount"], row["to_account_id"], day)
            continue
        if kind == SPENDING:
            amount = in_display(row["from_amount"], row["from_account_id"], day)
            spending += amount
            if text_of(category["necessity"]) == ESSENTIAL:
                essential += amount
            if text_of(category["necessity"]) == DISCRETIONARY:
                discretionary += amount
            category_key = text_of(category["category_key"])
            entry = by_category.setdefault(
                category_key, {"key": category_key, "label": text_of(category["category_value"]), "icon": text_of(category["icon"]), "tone": SPENDING, "badge": "", "amount": 0.0}
            )
            entry["amount"] += amount
            # Interest or a fee added to a debt itself: the repayment covers it later.
            debt = book.account_of.get(row["from_account_id"] or "")
            if category_key == DEBT_COST_CATEGORY and debt is not None and book.subtype_types.get(text_of(debt["subtype_key"])) == LIABILITY_TYPE and text_of(debt["subtype_key"]) not in card_like:
                cost_on[debt["id"]] = cost_on.get(debt["id"], 0.0) + amount
            continue
        if key == DEBT_REPAYMENT:
            amount = in_display(row["from_amount"], row["from_account_id"], day)
            to = book.account_of.get(row["to_account_id"] or "")
            if to is not None and text_of(to["subtype_key"]) in card_like:
                cards += amount
                card_kinds.add(text_of(to["subtype_key"]))
            else:
                repaid += amount
                repaid_to[row["to_account_id"] or ""] = repaid_to.get(row["to_account_id"] or "", 0.0) + amount
        if key == INVEST:
            invested += in_display(row["from_amount"], row["from_account_id"], day)
        if key == WITHDRAW:
            invested -= in_display(row["to_amount"], row["to_account_id"], day)
        if key == BORROWING:
            borrowed += in_display(row["to_amount"], row["to_account_id"], day)

    # What the month's repayments to a debt paid of the interest and fees added to it.
    cost_repaid = 0.0
    for debt_id, cost in cost_on.items():
        cost_repaid += min(round_money(cost), round_money(repaid_to.get(debt_id, 0.0)))
    repaid -= cost_repaid
    cost_repaid = round_money(cost_repaid)
    income, spending, essential, discretionary = round_money(income), round_money(spending), round_money(essential), round_money(discretionary)
    repaid, cards, invested, borrowed = round_money(repaid), round_money(cards), round_money(invested), round_money(borrowed)
    return {
        "month": month,
        "count": count,
        "income": income,
        "spending": spending,
        "essential": essential,
        "discretionary": discretionary,
        "repaid": repaid,
        # Paid to cards: in no other figure here.
        "cards": cards,
        # The kinds of account those repayments went to, in words.
        "cards_words": book.subtype_words(card_kinds),
        # Repayments that covered interest and fees added to a debt: in spending, so not in `repaid`.
        "cost_repaid": cost_repaid,
        "invested": invested,
        "borrowed": borrowed,
        # Borrowed money is not income: it is not added here or taken off anywhere.
        "left": round_money(income - spending - repaid - invested),
        "categories": list(by_category.values()),
        "missing": missing,
    }
