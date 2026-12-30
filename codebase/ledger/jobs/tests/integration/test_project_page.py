"""The page of a project (0.63) before and after its months leave the sheet: what the sheet said from its
whole history must be what it says once the job has carried June and then July away and sent them back
added up. Nothing here reaches the internet, the real sheet or the real backend.
"""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal

from tests.integration.test_all_time import _two_prunes
from tests.integration.test_window import ALL_DONE, NOVEMBER, _statuses, _sync

MONTHS = ("2026-06", "2026-07", "2026-08", "2026-10")
OCTOBER = datetime(2026, 10, 20, 12, 0, tzinfo=UTC)


def _ok(answer: dict) -> dict:
    assert answer["ok"] is True, answer
    return answer["data"]


def _pounds(live, rupees: str, month: str) -> Decimal:
    """Rupees on the 12th of a month in pounds, from the rates in the sheet, to the penny."""
    rates = sorted((str(row["rate_on"])[:10], row["currency_code"], Decimal(str(row["rate"]))) for row in live.tabs()["exchange_rates"] if str(row["rate_on"])[:10] <= f"{month}-12")
    last = {code: rate for _, code, rate in rates}
    return (Decimal(rupees) * last["GBP"] / last["INR"]).quantize(Decimal("0.01"), ROUND_HALF_UP)


def _seed_flat(live) -> tuple[str, str]:
    """A flat with every kind of money in every month from June to October, and a project of nothing else."""
    flat = _ok(live.post(action="create_project", name="Harbour Flat", type_key="property", budget_amount="900", currency_code="GBP"))["id"]
    other = _ok(live.post(action="create_project", name="Lakes trip", type_key="trip"))["id"]
    bank, card, rupees = live.ids["bank"], live.ids["card"], live.ids["rupees"]
    loan = _ok(
        live.post(action="create_account", name="Flat loan", institution="", subtype_key="mortgage", currency_code="GBP", ownership_percent="100", tracking_from="2026-06-01", opening_balance="-5000")
    )["id"]
    for month in MONTHS:
        for fields in (
            {"subcategory_key": "rent-received", "to_account_id": bank, "to_amount": "300.05"},
            {"subcategory_key": "repairs", "from_account_id": bank, "from_amount": "10.01", "payee_name": "Fixer", "beneficiaries": ["rohit", "reena", "aryan"]},
            {"subcategory_key": "service-charge", "from_account_id": card, "from_amount": "33.33"},
            {"subcategory_key": "interest-charged", "from_account_id": loan, "from_amount": "20.20"},
            {"subcategory_key": "debt-repayment", "from_account_id": bank, "from_amount": "55", "to_account_id": loan, "to_amount": "55"},
            {"subcategory_key": "debt-repayment", "from_account_id": bank, "from_amount": "33.33", "to_account_id": card, "to_amount": "33.33"},
            {"subcategory_key": "rent-received", "to_account_id": rupees, "to_amount": "10101.01"},
            {"subcategory_key": "service-charge", "from_account_id": rupees, "from_amount": "777.77", "beneficiaries": ["rohit", "reena", "aryan"]},
        ):
            _ok(live.post(action="create_transaction", occurred_at=f"{month}-12T10:00", project_id=flat, **fields))
    _ok(live.post(action="create_transaction", occurred_at="2026-06-20T10:00", project_id=other, subcategory_key="groceries", from_account_id=bank, from_amount="7"))
    return flat, other


def _shown(live, project: str) -> dict:
    page = _ok(live.get(action="view_project", id=project))
    return {key: page[key] for key in ("sub", "figures", "how", "note", "categories", "months", "budget")}


def test_the_page_says_the_same_before_and_after_its_months_leave_the_sheet(live, connect, query):
    flat, other = _seed_flat(live)
    # The same day before and after, so that nothing but the prunes can change what it says.
    live.clock(NOVEMBER)
    before = _shown(live, flat), _shown(live, other)
    figures = {entry["key"]: entry["amount"] for entry in before[0]["figures"]}
    # Four months of: 300.05 in, 10.01 + 33.33 + 55 out, and a cost of 10.01 + 33.33 + 20.20 less the rent; and in rupees
    # 10,101.01 in and 777.77 out, each to the penny at the last rates before its day.
    rent, charge = sum(_pounds(live, "10101.01", month) for month in MONTHS), sum(_pounds(live, "777.77", month) for month in MONTHS)
    assert (figures["in"], figures["out"], figures["cost"]) == (str(Decimal("1200.20") + rent), str(Decimal("393.36") + charge), str(Decimal("-946.04") - rent + charge))
    assert before[0]["note"] == "" and [row["key"] for row in before[0]["months"]["rows"]] == ["2026-10", "2026-08", "2026-07", "2026-06"]
    live.clock(OCTOBER)
    _two_prunes(live, connect)
    assert not [row for row in live.tabs()["transactions"] if str(row["occurred_at"]) < "2026-08"]
    assert (_shown(live, flat), _shown(live, other)) == before


def test_until_the_report_is_about_the_same_days_the_page_says_it_counts_from_the_cut_off(live, connect, query):
    flat, _ = _seed_flat(live)
    assert _statuses(_sync(live, connect)) == ALL_DONE
    kept = _shown(live, flat)
    assert kept["note"] == ""
    # The last sync wrote no such report (an older job): the page counts what the sheet holds, and says so.
    live.backend().write_reports(live.now, [])
    short = _shown(live, flat)
    assert short["note"].startswith("Only what happened from 1 Jul")
