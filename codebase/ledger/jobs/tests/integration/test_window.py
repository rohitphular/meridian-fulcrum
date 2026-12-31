"""The three-month window end to end: the job against a real PostgreSQL, and the real Apps Script
files serving an in-memory sheet over loopback (tests/fixtures/sheet-server.cjs). The rates source is
faked: nothing here reaches the internet, the real sheet or the real backend.

The stand-in starts on 20 October 2026 with history from June. A first sync sets the cut-off at
1 July; moving the clock to 19 November makes the next sync move it to 1 August and prune July.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest

import database.store as store
from api.server import route
from api.service import SyncService
from database.tables import PRUNED
from rates.source import RatesSourceError
from sheets.backend import BackendError
from sheets.client import read_tables
from sheets.rows import parse_tab
from sync.prune import candidates, proof_values, prune
from sync.pull import pull
from sync.run import run_sync
from sync.verify import VerifyFailure
from tests.support import FakeRates

NOVEMBER = datetime(2026, 11, 19, 12, 0, tzinfo=UTC)
AUGUST = date(2026, 8, 1)
_SET = {"GBP": Decimal("69.12345678"), "INR": Decimal("8001.5")}
ALL_DONE = ["done"] * 6


def _rates() -> FakeRates:
    return FakeRates({date(2026, 6, 2): _SET, date(2026, 7, 3): _SET, date(2026, 10, 20): _SET})


def _statuses(steps):
    return [step["status"] for step in steps]


def _texts(steps):
    return {step["key"]: step["text"] for step in steps}


def _sync(live, connect, rates=None):
    return run_sync(live.sources(connect, rates or _rates()))


def _to_november(live, connect):
    """A first sync in October, then the clock moves to 19 November: the next sync is due to prune July."""
    assert _statuses(_sync(live, connect)) == ALL_DONE
    live.clock(NOVEMBER)


def _july(rows):
    return [row for row in rows if str(row["occurred_at"]).startswith("2026-07")]


def test_the_first_sync_sets_the_cut_off_and_adds_the_missing_rates_to_both_sides(live, connect, query):
    assert "account_checkpoints" not in live.tabs()
    before = live.balances()
    rates = _rates()
    steps = _sync(live, connect, rates)
    assert _statuses(steps) == ALL_DONE
    texts = _texts(steps)
    assert texts["rates"] == "3 missing days fetched and written to both sides"
    assert texts["checkpoint"] == "4 account balances written at 1 Jul 2026"
    # Asked for each real gap between the sets the sheet has (1 June, 15 and 30 July, 19 October) and for
    # today, for every currency but gold; never for a day that has a set.
    codes = ["GBP", "INR"]
    assert rates.calls == [
        (date(2026, 6, 2), date(2026, 7, 14), codes),
        (date(2026, 7, 16), date(2026, 7, 29), codes),
        (date(2026, 7, 31), date(2026, 10, 18), codes),
        (date(2026, 10, 20), date(2026, 10, 20), codes),
    ]
    added = [row for row in live.tabs()["exchange_rates"] if row["source"] == "local"]
    assert sorted({row["rate_on"] for row in added}) == ["2026-06-02", "2026-07-03", "2026-10-20"] and len(added) == 6
    # Both sides hold the very same rows: PostgreSQL took them from the sheet, with the sheet's ids.
    assert query("SELECT count(*), count(DISTINCT rate_on) FROM exchange_rates WHERE source = 'local'") == [(6, 3)]
    assert {row["id"] for row in added} <= {row_id for (row_id,) in query("SELECT id::text FROM exchange_rates WHERE source = 'local'")}
    assert query("SELECT rate FROM exchange_rates WHERE source = 'local' AND currency_code = 'GBP' AND rate_on = '2026-07-03'") == [(Decimal("69.12345678"),)]
    # Nothing was before 1 July but the two rates of 1 June, which 2 June now stands in for: no transaction left the sheet.
    assert texts["prune"] == "2 rates before 1 Jul 2026 removed from the sheet"
    assert len(live.tabs()["transactions"]) == 11
    checkpoints = live.tabs()["account_checkpoints"]
    assert {row["checkpoint_on"] for row in checkpoints} == {"2026-07-01"} and len(checkpoints) == 4
    # The account opened in September has no history before the cut-off and gets no checkpoint.
    assert live.ids["fresh"] not in {row["account_id"] for row in checkpoints}
    assert live.balances() == before

    # A second sync the same day: nothing to copy, nothing missing that the source has, nothing to prune.
    again = _sync(live, connect, rates)
    assert _statuses(again) == ALL_DONE
    assert _texts(again)["pull"] == "Nothing new to copy"
    assert _texts(again)["rates"] == "Nothing missing"
    assert (_texts(again)["checkpoint"], _texts(again)["prune"]) == ("Cut-off unchanged (1 Jul 2026)", "Nothing to remove")
    assert query("SELECT count(*) FROM exchange_rates WHERE source = 'local'") == [(6,)]


def test_a_new_month_moves_the_cut_off_and_prunes_july_with_every_balance_the_same_to_the_penny(live, connect, query):
    _to_november(live, connect)
    before = live.balances()
    assert len(_july(live.tabs()["transactions"])) == 8
    steps = _sync(live, connect)
    assert _statuses(steps) == ALL_DONE
    texts = _texts(steps)
    assert texts["verify"] == "11 sheet transactions all present in Postgres; row counts and 5 account balances agree"
    assert texts["checkpoint"] == "4 account balances written at 1 Aug 2026"
    assert texts["prune"] == "7 transactions and 6 rates before 1 Aug 2026 removed from the sheet"

    tabs = live.tabs()
    ids = live.ids["tx"]
    # July is gone from the sheet, the one deleted in July with it, and the first minute of August stays.
    assert [row["id"] for row in tabs["transactions"]] == [ids["firstMinute"], ids["augRepay"], ids["octShop"]]
    assert {row["transaction_id"] for row in tabs["transaction_beneficiaries"]} == {ids["firstMinute"], ids["octShop"]}
    assert sorted({row["rate_on"] for row in tabs["exchange_rates"]}) == ["2026-07-30", "2026-10-19", "2026-10-20"]
    assert {row["checkpoint_on"] for row in tabs["account_checkpoints"]} == {"2026-08-01"} and len(tabs["account_checkpoints"]) == 4

    # Every account, to the penny: the sheet from its checkpoint, PostgreSQL from the whole history.
    after = live.balances()
    assert after == before and len(after) == 5
    with connect().cursor() as cursor:
        assert {account: f"{balance:.2f}" for account, balance in store.balances(cursor).items()} == after
    # Nothing left PostgreSQL: all eleven transactions, the deleted one still marked, both sets of checkpoints.
    assert query("SELECT count(*), count(deleted_at) FROM transactions") == [(11, 1)]
    assert query("SELECT deleted_at IS NOT NULL FROM transactions WHERE id = %s", (ids["julyGone"],)) == [(True,)]
    assert query("SELECT checkpoint_on::text, count(*), count(deleted_at) FROM account_checkpoints GROUP BY 1 ORDER BY 1") == [("2026-07-01", 4, 0), ("2026-08-01", 4, 0)]
    assert query("SELECT balance FROM account_checkpoints WHERE account_id = %s AND checkpoint_on = '2026-08-01'", (live.ids["bank"],)) == [(Decimal("2425.90"),)]
    assert query("SELECT passed, detail FROM sync_checks WHERE check_key = 'balances'") == [(True, "Sheet and Postgres agree on every account")]

    # The sheet now refuses July; PostgreSQL still answers for it.
    refused = live.post(action="create_transaction", subcategory_key="groceries", from_account_id=live.ids["bank"], from_amount="5", occurred_at="2026-07-10T10:00")
    assert (refused["ok"], refused["error"]) == (False, "history_frozen") and "adjustment dated today" in refused["message"]
    assert [option["month"] for option in live.get(action="view_months")["data"]["months"]] == ["2026-11", "2026-10", "2026-08"]

    # The next sync verifies the pruned sheet against the full history and finds nothing to do.
    again = _sync(live, connect)
    assert _statuses(again) == ALL_DONE
    assert _texts(again)["verify"] == "3 sheet transactions all present in Postgres; row counts and 5 account balances agree"
    assert (_texts(again)["checkpoint"], _texts(again)["prune"]) == ("Cut-off unchanged (1 Aug 2026)", "Nothing to remove")
    assert live.balances() == before and len(live.tabs()["transactions"]) == 3


def test_a_pruned_month_reads_from_postgres_exactly_as_the_sheet_showed_it(live, connect):
    _to_november(live, connect)
    home = live.get(action="view_home", month="2026-07")["data"]
    listed = live.get(action="view_transactions", month="2026-07")["data"]
    narrowed = live.get(action="view_transactions", month="2026-07", q="corner", kind="spending", beneficiary="reena")["data"]
    assert home["count"] == 7 and listed["count"] == 7 and narrowed["count"] == 1
    assert _statuses(_sync(live, connect)) == ALL_DONE
    assert live.get(action="view_transactions", month="2026-07")["data"]["count"] == 0

    service = SyncService(connect, live.sheet, lambda token: live.backend(), _rates(), lambda: live.now)
    status, body = route(service, "GET", "/view/home?month=2026-07", b"")
    assert (status, body["ok"]) == (200, True)
    assert body["data"].pop("held") == {"read_only": True, "text": "Read-only: frozen history, held in Postgres only."}
    # Net worth by month is the sheet's own card, made from the latest report whatever month is open: a
    # month read from Postgres does not carry it.
    assert home.pop("worth_by_month")["show"] is True
    assert body["data"].pop("worth_by_month") == {"show": False, "title": "Net worth by month", "sub": "", "label": "", "old": False, "old_text": "", "note": "", "rows": []}
    assert body["data"] == home
    # Not a trivial match: the month has income, spending in two currencies, a repayment and a net worth.
    # The 120.00 went to the card, so it is not debt repaid: the sentence under the tiles says where it went.
    assert (home["tiles"][0]["text"], home["tiles"][1]["amount"], home["tiles"][2]["amount"]) == ("\u00a32,100", "96.10", "0.00")
    note = "\u00a3120 paid to credit card accounts is not counted here: what was bought on them is already in Spending."
    assert home["cards_paid"] == {"amount": "120.00", "text": "\u00a3120", "show": True, "note": note}
    assert home["net_worth"]["amount"] != "0.00"

    body = route(service, "GET", "/view/transactions?month=2026-07", b"")[1]
    assert body["data"].pop("held")["read_only"] is True
    # What can be started from the list (Import statement, 0.29; Export, 0.32) is the sheet's: a month read from
    # Postgres is read-only and offers nothing.
    # Export joined Import statement in 0.32, and is the sheet's too.
    # Select and Recently deleted joined them in 0.34, with what a selection can do (`bulk`) and what each row
    # offers (its `actions`: Repeat). All of it is the sheet's too.
    actions = listed.pop("actions")
    # New transaction leads them since 0.39 (the form is part of Transactions), as the screen's primary button.
    assert actions[0] == {"key": "new", "label": "New transaction", "icon": "plus", "section": "add", "primary": True}
    assert actions[1] == {"key": "import", "label": "Import statement", "icon": "upload", "section": "import"}  # the upload icon since 0.41
    assert [action["key"] for action in actions] == ["new", "import", "export", "select", "deleted"]
    assert listed.pop("bulk")["limit"] == 200
    # Which of them a narrow screen folds under More (0.38) is the sheet's as well.
    assert listed.pop("actions_menu") == {"label": "More", "icon": "more", "keys": ["import", "export", "select", "deleted"]}
    for answer in (listed, narrowed):
        for day in answer["days"]:
            for row in day["rows"]:
                assert [action["key"] for action in row.pop("actions")] == ["repeat"]
    assert body["data"] == listed
    body = route(service, "GET", "/view/transactions?month=2026-07&q=corner&kind=spending&beneficiary=reena", b"")[1]
    del body["data"]["held"]
    del narrowed["actions"]
    del narrowed["bulk"]
    del narrowed["actions_menu"]
    assert body["data"] == narrowed

    # The month picker's older months: July only, marked as held in Postgres.
    months = route(service, "GET", "/months", b"")[1]["data"]
    assert months["cutoff"] == "2026-08-01"
    assert months["older"] == [{"month": "2026-07", "label": "July 2026 (Postgres)", "short_label": "Jul 2026 \u00b7 PG"}]
    assert months["months"] == ["2026-10", "2026-08", "2026-07"]
    assert route(service, "GET", "/view/home?month=2026-7", b"")[1]["error"] == "invalid_month"
    rows = {row["label"]: row for row in service.status()["data"]["rows"]}
    assert rows["Balance check"] == {"label": "Balance check", "text": "Sheet and Postgres agree on every account", "tone": "pos"}


def test_a_prune_that_fails_after_the_checkpoints_are_written_leaves_the_sheet_whole_and_the_next_run_completes(live, connect, query):
    _to_november(live, connect)
    before = live.balances()
    live.fail("prune_before")
    steps = _sync(live, connect)
    assert _statuses(steps) == ["done", "done", "done", "done", "failed", "not_run"]
    assert steps[4]["text"] == "The sheet's server could not be reached for the prune."
    # The checkpoints are in, nothing was removed, and every balance is what it was.
    tabs = live.tabs()
    assert {row["checkpoint_on"] for row in tabs["account_checkpoints"]} == {"2026-08-01"}
    assert len(tabs["transactions"]) == 11 and live.balances() == before

    again = _sync(live, connect)
    assert _statuses(again) == ALL_DONE
    assert _texts(again)["checkpoint"] == "Cut-off unchanged (1 Aug 2026)"
    assert _texts(again)["prune"] == "7 transactions and 6 rates before 1 Aug 2026 removed from the sheet"
    assert len(live.tabs()["transactions"]) == 3 and live.balances() == before
    assert query("SELECT count(*) FROM transactions") == [(11,)]


def test_verify_failing_stops_the_run_before_anything_is_written_to_the_sheet(live, connect):
    _to_november(live, connect)
    # Changed by hand in the sheet without its updated_at: PostgreSQL does not have this amount.
    live.cell("transactions", live.ids["tx"]["julyCard"], "from_amount", 32)
    snapshot = live.tabs()
    steps = _sync(live, connect)
    assert _statuses(steps) == ["done", "failed", "not_run", "not_run", "not_run", "not_run"]
    assert steps[1]["text"] == f"Blue Card (accounts {live.ids['card']}): the balance is -175.20 in the sheet and -174.20 in Postgres"
    assert live.tabs() == snapshot


def test_a_checkpoint_the_server_will_not_take_stops_the_run_and_nothing_is_pruned(live, connect):
    _to_november(live, connect)
    snapshot = live.tabs()
    live.fail("write_checkpoints")
    steps = _sync(live, connect)
    assert _statuses(steps) == ["done", "done", "done", "failed", "not_run", "not_run"]
    assert steps[3]["text"] == "The sheet's server could not be reached for the checkpoints."
    assert live.tabs() == snapshot


def test_prune_removes_nothing_when_one_row_is_not_in_postgres_as_the_sheet_has_it(live, connect):
    _to_november(live, connect)
    live.fail("prune_before")
    assert _statuses(_sync(live, connect)) == ["done", "done", "done", "done", "failed", "not_run"]
    # After Pull and Verify, a July row changes in the sheet: PostgreSQL holds it as it was.
    row_id = live.ids["tx"]["julyCard"]
    live.cell("transactions", row_id, "updated_at", "2026-11-19T12:30:00.000Z")
    snapshot = live.tabs()
    with pytest.raises(VerifyFailure) as raised:
        prune(connect(), live.sheet(), live.backend(), AUGUST)
    assert str(raised.value).startswith(f"transactions {row_id}: updated_at is 2026-11-19T12:30:00.000+00:00 in the sheet and ")
    assert live.tabs() == snapshot

    # The server holds the same line on its own: a proof that leaves a row out is refused whole.
    proven = {"transactions": {}, "transaction_beneficiaries": {}, "exchange_rates": {}}
    with pytest.raises(BackendError, match="refused the prune"):
        live.backend().prune_before(AUGUST, proven)
    # A cut-off the checkpoints do not carry, and a caller without the job's secret, are refused too.
    with pytest.raises(BackendError, match="refused the prune"):
        live.backend().prune_before(date(2026, 9, 1), proven)
    for call in (lambda backend: backend.prune_before(AUGUST, proven), lambda backend: backend.write_checkpoints(AUGUST, {}), lambda backend: backend.write_rates({date(2026, 11, 18): _SET})):
        with pytest.raises(BackendError, match="Only the local sync job"):
            call(live.backend(secret="x" * 36))
    assert live.tabs() == snapshot

    # Once the sheet's change has been pulled, the whole run completes.
    assert _statuses(_sync(live, connect)) == ALL_DONE
    assert len(live.tabs()["transactions"]) == 3


def test_a_payee_merged_after_its_transaction_was_pruned_shows_as_the_payee_that_was_kept(live, connect, query):
    _to_november(live, connect)
    assert _statuses(_sync(live, connect)) == ALL_DONE
    express, shop = live.ids["payees"]["express"], live.ids["payees"]["shop"]
    stamp = next(row["updated_at"] for row in live.tabs()["payees"] if row["id"] == express)
    assert live.post(action="merge_payee", from_id=express, into_id=shop, expected_updated_at=stamp)["ok"] is True
    assert _statuses(_sync(live, connect)) == ALL_DONE
    # The July spend is no longer in the sheet to be re-pointed; PostgreSQL follows the merge itself.
    assert query("SELECT payee_id::text FROM transactions WHERE id = %s", (live.ids["tx"]["julyShop"],)) == [(shop,)]
    service = SyncService(connect, live.sheet, lambda token: live.backend(), _rates(), lambda: live.now)
    rows = [row for day in service.view_transactions({"month": "2026-07"})["data"]["days"] for row in day["rows"]]
    assert next(row for row in rows if row["id"] == live.ids["tx"]["julyShop"])["payee_name"] == "Corner Shop"


def test_a_rates_source_that_cannot_be_read_stops_the_run_and_a_part_set_is_never_written(live, connect, query):
    def unreachable(first, last, codes):
        raise RatesSourceError("The rates source (Yahoo Finance) could not be read. Nothing was written; sync again later.")

    snapshot = live.tabs()
    steps = run_sync(live.sources(connect, unreachable))
    assert _statuses(steps) == ["done", "done", "failed", "not_run", "not_run", "not_run"]
    assert steps[2]["text"] == "The rates source (Yahoo Finance) could not be read. Nothing was written; sync again later."
    assert live.tabs() == snapshot

    # A day with one currency missing is not a set: it is skipped, on both sides.
    part = FakeRates({date(2026, 10, 20): {"GBP": Decimal("70.5")}, date(2026, 7, 3): _SET})
    steps = run_sync(live.sources(connect, part))
    assert _statuses(steps) == ALL_DONE and _texts(steps)["rates"] == "1 missing day fetched and written to both sides"
    assert query("SELECT DISTINCT rate_on::text FROM exchange_rates WHERE source = 'local'") == [("2026-07-03",)]
    assert {row["rate_on"] for row in live.tabs()["exchange_rates"] if row["source"] == "local"} == {"2026-07-03"}


def test_a_weekend_is_not_asked_for_again_and_a_source_that_fails_only_for_old_history_is_a_warning(live, connect, query):
    assert _statuses(_sync(live, connect)) == ALL_DONE
    # Every weekday from the first dated day to today has a set; the weekends never will.
    first, today = date(2026, 6, 1), date(2026, 10, 20)
    weekdays = {first + timedelta(days=offset): _SET for offset in range((today - first).days + 1) if (first + timedelta(days=offset)).weekday() < 5}
    assert _statuses(_sync(live, connect, FakeRates(weekdays))) == ALL_DONE
    quiet = FakeRates({})
    steps = _sync(live, connect, quiet)
    assert _statuses(steps) == ALL_DONE and _texts(steps)["rates"] == "Nothing missing"
    assert quiet.calls == [], "forty weekends without a set, and the source was asked again"

    # A new day: only the days after the latest set are asked for.
    live.clock(datetime(2026, 10, 22, 12, 0, tzinfo=UTC))
    tail = FakeRates({date(2026, 10, 21): _SET})
    steps = _sync(live, connect, tail)
    assert _statuses(steps) == ALL_DONE and _texts(steps)["rates"] == "1 missing day fetched and written to both sides"
    assert tail.calls == [(date(2026, 10, 21), date(2026, 10, 22), ["GBP", "INR"])]


def test_a_source_failure_for_days_before_the_window_is_said_in_the_step_and_the_run_goes_on(live, connect, query):
    # The first sync leaves gaps in June and July that the source has nothing for; today (20 October) has a set.
    assert _statuses(_sync(live, connect)) == ALL_DONE
    live.clock(datetime(2026, 11, 19, 12, 0, tzinfo=UTC))
    asked = []

    def old_history_unreadable(first, last, codes):
        asked.append((first, last))
        if last < date(2026, 8, 1):
            raise RatesSourceError("The rates source (Yahoo Finance) could not be read. Nothing was written; sync again later.")
        return {date(2026, 11, 19): _SET} if first <= date(2026, 11, 19) <= last else {}

    steps = run_sync(live.sources(connect, old_history_unreadable))
    # Every later step ran: the cut-off moved, July was pruned and the reports were made.
    assert _statuses(steps) == ALL_DONE
    texts = _texts(steps)
    assert texts["rates"] == "1 missing day fetched and written to both sides. The rates source could not be read for 55 older days; the next sync will try again."
    assert texts["checkpoint"] == "4 account balances written at 1 Aug 2026"
    assert [span for span in asked if span[1] < date(2026, 8, 1)] == [(date(2026, 6, 3), date(2026, 7, 2)), (date(2026, 7, 4), date(2026, 7, 14)), (date(2026, 7, 16), date(2026, 7, 29))]
    assert query("SELECT count(*) FROM exchange_rates WHERE rate_on = '2026-11-19'") == [(2,)]

    # The same failure for a day the window needs still stops the run.
    live.clock(datetime(2026, 11, 20, 12, 0, tzinfo=UTC))

    def unreadable(first, last, codes):
        raise RatesSourceError("The rates source (Yahoo Finance) could not be read. Nothing was written; sync again later.")

    steps = run_sync(live.sources(connect, unreadable))
    assert _statuses(steps) == ["done", "done", "failed", "not_run", "not_run", "not_run"]


def test_a_cell_changed_by_hand_without_its_updated_at_stops_the_prune_and_names_the_row_never_the_value(live, connect, query):
    _to_november(live, connect)
    row_id = live.ids["tx"]["julyCard"]
    # Free text: no balance moves, no updated_at moves, so Pull and Verify see nothing.
    live.cell("transactions", row_id, "description", "Secret supper 4411")
    snapshot = live.tabs()
    steps = _sync(live, connect)
    assert _statuses(steps) == ["done", "done", "done", "done", "failed", "not_run"]
    assert steps[4]["text"] == (
        f"The row {row_id} of the transactions tab is not the same in the sheet and in Postgres (description), so nothing was removed. "
        "It was probably changed by hand in the sheet: set its updated_at to the time now, then sync again."
    )
    after = live.tabs()
    assert after["transactions"] == snapshot["transactions"] and after["transaction_beneficiaries"] == snapshot["transaction_beneficiaries"] and after["exchange_rates"] == snapshot["exchange_rates"]
    assert query("SELECT description FROM transactions WHERE id = %s", (row_id,)) == [("Dinner",)]

    # The server holds the same line on its own: sent what PostgreSQL holds, it finds its own row differs.
    with connect().cursor() as cursor:
        grids = live.sheet().read_tabs(list(PRUNED))
        leaving = candidates({table: parse_tab(table, grids[table], "Europe/London") for table in PRUNED}, AUGUST)
        held = {table: store.rows_by_id(cursor, table, [row["id"] for row in rows]) for table, rows in leaving.items()}
    proven = {table: {row["id"]: (held[table][row["id"]]["updated_at"], proof_values(table, held[table][row["id"]])) for row in rows} for table, rows in leaving.items()}
    with pytest.raises(BackendError) as raised:
        live.backend().prune_before(AUGUST, proven)
    assert f"The row {row_id} of the transactions tab is not the same in the sheet and in Postgres (description)" in str(raised.value)
    assert "Secret" not in str(raised.value) and "Dinner" not in str(raised.value)
    assert live.tabs()["transactions"] == snapshot["transactions"]

    # The owner does what the message says: the change is pulled, and the next sync prunes.
    live.cell("transactions", row_id, "updated_at", "2026-11-19T12:30:00.000Z")
    assert _statuses(_sync(live, connect)) == ALL_DONE
    assert query("SELECT description FROM transactions WHERE id = %s", (row_id,)) == [("Secret supper 4411",)]
    assert len(live.tabs()["transactions"]) == 3


def test_a_prune_that_stops_part_way_then_a_payee_merge_loses_no_beneficiary_row_on_either_side(live, connect, query):
    _to_november(live, connect)
    before = live.balances()
    july_shop = live.ids["tx"]["julyShop"]
    splits = "SELECT beneficiary_key, share_percent, deleted_at IS NULL FROM transaction_beneficiaries WHERE transaction_id = %s ORDER BY beneficiary_key"
    held = query(splits, (july_shop,))
    assert [key for key, _, _ in held] == ["reena", "rohit"]
    everything = query("SELECT count(*) FROM transaction_beneficiaries")

    # The prune removes the transactions, then fails on the beneficiary rows.
    live.break_tab("transaction_beneficiaries")
    steps = _sync(live, connect)
    assert _statuses(steps) == ["done", "done", "done", "done", "failed", "not_run"]
    tabs = live.tabs()
    assert len(tabs["transactions"]) == 3, "the transactions went first"
    assert july_shop in {row["transaction_id"] for row in tabs["transaction_beneficiaries"]}, "their beneficiary rows were left behind"
    assert live.balances() == before

    # The payee of a pruned July spend is merged into another, and the next sync runs.
    express, shop = live.ids["payees"]["express"], live.ids["payees"]["shop"]
    stamp = next(row["updated_at"] for row in live.tabs()["payees"] if row["id"] == express)
    assert live.post(action="merge_payee", from_id=express, into_id=shop, expected_updated_at=stamp)["ok"] is True
    steps = _sync(live, connect)
    assert _statuses(steps) == ALL_DONE
    assert _texts(steps)["prune"] == "6 rates before 1 Aug 2026 removed from the sheet"
    tabs = live.tabs()
    ids = live.ids["tx"]
    assert {row["transaction_id"] for row in tabs["transaction_beneficiaries"]} == {ids["firstMinute"], ids["octShop"]}
    # PostgreSQL still has every beneficiary row, the July spend's two as they were, under the payee that was kept.
    assert query(splits, (july_shop,)) == held
    assert query("SELECT count(*) FROM transaction_beneficiaries") == everything
    assert query("SELECT payee_id::text FROM transactions WHERE id = %s", (july_shop,)) == [(shop,)]
    assert live.balances() == before
    assert _statuses(_sync(live, connect)) == ALL_DONE


def test_a_changed_transaction_with_no_beneficiary_rows_in_the_sheet_keeps_the_ones_postgres_holds(live, connect, query):
    """The state a prune of the earlier order could leave: the beneficiary rows gone, their transaction still there."""
    assert _statuses(_sync(live, connect)) == ALL_DONE
    july_shop = live.ids["tx"]["julyShop"]
    count = "SELECT count(*) FROM transaction_beneficiaries WHERE transaction_id = %s AND deleted_at IS NULL"
    assert query(count, (july_shop,)) == [(2,)]
    tables = read_tables(live.sheet())
    tables["transaction_beneficiaries"] = [row for row in tables["transaction_beneficiaries"] if row["transaction_id"] != july_shop]
    for row in tables["transactions"]:
        if row["id"] == july_shop:
            row["updated_at"] = datetime(2026, 10, 21, 9, 0, tzinfo=UTC)
    pull(connect(), tables)
    assert query(count, (july_shop,)) == [(2,)]
