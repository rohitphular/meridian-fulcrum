from datetime import UTC, date, datetime
from decimal import Decimal

from reports.build import PAYEE_ROWS, PAYLOAD_LIMIT, REPORTS, _month_end, _payee_payload, beneficiary_parts, payload_size
from sync.run import STEPS
from tests.support import FakeBackend


def _split(*shares):
    return [{"beneficiary_key": f"b{index}", "share_percent": float(share)} for index, share in enumerate(shares)]


def test_ten_pounds_at_34_33_33_is_340_330_330_pence():
    assert beneficiary_parts(10.0, _split(34, 33, 33)) == [340, 330, 330]


def test_the_parts_always_add_up_to_the_amount_and_the_odd_penny_goes_to_the_first():
    # One penny at 50, 50 rounds to a penny each; the penny too many comes off the first.
    assert beneficiary_parts(0.01, _split(50, 50)) == [0, 1]
    assert beneficiary_parts(100.0, _split(33.33, 33.33, 33.34)) == [3333, 3333, 3334]
    assert beneficiary_parts(54.2, _split(50, 50)) == [2710, 2710]
    assert beneficiary_parts(7.07, _split(100)) == [707]
    for amount in (0.01, 0.05, 1.99, 10.0, 33.33, 1234.56):
        for shares in ((34, 33, 33), (50, 50), (70, 20, 10), (12.5, 87.5)):
            assert sum(beneficiary_parts(amount, _split(*shares))) == round(amount * 100)
    assert beneficiary_parts(5.0, []) == []


def test_there_are_five_reports_made_in_a_fixed_order_and_reports_is_the_last_step():
    assert list(REPORTS) == ["monthly-summary", "net-worth", "payee-totals", "beneficiary-totals", "debt-cost"]
    assert STEPS[-1] == ("reports", "Reports") and len(STEPS) == 6


def test_a_month_ends_on_its_last_day():
    assert [_month_end(2026, 2), _month_end(2028, 2), _month_end(2026, 12), _month_end(2026, 6)] == [date(2026, 2, 28), date(2028, 2, 29), date(2026, 12, 31), date(2026, 6, 30)]


def _ranked(count, name):
    day = date(2026, 1, 1)
    return [{"id": f"00000000-0000-4000-8000-{index:012d}", "name": name, "used": 1, "spent": Decimal(count - index), "received": Decimal(0), "first": day, "last": day} for index in range(count)]


def test_payee_totals_names_the_most_spent_and_adds_the_rest_into_one_line():
    payload = _payee_payload("GBP", _ranked(500, "Shop"), PAYEE_ROWS, {})
    assert len(payload["rows"]) == 200 and payload["rows"][0][3] == "500.00"
    assert payload["other"] == {"payees": 300, "used": 300, "spent": f"{sum(range(1, 301))}.00", "received": "0.00"}
    assert payload["total"]["spent"] == f"{sum(range(1, 501))}.00"
    assert payload_size(payload) <= PAYLOAD_LIMIT
    few = _payee_payload("GBP", _ranked(3, "Shop"), PAYEE_ROWS, {"INR": True})
    assert (len(few["rows"]), few["other"], few["missing_rates"]) == (3, None, ["INR"])


def test_the_fake_backend_takes_reports_and_counts_them():
    backend = FakeBackend(lambda: {})
    at = datetime(2026, 11, 19, 12, 0, tzinfo=UTC)
    assert backend.write_reports(at, [("monthly-summary", "2026-07", {"display_currency": "GBP"})]) == 1
    assert backend.calls[-1][0] == "write_reports"
