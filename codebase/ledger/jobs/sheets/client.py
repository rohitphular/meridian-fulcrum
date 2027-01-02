"""The Google Sheet, through a service account. All Sheets access is in this folder.

Reads are one batched request for every tab asked for, unformatted, with numbers decoded straight to
Decimal: an amount never passes through a float. A tab that does not exist yet reads as empty, because
the app creates each tab the first time it is needed.
"""

from __future__ import annotations

import json
from decimal import Decimal
from typing import Any

from gspread.urls import SPREADSHEET_VALUES_BATCH_URL
from gspread.utils import absolute_range_name
from py_google_workspace.gsheets import SheetsClient
from py_logging import get_logger

from database.tables import TABLES
from sheets.check import problems_text
from sheets.rows import Row, SheetRowError, Tables, read_tab

logger = get_logger(__name__)

Grid = list[list[Any]]


def decode_values(text: str, names: list[str]) -> dict[str, Grid]:
    """A values:batchGet response body as one grid per tab asked for, numbers as Decimal."""
    ranges = json.loads(text, parse_float=Decimal).get("valueRanges", [])
    if len(ranges) != len(names):
        raise ValueError("sheet_range_count_mismatch")
    return {name: cells.get("values", []) for name, cells in zip(names, ranges, strict=True)}


class LedgerSheet(SheetsClient):
    """Read a tab as rows; write a range. Read-only unless `writable` is asked for."""

    def __init__(self, service_account_file: str, spreadsheet_id: str, writable: bool = False) -> None:
        super().__init__(service_account_file, spreadsheet_id, is_readonly=not writable)
        # The spreadsheet's own timezone, known after the first read: a date cell is in it.
        self.timezone = "UTC"

    def read_tabs(self, names: list[str]) -> dict[str, Grid]:
        """Every cell of each named tab, header row first. A tab that is not there is an empty grid."""
        metadata = self._with_retry(lambda: self._ss.fetch_sheet_metadata(params={"fields": "properties.timeZone,sheets.properties.title"}))
        self.timezone = metadata["properties"]["timeZone"]
        titles = {sheet["properties"]["title"] for sheet in metadata["sheets"]}
        present = [name for name in names if name in titles]
        grids: dict[str, Grid] = {name: [] for name in names}
        if present:
            params = {"ranges": [absolute_range_name(name) for name in present], "majorDimension": "ROWS", "valueRenderOption": "UNFORMATTED_VALUE", "dateTimeRenderOption": "SERIAL_NUMBER"}
            response = self._with_retry(lambda: self._ss.client.request("get", SPREADSHEET_VALUES_BATCH_URL % self._ss.id, params=params))
            grids.update(decode_values(response.text, present))
        logger.info(f"read_tabs: asked={len(names)} present={len(present)} rows={sum(max(len(grid) - 1, 0) for grid in grids.values())}")
        return grids

    def write_range(self, tab: str, row: int, column: int, values: list[Any]) -> None:
        """Write one row of cells starting at (row, column), both 1-based. Needs `writable`."""
        self.batch_update_rows(tab, [(row, column, values)])


def read_tables(sheet: Any) -> Tables:
    """Every synced tab as typed rows. `sheet` is anything with read_tabs() and a timezone. When any cell
    cannot be read, all of them are named at once: they are put right together, not one sync at a time."""
    grids = sheet.read_tabs(list(TABLES))
    rows: dict[str, list[Row]] = {}
    numbers: dict[str, list[int]] = {}
    problems: list[str] = []
    for table in TABLES:
        rows[table], numbers[table], found = read_tab(table, grids.get(table, []), sheet.timezone)
        problems += found
    if problems:
        for problem in problems:
            logger.error(f"read_tables: {problem.replace(':', ' problem=', 1)}")
        raise SheetRowError(problems_text(problems))
    return Tables(rows, numbers)
