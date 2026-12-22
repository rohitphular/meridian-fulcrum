from datetime import UTC, date, datetime
from decimal import Decimal

from reports.build import PAYEE_COLUMNS, PAYLOAD_LIMIT, REPORTS, _month_end, beneficiary_parts, page_period, paged, payee_pages, payload_size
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


def test_there_are_six_reports_made_in_a_fixed_order_and_reports_is_the_last_step():
    assert list(REPORTS) == ["monthly-summary", "net-worth", "payee-totals", "beneficiary-totals", "debt-cost", "recurring-use"]
    assert STEPS[-1] == ("reports", "Reports") and len(STEPS) == 6


def test_a_month_ends_on_its_last_day():
    assert [_month_end(2026, 2), _month_end(2028, 2), _month_end(2026, 12), _month_end(2026, 6)] == [date(2026, 2, 28), date(2028, 2, 29), date(2026, 12, 31), date(2026, 6, 30)]


def _ranked(count, name):
    day = date(2026, 1, 1)
    return [
        {
            "id": f"00000000-0000-4000-8000-{index:012d}",
            "name": name,
            "used": 2,
            "spent": Decimal(count - index),
            "received": Decimal(0),
            "first": day,
            "last": day,
            "used_before": 1,
            "spent_before": Decimal(1),
            "received_before": Decimal(0),
        }
        for index in range(count)
    ]


def test_payee_totals_names_every_payee_over_as_many_pages_as_that_takes():
    pages = payee_pages("GBP", _ranked(1500, "A shop with a fairly long name"), date(2026, 8, 1), {})
    assert [period for period, _ in pages] == ["all"] + [f"all-{number}" for number in range(2, len(pages) + 1)] and len(pages) > 2
    first = pages[0][1]
    assert (first["pages"], first["cutoff"], first["columns"]) == (len(pages), "2026-08-01", list(PAYEE_COLUMNS))
    assert first["total"] == {"payees": 1500, "used": 3000, "spent": f"{sum(range(1, 1501))}.00", "received": "0.00"}
    assert "other" not in first
    # Every payee is on exactly one page, most spent first, with what was before the cut-off.
    rows = [row for _, payload in pages for row in payload["rows"]]
    assert len(rows) == 1500 and len({row[0] for row in rows}) == 1500
    assert [row[3] for row in rows] == [f"{amount}.00" for amount in range(1500, 0, -1)]
    assert rows[0][7:] == [1, "1.00", "0.00"]
    assert all(payload_size(payload) <= PAYLOAD_LIMIT and payload["display_currency"] == "GBP" for _, payload in pages)
    assert [payload["page"] for _, payload in pages[1:]] == list(range(2, len(pages) + 1))

    few = payee_pages("GBP", _ranked(3, "Shop"), None, {"INR": True})
    assert [period for period, _ in few] == ["all"]
    assert (len(few[0][1]["rows"]), few[0][1]["pages"], few[0][1]["cutoff"], few[0][1]["missing_rates"]) == (3, 1, "", ["INR"])
    none = payee_pages("GBP", [], None, {})
    assert [period for period, _ in none] == ["all"] and none[0][1]["rows"] == [] and none[0][1]["pages"] == 1


def test_rows_are_cut_into_pages_in_their_order_and_no_row_is_lost_or_split():
    rows = [[index, "x" * 40] for index in range(100)]
    pages = paged(rows, 500)
    assert len(pages) > 1 and [row for page in pages for row in page] == rows
    assert all(len(page) > 0 for page in pages)
    assert paged([], 500) == [[]]
    # A row longer than a page still goes on a page of its own.
    assert paged([[1, "y" * 900], [2, "z"]], 500) == [[[1, "y" * 900]], [[2, "z"]]]
    assert [page_period(number) for number in (1, 2, 12)] == ["all", "all-2", "all-12"]


def test_the_fake_backend_takes_reports_and_counts_them():
    backend = FakeBackend(lambda: {})
    at = datetime(2026, 11, 19, 12, 0, tzinfo=UTC)
    assert backend.write_reports(at, [("monthly-summary", "2026-07", {"display_currency": "GBP"})]) == 1
    assert backend.calls[-1][0] == "write_reports"
