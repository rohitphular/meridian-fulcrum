.DEFAULT_GOAL := help

# ENV=<name> answers the environment question for any target (dev, prod, or any
# env in infrastructure/envs.json); without it, each target asks once.
ENV ?=
MAKEFLAGS    += --no-print-directory

# ── Help (self-documenting) ───────────────────────────────────────────────────

.PHONY: help
help:
	@awk 'BEGIN {FS = ":.*##"; printf "\nUsage: make \033[36m<target>\033[0m\n"} \
	  /^[a-zA-Z0-9_-]+:.*?##/ { printf "  \033[36m%-22s\033[0m %s\n", $$1, $$2 } \
	  /^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0,5) }' $(MAKEFILE_LIST)

##@ Infrastructure

.PHONY: infra-up
infra-up: ## Start PostgreSQL for an environment (asks for the env; ENV=name skips the question)
	@ENV="$$(bash infrastructure/select-env.sh "$(ENV)")" || exit 1; \
	bash infrastructure/start-services.sh "$$ENV"

.PHONY: infra-down
infra-down: ## Stop PostgreSQL for an environment (asks for the env; ENV=name skips the question)
	@ENV="$$(bash infrastructure/select-env.sh "$(ENV)")" || exit 1; \
	bash infrastructure/stop-services.sh "$$ENV"

##@ Ledger (one environment: prod)

.PHONY: ledger-start
ledger-start: ## Start local HTTP server → http://localhost:8001/codebase/ledger/app/
	@if [ -f .ledger-server.pid ] && kill -0 $$(cat .ledger-server.pid) 2>/dev/null; then \
		echo "Server already running (PID $$(cat .ledger-server.pid)) → http://localhost:8001/codebase/ledger/app/"; \
	elif lsof -ti :8001 > /dev/null 2>&1; then \
		echo "Port 8001 is in use by PID $$(lsof -ti :8001 | head -1). Stop it, then re-run make ledger-start."; \
		exit 1; \
	else \
		python3 -m http.server 8001 --bind 127.0.0.1 --directory . > /dev/null 2>&1 & echo $$! > .ledger-server.pid; \
		echo "Server started (PID $$(cat .ledger-server.pid)) → http://localhost:8001/codebase/ledger/app/"; \
	fi

.PHONY: ledger-stop
ledger-stop: ## Stop the Ledger local HTTP server
	@if [ -f .ledger-server.pid ] && kill -0 $$(cat .ledger-server.pid) 2>/dev/null; then \
		kill $$(cat .ledger-server.pid); \
		echo "Server stopped."; \
	else \
		echo "Server is not running."; \
	fi; \
	: > .ledger-server.pid

.PHONY: ledger-test
ledger-test: ## Run the Ledger automated tests
	@node codebase/ledger/tests/support/run-all.cjs

.PHONY: ledger-e2e
ledger-e2e: ## Run the Ledger end-to-end tests in a real Chrome against a local stand-in (skipped when no Chrome is installed; FILES=smoke runs some)
	@node codebase/ledger/tests/e2e/support/run-e2e.cjs $(FILES)

.PHONY: ledger-stand-in
ledger-stand-in: ## Serve Ledger on invented data, no real backend → http://127.0.0.1:8002/codebase/ledger/app/ (PORT=9000 for another port; SEED=empty for an empty book to try an import on)
	@node codebase/ledger/tests/support/stand-in-server.cjs $(PORT) $(SEED)

.PHONY: ledger-dev-key
ledger-dev-key: ## Make the Ledger developer key file (never printed); paste it into Script Property LEDGER_DEV_KEY
	@bash codebase/ledger/cicd/dev-key.sh

.PHONY: ledger-dev-read
ledger-dev-read: ## Read from the real Ledger backend with the developer key: make ledger-dev-read READ=view_home PARAMS='month=2026-12'
	@bash codebase/ledger/cicd/dev-read.sh $(READ) $(PARAMS)

.PHONY: ledger-jobs-test
ledger-jobs-test: ## Run the Ledger Python job tests (unit, and integration on a disposable PostgreSQL)
	@$(MAKE) -C codebase/ledger/jobs test

.PHONY: ledger-serve
ledger-serve: ## Start the Ledger local API behind Sync now → http://127.0.0.1:8003
	@$(MAKE) -C codebase/ledger/jobs serve

.PHONY: ledger-sync
ledger-sync: ## Run one Ledger sync from the terminal (Pull, Verify, Rates, Checkpoint, Prune, Reports)
	@$(MAKE) -C codebase/ledger/jobs sync

.PHONY: ledger-nightly-on ledger-nightly-off ledger-nightly-status
ledger-nightly-on: ## Have this Mac sync Ledger and back its database up once a day (02:30, or later that day)
	@python3 codebase/ledger/jobs/cicd/nightly.py on

ledger-nightly-off: ## Stop the daily Ledger sync and backup
	@python3 codebase/ledger/jobs/cicd/nightly.py off

ledger-nightly-status: ## Say whether the daily run is on, and how the last one ended
	@python3 codebase/ledger/jobs/cicd/nightly.py status

.PHONY: ledger-backup ledger-backup-check ledger-restore-database
ledger-backup: ## Copy the whole Ledger database to jobs/backups now
	@$(MAKE) -C codebase/ledger/jobs backup

ledger-backup-check: ## Prove that a Ledger backup can be put back (the latest, or FROM=<folder>)
	@$(MAKE) -C codebase/ledger/jobs check-backup FROM="$(FROM)"

ledger-restore-database: ## Put a backup in the database's place: LEDGER_DATABASE_RESTORE=yes make ledger-restore-database FROM=<folder> CONFIRM='REPLACE LEDGER DATABASE'
	@$(MAKE) -C codebase/ledger/jobs restore-database FROM="$(FROM)" CONFIRM="$(CONFIRM)"

.PHONY: ledger-restore
ledger-restore: ## Fill an empty Ledger sheet from Postgres: LEDGER_RESTORE=yes make ledger-restore CONFIRM='RESTORE LEDGER SHEET'
	@$(MAKE) -C codebase/ledger/jobs restore CONFIRM="$(CONFIRM)"

.PHONY: ledger-deploy
ledger-deploy: ## Deploy the Ledger GAS backend to prod (asks for a description; DESC="..." skips it)
	@bash codebase/ledger/cicd/deploy.sh prod $(if $(DESC),"$(DESC)")

.PHONY: ledger-logs
ledger-logs: ## Open the Ledger GAS executions page in the browser
	@bash codebase/ledger/cicd/logs.sh prod
