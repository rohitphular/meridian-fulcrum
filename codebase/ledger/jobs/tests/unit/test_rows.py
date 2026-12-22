from datetime import UTC, date, datetime, timedelta, timezone
from decimal import Decimal

import pytest

from database.tables import TABLES, columns
from sheets.rows import SheetRowError, changed_since, live, parse_boolean, parse_cell, parse_decimal, parse_fixed, parse_tab, parse_utc, parse_wall_time


def test_typed_and_plain_amounts_become_the_same_exact_decimal():
    assert parse_fixed("1,234.50", "money") == Decimal("1234.50")
    assert parse_fixed(1234.5, "money") == Decimal("1234.50")
    assert parse_fixed(Decimal("1234.5"), "money") == Decimal("1234.50")
    assert str(parse_fixed(1234.5, "money")) == "1234.50"
    assert str(parse_fixed(6400, "money")) == "6400.00"
    assert parse_fixed("\u2212463.20", "money") == Decimal("-463.20")


def test_an_amount_never_picks_up_a_floats_error():
    # 0.1 + 0.2 as a float is 0.30000000000000004; three amounts read as decimals add up exactly.
    assert parse_fixed(0.1, "money") + parse_fixed(0.2, "money") == Decimal("0.30")
    assert isinstance(parse_fixed(54.2, "money"), Decimal)


def test_an_amount_with_more_places_than_its_column_is_refused_not_rounded():
    with pytest.raises(ValueError):
        parse_fixed("12.345", "money")
    assert parse_fixed(Decimal("8210.40123456"), "rate") == Decimal("8210.40123456")
    with pytest.raises(ValueError):
        parse_fixed("1.123456789", "rate")


def test_an_empty_cell_is_none_for_every_kind_of_column():
    for kind in ("uuid", "text", "money", "rate", "number", "date", "utc", "wall", "boolean"):
        assert parse_cell("", kind, "Europe/London") is None
        assert parse_cell(None, kind, "Europe/London") is None
        assert parse_cell("   ", kind, "Europe/London") is None


def test_true_and_false_become_booleans_whether_ticked_or_typed():
    assert parse_boolean(True) is True
    assert parse_boolean(False) is False
    assert parse_boolean("TRUE") is True
    assert parse_boolean("false") is False
    with pytest.raises(ValueError):
        parse_boolean("yes")
    # True is not the number 1.
    with pytest.raises(ValueError):
        parse_decimal(True)


def test_text_that_is_not_a_plain_number_is_refused_as_an_amount():
    for bad in ("1e5", "=1+1", "12.", "abc", "1.2.3"):
        with pytest.raises(ValueError):
            parse_decimal(bad)


def test_a_timestamp_is_stored_and_compared_in_utc():
    stamp = parse_utc("2026-11-19T12:00:11.000Z", "Europe/London")
    assert stamp == datetime(2026, 11, 19, 12, 0, 11, tzinfo=UTC)
    assert stamp.utcoffset() == timedelta(0)
    # The same instant written with another offset is the same value, and is held in UTC.
    other = parse_utc("2026-11-19T17:30:11+05:30", "Europe/London")
    assert other == stamp and other.tzinfo is UTC
    assert parse_utc("2026-11-19T12:00:11.001Z", "Europe/London") > stamp
    with pytest.raises(ValueError):
        parse_utc("2026-11-19T12:00:11", "Europe/London")


def test_a_cell_sheets_turned_into_a_date_is_read_in_the_spreadsheets_timezone():
    # 46211 is 8 July 2026; .5 is noon. London is an hour ahead of UTC in July.
    assert parse_cell(46211, "date", "Europe/London") == date(2026, 7, 8)
    assert parse_cell(Decimal("46211.5"), "wall", "Europe/London") == datetime(2026, 7, 8, 12, 0)
    assert parse_utc(Decimal("46211.5"), "Europe/London") == datetime(2026, 7, 8, 11, 0, tzinfo=UTC)


def test_a_local_date_time_keeps_its_wall_time_and_has_no_timezone():
    assert parse_wall_time("2026-11-01T09:00:00") == datetime(2026, 11, 1, 9, 0)
    assert parse_wall_time("2026-11-01T09:00:00").tzinfo is None
    with pytest.raises(ValueError):
        parse_wall_time("2026-11-01T09:00:00Z")


def test_text_columns_keep_what_was_typed_even_when_sheets_made_it_a_number():
    assert parse_cell(105, "text", "UTC") == "105"
    assert parse_cell(Decimal("105.5"), "text", "UTC") == "105.5"
    assert parse_cell("=not a formula", "text", "UTC") == "=not a formula"


def _grid(*rows):
    return [["key", "value", "id", "created_at", "updated_at", "deleted_at"], *rows]


def test_only_rows_changed_after_the_cursor_are_selected():
    grid = _grid(
        ["a", "1", "00000000-0000-4000-8000-000000000001", "2026-11-19T12:00:00.000Z", "2026-11-19T12:00:00.000Z", ""],
        ["b", "2", "00000000-0000-4000-8000-000000000002", "2026-11-19T12:00:00.000Z", "2026-11-19T12:00:05.000Z", ""],
        ["c", "3", "00000000-0000-4000-8000-000000000003", "2026-11-19T12:00:00.000Z", "2026-11-19T12:00:05.001Z", "2026-11-19T12:00:05.001Z"],
    )
    rows = parse_tab("settings", grid, "Europe/London")
    cursor = datetime(2026, 11, 19, 12, 0, 5, tzinfo=UTC)
    assert [row["key"] for row in changed_since(rows, cursor)] == ["c"]
    assert [row["key"] for row in changed_since(rows, None)] == ["a", "b", "c"]
    assert changed_since(rows, datetime(2026, 11, 19, 12, 0, 5, 1000, tzinfo=UTC)) == []
    # A cursor held in another offset selects the same rows.
    assert [row["key"] for row in changed_since(rows, cursor.astimezone(timezone(timedelta(hours=5, minutes=30))))] == ["c"]
    assert [row["key"] for row in live(rows)] == ["a", "b"]


def test_a_tab_is_read_by_header_name_and_empty_rows_are_skipped():
    grid = [["id", "extra", "value", "updated_at", "key"], ["00000000-0000-4000-8000-000000000001", "ignored", 7, "2026-11-19T12:00:00.000Z", "k"], ["", "", "", "", ""], []]
    rows = parse_tab("settings", grid, "UTC")
    assert rows == [{"key": "k", "value": "7", "id": "00000000-0000-4000-8000-000000000001", "created_at": None, "updated_at": datetime(2026, 11, 19, 12, tzinfo=UTC), "deleted_at": None}]
    assert parse_tab("settings", [], "UTC") == []
    assert parse_tab("settings", [["key", "value"]], "UTC") == []


def test_a_cell_that_does_not_fit_names_the_tab_row_and_column_but_never_the_value():
    grid = _grid(["a", "1", "00000000-0000-4000-8000-000000000001", "2026-11-19T12:00:00.000Z", "not-a-time-4411", ""])
    with pytest.raises(SheetRowError) as raised:
        parse_tab("settings", grid, "UTC")
    assert str(raised.value) == "settings row 2: updated_at is not a date-time with its UTC offset"
    assert "4411" not in str(raised.value)


def test_a_row_without_an_id_or_updated_at_or_with_a_repeated_id_is_refused():
    with pytest.raises(SheetRowError, match="settings row 2: id is empty"):
        parse_tab("settings", _grid(["a", "1", "", "", "2026-11-19T12:00:00.000Z", ""]), "UTC")
    with pytest.raises(SheetRowError, match="settings row 2: updated_at is empty"):
        parse_tab("settings", _grid(["a", "1", "00000000-0000-4000-8000-000000000001", "", "", ""]), "UTC")
    row = ["a", "1", "00000000-0000-4000-8000-000000000001", "", "2026-11-19T12:00:00.000Z", ""]
    with pytest.raises(SheetRowError, match="settings row 3: id is used by an earlier row"):
        parse_tab("settings", _grid(row, row), "UTC")


def test_every_tab_the_backend_writes_has_exactly_the_columns_the_job_expects(ledger):
    sheet = ledger.sheet("merged")
    grids = sheet.read_tabs(list(TABLES))
    assert set(sheet.grids) == set(TABLES)
    for table in TABLES:
        assert sorted(grids[table][0]) == sorted(columns(table)), table


def test_the_whole_fixture_parses_with_exact_types(ledger):
    sheet = ledger.sheet("base")
    grids = sheet.read_tabs(list(TABLES))
    transactions = {row["id"]: row for row in parse_tab("transactions", grids["transactions"], sheet.timezone)}
    transfer = transactions[ledger.ids["tx"]["transfer"]]
    assert (transfer["from_amount"], transfer["to_amount"]) == (Decimal("500.00"), Decimal("52750.55"))
    assert transfer["occurred_at"] == datetime(2026, 11, 6, 10, 0) and transfer["payee_id"] is None and transfer["description"] is None
    assert transactions[ledger.ids["tx"]["dinner"]]["description"] == "=not a formula"
    accounts = {row["id"]: row for row in parse_tab("accounts", grids["accounts"], sheet.timezone)}
    assert accounts[ledger.ids["bank"]]["is_active"] is True and accounts[ledger.ids["bank"]]["opening_balance"] == Decimal("1234.50")
    rates = parse_tab("exchange_rates", grids["exchange_rates"], sheet.timezone)
    assert Decimal("8210.40123456") in [row["rate"] for row in rates] and rates[0]["rate_on"] == date(2026, 7, 1)
    beneficiaries = {row["beneficiary_key"]: row for row in parse_tab("beneficiaries", grids["beneficiaries"], sheet.timezone)}
    assert (beneficiaries["rohit"]["is_dependent"], beneficiaries["rohit"]["is_household"], beneficiaries["reena"]["is_dependent"]) == (False, True, None)
