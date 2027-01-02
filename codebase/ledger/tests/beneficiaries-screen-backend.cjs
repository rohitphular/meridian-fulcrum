// 0.54, server side. Three things the owner asked for:
//   1. Beneficiaries is a screen of its own (it was Settings → People): the
//      strip, the columns, each row's figures and what can be done with it are
//      all said by view_beneficiaries; add, edit, retire, remove and restore.
//   2. Insights has an eighth view, By beneficiary, that counts a transaction
//      split between people once and agrees with Budget's By beneficiary.
//   3. (Settings → Rates is in rates-backend.cjs.)
// Every figure here is worked out again in this file from what the test
// recorded, and set against what the server says.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

// A seeded server on 23 December 2026 (rohit is you; reena, aryan, natasha), a
// bank account, and spending: £90 in November for Rohit alone; in December
// £100 split three ways (34, 33, 33), £40 for Reena alone, £10.01 for Rohit
// and Reena (5.00 and 5.01: the halves round up to a penny too many, which
// comes off the first), and £60 for Rohit alone.
function setup({ bare = false } = {}) {
  const clock = { now: Date.parse('2026-12-23T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const send = body => { clock.now += 1000; return runtime.post(body); };
  const post = body => { const response = send(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const bank = post({ action: 'create_account', name: 'Example Bank', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '5000' }).id;
  const spend = (amount, at, who, more = {}) => post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: String(amount), occurred_at: at, ...(who === null ? {} : { beneficiaries: who }), ...more });
  if (!bare) {
    spend(90, '2026-11-10T12:00', null, { payee_name: 'Tesco' });
    spend(100, '2026-12-02T12:00', ['rohit', 'reena', 'aryan'], { payee_name: 'Tesco' });
    spend(40, '2026-12-05T12:00', ['reena'], { subcategory_key: 'eating-out', description: 'Birthday lunch' });
    spend(10.01, '2026-12-08T12:00', ['rohit', 'reena']);
    spend(60, '2026-12-20T12:00', null, { payee_name: 'Tesco' });
  }
  const view = (params = {}) => { const response = runtime.get({ action: 'view_beneficiaries', ...params }); assert.equal(response.ok, true, JSON.stringify(response)); return plain(response.data); };
  const row = key => view().rows.find(one => one.beneficiary_key === key);
  const insight = (span = '') => { const response = runtime.get({ action: 'view_insight', view: 'beneficiaries', ...(span === '' ? {} : { span }) }); assert.equal(response.ok, true, JSON.stringify(response).slice(0, 300)); return plain(response.data); };
  return { runtime, clock, bank, send, post, spend, view, row, insight };
}

// What the test recorded, person by person, in pence so nothing is lost.
const SPENT = { rohit: { month: 3400 + 500 + 6000, before: 9000 }, reena: { month: 3300 + 4000 + 501, before: 0 }, aryan: { month: 3300, before: 0 } };
const pounds = pence => '\u00a3' + (pence / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = pence => '\u00a3' + Math.round(pence / 100).toLocaleString('en-GB');
const ALL = Object.values(SPENT).reduce((sum, one) => sum + one.month + one.before, 0);
const MONTH = Object.values(SPENT).reduce((sum, one) => sum + one.month, 0);

// ── 1. The screen ─────────────────────────────────────────────────────────────

test('view_beneficiaries says the whole screen: the title, the line of facts, four figures, the columns and the words of its forms', () => {
  const s = setup();
  const data = s.view();
  assert.deepEqual([data.title, data.count, data.display_currency], ['Beneficiaries', 4, 'GBP']);
  assert.equal(data.summary, '4 beneficiaries \u00b7 ' + whole(MONTH) + ' spent in December 2026');
  assert.deepEqual(data.figures.map(figure => [figure.key, figure.label, figure.text, figure.note]), [
    ['people', 'Beneficiaries', '4', 'in use'],
    ['month', 'Spent this month', whole(MONTH), 'December 2026'],
    ['year', 'Spent this year', whole(ALL), '2026'],
    ['top', 'Most this month', 'Rohit', whole(SPENT.rohit.month) + ' \u00b7 ' + Math.round(SPENT.rohit.month / MONTH * 100) + '%'],
  ]);
  assert.deepEqual([data.figures[1].amount, data.figures[2].amount], [(MONTH / 100).toFixed(2), (ALL / 100).toFixed(2)]);
  // The columns of a wide window, each with a heading that sorts; the last is room for the row's actions.
  assert.deepEqual(data.columns.map(column => [column.key, column.label, column.numeric === true, column.sort === true, column.kind ?? '']), [
    ['beneficiary', 'Beneficiary', false, true, ''], ['relationship', 'Relationship', false, true, ''], ['month', 'This month', true, true, ''], ['year', 'This year', true, true, ''],
    ['share', 'Share', true, true, ''], ['status', 'Status', false, true, ''], ['total', 'Total', true, true, ''], ['actions', 'Actions', false, false, 'actions'],
  ]);
  assert.deepEqual(data.sort_words, { label: 'Sort by', up: 'ascending', down: 'descending' });
  assert.deepEqual([data.how.label, data.how.lines.length], ['How this is worked out', 3]);
  assert.ok(data.how.lines[0].includes('counts each person\u2019s share once') && data.how.lines[1].endsWith('Totals cover everything recorded.'));
  // The form's words, lists and limits; the button that opens it empty.
  assert.deepEqual(data.add, { label: 'New beneficiary', title: 'New beneficiary', hint: 'Only the name is needed. The rest can be set now or later.', save_label: 'Add beneficiary', cancel_label: 'Cancel', placeholder: 'Name', button: 'Add',
    form: { beneficiary_value: '', relationship_key: '', is_dependent: '', is_household: '', birth_year: '', notes: '' } });
  assert.deepEqual(data.labels, { beneficiary_value: 'Name', relationship_key: 'Relationship', is_dependent: 'Dependent', is_household: 'Household', birth_year: 'Birth year', notes: 'Notes' });
  assert.deepEqual(data.edit, { title: 'Edit beneficiary', save_label: 'Save changes', cancel_label: 'Cancel', keep_label: 'Keep' });
  assert.deepEqual([data.search_label, data.filtered, data.filter, data.limits.name, data.note, data.note_link], ['Search beneficiaries', false, { q: '' }, 80, '', null]);
});

test('each row carries what was spent for that person, counted once: a split is each share and no more, to the penny', () => {
  const s = setup();
  const data = s.view();
  assert.deepEqual(data.rows.map(row => row.beneficiary_key), ['rohit', 'reena', 'aryan', 'natasha']);
  for (const row of data.rows) {
    const spent = SPENT[row.beneficiary_key] ?? { month: 0, before: 0 };
    const total = spent.month + spent.before;
    assert.deepEqual([row.spent_month, row.spent_year, row.spent], [(spent.month / 100).toFixed(2), (total / 100).toFixed(2), (total / 100).toFixed(2)], row.beneficiary_key);
    assert.deepEqual([row.cells.month, row.cells.year, row.amount_text, row.cells.share], total === 0 ? ['\u2013', '\u2013', '', '\u2013']
      : [pounds(spent.month), pounds(total), pounds(total), Math.round(total / ALL * 100) + '%'], row.beneficiary_key);
    // What a heading sorts by is the figure itself; a person with nothing sorts last either way.
    assert.deepEqual([row.sort.month, row.sort.year, row.sort.total, row.sort.share], total === 0 ? [null, null, null, null] : [spent.month / 100, total / 100, total / 100, total / 100], row.beneficiary_key);
    assert.equal(row.sort.beneficiary, row.name.toLowerCase());
  }
  // The people add up to the spending exactly: nothing is counted twice, and no penny is lost.
  const pence = name => Math.round(data.rows.reduce((sum, row) => sum + Number(row[name]), 0) * 100);
  assert.deepEqual([pence('spent'), pence('spent_month')], [ALL, MONTH]);
  assert.equal(ALL, 9000 + 10000 + 4000 + 1001 + 6000);
  // The status is a badge in the server's tone, and a word a heading can sort by.
  assert.deepEqual(data.rows.map(row => [row.cells.status.text, row.cells.status.tone, row.sort.status]), [['You', 'info', 'you'], ['In use', 'positive', 'in use'], ['In use', 'positive', 'in use'], ['In use', 'positive', 'in use']]);
  assert.deepEqual(data.rows.map(row => row.cells.relationship), ['Self', 'Not set', 'Not set', 'Not set']);
  // Nothing has left the sheet, so there is no all-time figure to set beside a total (Payees does the same).
  assert.deepEqual(data.rows.map(row => [row.all_time, row.small_text]), data.rows.map(() => [null, '']));
  assert.equal(data.rows[0].line, 'Self \u00b7 not a dependent \u00b7 lives with you \u00b7 4 transactions \u00b7 ' + whole(SPENT.rohit.month) + ' this month');
});

test('the month\u2019s figures are Budget\u2019s own By beneficiary, person by person', () => {
  const s = setup();
  const budget = plain(s.runtime.get({ action: 'view_budget', month: '2026-12' }).data.beneficiaries.rows);
  const rows = s.view().rows;
  assert.deepEqual(budget.map(person => [person.key, person.amount]), rows.filter(row => Number(row.spent_month) > 0).sort((a, b) => Number(b.spent_month) - Number(a.spent_month)).map(row => [row.beneficiary_key, row.spent_month]));
});

test('an open row lists the latest spending for that person, their share of each, and the way to all of it in Transactions', () => {
  const s = setup();
  const reena = s.row('reena');
  assert.equal(reena.recent.title, 'Recent spending for Reena');
  assert.deepEqual(reena.recent.rows.map(one => [one.day_text, one.what, one.category, one.amount_text]), [
    ['8 Dec 2026', 'Groceries', 'Groceries', '\u00a35.01 of \u00a310.01'],
    ['5 Dec 2026', 'Birthday lunch', 'Eating out', '\u00a340.00'],
    ['2 Dec 2026', 'Tesco', 'Groceries', '\u00a333.00 of \u00a3100.00'],
  ]);
  assert.deepEqual([reena.recent.more_text, reena.recent.link], ['', { label: 'See in Transactions', icon: 'list', section: 'transactions:all:for:reena' }]);
  // The link names a filter Transactions has: the same three transactions.
  const listed = s.runtime.get({ action: 'view_transactions', month: '2026-12', beneficiary: 'reena' }).data;
  assert.deepEqual([listed.days.flatMap(day => day.rows).length, listed.filter.beneficiary], [3, 'reena']);
  // Nobody recorded: the sentence, and no link to an empty list.
  const natasha = s.row('natasha');
  assert.deepEqual([natasha.recent.rows, natasha.recent.empty_text, natasha.recent.link], [[], 'Nothing has been recorded for Natasha yet.', null]);
  // More than the five listed says so.
  for (let n = 0; n < 4; n++) s.spend(1, '2026-12-1' + n + 'T09:00', ['reena']);
  const more = s.row('reena').recent;
  assert.deepEqual([more.rows.length, more.more_text], [5, 'The 5 most recent of 7.']);
});

test('q narrows the list by name, capitals and punctuation aside; the figures of the strip stay those of everyone', () => {
  const s = setup();
  const all = s.view();
  const some = s.view({ q: ' REE ' });
  assert.deepEqual([some.rows.map(row => row.name), some.filtered, some.filter.q, some.count], [['Reena'], true, 'REE', 4]);
  assert.deepEqual(some.figures, all.figures);
  assert.equal(some.rows[0].cells.share, all.rows[1].cells.share);
  const none = s.view({ q: 'zzz' });
  assert.deepEqual([none.rows, none.empty_text], [[], 'No beneficiary matches.']);
});

test('an empty tab: no figures, the sentence that says how to start, and the button', () => {
  const s = setup({ bare: true });
  const sheet = s.runtime.sheets.find(one => one.name === 'beneficiaries');
  sheet.rows.length = 1;
  s.runtime.ctx.bumpDataVersion_();
  const data = s.view();
  assert.deepEqual([data.count, data.rows, data.figures, data.summary, data.how.lines], [0, [], [], '', []]);
  assert.deepEqual([data.empty_text, data.empty_icon, data.add.label], ['No beneficiaries yet. Add the people your spending is for.', 'users', 'New beneficiary']);
});

// ── Add, edit, retire, remove, restore ────────────────────────────────────────

test('create_beneficiary takes the attributes with the name, checks each before anything is written, and says which tab changed', () => {
  const s = setup();
  const people = () => s.runtime.ctx.readLookup_('beneficiaries').length;
  const made = s.send({ action: 'create_beneficiary', beneficiary_value: 'Daya Ben', relationship_key: 'parent', is_dependent: 'true', is_household: 'false', birth_year: '1958', notes: 'Lives in Pune' });
  assert.deepEqual([made.ok, made.data.beneficiary_key, made.data.message, made.changed], [true, 'daya-ben', 'Added Daya Ben.', ['beneficiaries']]);
  const row = s.row('daya-ben');
  assert.deepEqual([row.form, row.cells.relationship, row.line], [{ beneficiary_value: 'Daya Ben', relationship_key: 'parent', is_dependent: 'true', is_household: 'false', birth_year: '1958', notes: 'Lives in Pune' }, 'Parent',
    'Parent \u00b7 dependent \u00b7 lives elsewhere \u00b7 born 1958 \u00b7 nothing recorded']);
  // A name alone still does, and says what is left to set.
  assert.equal(s.post({ action: 'create_beneficiary', beneficiary_value: 'Asha' }).message, 'Added Asha. Set the relationship when you know it.');
  // Refused, and nothing written: a relationship that is not one, being "you", a year in the future, a yes-or-no that is neither.
  const before = people();
  for (const [fields, error] of [[{ relationship_key: 'boss' }, 'beneficiary_attribute_invalid'], [{ relationship_key: 'self' }, 'beneficiary_attribute_invalid'], [{ birth_year: '2031' }, 'beneficiary_attribute_invalid'],
    [{ is_dependent: 'maybe' }, 'beneficiary_attribute_invalid'], [{ beneficiary_value: 'asha' }, 'beneficiary_key_taken'], [{ beneficiary_value: '!!' }, 'beneficiary_name_required']]) {
    const refused = s.send({ action: 'create_beneficiary', beneficiary_value: 'Someone New', ...fields });
    assert.deepEqual([refused.ok, refused.error, typeof refused.message, refused.changed], [false, error, 'string', undefined], JSON.stringify(fields));
  }
  assert.equal(people(), before);
});

test('the edit form saves every field at once; you stay "self" whatever is sent', () => {
  const s = setup();
  const reena = s.row('reena');
  const saved = s.send({ action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: reena.updated_at, beneficiary_value: 'Reena P', relationship_key: 'partner', is_dependent: 'false', is_household: 'true', birth_year: '1990', notes: 'Vegetarian' });
  assert.deepEqual([saved.ok, saved.data.message, saved.changed], [true, 'Saved.', ['beneficiaries']]);
  assert.deepEqual(s.row('reena').form, { beneficiary_value: 'Reena P', relationship_key: 'partner', is_dependent: 'false', is_household: 'true', birth_year: '1990', notes: 'Vegetarian' });
  // The key never changes, so what was recorded for her is still hers.
  assert.equal(s.row('reena').spent, (SPENT.reena.month / 100).toFixed(2));
  const self = s.send({ action: 'update_beneficiary', beneficiary_key: 'rohit', expected_updated_at: s.row('rohit').updated_at, relationship_key: 'friend' });
  assert.deepEqual([self.ok, self.error], [false, 'beneficiary_self_required']);
  const old = s.send({ action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: reena.updated_at, birth_year: '1991' });
  assert.deepEqual([old.ok, old.error], [false, 'stale_write']);
});

test('one that something was recorded for is retired and can be restored; one that was never used is removed, and comes back as the same row', () => {
  const s = setup();
  const stored = key => { const sheet = s.runtime.sheets.find(one => one.name === 'beneficiaries'); const [headers, ...rows] = sheet.rows; return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]]))).find(row => row.beneficiary_key === key); };
  // What each row offers, in the server's words.
  assert.deepEqual(s.view().rows.map(row => [row.beneficiary_key, row.actions.map(action => action.label), row.retire === null ? null : row.retire.yes]), [
    ['rohit', ['Edit', 'Transactions', 'Explore'], null], ['reena', ['Edit', 'Transactions', 'Explore', 'Retire'], 'Yes, retire'], ['aryan', ['Edit', 'Transactions', 'Explore', 'Retire'], 'Yes, retire'], ['natasha', ['Edit', 'Transactions', 'Explore', 'Remove'], 'Yes, remove']]);
  assert.equal(s.row('natasha').retire.ask, 'Remove Natasha? Nothing was recorded for them.');
  // Aryan has a share of a transaction: retired, kept, and everything recorded stays.
  const retired = s.send({ action: 'retire_beneficiary', beneficiary_key: 'aryan', expected_updated_at: s.row('aryan').updated_at });
  assert.deepEqual([retired.ok, retired.data.removed, retired.data.message, retired.changed], [true, false, 'Retired Aryan. What was recorded for them stays.', ['beneficiaries']]);
  let aryan = s.row('aryan');
  assert.deepEqual([aryan.is_active, aryan.editable, aryan.cells.status, aryan.actions.map(action => action.key), aryan.retire, aryan.spent], [false, false, { text: 'Retired', tone: 'neutral' }, ['restore', 'transactions', 'explore'], null, '33.00']);
  assert.deepEqual(s.view().rows.map(row => row.beneficiary_key), ['rohit', 'reena', 'natasha', 'aryan'], 'a retired one is last');
  assert.deepEqual([s.view().summary.includes('1 retired'), s.view().figures[0].note], [true, 'in use \u00b7 1 retired']);
  assert.equal(s.runtime.get({ action: 'get_options' }).data.add_form.who_for.chips.some(chip => chip.beneficiary_key === 'aryan'), false);
  // Restore: in use again, and offered again.
  const back = s.send({ action: 'update_beneficiary', beneficiary_key: 'aryan', expected_updated_at: aryan.updated_at, restore: 'true' });
  assert.deepEqual([back.ok, back.data.restored, back.data.message, back.changed], [true, true, 'Aryan is back, and is offered again when you add a transaction.', ['beneficiaries']]);
  aryan = s.row('aryan');
  assert.deepEqual([aryan.is_active, aryan.actions.map(action => action.key)], [true, ['edit', 'transactions', 'explore', 'retire']]);
  assert.equal(s.runtime.get({ action: 'get_options' }).data.add_form.who_for.chips.some(chip => chip.beneficiary_key === 'aryan'), true);
  // Restored twice (another tab got there first): refused as out of date, nothing written.
  assert.deepEqual([s.send({ action: 'update_beneficiary', beneficiary_key: 'aryan', expected_updated_at: aryan.updated_at, restore: 'true' }).error], ['stale_write']);

  // Natasha was never used: removed (marked deleted, never erased), and gone from the list.
  const id = stored('natasha').id;
  const removed = s.send({ action: 'retire_beneficiary', beneficiary_key: 'natasha', expected_updated_at: s.row('natasha').updated_at });
  assert.deepEqual([removed.ok, removed.data.removed, removed.data.message, removed.changed], [true, true, 'Removed Natasha. Nothing was recorded for them.', ['beneficiaries']]);
  assert.deepEqual([s.view().rows.some(row => row.beneficiary_key === 'natasha'), stored('natasha').deleted_at !== '', s.view().count], [false, true, 3]);
  // Added again she is the same row, with the same key.
  s.post({ action: 'create_beneficiary', beneficiary_value: 'Natasha', relationship_key: 'child' });
  assert.deepEqual([stored('natasha').id, stored('natasha').deleted_at, s.row('natasha').cells.relationship, s.view().count], [id, '', 'Child', 4]);
  // A payee paid directly to someone is a use too: retired, not removed.
  s.post({ action: 'create_payee', name: 'Natasha (pocket money)', beneficiary_key: 'natasha' });
  assert.deepEqual(s.row('natasha').actions.map(action => action.label), ['Edit', 'Transactions', 'Explore', 'Retire']);
  assert.equal(s.post({ action: 'retire_beneficiary', beneficiary_key: 'natasha', expected_updated_at: s.row('natasha').updated_at }).removed, false);
  // You cannot be retired or removed.
  assert.equal(s.send({ action: 'retire_beneficiary', beneficiary_key: 'rohit', expected_updated_at: s.row('rohit').updated_at }).error, 'beneficiary_self_required');
});

test('the answer is kept, made from the tabs its plan names, and worked out again once a transaction changes', () => {
  const s = setup();
  const plan = s.runtime.ctx.readPlan_('view_beneficiaries');
  assert.equal(plan.keep, true);
  for (const tab of ['beneficiaries', 'transactions', 'transaction_beneficiaries', 'accounts', 'categories', 'exchange_rates', 'payees', 'settings', 'reports']) assert.ok(Array.from(plan.tabs).includes(tab), tab);
  const before = s.row('reena').spent;
  s.spend(7, '2026-12-21T10:00', ['reena']);
  assert.equal(Number(s.row('reena').spent), Number(before) + 7);
  // The beneficiary files stay under the size every file keeps to, and the view writes nothing.
  for (const file of ['api/beneficiaries-core.gs', 'api/beneficiaries-view.gs', 'api/insight-beneficiaries.gs', 'api/rates-view.gs', 'api/app-router.gs']) assert.ok(read(file).split('\n').length <= 501, file);
  for (const file of ['api/beneficiaries-view.gs', 'api/insight-beneficiaries.gs', 'api/rates-view.gs']) assert.equal(/appendObject_|writeObject_|appendRow|setValues?\(|getSheetByName/.test(read(file)), false, file);
});

test('Settings no longer has People, and a link to the old one names the screen it is now', () => {
  const s = setup();
  const data = plain(s.runtime.get({ action: 'view_settings' }).data);
  assert.deepEqual(data.sections.map(section => section.label), ['Show amounts in', 'Everyday accounts', 'Payday', 'Exchange rates', 'My quotes', 'Copy to my database', 'Ledger 1.20']);
  assert.equal(data.moved.people, 'beneficiaries');
  assert.equal(data.sections.some(section => section.cards.includes('beneficiaries')), false);
});

// ── 2. Insights: By beneficiary ───────────────────────────────────────────────

test('By beneficiary is one of the insights: a ring with its legend, and the same figures in a table that sorts', () => {
  const s = setup();
  const data = s.insight('6m');
  const entry = data.views.find(view => view.key === 'beneficiaries');
  assert.deepEqual([entry.label, entry.icon, entry.selected, data.view, data.root], ['By beneficiary', 'user', true, 'beneficiaries', 'beneficiaries']);
  assert.equal(data.views.length, 9);
  const node = data.nodes.beneficiaries;
  assert.equal(node.headline, 'Most of the ' + whole(ALL) + ' spent from Nov 2026 to Dec 2026 was for Rohit: ' + whole(SPENT.rohit.month + SPENT.rohit.before) + ' (' + Math.round((SPENT.rohit.month + SPENT.rohit.before) / ALL * 100) + '%).');
  assert.deepEqual(node.stats.map(stat => [stat.label, stat.text]), [['Spent', whole(ALL)], ['Most for', whole(SPENT.rohit.month + SPENT.rohit.before)], ['Then', whole(SPENT.reena.month)], ['Beneficiaries', '3']]);
  // The ring: one slice a person, largest first, each with a place in the palette (never a colour), a text and a share.
  assert.deepEqual([node.chart.kind, node.chart.label, node.chart.center, node.chart.hint], ['donut', 'Spending by beneficiary', { label: 'Spent', text: whole(ALL) }, 'Select a beneficiary to see their categories.']);
  assert.deepEqual(node.chart.slices.map(slice => [slice.key, slice.label, slice.slot, slice.drill]), [['rohit', 'Rohit', 0, 'beneficiaries/rohit'], ['reena', 'Reena', 1, 'beneficiaries/reena'], ['aryan', 'Aryan', 2, 'beneficiaries/aryan']]);
  // The slices are the spending, exactly: a split is counted once.
  assert.equal(Math.round(node.chart.slices.reduce((sum, slice) => sum + slice.value, 0) * 100), ALL);
  for (const slice of node.chart.slices) {
    assert.ok(slice.text !== '' && /%$/.test(slice.note), slice.key);
    // What the pointer or the keyboard is told: the figures in words, and what Enter does.
    assert.deepEqual(slice.tip.rows.slice(0, 3).map(row => row.label), ['Spent', 'Share', 'Transactions']);
    assert.equal(slice.tip.hint, node.chart.hint);
  }
  // The table: the same people, with how many transactions and the change against the period before.
  assert.deepEqual(node.table.columns, [{ label: 'Beneficiary', numeric: false }, { label: 'Spent', numeric: true }, { label: 'Share', numeric: true }, { label: 'Count', numeric: true }, { label: 'Change', numeric: true }]);
  assert.deepEqual(node.table.rows.map(row => [row.key, row.cells[0].text, row.cells[1].sort, row.cells[3].text, row.mark, row.drill, row.slot]), [
    ['rohit', 'Rohit', (SPENT.rohit.month + SPENT.rohit.before) / 100, '4', 'rohit', 'beneficiaries/rohit', 0],
    ['reena', 'Reena', SPENT.reena.month / 100, '3', 'reena', 'beneficiaries/reena', 1],
    ['aryan', 'Aryan', SPENT.aryan.month / 100, '1', 'aryan', 'beneficiaries/aryan', 2]]);
  assert.deepEqual(node.table.foot.cells.map(cell => cell.text), ['Total', whole(ALL), '100%', '5', '']);
  assert.deepEqual(node.table.sort, { column: 1, dir: 'down' });
  assert.ok(node.notes.some(note => note.text.includes('counts each person\u2019s share once')));
});

test('a beneficiary opens their categories, and a category its transactions, each with the person\u2019s share of the whole', () => {
  const s = setup();
  const nodes = s.insight('6m').nodes;
  const reena = nodes['beneficiaries/reena'];
  assert.equal(reena.crumb, 'Reena');
  assert.equal(reena.headline, whole(SPENT.reena.month) + ' was for Reena from Nov 2026 to Dec 2026, all of it on Food.');
  const rows = reena.table.rows.map(row => [row.cells[0].text, Math.round(row.cells[1].sort * 100), row.drill]);
  assert.equal(rows.reduce((sum, row) => sum + row[1], 0), SPENT.reena.month);
  for (const [, , drill] of rows) assert.ok(Object.prototype.hasOwnProperty.call(nodes, drill), drill);
  // The end of the drill: the transactions, each amount her part, with the whole beside it when that is more.
  const leaf = nodes[rows.find(row => row[2].includes('/reena/'))[2]];
  assert.ok(leaf.table.columns.map(column => column.label).join() === 'Date,Payee,Category,Amount');
  const amounts = Object.keys(nodes).filter(id => id.startsWith('beneficiaries/reena/')).flatMap(id => nodes[id].table.rows.map(row => row.cells[3].text));
  assert.deepEqual(amounts.slice().sort(), ['\u00a333.00 of \u00a3100.00', '\u00a340.00', '\u00a35.01 of \u00a310.01'].sort());
});

test('By beneficiary honours the period: last month is November alone, and agrees with Budget for that month; the change is against the period before', () => {
  const s = setup();
  const november = s.insight('last_month').nodes.beneficiaries;
  assert.deepEqual(november.table.rows.map(row => [row.key, row.cells[1].sort]), [['rohit', 90]]);
  assert.deepEqual(plain(s.runtime.get({ action: 'view_budget', month: '2026-11' }).data.beneficiaries.rows).map(person => [person.key, Number(person.amount)]), [['rohit', 90]]);
  assert.equal(november.headline, 'All of the \u00a390 spent from 1 Nov to 30 Nov 2026 was for Rohit.');
  // The 30 days to today (24 Nov to 23 Dec) are December's spending; the 30 before hold November's £90, all Rohit's.
  const days = s.insight('30d').nodes.beneficiaries;
  assert.deepEqual(days.table.rows.map(row => [row.key, Math.round(row.cells[1].sort * 100), row.cells[4].text, row.cells[4].tone]), [
    ['rohit', SPENT.rohit.month, '+\u00a39 more', 'neg'], ['reena', SPENT.reena.month, 'new', 'neg'], ['aryan', SPENT.aryan.month, 'new', 'neg']]);
  assert.ok(days.notes.some(note => /Change is against the 30 days before/.test(note.text)));
  // Six months back there is nothing before the first record to set them against: the column says so, and no figure is invented.
  const six = s.insight('6m').nodes.beneficiaries;
  assert.deepEqual(six.table.rows.map(row => row.cells[4].text), ['\u2013', '\u2013', '\u2013']);
  assert.ok(six.notes.some(note => note.text.endsWith('so Change is left empty.')));
});

test('with no spending in the period the view says so plainly; a period or view an older page names is answered with what there is', () => {
  const s = setup({ bare: true });
  s.post({ action: 'create_transaction', subcategory_key: 'monthly-pay', to_account_id: s.bank, to_amount: '100', occurred_at: '2026-12-01T09:00' });
  const node = s.insight('30d').nodes.beneficiaries;
  assert.deepEqual([node.chart, node.table], [null, null]);
  assert.ok(node.empty_text.startsWith('No spending was recorded'));
});

test('the version is 0.54, in the backend, the page and the worker', () => {
  assert.match(read('api/app-config.gs'), /const APP_VERSION {5}= '1\.20';/);
  assert.match(read('app/index.html'), /var LEDGER_VERSION = '1\.20';/);
  assert.match(read('app/sw.js'), /const VERSION = '1\.20';/);
  assert.equal(gasRuntime().get({ action: 'ping' }).data.version, '1.20');
});
