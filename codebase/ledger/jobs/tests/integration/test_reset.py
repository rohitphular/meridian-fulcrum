"""`make reset` end to end: the job against a real PostgreSQL, and the real Apps Script files serving an
in-memory sheet over loopback (tests/fixtures/sheet-server.cjs). Nothing here reaches the real sheet,
the real backend or a configured database."""

from __future__ import annotations

import pytest

import database.store as store
from database.tables import TABLES
from sheets.backend import BackendError
from sync.reset import CONFIRM_TEXT, EMPTIED, ResetRefused, reset
from sync.run import run_sync
from tests.support import no_rates

ALLOWED = "LEDGER_RESET_ALLOWED"
SHEET_EMPTIED = ("accounts", "account_terms", "account_valuations", "payees", "transactions", "transaction_beneficiaries", "recurring_transactions", "budgets", "account_checkpoints", "reports")
SHEET_KEPT = ("exchange_rates", "settings")
LOOKUPS = ("account_types", "account_scopes", "categories", "currencies", "beneficiaries")
ALL_DONE = ["done"] * 6


def _sync(live, connect):
    return [step["status"] for step in run_sync(live.sources(connect, no_rates))]


def _counts(query):
    return {table: query(f"SELECT count(*) FROM {table}")[0][0] for table in EMPTIED}


def _synced(live, connect, query):
    """A sheet and a PostgreSQL that agree, with rows on both sides."""
    assert _sync(live, connect) == ALL_DONE
    counts = _counts(query)
    assert all(counts[table] > 0 for table in ("accounts", "transactions", "transaction_beneficiaries", "payees", "categories", "exchange_rates", "sync_state", "sync_checks", "reports"))
    return counts


def _stamps(rows):
    stamped = ("id", "created_at", "updated_at")
    return [{column: value for column, value in row.items() if column not in stamped} for row in rows]


@pytest.mark.parametrize(("switch", "confirm"), [(None, CONFIRM_TEXT), ("no", CONFIRM_TEXT), ("yes", None), ("yes", "clear all ledger data")])
def test_a_reset_without_the_switch_or_the_words_changes_neither_side(live, connect, query, switch, confirm):
    before = _synced(live, connect, query)
    sheet = live.tabs()
    live.property(ALLOWED, "yes")
    with pytest.raises(ResetRefused):
        reset(connect, live.backend, switch, confirm)
    assert _counts(query) == before
    assert live.tabs() == sheet
    assert live.property(ALLOWED) == "yes"


def test_a_reset_the_sheets_server_refuses_leaves_postgres_exactly_as_it_was(live, connect, query):
    before = _synced(live, connect, query)
    sheet = live.tabs()
    # The server's own switch is off, as it is unless the owner has just set it.
    assert live.property(ALLOWED) is None
    with pytest.raises(BackendError, match="LEDGER_RESET_ALLOWED"):
        reset(connect, live.backend, "yes", CONFIRM_TEXT)
    assert _counts(query) == before
    assert live.tabs() == sheet
    # And a sync afterwards still finds the two sides in agreement.
    assert _sync(live, connect) == ALL_DONE


def test_a_reset_whose_request_never_arrives_leaves_postgres_exactly_as_it_was(live, connect, query):
    before = _synced(live, connect, query)
    live.property(ALLOWED, "yes")
    live.fail("reset_data")
    with pytest.raises(BackendError, match="could not be reached"):
        reset(connect, live.backend, "yes", CONFIRM_TEXT)
    assert _counts(query) == before
    assert live.property(ALLOWED) == "yes"


def test_a_reset_empties_every_table_and_data_tab_and_keeps_the_schema_and_the_history(live, connect, query):
    before = _synced(live, connect, query)
    sheet = live.tabs()
    migrations = query("SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")[0][0]
    live.property(ALLOWED, "yes")

    removed = reset(connect, live.backend, "yes", CONFIRM_TEXT)

    assert removed["postgres"] == before
    assert _counts(query) == dict.fromkeys(EMPTIED, 0)
    # The tables are all still there, with their columns.
    assert query("SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")[0][0] == migrations
    assert query("SELECT count(*) FROM information_schema.columns WHERE table_name = 'transactions'")[0][0] > 10

    after = live.tabs()
    for tab in SHEET_EMPTIED:
        assert tab not in after or after[tab] == [], tab
        assert removed["sheet"][tab] == len(sheet.get(tab, [])), tab
    for tab in SHEET_KEPT:
        assert after[tab] == sheet[tab], tab
    for tab in LOOKUPS:
        assert len(after[tab]) > 0, tab
    assert live.get(action="check_lookups")["ok"] is True
    # The server switched itself off again: the same command now changes nothing.
    assert live.property(ALLOWED) is None
    with pytest.raises(BackendError):
        reset(connect, live.backend, "yes", CONFIRM_TEXT)
    assert live.tabs() == after


def test_the_first_sync_after_a_reset_copies_the_lists_rates_and_settings_back_and_nothing_else(live, connect, query):
    _synced(live, connect, query)
    live.property(ALLOWED, "yes")
    reset(connect, live.backend, "yes", CONFIRM_TEXT)

    assert _sync(live, connect) == ALL_DONE
    sheet = live.tabs()
    counts = _counts(query)
    for table in TABLES:
        assert counts[table] == len(sheet.get(table, [])), table
    assert all(counts[table] == 0 for table in SHEET_EMPTIED if table != "reports")
    assert all(counts[table] > 0 for table in (*LOOKUPS, "exchange_rates"))
    connection = connect()
    with connection.cursor() as cursor:
        assert store.checkpoint_cutoff(cursor) is None
    connection.rollback()
    # A second sync finds nothing to do, and real use can start: an account, and a sync that carries it.
    assert _sync(live, connect) == ALL_DONE
    account = dict(name="First real account", institution="", subtype_key="current", currency_code="GBP", ownership_percent="100", tracking_from="2026-10-01", opening_balance="10")
    made = live.post(action="create_account", **account)
    assert made["ok"] is True
    assert _sync(live, connect) == ALL_DONE
    assert query("SELECT name, opening_balance::text FROM accounts") == [("First real account", "10.00")]


def test_the_lists_after_a_reset_are_the_seed_whatever_testing_did_to_them(live, connect, query):
    seed = {tab: _stamps(live.tabs()[tab]) for tab in LOOKUPS}
    assert live.post(action="create_beneficiary", beneficiary_value="Test Person")["ok"] is True
    _synced(live, connect, query)
    live.property(ALLOWED, "yes")
    reset(connect, live.backend, "yes", CONFIRM_TEXT)
    assert {tab: _stamps(live.tabs()[tab]) for tab in LOOKUPS} == seed
