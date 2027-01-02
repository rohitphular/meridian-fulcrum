// Version 0.99, server side: the search over every month. What has left the
// sheet is in a tab of its own that the local job writes whole; the list over
// all months is the sheet's rows and those, narrowed by the same rules, and
// an older row can be read and never changed. Everything here is invented.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');
const SECRET = 'archive-test-secret-0123456789';
const CUTOFF = '2026-09-01', AT = '2026-12-21T11:00:00.000Z';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const COLUMNS = ['id', 'occurred_at', 'subcategory_key', 'from_account_id', 'from_amount', 'to_account_id', 'to_amount', 'payee_id', 'project_id', 'description', 'split', 'from_display', 'to_display', 'display_currency', 'created_at'];

function world() {
  const clock = { now: NOON };
  const properties = { LEDGER_JOB_SECRET: SECRET };
  const runtime = gasRuntime({ clock, properties });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const job = body => post({ job_secret: SECRET, ...body });
  saved(post({ action: 'seed_lookups' }));
  const account = fields => saved(post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-09-01', opening_balance: '1000', ...fields })).id;
  const ids = { bank: account({ name: 'Harbour Bank' }), rupee: account({ name: 'Lotus Bank', currency_code: 'INR' }) };
  const payee = saved(post({ action: 'create_payee', name: 'Corner Shop' })).id;
  saved(post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '20', occurred_at: '2026-12-10T10:00', payee_name: 'Corner Shop', description: 'Apples' }));
  const older = fields => { const row = { id: id(1), occurred_at: '2026-03-04T09:00:00', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '35.50', to_account_id: '', to_amount: '', payee_id: payee, project_id: '', description: 'Apples and pears', split: 'rohit:100', from_display: '35.50', to_display: '', display_currency: 'GBP', created_at: '2026-03-04T09:01:00.000+00:00', ...fields }; return COLUMNS.map(column => row[column]); };
  // As a sync leaves it: the cut-off set, the older rows written, then the report that counts them.
  const sync = (rows, cutoff = CUTOFF, count = rows.length) => {
    saved(job({ action: 'write_checkpoints', checkpoint_on: cutoff, checkpoints: Object.values(ids).map(account_id => ({ account_id, balance: '1000.00' })) }));
    const written = saved(job({ action: 'write_archive', rows }));
    saved(job({ action: 'write_reports', generated_at: AT, reports: [{ report_key: 'older-transactions', period: 'all', payload: { display_currency: 'GBP', cutoff, count } }] }));
    return written;
  };
  const all = (params = {}) => saved(runtime.get({ action: 'view_all_transactions', ...params }));
  const rows = data => data.days.flatMap(day => day.rows);
  return { runtime, properties, clock, post, job, ids, payee, older, sync, all, rows };
}

test('before anything has left the sheet, all months is every month of the sheet, with nothing to warn about', () => {
  const w = world();
  saved(w.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: w.ids.bank, from_amount: '7', occurred_at: '2026-10-02T10:00', description: 'Pears' }));
  const data = w.all();
  assert.deepEqual([data.count, data.note, data.span, data.month_label], [2, '', 'all', 'All months']);
  // A list over months says the year of each day; one month does not need to.
  assert.deepEqual(data.days.map(day => day.label), ['Thu 10 Dec 2026', 'Fri 2 Oct 2026']);
  const one = saved(w.runtime.get({ action: 'view_transactions', month: '2026-12' }));
  assert.deepEqual([one.count, one.span, one.days[0].label], [1, '', 'Thu 10 Dec']);
  assert.deepEqual(JSON.parse(JSON.stringify(one.spans)), [{ value: '', label: 'One month' }, { value: 'all', label: 'All months' }]);
  assert.equal(w.runtime.sheets.some(sheet => sheet.name === 'transactions_archive'), false, 'asking makes no tab');
});

test('an older transaction is found by payee, description, amount and account, newest first with the sheet\u2019s own, and cannot be changed', () => {
  const w = world();
  assert.deepEqual(w.sync([w.older({}), w.older({ id: id(2), occurred_at: '2025-11-20T18:00:00', description: '=Plums', payee_id: '', from_amount: '9', from_display: '9.00' })]).written, 2);
  const found = q => w.rows(w.all({ q })).map(row => row.title);
  assert.deepEqual(found('apples'), ['Corner Shop', 'Corner Shop']);
  assert.deepEqual([found('pears'), found('35.5'), found('plums'), found('harbour').length, found('nothing like it')], [['Corner Shop'], ['Corner Shop'], ['=Plums'], 3, []]);
  const data = w.all({ q: 'apples' });
  assert.deepEqual([data.count, data.summary, data.note], [2, '2 transactions \u00b7 in \u00a30 \u00b7 out \u00a356', '']);
  const [now, then] = w.rows(data);
  assert.deepEqual([now.locked_text, now.actions.map(action => action.key)], ['', ['repeat', 'owed']]);
  assert.deepEqual([then.locked_text, then.actions.length, then.amount_text], ['Before 1 Sep 2026: it can be read here, not changed.', 0, '\u2212\u00a335.50']);
  assert.equal(w.all({ q: 'nothing like it' }).empty_text, 'Nothing in any month matches.');
  // It is no transaction of the sheet: nothing can fetch, change or delete it.
  assert.equal(w.runtime.get({ action: 'get_transaction', id: id(1) }).ok, false);
  assert.equal(w.post({ action: 'delete_transaction', id: id(1), expected_updated_at: AT }).ok, false);
  // The month's own list and the figures never see it.
  assert.equal(saved(w.runtime.get({ action: 'view_transactions', month: '2026-12' })).count, 1);
});

test('kind, category, person and account narrow the older rows by the sheet\u2019s own rules', () => {
  const w = world();
  w.sync([w.older({ split: 'reena:60,rohit:40' }), w.older({ id: id(2), subcategory_key: 'monthly-pay', from_account_id: '', from_amount: '', from_display: '', to_account_id: w.ids.bank, to_amount: '900', to_display: '900.00', payee_id: '', description: 'Pay', split: '' })]);
  assert.equal(w.rows(w.all({ beneficiary: 'reena' }))[0].who_for, 'Reena 60%, Rohit 40%');
  assert.equal(w.all({ beneficiary: 'reena' }).count, 1);
  assert.deepEqual([w.all({ kind: 'income' }).count, w.all({ subcategory_key: 'groceries' }).count, w.all({ group: 'account:' + w.ids.bank }).count], [1, 2, 3]);
  assert.equal(w.all({ kind: 'income' }).totals.income.amount, '900.00');
});

test('an older amount in another currency counts at its own day\u2019s rate, as the job worked it out, and is left out when that was in another currency', () => {
  const w = world();
  w.sync([w.older({ from_account_id: w.ids.rupee, from_amount: '1000', from_display: '9.50' })]);
  const data = w.all({ q: 'pears' });
  assert.deepEqual([data.totals.spending.amount, w.rows(data)[0].converted_text, data.note], ['9.50', '\u2248 \u00a39.50', '']);
  w.sync([w.older({ from_account_id: w.ids.rupee, from_amount: '1000', from_display: '' })]);
  const none = w.all({ q: 'pears' });
  assert.equal(none.totals.spending.amount, '0.00');
  assert.match(none.note, /There is no exchange rate for INR/);
});

test('a tab the last sync did not finish says so, and a row the sheet still has is shown once', () => {
  const w = world();
  w.sync([w.older({})], CUTOFF, 5);
  assert.equal(w.all().note, 'Months before 1 Sep 2026 may not all be here yet: they are brought up to date by the next sync.');
  const held = w.runtime.sheets.find(sheet => sheet.name === 'transactions');
  const own = held.rows[1][held.rows[0].indexOf('id')];
  w.sync([w.older({ id: own })]);
  assert.deepEqual([w.all().count, w.all().note], [1, '']);
});

test('write_archive is the job\u2019s alone, takes all or nothing, and replaces the tab whole, a long one too', () => {
  const w = world();
  assert.equal(w.post({ action: 'write_archive', rows: [] }).error, 'job_only');
  w.sync([w.older({}), w.older({ id: id(2) })]);
  const bad = [[w.older({ id: 'x' })], [w.older({}), w.older({})], [w.older({ from_amount: 'ten' })], [w.older({ occurred_at: '2026-03-04' })], [w.older({}).slice(1)], [w.older({ display_currency: '' })], 'rows', [[1]]];
  for (const rows of bad) assert.equal(w.job({ action: 'write_archive', rows }).error, 'archive_invalid', JSON.stringify(rows).slice(0, 80));
  const tab = w.runtime.sheets.find(sheet => sheet.name === 'transactions_archive');
  assert.equal(tab.rows.filter(row => row[0] !== '').length, 3);
  w.sync([w.older({ id: id(9) })]);
  assert.deepEqual(tab.rows.slice(1).map(row => row[0]).filter(Boolean), [id(9)]);
  w.sync(Array.from({ length: 1500 }, (_, n) => w.older({ id: id(n + 1), description: 'Pears ' + n })));
  const data = w.all({ q: 'pears' });
  assert.deepEqual([data.count, w.rows(data).length, data.truncated], [1500, 250, true]);
});

test('an export of the list over all months has the older rows; everything in the sheet still has not; a reset empties the tab', () => {
  const w = world();
  w.sync([w.older({})]);
  const file = saved(w.runtime.get({ action: 'export_transactions', scope: 'list', span: 'all', q: 'apples' }));
  assert.deepEqual([file.count, file.filename, file.message], [2, 'ledger-transactions-all-months-filtered.csv', 'Exported 2 transactions from all months, as the list is narrowed.']);
  assert.match(file.text, /2026-03-04,Harbour Bank,Spending,Food,Groceries,Corner Shop,Apples and pears,-35.50,GBP,-35.50,GBP,Rohit/);
  assert.equal(saved(w.runtime.get({ action: 'export_transactions', scope: 'all' })).count, 1);
  assert.ok(Array.from(w.runtime.ctx.resetDataTabs_()).some(tab => tab.name === 'transactions_archive'));
});

test('the tab had another name until 1.16: a read finds it under either, the first change renames it as it stands, and two are never made one', () => {
  const w = world();
  w.sync([w.older({})]);
  const tab = w.runtime.sheets.find(sheet => sheet.name === 'transactions_archive');
  const names = () => w.runtime.sheets.map(sheet => sheet.name).filter(name => ['older_transactions', 'transactions_archive'].includes(name));
  const check = () => Array.from(saved(w.runtime.get({ action: 'check_columns' })).twice);
  const change = key => saved(w.post({ action: 'update_setting', key: 'home_timezone', value: key }));
  // As 1.15 left it.
  tab.name = 'older_transactions';
  w.runtime.ctx.bumpDataVersion_();
  assert.equal(w.all({ q: 'pears' }).count, 1, 'before the rename');
  const held = JSON.stringify(tab.rows);
  const stored = w.runtime.ctx.PropertiesService.getScriptProperties();
  stored.setProperty('LEDGER_OLD_TABS_REMOVED', AT);
  const before = Array.from(stored.getKeys());
  assert.ok(before.includes('LEDGER_OLD_TABS_REMOVED') && before.length > 1);
  change('Asia/Kolkata');
  assert.deepEqual([names(), JSON.stringify(tab.rows) === held, w.all({ q: 'pears' }).count, check()], [['transactions_archive'], true, 1, []]);
  // The mark 1.15 left goes with it, and no other property does.
  assert.deepEqual(before.filter(key => !stored.getKeys().includes(key)), ['LEDGER_OLD_TABS_REMOVED']);
  // Old code still answering made the old one again: both stay, and the check names them.
  w.runtime.sheets.push(Object.assign(Object.create(Object.getPrototypeOf(tab)), tab, { name: 'older_transactions', rows: [COLUMNS.slice()] }));
  change('Europe/London');
  assert.deepEqual([names().length, w.all({ q: 'pears' }).count, check()], [2, 1, ['transactions_archive', 'older_transactions']]);
  assert.ok(w.runtime.logs.some(line => line.includes('both_tabs_exist')));
});

test('a sheet whose columns are still to be put in order has the tab renamed first, so that no second one is made (1.16)', () => {
  const w = world();
  w.sync([w.older({})]);
  const tab = w.runtime.sheets.find(sheet => sheet.name === 'transactions_archive');
  tab.name = 'older_transactions';
  const stored = w.runtime.ctx.PropertiesService.getScriptProperties();
  assert.notEqual(stored.getProperty('LEDGER_COLUMN_ORDER'), null);
  stored.deleteProperty('LEDGER_COLUMN_ORDER');
  saved(w.post({ action: 'update_setting', key: 'home_timezone', value: 'Asia/Kolkata' }));
  assert.notEqual(stored.getProperty('LEDGER_COLUMN_ORDER'), null, 'the tabs were put in order');
  assert.deepEqual([w.runtime.sheets.filter(sheet => /^(older_transactions|transactions_archive)$/.test(sheet.name)).map(sheet => sheet.name), w.all({ q: 'pears' }).count], [['transactions_archive'], 1]);
});
