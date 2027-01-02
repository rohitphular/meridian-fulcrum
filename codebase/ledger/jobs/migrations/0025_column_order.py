"""Every synced table with its columns in the order they are read in, the same as its tab in the sheet.

The id first; then what the row belongs to or is called; its main facts, days, links and notes; then the order
of a list and whether it is in use, and what marks a repeated save; its three times last. PostgreSQL cannot move
a column, so each table is made again beside the old one and its rows go across, in one transaction: any
difference in the rows, the rules or the indexes stops it with nothing changed. The order is written out here,
not read from database/tables.py, so that a later change there never changes what this migration did.
"""

from typing import Any

ORDER = {
    "account_type_groups": "type_key type_value",
    "scopes": "scope_key scope_value",
    "category_kinds": "kind_key kind_value",
    "category_groups": "kind_key category_key category_value icon",
    "account_types": "type_key subtype_key subtype_value icon sort_order is_active",
    "account_scopes": "scope_key subtype_key",
    "categories": "kind_key category_key subcategory_key subcategory_value description necessity from_scope_key to_scope_key sort_order is_active",
    "currencies": "currency_code currency_value symbol decimals is_active",
    "beneficiaries": "beneficiary_key beneficiary_value relationship_key birth_year is_dependent is_household notes sort_order is_active",
    "exchange_rates": "rate_on currency_code rate source",
    "settings": "key value",
    "projects": "name type_key starts_on ends_on closed_on notes request_id",
    "accounts": "name institution subtype_key currency_code ownership_percent opening_balance tracking_from opened_on closed_on project_id notes is_active",
    "account_terms": "account_id valid_from valid_until rate_type interest_rate credit_limit statement_day original_principal term_months end_on linked_account_id",
    "account_valuations": "account_id valued_on value note",
    "account_checkpoints": "account_id checkpoint_on balance",
    "reconciliations": "account_id statement_date statement_balance currency_code request_id",
    "goals": "name kind account_id currency_code start_amount target_amount target_on closed_on outcome request_id",
    "payees": "name payee_type_key channel area city country beneficiary_key linked_account_id project_id merged_into_id notes is_active",
    "recurring_transactions": "name subcategory_key payee_id amount from_account_id to_account_id frequency day_of_week day_of_month month_of_year"
    " start_on end_on recorded_on project_id notes is_active request_id",
    "recurring_skips": "recurring_id skipped_on",
    "recurring_exclusions": "recurring_id transaction_id",
    "budgets": "subcategory_key start_month end_month amount currency_code notes",
    "transactions": "occurred_at timezone subcategory_key payee_id description from_account_id from_amount to_account_id to_amount project_id recurring_id area city country import_ref request_id",
    "transaction_beneficiaries": "transaction_id beneficiary_key share_percent",
    "owed": "person reason amount currency_code owed_on transaction_id request_id",
    "owed_repayments": "owed_id repaid_on amount request_id",
}
COLUMNS = {table: ["id", *names.split(), "created_at", "updated_at", "deleted_at"] for table, names in ORDER.items()}
VIEW = "live_transaction_beneficiaries"


def _all(cursor: Any, statement: str, *values: Any) -> list[tuple[Any, ...]]:
    cursor.execute(statement, values)
    return cursor.fetchall()


def _columns(cursor: Any, table: str) -> dict[str, tuple[str, bool, str | None]]:
    """Each column in its place: its type, whether it may not be empty, its default."""
    found = _all(
        cursor,
        """SELECT a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid)
           FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
           WHERE a.attrelid = %s::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum""",
        table,
    )
    return {name: (kind, required, default) for name, kind, required, default in found}


def _rules(cursor: Any) -> list[tuple[Any, ...]]:
    return _all(
        cursor,
        """SELECT conrelid::regclass::text, conname::text, contype::text, pg_get_constraintdef(oid) FROM pg_constraint
           WHERE connamespace = 'public'::regnamespace AND contype IN ('p', 'u', 'c', 'x', 'f') ORDER BY 1, 2""",
    )


def _indexes(cursor: Any) -> list[tuple[Any, ...]]:
    return _all(
        cursor,
        """SELECT i.indexrelid::regclass::text, pg_get_indexdef(i.indexrelid), i.indrelid::regclass::text,
                  EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid AND k.contype IN ('p', 'u', 'x'))
           FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relnamespace = 'public'::regnamespace ORDER BY 1""",
    )


def _comments(cursor: Any) -> list[tuple[Any, ...]]:
    return _all(
        cursor,
        """SELECT c.relname::text, a.attname::text, d.description FROM pg_description d
           JOIN pg_class c ON c.oid = d.objoid AND d.classoid = 'pg_class'::regclass AND c.relkind IN ('r', 'v')
           LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.objsubid AND d.objsubid > 0
           WHERE c.relnamespace = 'public'::regnamespace ORDER BY 1, 2 NULLS FIRST""",
    )


def _rows(cursor: Any, table: str) -> tuple[Any, ...]:
    """How many rows, and one mark made from every value of every one of them, whatever the order of the columns."""
    return _all(cursor, f"SELECT count(*), md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' ORDER BY t.id), '')) FROM {table} t")[0]


def _move(cursor: Any) -> None:
    now = {table: _columns(cursor, table) for table in COLUMNS}
    for table, names in COLUMNS.items():
        if set(now[table]) != set(names):
            raise RuntimeError(f"{table} does not have the columns this migration knows: {sorted(set(now[table]) ^ set(names))}")
    todo = [table for table, names in COLUMNS.items() if list(now[table]) != names]
    for table in todo:
        if _all(cursor, "SELECT 1 FROM pg_trigger WHERE tgrelid = %s::regclass AND NOT tgisinternal", table):
            raise RuntimeError(f"{table} has a trigger this migration would lose")
    rules, indexes, comments = _rules(cursor), _indexes(cursor), _comments(cursor)
    rows = {table: _rows(cursor, table) for table in COLUMNS}

    # A check left for the end of the transaction is made now: no table may have one waiting when it is changed.
    cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
    view = _all(cursor, "SELECT pg_get_viewdef(%s::regclass)", VIEW)[0][0]
    cursor.execute(f"DROP VIEW {VIEW}")
    moved_rules = [rule for rule in rules if rule[0] in todo]
    links = [rule for rule in rules if rule[2] == "f"]
    for table, name, _, _ in links:
        cursor.execute(f'ALTER TABLE {table} DROP CONSTRAINT "{name}"')
    for table in todo:
        parts = []
        for name in COLUMNS[table]:
            kind, required, default = now[table][name]
            parts.append(f"{name} {kind}" + (f" DEFAULT {default}" if default is not None else "") + (" NOT NULL" if required else ""))
        names = ", ".join(COLUMNS[table])
        cursor.execute(f"ALTER TABLE {table} RENAME TO {table}_before")
        cursor.execute(f"CREATE TABLE {table} ({', '.join(parts)})")
        cursor.execute(f"INSERT INTO {table} ({names}) SELECT {names} FROM {table}_before")
        cursor.execute(f"DROP TABLE {table}_before")
    for kind in "pucx":
        for table, name, this, text in moved_rules:
            if this == kind:
                cursor.execute(f'ALTER TABLE {table} ADD CONSTRAINT "{name}" {text}')
    for table, name, _, text in links:
        cursor.execute(f'ALTER TABLE {table} ADD CONSTRAINT "{name}" {text}')
    for _, text, table, ruled in indexes:
        if table in todo and not ruled:
            cursor.execute(text)
    # As migration 0022 made it: its columns already stand in this order.
    cursor.execute(f"CREATE VIEW {VIEW} WITH (security_invoker = true) AS {view}")
    for table, column, text in comments:
        if table in todo or table == VIEW:
            target = f"COLUMN {table}.{column}" if column is not None else f"{'VIEW' if table == VIEW else 'TABLE'} {table}"
            cursor.execute(f"COMMENT ON {target} IS %s", (text,))
    cursor.execute("SELECT give_ledger_rights()")

    after = {table: _columns(cursor, table) for table in COLUMNS}
    same = {
        "columns": all(list(after[table]) == COLUMNS[table] and after[table] == now[table] for table in COLUMNS),
        "rules": _rules(cursor) == rules,
        "indexes": _indexes(cursor) == indexes,
        "descriptions": _comments(cursor) == comments,
        "view": _all(cursor, "SELECT pg_get_viewdef(%s::regclass)", VIEW)[0][0] == view,
        "rows": {table: _rows(cursor, table) for table in COLUMNS} == rows,
    }
    if not all(same.values()):
        raise RuntimeError("the tables are not what they were: " + ", ".join(name for name, fine in same.items() if not fine))
    for table in todo:
        cursor.execute(f"ANALYZE {table}")


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            _move(cursor)
        client.commit()
    except Exception:
        client.rollback()
        raise
