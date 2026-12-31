"""Stand-ins the tests share: the sheet's server when only its balances matter, and a rates source that
has nothing. No test reaches the internet, the real sheet or the real backend."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any


class FakeBackend:
    """Stands in for sheets.backend.SheetBackend where a test only needs the balances: it records what
    it was asked to write and changes nothing."""

    def __init__(self, balances: Callable[[], dict[str, Decimal]]) -> None:
        self._balances = balances
        self.calls: list[tuple[str, Any]] = []

    def check_reset(self) -> tuple[str, str]:
        return "", ""

    def check_balances(self) -> dict[str, Decimal]:
        return self._balances()

    def write_rates(self, sets: dict[date, dict[str, Decimal]]) -> list[date]:
        self.calls.append(("write_rates", sets))
        return []

    def write_checkpoints(self, checkpoint_on: date, balances: dict[str, Decimal]) -> None:
        self.calls.append(("write_checkpoints", checkpoint_on))

    def prune_before(self, cutoff: date, proven: dict[str, Any]) -> dict[str, int]:
        self.calls.append(("prune_before", cutoff))
        return {}

    def write_reports(self, generated_at: datetime, rows: list[tuple[str, str, dict[str, Any]]]) -> int:
        self.calls.append(("write_reports", (generated_at, rows)))
        return len(rows)

    def write_archive(self, rows: list[list[str]]) -> int:
        self.calls.append(("write_archive", len(rows)))
        return len(rows)


def no_rates(first: date, last: date, codes: list[str]) -> dict[date, dict[str, Decimal]]:
    """A rates source that has nothing: no test reaches the internet."""
    return {}


# The fixture's accounts are tracked from 24 July 2026. On this day the cut-off is 1 July: nothing is
# before it, so a run over the fixture writes no checkpoint and prunes nothing.
BEFORE_ANY_CUTOFF = datetime(2026, 10, 20, 12, 0, tzinfo=UTC)


def plain_sources(connect: Callable[[], Any], sheet: Callable[[], Any], balances: Callable[[], dict[str, Decimal]]) -> Any:
    """Sources for a run that only pulls and verifies the fixture."""
    from sync.run import Sources

    backend = FakeBackend(balances)
    return Sources(connect=connect, sheet=sheet, backend=lambda: backend, rates=no_rates, now=lambda: BEFORE_ANY_CUTOFF)


class FakeRates:
    """A rates source that has whole sets for the days it is given, and counts what it was asked."""

    def __init__(self, sets: dict[date, dict[str, Decimal]]) -> None:
        self.sets = sets
        self.calls: list[tuple[date, date, list[str]]] = []

    def __call__(self, first: date, last: date, codes: list[str]) -> dict[date, dict[str, Decimal]]:
        self.calls.append((first, last, list(codes)))
        return {day: dict(rates) for day, rates in self.sets.items() if first <= day <= last}
