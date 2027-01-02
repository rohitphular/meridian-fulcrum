// Task 03 lookups: seeding, integrity checks, get_options, view_categories.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { Sheet, gasRuntime } = require('./support/gas-runtime.cjs');

const SEED_DIR = path.resolve(__dirname, '../../../specification/tasks/03-lookups/seed');
const CSVS = ['account_types', 'account_scopes', 'categories', 'currencies', 'beneficiaries'];
const COUNTS = { account_type_groups: 3, scopes: 7, category_kinds: 4, category_groups: 22, account_types: 13, account_scopes: 47, categories: 66, currencies: 3, beneficiaries: 4 };
const TABLES = Object.keys(COUNTS);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const plain = value => JSON.parse(JSON.stringify(value));

function seeded() {
  const runtime = gasRuntime();
  const response = runtime.post({ action: 'seed_lookups' });
  assert.equal(response.ok, true, JSON.stringify(response));
  return runtime;
}
const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
const objects = (runtime, name) => {
  const [headers, ...rows] = tab(runtime, name).rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
// Changes one cell of the first row where `where` holds.
function edit(runtime, name, where, column, value) {
  const sheet = tab(runtime, name);
  const headers = sheet.rows[0];
  const row = sheet.rows.slice(1).find(r => where(Object.fromEntries(headers.map((h, i) => [h, r[i]]))));
  assert.ok(row, 'row to edit');
  row[headers.indexOf(column)] = value;
  runtime.ctx.bumpDataVersion_();
}

// A small CSV reader for the seed files (quoted fields, doubled quotes).
function readCsv(file) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const text = fs.readFileSync(file, 'utf8');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c !== ''));
}

test('the embedded seed is the seed CSVs, cell for cell', () => {
  const runtime = gasRuntime();
  const seed = plain(runtime.ctx.lookupSeed_()), parents = plain(runtime.ctx.lookupParents_());
  const rowsOf = name => seed[name].rows.map(row => Object.fromEntries(seed[name].columns.map((column, i) => [column, String(row[i])])));
  for (const name of CSVS) {
    const [columns, ...rows] = readCsv(path.join(SEED_DIR, `${name}.csv`));
    // Each row, with the names of what it belongs to put back beside it.
    const whole = rowsOf(name).map(row => Object.assign({}, row, ...(parents[name] || []).map(parent => {
      const found = rowsOf(parent.tab).filter(one => one[parent.key] === row[parent.key]);
      assert.equal(found.length, 1, `${parent.tab} ${row[parent.key]}`);
      return Object.fromEntries(parent.columns.map(column => [column, found[0][column]]));
    })));
    assert.deepEqual(whole.map(row => columns.map(column => row[column])), rows.map(row => row.map(cell => cell.trim())), name);
    assert.equal(Object.keys(whole[0]).length, columns.length, name);
  }
});

// The lists as a sheet from before 1.12 has them: every name on every row.
function packed(runtime) {
  const parents = plain(runtime.ctx.lookupParents_());
  for (const name of ['account_types', 'account_scopes', 'categories']) {
    const sheet = tab(runtime, name), rows = objects(runtime, name);
    for (const parent of parents[name]) {
      const index = Object.fromEntries(objects(runtime, parent.tab).map(row => [row[parent.key], row]));
      for (const column of parent.columns) sheet.rows.forEach((line, i) => line.push(i === 0 ? column : index[rows[i - 1][parent.key]][column]));
    }
  }
  for (const name of Object.keys(plain(runtime.ctx.lookupTables_())).filter(name => !CSVS.includes(name))) runtime.sheets.splice(runtime.sheets.indexOf(tab(runtime, name)), 1);
  runtime.ctx.bumpDataVersion_();
}

test('a sheet from before 1.12 answers as it did, and the next change of any kind moves each name to one row', () => {
  const runtime = seeded();
  const ask = () => ['get_options', 'view_categories'].map(action => JSON.stringify(runtime.get({ action }).data));
  const before = ask();
  packed(runtime);
  assert.deepEqual(ask(), before);
  assert.equal(tab(runtime, 'category_groups'), undefined);   // a read moves nothing
  assert.equal(runtime.post({ action: 'clear_client_errors' }).ok, true);
  assert.deepEqual(ask(), before);
  assert.deepEqual(runtime.get({ action: 'check_lookups' }), { ok: true, data: { rows: COUNTS } });
  for (const [name, gone] of [['account_types', 'type_value'], ['account_scopes', 'scope_value'], ['categories', 'category_value'], ['categories', 'kind_value'], ['categories', 'icon']]) {
    assert.equal(tab(runtime, name).rows[0].includes(gone), false, `${name} ${gone}`);
  }
  const food = objects(runtime, 'category_groups').find(row => row.category_key === 'food');
  assert.deepEqual([food.category_value, food.kind_key, food.deleted_at], ['Food', 'spending', '']);
  // The id jobs/migrations/0020_parent_lists.py gives it: md5 of the list and the key.
  assert.equal(food.id.replaceAll('-', ''), require('node:crypto').createHash('md5').update('category_groups:food').digest('hex'));
  // Once: the next change finds nothing to move.
  const rows = JSON.stringify(tab(runtime, 'category_groups').rows);
  runtime.post({ action: 'seed_lookups' });
  assert.equal(JSON.stringify(tab(runtime, 'category_groups').rows), rows);
});

test('a sheet from 1.11 becomes one of 1.13 in one change, and the accounts on it read as they did', () => {
  const runtime = seeded();
  const made = runtime.post({ action: 'create_account', name: 'Card', institution: 'Example Bank', subtype_key: 'credit-card', currency_code: 'GBP', ownership_percent: '100',
    tracking_from: '2026-07-01', opening_balance: '-2800', terms: { interest_rate: '21.9', credit_limit: '3000', statement_day: '12' } });
  assert.equal(made.ok, true, JSON.stringify(made));
  const ask = () => ['get_options', 'view_categories', 'view_accounts', 'view_debts'].map(action => JSON.stringify(runtime.get({ action }).data));
  const before = ask();
  packed(runtime);
  const terms = tab(runtime, 'account_terms'), at = terms.rows[0].indexOf('valid_from');
  for (const row of terms.rows) row.splice(at, 2);
  runtime.ctx.bumpDataVersion_();
  assert.equal(runtime.post({ action: 'clear_client_errors' }).ok, true);
  assert.deepEqual(ask(), before);
  assert.deepEqual(objects(runtime, 'account_terms').map(row => [row.valid_from, row.valid_until, row.interest_rate]), [['2026-07-01', '', 21.9]]);
  assert.deepEqual([tab(runtime, 'categories').rows[0].includes('category_value'), objects(runtime, 'category_groups').length], [false, COUNTS.category_groups]);
});

test('a name is changed in one place: every subcategory of the category has the new one', () => {
  const runtime = seeded();
  edit(runtime, 'category_groups', row => row.category_key === 'food', 'category_value', 'Food & drink');
  const rows = runtime.get({ action: 'view_categories' }).data.rows.filter(row => row.category_key === 'food');
  assert.ok(rows.length > 1 && rows.every(row => row.category_value === 'Food & drink'));
});

test('seed_lookups on empty sheets adds every row, with id and timestamps', () => {
  const runtime = gasRuntime();
  const response = runtime.post({ action: 'seed_lookups' });
  // Since 0.47 a change also says which tabs it wrote to (`changed`), so the page forgets only what was made from them.
  assert.deepEqual(response, { ok: true, data: { added: COUNTS }, changed: TABLES });
  const tables = plain(runtime.ctx.lookupTables_());
  for (const name of TABLES) {
    assert.deepEqual(plain(tab(runtime, name).rows[0]), ['id', ...tables[name].columns, 'created_at', 'updated_at', 'deleted_at'], name);
    const rows = objects(runtime, name);
    assert.equal(rows.length, COUNTS[name], name);
    for (const row of rows) {
      assert.match(row.id, UUID);
      assert.match(row.created_at, ISO);
      assert.match(row.updated_at, ISO);
      assert.equal(row.deleted_at, '');
    }
    assert.equal(new Set(rows.map(row => row.id)).size, rows.length, name);
  }
  assert.equal(runtime.get({ action: 'ping' }).data.data_version, 1);
});

test('seed_lookups twice adds nothing the second time and keeps edits made in the sheet', () => {
  const runtime = seeded();
  edit(runtime, 'categories', row => row.subcategory_key === 'groceries', 'subcategory_value', 'Food shop');
  edit(runtime, 'categories', row => row.subcategory_key === 'taxis', 'deleted_at', '2026-12-21T10:00:00.000Z');
  const before = TABLES.map(name => tab(runtime, name).rows.length);
  const again = runtime.post({ action: 'seed_lookups' });
  assert.deepEqual(again, { ok: true, data: { added: Object.fromEntries(TABLES.map(name => [name, 0])) } });
  assert.deepEqual(TABLES.map(name => tab(runtime, name).rows.length), before);
  assert.equal(objects(runtime, 'categories').find(row => row.subcategory_key === 'groceries').subcategory_value, 'Food shop');
});

test('seed_lookups adds only the rows that are missing', () => {
  const runtime = seeded();
  const sheet = tab(runtime, 'currencies');
  sheet.rows.splice(2, 1);
  const again = runtime.post({ action: 'seed_lookups' });
  assert.deepEqual(again.data.added, { ...Object.fromEntries(TABLES.map(name => [name, 0])), currencies: 1 });
  assert.deepEqual(objects(runtime, 'currencies').map(row => row.currency_code).sort(), ['GBP', 'INR', 'XAU']);
});

test('a tab left by the old app is renamed, not changed, and a new one is made', () => {
  const old = [['Type', 'Name'], ['Asset', 'Bank']];
  const runtime = gasRuntime({ sheets: [new Sheet('account_types', old), new Sheet('old_account_types', [['x']])] });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  assert.deepEqual(tab(runtime, 'old_account_types_2').rows, old);
  assert.deepEqual(tab(runtime, 'old_account_types').rows, [['x']]);
  assert.equal(objects(runtime, 'account_types').length, 13);
  // A Ledger tab is never renamed, even with extra columns or an empty one.
  runtime.post({ action: 'seed_lookups' });
  assert.equal(runtime.sheets.filter(sheet => sheet.name.startsWith('old_')).length, 2);
});

test('category counts by kind and necessity match the specification', () => {
  const rows = objects(seeded(), 'categories');
  const count = (column, value) => rows.filter(row => row[column] === value).length;
  assert.deepEqual(['income', 'spending', 'transfer', 'adjustment'].map(kind => count('kind_key', kind)), [12, 45, 7, 2]);
  assert.deepEqual(['essential', 'discretionary', ''].map(value => count('necessity', value)), [25, 20, 21]);
});

test('check_lookups passes on the seed', () => {
  const response = seeded().get({ action: 'check_lookups' });
  assert.deepEqual(response, { ok: true, data: { rows: COUNTS } });
});

const BROKEN = [
  ['scope_unknown_subtype', r => edit(r, 'account_scopes', row => row.scope_key === 'bank' && row.subtype_key === 'cash', 'subtype_key', 'piggy-bank')],
  ['category_unknown_scope', r => edit(r, 'categories', row => row.subcategory_key === 'rent', 'from_scope_key', 'wallet')],
  ['duplicate_subcategory_key', r => edit(r, 'categories', row => row.subcategory_key === 'bonus', 'subcategory_key', 'monthly-pay')],
  ['category_scope_mismatch', r => edit(r, 'categories', row => row.subcategory_key === 'rent', 'to_scope_key', 'bank')],
  ['category_scope_mismatch', r => edit(r, 'categories', row => row.subcategory_key === 'monthly-pay', 'to_scope_key', '')],
  ['category_scope_mismatch', r => edit(r, 'categories', row => row.subcategory_key === 'balance-increase', 'from_scope_key', 'any')],
  ['category_kind_mismatch', r => edit(r, 'category_groups', row => row.category_key === 'food', 'kind_key', 'income')],
  ['lookup_unknown_parent', r => edit(r, 'categories', row => row.subcategory_key === 'rent', 'category_key', 'nowhere')],
  ['lookup_unknown_parent', r => edit(r, 'account_types', row => row.subtype_key === 'cash', 'type_key', 'pocket')],
  ['category_necessity_invalid', r => edit(r, 'categories', row => row.subcategory_key === 'rent', 'necessity', '')],
  ['category_necessity_invalid', r => edit(r, 'categories', row => row.subcategory_key === 'rent', 'necessity', 'vital')],
  ['category_necessity_invalid', r => edit(r, 'categories', row => row.subcategory_key === 'bonus', 'necessity', 'essential')],
  ['beneficiary_self_invalid', r => edit(r, 'beneficiaries', row => row.beneficiary_key === 'rohit', 'relationship_key', '')],
  ['beneficiary_self_invalid', r => edit(r, 'beneficiaries', row => row.beneficiary_key === 'reena', 'relationship_key', 'self')],
  ['beneficiary_self_invalid', r => edit(r, 'beneficiaries', row => row.beneficiary_key === 'rohit', 'is_active', false)],
  ['lookup_icon_invalid', r => edit(r, 'category_groups', row => row.category_key === 'food', 'icon', '')],
  ['lookup_icon_invalid', r => edit(r, 'account_types', row => row.subtype_key === 'cash', 'icon', '')],
];

test('each integrity check fails with its own code on a broken sheet', () => {
  BROKEN.forEach(([code, breakIt], index) => {
    const runtime = seeded();
    breakIt(runtime);
    const response = runtime.get({ action: 'check_lookups' });
    assert.equal(response.ok, false, `${index} ${code}`);
    assert.deepEqual(response.data.problems, [code], `${index} ${code}`);
    assert.equal(response.error, code);
    assert.ok(response.message.length > 20 && !response.message.includes('_invalid'), response.message);
    // seed_lookups runs the same checks after inserting.
    const reseed = runtime.post({ action: 'seed_lookups' });
    assert.deepEqual([reseed.ok, reseed.error], [false, code], `${index} ${code}`);
  });
});

test('a deleted row is ignored by the checks and the payloads', () => {
  const runtime = seeded();
  edit(runtime, 'beneficiaries', row => row.beneficiary_key === 'reena', 'relationship_key', 'self');
  edit(runtime, 'beneficiaries', row => row.beneficiary_key === 'reena', 'deleted_at', '2026-12-21T10:00:00.000Z');
  assert.equal(runtime.get({ action: 'check_lookups' }).ok, true);
  assert.deepEqual(runtime.get({ action: 'get_options' }).data.beneficiaries.map(row => row.beneficiary_key), ['rohit', 'aryan', 'natasha']);
});

test('get_options returns active rows in sort order, every subtype and category with its icon', async () => {
  const { hasIcon } = await import(path.resolve(__dirname, '../_shared/icons.js'));
  const runtime = seeded();
  const data = runtime.get({ action: 'get_options' }).data;
  assert.deepEqual(Object.keys(data).sort(), ['account_form', 'account_scopes', 'account_types', 'accounts', 'add_form', 'beneficiaries', 'budget_form', 'categories', 'currencies', 'kinds', 'limits', 'payees', 'relationships']);
  assert.equal(data.account_types.length, 13);
  assert.equal(data.categories.length, 66);
  assert.deepEqual(data.account_types.map(row => row.subtype_key).slice(0, 4), ['current', 'savings', 'cash', 'stocks-shares']);
  assert.deepEqual(data.categories.map(row => row.subcategory_key).slice(0, 3), ['monthly-pay', 'bonus', 'rent-received']);
  assert.equal(data.categories[65].subcategory_key, 'balance-decrease');
  for (const row of [...data.account_types, ...data.categories]) assert.equal(hasIcon(row.icon), true, JSON.stringify(row));
  assert.deepEqual(data.kinds, [{ kind_key: 'income', kind_value: 'Income' }, { kind_key: 'spending', kind_value: 'Spending' },
    { kind_key: 'transfer', kind_value: 'Transfer' }, { kind_key: 'adjustment', kind_value: 'Adjustment' }]);
  assert.deepEqual(data.currencies, [{ currency_code: 'GBP', currency_value: 'British Pound', symbol: '£', decimals: 2 },
    { currency_code: 'INR', currency_value: 'Indian Rupee', symbol: '₹', decimals: 2 }, { currency_code: 'XAU', currency_value: 'Gold (gram)', symbol: 'g', decimals: 4 }]);
  assert.deepEqual(data.beneficiaries[0], { beneficiary_key: 'rohit', beneficiary_value: 'Rohit', relationship_key: 'self', is_dependent: false, is_household: true, birth_year: '' });
  assert.deepEqual(data.beneficiaries[1], { beneficiary_key: 'reena', beneficiary_value: 'Reena', relationship_key: '', is_dependent: '', is_household: '', birth_year: '' });
  // Nothing internal leaves the server. (Accounts and payees carry their id by design; account_form is not a list.)
  for (const [name, list] of Object.entries(data)) if (Array.isArray(list) && name !== 'accounts' && name !== 'payees') for (const row of list) if (typeof row === 'object') for (const key of ['id', '_row', 'created_at', 'updated_at', 'deleted_at', 'sort_order']) assert.equal(key in row, false, key);
});

test('get_options resolves each scope to its subtypes', () => {
  const scopes = Object.fromEntries(seeded().get({ action: 'get_options' }).data.account_scopes.map(scope => [scope.scope_key, scope]));
  assert.deepEqual(Object.keys(scopes), ['bank', 'payment', 'liability', 'bank-or-liability', 'investment', 'bank-or-investment', 'any']);
  assert.deepEqual(scopes.payment, { scope_key: 'payment', scope_value: 'Anything you can pay with', subtype_keys: ['current', 'savings', 'cash', 'credit-card', 'bnpl'], account_ids: [] });
  assert.deepEqual(scopes.bank.subtype_keys, ['current', 'savings', 'cash']);
  assert.deepEqual(scopes.liability.subtype_keys, ['credit-card', 'personal-loan', 'family-loan', 'mortgage', 'bnpl']);
  assert.equal(scopes.any.subtype_keys.length, 13);
});

test('a retired row leaves get_options but stays on Categories, marked retired', () => {
  const runtime = seeded();
  for (const off of [false, 'FALSE', 'false', '']) {
    edit(runtime, 'categories', row => row.subcategory_key === 'tobacco', 'is_active', off);
    edit(runtime, 'account_types', row => row.subtype_key === 'bnpl', 'is_active', off);
    edit(runtime, 'currencies', row => row.currency_code === 'XAU', 'is_active', off);
    const options = runtime.get({ action: 'get_options' }).data;
    assert.equal(options.categories.some(row => row.subcategory_key === 'tobacco'), false, String(off));
    assert.equal(options.categories.length, 65);
    assert.equal(options.account_types.some(row => row.subtype_key === 'bnpl'), false);
    assert.deepEqual(options.currencies.map(row => row.currency_code), ['GBP', 'INR']);
    // The subtype is still a member of its scopes: existing accounts keep working.
    assert.ok(options.account_scopes.find(scope => scope.scope_key === 'payment').subtype_keys.includes('bnpl'));
    const view = runtime.get({ action: 'view_categories' }).data;
    assert.equal(view.total, 66);
    assert.equal(view.rows.find(row => row.subcategory_key === 'tobacco').is_active, false);
    assert.equal(view.rows.filter(row => row.is_active === false).length, 1);
  }
  edit(runtime, 'categories', row => row.subcategory_key === 'tobacco', 'is_active', 'TRUE');
  assert.equal(runtime.get({ action: 'get_options' }).data.categories.length, 66);
});

test('view_categories carries every row in order with the words the screen shows', () => {
  const data = seeded().get({ action: 'view_categories' }).data;
  assert.deepEqual(Object.keys(data).sort(), ['actions', 'categories', 'how', 'kinds', 'narrowed_text', 'rows', 'scopes', 'scopes_fold', 'show', 'summary', 'title', 'total', 'types', 'words']);
  // The fold under the list is the server's, words and headings (0.48).
  assert.deepEqual(data.scopes_fold, { title: 'Account groups', text: 'A category names a group; the form then offers only the accounts in it.', columns: ['Group', 'Kinds of account', 'Your accounts'] });
  assert.equal(data.total, 66);
  assert.equal(data.summary, '66 subcategories in 22 categories');
  assert.deepEqual(data.kinds.map(kind => kind.kind_value), ['Income', 'Spending', 'Transfer', 'Adjustment']);
  assert.deepEqual(data.actions, [
    { key: 'add', label: 'Add', icon: 'plus' },
    { key: 'budget', label: 'Budget', icon: 'target' }, { key: 'recurring', label: 'Recurring', icon: 'repeat' }]);
  const row = key => data.rows.find(r => r.subcategory_key === key);
  assert.deepEqual(row('groceries'), {
    subcategory_key: 'groceries', subcategory_value: 'Groceries', category_key: 'food', category_value: 'Food',
    kind_key: 'spending', kind_value: 'Spending', icon: 'food', accounts_text: 'From: Anything you can pay with',
    kind_tone: 'neutral', necessity: 'essential', description: row('groceries').description, is_active: true, actions: ['add', 'budget', 'recurring'], actions_later: [],
    links: [{ key: 'transactions', label: 'Transactions', icon: 'list', go: 'transactions:all:sub:groceries' }, { key: 'explore', label: 'Explore', icon: 'compass', go: 'explore:spending/payee/all/sub=groceries' }],
    // What the row says (0.46): nothing about its accounts, which are those of most spending; its necessity as a badge.
    line: '', badges: [{ label: 'essential', tone: 'neutral' }] });
  assert.ok(row('groceries').description.length > 10);
  assert.equal(row('monthly-pay').accounts_text, 'Into: Bank & cash');
  assert.equal(row('debt-repayment').accounts_text, 'Bank & cash → Any debt');
  assert.equal(row('interest-charged').accounts_text, 'From: Bank & cash or any debt');
  assert.equal(row('balance-decrease').accounts_text, 'From: Any account');
  assert.deepEqual(row('monthly-pay').actions, ['add', 'recurring']);
  assert.deepEqual(row('invest').actions, ['add', 'recurring']);
  assert.deepEqual(row('balance-increase').actions, ['add']);
  // In order, and each category's rows sit together.
  const starts = data.rows.filter((r, i) => i === 0 || data.rows[i - 1].category_key !== r.category_key).map(r => r.category_key);
  assert.equal(new Set(starts).size, starts.length);
  assert.equal(starts.length, 22);
  assert.deepEqual(data.scopes[1], { scope_value: 'Anything you can pay with', subtypes_text: 'Current, Savings, Cash, Credit Card, Buy Now Pay Later', accounts_count: 0, accounts_text: 'None yet' });
  assert.equal(data.scopes.length, 7);
  assert.equal(JSON.stringify(data.scopes).includes('scope_key'), false);
});

test('before seeding, the views answer empty and write no rows', () => {
  const runtime = gasRuntime();
  const view = runtime.get({ action: 'view_categories' });
  assert.deepEqual([view.ok, view.data.total, view.data.rows.length], [true, 0, 0]);
  assert.equal(runtime.get({ action: 'get_options' }).data.categories.length, 0);
  // A read writes nothing, not even an empty tab (0.47).
  assert.deepEqual(runtime.sheets.map(sheet => sheet.name), []);
  // After seeding the cached empty answer is gone.
  runtime.post({ action: 'seed_lookups' });
  assert.equal(runtime.get({ action: 'view_categories' }).data.total, 66);
});

test('the views are cached until the next change and fit in the cache', () => {
  const runtime = seeded();
  runtime.get({ action: 'view_categories' });
  runtime.get({ action: 'get_options' });
  const reads = tab(runtime, 'categories').reads;
  runtime.get({ action: 'view_categories' });
  runtime.get({ action: 'get_options' });
  assert.equal(tab(runtime, 'categories').reads, reads);
  const views = runtime.cache.puts.filter(put => put.key.includes('view_categories') || put.key.includes('get_options'));
  assert.equal(views.length, 2);
  for (const put of views) assert.ok(put.bytes < 95000, `${put.key} ${put.bytes}`);
});

test('lookup actions need a session', () => {
  const runtime = seeded();
  for (const action of ['get_options', 'view_categories', 'check_lookups']) assert.equal(runtime.anon.get({ action }).error, 'auth', action);
  assert.equal(runtime.anon.post({ action: 'seed_lookups' }).error, 'auth');
  assert.equal(runtime.get({ action: 'seed_lookups' }).error, 'unknown_action');
});
