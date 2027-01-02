"""All-time figures after a prune, end to end: the job against a real PostgreSQL and the real Apps
Script files serving an in-memory sheet over loopback (tests/fixtures/sheet-server.cjs). Nothing here
reaches the internet, the real sheet or the real backend.

Each test reads a screen while the sheet still holds its whole history, runs the two syncs that move
June and then July out of it, and reads the screen again: what it says about all time must be what
the sheet itself said before anything left. The rates source has nothing, so no rate changes between
the two readings.
"""

from __future__ import annotations

from decimal import Decimal

from sync.run import run_sync
from tests.integration.test_reports import _add, _seed
from tests.integration.test_window import ALL_DONE, NOVEMBER
from tests.support import no_rates

MONTHS = ("2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11")


def _sync(live, connect):
    steps = run_sync(live.sources(connect, no_rates))
    statuses = [step["status"] for step in steps]
    assert statuses == ALL_DONE, steps


def _two_prunes(live, connect):
    """October: June leaves the sheet. November: July leaves it."""
    _sync(live, connect)
    live.clock(NOVEMBER)
    _sync(live, connect)
    assert all(str(row["occurred_at"]) >= "2026-08-01" for row in live.tabs()["transactions"])


def _payees(live):
    data = live.get(action="view_payees")["data"]
    return data, {row["name"]: row for row in data["rows"]}


def _figures(row):
    return (row["used"], row["spent"], row["received"])


def _recurring(live, **fields):
    answer = live.post(action="create_recurring", frequency="monthly", day_of_month="1", start_on="2026-06-01", end_on="", **fields)
    assert answer["ok"] is True, answer
    return answer["data"]["id"]


def _items(live):
    return {item["name"]: item for item in live.get(action="view_recurring", month="2026-11")["data"]["all"]["items"]}


def test_every_payees_all_time_figures_and_the_three_summaries_are_what_the_sheet_showed_before_the_prunes(live, connect, query):
    _seed(live)
    # Types, a place and a channel, so that each of the three summaries has more than one line.
    options = live.get(action="view_payees")["data"]
    kind, channel = next(entry["value"] for entry in options["types"] if entry["value"] != ""), next(entry["value"] for entry in options["channels"] if entry["value"] != "")
    for name, fields in (("Corner Shop", {"payee_type_key": kind, "area": "Leeds", "channel": channel}), ("Toy Shop", {"area": "York"})):
        row = _payees(live)[1][name]
        assert live.post(action="update_payee", id=row["id"], expected_updated_at=row["updated_at"], **{**row["form"], **fields})["ok"] is True
    before, rows_before = _payees(live)
    assert before["summary"] == "5 payees \u00b7 \u00a3140 spent" and before["covers_text"] == "Totals cover everything recorded." and before["cards_note"] == ""
    assert all(len(card["rows"]) > 1 for card in before["cards"])
    assert _figures(rows_before["Toy Shop"]) == (1, "10.00", "0.00")

    _two_prunes(live, connect)
    after, rows_after = _payees(live)
    # The sheet's own totals are now its window: Toy Shop has nothing in it at all.
    assert _figures(rows_after["Toy Shop"]) == (0, "0.00", "0.00")
    assert set(rows_after) == set(rows_before)
    for name, row in rows_after.items():
        all_time = row["all_time"]
        assert (all_time["used"], all_time["spent"], all_time["received"]) == _figures(rows_before[name]), name
        # The merge dialog counts every transaction, as it did while they were all in the sheet.
        assert row["merge"]["label"] == rows_before[name]["merge"]["label"], name
    assert after["cards"] == before["cards"]
    assert after["cards_note"] == "The three summaries cover all time."
    assert rows_after["Toy Shop"]["merge"]["note"].startswith("1 transaction will move to the payee you choose: 0 in the sheet now, and 1 no longer in the sheet at the next sync.")

    # Used only in June: retired, not removed, though the sheet holds none of its transactions.
    toys = rows_after["Toy Shop"]
    assert [action["label"] for action in toys["actions"]] == ["Edit", "Merge", "Transactions", "Explore", "Retire"]
    answer = live.post(action="retire_payee", id=toys["id"], expected_updated_at=toys["updated_at"])
    assert answer["ok"] is True and answer["data"]["removed"] is False
    assert next(row for row in live.tabs()["payees"] if row["id"] == toys["id"])["deleted_at"] == ""

    # A new transaction counts at once, on top of what Postgres alone holds.
    express = rows_after["Corner Shop Express"]
    assert (express["used"], express["all_time"]["used"], express["all_time"]["spent"]) == (0, 1, "54.20")
    _add(live, subcategory_key="groceries", from_account_id=live.ids["bank"], from_amount="4.25", occurred_at="2026-11-18T12:00", payee_id=express["id"])
    again = _payees(live)[1]["Corner Shop Express"]
    assert (again["all_time"]["used"], again["all_time"]["spent"], again["all_time"]["first_on"], again["all_time"]["last_on"]) == (2, "58.45", "2026-07-05", "2026-11-18")

    # The report names every payee and says what was before the cut-off it was made at.
    payload = query("SELECT payload FROM reports WHERE report_key = 'payee-totals' AND period = 'all'")[0][0]
    assert (payload["cutoff"], payload["pages"], len(payload["rows"])) == ("2026-08-01", 1, 5)


def test_a_payee_merged_after_its_history_left_the_sheet_takes_that_history_with_it(live, connect, query):
    _seed(live)
    rows_before = _payees(live)[1]
    _two_prunes(live, connect)
    rows = _payees(live)[1]
    express, shop = rows["Corner Shop Express"], rows["Corner Shop"]
    assert express["merge"]["label"] == "Merge 1 transaction" and express["used"] == 0
    answer = live.post(action="merge_payee", from_id=express["id"], into_id=shop["id"], expected_updated_at=express["updated_at"])
    assert answer["ok"] is True and (answer["data"]["moved"], answer["data"]["older"]) == (0, 1)
    assert answer["data"]["message"].endswith("1 older transaction no longer in the sheet follows at the next sync.")
    merged = _payees(live)[1]["Corner Shop"]
    spent = Decimal(rows_before["Corner Shop"]["spent"]) + Decimal(rows_before["Corner Shop Express"]["spent"])
    assert (merged["all_time"]["used"], Decimal(merged["all_time"]["spent"])) == (rows_before["Corner Shop"]["used"] + 1, spent)
    # And the next sync says the same from Postgres, where the rows have now moved.
    _sync(live, connect)
    synced = _payees(live)[1]["Corner Shop"]
    assert (synced["all_time"]["used"], Decimal(synced["all_time"]["spent"])) == (merged["all_time"]["used"], spent)


def test_a_recurring_amount_stays_locked_after_the_transaction_that_confirmed_it_is_pruned(live, connect, query):
    bank = live.ids["bank"]
    rent = _recurring(live, name="Rent", subcategory_key="rent", from_account_id=bank, amount="900")
    _recurring(live, name="Gym", subcategory_key="gym", from_account_id=bank, amount="30")
    _add(live, subcategory_key="rent", from_account_id=bank, from_amount="900", occurred_at="2026-07-01T08:00", recurring_id=rent)
    before = _items(live)
    assert (before["Rent"]["amount_locked"], before["Gym"]["amount_locked"]) == (True, False)

    _two_prunes(live, connect)
    assert [row for row in live.tabs()["transactions"] if row["recurring_id"] == rent] == []
    assert query("SELECT payload FROM reports WHERE report_key = 'recurring-use'")[0][0] == {"display_currency": "GBP", "cutoff": "2026-08-01", "columns": ["id", "used"], "rows": [[rent, 1]]}
    after = _items(live)
    assert (after["Rent"]["amount_locked"], after["Gym"]["amount_locked"]) == (True, False)

    def change(item, amount):
        row = next(row for row in live.tabs()["recurring_transactions"] if row["id"] == item["id"])
        return live.post(
            action="update_recurring",
            id=item["id"],
            expected_updated_at=item["updated_at"],
            name=row["name"],
            subcategory_key=row["subcategory_key"],
            amount=amount,
            frequency="monthly",
            day_of_month="1",
            day_of_week="",
            month_of_year="",
            start_on="2026-06-01",
            end_on="",
            from_account_id=bank,
            to_account_id="",
            payee_name="",
        )

    refused = change(after["Rent"], "950")
    assert (refused["ok"], refused["error"]) == (False, "recurring_amount_locked")
    assert change(after["Gym"], "35")["ok"] is True
    amounts = {row["name"]: row["amount"] for row in live.tabs()["recurring_transactions"]}
    assert amounts == {"Rent": 900, "Gym": 35}


def test_all_time_totals_by_beneficiary_are_the_months_the_sheet_showed_added_up(live, connect, query):
    _seed(live)
    assert live.get(action="view_budget", month="2026-10")["data"]["beneficiaries"]["all_time"]["show"] is False
    spent: dict[str, Decimal] = {}
    for month in MONTHS:
        for person in live.get(action="view_budget", month=month)["data"]["beneficiaries"]["rows"]:
            spent[person["key"]] = spent.get(person["key"], Decimal(0)) + Decimal(person["amount"])
    assert len(spent) >= 3 and all(amount > 0 for amount in spent.values())

    _two_prunes(live, connect)
    card = live.get(action="view_budget", month="2026-11")["data"]["beneficiaries"]["all_time"]
    assert card["show"] is True and card["title"] == "All time"
    assert {row["key"]: Decimal(row["amount"]) for row in card["rows"]} == spent
    assert [Decimal(row["amount"]) for row in card["rows"]] == sorted(spent.values(), reverse=True)


def test_net_worth_by_month_on_home_is_the_sheets_own_net_worth_for_this_month_and_is_hidden_before_a_sync(live, connect, query):
    assert live.get(action="view_home", month="2026-10")["data"]["worth_by_month"]["show"] is False
    _two_prunes(live, connect)
    card = live.get(action="view_home", month="2026-11")["data"]["worth_by_month"]
    assert card["show"] is True
    months = [row["month"] for row in card["rows"]]
    assert months == sorted(months, reverse=True) and months[0] == "2026-11" and months[-1] == "2026-06"
    # This month is as of the day of the sync, and is the figure Accounts shows today.
    assert card["rows"][0]["amount"] == live.get(action="view_accounts")["data"]["net_worth"]["amount"]
    assert card["rows"][0]["label"] == "Nov 2026, to 19 Nov"
    # Each month's change is its own figure less the month before's.
    for newer, older in zip(card["rows"], card["rows"][1:], strict=False):
        assert Decimal(newer["change"]) == Decimal(newer["amount"]) - Decimal(older["amount"])
    assert max(Decimal(row["percent"]) for row in card["rows"]) == Decimal("100.00")
