// 0.61, server side: projects. A home, a trip or a piece of work is one row of
// the `projects` tab; an account, a payee, a recurring transaction and a
// transaction each name at most one. A new transaction takes the project of
// what it is made from and keeps it. Files of projects and of beneficiaries are
// imported, and the other files may name a project. Every name is invented.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const plain = value => JSON.parse(JSON.stringify(value));

function book() {
  const clock = { now: Date.parse('2026-12-15T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const send = (action, fields = {}) => { clock.now += 1000; return plain(runtime.post({ action, ...fields })); };
  const ok = (action, fields) => { const answer = send(action, fields); assert.equal(answer.ok, true, `${action}: ${JSON.stringify(answer)}`); return answer.data; };
  const get = (action, params = {}) => { const answer = plain(runtime.get({ action, ...params })); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const rows = name => { const sheet = runtime.sheets.find(entry => entry.name === name); if (!sheet) return []; const [head, ...cells] = sheet.rows; return cells.map(row => Object.fromEntries(head.map((key, i) => [key, row[i] ?? '']))); };
  const project = (name, more = {}) => ok('create_project', { name, type_key: 'property', ...more }).id;
  const account = (name, more = {}) => ok('create_account', { name, institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '1000', ...more }).id;
  const row = (name, id) => rows(name).find(entry => entry.id === id);
  const stamp = (name, id) => runtime.ctx.isoText_(row(name, id).updated_at);
  const shown = id => get('view_projects').rows.find(entry => entry.id === id);
  const change = (action, id, more = {}) => send(action, { id, expected_updated_at: stamp('projects', id), ...more });
  const preview = (type, text) => { const answer = send('preview_import_file', { type, text }); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const bring = (type, text) => ok('commit_import_file', { type, text, preview_id: (p => { if (p.counts.ok + p.counts.update === 0) throw new Error(JSON.stringify(why(p))); return p; })(preview(type, text)).preview_id, request_id: crypto.randomUUID() });
  return { runtime, clock, send, ok, get, rows, row, project, account, stamp, shown, change, preview, bring };
}
const why = data => Object.fromEntries(data.rows.map(row => [row.line_text, [row.status, row.reason]]));

// ── The projects themselves ───────────────────────────────────────────────────

test('a project is added, changed, closed and opened again; the same create sent twice is one row; reading makes no tab', () => {
  const b = book();
  const empty = b.get('view_projects');
  assert.deepEqual([empty.count, empty.rows, b.rows('projects').length], [0, [], 0]);
  assert.equal(b.runtime.sheets.some(sheet => sheet.name === 'projects'), false);
  const request_id = crypto.randomUUID();
  const fields = { name: 'Harbour Flat', type_key: 'property', starts_on: '2026-01-01', budget_amount: '4,000.50', currency_code: 'GBP', notes: 'Let', request_id };
  const id = b.ok('create_project', fields).id;
  assert.equal(b.ok('create_project', fields).already_saved, true);
  assert.equal(b.rows('projects').length, 1);
  const row = b.shown(id);
  assert.deepEqual([row.name, row.line, row.amount_text, row.is_open, row.cells.status.text], ['Harbour Flat', 'Property \u00b7 from 1 Jan 2026 \u00b7 no transactions', '\u00a34,000.50', true, 'Open']);
  assert.deepEqual(b.change('update_project', id, { name: 'Harbour House', type_key: 'project', ends_on: '2026-12-31' }).data.message, 'Saved Harbour House.');
  // What the form does not send is emptied: the form sends every field it shows.
  assert.deepEqual([b.row('projects', id).budget_amount, b.row('projects', id).currency_code, b.row('projects', id).ends_on], ['', '', '2026-12-31']);
  assert.equal(b.change('reopen_project', id).error, 'project_not_closed');
  assert.equal(b.change('close_project', id).ok, true);
  assert.equal(b.row('projects', id).closed_on, '2026-12-15');
  assert.equal(b.change('close_project', id).error, 'project_closed');
  assert.deepEqual(b.shown(id).actions.map(action => action.key), ['page', 'edit', 'reopen', 'remove']);
  assert.equal(b.change('reopen_project', id).ok, true);
  assert.equal(b.send('update_project', { id, expected_updated_at: '2026-01-01T00:00:00.000Z', name: 'X', type_key: 'trip' }).error, 'stale_write');
  assert.equal(b.send('update_project', { id: crypto.randomUUID(), name: 'X', type_key: 'trip' }).error, 'project_not_found');
});

test('what a project cannot be is refused with a sentence, and nothing is written', () => {
  const b = book();
  const id = b.project('Harbour Flat');
  b.change('close_project', id);
  const before = JSON.stringify(b.rows('projects'));
  const cases = [
    [{ name: ' ' }, 'project_name_required'], [{ name: 'harbour  flat!' }, 'project_name_taken'], [{ type_key: 'boat' }, 'project_type_invalid'], [{ type_key: '' }, 'project_type_invalid'],
    [{ starts_on: 'May' }, 'project_dates_invalid'], [{ starts_on: '2026-05-02', ends_on: '2026-05-01' }, 'project_dates_invalid'], [{ ends_on: '1802-01-01' }, 'date_out_of_range'],
    [{ budget_amount: 'lots' }, 'project_budget_invalid'], [{ budget_amount: '0' }, 'project_budget_invalid'], [{ budget_amount: '-5' }, 'project_budget_invalid'],
    [{ budget_amount: '5', currency_code: 'XAU' }, 'project_currency_invalid'], [{ budget_amount: '5', currency_code: 'ZZZ' }, 'project_currency_invalid'], [{ name: 'x'.repeat(81) }, 'text_too_long'],
  ];
  for (const [fields, error] of cases) {
    const answer = b.send('create_project', { name: 'Shed', type_key: 'project', ...fields });
    assert.deepEqual([answer.ok, answer.error], [false, error], JSON.stringify(fields));
    assert.ok(answer.message.length > 10 && !/[a-z]_[a-z]/.test(answer.message), answer.message);
  }
  assert.equal(JSON.stringify(b.rows('projects')), before);
  assert.equal(b.runtime.logs.some(line => /Harbour/.test(line)), false, 'no name is logged');
});

test('Remove is for one nothing names: an account, a payee, a recurring one or a transaction, deleted too, keeps it', () => {
  const b = book();
  const free = b.project('Mistake'), used = b.project('Harbour Flat');
  const bank = b.account('Everyday');
  const spend = b.ok('create_transaction', { subcategory_key: 'groceries', from_account_id: bank, from_amount: '5', occurred_at: '2026-12-10T10:00', project_id: used }).id;
  assert.deepEqual(b.shown(used).actions.map(action => action.key), ['page', 'edit', 'close']);
  assert.equal(b.change('remove_project', used).error, 'project_in_use');
  b.ok('delete_transaction', { id: spend, expected_updated_at: b.stamp('transactions', spend) });
  assert.equal(b.change('remove_project', used).error, 'project_in_use', 'a deleted transaction can be restored');
  assert.deepEqual(b.shown(free).actions.map(action => action.key), ['page', 'edit', 'remove']);
  assert.equal(b.change('remove_project', free).data.removed, true);
  assert.deepEqual(b.get('view_projects').rows.map(row => row.name), ['Harbour Flat']);
  assert.notEqual(b.row('projects', free).deleted_at, '', 'the row stays in the sheet, marked');
  assert.equal(b.send('create_project', { name: 'Mistake', type_key: 'trip' }).ok, true, 'its name is free again');
});

// ── Which project a transaction belongs to ────────────────────────────────────

test('a new transaction takes the project of the recurring one it confirms, then of its account, then of its payee; what is sent wins, none too', () => {
  const b = book();
  const [rec, acc, pay, other] = ['Recurring P', 'Account P', 'Payee P', 'Other P'].map(name => b.project(name));
  const bank = b.account('Everyday'), flat = b.account('Flat costs', { project_id: acc }), second = b.account('Other flat', { project_id: other });
  b.ok('create_payee', { name: 'Builder', project_id: pay });
  const recurring = b.ok('create_recurring', { name: 'Service charge', subcategory_key: 'groceries', from_account_id: flat, amount: '10', frequency: 'monthly', day_of_month: '10', start_on: '2026-12-01', payee_name: 'Builder', project_id: rec }).id;
  const spend = (more = {}) => b.row('transactions', b.ok('create_transaction', { subcategory_key: 'groceries', from_account_id: bank, from_amount: '5', occurred_at: '2026-12-09T10:00', ...more }).id).project_id;
  const move = (from, to, more = {}) => b.row('transactions', b.ok('create_transaction', { subcategory_key: 'move-money', from_account_id: from, from_amount: '5', to_account_id: to, to_amount: '5', occurred_at: '2026-12-09T10:00', ...more }).id).project_id;
  assert.equal(spend(), '');
  assert.equal(spend({ payee_name: 'builder' }), pay);
  assert.equal(spend({ payee_name: 'Builder', from_account_id: flat }), acc);
  assert.equal(spend({ payee_name: 'Builder', from_account_id: flat, recurring_id: recurring, occurred_at: '2026-12-10T10:00' }), rec);
  assert.equal(spend({ payee_name: 'Builder', from_account_id: flat, project_id: other }), other);
  assert.equal(spend({ payee_name: 'Builder', from_account_id: flat, project_id: '' }), '');
  // A transfer: the one side that has a project; none when the two disagree.
  assert.deepEqual([move(bank, flat), move(flat, bank), move(flat, second), move(flat, second, { project_id: acc })], [acc, acc, '', acc]);
  // An adjustment only corrects a balance.
  const adjust = more => b.send('create_transaction', { subcategory_key: 'balance-decrease', from_account_id: flat, from_amount: '1', occurred_at: '2026-12-09T10:00', ...more });
  assert.equal(b.row('transactions', adjust({}).data.id).project_id, '');
  assert.equal(adjust({ project_id: acc }).error, 'project_not_allowed');
  assert.equal(b.send('create_transaction', { subcategory_key: 'groceries', from_account_id: bank, from_amount: '5', occurred_at: '2026-12-09T10:00', project_id: crypto.randomUUID() }).error, 'project_invalid');
  // Closed: never filled in, and it can be put on nothing new.
  b.change('close_project', acc);
  assert.equal(spend({ payee_name: 'Builder', from_account_id: flat }), pay);
  assert.equal(b.send('create_transaction', { subcategory_key: 'groceries', from_account_id: bank, from_amount: '5', occurred_at: '2026-12-09T10:00', project_id: acc }).error, 'project_invalid');
});

test('what is recorded keeps its project: the account changes, the project closes, and an edit that says nothing about it leaves it', () => {
  const b = book();
  const one = b.project('One'), two = b.project('Two');
  const flat = b.account('Flat costs', { project_id: one });
  const id = b.ok('create_transaction', { subcategory_key: 'groceries', from_account_id: flat, from_amount: '5', occurred_at: '2026-12-09T10:00' }).id;
  const kept = () => b.row('transactions', id).project_id;
  const account = b.row('accounts', flat);
  const save = more => b.send('update_account', { id: flat, updated_at: b.stamp('accounts', flat), name: account.name, institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '1000', ...more });
  assert.equal(save({ project_id: two }).ok, true);
  assert.deepEqual([b.row('accounts', flat).project_id, kept()], [two, one]);
  // A page that knows nothing of projects sends no such field: the account and the transaction keep theirs.
  assert.equal(save({ institution: 'Bank' }).ok, true);
  assert.equal(b.row('accounts', flat).project_id, two);
  b.change('close_project', one);
  const edit = more => b.send('update_transaction', { id, expected_updated_at: b.stamp('transactions', id), subcategory_key: 'groceries', from_account_id: flat, from_amount: '6', occurred_at: '2026-12-09T10:00', ...more });
  assert.equal(edit({}).ok, true);
  assert.equal(kept(), one);
  assert.equal(edit({ project_id: one }).ok, true, 'a closed project stays on the row that has it');
  assert.equal(b.get('get_transaction', { id }).project_id, one);
  assert.equal(edit({ project_id: '' }).ok, true);
  assert.equal(kept(), '');
  assert.equal(edit({ project_id: one }).error, 'project_invalid');
  // Turned into an adjustment, it lets go of its project; an adjustment sent with one is refused.
  const other = b.ok('create_transaction', { subcategory_key: 'groceries', from_account_id: flat, from_amount: '5', occurred_at: '2026-12-08T10:00' }).id;
  assert.equal(b.row('transactions', other).project_id, two);
  const adjust = more => b.send('update_transaction', { id: other, expected_updated_at: b.stamp('transactions', other), subcategory_key: 'balance-decrease', from_account_id: flat, from_amount: '5', occurred_at: '2026-12-08T10:00', ...more });
  assert.equal(adjust({ project_id: two }).error, 'project_not_allowed');
  assert.equal(adjust({}).ok, true);
  assert.equal(b.row('transactions', other).project_id, '');
  // Many at once: another category leaves the project alone.
  assert.equal(edit({ project_id: two }).ok, true);
  const bulk = b.send('bulk_update_transactions', { rows: [{ id, expected_updated_at: b.stamp('transactions', id) }], change: { subcategory_key: 'eating-out' } });
  assert.equal(bulk.ok, true, JSON.stringify(bulk));
  assert.equal(kept(), two);
});

test('the forms are sent the field, its list and what each account and payee brings; with no project there is no field', () => {
  const b = book();
  assert.equal(b.get('get_options').add_form.project, null);
  const open = b.project('Harbour Flat'), closed = b.project('Old Trip', { type_key: 'trip' });
  const flat = b.account('Flat costs', { project_id: closed }), house = b.account('House', { project_id: open });
  b.change('close_project', closed);
  const options = b.get('get_options');
  assert.deepEqual(options.add_form.project.options, [{ value: '', label: 'None', closed: false }, { value: open, label: 'Harbour Flat', closed: false }, { value: closed, label: 'Old Trip (closed)', closed: true }]);
  assert.deepEqual(options.add_form.accounts.map(account => [account.id, account.project_id]).sort(), [[flat, ''], [house, open]].sort(), 'a closed one is not brought');
  assert.ok(options.add_form.categories.every(row => row.project === (row.kind_key !== 'adjustment')));
  assert.equal(options.account_form.project.label, 'Project');
  assert.equal(b.get('view_payees').project.label, 'Project');
  assert.equal(b.get('view_recurring').form.project.label, 'Project');
});

test('the list, the search, the export and the Projects screen name it', () => {
  const b = book();
  const id = b.project('Harbour Flat');
  const bank = b.account('Everyday', { project_id: id });
  b.ok('create_transaction', { subcategory_key: 'groceries', from_account_id: bank, from_amount: '5', occurred_at: '2026-12-09T10:00', payee_name: 'Shop' });
  const row = b.get('view_transactions', { q: 'harbour' }).days[0].rows[0];
  assert.deepEqual([row.project_name, row.line, row.cells.detail], ['Harbour Flat', 'Groceries \u00b7 Everyday \u00b7 Harbour Flat', 'Harbour Flat']);
  const [head, line] = b.get('export_transactions', { month: '2026-12' }).text.slice(1).split('\r\n').map(text => text.split(','));
  assert.equal(line[head.indexOf('Project')], 'Harbour Flat');
  const shown = b.shown(id);
  assert.deepEqual([shown.cells.used, shown.facts], ['1', [{ label: 'Accounts', text: 'Everyday' }]]);
});

// ── Files ─────────────────────────────────────────────────────────────────────

test('a file of projects: new ones are added, one already there is left as it is, and a wrong row says what is wrong', () => {
  const b = book();
  b.project('Harbour Flat');
  const text = ['Name,Type,Starts on,Ends on,Budget,Currency,Notes', 'harbour flat,Trip,,,,,', 'Lakes trip,Trip,2027-05-01,2027-05-08,900,,Two of us', 'Car,Boat,,,,,', 'Shed,,,,,,', 'Lakes Trip,Trip,,,,,', 'Roof,Project,2027-05-08,2027-05-01,,,', 'Loft,Project,,,12,Gold,'].join('\n');
  const data = b.preview('projects', text);
  const rows = data.rows.slice().sort((x, y) => x.n - y.n);
  assert.deepEqual(rows.map(row => row.status), ['exists', 'ok', 'refused', 'refused', 'refused', 'refused', 'refused'], JSON.stringify(why(data)));
  assert.match(rows[2].reason, /Boat.*Property, Trip, Project, Event, Vehicle/);
  assert.match(rows[4].reason, /same name/);
  assert.equal(b.bring('projects', text).imported, 1);
  const made = b.rows('projects').find(row => row.name === 'Lakes trip');
  assert.deepEqual([made.type_key, made.starts_on, made.ends_on, Number(made.budget_amount), made.currency_code, made.notes], ['trip', '2027-05-01', '2027-05-08', 900, 'GBP', 'Two of us']);
  assert.equal(b.preview('projects', text).counts.ok, 0);
});

test('a file of beneficiaries fills in people who are there, adds new ones, erases nothing, and never makes a second you', () => {
  const b = book();
  const people = () => Object.fromEntries(b.rows('beneficiaries').map(row => [row.beneficiary_value, [row.relationship_key, row.is_dependent, row.is_household, String(row.birth_year)]]));
  const was = people();
  const names = Object.keys(was);
  const [me, first, second] = names;
  const text = ['Name,Relationship,Dependent,Lives with me,Birth year', `${first.toUpperCase()},Partner,No,Yes,`, `${second},Child,yes,,2015`, 'Asha,Friend,,,', `${me},Partner,,,`, 'Bo,Self,,,', 'Cy,Child,maybe,,', 'Di,,,,20155', 'Asha,Child,,,'].join('\n');
  const data = b.preview('beneficiaries', text);
  const rows = data.rows.slice().sort((x, y) => x.n - y.n);
  assert.deepEqual(rows.map(row => row.status), ['update', 'update', 'ok', 'refused', 'refused', 'refused', 'refused', 'refused'], JSON.stringify(why(data)));
  assert.match(rows[1].reason, /Birth year: not set \u2192 2015\./);
  const done = b.bring('beneficiaries', text);
  assert.equal(done.imported + (done.updated ?? 0) >= 1, true);
  const now = people();
  assert.deepEqual(now[second].map(String), ['child', 'true', String(was[second][2]), '2015']);
  assert.equal(now[first][0], 'partner');
  assert.deepEqual(now[me], was[me]);
  assert.equal(now.Asha[0], 'friend');
  assert.equal(Object.keys(now).length, names.length + 1);
  assert.equal(Object.values(now).filter(person => person[0] === 'self').length, 1);
  // The same people again: nothing to do; empty cells empty nothing.
  assert.deepEqual(b.preview('beneficiaries', `Name,Birth year\n${second},\n${first},`).counts, { ok: 0, update: 0, exists: 2, refused: 0 });
});

test('a Project column names an open project in every other file; without the column the files import as before; a transactions row left empty changes nothing', () => {
  const b = book();
  const id = b.project('Harbour Flat'), gone = b.project('Old Trip');
  b.change('close_project', gone);
  b.bring('accounts', 'Name,Type,Currency,Tracking from,Opening balance,Project\nEveryday,Current,GBP,2026-07-24,100,\nFlat costs,Current,GBP,2026-07-24,100,HARBOUR FLAT');
  assert.deepEqual(b.rows('accounts').map(row => [row.name, row.project_id]), [['Everyday', ''], ['Flat costs', id]]);
  const refused = b.preview('accounts', 'Name,Type,Currency,Tracking from,Opening balance,Project\nA,Current,GBP,2026-07-24,100,Nowhere\nB,Current,GBP,2026-07-24,100,Old Trip').rows.sort((x, y) => x.n - y.n);
  assert.match(refused[0].reason, /Nowhere/);
  assert.match(refused[1].reason, /Old Trip.*is closed/);
  b.bring('payees', 'Name,Project\nBuilder,Harbour Flat\nShop,');
  assert.deepEqual(b.rows('payees').map(row => [row.name, row.project_id]), [['Builder', id], ['Shop', '']]);
  b.bring('recurring', 'Name,Category group,Category,Account,Amount,Frequency,Day of month,Starts on,Project\nCharge,Food,Groceries,Everyday,10,Monthly,10,2026-12-01,Harbour Flat');
  assert.equal(b.rows('recurring_transactions')[0].project_id, id);

  const head = 'Ref,Date,Account,Category group,Category,Payee,Amount,Project\n';
  b.bring('transactions', head + 'R1,2026-12-01,Everyday,Food,Groceries,Shop,-5,Harbour Flat\nR2,2026-12-02,Flat costs,Food,Groceries,Shop,-6,\nR3,2026-12-03,Everyday,Food,Groceries,Shop,-7,');
  assert.deepEqual(b.rows('transactions').map(row => row.project_id), [id, id, '']);
  // The same file again, the project left out of the first row: nothing is changed by an empty cell.
  assert.deepEqual(b.preview('transactions', head + 'R1,2026-12-01,Everyday,Food,Groceries,Shop,-5,\nR2,2026-12-02,Flat costs,Food,Groceries,Shop,-6,\nR3,2026-12-03,Everyday,Food,Groceries,Shop,-7,').counts, { ok: 0, update: 0, exists: 3, refused: 0 });
  const changed = b.preview('transactions', head + 'R3,2026-12-03,Everyday,Food,Groceries,Shop,-7,Harbour Flat').rows[0];
  assert.deepEqual([changed.status, /Project: .*Harbour Flat/.test(changed.reason)], ['update', true], changed.reason);
  b.bring('transactions', head + 'R3,2026-12-03,Everyday,Food,Groceries,Shop,-7,Harbour Flat');
  assert.equal(b.rows('transactions')[2].project_id, id);
  // Its project is closed later: the same row still says the same thing, and is not refused.
  b.change('close_project', id);
  assert.deepEqual(b.preview('transactions', head + 'R3,2026-12-03,Everyday,Food,Groceries,Shop,-7,Harbour Flat').counts, { ok: 0, update: 0, exists: 1, refused: 0 });
});

// ── A sheet made before 0.61 ──────────────────────────────────────────────────

test('a sheet with no projects tab and no project_id column: everything reads, and writes nothing; the first save adds the column and moves no other cell', () => {
  const b = book();
  const bank = b.account('Everyday'), flat = b.account('Flat costs');
  b.ok('create_payee', { name: 'Builder' });
  b.ok('create_recurring', { name: 'Charge', subcategory_key: 'groceries', from_account_id: bank, amount: '10', frequency: 'monthly', day_of_month: '10', start_on: '2026-12-01' });
  const spend = b.ok('create_transaction', { subcategory_key: 'groceries', from_account_id: bank, from_amount: '5', occurred_at: '2026-12-09T10:00', payee_name: 'Builder' }).id;
  const TABS = ['accounts', 'payees', 'recurring_transactions', 'transactions'];
  const sheets = b.runtime.sheets;
  const at = sheets.findIndex(sheet => sheet.name === 'projects');
  if (at !== -1) sheets.splice(at, 1);
  for (const name of TABS) {
    const sheet = sheets.find(entry => entry.name === name), n = sheet.rows[0].indexOf('project_id');
    assert.notEqual(n, -1, name);
    sheet.rows.forEach(row => row.splice(n, 1));
  }
  b.runtime.ctx.bumpDataVersion_();
  const shape = () => JSON.stringify(sheets.map(sheet => [sheet.name, sheet.rows]));
  const was = shape();
  for (const [action, params] of [['get_options'], ['view_home', { month: '2026-12' }], ['view_accounts'], ['view_payees'], ['view_recurring', { month: '2026-12' }], ['view_transactions', { month: '2026-12' }], ['view_transactions', { q: 'builder' }], ['view_beneficiaries'],
    ['view_projects'], ['view_import'], ['view_debts', { month: '2026-12' }], ['view_budget', { month: '2026-12' }], ['view_insights'], ['view_goals'], ['view_attention'], ['view_settings'], ['view_months'], ['view_categories'], ['match_payee', { name: 'builder' }], ['get_transaction', { id: spend }], ['export_transactions', { month: '2026-12' }]]) b.get(action, params);
  assert.equal(b.get('get_options').add_form.project, null);
  assert.equal(shape(), was, 'a read writes nothing');
  // Each tab as it was, by column name, whatever was added after.
  const kept = Object.fromEntries(TABS.map(name => [name, b.rows(name)]));
  const same = (name, except = '') => kept[name].forEach(old => { if (old.id !== except) for (const [key, value] of Object.entries(old)) assert.deepEqual(b.row(name, old.id)[key], value, `${name}.${key}`); });
  const save = (id, more) => { const row = b.row('accounts', id); return b.ok('update_account', { id, updated_at: b.stamp('accounts', id), name: row.name, institution: 'Bank', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '1000', ...more }); };
  save(bank, {});
  same('accounts', bank);
  const made = b.ok('create_transaction', { subcategory_key: 'groceries', from_account_id: bank, from_amount: '7', occurred_at: '2026-12-10T10:00', payee_name: 'Builder' }).id;
  assert.equal(b.row('transactions', made).project_id, '');
  same('transactions');
  const id = b.project('Harbour Flat');
  save(flat, { project_id: id });
  assert.equal(b.row('accounts', flat).project_id, id);
  b.ok('update_transaction', { id: spend, expected_updated_at: b.stamp('transactions', spend), subcategory_key: 'groceries', from_account_id: bank, from_amount: '5', occurred_at: '2026-12-09T10:00', payee_name: 'Builder', project_id: id });
  assert.equal(b.row('transactions', spend).project_id, id);
  assert.equal(b.row('transactions', made).project_id, '');
  same('payees');
  same('recurring_transactions');
  for (const sheet of sheets) assert.equal(new Set(sheet.rows[0]).size, sheet.rows[0].length, sheet.name + ' has a column twice');
});
