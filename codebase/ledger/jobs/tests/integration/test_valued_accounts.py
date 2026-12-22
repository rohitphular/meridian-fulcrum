"""An investment that has a valuation is worth the valuation plus what moved after it, on both sides,
whether or not those movements are still in the sheet.

The sheet's server cannot add up movements that have left the sheet, and a checkpoint cannot stand in
for them (it is the balance at the cut-off, not the part of it after the valuation). So the Reports
step carries the figure: what moved on each such account between its valuation and the cut-off.
"""

from __future__ import annotations

import json

from sync.restore import CONFIRM_TEXT, restore
from tests.stress import ALL_DONE, NOVEMBER, ok, statuses, sync


def _row(live, account: str) -> dict:
    groups = ok(live.get(action="view_accounts"))["groups"]
    return next(row for group in groups for row in group["accounts"] if row["id"] == account)


def _carry(live) -> list[dict]:
    return [json.loads(row["payload"]) for row in live.tabs().get("reports", []) if row["report_key"] == "valuation-carry"]


def test_a_valued_account_is_worth_the_same_before_and_after_the_movements_since_its_valuation_leave_the_sheet(live, connect, query):
    bank = live.ids["bank"]
    account = dict(institution="", currency_code="GBP", ownership_percent="100", tracking_from="2026-07-24", opening_balance="0")
    isa = ok(live.post(action="create_account", name="Index ISA", subtype_key="stocks-shares", **account))["id"]
    plain = ok(live.post(action="create_account", name="Pension", subtype_key="pension", **account))["id"]

    def invest(to: str, amount: str, on: str) -> None:
        ok(live.post(action="create_transaction", subcategory_key="invest", from_account_id=bank, from_amount=amount, to_account_id=to, to_amount=amount, occurred_at=f"{on}T10:00"))

    invest(isa, "900", "2026-07-24")
    ok(live.post(action="create_valuation", account_id=isa, valued_on="2026-07-25", value="1000", note=""))
    invest(isa, "200.10", "2026-07-28")  # after the valuation, and in the month that will leave
    invest(isa, "0.05", "2026-07-31")
    invest(isa, "50", "2026-08-10")  # after the valuation, and staying in the sheet
    invest(plain, "70", "2026-07-29")  # an investment with no valuation is its balance

    assert statuses(sync(live, connect)) == ALL_DONE
    assert _carry(live) == [], "nothing has left the sheet yet"
    before = (_row(live, isa), _row(live, plain), ok(live.get(action="view_home"))["net_worth"]["amount"], ok(live.get(action="view_accounts"))["net_worth"]["amount"])
    assert (before[0]["value"], before[0]["balance"], before[0]["gain"]) == ("1250.15", "1150.15", "100.00")
    assert before[1]["balance"] == "70.00"

    live.clock(NOVEMBER)
    steps = sync(live, connect)
    assert statuses(steps) == ALL_DONE
    assert "removed from the sheet" in {step["key"]: step["text"] for step in steps}["prune"]
    # July's movements are gone from the sheet; the figure that stands in for them is in the reports tab.
    assert _carry(live) == [{"display_currency": "GBP", "cutoff": "2026-08-01", "accounts": {isa: {"valued_on": "2026-07-25", "moved": "200.15"}}}]
    after = (_row(live, isa), _row(live, plain), ok(live.get(action="view_home"))["net_worth"]["amount"], ok(live.get(action="view_accounts"))["net_worth"]["amount"])
    assert (after[0]["value"], after[0]["balance"], after[0]["gain"]) == ("1250.15", "1150.15", "100.00")
    assert after[2:] == before[2:]
    # PostgreSQL, from the whole history, says the same for today.
    newest = max(query("SELECT period, payload FROM reports WHERE report_key = 'net-worth' AND period <> 'all'"))
    assert newest[1]["net_worth"] == after[2]
    # The carried figure is not a report anyone reads: no screen lists it.
    assert "valuation-carry" not in json.dumps(ok(live.get(action="view_settings")))

    # A valuation dated in the frozen month would need July's movements: refused. The one already
    # there can have its amount corrected, and a new one in the window starts from its own day.
    assert live.post(action="create_valuation", account_id=isa, valued_on="2026-07-30", value="1300", note="")["error"] == "valuation_frozen"
    ok(live.post(action="create_valuation", account_id=isa, valued_on="2026-07-25", value="1010", note=""))
    assert _row(live, isa)["value"] == "1260.15"
    ok(live.post(action="create_valuation", account_id=isa, valued_on="2026-08-05", value="1300", note=""))
    assert _row(live, isa)["value"] == "1350.00"
    steps = sync(live, connect)
    assert statuses(steps) == ALL_DONE
    # The figure for the valuation before the cut-off is still carried (with its new amount it is the
    # same movement), and is not used: the newest valuation is in the window.
    assert [entry["accounts"][isa] for entry in _carry(live)] == [{"valued_on": "2026-07-25", "moved": "200.15"}]
    assert _row(live, isa)["value"] == "1350.00"


def test_deleting_the_latest_valuation_in_the_sheet_values_the_account_from_the_one_before_it_without_a_sync(live, connect):
    bank = live.ids["bank"]
    isa = ok(
        live.post(action="create_account", name="Index ISA", subtype_key="stocks-shares", institution="", currency_code="GBP", ownership_percent="100", tracking_from="2026-07-24", opening_balance="0")
    )["id"]

    def invest(amount: str, on: str) -> None:
        ok(live.post(action="create_transaction", subcategory_key="invest", from_account_id=bank, from_amount=amount, to_account_id=isa, to_amount=amount, occurred_at=f"{on}T10:00"))

    ok(live.post(action="create_valuation", account_id=isa, valued_on="2026-07-25", value="1000", note=""))
    invest("200.10", "2026-07-28")
    latest = ok(live.post(action="create_valuation", account_id=isa, valued_on="2026-07-29", value="1300", note=""))["id"]
    invest("0.05", "2026-07-31")
    invest("50", "2026-08-10")
    assert statuses(sync(live, connect)) == ALL_DONE
    live.clock(NOVEMBER)
    assert statuses(sync(live, connect)) == ALL_DONE
    # July has left the sheet. The figure is carried for the latest valuation before the cut-off, and
    # for the one before it.
    assert [entry["accounts"][isa] for entry in _carry(live)] == [{"valued_on": "2026-07-29", "moved": "0.05", "earlier": {"2026-07-25": "200.15"}}]
    assert _row(live, isa)["value"] == "1350.05"
    worth = ok(live.get(action="view_home"))["net_worth"]["amount"]

    # The latest valuation is deleted by hand in the sheet. The one of 25 July is the latest again, and
    # what moved after it in July (200.15) is no longer in the sheet: the carried figure stands in.
    live.cell("account_valuations", latest, "deleted_at", "2026-11-19T12:05:00.000Z")
    live.cell("account_valuations", latest, "updated_at", "2026-11-19T12:05:00.000Z")
    assert _row(live, isa)["value"] == "1250.15"
    assert ok(live.get(action="view_home"))["net_worth"]["amount"] == f"{float(worth) - 99.90:.2f}"
    # The next sync says the same, now with the valuation of 25 July as the latest.
    assert statuses(sync(live, connect)) == ALL_DONE
    assert [entry["accounts"][isa] for entry in _carry(live)] == [{"valued_on": "2026-07-25", "moved": "200.15"}]
    assert _row(live, isa)["value"] == "1250.15"


def test_the_carried_figure_comes_back_with_a_restore(live, connect):
    bank = live.ids["bank"]
    isa = ok(
        live.post(action="create_account", name="Index ISA", subtype_key="stocks-shares", institution="", currency_code="GBP", ownership_percent="100", tracking_from="2026-07-24", opening_balance="0")
    )["id"]
    ok(live.post(action="create_valuation", account_id=isa, valued_on="2026-07-25", value="1000", note=""))
    ok(live.post(action="create_transaction", subcategory_key="invest", from_account_id=bank, from_amount="200", to_account_id=isa, to_amount="200", occurred_at="2026-07-28T10:00"))
    assert statuses(sync(live, connect)) == ALL_DONE
    live.clock(NOVEMBER)
    assert statuses(sync(live, connect)) == ALL_DONE
    worth = ok(live.get(action="view_home"))["net_worth"]["amount"]
    assert _row(live, isa)["value"] == "1200.00"

    live.wipe()
    live.property("LEDGER_RESTORE_ALLOWED", "yes")
    restore(connect, live.backend, "yes", CONFIRM_TEXT)
    assert _row(live, isa)["value"] == "1200.00"
    assert ok(live.get(action="view_home"))["net_worth"]["amount"] == worth
    assert statuses(sync(live, connect)) == ALL_DONE
    assert _row(live, isa)["value"] == "1200.00"


def test_a_valued_account_keeps_its_value_while_a_run_is_half_done(live, connect):
    """The checkpoint has moved and the prune then fails: July's rows are still in the sheet, behind
    the new cut-off, and the report is still the one from before. Nothing may be lost from the value
    in that state, nor counted twice when the next run finishes the job."""
    bank = live.ids["bank"]
    isa = ok(
        live.post(action="create_account", name="Index ISA", subtype_key="stocks-shares", institution="", currency_code="GBP", ownership_percent="100", tracking_from="2026-07-24", opening_balance="0")
    )["id"]
    ok(live.post(action="create_valuation", account_id=isa, valued_on="2026-07-25", value="1000", note=""))
    for amount, on in (("200", "2026-07-28"), ("50", "2026-08-10")):
        ok(live.post(action="create_transaction", subcategory_key="invest", from_account_id=bank, from_amount=amount, to_account_id=isa, to_amount=amount, occurred_at=f"{on}T10:00"))
    assert statuses(sync(live, connect)) == ALL_DONE
    worth = ok(live.get(action="view_home"))["net_worth"]["amount"]
    assert _row(live, isa)["value"] == "1250.00"

    live.clock(NOVEMBER)
    live.break_tab("transactions")
    steps = {step["key"]: step["status"] for step in sync(live, connect)}
    assert (steps["checkpoint"], steps["prune"], steps["reports"]) == ("done", "failed", "not_run")
    assert _row(live, isa)["value"] == "1250.00"
    assert ok(live.get(action="view_home"))["net_worth"]["amount"] == worth

    assert statuses(sync(live, connect)) == ALL_DONE
    assert _row(live, isa)["value"] == "1250.00"
    assert ok(live.get(action="view_home"))["net_worth"]["amount"] == worth
