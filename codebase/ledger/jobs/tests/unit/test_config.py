import pytest

import core.config as config

_VALUES = {
    "LEDGER_DB_HOST": "db.invalid",
    "LEDGER_DB_PORT": "5432",
    "LEDGER_DB_USER": "someone",
    "LEDGER_DB_PASSWORD": "not-a-real-password",
    "LEDGER_DB_NAME": "ledger",
    "LEDGER_SPREADSHEET_ID": "sheet-id",
    "LEDGER_SERVICE_ACCOUNT_FILE": "/nowhere/key.json",
    "LEDGER_SCRIPT_URL": "https://script.invalid/exec",
    "LEDGER_JOB_SECRET": "not-a-real-secret-0123456789",
    "LEDGER_DB_CONTAINER": "a-container",
    "MERIDIAN_LOG_ROOT": "/tmp/logs",
}


@pytest.fixture
def environment(monkeypatch):
    for name, value in _VALUES.items():
        monkeypatch.setenv(name, value)
    return monkeypatch


def test_every_setting_is_read_from_the_environment(environment):
    settings = config.load()
    assert (settings.db.host, settings.db.port, settings.db.user, settings.db.connect_database) == ("db.invalid", 5432, "someone", "ledger")
    assert (settings.spreadsheet_id, settings.service_account_file, settings.script_url) == ("sheet-id", "/nowhere/key.json", "https://script.invalid/exec")
    assert set(config.REQUIRED) == set(_VALUES)


@pytest.mark.parametrize("name", sorted(_VALUES))
def test_a_missing_variable_fails_at_start_naming_it(environment, name):
    environment.delenv(name)
    with pytest.raises(EnvironmentError) as raised:
        config.load()
    assert str(raised.value) == f"missing_environment_variable:{name}"


def test_an_empty_variable_counts_as_missing_and_no_value_is_echoed(environment):
    environment.setenv("LEDGER_DB_PASSWORD", "  ")
    with pytest.raises(EnvironmentError) as raised:
        config.load()
    assert str(raised.value) == "missing_environment_variable:LEDGER_DB_PASSWORD"
    environment.setenv("LEDGER_DB_PASSWORD", "not-a-real-password")
    environment.setenv("LEDGER_DB_PORT", "five-four-three-two")
    with pytest.raises(EnvironmentError) as raised:
        config.load()
    assert str(raised.value) == "invalid_environment_variable:LEDGER_DB_PORT"
    environment.setenv("LEDGER_DB_PORT", "5432")
    environment.setenv("LEDGER_SCRIPT_URL", "http://plain.invalid/exec")
    with pytest.raises(EnvironmentError) as raised:
        config.load()
    assert str(raised.value) == "invalid_environment_variable:LEDGER_SCRIPT_URL"
    # A job secret too short for the sheet's server to accept is refused here, by name, never echoed.
    environment.setenv("LEDGER_SCRIPT_URL", "https://script.invalid/exec")
    environment.setenv("LEDGER_JOB_SECRET", "too-short")
    with pytest.raises(EnvironmentError) as raised:
        config.load()
    assert str(raised.value) == "invalid_environment_variable:LEDGER_JOB_SECRET"


def test_a_sync_from_the_terminal_needs_the_pin_and_the_authenticator_secret(environment):
    environment.delenv("MERIDIAN_FULCRUM_PIN", raising=False)
    environment.setenv("MERIDIAN_FULCRUM_SECRET", "JBSWY3DPEHPK3PXP")
    with pytest.raises(EnvironmentError, match="missing_environment_variable:MERIDIAN_FULCRUM_PIN"):
        config.sign_in_secrets()
    environment.setenv("MERIDIAN_FULCRUM_PIN", "0000")
    assert config.sign_in_secrets() == ("0000", "JBSWY3DPEHPK3PXP")


def test_the_runner_stops_before_anything_starts_when_a_variable_is_missing(environment, capsys, monkeypatch):
    import core.runner as runner

    environment.delenv("LEDGER_SERVICE_ACCOUNT_FILE")
    monkeypatch.setattr("sys.argv", ["runner", "--mode", "serve"])
    with pytest.raises(SystemExit) as stopped:
        runner.main()
    assert stopped.value.code == 1
    assert capsys.readouterr().err == "runner: job_failed reason=missing_environment_variable:LEDGER_SERVICE_ACCOUNT_FILE\n"
