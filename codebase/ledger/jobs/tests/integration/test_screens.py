"""What the app shows may not depend on where the rows are.

A larger invented book (tests/stress.py) is read through every screen, and then:

- the first sync moves two months out of the sheet. Every figure the screens showed must be the same
  afterwards; only what is meant to change may differ (a list of exactly those fields is below);
- each month that left must show, in the monthly report and in the local API's copy of Home and
  Transactions, to the penny what the sheet showed while it still had the rows;
- the sheet is lost and filled again from PostgreSQL. Every screen must be the same, with nothing
  allowed to differ, and so must the order of every tab's rows.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal

import pytest

from api.server import route
from api.service import SyncService
from sync.restore import CONFIRM_TEXT, restore
from tests.stress import ALL_DONE, NOVEMBER, all_views, build_book, diff, ok, statuses, sync
from tests.support import no_rates

IN_WINDOW = ("2026-08", "2026-09", "2026-10", "2026-11", "2026-12")
EVERY_MONTH = ("2026-06", "2026-07", *IN_WINDOW)

# What is meant to differ once history has left the sheet. Anything else that differs fails the test.
MEANT_TO_CHANGE = (
    r"/view_report",  # the reports exist now
    r"/view_months",  # older months are listed from the report
    r"/view_settings/data/sync",  # the Sync card
    r"/view_settings/data/groups\[\d+\]/rows\[\d+\]/value: \"Not yet\" -> ",  # and its row: when it was last copied (1.7)
    # Settings' Data section says how many transactions the sheet holds (0.53); only that section's line may differ.
    r"/view_settings/data/sections\[\d+\]/summary: \"\d+ transactions? in the sheet\"",
    r"/get_options/data/add_form/earliest_at",  # the add form says where history is frozen
    r"/view_accounts/data/valuation_form/(earliest_on|hint)",  # and so does the valuation form
    r"/get_options/data/add_form/categories/[^/]+/payee/ids",  # suggestions come from the rows in the sheet
    r"/view_accounts/data/groups\[\d+\]/accounts\[\d+\]/locked_(fields|reason)",  # the opening balance is fixed once checkpointed
    r"/view_home:[^/]+/data/(earlier|earlier_months|worth_by_month)",  # cards that show the reports
    r"/view_budget:[^/]+/data/beneficiaries/all_time",
    r"/view_debts:[^/]+/data/(report|how)",  # what the figures cover is said behind the disclosure since 0.46
    r"/view_debts:[^/]+/data/list/rows\[\d+\]/facts\[\d+\]/text: .*\(all time\)\"$",  # the same figure, now marked (all time)
    r"/view_debts:[^/]+/data/debts\[\d+\]/(cost_source|more)",  # the same figure, now marked (all time)
    r"/view_payees/data/(summary|covers_text|how|cards_note|report)",
    r"/view_payees/data/views\[\d+\]/note",  # each sum says what it covers under its finding (0.55), as cards_note does
    # Whether a recurring amount is fixed is no longer here (it was, in 0.42): a transaction that stood for an
    # occurrence without Confirm leaves its day on the recurring row as it goes (recorded_on, 0.43), so
    # amount_locked and locked_reason read the same before and after the prune.
    r"/view_recurring:[^/]+/data/(rows\[\d+\]/confirm|confirm_all/items\[\d+\])/updated_at",  # as below, where Confirm is offered
    r"/view_recurring:[^/]+/data/all/items\[\d+\]/updated_at",  # the prune stamps the row it writes that day on
    r"/view_payees/data/groups\[\d+\]/rows\[\d+\]",  # the most used first, by what the sheet holds; who is listed is checked below
    r"/view_payees/data/rows/[^/]+/",  # a payee's own row counts the sheet's months; its all-time figures are checked below
    # Beneficiaries (0.54) counts the sheet's months too, and says so: this year's figure and its note, what the
    # totals cover, and each person's row. Who is listed, this month's figures and the all-time ones are checked below.
    r"/view_beneficiaries/data/(how|figures\[2\])",
    r"/view_beneficiaries/data/rows\[\d+\]/",
)
_MEANT = re.compile("|".join(f"(?:{pattern})" for pattern in MEANT_TO_CHANGE))


def _keyed(views: dict) -> dict:
    """The same screens with two lists turned into maps, so that a change of order (most used first)
    is not read as a change of every row."""
    views = json.loads(json.dumps(views))
    form = views["get_options"]["data"]["add_form"]
    form["categories"] = {entry["subcategory_key"]: entry for entry in form["categories"]}
    payees = views["view_payees"]["data"]
    payees["rows"] = {row["id"]: row for row in payees["rows"]}
    return views


@pytest.mark.parametrize("display", ["GBP", "INR"])
def test_every_figure_is_the_same_after_two_months_leave_the_sheet(live, connect, display):
    build_book(live)
    if display != "GBP":
        ok(live.post(action="update_setting", key="display_currency", value=display))
    live.clock(NOVEMBER)
    before = _keyed(all_views(live, IN_WINDOW))
    assert [key for key, view in before.items() if view["ok"] is not True and not key.startswith("view_report")] == []

    steps = sync(live, connect, rate_source=no_rates)
    assert statuses(steps) == ALL_DONE
    assert "removed from the sheet" in {step["key"]: step["text"] for step in steps}["prune"]
    after = _keyed(all_views(live, IN_WINDOW))
    assert [key for key, view in after.items() if view["ok"] is not True] == []

    changed = [line for line in diff(before, after) if not _MEANT.match(line)]
    assert changed == [], "\n".join(changed)

    # Payees: the all-time figures are what the sheet itself showed while it had every row.
    was, now = before["view_payees"]["data"]["rows"], after["view_payees"]["data"]["rows"]
    assert set(was) == set(now)
    for payee, row in was.items():
        all_time = now[payee].get("all_time") or {"used": now[payee]["used"], "spent": now[payee]["spent"]}
        assert (str(all_time["used"]), all_time["spent"]) == (str(row["used"]), row["spent"]), row["form"]["name"]
    assert json.dumps(after["view_payees"]["data"]["cards"]) == json.dumps(before["view_payees"]["data"]["cards"])
    # Beneficiaries: the same people in the same order, the same spent this month, and an all-time figure that is
    # what the sheet itself showed while it had every row.
    was, now = before["view_beneficiaries"]["data"]["rows"], after["view_beneficiaries"]["data"]["rows"]
    assert [row["beneficiary_key"] for row in now] == [row["beneficiary_key"] for row in was]
    for old, new in zip(was, now, strict=True):
        assert (new["name"], new["spent_month"], new["cells"]["month"], new["cells"]["status"]) == (old["name"], old["spent_month"], old["cells"]["month"], old["cells"]["status"])
        if Decimal(old["spent"]) > 0:
            assert new["all_time"] is not None and Decimal(new["all_time"]["spent"]) == Decimal(old["spent"]), old["name"]
            assert [action["key"] for action in new["actions"]] == [action["key"] for action in old["actions"]], old["name"]
    # Debts: interest and fees so far is the same figure, from the report.
    for month in IN_WINDOW:
        debts = {debt["id"]: debt for debt in before[f"view_debts:{month}"]["data"]["debts"]}
        for debt in after[f"view_debts:{month}"]["data"]["debts"]:
            assert debt["more"].replace(" (all time)", "") == debts[debt["id"]]["more"]


def _local(live, connect, path: str) -> dict:
    service = SyncService(connect, live.sheet, lambda token: live.backend(), no_rates, now=lambda: live.now)
    return route(service, "GET", path, b"")[1]


# Home as the local API serves an older month: what depends on today (net worth, the reports' cards) and
# what the sheet alone offers (forms, actions) is not part of a month's figures.
# Since 0.34 that includes what a selection can do (`bulk`) and what each row offers (its `actions`: Repeat).
_NOT_THE_MONTH = ("/net_worth", "/earlier", "/worth_by_month", "/held", "/earliest", "/form", "/actions", "/bulk")


def _of_the_month(line: str) -> bool:
    return not line.startswith(_NOT_THE_MONTH) and "]/actions: only before" not in line


@pytest.mark.parametrize("display", ["GBP", "INR"])
def test_a_month_shows_the_same_figures_after_it_has_left_the_sheet(live, connect, display):
    build_book(live)
    if display != "GBP":
        ok(live.post(action="update_setting", key="display_currency", value=display))
    months = ("2026-06", "2026-07")
    before = {month: {"home": ok(live.get(action="view_home", month=month)), "transactions": ok(live.get(action="view_transactions", month=month))} for month in months}

    # What every figure of Home opens (0.56): Transactions narrowed to it, by kind or by group.
    narrowed = {}
    for month in months:
        home = before[month]["home"]
        links = [entry["go"] for entry in [*home["tiles"], *home["where"]["rows"], *home["where"]["split"]] if "go" in entry]
        assert len(set(links)) > 6
        for link in links:
            _, how, value = link.split(":", 2)
            narrowed[month, how, value] = ok(live.get(action="view_transactions", month=month, **{how: value}))
        # Show Transactions on an account (0.74): the same list and the same in and out, in the account's own currency.
        view = ok(live.get(action="view_accounts"))
        accounts = [row["id"] for group in view["groups"] for row in group["accounts"]] + [row["id"] for row in view["closed"]["accounts"]]
        for account in accounts:
            narrowed[month, "group", f"account:{account}"] = ok(live.get(action="view_transactions", month=month, group=f"account:{account}"))
        assert sum(narrowed[month, "group", f"account:{account}"]["count"] > 0 for account in accounts) > 1
    assert any(view["group_note"] != "" for view in narrowed.values())

    assert statuses(sync(live, connect, rate_source=no_rates)) == ALL_DONE
    for moment, gone in ((None, ("2026-06",)), (NOVEMBER, months)):
        if moment is not None:
            live.clock(moment)
            assert statuses(sync(live, connect, rate_source=no_rates)) == ALL_DONE
        earlier = {row["month"]: {cell["key"]: cell["amount"] for cell in row["cells"]} for row in ok(live.get(action="view_home", month="2026-10"))["earlier_months"]}
        for month in gone:
            home = before[month]["home"]
            tiles = {tile["key"]: tile["amount"] for tile in home["tiles"]}
            # The report, to the penny.
            report = ok(live.get(action="view_report", report_key="monthly-summary", period=month))["payload"]
            shown = {
                "income": tiles["income"],
                "spending": tiles["spending"],
                "debt_repaid": tiles["debt"],
                "paid_to_cards": home["cards_paid"]["amount"],
                "cost_repaid": home["cost_repaid"]["amount"],
                "invested": tiles["invest"],
                "left_over": home["left_over"]["amount"],
                "essential": home["essential"]["amount"],
                "discretionary": home["discretionary"]["amount"],
                "borrowed": home["borrowed"]["amount"],
                "count": home["count"],
            }
            assert {key: report.get(key) for key in shown} == shown, month
            # The month has a repayment to a card (counted once, as the spending it paid for) and one to a loan, part
            # of which paid interest added to the loan (0.38: counted once too, so in July none of it is debt repaid).
            assert shown["paid_to_cards"] != "0.00" and home["cards_paid"]["show"] is True
            assert Decimal(shown["debt_repaid"]) + Decimal(shown["cost_repaid"]) > 0 and shown["cost_repaid"] != "0.00" and home["cost_repaid"]["show"] is True
            assert Decimal(shown["left_over"]) == Decimal(shown["income"]) - Decimal(shown["spending"]) - Decimal(shown["debt_repaid"]) - Decimal(shown["invested"])
            assert (report["display_currency"], report["missing_rates"]) == (display, [])
            # The row Home shows for it among the earlier months.
            assert earlier[month] == {"income": tiles["income"], "spending": tiles["spending"], "debt": tiles["debt"], "invest": tiles["invest"], "left": home["left_over"]["amount"]}
            # The local API's Home and Transactions for the month, field by field.
            local = _local(live, connect, f"/view/home?month={month}")
            assert [line for line in diff(home, local.get("data")) if not line.startswith(_NOT_THE_MONTH)] == []
            local = _local(live, connect, f"/view/transactions?month={month}")
            assert [line for line in diff(before[month]["transactions"], local.get("data")) if _of_the_month(line)] == []
            for (at, how, value), view in narrowed.items():
                if at == month:
                    local = _local(live, connect, f"/view/transactions?month={month}&{how}={value}")
                    assert [line for line in diff(view, local.get("data")) if _of_the_month(line)] == [], (month, how, value)


def _rows(tabs: dict, name: str) -> list[str]:
    """A tab's rows as text, in the order the tab holds them. The reports tab is written by the job,
    which gives each row a new id: its rows are compared without ids and stamps, in any order."""
    rows = [row for row in tabs.get(name, []) if any(value not in ("", None) for value in row.values())]
    if name == "reports":
        rows = [{key: (json.loads(value) if key == "payload" else value) for key, value in row.items() if key not in ("id", "created_at", "updated_at")} for row in rows]
        return sorted(json.dumps(row, sort_keys=True, default=str) for row in rows)
    return [json.dumps(row, sort_keys=True, default=str) for row in rows]


@pytest.mark.parametrize(("display", "drop"), [("GBP", False), ("INR", True)])
def test_every_screen_and_every_tab_is_the_same_after_the_sheet_is_lost_and_restored(live, connect, display, drop):
    build_book(live)
    if display != "GBP":
        ok(live.post(action="update_setting", key="display_currency", value=display))
    assert statuses(sync(live, connect)) == ALL_DONE
    live.clock(NOVEMBER)
    ok(
        live.post(
            action="create_transaction",
            subcategory_key="groceries",
            from_account_id=live.ids["bank"],
            from_amount="20.20",
            occurred_at="2026-11-18T10:00",
            payee_name="Tesco",
            beneficiaries=["rohit", "reena", "aryan"],
        )
    )
    assert statuses(sync(live, connect)) == ALL_DONE
    views, tabs = all_views(live, EVERY_MONTH), live.tabs()

    live.wipe(drop=drop)
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    result = restore(connect, live.backend, "yes", CONFIRM_TEXT)
    assert result["skipped"] == []

    # Nothing is allowed to differ: every screen, every report, and every tab row by row in its order
    # (the account groups of the add form and the rates in Settings are listed in the tab's order).
    assert diff(views, all_views(live, EVERY_MONTH)) == []
    restored = live.tabs()
    for name in sorted(set(tabs) | set(restored)):
        assert _rows(restored, name) == _rows(tabs, name), name

    steps = sync(live, connect)
    assert statuses(steps) == ALL_DONE
    assert steps[0]["text"] == "Nothing new to copy"
    assert diff(views, all_views(live, EVERY_MONTH)) == []


def test_a_payee_added_on_the_payees_screen_and_never_used_is_copied_kept_out_of_the_totals_and_restored(live, connect, query):
    request = "3f2b8c1e-5a47-4d0b-9c6e-0123456789ab"
    made = ok(live.post(action="create_payee", name="Kept For Later", payee_type_key="merchant", channel="in-person", area="Leeds", request_id=request))
    assert (made["created"], made["revived"]) == (True, False)
    # The same save sent again (its answer was lost) makes no second payee.
    again = ok(live.post(action="create_payee", name="Kept For Later", request_id=request))
    assert (again["id"], again["already_saved"], again["message"]) == (made["id"], True, "Already saved.")
    assert [row["id"] for row in live.tabs()["payees"] if row["name"] == "Kept For Later"] == [made["id"]]

    def shown() -> dict:
        return next(row for row in ok(live.get(action="view_payees"))["rows"] if row["id"] == made["id"])

    def offered() -> bool:
        return any(payee["id"] == made["id"] for payee in ok(live.get(action="get_options"))["add_form"]["payees"])

    before = shown()
    assert (before["used"], before["spent"], before["received"], before["amount_text"], before["all_time"]) == (0, "0.00", "0.00", "", None)
    assert before["line"] == "Merchant \u00b7 In person \u00b7 Leeds \u00b7 not used" and offered()
    assert [action["label"] for action in before["actions"]] == ["Edit", "Merge", "Transactions", "Explore", "Remove"]

    # Pull copies it; the reports, which name the payees that were used, leave it out.
    live.clock(NOVEMBER)
    assert statuses(sync(live, connect, rate_source=no_rates)) == ALL_DONE
    assert query("SELECT name, payee_type_key, channel, area, is_active, deleted_at FROM payees WHERE id = %s", (made["id"],)) == [("Kept For Later", "merchant", "in-person", "Leeds", True, None)]
    totals = query("SELECT payload FROM reports WHERE report_key = 'payee-totals'")
    assert totals != [] and all(made["id"] not in {row[0] for row in payload["rows"]} for (payload,) in totals)
    # History has left the sheet by now. The payee has none, so it reads as before and can still be removed.
    assert ok(live.get(action="get_options"))["add_form"]["earliest_at"] != ""
    assert diff(before, shown()) == [] and offered()
    assert sync(live, connect, rate_source=no_rates)[0]["text"] == "Nothing new to copy"

    # The sheet is lost and filled again from PostgreSQL: the payee is back as it was, row and screen.
    views, tabs = all_views(live, IN_WINDOW), live.tabs()
    live.wipe()
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    assert restore(connect, live.backend, "yes", CONFIRM_TEXT)["skipped"] == []
    assert _rows(live.tabs(), "payees") == _rows(tabs, "payees")
    assert diff(views, all_views(live, IN_WINDOW)) == []
    assert diff(before, shown()) == [] and offered()

    # Removed while unused: marked deleted in the sheet, and so in PostgreSQL at the next sync.
    assert ok(live.post(action="retire_payee", id=made["id"], expected_updated_at=shown()["updated_at"]))["removed"] is True
    assert statuses(sync(live, connect, rate_source=no_rates)) == ALL_DONE
    assert query("SELECT deleted_at IS NOT NULL FROM payees WHERE id = %s", (made["id"],)) == [(True,)]


def test_an_amount_fixed_by_a_transaction_recorded_without_confirm_stays_fixed_after_its_month_has_left_and_after_a_restore(live, connect, query):
    """0.43: the rule that 0.42 let go of after a prune. The transaction that stood for the occurrence is
    found by matching and nothing carried its id, so once its month left the sheet nothing said the
    amount had ever been true. The sheet's server now writes that day on the recurring row as the
    transaction goes (recorded_on), and PostgreSQL takes it in the same run."""
    bank = live.ids["bank"]
    fields = dict(name="Gym", subcategory_key="groceries", from_account_id=bank, frequency="monthly", day_of_month="25", start_on="2026-07-24")
    gym = ok(live.post(action="create_recurring", amount="31.07", **fields))["id"]
    # Typed in the ordinary way, a day late: it carries no recurring_id.
    paid = ok(live.post(action="create_transaction", subcategory_key="groceries", from_account_id=bank, from_amount="31.07", occurred_at="2026-07-26T10:00"))["id"]
    assert [row["recurring_id"] for row in live.tabs()["transactions"] if row["id"] == paid] in ([""], [None])

    def item() -> dict:
        return next(entry for entry in ok(live.get(action="view_recurring", month="2026-10"))["all"]["items"] if entry["id"] == gym)

    def refused() -> dict:
        return live.post(action="update_recurring", id=gym, expected_updated_at=item()["updated_at"], amount="35", **fields)

    before = item()
    assert (before["amount_locked"], before["locked_reason"]) == (True, "It has been confirmed by a transaction recorded for it, so the amount stays. For a new amount, stop this one and add another.")
    assert refused()["error"] == "recurring_amount_locked"

    # July is still in the sheet after the first sync, and leaves it with the second.
    assert statuses(sync(live, connect, rate_source=no_rates)) == ALL_DONE
    assert query("SELECT recorded_on FROM recurring_transactions WHERE id = %s", (gym,)) == [(None,)]
    live.clock(NOVEMBER)
    assert statuses(sync(live, connect, rate_source=no_rates)) == ALL_DONE
    assert [row for row in live.tabs()["transactions"] if row["id"] == paid] == []

    after = item()
    assert (after["amount_locked"], after["locked_reason"]) == (before["amount_locked"], before["locked_reason"])
    assert refused()["error"] == "recurring_amount_locked"
    # The same run copied the day to PostgreSQL, so the next one has nothing to copy.
    assert [str(day) for (day,) in query("SELECT recorded_on FROM recurring_transactions WHERE id = %s", (gym,))] == ["2026-07-26"]
    assert sync(live, connect, rate_source=no_rates)[0]["text"] == "Nothing new to copy"

    # The sheet is lost and filled again from PostgreSQL: the amount is still fixed.
    tabs = live.tabs()
    live.wipe()
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    assert restore(connect, live.backend, "yes", CONFIRM_TEXT)["skipped"] == []
    assert _rows(live.tabs(), "recurring_transactions") == _rows(tabs, "recurring_transactions")
    assert (item()["amount_locked"], item()["locked_reason"]) == (before["amount_locked"], before["locked_reason"])
    assert refused()["error"] == "recurring_amount_locked"


def test_the_search_over_all_months_finds_the_same_after_two_months_leave_the_sheet(live, connect):
    build_book(live)
    live.clock(NOVEMBER)

    def search(**narrowed) -> dict:
        data = ok(live.get(action="view_all_transactions", **narrowed))
        assert data["note"] == "" or "exchange rate" in data["note"]
        # What may differ: whether a row can still be changed, and by what version.
        for day in data["days"]:
            for row in day["rows"]:
                for name in ("updated_at", "locked_text", "actions"):
                    row.pop(name)
        return {key: data[key] for key in ("days", "count", "summary", "totals", "converted_note")}

    kinds = (
        {},
        {"q": "tesco"},
        {"q": "INR"},
        {"kind": "spending"},
        {"kind": "transfer"},
        {"beneficiary": "reena"},
        {"group": "essential"},
        {"group": "debt"},
        {"group": "account:" + live.ids["bank"]},
    )
    before = [search(**narrowed) for narrowed in kinds]
    assert before[0]["count"] > before[1]["count"] > 0
    assert statuses(sync(live, connect, rate_source=no_rates)) == ALL_DONE
    older = [row for row in live.tabs()["transactions_archive"] if row["id"] != ""]
    assert older != [] and not {row["id"] for row in older} & {row["id"] for row in live.tabs()["transactions"]}
    for narrowed, was in zip(kinds, before, strict=True):
        assert diff({"data": was}, {"data": search(**narrowed)}) == [], narrowed
