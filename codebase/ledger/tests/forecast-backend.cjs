// Version 0.99, server side: the forecast. Each bank and cash account from
// what it holds now, over the recurring transactions still expected and what
// is entered with a later date. Everything here is invented; "today" is
// Monday 21 December 2026.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const plain = value => JSON.parse(JSON.stringify(value));

function world({ rates = true, today = '2026-12-21' } = {}) {
  const clock = { now: Date.parse(today + 'T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  saved(post({ action: 'seed_lookups' }));
  if (rates) {
    const sheet = runtime.ctx.ratesSheet_(), headers = sheet.rows[0];
    [['GBP', 80], ['INR', 8000]].forEach(([currency_code, rate]) => { const row = { rate_on: '2026-12-01', currency_code, rate, source: 'script', id: 'r' + currency_code, created_at: 'x', updated_at: 'x', deleted_at: '' }; sheet.rows.push(headers.map(h => row[h] ?? '')); });
    runtime.ctx.bumpDataVersion_();
  }
  const account = fields => saved(post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '1000', ...fields })).id;
  const ids = { bank: account({ name: 'Harbour Bank' }), saver: account({ name: 'Saver', subtype_key: 'savings', opening_balance: '200' }), card: account({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-300', terms: { credit_limit: '900' } }),
    rupee: account({ name: 'Lotus Bank', currency_code: 'INR', opening_balance: '5000' }), loan: account({ name: 'Car loan', subtype_key: 'personal-loan', opening_balance: '-4000' }) };
  const item = fields => saved(post({ action: 'create_recurring', frequency: 'monthly', start_on: '2026-12-01', ...fields })).id;
  const spend = fields => post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '20', occurred_at: '2026-12-10T10:00', ...fields });
  const view = (span = '') => saved(runtime.get({ action: 'view_forecast', span }));
  const of = (data, name) => data.list.rows.find(row => row.name === name);
  const alerts = () => saved(runtime.get({ action: 'view_attention' })).items.filter(one => one.kind === 'short').map(one => one.text);
  return { runtime, clock, post, ids, item, spend, view, of, alerts };
}

test('with nothing recurring every bank and cash account stays as it is, debts are not in it, and the screen says what to add', () => {
  const w = world();
  const data = w.view();
  assert.deepEqual(data.list.rows.map(row => [row.name, row.amount]), [['Harbour Bank', '1000.00'], ['Saver', '200.00'], ['Lotus Bank', '5000.00']]);
  assert.deepEqual([data.span.value, data.days.length, data.warnings.length], ['60', 0, 0]);
  assert.match(data.quiet_text, /Add rent, pay and bills to Recurring/);
  // ₹5,000 is £50 at 100 to the pound.
  assert.deepEqual(plain(data.figures.map(one => one.text)), ['£1,250', '£1,250', 'none']);
  assert.deepEqual(plain(w.view('30').span.options.map(one => one.selected)), [true, false, false, false, false, false, false, false]);
  assert.deepEqual(plain(w.view('30').span.options.map(one => one.value)), ['30', '60', '90', '120', '150', '180', '270', '365']);
  assert.equal(w.view('7').span.value, '60', 'a period that is not offered is the usual one');
});

test('a book with no account says what to add first', () => {
  const runtime = gasRuntime({ clock: { now: Date.parse('2026-12-21T12:00:00Z') } });
  saved(runtime.post({ action: 'seed_lookups' }));
  const data = saved(runtime.get({ action: 'view_forecast' }));
  assert.deepEqual([data.list.rows.length, data.figures.length, data.sub], [0, 0, '']);
  assert.match(data.empty_text, /no open bank or cash account/);
});

test('rent, pay and a transfer over 60 days, added up by hand, with the lowest day of each account', () => {
  const w = world();
  w.item({ name: 'Rent', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '700', day_of_month: '2', start_on: '2027-01-01' });
  w.item({ name: 'Pay', subcategory_key: 'monthly-pay', to_account_id: w.ids.bank, amount: '1500', day_of_month: '28' });
  w.item({ name: 'Put aside', subcategory_key: 'move-money', from_account_id: w.ids.bank, to_account_id: w.ids.saver, amount: '100', day_of_month: '3', start_on: '2027-01-01' });
  const data = w.view('60');   // to 19 February
  // 1000 + 1500 (28 Dec) − 700 (2 Jan) − 100 (3 Jan) + 1500 (28 Jan) − 700 (2 Feb) − 100 (3 Feb) = 2400
  const bank = w.of(data, 'Harbour Bank'), saver = w.of(data, 'Saver');
  assert.deepEqual([bank.amount, bank.cells.received, bank.cells.sent, bank.cells.low, bank.small_text], ['2400.00', '+£3,000.00', '\u2212£1,600.00', '£1,000.00 today', 'on 19 Feb 2027']);
  assert.deepEqual([saver.amount, saver.cells.received], ['400.00', '+£200.00']);
  assert.deepEqual(data.days.map(day => [day.label, day.rows.length]), [['Mon 28 Dec 2026', 1], ['Sat 2 Jan 2027', 1], ['Sun 3 Jan 2027', 2], ['Thu 28 Jan 2027', 1], ['Tue 2 Feb 2027', 1], ['Wed 3 Feb 2027', 2]]);
  assert.deepEqual(plain(data.days[1].rows[0]), { icon: data.days[1].rows[0].icon, title: 'Rent', amount_text: '\u2212£700.00', tone: '', small_text: '', line: 'Harbour Bank \u00b7 then £1,800.00', brief: 'Harbour Bank \u00b7 then £1,800', short: false });
  assert.deepEqual(data.figures.map(one => one.text), ['£2,850', '£1,250', '+£1,600']);
  assert.deepEqual(data.warnings, []);
  assert.equal(w.of(w.view('30'), 'Harbour Bank').amount, '1700.00');
});

test('the line (1.0): all accounts at the end of each day, in steps, with the lowest marked; seven days open and the rest one closed line a month', () => {
  const w = world();
  assert.deepEqual([w.view('30').line, w.view('30').parts], [null, null], 'nothing is coming: nothing is drawn');
  w.item({ name: 'Rent', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '700', day_of_month: '2', start_on: '2027-01-01' });
  w.item({ name: 'Pay', subcategory_key: 'monthly-pay', to_account_id: w.ids.bank, amount: '1500', day_of_month: '23' });
  const data = plain(w.view('30')), line = data.line;   // 21 December to 20 January
  assert.equal(line.points[0].x, 0); assert.equal(line.points.at(-1).x, 100);
  for (const [i, point] of line.points.entries()) {
    assert.ok(point.x >= 0 && point.x <= 100 && point.y >= 0 && point.y <= 100, JSON.stringify(point));
    if (i > 0) assert.ok(point.x === line.points[i - 1].x || point.y === line.points[i - 1].y, 'a balance moves in steps, never in a slope');
  }
  // The money itself: today, its lowest day and the last day, the same as the strip says.
  assert.equal(line.low.text, 'Lowest ' + data.figures[1].text + ' today');
  assert.equal(line.to.text, data.figures[0].text);
  assert.ok(line.label.includes(line.low.text.slice(7)) && line.zero === null);
  assert.deepEqual([data.parts.title, data.parts.days.map(day => day.rows.map(row => row.title)), data.parts.later.map(one => [one.title, one.count_text, one.open])], ['Next 7 days', [['Pay']], [['January 2027', '1', false]]]);
  assert.equal(data.parts.days.length + data.parts.later.flatMap(one => one.days).length, data.days.length);
  // Below zero: the zero line is drawn, inside the chart, and the day is said in red.
  w.item({ name: 'Car', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '9000', day_of_month: '5', start_on: '2027-01-01' });
  const short = plain(w.view('30')).line;
  assert.ok(short.zero > 0 && short.zero < 100 && short.low.tone === 'neg' && short.low.y === 100 && short.filled === false && short.low.text.endsWith('on 5 Jan'));
});

test('an account that runs short is named with its day and how short, in Alerts too; pay on the same day keeps it whole', () => {
  const w = world();
  const rent = w.item({ name: 'Rent', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '1040', day_of_month: '5', start_on: '2027-01-01' });
  const data = w.view('30');
  assert.deepEqual(data.warnings, ['Harbour Bank is expected to go below zero on 5 Jan 2027, and to be £40 short at its lowest.']);
  assert.deepEqual(plain(w.of(data, 'Harbour Bank').cells.low), { text: '\u2212£40.00 on 5 Jan', tone: 'danger' });
  assert.equal(data.days[0].rows[0].short, true);
  assert.deepEqual(w.alerts(), data.warnings);
  // Money that arrives on that same day, whatever its name sorts as.
  w.item({ name: 'Zeta pay', subcategory_key: 'monthly-pay', to_account_id: w.ids.bank, amount: '50', day_of_month: '5', start_on: '2027-01-01' });
  assert.deepEqual([w.view('30').warnings, w.alerts()], [[], []]);
  assert.equal(w.of(w.view('30'), 'Harbour Bank').cells.low, '£10.00 on 5 Jan');
  assert.ok(rent);
});

test('an occurrence that is confirmed, recorded or skipped is never counted again; one that is overdue counts today', () => {
  const w = world();
  const gym = w.item({ name: 'Gym', subcategory_key: 'gym', from_account_id: w.ids.bank, amount: '30', day_of_month: '15' });
  const today = () => (w.view('30').days.find(day => day.label === 'Today') ?? { rows: [] }).rows.map(row => [row.title, row.line]);
  assert.deepEqual(today(), [['Gym', 'Harbour Bank \u00b7 was due 15 Dec 2026 \u00b7 then £970.00']]);
  assert.equal(w.of(w.view('30'), 'Harbour Bank').amount, '940.00');   // December's and January's
  // Confirmed: December's is in the balance and only January's is to come.
  saved(w.spend({ subcategory_key: 'gym', from_amount: '30', occurred_at: '2026-12-15T09:00', recurring_id: gym }));
  assert.deepEqual([today(), w.of(w.view('30'), 'Harbour Bank').cells.now, w.of(w.view('30'), 'Harbour Bank').amount], [[], '£970.00', '940.00']);
  // Skipped.
  const phone = w.item({ name: 'Phone', subcategory_key: 'mobile-phone', from_account_id: w.ids.bank, amount: '10', day_of_month: '18' });
  assert.equal(today().length, 1);
  saved(w.post({ action: 'skip_recurring', id: phone, date: '2026-12-18' }));
  assert.equal(today().length, 0);
});

test('one that may be recorded already is left out and named, not counted twice', () => {
  const w = world();
  w.item({ name: 'Power', subcategory_key: 'electricity', from_account_id: w.ids.bank, amount: '60', day_of_month: '12' });
  saved(w.spend({ subcategory_key: 'electricity', from_amount: '71.20', occurred_at: '2026-12-13T09:00' }));
  const data = w.view('30');
  assert.equal(w.of(data, 'Harbour Bank').amount, '868.80');   // 1000 − 71.20 − January's 60
  assert.equal(data.notes[0].text, 'Power may be recorded already, so it is not counted on that day. Confirm or skip in Recurring.');
  assert.equal(data.notes[0].link.section, 'recurring');
});

test('something entered with a later date counts on its day, not in what is there now, and once', () => {
  const w = world();
  saved(w.spend({ from_amount: '250', occurred_at: '2026-12-22T10:00', description: 'New sofa' }));
  const data = w.view('30'), bank = w.of(data, 'Harbour Bank');
  assert.deepEqual([bank.cells.now, bank.amount], ['£1,000.00', '750.00']);
  assert.deepEqual(data.days.map(day => [day.label, day.rows[0].title, day.rows[0].line]), [['Tue 22 Dec 2026', 'New sofa', 'Harbour Bank \u00b7 already entered \u00b7 then £750.00']]);
});

test('spending on a card is counted when the card is paid; a repayment leaves the bank once; what arrives in another currency is at the latest rate', () => {
  const w = world();
  w.item({ name: 'Music', subcategory_key: 'groceries', from_account_id: w.ids.card, amount: '12', day_of_month: '4', start_on: '2027-01-01' });
  w.item({ name: 'Pay the card', subcategory_key: 'debt-repayment', from_account_id: w.ids.bank, to_account_id: w.ids.card, amount: '150', day_of_month: '6', start_on: '2027-01-01' });
  w.item({ name: 'Send home', subcategory_key: 'move-money', from_account_id: w.ids.bank, to_account_id: w.ids.rupee, amount: '10', day_of_month: '7', start_on: '2027-01-01' });
  const data = w.view('30');
  assert.deepEqual([w.of(data, 'Harbour Bank').amount, w.of(data, 'Lotus Bank').amount], ['840.00', '6000.00']);
  assert.equal(data.days.flatMap(day => day.rows).some(row => row.title === 'Music'), false);
});

test('with no exchange rate the amounts are left out and it says so; a closed account is not in it', () => {
  const w = world({ rates: false });
  w.item({ name: 'Send home', subcategory_key: 'move-money', from_account_id: w.ids.bank, to_account_id: w.ids.rupee, amount: '10', day_of_month: '7', start_on: '2027-01-01' });
  const data = w.view('30');
  assert.deepEqual([w.of(data, 'Harbour Bank').amount, w.of(data, 'Lotus Bank').amount], ['990.00', '5000.00']);
  assert.match(data.notes[0].text, /no exchange rate for GBP to INR, INR/);
  const old = saved(w.post({ action: 'create_account', name: 'Old Pot', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0' })).id;
  assert.ok(w.of(w.view('30'), 'Old Pot'));
  saved(w.post({ action: 'close_account', id: old, updated_at: w.runtime.ctx.readAccounts_().find(row => row.id === old).updated_at }));
  assert.equal(w.of(w.view('30'), 'Old Pot'), undefined);
});

test('the period runs over a year end and a February, on the last day of a month too', () => {
  const w = world({ today: '2027-01-31' });
  w.item({ name: 'Rent', subcategory_key: 'rent', from_account_id: w.ids.bank, amount: '100', day_of_month: '31', start_on: '2027-01-01' });
  const data = w.view('30');
  assert.deepEqual(data.days.map(day => day.label), ['Today', 'Sun 28 Feb 2027']);
  assert.equal(w.of(data, 'Harbour Bank').amount, '800.00');
});
