#!/usr/bin/env bash
# Starts a Ledger local job: serve (the local API behind Sync now), sync (one
# run from the terminal), nightly (a sync, then a copy of the
# database; started by cicd/nightly.py), reset (clear the data on both sides; see below) or
# restore (fill an empty sheet from PostgreSQL; see below). One environment: prod. Secrets come from
# infrastructure/.env.prod and are never printed; the sheet id and the backend
# address come from codebase/ledger/cicd/envs.json.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
JOB_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../../../.." && pwd)"
ENVS_FILE="$ROOT/codebase/ledger/cicd/envs.json"
ENV_FILE="$ROOT/infrastructure/.env.prod"

MODE="${1:-}"
case "$MODE" in
  serve|sync|nightly|backup|check-backup|restore-database|reset|restore) ;;
  *) echo "Usage: ./cicd/start-up.sh serve|sync|nightly|backup|check-backup|restore-database|reset|restore"; exit 1 ;;
esac

# reset clears every data table in PostgreSQL and every data tab of the sheet.
# It goes no further than this unless both were given on the command line:
# LEDGER_RESET=yes in the environment, and the confirmation words as the second
# argument. The switch is read here, before the environment file is loaded, so
# it can only come from the command line.
RESET_SWITCH="${LEDGER_RESET:-}"
RESET_CONFIRM="${2:-}"
if [[ "$MODE" == "reset" ]]; then
  if [[ "$RESET_SWITCH" != "yes" ]]; then
    echo "REFUSED: nothing was cleared. Set LEDGER_RESET=yes on the command line to allow it."
    exit 1
  fi
  if [[ "$RESET_CONFIRM" != "CLEAR ALL LEDGER DATA" ]]; then
    echo "REFUSED: nothing was cleared. Give the confirmation exactly: CONFIRM='CLEAR ALL LEDGER DATA'."
    exit 1
  fi
fi

# restore fills the sheet's tabs from PostgreSQL, and only tabs that are empty.
# The same two things must be on the command line: LEDGER_RESTORE=yes in the
# environment, and the confirmation words as the second argument.
RESTORE_SWITCH="${LEDGER_RESTORE:-}"
if [[ "$MODE" == "restore" ]]; then
  if [[ "$RESTORE_SWITCH" != "yes" ]]; then
    echo "REFUSED: nothing was written. Set LEDGER_RESTORE=yes on the command line to allow it."
    exit 1
  fi
  if [[ "$RESET_CONFIRM" != "RESTORE LEDGER SHEET" ]]; then
    echo "REFUSED: nothing was written. Give the confirmation exactly: CONFIRM='RESTORE LEDGER SHEET'."
    exit 1
  fi
fi

# restore-database puts a backup in the place of the database, which is kept
# under another name. Two things on the command line once more:
# LEDGER_DATABASE_RESTORE=yes, and the confirmation words as the second argument.
# The third is the backup's folder; check-backup takes one too, as its second.
DATABASE_SWITCH="${LEDGER_DATABASE_RESTORE:-}"
if [[ "$MODE" == "restore-database" ]]; then
  if [[ "$DATABASE_SWITCH" != "yes" ]]; then
    echo "REFUSED: nothing was replaced. Set LEDGER_DATABASE_RESTORE=yes on the command line to allow it."
    exit 1
  fi
  if [[ "$RESET_CONFIRM" != "REPLACE LEDGER DATABASE" ]]; then
    echo "REFUSED: nothing was replaced. Give the confirmation exactly: CONFIRM='REPLACE LEDGER DATABASE'."
    exit 1
  fi
fi

cd "$JOB_DIR"

# ── Step 1: Non-secrets from envs.json ────────────────────────────────────────

read_setting() {
  python3 - "$ENVS_FILE" "$1" <<'PYTHON'
import json
import sys
with open(sys.argv[1]) as config_file:
    print(json.load(config_file)["prod"].get(sys.argv[2], "TODO"))
PYTHON
}
LEDGER_SPREADSHEET_ID="$(read_setting spreadsheet_id)"
LEDGER_SCRIPT_URL="$(read_setting script_url)"
for name in LEDGER_SPREADSHEET_ID LEDGER_SCRIPT_URL; do
  if [[ -z "${!name}" || "${!name}" == "TODO" ]]; then
    echo "ERROR: $name is not configured in codebase/ledger/cicd/envs.json."
    exit 1
  fi
done

# The container the database runs in, where pg_dump is (sync/dump.py). Not a secret: infrastructure/envs.json.
LEDGER_DB_CONTAINER="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["prod"]["container_name"])' "$ROOT/infrastructure/envs.json")"

# ── Step 2: Secrets from the environment file ─────────────────────────────────

if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: env file not found: $ENV_FILE"
  exit 1
fi
set -a; source "$ENV_FILE"; set +a
export LEDGER_SPREADSHEET_ID LEDGER_SCRIPT_URL LEDGER_DB_CONTAINER
# Whatever the environment file says, the switch is what the command line gave.
export LEDGER_RESET="$RESET_SWITCH"
export LEDGER_RESTORE="$RESTORE_SWITCH"
export LEDGER_DATABASE_RESTORE="$DATABASE_SWITCH"
# The local API uses the session the app sends; only a run from the terminal signs in.
if [[ "$MODE" == "serve" || "$MODE" == *backup || "$MODE" == "restore-database" ]]; then unset MERIDIAN_FULCRUM_PIN MERIDIAN_FULCRUM_SECRET; fi

# Names only: a missing value is reported, never a value.
REQUIRED=(LEDGER_DB_HOST LEDGER_DB_PORT LEDGER_DB_USER LEDGER_DB_PASSWORD LEDGER_DB_NAME LEDGER_SERVICE_ACCOUNT_FILE LEDGER_JOB_SECRET MERIDIAN_LOG_ROOT)
if [[ "$MODE" == "sync" || "$MODE" == "nightly" || "$MODE" == "reset" || "$MODE" == "restore" ]]; then REQUIRED+=(MERIDIAN_FULCRUM_PIN MERIDIAN_FULCRUM_SECRET); fi
for name in "${REQUIRED[@]}"; do
  if [[ -z "${!name:-}" ]]; then
    echo "ERROR: $name is not set in infrastructure/.env.prod."
    exit 1
  fi
done
if [[ ! -f "$LEDGER_SERVICE_ACCOUNT_FILE" ]]; then
  echo "ERROR: LEDGER_SERVICE_ACCOUNT_FILE does not point at a file."
  exit 1
fi
# One log folder per module: py-logging names its folders after the top-level
# package (core, database, ...), which every module shares.
export MERIDIAN_LOG_ROOT="$MERIDIAN_LOG_ROOT/ledger-jobs"

# Unattended, so it is said in a way cicd/nightly.py can pass on: 4 is a database that is not there.
if [[ "$MODE" == "nightly" ]] && ! (exec 3<>"/dev/tcp/$LEDGER_DB_HOST/$LEDGER_DB_PORT") 2>/dev/null; then
  echo "ERROR: nothing answers at the database's address."
  exit 4
fi

# ── Step 3: Install dependencies, run migrations, start ───────────────────────

echo "[prod] Installing dependencies..."
uv sync --locked --quiet

# A restore only reads PostgreSQL, and a backup is of what is there now: neither applies a migration.
if [[ "$MODE" == "serve" || "$MODE" == "sync" || "$MODE" == "nightly" || "$MODE" == "reset" ]]; then
  echo "[prod] Running migrations..."
  uv run --locked py-db-migrate run --db postgres
fi

echo "[prod] Starting ledger jobs ($MODE)..."
# exec: a signal sent to this launcher (Ctrl-C, kill) reaches the job itself.
if [[ "$MODE" == "restore-database" ]]; then
  exec uv run --locked python -m core.runner --mode restore-database --confirm "$RESET_CONFIRM" --from "${3:-}"
fi
if [[ "$MODE" == "check-backup" ]]; then
  exec uv run --locked python -m core.runner --mode check-backup --from "${2:-}"
fi
if [[ "$MODE" == "reset" ]]; then
  exec uv run --locked python -m core.runner --mode reset --confirm "$RESET_CONFIRM"
fi
if [[ "$MODE" == "restore" ]]; then
  exec uv run --locked python -m core.runner --mode restore --confirm "$RESET_CONFIRM"
fi
exec uv run --locked python -m core.runner --mode "$MODE"
