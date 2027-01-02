"""The reset's refusals, which need no database and no sheet: nothing is opened until both the switch
and the confirmation were given."""

from __future__ import annotations

import pytest

import core.runner as runner
from database.tables import TABLES
from sync.reset import CONFIRM_TEXT, EMPTIED, SWITCH, ResetRefused, refusal, reset


def _never() -> None:
    raise AssertionError("nothing may be opened by a reset that is refused")


@pytest.mark.parametrize("switch", [None, "", "no", "YES", "Yes", "true", "1", " yes", "yes "])
def test_without_the_switch_exactly_yes_the_reset_is_refused(switch):
    assert "LEDGER_RESET=yes" in refusal(switch, CONFIRM_TEXT)
    with pytest.raises(ResetRefused, match="Nothing was cleared"):
        reset(_never, _never, switch, CONFIRM_TEXT)


@pytest.mark.parametrize("confirm", [None, "", "yes", "clear all ledger data", CONFIRM_TEXT + " ", " " + CONFIRM_TEXT, "CLEAR ALL"])
def test_without_the_exact_confirmation_the_reset_is_refused(confirm):
    assert "CONFIRM='CLEAR ALL LEDGER DATA'" in refusal("yes", confirm)
    with pytest.raises(ResetRefused, match="Nothing was cleared"):
        reset(_never, _never, "yes", confirm)


def test_both_given_is_not_refused_and_the_words_are_the_servers():
    assert refusal("yes", CONFIRM_TEXT) is None
    assert (SWITCH, CONFIRM_TEXT) == ("LEDGER_RESET", "CLEAR ALL LEDGER DATA")


def test_every_synced_table_and_the_jobs_own_three_are_emptied_and_the_migration_history_is_not():
    assert set(EMPTIED) == set(TABLES) | {"sync_state", "sync_checks", "reports", "sheet_positions", "change_log"}
    assert len(EMPTIED) == len(set(EMPTIED)) == 32
    assert "schema_migrations_ledger" not in EMPTIED


@pytest.mark.parametrize(
    ("switch", "arguments", "said"),
    [
        (None, ["--confirm", CONFIRM_TEXT], "Set LEDGER_RESET=yes"),
        ("no", ["--confirm", CONFIRM_TEXT], "Set LEDGER_RESET=yes"),
        ("yes", [], "Give the confirmation exactly"),
        ("yes", ["--confirm", "yes"], "Give the confirmation exactly"),
    ],
)
def test_the_runner_refuses_a_reset_before_it_reads_any_configuration(monkeypatch, capsys, switch, arguments, said):
    # No LEDGER_* variable is set here: reaching the configuration would fail with a different message.
    for name in ("LEDGER_DB_HOST", "LEDGER_SCRIPT_URL", "MERIDIAN_FULCRUM_PIN"):
        monkeypatch.delenv(name, raising=False)
    if switch is None:
        monkeypatch.delenv(SWITCH, raising=False)
    else:
        monkeypatch.setenv(SWITCH, switch)
    monkeypatch.setattr("sys.argv", ["runner", "--mode", "reset", *arguments])
    with pytest.raises(SystemExit) as stopped:
        runner.main()
    assert stopped.value.code == 1
    error = capsys.readouterr().err
    assert error.startswith("runner: reset_refused Nothing was cleared.")
    assert said in error


def test_a_reset_that_is_allowed_still_needs_every_setting_and_the_sign_in(monkeypatch, capsys):
    monkeypatch.setenv(SWITCH, "yes")
    monkeypatch.delenv("LEDGER_DB_HOST", raising=False)
    monkeypatch.setattr("sys.argv", ["runner", "--mode", "reset", "--confirm", CONFIRM_TEXT])
    with pytest.raises(SystemExit) as stopped:
        runner.main()
    assert stopped.value.code == 1
    assert capsys.readouterr().err == "runner: job_failed reason=missing_environment_variable:LEDGER_DB_HOST\n"
