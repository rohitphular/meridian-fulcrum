"""A run that is cut short, anywhere, is finished by the next one.

The run under test is the one that does the most: the cut-off moves from 1 July to 1 August, the
checkpoints are rewritten, July leaves the sheet and the reports are replaced. A failure is injected
before and after every call to the sheet's server and every PostgreSQL commit of that run. Whatever
was cut, no balance in the sheet may move, and the runs that follow must reach exactly the state a
run with no failure reaches: the same tabs, the same balances, the same rows in PostgreSQL.
"""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from tests.integration.conftest import database, stand_in
from tests.stress import ALL_DONE, NOVEMBER, FlakyBackend, diff, names_of, ok, postgres_state, statuses, sync, tabs_without_stamps, unfinished, without_ids

BACKEND_POINTS = [
    (method, nth, when)
    for method, count in (("check_balances", 3), ("write_rates", 1), ("write_checkpoints", 1), ("prune_before", 1), ("write_reports", 1))
    for nth in range(1, count + 1)
    for when in ("before", "after")
]
# Every commit of the pruning run, the notes of how the run went among them. A test below fails if the
# run comes to commit more often than this list covers.
COMMITS = 8  # the recurring tab read again after the prune is one of them (0.43)
COMMIT_POINTS = [(nth, when) for nth in range(1, COMMITS + 1) for when in ("before", "after")]


def _prepare(live, connect) -> None:
    assert statuses(sync(live, connect)) == ALL_DONE
    live.clock(NOVEMBER)


def _state(live, connect) -> object:
    return without_ids({"tabs": tabs_without_stamps(live), "sheet_balances": live.balances(), "postgres": postgres_state(connect)}, names_of(live.ids))


@pytest.fixture(scope="module")
def reference(postgres_cluster):
    """What a pruning run with no failure leaves, on a sheet and a database of its own."""
    with database(postgres_cluster) as connect, stand_in() as live:
        _prepare(live, connect)
        assert statuses(sync(live, connect)) == ALL_DONE
        return _state(live, connect)


def _converge(live, connect, label: str) -> None:
    steps = []
    for _ in range(3):
        steps = sync(live, connect)
        if statuses(steps) == ALL_DONE:
            return
    pytest.fail(f"{label}: still not finished after three clean runs: {unfinished(steps)}")


@pytest.mark.parametrize(("method", "nth", "when"), BACKEND_POINTS)
def test_a_run_cut_at_a_call_to_the_sheets_server_is_finished_by_the_next_run(live, connect, reference, method, nth, when):
    _prepare(live, connect)
    before = live.balances()
    flaky = FlakyBackend(live.backend(), method, nth, when)
    steps = sync(live, connect, backend=flaky)
    assert flaky.fired, f"{method} was not called {nth} times: {flaky.counts}"
    assert "failed" in statuses(steps)
    assert live.balances() == before, "a balance in the sheet moved in the run that failed"
    _converge(live, connect, f"{method}#{nth}/{when}")
    assert live.balances() == before
    assert diff(reference, _state(live, connect)) == []


@pytest.mark.parametrize(("nth", "when"), COMMIT_POINTS)
def test_a_run_killed_at_a_postgres_commit_is_finished_by_the_next_run(live, connect, reference, nth, when):
    _prepare(live, connect)
    before = live.balances()
    commits = {"commits": 0, "nth": nth, "when": when, "fired": False}
    steps = sync(live, connect, commits=commits)
    assert commits["fired"]
    # A commit that only notes how the run went (that it started, that the balances agreed, that it
    # completed) is not worth failing a sync for; any other stops the run at its step.
    assert set(statuses(steps)) <= {"done", "failed", "not_run"}
    assert live.balances() == before
    _converge(live, connect, f"commit#{nth}/{when}")
    assert live.balances() == before
    assert diff(reference, _state(live, connect)) == []


def test_the_commit_points_cover_every_commit_of_the_pruning_run(live, connect):
    _prepare(live, connect)
    commits = {"commits": 0, "nth": 0, "when": "before", "fired": False}
    assert statuses(sync(live, connect, commits=commits)) == ALL_DONE
    assert commits["commits"] == COMMITS


@pytest.mark.parametrize(("tab", "times"), [("transactions", 1), ("transactions", 2), ("transaction_beneficiaries", 1), ("exchange_rates", 1)])
def test_a_prune_that_fails_inside_the_sheets_server_is_finished_by_the_next_run(live, connect, reference, tab, times):
    _prepare(live, connect)
    before = live.balances()
    live.break_tab(tab, times)
    steps = sync(live, connect)
    assert {step["key"]: step["status"] for step in steps}["prune"] == "failed"
    assert live.balances() == before
    _converge(live, connect, f"break {tab} x{times}")
    assert live.balances() == before
    assert diff(reference, _state(live, connect)) == []


def _stamp(live, tab: str, row_id: str) -> str:
    return next(row for row in live.tabs()[tab] if row["id"] == row_id)["updated_at"]


def test_a_deleted_transaction_whose_payee_is_merged_afterwards_still_leaves_the_sheet(live, connect, query):
    """The sheet's merge leaves a deleted row naming the payee that was merged away. PostgreSQL must
    leave it too: a row the two sides hold differently can never be proven, and Prune stops for good."""
    ids = live.ids
    made = ok(live.post(action="create_transaction", subcategory_key="groceries", from_account_id=ids["bank"], from_amount="3.21", occurred_at="2026-07-09T10:00", payee_name="Corner Shop Express"))
    ok(live.post(action="delete_transaction", id=made["id"], expected_updated_at=made["transaction"]["updated_at"]))
    ok(live.post(action="merge_payee", from_id=ids["payees"]["express"], into_id=ids["payees"]["shop"], expected_updated_at=_stamp(live, "payees", ids["payees"]["express"])))
    assert next(row for row in live.tabs()["transactions"] if row["id"] == made["id"])["payee_id"] == ids["payees"]["express"]

    assert statuses(sync(live, connect)) == ALL_DONE
    assert query("SELECT payee_id::text, deleted_at IS NOT NULL FROM transactions WHERE id = %s", (made["id"],)) == [(ids["payees"]["express"], True)]
    # Every live row of the merged payee did move, on both sides.
    assert query("SELECT count(*) FROM transactions WHERE payee_id = %s AND deleted_at IS NULL", (ids["payees"]["express"],)) == [(0,)]

    live.clock(NOVEMBER)
    steps = sync(live, connect)
    assert statuses(steps) == ALL_DONE, unfinished(steps)
    assert made["id"] not in {row["id"] for row in live.tabs()["transactions"]}
    assert query("SELECT count(*) FROM transactions WHERE id = %s", (made["id"],)) == [(1,)]
    assert statuses(sync(live, connect)) == ALL_DONE


def test_a_row_stamped_ahead_of_the_clock_by_hand_does_not_hide_later_changes_from_pull(live, connect, query):
    """After a hand edit the README says to set updated_at to the time now. Typed an hour ahead (local
    summer time written as UTC), it used to move Pull's marker past every row saved in that hour: those
    rows were never copied, and Verify failed on every later sync."""
    assert statuses(sync(live, connect)) == ALL_DONE
    edited = live.ids["tx"]["octShop"]
    live.cell("transactions", edited, "description", "fixed by hand")
    live.cell("transactions", edited, "updated_at", "2026-10-20T13:10:00.000Z")
    live.clock(datetime(2026, 10, 20, 12, 10, tzinfo=UTC))
    assert statuses(sync(live, connect)) == ALL_DONE
    assert query("SELECT description FROM transactions WHERE id = %s", (edited,)) == [("fixed by hand",)]

    made = ok(live.post(action="create_transaction", subcategory_key="groceries", from_account_id=live.ids["bank"], from_amount="12.34", occurred_at="2026-10-20T12:15"))
    assert made["transaction"]["updated_at"] < "2026-10-20T13:10:00.000Z"
    live.clock(datetime(2026, 10, 20, 12, 20, tzinfo=UTC))
    steps = sync(live, connect)
    assert statuses(steps) == ALL_DONE, unfinished(steps)
    assert query("SELECT from_amount::text FROM transactions WHERE id = %s", (made["id"],)) == [("12.34",)]
    # A hand edit whose stamp was moved BACK is taken too: the stamp differs from the one held.
    live.cell("transactions", edited, "description", "fixed again")
    live.cell("transactions", edited, "updated_at", "2026-10-20T09:00:00.000Z")
    assert statuses(sync(live, connect)) == ALL_DONE
    assert query("SELECT description FROM transactions WHERE id = %s", (edited,)) == [("fixed again",)]
    steps = sync(live, connect)
    assert statuses(steps) == ALL_DONE and steps[0]["text"] == "Nothing new to copy"
