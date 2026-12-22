"""Step 6, Reports: work every report out from the full history in PostgreSQL, keep the rows there and
replace the sheet's reports tab with them.

Runs only when every earlier step of the same run has passed, so it comes after the rates backfill: no
figure rests on a rate carried forward over a day the source had a rate for. Every row of a run carries
the same generated_at. The rows are replaced whole on both sides: a period that no longer exists is
gone. PostgreSQL is committed only once the sheet's server has taken the rows, so a failure leaves the
reports of the last run on both sides.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

from py_logging import get_logger

import database.store as store
from reports.build import CARRIED, PAYLOAD_LIMIT, REPORTS, payload_size
from sync.checkpoint import StepFailure
from sync.pull import count_text
from views.figures import DISPLAY_FALLBACK

logger = get_logger(__name__)


def build_reports(conn: Any, today: date) -> list[tuple[str, str, dict[str, Any]]]:
    """Every report's rows as (report_key, period, payload), in the display currency PostgreSQL holds."""
    try:
        with conn.cursor() as cursor:
            display = store.setting(cursor, "display_currency") or DISPLAY_FALLBACK
    finally:
        conn.rollback()
    rows = []
    for key, build in {**REPORTS, **CARRIED}.items():
        for period, payload in build(conn, today, display):
            if payload_size(payload) > PAYLOAD_LIMIT:
                logger.error(f"build_reports: passed=false report_key={key} period={period} reason=payload_too_large")
                raise StepFailure(f"The {key} report for {period} is too large for a sheet cell. Nothing was written; the reports of the last sync stay.")
            rows.append((key, period, payload))
    return rows


def reports(conn: Any, backend: Any, today: date, generated_at: datetime) -> str:
    """Returns the sentence for the step."""
    rows = build_reports(conn, today)
    try:
        with conn.cursor() as cursor:
            store.replace_reports(cursor, generated_at, rows)
        written = backend.write_reports(generated_at, rows)
        if written != len(rows):
            logger.error(f"reports: passed=false sent={len(rows)} written={written}")
            raise StepFailure("The sheet did not take every report row that was sent. Sync again.")
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    logger.info(f"reports: reports={len(REPORTS)} rows={len(rows)} generated_at={generated_at.isoformat(timespec='milliseconds')}")
    return f"{count_text(len(REPORTS), 'report', 'reports')} recomputed from full history and replaced in the sheet"
