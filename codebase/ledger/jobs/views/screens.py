"""Home and Transactions for one month, from PostgreSQL, in the shapes the sheet's server sends
(`view_home` in api/home-core.gs, `view_transactions` in api/transactions-view.gs).

The app draws these exactly as it draws the sheet's answers. Each also carries `held`, which says the
month is read-only and why: the sheet no longer has it, so nothing in it can be edited.
"""

from __future__ import annotations

from datetime import date
from typing import Any

from sheets.backend import stamp_text
from views.figures import (
    DEBT_REPAYMENT,
    DISCRETIONARY,
    ESSENTIAL,
    GOLD_CODE,
    INCOME,
    INVEST,
    SELF_RELATIONSHIP,
    SPENDING,
    TRANSFER,
    Book,
    NoRate,
    amount_text,
    fixed,
    js_round,
    month_figures,
    month_label,
    number,
    round_money,
    text_of,
)
from views.home_links import CATEGORY, DEBT, GO_ACCOUNTS, GO_FLOW, INVESTED, go_group, go_kind, group_note, group_of, group_total, tiles

LIST_CAP = 250
FORM_KINDS = (SPENDING, INCOME, TRANSFER, "adjustment")
# The marker on a row's tile: kindIcons_ in api/transactions-schema.gs.
KIND_ICONS = {INCOME: "in", SPENDING: "out", TRANSFER: "swap", "adjustment": "adjust"}
HELD_TEXT = "Read-only: frozen history, held in Postgres only."
_DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
# The sheet's Home lists the months that have left it; a month read from here is one of them and lists none.
_NO_WORTH = {"show": False, "title": "Net worth by month", "sub": "", "label": "", "old": False, "old_text": "", "note": "", "rows": []}
_NO_EARLIER = {
    "title": "Earlier months",
    "sub": "",
    "columns": ["Month", "Income", "Spending", "Debt repaid", "Invested", "Left over"],
    "generated_at": "",
    "old": False,
    "old_text": "",
    "currency_mismatch": False,
    "note": "",
}


def _rounding(book: Book, display: str, income: float, spending: float, repaid: float, invested: float, left: float) -> dict[str, Any]:
    """The sentence under Home's figures when, as shown to the whole unit, they do not make Left over
    (homeRounding_ in api/home-core.gs). Gold keeps its two places and always adds up."""

    def shown(amount: float) -> float:
        return (-1 if amount < 0 else 1) * float(fixed(abs(amount), 0))

    if display == GOLD_CODE or shown(income) - shown(spending) - shown(repaid) - shown(invested) == shown(left):
        return {"show": False, "note": ""}
    exact = " \u2212 ".join(book.money(amount, display) for amount in (income, spending, repaid, invested))
    return {
        "show": True,
        "note": "Each figure above is rounded on its own, so together they can be one away from Left over. To the penny: " + exact + " = " + book.money(left, display) + ".",
    }


def _percent(part: float, whole: float) -> str:
    return fixed(part / whole * 100) if whole > 0 else "0.00"


def _bar_share(amount: float, percent: str) -> str:
    """A part's share of Home's bar for its legend (homeBarShare_ in api/home-core.gs)."""
    if not amount > 0:
        return "" if amount < 0 else "0%"
    whole = js_round(float(percent))
    return ("<1" if whole < 1 else str(whole)) + "%"


def _share(amount: float, income: float) -> str:
    if not income > 0:
        return ""
    percent = js_round(amount / income * 100)
    return ("<1" if percent < 1 else str(percent)) + "% of income"


def _held() -> dict[str, Any]:
    return {"read_only": True, "text": HELD_TEXT}


def _explained(figure: dict[str, Any], lines: list[str]) -> dict[str, Any]:
    """A figure with what it means behind its "i" (explained_ in api/figure-info.gs): the same words, line by line."""
    return {**figure, "info": {"label": "About " + figure["label"], "lines": lines}} if lines else figure


def _left_over_info(book: Book, label: str) -> list[str]:
    """leftOverInfo_ for a month that is over: the only kind that is read from Postgres."""
    if not book.accounts:
        return []
    return [
        f"Income less spending, debt repaid and invested: what is recorded in {label}.",
        "Spending is everything bought, from an account or on a card, with interest and fees. Paying a card is not counted again.",
    ]


def _net_worth_info(book: Book) -> list[str]:
    """netWorthInfo_ in api/figure-info.gs."""
    if not book.accounts:
        return []
    shared = any(number(account["ownership_percent"]) < 100 for account in book.accounts)
    return ["Everything you own less everything you owe today, in all your accounts."] + (["An account you share counts for your part of it."] if shared else [])


def home_view(book: Book, month: str) -> dict[str, Any]:
    figures = month_figures(book, month)
    display, missing = book.display, figures["missing"]
    income, spending, repaid, invested, left = figures["income"], figures["spending"], figures["repaid"], figures["invested"], figures["left"]
    essential, discretionary, borrowed, count, cards = figures["essential"], figures["discretionary"], figures["borrowed"], figures["count"], figures["cards"]
    cost_repaid = figures["cost_repaid"]
    net_worth = book.net_worth(missing)
    # A book with no account cannot take a transaction: Home then offers the account first (0.52).
    no_account = not any(account["is_active"] is True for account in book.accounts)

    def total(amount: float) -> str:
        return book.money(amount, display, 0)

    def icon_of(key: str, fallback: str) -> str:
        return text_of(book.categories[key]["icon"]) if key in book.categories and text_of(book.categories[key]["icon"]) != "" else fallback

    parts = [
        ("spending", "Spending", spending, go_kind(SPENDING)),
        ("debt", "Debt repaid", repaid, go_group(DEBT)),
        ("invest", "Invested", invested, go_group(INVESTED)),
        ("left", "Left over", left, GO_FLOW),
    ]
    whole = 0.0
    for _, _, amount, _ in parts:
        whole += max(0.0, amount)

    rows = [{**row, "go": go_group(CATEGORY + row["key"])} for row in figures["categories"]] + [
        {"key": DEBT_REPAYMENT, "label": "Debt repaid", "icon": icon_of(DEBT_REPAYMENT, "card"), "tone": TRANSFER, "badge": "transfer", "go": go_group(DEBT), "amount": repaid},
        {"key": INVEST, "label": "Invested", "icon": icon_of(INVEST, "chart"), "tone": TRANSFER, "badge": "transfer", "go": go_group(INVESTED), "amount": invested},
    ]
    for row in rows:
        row["amount"] = round_money(row["amount"])
    # Largest first, then by name: two stable sorts, the second key first.
    rows = sorted(sorted((row for row in rows if row["amount"] > 0), key=lambda row: row["label"]), key=lambda row: -row["amount"])
    largest = rows[0]["amount"] if rows else 0.0
    label = month_label(month)
    return {
        "month": month,
        "title": label,
        # About today, so on the month that is running only, which is always in the sheet.
        "safe": None,
        "debt": None,
        "quotes": None,
        "display_currency": display,
        "count": count,
        "note": "" if not missing else "There is no exchange rate for " + ", ".join(missing) + " on some of these dates, so those amounts are left out. Fetch today\u2019s rates in Settings.",
        # Where that is done, drawn with the sentence when there is one (0.53, ratesLink_ in api/settings-sections.gs): Settings, on its Rates section.
        "note_link": {"label": "Open exchange rates", "icon": "coins", "section": "settings:rates"},
        "left_over": _explained(
            {
                "go": GO_FLOW,
                "label": "Left over",
                "amount": amount_text(left),
                "text": total(left),
                "tone": "neg" if left < 0 else "pos" if left > 0 else "",
                "status": "short" if left < 0 else "surplus" if left > 0 else "",
                "status_text": "Short this month" if left < 0 else "Surplus" if left > 0 else "",
                "status_icon": "alert" if left < 0 else "check",
            },
            _left_over_info(book, label),
        ),
        "net_worth": _explained({"label": "Net worth", "go": GO_ACCOUNTS, "amount": amount_text(net_worth), "text": total(net_worth), "note": "all accounts, today"}, _net_worth_info(book)),
        "bar": {
            "label": "How the month\u2019s income was used",
            "show": whole > 0,
            "empty_text": "There is no account yet. Add your first account, then record what comes in and goes out."
            if no_account
            else f"Nothing recorded in {label} yet. Add the first transaction to see where the money goes."
            if count == 0
            else f"No income, spending, repayment or investing recorded in {label} yet.",
            "add_label": "New account" if no_account else "New transaction",
            "add_section": "accounts" if no_account else "add",
            "parts": [
                {
                    "key": key,
                    "label": name,
                    "go": go,
                    "amount": amount_text(amount),
                    "text": total(amount),
                    "show": amount > 0,
                    "percent": _percent(max(0.0, amount), whole),
                    "share_text": _bar_share(amount, _percent(max(0.0, amount), whole)),
                }
                for key, name, amount, go in parts
            ],
        },
        "tiles": tiles(book, month, figures),
        "essential": {"amount": amount_text(essential), "text": total(essential)},
        "discretionary": {"amount": amount_text(discretionary), "text": total(discretionary)},
        "borrowed": {
            "amount": amount_text(borrowed),
            "text": total(borrowed),
            "warning": borrowed > 0,
            "title": total(borrowed) + " was borrowed this month." if borrowed > 0 else "",
            "detail": "Borrowed money is a transfer from a debt account, not income, so it is not counted in what is left over." if borrowed > 0 else "",
        },
        "cards_paid": {
            "amount": amount_text(cards),
            "text": total(cards),
            "show": cards > 0,
            "note": total(cards) + " paid to " + figures["cards_words"] + " is not counted here: what was bought on them is already in Spending." if cards > 0 else "",
        },
        "cost_repaid": {
            "amount": amount_text(cost_repaid),
            "text": total(cost_repaid),
            "show": cost_repaid > 0,
            "note": total(cost_repaid) + " of the repayments paid interest and fees that were added to the debt. That is already in Spending, so it is not in Debt repaid as well."
            if cost_repaid > 0
            else "",
        },
        # Drawn behind the disclosure under the tiles, as view_home sends it (home-core.gs).
        "how": {
            "label": "How this is worked out",
            "lines": [total(cost_repaid) + " of the repayments paid interest and fees that were added to the debt. That is already in Spending, so it is not in Debt repaid as well."]
            if cost_repaid > 0
            else [],
        },
        "rounding": _rounding(book, display, income, spending, repaid, invested, left),
        "where": {
            "title": "Where it went",
            "split": [
                {"text": "Of " + total(spending) + " spent, ", "strong": False},
                {"text": total(essential), "strong": True, "go": go_group(ESSENTIAL)},
                {"text": " was essential and ", "strong": False},
                {"text": total(discretionary), "strong": True, "go": go_group(DISCRETIONARY)},
                {"text": " discretionary.", "strong": False},
            ]
            if spending > 0
            else [],
            "rows": [
                {
                    "key": row["key"],
                    "label": row["label"],
                    "icon": row["icon"],
                    "tone": row["tone"],
                    "badge": row["badge"],
                    "go": row["go"],
                    "amount": amount_text(row["amount"]),
                    "text": total(row["amount"]),
                    "share_text": _share(row["amount"], income),
                    "bar": _percent(row["amount"], largest),
                }
                for row in rows
            ],
        },
        "earlier_months": [],
        "earlier": dict(_NO_EARLIER),
        # Net worth by month is the sheet's own card (netWorthMonths_ in api/home-core.gs): a month read from here does not carry it.
        "worth_by_month": dict(_NO_WORTH),
        "held": _held(),
    }


def _stamp(moment: Any) -> str:
    return "" if moment is None else stamp_text(moment)


def _percent_text(share: float) -> str:
    text = fixed(share)
    return text.rstrip("0").rstrip(".") if "." in text else text


def _day_label(day: date) -> str:
    return f"{_DAYS[day.weekday()]} {day.day} {day:%b}"


def _search_sides(book: Book, row: dict[str, Any]) -> list[str]:
    """What the search also looks in for each account of a transaction: its name, and the amount plain
    and as the list writes it (searchSides_ in api/transactions-view.gs)."""
    texts: list[str] = []
    for account_id, value in ((row["from_account_id"], row["from_amount"]), (row["to_account_id"], row["to_amount"])):
        account = book.account_of.get(account_id or "")
        if account is None:
            continue
        amount = number(value)
        texts += [text_of(account["name"]), amount_text(amount), book.money(amount, text_of(account["currency_code"]))]
    return texts


def _converted_text(book: Book, amount: float, currency: str, day: date) -> str:
    """About what a row's amount was in the display currency on its day (convertedText_ in
    api/transactions-view.gs): "" in the display currency already, or without a rate."""
    if currency in ("", book.display):
        return ""
    try:
        return "\u2248 " + book.money(round_money(book.convert(amount, currency, book.display, day)), book.display)
    except NoRate:
        return ""


def transactions_view(book: Book, month: str, params: dict[str, str]) -> dict[str, Any]:
    display, categories = book.display, book.categories
    names = {text_of(row["beneficiary_key"]): text_of(row["beneficiary_value"]) for row in book.beneficiaries}
    self_key = next((text_of(row["beneficiary_key"]) for row in book.beneficiaries if row["is_active"] is True and text_of(row["relationship_key"]) == SELF_RELATIONSHIP), "")

    kind_names: dict[str, str] = {}
    for category in categories.values():
        kind_names[text_of(category["kind_key"])] = text_of(category["kind_value"])
    kinds = [{"kind_key": "", "kind_value": "All kinds"}] + [{"kind_key": key, "kind_value": kind_names[key]} for key in FORM_KINDS if key in kind_names]

    kind_filter = text_of(params.get("kind")) if text_of(params.get("kind")) in kind_names else ""
    sub_filter = text_of(params.get("subcategory_key")) if text_of(params.get("subcategory_key")) in categories else ""
    who_filter = text_of(params.get("beneficiary")) if text_of(params.get("beneficiary")) != "" and text_of(params.get("beneficiary")) in names else ""
    search = text_of(params.get("q"))
    needle = search.lower()
    # What one figure of Home is made of (0.56), or None; `alone` when the list is that figure and nothing narrower.
    narrowed = group_of(book, params.get("group"))
    filtered = kind_filter != "" or sub_filter != "" or who_filter != "" or needle != "" or narrowed is not None
    alone = sub_filter == "" and who_filter == "" and needle == "" and (kind_filter == "") != (narrowed is None)

    def payee_of(row: dict[str, Any]) -> str:
        return book.payees.get(row["payee_id"] or "", "")

    def project_of(row: dict[str, Any]) -> str:
        return book.projects.get(row["project_id"] or "", "")

    def split_of(row: dict[str, Any], kind: str) -> list[dict[str, Any]]:
        if kind != SPENDING:
            return []
        if row["id"] in book.splits:
            return book.splits[row["id"]]
        return [] if self_key == "" else [{"beneficiary_key": self_key, "share_percent": 100.0}]

    entries = []
    for row in book.transactions:
        if row["at"][:7] != month:
            continue
        category = categories.get(text_of(row["subcategory_key"]))
        split = split_of(row, "" if category is None else text_of(category["kind_key"]))
        if who_filter != "" and not any(part["beneficiary_key"] == who_filter for part in split):
            continue
        if kind_filter != "" and (category is None or text_of(category["kind_key"]) != kind_filter):
            continue
        if sub_filter != "" and text_of(row["subcategory_key"]) != sub_filter:
            continue
        if narrowed is not None and not narrowed.has(row, category):
            continue
        if needle != "":
            name = text_of(row["subcategory_key"]) if category is None else text_of(category["subcategory_value"])
            if not any(needle in text.lower() for text in (payee_of(row), text_of(row["description"]), name, project_of(row), *_search_sides(book, row))):
                continue
        entries.append((row, category, split))
    # Newest first; the same minute, the one entered last first. Stable, as the sheet's sort is.
    entries.sort(key=lambda entry: entry[0]["created_at"], reverse=True)
    entries.sort(key=lambda entry: entry[0]["at"], reverse=True)

    missing: dict[str, bool] = {}

    def in_display(amount: float, currency: str, day: date) -> float | None:
        # To the penny before it is added to anything, as the sheet's server does (inDisplay in
        # viewTransactions_): without it a month's total can differ from the sheet's by a penny.
        try:
            return round_money(book.convert(amount, currency, display, day))
        except NoRate:
            missing[currency] = True
            return None

    def who_for(split: list[dict[str, Any]]) -> str:
        if not split:
            return ""
        if len(split) == 1:
            key = split[0]["beneficiary_key"]
            return "" if key == self_key else names.get(key, key)
        return ", ".join(f"{names.get(part['beneficiary_key'], part['beneficiary_key'])} {_percent_text(part['share_percent'])}%" for part in split)

    income = spending = theirs = 0.0
    converted = False
    days: list[dict[str, Any]] = []
    for index, (row, category, split) in enumerate(entries):
        day = row["occurred_at"].date()
        key = text_of(row["subcategory_key"])
        kind = "" if category is None else text_of(category["kind_key"])
        source, target = book.account_of.get(row["from_account_id"] or ""), book.account_of.get(row["to_account_id"] or "")
        from_currency = "" if source is None else text_of(source["currency_code"])
        to_currency = "" if target is None else text_of(target["currency_code"])
        from_amount, to_amount = number(row["from_amount"]), number(row["to_amount"])
        has_from, has_to = row["from_account_id"] is not None, row["to_account_id"] is not None

        spent = 0.0
        if kind == INCOME and target is not None:
            amount = in_display(to_amount, to_currency, day)
            if amount is not None:
                income += amount
        if kind == SPENDING and source is not None:
            amount = in_display(from_amount, from_currency, day)
            if amount is not None:
                spending += amount
                spent = amount
                theirs += sum(amount * part["share_percent"] / 100 for part in split if part["beneficiary_key"] == who_filter)
        # Past the cap a row is not listed, but the last day that is listed still says what the whole day spent.
        if index >= LIST_CAP:
            if days and days[-1]["day"] == day.isoformat():
                days[-1]["spent"] += spent
            continue

        if not days or days[-1]["day"] != day.isoformat():
            days.append({"day": day.isoformat(), "label": _day_label(day), "spent": 0.0, "rows": []})
        group = days[-1]
        group["spent"] += spent

        sign = "" if has_from and has_to else "\u2212" if has_from else "+"
        subcategory = key if category is None else text_of(category["subcategory_value"])
        description = text_of(row["description"])
        payee_name = payee_of(row)
        accounts_text = " \u2192 ".join(text_of(account["name"]) for account in (source, target) if account is not None)
        for_whom = who_for(split)
        project = project_of(row)
        what = "" if payee_name == "" and description == "" else subcategory
        said = ["" if payee_name == "" else description, "" if for_whom == "" else "for " + for_whom, project]
        line = [what, accounts_text, *said]
        # To each of the four it names (transactionLinks_ in api/app-links.gs).
        links = []
        if payee_name != "":
            links.append({"label": "Payee", "icon": "store", "go": f"payees:find:{book.payee_ids.get(row['payee_id'], row['payee_id'])}"})
        if category is not None:
            links.append({"label": "Category", "icon": "tag", "go": f"categories:find:{'' if kind == SPENDING else kind}:{key}"})
        people = [part["beneficiary_key"] for part in split if part["beneficiary_key"] != self_key and part["beneficiary_key"] in names]
        if people:
            links.append({"label": "Beneficiary" if len(people) == 1 else "Beneficiaries", "icon": "users", "go": f"beneficiaries:find:{people[0]}"})
        if project != "":
            links.append({"label": "Project", "icon": "briefcase", "go": f"projects:find:{row['project_id']}"})
        closed = next((account for account in (source, target) if account is not None and account["is_active"] is not True), None)
        converted_text = _converted_text(book, from_amount, from_currency, day) if has_from else _converted_text(book, to_amount, to_currency, day)
        converted = converted or converted_text != ""
        group["rows"].append(
            {
                "id": row["id"],
                "project_name": project,
                "updated_at": _stamp(row["updated_at"]),
                "kind_key": kind,
                "kind_value": "" if kind not in KIND_ICONS else text_of(category["kind_value"]),
                "kind_icon": KIND_ICONS.get(kind, ""),
                "icon": "dot" if category is None else text_of(category["icon"]),
                "payee_name": payee_name,
                "title": payee_name if payee_name != "" else subcategory if description == "" else description,
                "who_for": for_whom,
                "line": " \u00b7 ".join(part for part in line if part != ""),
                # The row says what and where; pressed, it says all of it, what the short line leaves out first (1.1).
                "short": " \u00b7 ".join(part for part in (what, accounts_text) if part != ""),
                "full": " \u00b7 ".join(part for part in (*said, what, accounts_text) if part != ""),
                "cells": {
                    "what": payee_name if payee_name != "" else subcategory if description == "" else description,
                    "detail": " \u00b7 ".join(part for part in said if part != ""),
                    "category": subcategory,
                    "account": accounts_text,
                },
                "converted_text": converted_text,
                "amount_text": sign + (book.money(from_amount, from_currency) if has_from else book.money(to_amount, to_currency)),
                "links": links,
                "small_text": "\u2192 " + book.money(to_amount, to_currency) if has_from and has_to and from_currency != to_currency else "",
                "tone": "pos" if kind == INCOME else "",
                # Why the row can be neither edited nor deleted: one of its accounts is closed.
                "locked_text": "" if closed is None else text_of(closed["name"]) + " is closed, so this transaction can no longer be changed or deleted.",
            }
        )

    count = len(entries)
    totals_text = (
        f"in {book.money(income, display, 0)} \u00b7 out {book.money(spending, display, 0)}"
        if narrowed is None
        else group_total(book, narrowed, [row for row, _, _ in entries], in_display, income, spending)
    )
    # Shared with others, a transaction is counted whole; the part that was for them is said after it.
    if who_filter != "" and round_money(theirs) != round_money(spending):
        totals_text += f" \u00b7 {book.money(theirs, display, 0)} for {names[who_filter]}"
    truncated = count > LIST_CAP
    label = month_label(month)
    converted_note = f"Totals are in {display}. A row in another currency shows its own amount, with about what that was in {display} on its day under it." if converted else ""
    return {
        "month": month,
        "month_label": label,
        # The choice of how far the list looks (transactionSpans_): every month is asked of the sheet's own server.
        "span": "",
        "spans": [{"value": "", "label": "One month"}, {"value": "all", "label": "All months"}],
        "span_label": "Months",
        "display_currency": display,
        "count": count,
        "summary": "" if count == 0 else f"{count} {'transaction' if count == 1 else 'transactions'} \u00b7 " + totals_text,
        "note": "" if not missing else "There is no exchange rate for " + ", ".join(missing) + " on some of these dates, so those amounts are left out of the totals.",
        "group_note": group_note(book, narrowed, month) if alone and narrowed is not None and count > 0 else "",
        "empty_text": f"Nothing under {kind_names[kind_filter] if narrowed is None else narrowed.label} in {label}."
        if alone
        else f"Nothing in {label} matches."
        if filtered
        else f"Nothing recorded in {label}.",
        "filtered": filtered,
        "filter": {
            "kind": kind_filter,
            "q": search,
            "subcategory_key": sub_filter,
            "subcategory_value": "" if sub_filter == "" else text_of(categories[sub_filter]["subcategory_value"]),
            "beneficiary": who_filter,
            "group": "" if narrowed is None else narrowed.key,
            "group_value": "" if narrowed is None else narrowed.label,
            "beneficiary_value": "" if who_filter == "" else "For " + names[who_filter],
        },
        "kinds": kinds,
        "search_label": "Search payee, description, category, account or amount",
        "columns": [{"key": "what", "label": "Payee or description"}, {"key": "category", "label": "Category"}, {"key": "account", "label": "Account"}, {"key": "amount", "label": "Amount"}],
        "converted_note": converted_note,
        # The same sentence behind the screen's disclosure (0.48), as transactions-view.gs sends it.
        "how": {"label": "How this is worked out", "lines": [converted_note] if converted_note != "" else []},
        "truncated": truncated,
        "truncated_text": f"Showing the newest {LIST_CAP} of {count}. Narrow the list to see the rest." if truncated else "",
        "totals": {"income": {"amount": amount_text(income), "text": book.money(income, display, 0)}, "spending": {"amount": amount_text(spending), "text": book.money(spending, display, 0)}},
        "days": [
            {"day": group["day"], "label": group["label"], "spent_text": "" if round_money(group["spent"]) == 0 else "spent " + book.money(round_money(group["spent"]), display), "rows": group["rows"]}
            for group in days
        ],
        "held": _held(),
    }
