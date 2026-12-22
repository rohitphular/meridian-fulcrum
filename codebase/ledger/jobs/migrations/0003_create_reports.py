"""Reports: finished figures worked out from the full history, one row per report and period.

`period` is a month (yyyy-MM) or `all`. Every row of one sync carries the same generated_at. The rows are
replaced whole on every sync and written to the sheet's `reports` tab through its server; they are this
job's own output, so they are never pulled back from the sheet.
"""

from typing import Any

_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS reports (
        report_key    TEXT        NOT NULL,
        period        TEXT        NOT NULL,
        generated_at  TIMESTAMPTZ NOT NULL,
        payload       JSONB       NOT NULL,
        CONSTRAINT pk_reports PRIMARY KEY (report_key, period)
    )""",
]


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            for statement in _STATEMENTS:
                cursor.execute(statement)
        client.commit()
    except Exception:
        client.rollback()
        raise
