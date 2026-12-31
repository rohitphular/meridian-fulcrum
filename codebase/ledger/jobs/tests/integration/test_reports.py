"""Reports end to end: the job against a real PostgreSQL and the real Apps Script files serving an
in-memory sheet over loopback (tests/fixtures/sheet-server.cjs). The rates source is faked: nothing
here reaches the internet, the real sheet or the real backend.

The stand-in starts on 20 October 2026 with history from June. The first sync moves June out of the
sheet; moving the clock to 19 November makes the next one move July out. Every figure a report gives
is checked against the sheet's own screen for the same month, or against arithmetic written out here.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from uuid import uuid4

from api.server import route
from api.service import SyncService
from rates.source import RatesSourceError
from reports.build import PAYLOAD_LIMIT, payee_totals, payload_size
from sync.reports import build_reports
from sync.run import run_sync
from tests.integration.test_window import ALL_DONE, NOVEMBER, _rates, _statuses, _sync, _texts, _to_november

GBP_JUNE, INR_JUNE = Decimal("69.12345678"), Decimal("8001.5")
GBP_JULY, INR_JULY = Decimal("68.9"), Decimal("7900.25")


def _pence(amount: Decimal) -> str:
    return str(amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _add(live, **fields) -> str:
    answer = live.post(action="create_transaction", **fields)
    assert answer["ok"] is True, answer
    return answer["data"]["id"]


def _seed(live) -> dict[str, str]:
    """More history, added in October before anything has left the sheet: a £10 gift split three ways
    and interest on the card in June; in July a fee paid from the bank to the card's lender, interest
    added to the card and paid to that same lender, and food bought from the lender."""
    bank, card = live.ids["bank"], live.ids["card"]
    made = {
        "gift": _add(live, subcategory_key="groceries", from_account_id=bank, from_amount="10", occurred_at="2026-06-10T12:00", payee_name="Toy Shop", beneficiaries=["rohit", "reena", "aryan"]),
        "juneInterest": _add(live, subcategory_key="interest-charged", from_account_id=card, from_amount="12.34", occurred_at="2026-06-15T09:00"),
        "fee": _add(live, subcategory_key="debt-fees", from_account_id=bank, from_amount="3.50", occurred_at="2026-07-10T09:00", payee_name="Blue Card Bank"),
    }
    lender = next(row for row in live.tabs()["payees"] if row["name"] == "Blue Card Bank")
    assert live.post(action="update_payee", id=lender["id"], expected_updated_at=lender["updated_at"], linked_account_id=card)["ok"] is True
    made["julyInterest"] = _add(live, subcategory_key="interest-charged", from_account_id=card, from_amount="5", occurred_at="2026-07-11T09:00", payee_id=lender["id"])
    made["lunch"] = _add(live, subcategory_key="groceries", from_account_id=bank, from_amount="2", occurred_at="2026-07-12T09:00", payee_id=lender["id"])
    made["lender"] = lender["id"]
    return made


def _reports(query) -> dict[tuple[str, str], dict]:
    return {(key, period): payload for key, period, payload in query("SELECT report_key, period, payload FROM reports")}


def _sheet_reports(live) -> list[dict]:
    return [row for row in live.tabs().get("reports", []) if row["report_key"] != ""]


def _service(live, connect) -> SyncService:
    return SyncService(connect, live.sheet, lambda token: live.backend(), _rates(), lambda: live.now)


def _same_as_home(report: dict, home: dict) -> None:
    """A monthly-summary row against view_home for the same month, field by field."""
    tiles = {tile["key"]: tile["amount"] for tile in home["tiles"]}
    assert report["income"] == tiles["income"]
    assert report["spending"] == tiles["spending"]
    assert report["debt_repaid"] == tiles["debt"]
    assert report["paid_to_cards"] == home["cards_paid"]["amount"]
    assert report["invested"] == tiles["invest"]
    assert report["left_over"] == home["left_over"]["amount"]
    assert report["borrowed"] == home["borrowed"]["amount"]
    assert report["count"] == home["count"]
    assert report["month"] == home["month"]
    assert report["display_currency"] == report["currency"] == home["display_currency"]
    spent = [(row["key"], row["label"], row["amount"]) for row in home["where"]["rows"] if row["tone"] == "spending"]
    assert [(entry["key"], entry["label"], entry["amount"]) for entry in report["categories"]] == spent
    assert report["missing_rates"] == []


def test_the_sixth_step_writes_six_reports_to_postgres_and_the_sheet_and_no_screen_changes_until_then(live, connect, query):
    _seed(live)
    # Before any sync: no tab, no card, and Payees and Debts say what they always said.
    assert "reports" not in live.tabs()
    assert live.get(action="view_report", report_key="monthly-summary")["error"] == "report_missing"
    before = live.get(action="view_home", month="2026-10")["data"]
    assert before["earlier_months"] == []
    assert live.get(action="view_payees")["data"]["covers_text"] == "Totals cover everything recorded."

    steps = _sync(live, connect)
    assert _statuses(steps) == ALL_DONE
    assert [step["key"] for step in steps] == ["pull", "verify", "rates", "checkpoint", "prune", "reports"]
    assert _texts(steps)["reports"] == "6 reports recomputed from full history and replaced in the sheet"

    found = query("SELECT report_key, count(*), count(DISTINCT generated_at), min(generated_at) FROM reports GROUP BY 1 ORDER BY 1")
    # One instant for the whole run: the run's own clock.
    assert [(key, count, instants, at) for key, count, instants, at in found] == [
        ("beneficiary-totals", 1, 1, live.now),
        ("debt-cost", 1, 1, live.now),
        ("history-lines", 1, 1, live.now),
        ("monthly-summary", 5, 1, live.now),
        ("net-worth", 5, 1, live.now),
        ("older-transactions", 1, 1, live.now),
        ("payee-totals", 1, 1, live.now),
        ("recurring-use", 1, 1, live.now),
    ]
    # The sheet holds the very same rows, as text, with the tab's sync columns.
    sheet = _sheet_reports(live)
    assert len(sheet) == 16 and len({row["id"] for row in sheet}) == 16
    assert {(row["report_key"], row["period"]) for row in sheet} == set(_reports(query))
    assert {row["generated_at"] for row in sheet} == {"2026-10-20T12:00:00.000Z"}
    assert all(row["deleted_at"] == "" and row["created_at"] != "" for row in sheet)
    for (key, period), payload in _reports(query).items():
        answer = live.get(action="view_report", report_key=key, period=period)
        assert answer["ok"] is True and answer["data"]["payload"] == payload
        assert payload["display_currency"] == "GBP"
    # The reports tab is the job's own output: it is not one of the tables pulled back or verified.
    assert query("SELECT count(*) FROM sync_state WHERE table_name = 'reports'") == [(0,)]


def test_monthly_summary_is_home_field_by_field_for_a_month_in_the_sheet_and_for_months_that_have_left_it(live, connect, query):
    _seed(live)
    june = live.get(action="view_home", month="2026-06")["data"]
    assert june["count"] == 2
    _to_november(live, connect)
    july = live.get(action="view_home", month="2026-07")["data"]
    assert july["count"] == 10
    assert _statuses(_sync(live, connect)) == ALL_DONE
    assert live.get(action="view_transactions", month="2026-07")["data"]["count"] == 0
    reports = _reports(query)

    # Months that have left the sheet: as the sheet showed them, and as the local job reads them now.
    service = _service(live, connect)
    for month, sheet_home in (("2026-06", june), ("2026-07", july)):
        _same_as_home(reports[("monthly-summary", month)], sheet_home)
        status, body = route(service, "GET", f"/view/home?month={month}", b"")
        assert (status, body["ok"]) == (200, True)
        _same_as_home(reports[("monthly-summary", month)], body["data"])
    # July's 120.00 went to the card: what was bought on it is in spending, so it is not debt repaid.
    july_report = reports[("monthly-summary", "2026-07")]
    assert (july_report["income"], july_report["spending"], july_report["debt_repaid"], july_report["paid_to_cards"]) == ("2100.10", "106.60", "0.00", "120.00")
    assert Decimal(july_report["left_over"]) == Decimal(july_report["income"]) - Decimal(july_report["spending"]) - Decimal(july_report["debt_repaid"]) - Decimal(july_report["invested"])
    assert reports[("monthly-summary", "2026-06")]["spending"] == "22.34"
    # Months still in the sheet: the sheet's own Home, now.
    for month in ("2026-08", "2026-10"):
        _same_as_home(reports[("monthly-summary", month)], live.get(action="view_home", month=month)["data"])
    assert sorted(period for key, period in reports if key == "monthly-summary") == ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]
    # September had nothing in it: a row of zeros, which is not the same as no row.
    september = reports[("monthly-summary", "2026-09")]
    assert (september["count"], september["income"], september["spending"], september["left_over"], september["categories"]) == (0, "0.00", "0.00", "0.00", [])

    # Home lists only the months before the cut-off, newest first, in the report's figures.
    home = live.get(action="view_home", month="2026-10")["data"]
    assert [row["month"] for row in home["earlier_months"]] == ["2026-07", "2026-06"]
    assert [cell["amount"] for cell in home["earlier_months"][0]["cells"]] == ["2100.10", "106.60", "0.00", "0.00", july["left_over"]["amount"]]
    assert [cell["text"] for cell in home["earlier_months"][0]["cells"]][:3] == [tile["text"] for tile in july["tiles"]][:3]
    assert home["earlier"]["sub"] == "No longer in the sheet. These figures come from the report generated 19 Nov 2026, 12:00."
    # The month's own figures did not move.
    assert {key: value for key, value in home.items() if key not in ("earlier_months", "earlier")} == {
        key: value for key, value in live.get(action="view_home", month="2026-10")["data"].items() if key not in ("earlier_months", "earlier")
    }


def test_a_report_follows_the_display_currency_and_still_equals_home(live, connect, query):
    assert live.post(action="update_setting", key="display_currency", value="INR")["ok"] is True
    _to_november(live, connect)
    july = live.get(action="view_home", month="2026-07")["data"]
    assert _statuses(_sync(live, connect)) == ALL_DONE
    reports = _reports(query)
    assert {payload["display_currency"] for payload in reports.values()} == {"INR"}
    _same_as_home(reports[("monthly-summary", "2026-07")], july)
    _same_as_home(reports[("monthly-summary", "2026-08")], live.get(action="view_home", month="2026-08")["data"])
    # A debt keeps its own currency whatever the display currency is.
    assert reports[("debt-cost", "all")]["rows"][0]["currency"] == "GBP"
    # Net worth for this month is the sheet's net worth today.
    assert reports[("net-worth", "2026-11")]["net_worth"] == live.get(action="view_accounts")["data"]["net_worth"]["amount"]


def test_net_worth_at_a_month_end_is_the_balances_then_at_the_rate_then_and_a_later_valuation_is_not_used(live, connect, query):
    _seed(live)
    _to_november(live, connect)
    assert _statuses(_sync(live, connect)) == ALL_DONE
    reports = _reports(query)
    assert sorted(period for key, period in reports if key == "net-worth") == ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]

    def owned(*parts: Decimal) -> str:
        """Each account's share to the penny, then added: the sheet's server adds them the same way."""
        return _pence(sum((Decimal(_pence(part)) for part in parts), Decimal(0)))

    # 30 June, at the rate of 2 June. Half the flat is yours; New Saver is not tracked yet.
    bank = Decimal("1000.10") - 10
    flat = Decimal("9000000") / 2
    card = Decimal("-463.20") - Decimal("12.34")
    june = reports[("net-worth", "2026-06")]
    assert june["as_of"] == "2026-06-30"
    assert june["owned"] == owned(bank, Decimal("35200") * GBP_JUNE / INR_JUNE, flat * GBP_JUNE / INR_JUNE)
    assert june["owed"] == _pence(-card) == "475.54"
    assert june["net_worth"] == _pence(Decimal(june["owned"]) + card)

    # 31 August, at the rate of 30 July. The deleted July spend counts for nothing; the flat was
    # valued at 12,500,000 on 1 September, which is after the month's end, so it is still 9,000,000.
    bank = Decimal("1000.10") - 10 + Decimal("2100.10") - Decimal("54.20") - 500 - 120 - Decimal("0.10") - Decimal("3.50") - 2 - Decimal("7.07") - 200
    savings = Decimal("35200") - Decimal("1250.75") + Decimal("52750.55")
    card = Decimal("-463.20") - Decimal("12.34") - 31 - 5 + 120 + 200
    august = reports[("net-worth", "2026-08")]
    assert august["as_of"] == "2026-08-31"
    assert august["owned"] == owned(bank, savings * GBP_JULY / INR_JULY, flat * GBP_JULY / INR_JULY)
    assert august["owed"] == _pence(-card) == "191.54"
    # 30 September: the valuation now counts, and New Saver has opened with 250.
    september = reports[("net-worth", "2026-09")]
    assert september["owned"] == owned(bank, Decimal(250), savings * GBP_JULY / INR_JULY, Decimal("12500000") / 2 * GBP_JULY / INR_JULY)
    assert september["owned"] != august["owned"]
    # This month is as of today, and is the sheet's own net worth today.
    assert reports[("net-worth", "2026-11")]["as_of"] == "2026-11-19"
    assert reports[("net-worth", "2026-11")]["net_worth"] == live.get(action="view_accounts")["data"]["net_worth"]["amount"]
    for payload in (june, august, september):
        assert Decimal(payload["net_worth"]) == Decimal(payload["owned"]) - Decimal(payload["owed"])


def test_payee_totals_cover_months_that_have_left_the_sheet_and_a_merged_payee_counts_as_the_one_kept(live, connect, query):
    made = _seed(live)
    _to_november(live, connect)
    assert _statuses(_sync(live, connect)) == ALL_DONE
    payload = _reports(query)[("payee-totals", "all")]
    assert payload["columns"] == ["id", "name", "used", "spent", "received", "first_on", "last_on", "used_before", "spent_before", "received_before"]
    assert (payload["pages"], payload["cutoff"]) == (1, "2026-08-01")
    rows = {row[1]: row[2:7] for row in payload["rows"]}
    # What each had before the cut-off: everything but Corner Shop's October spend.
    assert {row[1]: row[7:] for row in payload["rows"]} == {
        "Corner Shop": [1, "10.80", "0.00"],
        "Corner Shop Express": [1, "54.20", "0.00"],
        "Blue Card Bank": [3, "10.50", "0.00"],
        "Toy Shop": [1, "10.00", "0.00"],
        "Acme Works": [1, "0.00", "2100.10"],
    }
    shop, express = live.ids["payees"]["shop"], live.ids["payees"]["express"]
    # Most spent first. Corner Shop's July spend was in rupees and is no longer in the sheet.
    assert [row[1] for row in payload["rows"]] == ["Corner Shop", "Corner Shop Express", "Blue Card Bank", "Toy Shop", "Acme Works"]
    assert rows["Corner Shop"] == [2, "65.00", "0.00", "2026-07-06", "2026-10-03"]
    assert rows["Corner Shop Express"] == [1, "54.20", "0.00", "2026-07-05", "2026-07-05"]
    assert rows["Blue Card Bank"] == [3, "10.50", "0.00", "2026-07-10", "2026-07-12"]
    assert rows["Toy Shop"] == [1, "10.00", "0.00", "2026-06-10", "2026-06-10"]
    assert rows["Acme Works"] == [1, "0.00", "2100.10", "2026-07-01", "2026-07-01"]
    assert "other" not in payload
    assert payload["total"] == {"payees": 5, "used": 8, "spent": "139.70", "received": "2100.10"}

    # The sheet shows its own window and, beside it, the all-time figure.
    view = live.get(action="view_payees")["data"]
    assert view["summary"] == "5 payees"
    assert view["covers_text"] == "Totals cover the months in the sheet; all-time totals come from the report generated 19 Nov 2026."
    by_name = {row["name"]: row for row in view["rows"]}
    assert (by_name["Corner Shop"]["spent"], by_name["Corner Shop"]["all_time"]["spent"], by_name["Corner Shop"]["all_time"]["used"]) == ("54.20", "65.00", 2)
    assert (by_name["Toy Shop"]["used"], by_name["Toy Shop"]["all_time"]["amount_text"]) == (0, "all time \u00a310.00")

    # Merged after its only transaction left the sheet: the next report counts it as the payee kept.
    stamp = next(row["updated_at"] for row in live.tabs()["payees"] if row["id"] == express)
    assert live.post(action="merge_payee", from_id=express, into_id=shop, expected_updated_at=stamp)["ok"] is True
    assert _statuses(_sync(live, connect)) == ALL_DONE
    payload = _reports(query)[("payee-totals", "all")]
    assert [row[1] for row in payload["rows"]] == ["Corner Shop", "Blue Card Bank", "Toy Shop", "Acme Works"]
    assert payload["rows"][0] == [shop, "Corner Shop", 3, "119.20", "0.00", "2026-07-05", "2026-10-03", 2, "65.00", "0.00"]
    assert payload["total"] == {"payees": 4, "used": 8, "spent": "139.70", "received": "2100.10"}
    assert made["lender"] in {row[0] for row in payload["rows"]}


def test_beneficiary_totals_split_ten_pounds_three_ways_to_the_penny_and_spending_with_no_split_is_your_own(live, connect, query):
    made = _seed(live)
    shares = sorted(str(row["share_percent"]) for row in live.tabs()["transaction_beneficiaries"] if row["transaction_id"] == made["gift"])
    assert [Decimal(share) for share in shares] == [Decimal(33), Decimal(33), Decimal(34)]
    _to_november(live, connect)
    assert _statuses(_sync(live, connect)) == ALL_DONE
    reports = _reports(query)
    payload = reports[("beneficiary-totals", "all")]
    rows = {row["key"]: row for row in payload["rows"]}
    # The gift alone: 3.40, 3.30, 3.30. The two shop visits are halves of 54.20.
    assert rows["reena"]["spent"] == _pence(Decimal("3.30") + Decimal("27.10")) == "30.40"
    assert rows["aryan"]["spent"] == "30.40"
    # Everything else had no split and is Rohit's own, with his 3.40 and his two halves.
    assert rows["rohit"]["spent"] == _pence(Decimal("190.21") - Decimal("60.80")) == "129.41"
    assert (rows["rohit"]["relationship"], rows["rohit"]["name"], rows["rohit"]["by_year"]) == ("self", "Rohit", {"2026": "129.41"})
    assert [row["key"] for row in payload["rows"]] == ["rohit", "aryan", "reena"]
    # What the sheet no longer holds, apart: with what it still holds it is the whole.
    first = date.fromisoformat(payload["cutoff"])
    assert first == date.fromisoformat(reports[("payee-totals", "all")]["cutoff"])
    held = sum((Decimal(reports[key]["spending"]) for key in reports if key[0] == "monthly-summary" and key[1] < payload["cutoff"][:7]), Decimal(0))
    assert sum(Decimal(row["spent_before"]) for row in payload["rows"]) == held > 0
    assert all(Decimal(row["spent_before"]) <= Decimal(row["spent"]) for row in payload["rows"])
    # The parts add up to all spending, which is the months added together.
    months = sum(Decimal(reports[key]["spending"]) for key in reports if key[0] == "monthly-summary")
    assert Decimal(payload["total"]) == sum(Decimal(row["spent"]) for row in payload["rows"]) == months == Decimal("190.21")


def test_a_deleted_transaction_is_in_no_report(live, connect, query):
    _to_november(live, connect)
    assert _statuses(_sync(live, connect)) == ALL_DONE
    gone = live.ids["tx"]["julyGone"]
    assert query("SELECT deleted_at IS NOT NULL, from_amount FROM transactions WHERE id = %s", (gone,)) == [(True, Decimal("9.99"))]
    reports = _reports(query)
    # July without it: 54.20 + 31 + 1,250.75 rupees + 0.10; with it every figure below would be 9.99 more.
    assert (reports[("monthly-summary", "2026-07")]["spending"], reports[("monthly-summary", "2026-07")]["count"]) == ("96.10", 7)
    assert reports[("beneficiary-totals", "all")]["total"] == "157.37"
    bank = Decimal("1000.10") + Decimal("2100.10") - Decimal("54.20") - 500 - 120 - Decimal("0.10")
    rupees = Decimal("35200") - Decimal("1250.75") + Decimal("52750.55") + Decimal("9000000") / 2
    assert reports[("net-worth", "2026-07")]["owned"] == _pence(bank + rupees * GBP_JULY / INR_JULY)
    assert gone not in str(reports)


def test_debt_cost_counts_interest_through_the_account_and_a_fee_through_the_payee_once_each(live, connect, query):
    _seed(live)
    _to_november(live, connect)
    assert _statuses(_sync(live, connect)) == ALL_DONE
    payload = _reports(query)[("debt-cost", "all")]
    # June interest 12.34 and July interest 5 left the card; the 3.50 fee left the bank for the card's
    # lender. The July interest also names the lender and is counted once. Food from the lender is no cost.
    assert payload["rows"] == [{"id": live.ids["card"], "name": "Blue Card", "currency": "GBP", "borrowed": "0.00", "repaid": "320.00", "interest_and_fees": "20.84", "interest_before": "20.84"}]
    # The sheet has August on only, where the card cost nothing: it shows the report's figure.
    debts = live.get(action="view_debts")["data"]
    card = next(row for row in debts["debts"] if row["name"] == "Blue Card")
    assert (card["cost"], card["cost_source"]) == ("20.84", "report")
    assert card["more"].endswith("Interest and fees so far \u00a320.84 (all time)")
    assert debts["report"]["note"] == "Interest and fees so far covers all time: what has left the sheet comes from the report generated 19 Nov 2026, 12:00."


def test_a_second_run_gives_the_same_rows_with_a_new_time_and_no_twins_and_verify_still_passes(live, connect, query):
    _seed(live)
    _to_november(live, connect)
    assert _statuses(_sync(live, connect)) == ALL_DONE
    first, first_sheet = _reports(query), _sheet_reports(live)
    live.clock(NOVEMBER + timedelta(hours=3, milliseconds=250))
    steps = _sync(live, connect)
    # Verify runs with the reports tab in the sheet and nothing pulled from it.
    assert _statuses(steps) == ALL_DONE and _texts(steps)["pull"] == "Nothing new to copy"
    assert _reports(query) == first
    assert query("SELECT count(*), count(DISTINCT (report_key, period)), count(DISTINCT generated_at), min(generated_at) FROM reports") == [
        (len(first), len(first), 1, NOVEMBER + timedelta(hours=3, milliseconds=250))
    ]
    again = _sheet_reports(live)
    assert [(row["report_key"], row["period"], row["payload"]) for row in again] == [(row["report_key"], row["period"], row["payload"]) for row in first_sheet]
    assert {row["generated_at"] for row in again} == {"2026-11-19T15:00:00.250Z"}
    assert len(live.tabs()["reports"]) == len(first)
    assert live.get(action="view_settings")["data"]["sync"]["rows"][-1] == {"label": "Reports", "text": "Generated 19 Nov 2026, 15:00"}


def test_rows_written_under_an_older_rule_are_replaced_for_every_month_by_the_next_sync(live, connect, query):
    """A month that left the sheet long ago is worked out again at every sync, from the full history,
    under the rules of the code that runs: a row an older version wrote (a card repayment still in
    debt_repaid, no paid_to_cards) does not outlive the next sync, on either side."""
    _seed(live)
    _to_november(live, connect)
    assert _statuses(_sync(live, connect)) == ALL_DONE
    fresh, fresh_sheet = _reports(query), {(row["report_key"], row["period"]): row["payload"] for row in _sheet_reports(live)}
    months = sorted(period for key, period in fresh if key == "monthly-summary")
    assert len(months) >= 4, "months that have left the sheet and months still in it"
    # Every monthly row is made to look as an older version wrote it, in PostgreSQL and in the sheet.
    stale = '{"display_currency": "GBP", "currency": "GBP", "month": "2026-06", "income": "1.00", "spending": "0.00", "debt_repaid": "999.00", "left_over": "-998.00"}'
    query("UPDATE reports SET payload = %s::jsonb WHERE report_key = 'monthly-summary'", (stale,))
    for row in _sheet_reports(live):
        if row["report_key"] == "monthly-summary":
            live.cell("reports", row["id"], "payload", stale)
    live.clock(NOVEMBER + timedelta(hours=1))
    assert _statuses(_sync(live, connect)) == ALL_DONE
    assert _reports(query) == fresh
    again = {(row["report_key"], row["period"]): row["payload"] for row in _sheet_reports(live)}
    assert again == fresh_sheet
    assert all("paid_to_cards" in payload for (key, _), payload in _reports(query).items() if key == "monthly-summary")


def test_a_month_whose_only_transaction_was_deleted_loses_its_row_on_both_sides(live, connect, query):
    _to_november(live, connect)
    assert _statuses(_sync(live, connect)) == ALL_DONE
    assert ("monthly-summary", "2026-10") in _reports(query)
    only = live.ids["tx"]["octShop"]
    stamp = next(row["updated_at"] for row in live.tabs()["transactions"] if row["id"] == only)
    assert live.post(action="delete_transaction", id=only, expected_updated_at=stamp)["ok"] is True
    assert _statuses(_sync(live, connect)) == ALL_DONE
    reports = _reports(query)
    assert sorted(period for key, period in reports if key == "monthly-summary") == ["2026-07", "2026-08"]
    sheet = _sheet_reports(live)
    assert sorted(row["period"] for row in sheet if row["report_key"] == "monthly-summary") == ["2026-07", "2026-08"]
    assert len(sheet) == len(reports) == 14
    assert live.get(action="view_report", report_key="monthly-summary", period="2026-10")["error"] == "report_missing"
    # The month is still a month for net worth, and its payee is no longer in the totals.
    assert ("net-worth", "2026-10") in reports
    assert reports[("payee-totals", "all")]["total"]["used"] == 3


def test_when_the_rates_step_fails_reports_are_not_run_and_the_last_reports_stay(live, connect, query):
    assert _statuses(_sync(live, connect)) == ALL_DONE
    kept, kept_sheet = query("SELECT report_key, period, generated_at, payload FROM reports ORDER BY 1, 2"), _sheet_reports(live)
    assert len(kept) == 15

    def unreachable(first, last, codes):
        raise RatesSourceError("The rates source (Yahoo Finance) could not be read. Nothing was written; sync again later.")

    live.clock(datetime(2026, 10, 21, 9, 0, tzinfo=UTC))
    _add(live, subcategory_key="groceries", from_account_id=live.ids["bank"], from_amount="40", occurred_at="2026-10-21T08:00")
    steps = run_sync(live.sources(connect, unreachable))
    assert _statuses(steps) == ["done", "done", "failed", "not_run", "not_run", "not_run"]
    assert steps[5] == {"key": "reports", "name": "Reports", "status": "not_run", "text": "Not run"}
    # The new spend reached PostgreSQL, but no report was made from it.
    assert query("SELECT count(*) FROM transactions WHERE from_amount = 40") == [(1,)]
    assert query("SELECT report_key, period, generated_at, payload FROM reports ORDER BY 1, 2") == kept
    assert _sheet_reports(live) == kept_sheet
    # The next good run makes them again, with the spend in October.
    assert _statuses(_sync(live, connect)) == ALL_DONE
    assert _reports(query)[("monthly-summary", "2026-10")]["spending"] == "94.20"


def test_a_sheet_that_will_not_take_the_reports_fails_the_step_and_keeps_the_last_reports_on_both_sides(live, connect, query):
    live.fail("write_reports")
    steps = _sync(live, connect)
    assert _statuses(steps) == ["done", "done", "done", "done", "done", "failed"]
    assert steps[5]["text"] != "" and "Traceback" not in steps[5]["text"]
    # Nothing half-written: no rows in PostgreSQL, no tab in the sheet, and the screens are as before.
    assert query("SELECT count(*) FROM reports") == [(0,)]
    assert "reports" not in live.tabs()
    assert live.get(action="view_home", month="2026-10")["data"]["earlier_months"] == []
    assert _statuses(_sync(live, connect)) == ALL_DONE
    kept = query("SELECT report_key, period, generated_at, payload FROM reports ORDER BY 1, 2")
    assert len(kept) == 15

    # The job's secret is wrong: the server refuses, and the reports of the last run stay.
    live.clock(datetime(2026, 10, 21, 9, 0, tzinfo=UTC))
    sources = live.sources(connect, _rates())
    calls = []

    def backend():
        made = sources.backend()

        def refused(generated_at, rows):
            calls.append(len(rows))
            return live.backend(secret="x" * 40).write_reports(generated_at, rows)

        made.write_reports = refused
        return made

    steps = run_sync(replace(sources, backend=backend))
    assert _statuses(steps) == ["done", "done", "done", "done", "done", "failed"] and calls == [15]
    assert steps[5]["text"] == "The sheet's server refused the reports: Only the local sync job can do that."
    assert query("SELECT report_key, period, generated_at, payload FROM reports ORDER BY 1, 2") == kept
    assert {row["generated_at"] for row in _sheet_reports(live)} == {"2026-10-20T12:00:00.000Z"}


def test_five_hundred_payees_are_all_named_over_two_rows_of_the_tab_and_sum_to_the_total(live, connect, query):
    assert _statuses(_sync(live, connect)) == ALL_DONE
    seed = live.ids["tx"]["octShop"]
    amounts = [Decimal(index) + Decimal(index) / 100 for index in range(1, 501)]
    for index, amount in enumerate(amounts, start=1):
        payee = str(uuid4())
        query("INSERT INTO payees (id, name, is_active, created_at, updated_at) VALUES (%s, %s, TRUE, now(), now())", (payee, f"Payee number {index:03d} with a fairly long name"))
        query(
            "INSERT INTO transactions (id, occurred_at, timezone, subcategory_key, from_account_id, from_amount, payee_id, created_at, updated_at) "
            "SELECT %s, occurred_at, timezone, subcategory_key, from_account_id, %s, %s, created_at, updated_at FROM transactions WHERE id = %s",
            (str(uuid4()), amount, payee, seed),
        )
    connection = connect()
    pages = payee_totals(connection, date(2026, 10, 20), "GBP")
    assert [period for period, _ in pages] == ["all", "all-2"]
    payload = pages[0][1]
    assert payload["pages"] == 2 and "other" not in payload
    named = [row for _, page in pages for row in page["rows"]]
    # Every payee that was ever used, most spent first: nobody is folded into a line of others.
    assert len(named) == 503 and len({row[0] for row in named}) == 503
    assert named[0][1:4] == ["Payee number 500 with a fairly long name", 1, "505.00"]
    assert next(row[1:4] for row in named if row[1].startswith("Payee number 001")) == ["Payee number 001 with a fairly long name", 1, "1.01"]
    assert [Decimal(row[3]) for row in named] == sorted((Decimal(row[3]) for row in named), reverse=True)
    grand = sum(amounts) + Decimal("119.20")
    assert payload["total"] == {"payees": 503, "used": 504, "spent": _pence(grand), "received": "2100.10"}
    assert sum(Decimal(row[3]) for row in named) == Decimal(payload["total"]["spent"]) == grand
    # Each page fits a sheet cell, and the sheet's own server takes the whole set.
    assert all(payload_size(page) <= PAYLOAD_LIMIT for _, page in pages)
    rows = build_reports(connection, date(2026, 10, 20))
    assert live.backend().write_reports(datetime(2026, 10, 20, 13, 0, tzinfo=UTC), rows) == len(rows)
    assert live.get(action="view_report", report_key="payee-totals")["data"]["payload"] == payload
    assert live.get(action="view_report", report_key="payee-totals", period="all-2")["data"]["payload"] == pages[1][1]
