"""Configuration: environment variables only, read by name. A missing one stops the job at start, named."""

from __future__ import annotations

import os
from dataclasses import dataclass

from py_db_migrate.core.config import ConnectionConfig

# The local API. The app's config.js holds the same address; the two change together.
API_HOST = "127.0.0.1"
API_PORT = 8003
# The only pages allowed to call it: the app served by `make ledger-start`.
APP_ORIGINS = ("http://localhost:8001", "http://127.0.0.1:8001")

LOG_ROOT = "MERIDIAN_LOG_ROOT"
REQUIRED = (
    "LEDGER_DB_HOST",
    "LEDGER_DB_PORT",
    "LEDGER_DB_USER",
    "LEDGER_DB_PASSWORD",
    "LEDGER_DB_NAME",
    "LEDGER_SPREADSHEET_ID",
    "LEDGER_SERVICE_ACCOUNT_FILE",
    "LEDGER_SCRIPT_URL",
    "LEDGER_JOB_SECRET",
    "LEDGER_DB_CONTAINER",
    LOG_ROOT,
)
# Only for a sync started from the terminal, which has no session of the app's to use.
PIN = "MERIDIAN_FULCRUM_PIN"
TOTP_SECRET = "MERIDIAN_FULCRUM_SECRET"
# The sheet's server refuses a job secret shorter than this (JOB_SECRET_MIN_LENGTH in api/window-schema.gs).
JOB_SECRET_MIN_LENGTH = 24


@dataclass(frozen=True)
class Settings:
    db: ConnectionConfig
    spreadsheet_id: str
    service_account_file: str
    script_url: str
    # Proves to the sheet's server that a write comes from this job (the Script Property of the same name).
    job_secret: str
    # The container the database runs in, for the copies pg_dump makes there.
    db_container: str


def require(name: str) -> str:
    """The variable's value. Unset or empty raises EnvironmentError naming it; the value is never echoed."""
    value = os.environ.get(name, "").strip()
    if value == "":
        raise EnvironmentError(f"missing_environment_variable:{name}")
    return value


def load() -> Settings:
    values = {name: require(name) for name in REQUIRED}
    try:
        port = int(values["LEDGER_DB_PORT"])
    except ValueError as error:
        raise EnvironmentError("invalid_environment_variable:LEDGER_DB_PORT") from error
    if not values["LEDGER_SCRIPT_URL"].startswith("https://"):
        raise EnvironmentError("invalid_environment_variable:LEDGER_SCRIPT_URL")
    if len(values["LEDGER_JOB_SECRET"]) < JOB_SECRET_MIN_LENGTH:
        raise EnvironmentError("invalid_environment_variable:LEDGER_JOB_SECRET")
    return Settings(
        db=ConnectionConfig(host=values["LEDGER_DB_HOST"], port=port, user=values["LEDGER_DB_USER"], password=values["LEDGER_DB_PASSWORD"], connect_database=values["LEDGER_DB_NAME"]),
        spreadsheet_id=values["LEDGER_SPREADSHEET_ID"],
        service_account_file=values["LEDGER_SERVICE_ACCOUNT_FILE"],
        script_url=values["LEDGER_SCRIPT_URL"],
        job_secret=values["LEDGER_JOB_SECRET"],
        db_container=values["LEDGER_DB_CONTAINER"],
    )


def sign_in_secrets() -> tuple[str, str]:
    """The PIN and the authenticator secret, for a sync run from the terminal."""
    return require(PIN), require(TOTP_SECRET)
