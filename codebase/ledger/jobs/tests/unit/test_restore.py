"""The restore's refusals, which need no database and no sheet, and the cells it sends."""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal

import pytest

import core.runner as runner
from database.tables import TABLES, columns
from sync.restore import CONFIRM_TEXT, SWITCH, RestoreRefused, cell, refusal, restore, tab


def _never() -> None:
    raise AssertionError("nothing may be opened by a restore that is refused")


@pytest.mark.parametrize("switch", [None, "", "no", "YES", "Yes", "true", "1", " yes", "yes "])
def test_without_the_switch_exactly_yes_the_restore_is_refused(switch):
    assert "LEDGER_RESTORE=yes" in refusal(switch, CONFIRM_TEXT)
    with pytest.raises(RestoreRefused, match="Nothing was written"):
        restore(_never, _never, switch, CONFIRM_TEXT)


@pytest.mark.parametrize("confirm", [None, "", "yes", "restore ledger sheet", CONFIRM_TEXT + " ", " " + CONFIRM_TEXT, "RESTORE", "CLEAR ALL LEDGER DATA"])
def test_without_the_exact_confirmation_the_restore_is_refused(confirm):
    assert "CONFIRM='RESTORE LEDGER SHEET'" in refusal("yes", confirm)
    with pytest.raises(RestoreRefused, match="Nothing was written"):
        restore(_never, _never, "yes", confirm)


def test_both_given_is_not_refused_and_the_words_are_the_servers():
    assert refusal("yes", CONFIRM_TEXT) is None
    assert (SWITCH, CONFIRM_TEXT) == ("LEDGER_RESTORE", "RESTORE LEDGER SHEET")


@pytest.mark.parametrize(
    ("switch", "arguments", "said"),
    [
        (None, ["--confirm", CONFIRM_TEXT], "Set LEDGER_RESTORE=yes"),
        ("no", ["--confirm", CONFIRM_TEXT], "Set LEDGER_RESTORE=yes"),
        ("yes", [], "Give the confirmation exactly"),
        ("yes", ["--confirm", "CLEAR ALL LEDGER DATA"], "Give the confirmation exactly"),
    ],
)
def test_the_runner_refuses_a_restore_before_it_reads_any_configuration(monkeypatch, capsys, switch, arguments, said):
    # No LEDGER_* variable is set here: reaching the configuration would fail with a different message.
    for name in ("LEDGER_DB_HOST", "LEDGER_SCRIPT_URL", "MERIDIAN_FULCRUM_PIN"):
        monkeypatch.delenv(name, raising=False)
    if switch is None:
        monkeypatch.delenv(SWITCH, raising=False)
    else:
        monkeypatch.setenv(SWITCH, switch)
    monkeypatch.setattr("sys.argv", ["runner", "--mode", "restore", *arguments])
    with pytest.raises(SystemExit) as stopped:
        runner.main()
    assert stopped.value.code == 1
    error = capsys.readouterr().err
    assert "restore_refused" in error and said in error


def test_the_reset_switch_does_not_allow_a_restore(monkeypatch, capsys):
    monkeypatch.delenv(SWITCH, raising=False)
    monkeypatch.setenv("LEDGER_RESET", "yes")
    monkeypatch.setattr("sys.argv", ["runner", "--mode", "restore", "--confirm", CONFIRM_TEXT])
    with pytest.raises(SystemExit):
        runner.main()
    assert "Set LEDGER_RESTORE=yes" in capsys.readouterr().err


def test_a_cell_is_what_the_sheets_server_wrote_for_that_kind_of_value():
    assert cell(None, "text") == "" and cell(None, "money") == "" and cell(None, "boolean") == "" and cell(None, "utc") == ""
    assert cell(Decimal("-12.50"), "money") == -12.5 and isinstance(cell(Decimal("-12.50"), "money"), float)
    assert cell(Decimal("1200.00"), "money") == 1200 and isinstance(cell(Decimal("1200.00"), "money"), int)
    assert cell(Decimal("115.12345678"), "rate") == 115.12345678
    assert cell(Decimal("3"), "number") == 3 and cell(Decimal("33.3333"), "number") == 33.3333
    assert cell(True, "boolean") is True and cell(False, "boolean") is False
    assert cell(date(2026, 8, 1), "date") == "2026-08-01"
    assert cell(datetime(2026, 8, 1, 9, 5, 0), "wall") == "2026-08-01T09:05:00"
    assert cell(datetime(2026, 8, 1, 9, 5, 0, 123000, tzinfo=UTC), "utc") == "2026-08-01T09:05:00.123Z"
    assert cell("=SUM(A1)", "text") == "=SUM(A1)"
    assert cell("0f8fad5b-d9cb-469f-a165-70867728950e", "uuid") == "0f8fad5b-d9cb-469f-a165-70867728950e"


def test_a_tab_carries_every_column_of_its_table_and_the_four_sync_columns():
    for table in TABLES:
        sent = tab(table, [])
        assert sent == {"columns": list(columns(table)), "rows": []}
        assert {"id", "created_at", "updated_at", "deleted_at"} <= set(sent["columns"])
        assert set(TABLES[table]) <= set(sent["columns"])
