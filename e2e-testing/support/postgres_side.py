"""The database's side of the release test: what PostgreSQL holds, and, for the made-up copy, a sync into it.

python postgres_side.py look               the real database, read only: one line of JSON (settings from the environment)
python postgres_side.py copy <exec> <door> a database of its own, made here and removed at the end. Reads one word a line:
                                      `sync` runs the real sync against the copy, `look` says what the database holds

Run from codebase/ledger/jobs with that folder's Python. Prints figures of the test's own made-up book, never a secret.
"""

from __future__ import annotations

import json
import sys
import tempfile
import urllib.request
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

JOBS = Path(__file__).resolve().parents[2] / "codebase" / "ledger" / "jobs"
sys.path.insert(0, str(JOBS))

DATA = ("accounts", "projects", "payees", "transactions", "transaction_beneficiaries", "recurring_transactions", "recurring_skips", "recurring_exclusions", "budgets", "goals", "owed", "owed_repayments", "account_valuations", "reconciliations")


def look(connection: Any, now: datetime) -> dict[str, Any]:
    """Live rows of each table, every account's balance by its name, and Home of last month as PostgreSQL works it out."""
    import database.store as store
    from core.window import today_in
    from views.figures import load
    from views.screens import home_view

    try:
        with connection.cursor() as cursor:
            counts = store.row_counts(cursor, live_only=True)
            names = store.account_names(cursor)
            balances = {names.get(key, key): f"{value:.2f}" for key, value in store.balances(cursor).items()}
            today = today_in(store.setting(cursor, "home_timezone"), now)
            last = today.replace(day=1) - timedelta(days=1)
            home = home_view(load(cursor, today), f"{last:%Y-%m}") if counts["accounts"] > 0 else None
            return {"rows": {table: counts[table] for table in DATA}, "balances": balances, "months": store.months(cursor), "home": json.dumps(home, default=str, ensure_ascii=False)}
    finally:
        connection.rollback()
        connection.close()


def say(answer: Any) -> None:
    sys.stdout.write("ANSWER " + json.dumps(answer) + "\n")
    sys.stdout.flush()


def real() -> None:
    from py_db_migrate.adapters.postgres import get_client

    import core.config as config

    say(look(get_client(config.load().db), datetime.now(UTC)))


def copy(script_url: str, door: str) -> None:
    from sheets.backend import SheetBackend
    from sync.run import Sources, run_sync
    from tests.integration.conftest import _LiveSheet, database, postgres_cluster

    def ask(path: str) -> dict[str, Any]:
        with urllib.request.urlopen(door + path, timeout=30) as response:
            return json.loads(response.read().decode("utf-8"))

    def now() -> datetime:
        return datetime.fromisoformat(ask("/clock")["now"])

    def rates(first: date, last: date, codes: list[str]) -> dict[date, dict[str, Decimal]]:
        # A whole set for every day asked for, as the real source would find: a gram of gold in each currency.
        price = {"GBP": Decimal("91.50"), "INR": Decimal("10792.43")}
        return {first + timedelta(days=n): {code: price[code] for code in codes if code in price} for n in range((last - first).days + 1)}

    cluster = postgres_cluster.__wrapped__()
    with tempfile.TemporaryDirectory(prefix="ledger-release-") as backups:
        try:
            with database(next(cluster)) as connect:
                say({"ready": True})
                for line in sys.stdin:
                    if line.strip() == "sync":
                        backend = SheetBackend(script_url, lambda: ask("/session")["token"], ask("/session")["secret"])
                        steps = run_sync(Sources(connect=connect, sheet=lambda: _LiveSheet(door), backend=lambda: backend, rates=rates, now=now, backups=Path(backups)))
                        say([{"name": step["name"], "text": step["text"], "done": step["status"] == "done"} for step in steps])
                    elif line.strip() == "look":
                        say(look(connect(), now()))
        finally:
            next(cluster, None)


if __name__ == "__main__":
    if sys.argv[1:] == ["look"]:
        real()
    else:
        copy(*sys.argv[2:4])
