// Terms over time (1.13): a correction edits the set in force, a change from a day on adds one.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');
const TERMS = { interest_rate: '21.9', credit_limit: '3000', statement_day: '12' };
function setup() {
  const runtime = gasRuntime({ clock: { now: NOON } });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const made = runtime.post({ action: 'create_account', name: 'Card', institution: 'Example Bank', subtype_key: 'credit-card', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-10-01', opening_balance: '-2800', terms: TERMS });
  assert.equal(made.ok, true, JSON.stringify(made));
  const id = made.data.id;
  const line = () => runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).find(row => row.id === id);
  const save = terms => { const row = line(); return runtime.post({ action: 'update_account', id, updated_at: row.updated_at, ...row.form, terms }); };
  const sets = () => {
    const [head, ...rows] = runtime.sheets.find(sheet => sheet.name === 'account_terms').rows;
    return rows.map(row => Object.fromEntries(head.map((column, i) => [column, row[i]])));
  };
  return { runtime, id, line, save, sets, periods: () => sets().map(row => [row.valid_from, row.valid_until, row.interest_rate, row.credit_limit]) };
}

test('the first terms are in force from the day the account is counted from, and a correction edits them', () => {
  const { line, save, periods } = setup();
  assert.deepEqual(periods(), [['2026-10-01', '', 21.9, 3000]]);
  assert.deepEqual(line().terms_change.before, []);
  assert.equal(save({ ...TERMS, interest_rate: '22.9', changed_on: '' }).ok, true);
  assert.deepEqual(periods(), [['2026-10-01', '', 22.9, 3000]]);
});

test('a change from a day on ends one set and begins the next, which keeps what was not sent', () => {
  const { runtime, line, save, sets, periods } = setup();
  assert.equal(save({ interest_rate: '24.5', changed_on: '2026-12-01' }).ok, true);
  assert.deepEqual(periods(), [['2026-10-01', '2026-12-01', 21.9, 3000], ['2026-12-01', '', 24.5, 3000]]);
  assert.equal(sets()[1].statement_day, 12);
  assert.equal(line().form.terms.interest_rate, '24.5');
  assert.equal(line().form.terms.changed_on, undefined);
  assert.deepEqual(line().terms_change.before, ['Until 1 Dec 2026: interest rate 21.9%.']);
  // Each day has its own: the last day of the first set, the first of the next, and one before either.
  const on = day => runtime.ctx.termsOn_(day)[line().id].interest_rate;
  assert.deepEqual([on('2026-09-01'), on('2026-11-30'), on('2026-12-01'), on('2027-05-01')], [21.9, 21.9, 24.5, 24.5]);
  // A correction now edits the second and leaves the first as it was.
  assert.equal(save({ credit_limit: '2500', changed_on: '' }).ok, true);
  assert.deepEqual(periods(), [['2026-10-01', '2026-12-01', 21.9, 3000], ['2026-12-01', '', 24.5, 2500]]);
  // Every screen uses the set in force today.
  assert.equal(line().flags.some(flag => flag.key === 'over_limit'), true);
  const debts = JSON.stringify(runtime.get({ action: 'view_debts', month: '2026-12' }).data);
  assert.ok(debts.includes('24.5') && !debts.includes('21.9'));
});

test('a day that is not one, lies ahead or is not after the set in force is refused, with nothing written', () => {
  const { runtime, save, periods, line } = setup();
  const before = JSON.stringify(runtime.sheets.map(sheet => sheet.rows));
  for (const [day, code] of [['soon', 'terms_day_invalid'], ['2026-12-22', 'terms_day_future'], ['2026-10-01', 'terms_day_invalid'], ['2026-09-30', 'terms_day_invalid']]) {
    const answer = save({ ...TERMS, interest_rate: '9', changed_on: day });
    assert.deepEqual([answer.ok, answer.error], [false, code], day);
    assert.ok(answer.message.length > 20 && !answer.message.includes('_'), answer.message);
  }
  assert.equal(JSON.stringify(runtime.sheets.map(sheet => sheet.rows)), before);
  // A day with nothing different keeps one set.
  assert.equal(save({ ...TERMS, changed_on: '2026-12-01' }).ok, true);
  assert.equal(periods().length, 1);
  assert.equal(line().terms_change.before.length, 0);
});

test('terms from before 1.13 get the day their account is counted from, once, at the next change', () => {
  const { runtime, id, line, periods } = setup();
  const sheet = runtime.sheets.find(one => one.name === 'account_terms');
  const at = sheet.rows[0].indexOf('valid_from');
  const stamp = sheet.rows[1][sheet.rows[0].indexOf('updated_at')];
  for (const row of sheet.rows) row.splice(at, 2);
  runtime.ctx.bumpDataVersion_();
  assert.equal(line().form.terms.interest_rate, '21.9', 'read as it is until then');
  assert.equal(runtime.post({ action: 'clear_client_errors' }).ok, true);
  assert.deepEqual(periods(), [['2026-10-01', '', 21.9, 3000]]);
  assert.equal(sheet.rows[1][sheet.rows[0].indexOf('updated_at')], stamp);
  assert.equal(runtime.ctx.termsOn_('2026-12-21')[id].credit_limit, 3000);
});
