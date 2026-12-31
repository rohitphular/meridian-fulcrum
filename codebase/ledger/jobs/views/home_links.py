"""What Home's figures lead to and stand beside, and Transactions narrowed to one of them (0.56): the
local copies of api/home-tiles.gs and api/transactions-group.gs, for a month the sheet no longer has."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from typing import Any

from views.figures import (
    DEBT_REPAYMENT,
    DISCRETIONARY,
    ESSENTIAL,
    INCOME,
    INVEST,
    SPENDING,
    WITHDRAW,
    Book,
    amount_text,
    fixed,
    month_figures,
    month_label,
    number,
    round_money,
    text_of,
)

TILE_MONTHS = 3
GO_FLOW = "insights:flow"
GO_ACCOUNTS = "accounts"
CATEGORY = "category:"
DEBT = "debt"
INVESTED = "invest"
PROJECT = "project:"
ACCOUNT = "account:"


def go_kind(kind: str) -> str:
    return "transactions:kind:" + kind


def go_group(group: str) -> str:
    return "transactions:group:" + group


# key, label, the name month_figures gives it, icon, tone, where it leads.
_TILES = (
    ("income", "Income", "income", "in", "pos", go_kind(INCOME)),
    ("spending", "Spending", "spending", "out", "", go_kind(SPENDING)),
    ("debt", "Debt repaid", "repaid", "card", "", go_group(DEBT)),
    ("invest", "Invested", "invested", "chart", "", go_group(INVESTED)),
)


def _step(month: str, by: int) -> str:
    at = int(month[:4]) * 12 + int(month[5:7]) - 1 + by
    return f"{at // 12:04d}-{at % 12 + 1:02d}"


def _percent(part: float, whole: float) -> str:
    return fixed(part / whole * 100) if whole > 0 else "0.00"


def tiles(book: Book, month: str, figures: dict[str, Any]) -> list[dict[str, Any]]:
    """The four figures, each with the months beside it (homeTiles_)."""
    first = min([row["at"][:7] for row in book.transactions] + [month])
    last = max(book.today.isoformat()[:7], month)
    months = [month]
    while len(months) < TILE_MONTHS and _step(months[0], -1) >= first:
        months.insert(0, _step(months[0], -1))
    while len(months) < TILE_MONTHS and _step(months[-1], 1) <= last:
        months.append(_step(months[-1], 1))
    by_month = {at: figures if at == month else month_figures(book, at) for at in months}
    before = _step(month, -1)

    shown = []
    for key, label, name, icon, tone, go in _TILES:
        largest = max([0.0] + [by_month[at][name] for at in months])
        shown.append(
            {
                "key": key,
                "label": label,
                "icon": icon,
                "tone": tone,
                "go": go,
                "amount": amount_text(figures[name]),
                "text": book.money(figures[name], book.display, 0),
                "before_text": "First month" if before < first else month_label(before)[:3] + " " + book.money(by_month[before][name], book.display, 0),
                "months": []
                if len(months) < 2
                else [
                    {
                        "month": at,
                        "label": month_label(at)[:3],
                        "name": month_label(at),
                        "amount": amount_text(by_month[at][name]),
                        "text": book.money(by_month[at][name], book.display, 0),
                        "percent": _percent(max(0.0, by_month[at][name]), largest),
                        "current": at == month,
                    }
                    for at in months
                ],
            }
        )
    return shown


@dataclass
class Group:
    """What one figure of Home is made of (transactionGroup_)."""

    key: str
    label: str
    side: str
    has: Callable[[dict[str, Any], dict[str, Any] | None], bool]


def group_of(book: Book, value: str | None) -> Group | None:
    key = text_of(value)
    if key.startswith(CATEGORY):
        wanted = key[len(CATEGORY) :]
        found = next((category for category in book.categories.values() if text_of(category["category_key"]) == wanted), None)
        if wanted == "" or found is None:
            return None
        return Group(key, text_of(found["category_value"]), text_of(found["kind_key"]), lambda row, category: category is not None and text_of(category["category_key"]) == wanted)
    if key.startswith(PROJECT):
        project = key[len(PROJECT) :]
        return None if project not in book.projects else Group(key, book.projects[project], "", lambda row, category: text_of(row["project_id"]) == project)
    if key.startswith(ACCOUNT):
        wanted = key[len(ACCOUNT) :]
        account = book.account_of.get(wanted)
        return None if account is None else Group(key, text_of(account["name"]), ACCOUNT, lambda row, category: wanted in (row["from_account_id"], row["to_account_id"]))
    if key in (ESSENTIAL, DISCRETIONARY):
        return Group(
            key,
            "Essential spending" if key == ESSENTIAL else "Discretionary spending",
            SPENDING,
            lambda row, category: category is not None and text_of(category["kind_key"]) == SPENDING and text_of(category["necessity"]) == key,
        )
    if key == DEBT:
        card_like = book.spendable_debts()

        def repaid(row: dict[str, Any], category: dict[str, Any] | None) -> bool:
            to = book.account_of.get(row["to_account_id"] or "")
            return text_of(row["subcategory_key"]) == DEBT_REPAYMENT and (to is None or text_of(to["subtype_key"]) not in card_like)

        return Group(key, "Debt repaid", key, repaid)
    if key == INVESTED:
        return Group(key, "Invested", key, lambda row, category: text_of(row["subcategory_key"]) in (INVEST, WITHDRAW))
    return None


def group_total(book: Book, group: Group, rows: list[dict[str, Any]], in_display: Callable[[float, str, date], float | None], income: float, spending: float) -> str:
    """What the head says after the count (groupTotalText_)."""
    if group.side == SPENDING:
        return "out " + book.money(spending, book.display, 0)
    if group.side == INCOME:
        return "in " + book.money(income, book.display, 0)
    if group.side == ACCOUNT:
        # What went into the account and what came out, transfers among them, in its own currency.
        wanted = group.key[len(ACCOUNT) :]
        currency = text_of(book.account_of[wanted]["currency_code"])
        moved = {side: sum(number(row[side + "_amount"]) for row in rows if row[side + "_account_id"] == wanted) for side in ("to", "from")}
        return f"in {book.money(round_money(moved['to']), currency, 0)} \u00b7 out {book.money(round_money(moved['from']), currency, 0)}"
    total = 0.0
    for row in rows:
        back = text_of(row["subcategory_key"]) == WITHDRAW
        side = "to" if back else "from"
        account = book.account_of.get(row[side + "_account_id"] or "")
        if account is None:
            continue
        amount = in_display(number(row[side + "_amount"]), text_of(account["currency_code"]), row["occurred_at"].date())
        if amount is not None:
            total += -amount if back else amount
    return book.money(round_money(total), book.display, 0) + {DEBT: " repaid", INVESTED: " invested"}.get(group.side, " moved")


def group_note(book: Book, group: Group, month: str) -> str:
    """Why Home's Debt repaid is not what these repayments add up to (groupNote_)."""
    if group.key != DEBT:
        return ""
    figures = month_figures(book, month)
    repaid, cost, cards = figures["repaid"], figures["cost_repaid"], figures["cards"]
    parts = []
    if cost > 0:
        parts.append(
            f"{book.money(round_money(repaid + cost), book.display)} was repaid. {book.money(cost, book.display)} of it paid interest and fees already counted in Spending, "
            f"so Home shows {book.money(repaid, book.display, 0)} as Debt repaid."
        )
    if cards > 0:
        parts.append(f"{book.money(cards, book.display, 0)} paid to {figures['cards_words']} is left out: what was bought on them is already in Spending.")
    return " ".join(parts)
