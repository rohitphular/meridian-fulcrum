.DEFAULT_GOAL := help
MAKEFLAGS    += --no-print-directory

.PHONY: help
help:
	@awk 'BEGIN {FS = ":.*##"; printf "\nUsage: make \033[36m<target>\033[0m\n"} \
	  /^[a-zA-Z_-]+:.*?##/ { printf "  \033[36m%-22s\033[0m %s\n", $$1, $$2 } \
	  /^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0,5) }' $(MAKEFILE_LIST)

##@ Run (one environment: prod)

.PHONY: serve
serve: ## Start the local API behind Sync now → http://127.0.0.1:8003 (applies pending migrations first)
	bash cicd/start-up.sh serve

.PHONY: sync
sync: ## Run one sync from the terminal: Pull, Verify, Rates, Checkpoint, Prune, Reports (applies pending migrations first)
	bash cicd/start-up.sh sync

##@ Backups

FROM ?=

.PHONY: backup check-backup restore-database
backup: ## Copy the whole database to jobs/backups now
	@bash cicd/start-up.sh backup

check-backup: ## Prove that a backup can be put back (the latest, or FROM=<folder>); nothing in use is touched
	@bash cicd/start-up.sh check-backup "$(FROM)"

restore-database: ## Put a backup in the database's place: LEDGER_DATABASE_RESTORE=yes make restore-database FROM=<folder> CONFIRM='REPLACE LEDGER DATABASE'
	@bash cicd/start-up.sh restore-database "$(CONFIRM)" "$(FROM)"

##@ Release (task 18)

# Clears the data on both sides. Refused unless both are on the command line:
#   LEDGER_RESET=yes make reset CONFIRM='CLEAR ALL LEDGER DATA'
# and unless the sheet's server has its own switch on (Script Property
# LEDGER_RESET_ALLOWED = yes, which it removes after a run). See ../README.md.
CONFIRM ?=

.PHONY: reset
reset: ## Clear every data table and tab, lists back to the seed: LEDGER_RESET=yes make reset CONFIRM='CLEAR ALL LEDGER DATA'
	@bash cicd/start-up.sh reset "$(CONFIRM)"

# Fills the sheet's tabs from PostgreSQL, for a sheet that was lost or damaged.
# Only ever writes tabs that are empty under their header row. Refused unless
# both are on the command line:
#   LEDGER_RESTORE=yes make restore CONFIRM='RESTORE LEDGER SHEET'
# and unless the sheet's server has its own switch on (Script Property
# LEDGER_RESTORE_ALLOWED = yes, which it removes after a run). See ../README.md.
.PHONY: restore
restore: ## Fill an empty sheet from Postgres: LEDGER_RESTORE=yes make restore CONFIRM='RESTORE LEDGER SHEET'
	@bash cicd/start-up.sh restore "$(CONFIRM)"

##@ Dev

.PHONY: lint
lint: ## Lint and format-check — must pass before deploy
	uv run --locked ruff check .
	uv run --locked ruff format --check .

.PHONY: upgrade-libs
upgrade-libs: ## Re-resolve all meridian-common-libs packages to their latest commits on main
	uv lock --upgrade-package py-logging --upgrade-package py-db-migrate --upgrade-package py-google-workspace

.PHONY: fixture
fixture: ## Rewrite tests/fixtures/ledger-sheet.json from the Apps Script files (after a tab's columns change)
	cd ../../.. && node codebase/ledger/jobs/tests/fixtures/make-fixture.cjs

.PHONY: test test-unit test-integration
test: ## Run unit and disposable PostgreSQL integration tests
	uv run --locked python -m pytest

test-unit: ## Run offline tests without external services
	uv run --locked python -m pytest tests/unit

test-integration: ## Run with disposable PostgreSQL (local server binaries required)
	uv run --locked python -m pytest tests/integration
