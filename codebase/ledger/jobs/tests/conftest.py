"""Shared by every test: a log folder, and the sheet as the real Apps Script files write it.

tests/fixtures/ledger-sheet.json holds the sheet at five moments, each with the balances the sheet's
server reported then. Nothing here touches the network, the real sheet or a configured database.
"""

from __future__ import annotations

import copy
import json
import os
import tempfile
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

os.environ.setdefault("MERIDIAN_LOG_ROOT", str(Path(tempfile.gettempdir()) / "meridian-ledger-jobs-tests"))

_FIXTURE = Path(__file__).parent / "fixtures" / "ledger-sheet.json"


class FakeSheet:
    """Stands in for sheets.client.LedgerSheet: read_tabs() and the spreadsheet's timezone."""

    def __init__(self, grids: dict[str, list[list[Any]]], timezone: str) -> None:
        self.grids = copy.deepcopy(grids)
        self.timezone = timezone
        self.reads = 0

    def read_tabs(self, names: list[str]) -> dict[str, list[list[Any]]]:
        self.reads += 1
        return {name: copy.deepcopy(self.grids.get(name, [])) for name in names}

    def cell(self, tab: str, row_id: str, column: str) -> Any:
        headers = self.grids[tab][0]
        row = next(row for row in self.grids[tab][1:] if row[headers.index("id")] == row_id)
        return row[headers.index(column)]


class SheetFixture:
    """The fixture file: `ids` of the rows the tests name, and the sheet at each named moment."""

    def __init__(self) -> None:
        # Numbers are read the way the real client reads them: never through a float.
        data = json.loads(_FIXTURE.read_text(), parse_float=Decimal)
        self.ids: dict[str, Any] = data["ids"]
        self.timezone: str = data["timezone"]
        self.names: list[str] = list(data["snapshots"])
        self._tabs: dict[str, dict[str, list[list[Any]]]] = {}
        self._balances: dict[str, dict[str, Decimal]] = {}
        tabs: dict[str, list[list[Any]]] = {}
        for name, snapshot in data["snapshots"].items():
            # A snapshot lists only the tabs that changed since the one before.
            tabs = {**tabs, **snapshot["tabs"]}
            self._tabs[name] = tabs
            self._balances[name] = {entry["account_id"]: Decimal(entry["balance"]) for entry in snapshot["balances"]}

    def sheet(self, name: str = "base") -> FakeSheet:
        return FakeSheet(self._tabs[name], self.timezone)

    def balances(self, name: str = "base") -> dict[str, Decimal]:
        return dict(self._balances[name])


@pytest.fixture(scope="session")
def ledger() -> SheetFixture:
    return SheetFixture()
