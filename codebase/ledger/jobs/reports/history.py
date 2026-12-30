"""history-lines: every month that has left the sheet, as lines the sheet can add up any way.

A line is what one transaction did with money, by the rule of api/lines-core.gs (lineFlow_), added up
by month, kind of move, subcategory, account, payee, project and person. Only days before the cut-off:
the sheet adds the days it still holds itself, so nothing is counted twice and a figure reads the same
before and after its month leaves the sheet. No screen shows it as a report; it travels with them.

A row is [month, flow, subcategory, account, payee, project, person, pence, count], where the six in the
middle are places in the page's own `names` (-1 for none): an id is written once a page, not once a row.
"""

from __future__ import annotations

import json
from datetime import date
from typing import Any

from views.figures import BORROWING, DEBT_REPAYMENT, INCOME, INVEST, LIABILITY_TYPE, SELF_RELATIONSHIP, SPENDING, WITHDRAW, Book, js_round, number, round_money, text_of

HISTORY = "history-lines"
NO_RATE = "no-rate:"
HISTORY_COLUMNS = ("month", "flow", "subcategory", "account", "payee", "project", "person", "pence", "count")

Key = tuple[str, str, str, str, str, str, str]


def line_flow(book: Book, row: dict[str, Any], card_like: set[str]) -> tuple[str, str, float] | None:
    """What a transaction did: (flow, the account whose currency the amount is in, the amount), or None
    when it is no line: paying a card, moving money between your own accounts, an adjustment."""
    key = text_of(row["subcategory_key"])
    category = book.categories.get(key)
    kind = "" if category is None else text_of(category["kind_key"])
    source, target = book.account_of.get(row["from_account_id"] or ""), book.account_of.get(row["to_account_id"] or "")

    def is_card(account: dict[str, Any] | None) -> bool:
        return account is not None and text_of(account["subtype_key"]) in card_like

    def out(flow: str) -> tuple[str, str, float] | None:
        return None if source is None else (flow, source["id"], number(row["from_amount"]))

    def back(flow: str) -> tuple[str, str, float] | None:
        return None if target is None else (flow, target["id"], number(row["to_amount"]))

    if kind == INCOME:
        return back("income")
    if kind == SPENDING:
        owed = source is not None and book.subtype_types.get(text_of(source["subtype_key"]), "") == LIABILITY_TYPE and not is_card(source)
        return out("charged" if owed else "spent")
    if key == DEBT_REPAYMENT:
        return None if is_card(target) else out("repaid")
    if key == INVEST:
        return out("invested")
    return back({WITHDRAW: "withdrawn", BORROWING: "borrowed"}[key]) if key in (WITHDRAW, BORROWING) else None


def history_pages(lines: dict[Key, list[int]], room: int) -> list[tuple[list[str], list[list[Any]]]]:
    """The lines in month order, cut into pages of (names, rows) whose text each fits `room`."""
    pages: list[tuple[list[str], list[list[Any]]]] = [([], [])]
    places: dict[str, int] = {}
    size = 0

    def length(value: Any) -> int:
        return len(json.dumps(value, ensure_ascii=False, separators=(",", ":"))) + 1

    # By month, and within one in the order things were recorded: ids are random, and say nothing about order.
    for key in sorted(lines, key=lambda line: line[0]):
        # Room for this line and for whichever of its names the page does not have, whatever their places turn out to be.
        needed = 60 + sum(length(name) for name in key[1:] if name != "" and name not in places)
        if pages[-1][1] and size + needed > room:
            pages.append(([], []))
            places, size = {}, 0
        names, rows = pages[-1]
        for name in key[1:]:
            if name != "" and name not in places:
                places[name] = len(names)
                names.append(name)
                size += length(name)
        row = [key[0], *(places[name] if name != "" else -1 for name in key[1:]), *lines[key]]
        rows.append(row)
        size += length(row)
    return pages


def add_lines(book: Book, cutoff: date, convert: Any, parts_of: Any) -> dict[Key, list[int]]:
    """Every line before the cut-off, added up: key → [pence, count]. `convert` gives an amount in the
    display currency or None (no rate); `parts_of` shares it out in pence, as build.beneficiary_parts."""
    card_like = book.spendable_debts()
    self_key = next((text_of(row["beneficiary_key"]) for row in book.beneficiaries if row["is_active"] is True and text_of(row["relationship_key"]) == SELF_RELATIONSHIP), "")
    lines: dict[Key, list[int]] = {}
    for row in book.transactions:
        if row["occurred_at"] is None or row["occurred_at"].date() >= cutoff:
            continue
        move = line_flow(book, row, card_like)
        if move is None:
            continue
        flow, account, raw = move
        amount = convert(raw, account, row["occurred_at"].date())
        payee = book.payee_ids.get(row["payee_id"] or "", row["payee_id"] or "")
        if amount is None:
            # No rate on that day: a line with no money that says which currency (LINE_NO_RATE in api/lines-core.gs).
            flow, amount = NO_RATE + text_of(book.account_of[account]["currency_code"]), 0.0
        split = []
        if flow in ("spent", "charged"):
            split = book.splits.get(row["id"]) or ([] if self_key == "" else [{"beneficiary_key": self_key, "share_percent": 100.0}])
        shares = [("", js_round(round_money(amount) * 100))] if not split else list(zip([part["beneficiary_key"] for part in split], parts_of(amount, split), strict=True))
        for index, (person, pence) in enumerate(shares):
            total = lines.setdefault((row["at"][:7], flow, text_of(row["subcategory_key"]), account, payee, row["project_id"] or "", person), [0, 0])
            total[0] += pence
            total[1] += 1 if index == 0 else 0
    return lines
