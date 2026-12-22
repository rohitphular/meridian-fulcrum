import json
from decimal import Decimal
from types import SimpleNamespace

import pytest

from sheets.backend import BackendError, parse_balances, totp
from sheets.client import LedgerSheet, decode_values, read_tables


def test_numbers_in_a_sheet_answer_are_decoded_as_decimals_never_floats():
    body = '{"valueRanges": [{"values": [["amount"], [54.2], [0.1], [6400], [true], ["text"]]}, {}]}'
    grids = decode_values(body, ["a", "b"])
    assert grids["a"][1:] == [[Decimal("54.2")], [Decimal("0.1")], [6400], [True], ["text"]]
    assert type(grids["a"][1][0]) is Decimal and grids["b"] == []
    with pytest.raises(ValueError, match="sheet_range_count_mismatch"):
        decode_values(body, ["a"])


class _Spreadsheet:
    """The two calls LedgerSheet makes, answered from memory."""

    id = "sheet-id"

    def __init__(self, tabs):
        self.tabs = tabs
        self.requests = []
        self.client = SimpleNamespace(request=self._request)

    def fetch_sheet_metadata(self, params=None):
        return {"properties": {"timeZone": "Asia/Kolkata"}, "sheets": [{"properties": {"title": title}} for title in self.tabs]}

    def _request(self, method, url, params=None):
        self.requests.append((method, url, params))
        return SimpleNamespace(text=json.dumps({"valueRanges": [{"values": self.tabs[name.strip("'")]} for name in params["ranges"]]}))


def _sheet(tabs):
    sheet = LedgerSheet.__new__(LedgerSheet)  # no service account, no network
    sheet._ss = _Spreadsheet(tabs)
    sheet.timezone = "UTC"
    return sheet


def test_tabs_are_read_in_one_unformatted_request_and_a_missing_tab_is_empty():
    sheet = _sheet({"settings": [["key", "value"], ["a", 1.5]], "old_rates": [["x"]]})
    grids = sheet.read_tabs(["settings", "budgets"])
    assert grids == {"settings": [["key", "value"], ["a", Decimal("1.5")]], "budgets": []}
    assert sheet.timezone == "Asia/Kolkata"
    [(method, url, params)] = sheet._ss.requests
    assert (method, url) == ("get", "https://sheets.googleapis.com/v4/spreadsheets/sheet-id/values:batchGet")
    assert params == {"ranges": ["'settings'"], "majorDimension": "ROWS", "valueRenderOption": "UNFORMATTED_VALUE", "dateTimeRenderOption": "SERIAL_NUMBER"}


def test_a_sheet_with_no_ledger_tabs_yet_reads_as_empty_without_asking_for_values():
    sheet = _sheet({"Sheet1": [[]]})
    tables = read_tables(sheet)
    assert all(rows == [] for rows in tables.values()) and len(tables) == 16
    assert sheet._ss.requests == []


def test_a_read_only_sheet_refuses_a_write():
    sheet = _sheet({})
    sheet._is_readonly = True
    with pytest.raises(RuntimeError):
        sheet.write_range("settings", 2, 1, ["a"])


def test_the_authenticator_code_matches_the_published_test_values():
    # RFC 6238, appendix B: the ASCII secret 12345678901234567890 in base32.
    secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
    assert totp(secret, at=59) == "287082"
    assert totp(secret, at=1111111109) == "081804"
    assert totp("gezd gnbv gy3t qojq gezd gnbv gy3t qojq", at=1234567890) == "005924"


def test_balances_arrive_as_exact_decimal_text_and_anything_else_is_refused():
    account = "00000000-0000-4000-8000-000000000001"
    assert parse_balances({"balances": [{"account_id": account, "balance": "-463.20"}]}) == {account: Decimal("-463.20")}
    for bad in (
        {},
        {"balances": [{"account_id": account, "balance": 12.5}]},
        {"balances": [{"account_id": "not-an-id", "balance": "1.00"}]},
        {"balances": [{"account_id": account, "balance": "abc"}]},
    ):
        with pytest.raises(BackendError):
            parse_balances(bad)
