"""What `transactions.import_ref` holds, said again: since 1.19 a transaction added in the app has a Ref too."""

from typing import Any

SAID = (
    "What marks the line of a file it came from, so that no line is imported twice: imp_ and a hash of the line, or ref_ and the Ref typed in the file. "
    "app_ and a Ref (app_a2701-001): added in the app, which gave it that Ref. Empty: added in the app before 1.19."
)


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            cursor.execute("COMMENT ON COLUMN transactions.import_ref IS %s", (SAID,))
        client.commit()
    except Exception:
        client.rollback()
        raise
