"""Each name in one place (backlog 69).

The name of a category stood on each of its subcategories, and so did the names of kinds, account types and
account groups: two rows could call one category two things. Each is a row of its own list now, and the rows
under it hold its key. A subcategory keeps its kind, for the rule on necessity, and the two are looked up
together, so it is always the kind of its category. The groups of accounts a category names are real links.

The new rows are made from the old ones here, and then the repeated columns go. An id is made from the key,
as splitLists_ in api/lookups-parents.gs makes it in the sheet, so both stores hold the same row.
"""

from typing import Any

_SYNCED = """
        id          UUID         NOT NULL,
        created_at  TIMESTAMPTZ  NOT NULL,
        updated_at  TIMESTAMPTZ  NOT NULL,
        deleted_at  TIMESTAMPTZ  NULL"""


def _list(table: str, key: str, columns: str, more: str = "") -> str:
    return f"""CREATE TABLE IF NOT EXISTS {table} (
        {key} TEXT NOT NULL,
        {columns},{_SYNCED},
        CONSTRAINT pk_{table} PRIMARY KEY (id),
        CONSTRAINT uq_{table}_{key} UNIQUE ({key}){more}
    )"""


_TABLES = [
    _list("account_type_groups", "type_key", "type_value TEXT NOT NULL"),
    _list("scopes", "scope_key", "scope_value TEXT NOT NULL"),
    _list("category_kinds", "kind_key", "kind_value TEXT NOT NULL", ", CONSTRAINT ck_category_kinds_kind_known CHECK (kind_key IN ('income', 'spending', 'transfer', 'adjustment'))"),
    _list(
        "category_groups",
        "category_key",
        "category_value TEXT NOT NULL, kind_key TEXT NOT NULL, icon TEXT NULL",
        """, CONSTRAINT uq_category_groups_category_key_kind_key UNIQUE (category_key, kind_key),
        CONSTRAINT fk_category_groups_kind FOREIGN KEY (kind_key) REFERENCES category_kinds (kind_key) DEFERRABLE INITIALLY DEFERRED""",
    ),
]


def _move(source: str, target: str, key: str, columns: str) -> str:
    """One row per key: what its first live row says, made when the first of them was and changed when the last was."""
    return f"""INSERT INTO {target} ({key}, {columns}, id, created_at, updated_at, deleted_at)
        SELECT DISTINCT ON ({key}) {key}, {columns}, md5('{target}:' || {key})::uuid,
               min(created_at) OVER (PARTITION BY {key}), max(updated_at) OVER (PARTITION BY {key}), NULL
        FROM {source} ORDER BY {key}, (deleted_at IS NOT NULL), created_at, id"""


_MOVES = [
    _move("account_types", "account_type_groups", "type_key", "type_value"),
    _move("account_scopes", "scopes", "scope_key", "scope_value"),
    _move("categories", "category_kinds", "kind_key", "kind_value"),
    _move("categories", "category_groups", "category_key", "category_value, kind_key, icon"),
    "ALTER TABLE account_types DROP COLUMN type_value",
    "ALTER TABLE account_scopes DROP COLUMN scope_value",
    "ALTER TABLE categories DROP COLUMN kind_value, DROP COLUMN category_value, DROP COLUMN icon",
]

_LINKS = [
    ("account_types", "type", "type_key", "account_type_groups (type_key)"),
    ("account_scopes", "scope", "scope_key", "scopes (scope_key)"),
    ("categories", "category", "category_key, kind_key", "category_groups (category_key, kind_key)"),
    ("categories", "from_scope", "from_scope_key", "scopes (scope_key)"),
    ("categories", "to_scope", "to_scope_key", "scopes (scope_key)"),
]


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
            for statement in _TABLES:
                cursor.execute(statement)
            cursor.execute("SELECT count(*) FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'categories' AND column_name = 'category_value'")
            if cursor.fetchone()[0] == 1:
                for statement in _MOVES:
                    cursor.execute(statement)
            for table, name, columns, target in _LINKS:
                cursor.execute(f"ALTER TABLE {table} DROP CONSTRAINT IF EXISTS fk_{table}_{name}")
                cursor.execute(f"ALTER TABLE {table} ADD CONSTRAINT fk_{table}_{name} FOREIGN KEY ({columns}) REFERENCES {target} DEFERRABLE INITIALLY DEFERRED")
        client.commit()
    except Exception:
        client.rollback()
        raise
