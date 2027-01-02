"""Entry point.

python -m core.runner --mode serve   the local API behind Sync now, until stopped
python -m core.runner --mode sync    one sync from the terminal; exits 1 if a step fails
python -m core.runner --mode nightly one sync, then a copy of the database (sync/nightly.py); exits 1 if either fails
python -m core.runner --mode backup  one copy of the database now (sync/backup.py)
python -m core.runner --mode check-backup [--from <folder>]
                                     prove that a copy can be put back: the latest one, or the one named
python -m core.runner --mode restore-database --from <folder> --confirm '<the words>'
                                     put a copy in the database's place (sync/database_restore.py); refused
                                     unless LEDGER_DATABASE_RESTORE=yes is in the environment too
python -m core.runner --mode reset --confirm '<the words>'
                                     clear the data on both sides (sync/reset.py); refused unless
                                     LEDGER_RESET=yes is in the environment and the words are exact
python -m core.runner --mode restore --confirm '<the words>'
                                     fill an empty sheet from PostgreSQL (sync/restore.py); refused unless
                                     LEDGER_RESTORE=yes is in the environment and the words are exact
"""

from __future__ import annotations

import argparse
import os
import sys
from dataclasses import replace

import core.config as config

MODES = ("serve", "sync", "nightly", "backup", "check-backup", "restore-database", "reset", "restore")


def main() -> None:
    parser = argparse.ArgumentParser(description="Ledger local jobs: copy the sheet to PostgreSQL, verify the copy, fill missing rates, keep the sheet to its window and make the reports")
    parser.add_argument("--mode", required=True, choices=MODES, help="serve: the local API the app calls for Sync now; sync: run the steps once, here; nightly: a sync, then a copy of the database")
    parser.add_argument("--confirm", default=None, help="reset and restore: the confirmation, typed out")
    parser.add_argument("--from", dest="backup", default=None, help="check-backup and restore-database: the name of a folder in jobs/backups")
    args = parser.parse_args()
    if args.mode == "reset":
        # Before the configuration is read: a reset that was not asked for in full touches nothing.
        from sync.reset import SWITCH, refusal

        reason = refusal(os.environ.get(SWITCH), args.confirm)
        if reason is not None:
            sys.stderr.write(f"runner: reset_refused {reason}\n")
            sys.exit(1)
    if args.mode == "restore":
        # The same: a restore that was not asked for in full reads nothing and writes nothing.
        from sync.restore import SWITCH as RESTORE_SWITCH
        from sync.restore import refusal as restore_refusal

        reason = restore_refusal(os.environ.get(RESTORE_SWITCH), args.confirm)
        if reason is not None:
            sys.stderr.write(f"runner: restore_refused {reason}\n")
            sys.exit(1)
    if args.mode == "restore-database":
        from sync.database_restore import SWITCH as DATABASE_SWITCH
        from sync.database_restore import refusal as database_refusal

        reason = database_refusal(os.environ.get(DATABASE_SWITCH), args.confirm) or ("Nothing was replaced. Name the copy: FROM=<its folder in jobs/backups>." if not args.backup else None)
        if reason is not None:
            sys.stderr.write(f"runner: restore_refused {reason}\n")
            sys.exit(1)
    # Before anything else is loaded: a missing variable is named and nothing has started.
    try:
        settings = config.load()
        secrets = config.sign_in_secrets() if args.mode in ("sync", "nightly", "reset", "restore") else None
    except EnvironmentError as error:
        sys.stderr.write(f"runner: job_failed reason={error}\n")
        sys.exit(1)

    from py_db_migrate.adapters.postgres import get_client
    from py_logging import get_logger

    from api.server import make_server
    from api.service import SyncService
    from database.roles import as_app
    from rates.source import fetch_rates
    from sheets.backend import BackendError, SheetBackend, sign_in
    from sheets.client import LedgerSheet
    from sync.dump import DumpFailure, in_container
    from sync.run import DONE, Sources, run_sync

    logger = get_logger(__name__)

    def connect() -> object:
        return as_app(get_client(settings.db))

    # As the login itself: only it may make a database, or give one another name.
    def connect_to(database: str) -> object:
        return get_client(replace(settings.db, connect_database=database))

    tools = in_container(settings.db_container, settings.db.user)

    def sheet() -> LedgerSheet:
        return LedgerSheet(settings.service_account_file, settings.spreadsheet_id)

    logger.info(f"runner: start=true mode={args.mode}")
    try:
        if args.mode == "serve":
            service = SyncService(connect, sheet, lambda token: SheetBackend(settings.script_url, lambda: token, settings.job_secret), fetch_rates, tools=tools)
            server = make_server(service, config.APP_ORIGINS, config.API_HOST, config.API_PORT)
            logger.info(f"runner: serving=true host={config.API_HOST} port={config.API_PORT}")
            try:
                server.serve_forever()
            finally:
                server.server_close()
        elif args.mode in ("backup", "check-backup", "restore-database"):
            from datetime import datetime

            from sync.backup import BACKUPS, back_up
            from sync.database_restore import DatabaseRestoreRefused, check, newest
            from sync.database_restore import replace as replace_database

            now = datetime.now()
            try:
                if args.mode == "backup":
                    conn = connect()
                    try:
                        made = back_up(conn, BACKUPS, f"manual-{now:%Y%m%d-%H%M%S}", tools)
                    finally:
                        conn.close()
                    sys.stdout.write("There is nothing to back up yet.\n" if made is None else f"Backed up to jobs/backups/{made.name}.\n")
                else:
                    # A name, never a path: only what this job wrote can be put back.
                    folder = newest(BACKUPS) if not args.backup else BACKUPS / os.path.basename(args.backup)
                    if folder is None:
                        raise DatabaseRestoreRefused("There is no backup that can be put back yet. Make one with make ledger-backup.")
                    if args.mode == "check-backup":
                        said = check(connect_to, tools, folder, now)
                    else:
                        said = replace_database(connect_to, tools, folder, settings.db.connect_database, os.environ.get(DATABASE_SWITCH), args.confirm, now)
                    sys.stdout.write(said + "\n")
            except (DumpFailure, DatabaseRestoreRefused) as error:
                sys.stderr.write(f"runner: {args.mode} failed: {error}\n")
                sys.exit(1)
        elif args.mode == "reset":
            from sync.reset import SWITCH, reset

            pin, secret = secrets
            backend = SheetBackend(settings.script_url, lambda: sign_in(settings.script_url, pin, secret), settings.job_secret)
            try:
                removed = reset(connect, lambda: backend, os.environ.get(SWITCH), args.confirm)
            except BackendError as error:
                # Written to be shown. PostgreSQL was rolled back: both sides are as they were.
                sys.stderr.write(f"runner: reset_failed {error} PostgreSQL was left as it was.\n")
                sys.exit(1)
            for side, counts in removed.items():
                sys.stdout.write(f"{side}: {sum(counts.values())} rows removed from {len(counts)} tables\n")
        elif args.mode == "restore":
            from sync.restore import SWITCH as RESTORE_SWITCH
            from sync.restore import RestoreRefused, restore
            from sync.verify import VerifyFailure

            pin, secret = secrets
            backend = SheetBackend(settings.script_url, lambda: sign_in(settings.script_url, pin, secret), settings.job_secret)
            try:
                restored = restore(connect, lambda: backend, os.environ.get(RESTORE_SWITCH), args.confirm)
            except (BackendError, RestoreRefused) as error:
                # Written to be shown. PostgreSQL is only ever read by a restore.
                sys.stderr.write(f"runner: restore_failed {error}\n")
                sys.exit(1)
            except VerifyFailure as error:
                # The rows are in the sheet, and a balance there is not PostgreSQL's. The sentence can carry a balance: terminal only.
                sys.stderr.write(f"runner: restore_failed The rows were written, but the balances do not agree. {error} Do not use the sheet; run a sync to see the difference.\n")
                sys.exit(1)
            for name, count in restored["written"].items():
                sys.stdout.write(f"{name}: {count} rows written\n")
            for name in restored["skipped"]:
                sys.stdout.write(f"{name}: already restored, left as it was\n")
            sys.stdout.write("Every account balance in the sheet agrees with Postgres. Run a sync now: it should find nothing to copy.\n")
        elif args.mode == "nightly":
            from datetime import datetime
            from functools import cache

            from sync.backup import BACKUPS
            from sync.nightly import nightly

            pin, secret = secrets
            # One sign-in for the run, asked for before anything else.
            session = cache(lambda: sign_in(settings.script_url, pin, secret))
            sources = Sources(connect=connect, sheet=sheet, backend=lambda: SheetBackend(settings.script_url, session, settings.job_secret), rates=fetch_rates, tools=tools)
            if not nightly(sources, session, datetime.now().astimezone(), BACKUPS):
                sys.exit(1)
        else:
            pin, secret = secrets
            backend = SheetBackend(settings.script_url, lambda: sign_in(settings.script_url, pin, secret), settings.job_secret)
            steps = run_sync(Sources(connect=connect, sheet=sheet, backend=lambda: backend, rates=fetch_rates, tools=tools))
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
