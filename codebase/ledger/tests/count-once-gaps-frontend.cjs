// The gaps the count-once rule left, browser side: Debts, Recurring and Budget
// draw the server's new sentences as they come, escaped, and work nothing out.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));

function server() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const add = fields => post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const ids = { bank: add({ name: 'Lloyds', subtype_key: 'current', opening_balance: '1000' }), later: add({ name: 'Klarna', subtype_key: 'bnpl', opening_balance: '-150' }), loan: add({ name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594' }) };
  const recurring = (name, key, fields, amount, more = {}) => post({ action: 'create_recurring', name, subcategory_key: key, ...fields, amount, frequency: 'monthly', day_of_month: '15', start_on: '2026-11-01', ...more });
  recurring('Pay', 'monthly-pay', { to_account_id: ids.bank }, '2000');
  recurring('Loan', 'debt-repayment', { from_account_id: ids.bank, to_account_id: ids.loan }, '200', { end_on: '2027-09-15' });
  recurring('Klarna', 'debt-repayment', { from_account_id: ids.bank, to_account_id: ids.later }, '50', { end_on: '2027-03-15' });
  recurring('Sofa', 'household-goods', { from_account_id: ids.later }, '20');
  post({ action: 'set_budget', subcategory_key: 'groceries', amount: '100', month: '2026-11' });
  const get = params => { const response = runtime.get(params); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  return { debts: get({ action: 'view_debts' }), recurring: get({ action: 'view_recurring', month: '2026-12' }), budget: get({ action: 'view_budget', month: '2026-12' }) };
}

test('Debts draws the server\'s note under Monthly repayments and its sentence for a debt whose repayment is not in that figure', async () => {
  const { debtsPage, debtsReadable } = await load('app/sections/debts.js');
  const data = server().debts;
  assert.equal(debtsReadable(data), true);
  const html = debtsPage({ status: 'ok', data, message: '' });
  assert.ok(html.includes('<span class="eyebrow">Monthly repayments</span><b>£200</b><small>10% of expected income; £50 to buy now pay later accounts is not counted: what is bought on them is already Spending</small>'));
  assert.ok(html.includes('<p class="tl-free mut">its £50 a month is not in Monthly repayments \u2192 repayments stay at £200</p>'));
  // Whatever the server writes is drawn, escaped.
  data.figures[1].note = '<b>x</b> & more';
  assert.ok(debtsPage({ status: 'ok', data, message: '' }).includes('<small>&lt;b&gt;x&lt;/b&gt; &amp; more</small>'));
});

test('Budget draws the planned surplus with the server\'s sentence about repayments, and Recurring the note under Commitments', async () => {
  const { plannedCard } = await load('app/sections/budget.js');
  const { budget, recurring } = server();
  const html = plannedCard(budget.planned);
  assert.ok(html.includes('<small>' + budget.planned.line + '</small>'));
  assert.equal(budget.planned.note, '£20 of repayments to buy now pay later accounts is not a commitment here: the recurring spending on them already is. '
    + '£30 of repayments to buy now pay later accounts is a commitment, and £30 of the targets is taken to be bought on them, so it is not counted a second time.');
  assert.ok(html.includes('<small>' + budget.planned.note + '</small>'));
  assert.ok(html.includes('>£1,680</b>'));   // 2,000 − (200 + 20 + 30) − (100 − 30)
  assert.equal(recurring.figures.find(entry => entry.key === 'commitments').note, 'bills and debt repayments; £20 to buy now pay later accounts is already counted as bills');
  // Since 0.41 the three figures are the shared strip, which escapes each note.
  assert.ok(read('app/sections/recurring.js').includes('statStrip(d.figures,') && read('_shared/components.js').includes('<small>${esc(note)}</small>'));
});

test('no section works these figures out or holds their words: the new fields are not read in the browser', () => {
  for (const file of ['app/sections/debts.js', 'app/sections/recurring.js', 'app/sections/budget.js', 'app/sections/home.js']) {
    const source = read(file).split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
    assert.equal(/cards_counted|targets_on_cards|is not counted|already counted|credit card|pay later/.test(source), false, file);
  }
});
