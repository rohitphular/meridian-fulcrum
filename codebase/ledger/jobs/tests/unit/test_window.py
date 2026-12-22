"""The window's pure rules: the cut-off, which days need rates, what a whole set is, what a prune
removes, and the arithmetic the PostgreSQL views share with the sheet's server."""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal

import pytest

from core.window import cutoff_for, day_text, today_in
from rates.source import derive, parse_chart
from sheets.backend import SheetBackend, stamp_text
from sync.prune import candidates, proof_text, proof_values
from sync.rates import missing_days, wanted_spans, whole_sets
from sync.verify import sheet_cutoff, window_rows
from views.figures import Book, amount_text, fixed, js_round, round_money
from views.screens import _percent_text, _share


@pytest.mark.parametrize(
    ("today", "cutoff"),
    [("2026-12-21", "2026-09-01"), ("2026-11-19", "2026-08-01"), ("2027-02-15", "2026-11-01"), ("2027-03-01", "2026-12-01"), ("2027-01-31", "2026-10-01"), ("2026-03-31", "2025-12-01")],
)
def test_the_cut_off_is_the_first_of_the_month_three_months_before_todays(today, cutoff):
    assert cutoff_for(date.fromisoformat(today)) == date.fromisoformat(cutoff)


def test_today_is_the_day_in_the_home_timezone():
    # 00:10 on 1 March at home is already March: the cut-off is 1 December.
    assert cutoff_for(today_in("Europe/London", datetime(2027, 3, 1, 0, 10, tzinfo=UTC))) == date(2026, 12, 1)
    # 19:00 UTC on 28 February is still February in London and already 1 March in India.
    evening = datetime(2027, 2, 28, 19, 0, tzinfo=UTC)
    assert (today_in("Europe/London", evening), today_in("Asia/Kolkata", evening)) == (date(2027, 2, 28), date(2027, 3, 1))
    # No setting, or one that names no zone, falls back to the default home.
    assert today_in(None, evening) == today_in("Not/AZone", evening) == date(2027, 2, 28)
    assert day_text(date(2026, 8, 1)) == "1 Aug 2026"


def test_every_day_without_a_set_from_the_first_dated_day_to_today_is_missing():
    have = {date(2026, 11, 16), date(2026, 11, 18)}
    assert missing_days(date(2026, 11, 15), date(2026, 11, 19), have) == [date(2026, 11, 15), date(2026, 11, 17), date(2026, 11, 19)]
    # Nothing dated yet, or only in the future: today alone.
    assert missing_days(None, date(2026, 11, 19), set()) == [date(2026, 11, 19)]
    assert missing_days(date(2026, 12, 1), date(2026, 11, 19), {date(2026, 11, 19)}) == []


def test_a_day_is_all_or_nothing():
    day, other = date(2026, 11, 17), date(2026, 11, 18)
    fetched = {day: {"GBP": Decimal("70.1"), "INR": Decimal("8200.5"), "USD": Decimal("88")}, other: {"GBP": Decimal("70.2")}, date(2026, 11, 16): {"GBP": Decimal("1"), "INR": Decimal("1")}}
    # Only the days asked for, only the currencies asked for, and only when every one of them is there.
    assert whole_sets(fetched, [day, other], ["GBP", "INR"]) == {day: {"GBP": Decimal("70.1"), "INR": Decimal("8200.5")}}
    assert whole_sets({day: {"GBP": Decimal("0"), "INR": Decimal("1")}}, [day], ["GBP", "INR"]) == {}
    assert whole_sets({day: {"GBP": 70.1, "INR": Decimal("1")}}, [day], ["GBP", "INR"]) == {}


def _chart(zone, points):
    return {"chart": {"result": [{"meta": {"exchangeTimezoneName": zone}, "timestamp": [stamp for stamp, _ in points], "indicators": {"quote": [{"close": [close for _, close in points]}]}}]}}


def test_a_chart_answer_is_read_by_trading_day_in_the_exchanges_timezone_and_never_through_a_float():
    midnight_london = int(datetime(2026, 11, 17, 0, 0, tzinfo=UTC).timestamp())
    late_new_york = int(datetime(2026, 11, 18, 4, 0, tzinfo=UTC).timestamp())  # 23:00 on the 17th in New York
    assert parse_chart(_chart("Europe/London", [(midnight_london, Decimal("0.7612")), (midnight_london + 86400, None)])) == {date(2026, 11, 17): Decimal("0.7612")}
    assert parse_chart(_chart("America/New_York", [(late_new_york, Decimal("4100.5"))])) == {date(2026, 11, 17): Decimal("4100.5")}
    # A later bar of the same day replaces the earlier one; a price that is not above zero is no price.
    assert parse_chart(_chart("UTC", [(midnight_london, Decimal("1.5")), (midnight_london + 3600, Decimal("1.6")), (midnight_london + 86400, Decimal("0"))])) == {date(2026, 11, 17): Decimal("1.6")}
    assert parse_chart({"chart": {"result": [{"meta": {"exchangeTimezoneName": "UTC"}, "indicators": {"quote": [{}]}}]}}) == {}
    for broken in ({}, {"chart": {"result": None}}, {"chart": {"result": []}}, {"chart": {"result": [{"meta": {}}]}}):
        with pytest.raises(ValueError):
            parse_chart(broken)


def test_a_rate_is_grams_of_gold_in_the_currency_to_eight_places():
    day, holiday = date(2026, 11, 17), date(2026, 11, 18)
    gold = {day: Decimal("4000"), holiday: Decimal("4010")}
    per_dollar = {"GBP": {day: Decimal("0.76")}, "INR": {day: Decimal("88.5"), holiday: Decimal("88.6")}}
    sets = derive(gold, per_dollar, ["GBP", "INR", "USD"])
    # 4000 ÷ 31.1034768 = 128.60298627… dollars a gram; the 18th has no pound price, so it has no set.
    assert sets == {day: {"GBP": Decimal("97.73826957"), "INR": Decimal("11381.36428529"), "USD": Decimal("128.60298627")}}
    assert derive(gold, {}, ["GBP"]) == {}


def _rate(row_id, day, code, rate="1", deleted=None):
    return {"id": row_id, "rate_on": None if day is None else date.fromisoformat(day), "currency_code": code, "rate": Decimal(rate), "updated_at": NOW, "deleted_at": deleted}


def _txn(row_id, at, deleted=None):
    return {"id": row_id, "occurred_at": None if at is None else datetime.fromisoformat(at), "updated_at": NOW, "deleted_at": deleted}


NOW = datetime(2026, 11, 19, 12, 0, tzinfo=UTC)
CUTOFF = date(2026, 8, 1)


def test_a_prune_takes_what_is_before_the_cut_off_and_keeps_each_currencys_latest_rate_on_or_before_it():
    tables = {
        "transactions": [_txn("old", "2026-07-31T23:59:00"), _txn("gone", "2026-07-02T10:00:00", NOW), _txn("first", "2026-08-01T00:00:00"), _txn("undated", None)],
        "transaction_beneficiaries": [{"id": "s1", "transaction_id": "old"}, {"id": "s2", "transaction_id": "first"}, {"id": "s3", "transaction_id": "gone"}],
        "exchange_rates": [
            _rate("g1", "2026-06-30", "GBP"),
            _rate("g2", "2026-07-30", "GBP"),
            _rate("g3", "2026-08-02", "GBP"),
            _rate("i1", "2026-07-15", "INR"),
            _rate("i2", "2026-08-01", "INR"),
            # A deleted later rate is not one to keep from; a currency with nothing on or before the cut-off keeps everything.
            _rate("g4", "2026-07-31", "GBP", deleted=NOW),
            _rate("u1", "2026-08-05", "USD"),
        ],
    }
    leaving = candidates(tables, CUTOFF)
    assert [row["id"] for row in leaving["transactions"]] == ["old", "gone"]
    assert [row["id"] for row in leaving["transaction_beneficiaries"]] == ["s1", "s3"]
    assert [row["id"] for row in leaving["exchange_rates"]] == ["g1", "i1"]
    # Transactions go first: a prune that stops part-way never leaves a transaction without its beneficiary rows.
    assert list(leaving) == ["transactions", "transaction_beneficiaries", "exchange_rates"]
    # A beneficiary row whose transaction an earlier, unfinished prune removed goes with the next one.
    tables["transaction_beneficiaries"].append({"id": "s4", "transaction_id": "pruned-last-time"})
    assert [row["id"] for row in candidates(tables, CUTOFF)["transaction_beneficiaries"]] == ["s1", "s3", "s4"]


def test_a_row_is_compared_as_the_same_text_the_sheets_server_makes_of_its_own_cells():
    # The same cases as proofText_ (tests/window-backend.cjs).
    assert [proof_text(Decimal("20"), "money"), proof_text(Decimal("68.42"), "money"), proof_text(None, "money")] == ["20.00", "68.42", ""]
    assert [proof_text(Decimal("70.12345678"), "rate"), proof_text(Decimal("70.5"), "rate")] == ["70.12345678", "70.50000000"]
    assert [proof_text(Decimal("50"), "number"), proof_text(Decimal("33.34"), "number"), proof_text(Decimal("33.330000000000005"), "number"), proof_text(Decimal("0E-8"), "number")] == [
        "50",
        "33.34",
        "33.33",
        "0",
    ]
    assert proof_text(Decimal("100.000000"), "number") == "100"
    assert [proof_text(date(2026, 7, 1), "date"), proof_text(datetime(2026, 7, 1, 9, 0), "wall"), proof_text("ABC-DEF ", "uuid"), proof_text(None, "uuid")] == [
        "2026-07-01",
        "2026-07-01T09:00:00",
        "abc-def",
        "",
    ]
    assert [proof_text(" Tesco ", "text"), proof_text("   ", "text"), proof_text(None, "text"), proof_text("7", "text")] == [" Tesco ", "", "", "7"]
    values = proof_values("transaction_beneficiaries", {"transaction_id": "T1", "beneficiary_key": "rohit", "share_percent": Decimal("50"), "id": "x", "updated_at": NOW})
    assert values == {"transaction_id": "t1", "beneficiary_key": "rohit", "share_percent": "50"}


def test_the_source_is_asked_for_the_days_after_the_latest_set_and_for_real_gaps_never_for_weekends():
    day = date.fromisoformat
    # Sets on every weekday of two weeks, Monday 2 to Friday 13 November 2026; today is Monday the 16th.
    weekdays = {
        day("2026-11-02"),
        day("2026-11-03"),
        day("2026-11-04"),
        day("2026-11-05"),
        day("2026-11-06"),
        day("2026-11-09"),
        day("2026-11-10"),
        day("2026-11-11"),
        day("2026-11-12"),
        day("2026-11-13"),
    }
    # The weekend inside is not asked for; the days after the latest set are.
    assert wanted_spans(day("2026-11-02"), day("2026-11-16"), weekdays) == [(day("2026-11-14"), day("2026-11-16"))]
    # Today already has a set: nothing at all, so the source is not even called.
    assert wanted_spans(day("2026-11-02"), day("2026-11-13"), weekdays) == []
    # Four closed days in a row (Good Friday to Easter Monday) are still closed days; five are a gap.
    assert wanted_spans(day("2026-11-02"), day("2026-11-13"), weekdays - {day("2026-11-06"), day("2026-11-09")}) == []
    assert wanted_spans(day("2026-11-02"), day("2026-11-13"), weekdays - {day("2026-11-05"), day("2026-11-06"), day("2026-11-09")}) == [(day("2026-11-05"), day("2026-11-09"))]
    # History that starts before the first set is asked for once it is longer than closed days.
    assert wanted_spans(day("2026-10-01"), day("2026-11-13"), weekdays) == [(day("2026-10-01"), day("2026-11-01"))]
    assert wanted_spans(day("2026-10-31"), day("2026-11-13"), weekdays) == []
    # Nothing stored yet: everything from the first dated day to today, as one span.
    assert wanted_spans(day("2026-11-02"), day("2026-11-16"), set()) == [(day("2026-11-02"), day("2026-11-16"))]
    assert wanted_spans(None, day("2026-11-16"), set()) == [(day("2026-11-16"), day("2026-11-16"))]


def test_the_cut_off_is_the_date_the_sheets_live_checkpoints_carry_and_counts_start_there():
    rows = [{"checkpoint_on": date(2026, 7, 1), "deleted_at": NOW}, {"checkpoint_on": CUTOFF, "deleted_at": None}]
    assert sheet_cutoff(rows) == CUTOFF and sheet_cutoff([]) is None and sheet_cutoff(rows[:1]) is None
    tables = {
        "transactions": [_txn("old", "2026-07-31T23:59:00"), _txn("first", "2026-08-01T00:00:00"), _txn("gone", "2026-08-02T10:00:00", NOW)],
        "transaction_beneficiaries": [
            {"id": "s1", "transaction_id": "old", "deleted_at": None},
            {"id": "s2", "transaction_id": "first", "deleted_at": None},
            {"id": "s3", "transaction_id": "gone", "deleted_at": None},
        ],
        "exchange_rates": [_rate("g2", "2026-07-30", "GBP"), _rate("g3", "2026-08-02", "GBP")],
        "account_checkpoints": rows,
        "payees": [{"id": "p", "deleted_at": None}],
    }
    assert window_rows(tables, None) == {"transactions": 2, "transaction_beneficiaries": 3, "exchange_rates": 2, "payees": 1}
    assert window_rows(tables, CUTOFF) == {"transactions": 1, "transaction_beneficiaries": 2, "exchange_rates": 1, "payees": 1}


def test_the_views_round_and_write_money_as_the_sheets_server_does():
    # JavaScript's toFixed on the exact binary value: 1.005 is a little under, 2.5 and 0.125 are exact.
    assert [fixed(1.005), fixed(2.675), fixed(0.125, 2), fixed(2.5, 0), fixed(-2.5, 0), fixed(1e21 / 1e21)] == ["1.00", "2.67", "0.13", "3", "-3", "1.00"]
    assert [round_money(0.1 + 0.2), round_money(-0.001), amount_text(-0.001), amount_text(1234.5)] == [0.3, 0.0, "0.00", "1234.50"]
    assert str(round_money(-0.001)) == "0.0"
    assert [js_round(0.5), js_round(1.5), js_round(-0.5), js_round(2.4)] == [1, 2, 0, 2]
    book = Book(display="GBP", today=date(2026, 11, 19), symbols={"GBP": "\u00a3", "INR": "\u20b9"})
    assert book.money(127.91, "GBP") == "\u00a3127.91" and book.money(-1510, "GBP") == "\u2212\u00a31,510.00"
    assert book.money(12500000, "INR", 0) == "\u20b91,25,00,000" and book.money(1234567.5, "GBP", 0) == "\u00a31,234,568"
    assert book.money(999, "INR") == "\u20b9999.00" and book.money(100000, "INR", 0) == "\u20b91,00,000"
    # Less than half a penny below zero is zero, with no minus; a currency with no symbol shows its code.
    assert book.money(-0.004, "GBP") == "\u00a30.00" and book.money(5, "USD") == "USD 5.00"
    assert [_share(0.4, 100), _share(15.4, 100), _share(5, 0)] == ["<1% of income", "15% of income", ""]
    assert [_percent_text(50.0), _percent_text(33.33), _percent_text(12.5)] == ["50", "33.33", "12.5"]


def test_the_latest_rate_on_or_before_the_day_is_used_and_never_a_later_one():
    book = Book(display="GBP", today=date(2026, 11, 19), rates={"GBP": [(date(2026, 7, 1), 68.0), (date(2026, 7, 30), 69.0)], "INR": [(date(2026, 7, 1), 7800.0)]})
    assert book.rate_on("GBP", date(2026, 7, 29)) == 68.0 and book.rate_on("GBP", date(2026, 8, 5)) == 69.0 and book.rate_on("XAU", date(2020, 1, 1)) == 1.0
    assert book.convert(7800.0, "INR", "GBP", date(2026, 7, 2)) == 68.0 and book.convert(5.0, "GBP", "GBP", date(2020, 1, 1)) == 5.0
    with pytest.raises(Exception, match="GBP"):
        book.rate_on("GBP", date(2026, 6, 30))


def test_the_job_sends_exact_text_and_its_secret_only_in_a_request_body(monkeypatch):
    sent = []

    def answer(script_url, fields, what, timeout=0):
        sent.append((script_url, fields, what))
        return {"added": ["2026-11-17"], "removed": {"transactions": 2, "transaction_beneficiaries": 1, "exchange_rates": 0}, "live_transactions": 1}

    monkeypatch.setattr("sheets.backend._post", answer)
    backend = SheetBackend("https://script.invalid/exec", lambda: "a-session", "the-job-secret-0123456789")
    assert backend.write_rates({date(2026, 11, 17): {"GBP": Decimal("70.10000000"), "INR": Decimal("1E+4")}}) == [date(2026, 11, 17)]
    backend.write_checkpoints(date(2026, 8, 1), {"a1": Decimal("1030"), "a2": Decimal("-0.5")})
    removed = backend.prune_before(date(2026, 8, 1), {"transactions": {"t1": (datetime(2026, 11, 19, 12, 0, 1, 250000, tzinfo=UTC), {"from_amount": "5.00", "description": ""})}})
    assert removed == {"transactions": 2, "transaction_beneficiaries": 1, "exchange_rates": 0, "live_transactions": 1}
    assert [fields["action"] for _, fields, _ in sent] == ["write_rates", "write_checkpoints", "prune_before"]
    assert all(url == "https://script.invalid/exec" and fields["token"] == "a-session" and fields["job_secret"] == "the-job-secret-0123456789" for url, fields, _ in sent)
    assert sent[0][1]["sets"] == [{"rate_on": "2026-11-17", "rates": {"GBP": "70.10000000", "INR": "10000"}}]
    assert sent[1][1]["checkpoints"] == [{"account_id": "a1", "balance": "1030.00"}, {"account_id": "a2", "balance": "-0.50"}]
    assert sent[2][1]["rows"] == {"transactions": {"t1": {"updated_at": "2026-11-19T12:00:01.250Z", "values": {"from_amount": "5.00", "description": ""}}}} and sent[2][1]["cutoff"] == "2026-08-01"
    # No address is sent: the server's audit log has no row a stranger could lock the job out by.
    assert all("ip" not in fields for _, fields, _ in sent)
    assert stamp_text(datetime(2026, 11, 19, 12, 0, 1, tzinfo=UTC)) == "2026-11-19T12:00:01.000Z"
    # Whatever zone the database session hands an instant back in, the text is the same instant in UTC.
    assert stamp_text(datetime.fromisoformat("2026-10-20T13:00:16.250+01:00")) == "2026-10-20T12:00:16.250Z"
