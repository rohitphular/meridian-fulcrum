"""older-transactions: every transaction that has left the sheet, for the search over all months.

The rows go into a tab of their own (api/archive-core.gs), which only that search reads; what travels
with the reports is one small row saying how many there are and up to which cut-off, so the sheet's
server can tell a tab that is whole from one an earlier sync wrote. A row names its account, category
and project by id, as the sheet's own rows do, so a name changed today reads the same everywhere. A
payee that was merged away is named by the one it became, and the amounts in the display currency are
worked out here because the rates of those days have left the sheet too.
"""

from __future__ import annotations

from datetime import date
from typing import Any

from sheets.backend import stamp_text
from views.figures import Book, NoRate, amount_text, number, round_money, text_of

ARCHIVE = "older-transactions"
# In the order of ARCHIVE_COLUMNS in api/archive-core.gs.
ARCHIVE_COLUMNS = (
    "id",
    "occurred_at",
    "subcategory_key",
    "from_account_id",
    "from_amount",
    "to_account_id",
    "to_amount",
    "payee_id",
    "project_id",
    "description",
    "split",
    "from_display",
    "to_display",
    "display_currency",
    "created_at",
)


def archive_rows(book: Book, cutoff: date | None, self_key: str, spending: set[str]) -> list[list[str]]:
    """Every transaction before the cut-off, oldest first, as text. `spending` are the subcategories
    whose transactions are for somebody; one with nobody named was for `self_key`."""
    if cutoff is None:
        return []

    def amount(value: Any) -> str:
        return "" if value is None else amount_text(number(value))

    def in_display(row: dict[str, Any], side: str) -> str:
        account = book.account_of.get(row[f"{side}_account_id"] or "")
        if account is None or row[f"{side}_amount"] is None:
            return ""
        try:
            return amount_text(round_money(book.convert(number(row[f"{side}_amount"]), text_of(account["currency_code"]), book.display, row["occurred_at"].date())))
        except NoRate:
            return ""

    def split(row: dict[str, Any]) -> str:
        if text_of(row["subcategory_key"]) not in spending:
            return ""
        parts = book.splits.get(row["id"]) or ([] if self_key == "" else [{"beneficiary_key": self_key, "share_percent": 100.0}])
        return ",".join(f"{part['beneficiary_key']}:{part['share_percent']:g}" for part in parts)

    return [
        [
            row["id"],
            row["at"],
            text_of(row["subcategory_key"]),
            row["from_account_id"] or "",
            amount(row["from_amount"]),
            row["to_account_id"] or "",
            amount(row["to_amount"]),
            book.payee_ids.get(row["payee_id"] or "", row["payee_id"] or ""),
            row["project_id"] or "",
            text_of(row["description"]),
            split(row),
            in_display(row, "from"),
            in_display(row, "to"),
            book.display,
            "" if row["created_at"] is None else stamp_text(row["created_at"]),
        ]
        for row in sorted(book.transactions, key=lambda row: (row["at"], row["id"]))
        if row["occurred_at"] is not None and row["occurred_at"].date() < cutoff
    ]
