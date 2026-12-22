"""Entry point.

python -m core.runner --mode serve   the local API behind Sync now, until stopped
python -m core.runner --mode sync    one sync from the terminal; exits 1 if a step fails
"""

from __future__ import annotations

import argparse
import sys

import core.config as config

MODES = ("serve", "sync")


def main() -> None:
    parser = argparse.ArgumentParser(description="Ledger local jobs: copy the sheet to PostgreSQL, verify the copy, fill missing rates, keep the sheet to its window and make the reports")
    parser.add_argument("--mode", required=True, choices=MODES, help="serve: the local API the app calls for Sync now; sync: run the steps once, here")
    args = parser.parse_args()
    # Before anything else is loaded: a missing variable is named and nothing has started.
    try:
        settings = config.load()
        secrets = config.sign_in_secrets() if args.mode == "sync" else None
    except EnvironmentError as error:
        sys.stderr.write(f"runner: job_failed reason={error}\n")
        sys.exit(1)

    from py_db_migrate.adapters.postgres import get_client
    from py_logging import get_logger

    from api.server import make_server
    from api.service import SyncService
    from rates.source import fetch_rates
    from sheets.backend import SheetBackend, sign_in
    from sheets.client import LedgerSheet
    from sync.run import DONE, Sources, run_sync

    logger = get_logger(__name__)

    def connect() -> object:
        return get_client(settings.db)

    def sheet() -> LedgerSheet:
        return LedgerSheet(settings.service_account_file, settings.spreadsheet_id)

    logger.info(f"runner: start=true mode={args.mode}")
    try:
        if args.mode == "serve":
            service = SyncService(connect, sheet, lambda token: SheetBackend(settings.script_url, lambda: token, settings.job_secret), fetch_rates)
            server = make_server(service, config.APP_ORIGINS, config.API_HOST, config.API_PORT)
            logger.info(f"runner: serving=true host={config.API_HOST} port={config.API_PORT}")
            try:
                server.serve_forever()
            finally:
                server.server_close()
        else:
            pin, secret = secrets
            backend = SheetBackend(settings.script_url, lambda: sign_in(settings.script_url, pin, secret), settings.job_secret)
            steps = run_sync(Sources(connect=connect, sheet=sheet, backend=lambda: backend, rates=fetch_rates))
            for step in steps:
                # The log gets the step and how it ended. Its sentence can carry a balance, so it goes
                # to the terminal only.
                logger.info(f"runner: step={step['key']} status={step['status']}")
                sys.stdout.write(f"{step['name']}: {step['text']}\n")
            if any(step["status"] != DONE for step in steps):
                sys.exit(1)
    except KeyboardInterrupt:
        logger.info("runner: stopped=true reason=interrupted")
    except Exception as error:
        logger.error(f"runner: job_failed error={type(error).__name__}")
        sys.exit(1)
    logger.info(f"runner: complete mode={args.mode}")


if __name__ == "__main__":
    main()
