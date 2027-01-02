"""What the database says of itself: every table says what one of its rows is."""


def test_every_table_and_view_says_what_one_row_is(query):
    said = dict(query("SELECT relname::text, obj_description(oid, 'pg_class') FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v')"))
    assert {name for name, text in said.items() if text is None or not text.startswith("One row is ")} == set()


def test_every_amount_rate_and_percent_says_its_unit_or_has_its_currency_beside_it(query):
    unclear = query(
        """SELECT c.relname || '.' || a.attname FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
           WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.atttypid = 'numeric'::regtype AND a.attnum > 0 AND NOT a.attisdropped
             AND a.attname <> 'sort_order' AND col_description(c.oid, a.attnum) IS NULL
             AND NOT EXISTS (SELECT 1 FROM pg_attribute k WHERE k.attrelid = c.oid AND k.attname = 'currency_code')
           ORDER BY 1"""
    )
    assert unclear == []


def test_a_transaction_says_what_each_kind_of_ref_is(query):
    said = query("SELECT col_description('transactions'::regclass, attnum) FROM pg_attribute WHERE attrelid = 'transactions'::regclass AND attname = 'import_ref'")[0][0]
    assert all(kind in said for kind in ("imp_", "ref_", "app_"))
