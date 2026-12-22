"""Every Ledger table: the same names and columns as the sheet's tabs, plus sync_state.

Foreign keys are DEFERRABLE INITIALLY DEFERRED, so one sync transaction can load the tables in any order.
Nothing is ever deleted here: a row removed in the app arrives with deleted_at set. A key that the app
keeps unique among rows that are not deleted has a partial unique index (WHERE deleted_at IS NULL).
occurred_at and tracking_from are local date-times that travel with a timezone, so they are stored
without one; every other *_at column is an instant in UTC.
"""

from typing import Any

_SYNC = """
    id          UUID        NOT NULL,
    created_at  TIMESTAMPTZ NULL,
    updated_at  TIMESTAMPTZ NOT NULL,
    deleted_at  TIMESTAMPTZ NULL"""

_TABLES = [
    f"""
    CREATE TABLE IF NOT EXISTS account_types (
        type_key       TEXT    NULL,
        type_value     TEXT    NULL,
        subtype_key    TEXT    NULL,
        subtype_value  TEXT    NULL,
        sort_order     NUMERIC NULL,
        is_active      BOOLEAN NULL,
        icon           TEXT    NULL,{_SYNC},
        CONSTRAINT pk_account_types PRIMARY KEY (id),
        CONSTRAINT uq_account_types_subtype_key UNIQUE (subtype_key)
    )""",
    f"""
    CREATE TABLE IF NOT EXISTS account_scopes (
        scope_key    TEXT NULL,
        scope_value  TEXT NULL,
        subtype_key  TEXT NULL,{_SYNC},
        CONSTRAINT pk_account_scopes PRIMARY KEY (id),
        CONSTRAINT fk_account_scopes_subtype FOREIGN KEY (subtype_key) REFERENCES account_types (subtype_key) DEFERRABLE INITIALLY DEFERRED
    )""",
    f"""
    CREATE TABLE IF NOT EXISTS categories (
        kind_key           TEXT    NULL,
        kind_value         TEXT    NULL,
        category_key       TEXT    NULL,
        category_value     TEXT    NULL,
        subcategory_key    TEXT    NULL,
        subcategory_value  TEXT    NULL,
        from_scope_key     TEXT    NULL,
        to_scope_key       TEXT    NULL,
        necessity          TEXT    NULL,
        description        TEXT    NULL,
        sort_order         NUMERIC NULL,
        is_active          BOOLEAN NULL,
        icon               TEXT    NULL,{_SYNC},
        CONSTRAINT pk_categories PRIMARY KEY (id),
        CONSTRAINT uq_categories_subcategory_key UNIQUE (subcategory_key)
    )""",
    f"""
    CREATE TABLE IF NOT EXISTS currencies (
        currency_code   TEXT    NULL,
        currency_value  TEXT    NULL,
        symbol          TEXT    NULL,
        decimals        NUMERIC NULL,
        is_active       BOOLEAN NULL,{_SYNC},
        CONSTRAINT pk_currencies PRIMARY KEY (id),
        CONSTRAINT uq_currencies_currency_code UNIQUE (currency_code)
    )""",
    f"""
    CREATE TABLE IF NOT EXISTS beneficiaries (
        beneficiary_key    TEXT    NULL,
        beneficiary_value  TEXT    NULL,
        relationship_key   TEXT    NULL,
        is_dependent       BOOLEAN NULL,
        is_household       BOOLEAN NULL,
        birth_year         NUMERIC NULL,
        sort_order         NUMERIC NULL,
        is_active          BOOLEAN NULL,
        notes              TEXT    NULL,{_SYNC},
        CONSTRAINT pk_beneficiaries PRIMARY KEY (id),
        CONSTRAINT uq_beneficiaries_beneficiary_key UNIQUE (beneficiary_key)
    )""",
    f"""
    CREATE TABLE IF NOT EXISTS exchange_rates (
        rate_on        DATE           NULL,
        currency_code  TEXT           NULL,
        rate           NUMERIC(20, 8) NULL,
        source         TEXT           NULL,{_SYNC},
        CONSTRAINT pk_exchange_rates PRIMARY KEY (id),
        CONSTRAINT fk_exchange_rates_currency FOREIGN KEY (currency_code) REFERENCES currencies (currency_code) DEFERRABLE INITIALLY DEFERRED
    )""",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_exchange_rates_day_currency ON exchange_rates (rate_on, currency_code) WHERE deleted_at IS NULL",
    f"""
    CREATE TABLE IF NOT EXISTS settings (
        key    TEXT NULL,
        value  TEXT NULL,{_SYNC},
        CONSTRAINT pk_settings PRIMARY KEY (id)
    )""",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_settings_key ON settings (key) WHERE deleted_at IS NULL",
    f"""
    CREATE TABLE IF NOT EXISTS accounts (
        name               TEXT           NULL,
        institution        TEXT           NULL,
        subtype_key        TEXT           NULL,
        currency_code      TEXT           NULL,
        ownership_percent  NUMERIC        NULL,
        opened_on          DATE           NULL,
        closed_on          DATE           NULL,
        tracking_from      TIMESTAMP      NULL,
        opening_balance    NUMERIC(18, 2) NULL,
        is_active          BOOLEAN        NULL,
        notes              TEXT           NULL,{_SYNC},
        CONSTRAINT pk_accounts PRIMARY KEY (id),
        CONSTRAINT fk_accounts_subtype FOREIGN KEY (subtype_key) REFERENCES account_types (subtype_key) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_accounts_currency FOREIGN KEY (currency_code) REFERENCES currencies (currency_code) DEFERRABLE INITIALLY DEFERRED
    )""",
    f"""
    CREATE TABLE IF NOT EXISTS account_terms (
        account_id          UUID           NULL,
        interest_rate       NUMERIC        NULL,
        rate_type           TEXT           NULL,
        credit_limit        NUMERIC(18, 2) NULL,
        statement_day       NUMERIC        NULL,
        original_principal  NUMERIC(18, 2) NULL,
        term_months         NUMERIC        NULL,
        end_on              DATE           NULL,
        linked_account_id   UUID           NULL,{_SYNC},
        CONSTRAINT pk_account_terms PRIMARY KEY (id),
        CONSTRAINT fk_account_terms_account FOREIGN KEY (account_id) REFERENCES accounts (id) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_account_terms_linked FOREIGN KEY (linked_account_id) REFERENCES accounts (id) DEFERRABLE INITIALLY DEFERRED
    )""",
    f"""
    CREATE TABLE IF NOT EXISTS account_valuations (
        account_id  UUID           NULL,
        valued_on   DATE           NULL,
        value       NUMERIC(18, 2) NULL,
        note        TEXT           NULL,{_SYNC},
        CONSTRAINT pk_account_valuations PRIMARY KEY (id),
        CONSTRAINT fk_account_valuations_account FOREIGN KEY (account_id) REFERENCES accounts (id) DEFERRABLE INITIALLY DEFERRED
    )""",
    f"""
    CREATE TABLE IF NOT EXISTS payees (
        name               TEXT    NULL,
        payee_type_key     TEXT    NULL,
        channel            TEXT    NULL,
        area               TEXT    NULL,
        city               TEXT    NULL,
        country            TEXT    NULL,
        linked_account_id  UUID    NULL,
        beneficiary_key    TEXT    NULL,
        is_active          BOOLEAN NULL,
        merged_into_id     UUID    NULL,
        notes              TEXT    NULL,{_SYNC},
        CONSTRAINT pk_payees PRIMARY KEY (id),
        CONSTRAINT fk_payees_account FOREIGN KEY (linked_account_id) REFERENCES accounts (id) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_payees_beneficiary FOREIGN KEY (beneficiary_key) REFERENCES beneficiaries (beneficiary_key) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_payees_merged_into FOREIGN KEY (merged_into_id) REFERENCES payees (id) DEFERRABLE INITIALLY DEFERRED
    )""",
    f"""
    CREATE TABLE IF NOT EXISTS recurring_transactions (
        name             TEXT           NULL,
        subcategory_key  TEXT           NULL,
        from_account_id  UUID           NULL,
        to_account_id    UUID           NULL,
        amount           NUMERIC(18, 2) NULL,
        frequency        TEXT           NULL,
        day_of_month     NUMERIC        NULL,
        day_of_week      NUMERIC        NULL,
        month_of_year    NUMERIC        NULL,
        start_on         DATE           NULL,
        end_on           DATE           NULL,
        payee_id         UUID           NULL,
        is_active        BOOLEAN        NULL,
        notes            TEXT           NULL,{_SYNC},
        CONSTRAINT pk_recurring_transactions PRIMARY KEY (id),
        CONSTRAINT fk_recurring_subcategory FOREIGN KEY (subcategory_key) REFERENCES categories (subcategory_key) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_recurring_from_account FOREIGN KEY (from_account_id) REFERENCES accounts (id) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_recurring_to_account FOREIGN KEY (to_account_id) REFERENCES accounts (id) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_recurring_payee FOREIGN KEY (payee_id) REFERENCES payees (id) DEFERRABLE INITIALLY DEFERRED
    )""",
    f"""
    CREATE TABLE IF NOT EXISTS budgets (
        subcategory_key  TEXT           NULL,
        amount           NUMERIC(18, 2) NULL,
        currency_code    TEXT           NULL,
        start_month      DATE           NULL,
        end_month        DATE           NULL,{_SYNC},
        CONSTRAINT pk_budgets PRIMARY KEY (id),
        CONSTRAINT fk_budgets_subcategory FOREIGN KEY (subcategory_key) REFERENCES categories (subcategory_key) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_budgets_currency FOREIGN KEY (currency_code) REFERENCES currencies (currency_code) DEFERRABLE INITIALLY DEFERRED
    )""",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_budgets_subcategory_start ON budgets (subcategory_key, start_month) WHERE deleted_at IS NULL",
    f"""
    CREATE TABLE IF NOT EXISTS transactions (
        occurred_at      TIMESTAMP      NULL,
        timezone         TEXT           NULL,
        subcategory_key  TEXT           NULL,
        from_account_id  UUID           NULL,
        from_amount      NUMERIC(18, 2) NULL,
        to_account_id    UUID           NULL,
        to_amount        NUMERIC(18, 2) NULL,
        payee_id         UUID           NULL,
        description      TEXT           NULL,
        area             TEXT           NULL,
        city             TEXT           NULL,
        country          TEXT           NULL,
        recurring_id     UUID           NULL,{_SYNC},
        CONSTRAINT pk_transactions PRIMARY KEY (id),
        CONSTRAINT fk_transactions_subcategory FOREIGN KEY (subcategory_key) REFERENCES categories (subcategory_key) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_transactions_from_account FOREIGN KEY (from_account_id) REFERENCES accounts (id) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_transactions_to_account FOREIGN KEY (to_account_id) REFERENCES accounts (id) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_transactions_payee FOREIGN KEY (payee_id) REFERENCES payees (id) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_transactions_recurring FOREIGN KEY (recurring_id) REFERENCES recurring_transactions (id) DEFERRABLE INITIALLY DEFERRED
    )""",
    "CREATE INDEX IF NOT EXISTS idx_transactions_occurred_at ON transactions (occurred_at)",
    "CREATE INDEX IF NOT EXISTS idx_transactions_from_account ON transactions (from_account_id)",
    "CREATE INDEX IF NOT EXISTS idx_transactions_to_account ON transactions (to_account_id)",
    "CREATE INDEX IF NOT EXISTS idx_transactions_payee ON transactions (payee_id)",
    f"""
    CREATE TABLE IF NOT EXISTS transaction_beneficiaries (
        transaction_id   UUID    NULL,
        beneficiary_key  TEXT    NULL,
        share_percent    NUMERIC NULL,{_SYNC},
        CONSTRAINT pk_transaction_beneficiaries PRIMARY KEY (id),
        CONSTRAINT fk_transaction_beneficiaries_transaction FOREIGN KEY (transaction_id) REFERENCES transactions (id) DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT fk_transaction_beneficiaries_beneficiary FOREIGN KEY (beneficiary_key) REFERENCES beneficiaries (beneficiary_key) DEFERRABLE INITIALLY DEFERRED
    )""",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_transaction_beneficiaries_live ON transaction_beneficiaries (transaction_id, beneficiary_key) WHERE deleted_at IS NULL",
    """
    CREATE TABLE IF NOT EXISTS sync_state (
        table_name      TEXT        NOT NULL,
        last_pulled_at  TIMESTAMPTZ NULL,
        last_run_at     TIMESTAMPTZ NULL,
        rows_moved      INTEGER     NOT NULL DEFAULT 0,
        CONSTRAINT pk_sync_state PRIMARY KEY (table_name)
    )""",
]


def upgrade(client: Any) -> None:
    try:
        with client.cursor() as cursor:
            for statement in _TABLES:
                cursor.execute(statement)
        client.commit()
    except Exception:
        client.rollback()
        raise
