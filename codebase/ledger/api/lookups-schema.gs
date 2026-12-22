// =============================================================================
// LEDGER — Lookups: the five fixed lists (account types, account scopes,
// categories, currencies, beneficiaries). Column lists, keys and fixed values.
// Edited directly in the sheet in this build; the app only reads them, apart
// from beneficiaries, which Settings adds to and edits (beneficiaries-core.gs).
// =============================================================================

// Built inside a function: GAS does not guarantee file load order.
//   key — the column(s) that identify a row. A tab that exists without them is
//         not a Ledger tab (see getOrCreateSheet's keyColumns).
function lookupTables_() {
  return {
    account_types: {
      sheet: ACCOUNT_TYPES_SHEET, key: ['subtype_key'],
      columns: ['type_key', 'type_value', 'subtype_key', 'subtype_value', 'sort_order', 'is_active', 'icon'],
    },
    account_scopes: {
      sheet: ACCOUNT_SCOPES_SHEET, key: ['scope_key', 'subtype_key'],
      columns: ['scope_key', 'scope_value', 'subtype_key'],
    },
    categories: {
      sheet: CATEGORIES_SHEET, key: ['subcategory_key'],
      columns: ['kind_key', 'kind_value', 'category_key', 'category_value', 'subcategory_key', 'subcategory_value',
        'from_scope_key', 'to_scope_key', 'necessity', 'description', 'sort_order', 'is_active', 'icon'],
    },
    currencies: {
      sheet: CURRENCIES_SHEET, key: ['currency_code'],
      columns: ['currency_code', 'currency_value', 'symbol', 'decimals', 'is_active'],
    },
    beneficiaries: {
      sheet: BENEFICIARIES_SHEET, key: ['beneficiary_key'],
      columns: ['beneficiary_key', 'beneficiary_value', 'relationship_key', 'is_dependent', 'is_household',
        'birth_year', 'sort_order', 'is_active', 'notes'],
    },
  };
}

// Which account sides a kind uses. `one: true` means exactly one of the two.
function categoryKindRules_() {
  return {
    income:     { from: false, to: true },
    spending:   { from: true,  to: false },
    transfer:   { from: true,  to: true },
    adjustment: { one: true },
  };
}

const NECESSITY_VALUES    = ['essential', 'discretionary'];
const RELATIONSHIP_VALUES = ['self', 'partner', 'child', 'parent', 'relative', 'friend', 'other'];

// What can be done from a Categories row. The screen draws these as they are;
// `kinds` says which rows carry the action. `add` is shown on every row and
// usable for the kinds the add form records (ADD_FORM_KINDS): all four.
function categoryActions_() {
  return [
    { key: 'add',          label: 'Transaction',   icon: 'plus',   kinds: ['income', 'spending', 'transfer', 'adjustment'] },
    { key: 'transactions', label: 'Transactions',  icon: 'search', kinds: ['income', 'spending', 'transfer', 'adjustment'] },
    { key: 'budget',       label: 'Budget target', icon: 'target', kinds: ['spending'] },
    { key: 'recurring',    label: 'Recurring',     icon: 'repeat', kinds: ['income', 'spending', 'transfer'] },
  ];
}
