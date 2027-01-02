// Version 0.46, server side: what every screen's payload is built from
// (api/app-screen.gs), and the rules each screen now keeps: a subtitle is one
// line of facts, a strip's note is short, the rest is behind the disclosure,
// a badge's tone is one of five, and a column never mixes whole units with
// two decimals.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const TONES = ['neutral', 'positive', 'warning', 'danger', 'info'];

function server() {
  const clock = { now: Date.parse('2026-12-15T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const get = (action, more = {}) => { const response = runtime.get({ action, ...more }); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const account = (name, subtype_key, more = {}) => post({ action: 'create_account', name, institution: '', subtype_key, currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-01', opening_balance: '0', ...more }).id;
  const bank = account('Everyday', 'current', { opening_balance: '5000' });
  const card = account('Rewards', 'credit-card', { opening_balance: '-800', credit_limit: '4000', interest_rate: '22.9' });
  const recur = fields => post({ action: 'create_recurring', frequency: 'monthly', day_of_month: '1', start_on: '2026-08-01', end_on: '', ...fields });
  recur({ name: 'Salary', subcategory_key: 'monthly-pay', to_account_id: bank, amount: '3200', day_of_month: '28' });
  recur({ name: 'Rent', subcategory_key: 'rent', from_account_id: bank, amount: '1150' });
  recur({ name: 'Card payment', subcategory_key: 'debt-repayment', from_account_id: bank, to_account_id: card, amount: '150', day_of_month: '20' });
  post({ action: 'set_budget', subcategory_key: 'groceries', amount: '250', month: '2026-12' });
  const spend = (subcategory_key, amount, more = {}) => post({ action: 'create_transaction', subcategory_key, from_account_id: bank, from_amount: amount, occurred_at: '2026-12-10T12:00', ...more });
  spend('groceries', '180.40', { payee_name: 'Tesco' });
  spend('eating-out', '31.50', { payee_name: 'Dishoom' });
  spend('rent', '1150', { occurred_at: '2026-12-01T09:00' });
  return { runtime, get, month: { month: '2026-12' } };
}

test('the helpers: a figure with a short note, a disclosure without empty lines, a badge in one of five tones, a column, a bar', () => {
  const { ctx } = gasRuntime({});
  assert.deepEqual({ ...ctx.screenStat_('owed', 'Total owed', '£7,522', { amount: '7522.14', tone: 'neg', note: 'two debts' }) }, { key: 'owed', label: 'Total owed', amount: '7522.14', text: '£7,522', tone: 'neg', note: 'two debts' });
  assert.deepEqual({ ...ctx.screenStat_('n', 'Open', '3') }, { key: 'n', label: 'Open', amount: '', text: '3', tone: '', note: '' });
  // A note over the limit is not drawn: it belongs behind the disclosure.
  assert.equal(ctx.screenStat_('k', 'L', '1', { note: 'x'.repeat(40) }).note.length, 40);
  assert.equal(ctx.screenStat_('k', 'L', '1', { note: 'x'.repeat(41) }).note, '');
  const how = ctx.screenHow_(['One.', '', null, undefined, 'Two.']);
  assert.deepEqual([how.label, [...how.lines]], ['How this is worked out', ['One.', 'Two.']]);
  assert.deepEqual([...ctx.screenHow_([]).lines], []);
  for (const tone of TONES) assert.deepEqual({ ...ctx.screenBadge_('Due', tone) }, { label: 'Due', tone });
  for (const odd of ['', 'warn', 'done', undefined, null]) { assert.equal(ctx.screenBadge_('x', odd).tone, 'neutral'); assert.deepEqual({ ...ctx.screenBadgeCell_('x', odd) }, { text: 'x', tone: 'neutral' }); }
  assert.deepEqual({ ...ctx.screenColumn_('used', 'Used', { numeric: true, sort: true }) }, { key: 'used', label: 'Used', numeric: true, sort: true });
  assert.deepEqual({ ...ctx.screenColumn_('date', 'Date', { kind: 'lead' }) }, { key: 'date', label: 'Date', kind: 'lead' });
  assert.deepEqual({ ...ctx.screenColumn_('name', 'Name') }, { key: 'name', label: 'Name' });
  assert.deepEqual({ ...ctx.screenBar_(72.004, '', 'Share spent', '63.33') }, { percent: '72.00', tone: '', label: 'Share spent', mark: '63.33' });
  assert.deepEqual([ctx.screenBar_(140, 'over', 'x').percent, ctx.screenBar_(-3, '', 'x').percent, ctx.screenBar_('abc', '', 'x').percent, ctx.screenBar_(5, 'share', 'x').mark], ['100.00', '0.00', '0.00', '']);
  assert.equal(ctx.screenFacts_(['3 debts', '', null, 'costliest first']), '3 debts \u00b7 costliest first');
  assert.deepEqual(['income', 'spending', 'transfer', 'adjustment', ''].map(kind => ctx.kindBadgeTone_(kind)), ['positive', 'neutral', 'info', 'warning', 'neutral']);
});

test('every screen: the subtitle is one line of facts, every strip note is short, and the rest is behind the disclosure in the same words', () => {
  const s = server();
  const screens = { view_accounts: {}, view_budget: s.month, view_debts: {}, view_recurring: s.month, view_payees: {}, view_goals: {} };
  for (const [action, params] of Object.entries(screens)) {
    const data = s.get(action, params);
    const sub = data.sub ?? data.summary ?? '';
    // Facts: counts and totals joined by a middle dot. No sentence, no instruction.
    assert.equal(/[.:]$|\bTap\b|\bChoose\b|\bPress\b|until you|\. /.test(sub), false, `${action}: ${sub}`);
    assert.ok(sub.length <= 60, `${action}: ${sub}`);
    for (const figure of data.figures ?? []) assert.ok(String(figure.note ?? '').length <= 40, `${action} ${figure.key}: ${figure.note}`);
    if (data.how !== undefined) {
      assert.equal(data.how.label, 'How this is worked out', action);
      // (With nothing listed there is nothing to explain: this book has no goal.)
      assert.ok((data.how.lines.length > 0 || action === 'view_goals') && data.how.lines.every(line => typeof line === 'string' && line !== ''), action);
    }
  }
  // Each screen that used to explain itself on the page still says it, behind the disclosure or the "i" of the figure it is about (1.17).
  assert.ok(s.get('view_recurring', s.month).how.lines.includes('Nothing is posted until you confirm it.'));
  assert.ok(s.get('view_debts').figures[2].info.lines[0].includes('It is not the settlement figure'));
  assert.ok(s.get('view_payees').how.lines.includes('Totals cover everything recorded.'));
  assert.ok(s.get('view_budget', s.month).figures.at(-1).info.lines.some(line => line.startsWith('Expected income ')));
  assert.ok(s.get('view_categories').how.lines.some(line => line === 'Spending: from Anything you can pay with, unless a row says otherwise.'));
});

test('precision: a strip\u2019s money is in whole units, a row\u2019s has two decimals, and no column mixes the two', () => {
  const s = server();
  const whole = text => /^[\u2212+]?£[\d,]+$/.test(text), exact = text => /£[\d,]+\.\d\d\b/.test(text);
  for (const [action, params] of [['view_budget', s.month], ['view_debts', {}], ['view_recurring', s.month]]) {
    for (const figure of s.get(action, params).figures) if (figure.text.includes('£')) assert.ok(whole(figure.text), `${action} ${figure.key}: ${figure.text}`);
  }
  for (const tile of s.get('view_home', s.month).tiles) assert.ok(whole(tile.text), tile.text);
  // Budget: every money cell of every line, category or subcategory, has two decimals.
  const budget = s.get('view_budget', s.month);
  const lines = budget.groups.flatMap(group => [group, ...group.rows]);
  assert.ok(lines.length >= 4);
  for (const line of lines) for (const key of ['target', 'spent', 'left']) {
    const cell = line.cells[key];
    assert.ok(cell === '\u2014' || exact(cell), `${line.name} ${key}: ${cell}`);
    assert.equal(/£[\d,]+(?!\.\d\d)(?![\d,])/.test(cell.replace(/£[\d,]+\.\d\d/g, '')), false, `${line.name} ${key}: ${cell}`);
  }
  // Recurring, Payees and Debts: every row amount has two decimals.
  for (const row of s.get('view_recurring', s.month).rows) assert.ok(exact(row.amount_text), row.amount_text);
  for (const row of s.get('view_payees').rows) assert.ok(row.amount_text === '' || exact(row.amount_text), row.amount_text);
  for (const debt of s.get('view_debts').debts) assert.ok(exact(debt.owed_text), debt.owed_text);
});

test('the tables: Payees, Recurring and Budget name their columns, and every row carries a cell for each one between the first and the last', () => {
  const s = server();
  const keys = data => data.columns.map(column => column.key);
  const payees = s.get('view_payees');
  assert.deepEqual(keys(payees), ['payee', 'type', 'last', 'total', 'actions']);   // the essentials (0.55): the rest is in the opened row (`facts`)
  assert.deepEqual(payees.columns.map(column => column.label), ['Payee', 'Type', 'Last used', 'Spent', 'Actions']);
  assert.ok(payees.columns.slice(0, 4).every(column => column.sort === true) && payees.columns[4].kind === 'actions');
  for (const row of payees.rows) assert.ok(row.facts.some(fact => fact.label === 'Used') && row.facts.every(fact => fact.text !== ''));
  for (const row of payees.rows) { assert.deepEqual(Object.keys(row.cells).sort(), ['channel', 'last', 'place', 'type', 'used']); assert.deepEqual(Object.keys(row.sort).sort(), ['channel', 'last', 'payee', 'place', 'total', 'type', 'used']); }
  const recurring = s.get('view_recurring', s.month);
  assert.deepEqual(recurring.columns.map(column => column.label), ['Date', 'Name', 'Category', 'Account', 'Frequency', 'Status', 'Amount', 'Actions']);
  assert.deepEqual([recurring.columns[0].kind, recurring.columns[6].numeric, recurring.columns[7].kind], ['lead', true, 'actions']);
  for (const row of recurring.rows) {
    assert.deepEqual(Object.keys(row.cells).sort(), ['account', 'category', 'detail', 'frequency', 'status']);
    assert.ok(TONES.includes(row.cells.status.tone) && row.cells.status.text !== '', row.name);
    assert.ok(row.badge === null || TONES.includes(row.badge.tone));
  }
  // A row that is due is the one that stands out.
  assert.ok(recurring.rows.filter(row => row.status === 'due').every(row => row.cells.status.tone === 'warning'));
  const budget = s.get('view_budget', s.month);
  assert.deepEqual(budget.columns.map(column => column.label), ['Category', 'Budget', 'Spent', 'Left', 'Progress']);
  for (const line of budget.groups.flatMap(group => [group, ...group.rows])) {
    assert.deepEqual(Object.keys(line.cells).sort(), ['detail', 'left', 'spent', 'target']);
    // A bar on every line: of the target where there is one, else the line's share of the month's spending.
    assert.ok(Number(line.bar.percent) >= 0 && Number(line.bar.percent) <= 100 && ['', 'over', 'share'].includes(line.bar.tone), line.name);
    assert.equal(line.bar.tone === 'share', line.has_target !== true, line.name);
  }
  // Beside Budget's list: essential against discretionary, and how far the month has gone.
  assert.deepEqual(budget.split.rows.map(row => row.label), ['Essential', 'Discretionary']);
  assert.deepEqual(budget.progress.rows.map(row => row.label), ['Month gone', 'Budget spent']);
});

test('every badge and flag the screens send has one of the five tones', () => {
  const s = server();
  const seen = [];
  const walk = value => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (value === null || typeof value !== 'object') return;
    for (const [key, inner] of Object.entries(value)) {
      if ((key === 'flags' || key === 'badges') && Array.isArray(inner)) inner.forEach(flag => seen.push(flag.tone));
      else if (key === 'badge' && inner !== null && typeof inner === 'object') seen.push(inner.tone);
      else walk(inner);
    }
  };
  for (const [action, params] of [['view_accounts', {}], ['view_debts', {}], ['view_recurring', s.month], ['view_payees', {}], ['view_categories', {}]]) walk(s.get(action, params));
  assert.ok(seen.length > 20);
  assert.deepEqual([...new Set(seen)].filter(tone => !TONES.includes(tone)), []);
});

test('Categories: a row says only what differs from the rest of its kind, its necessity is a badge, and the usual accounts are said once', () => {
  const s = server();
  const data = s.get('view_categories');
  const row = key => data.rows.find(entry => entry.subcategory_key === key);
  assert.deepEqual([row('groceries').line, JSON.parse(JSON.stringify(row('groceries').badges))], ['', [{ label: 'essential', tone: 'neutral' }]]);
  assert.deepEqual(JSON.parse(JSON.stringify(row('eating-out').badges)), [{ label: 'discretionary', tone: 'info' }]);
  // A row whose accounts are not the usual ones for its kind still names them.
  const odd = data.rows.filter(entry => entry.line !== '');
  assert.ok(odd.length > 0 && odd.length < data.rows.length / 2);
  for (const entry of odd) assert.equal(entry.line, entry.accounts_text);
  for (const entry of data.rows) assert.ok(TONES.includes(entry.kind_tone));
  assert.equal(data.narrowed_text, '{shown} of 66 subcategories');
  assert.equal(data.how.lines.at(-1), 'A row opens on what can be done with it.');
});

test('ping says what Settings shows for the authenticator code: Off, plainly, when it is off', () => {
  const off = gasRuntime({});
  assert.deepEqual([off.get({ action: 'ping' }).data.totp_enabled, off.get({ action: 'ping' }).data.totp_text], [false, 'Off']);
});

test('Home: one month of net worth is one line, not a list of one', () => {
  const SECRET = 'test-job-secret-0123456789abcdef';
  const clock = { now: Date.parse('2026-12-15T12:00:00Z') };
  const runtime = gasRuntime({ clock, properties: { LEDGER_JOB_SECRET: SECRET } });
  runtime.post({ action: 'seed_lookups' });
  const worth = (month, asOf, net) => ({ report_key: 'net-worth', period: month, payload: { display_currency: 'GBP', currency: 'GBP', month, as_of: asOf, owned: net, owed: '0.00', net_worth: net, missing_rates: [] } });
  const write = reports => assert.equal(runtime.post({ action: 'write_reports', job_secret: SECRET, generated_at: '2026-12-15T12:30:00.000Z', reports }).ok, true);
  write([worth('2026-12', '2026-12-15', '1000.00')]);
  let card = runtime.get({ action: 'view_home', month: '2026-12' }).data.worth_by_month;
  assert.deepEqual([card.show, card.rows.length, card.meta], [true, 1, '']);
  assert.match(card.single_text, /^Dec 2026.*: £1,000\. The first month recorded; the list starts with the next month end\.$/);
  clock.now += 1000;
  write([worth('2026-11', '2026-11-30', '400.00'), worth('2026-12', '2026-12-15', '1000.00')]);
  card = runtime.get({ action: 'view_home', month: '2026-12' }).data.worth_by_month;
  assert.deepEqual([card.rows.length, card.single_text, card.meta, card.how.lines.length], [2, '', '2 months', 1]);
});
