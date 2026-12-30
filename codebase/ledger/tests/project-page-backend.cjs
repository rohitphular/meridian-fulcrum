// 0.63, server side: the page of a project (view_project), the money lines it
// is added up from (lines-core.gs), the lists "of a project" and "No project"
// in Transactions, and the reminder on the form. Every name is invented.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const plain = value => JSON.parse(JSON.stringify(value));

function book() {
  const clock = { now: Date.parse('2026-12-15T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const send = (action, fields = {}) => { clock.now += 1000; return plain(runtime.post({ action, ...fields })); };
  const ok = (action, fields) => { const answer = send(action, fields); assert.equal(answer.ok, true, `${action}: ${JSON.stringify(answer)}`); return answer.data; };
  const ask = (action, params = {}) => plain(runtime.get({ action, ...params }));
  const get = (action, params) => { const answer = ask(action, params); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const project = (name, more = {}) => ok('create_project', { name, type_key: 'property', ...more }).id;
  const account = (name, subtype_key = 'current', more = {}) => ok('create_account', { name, institution: '', subtype_key, currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: ['credit-card', 'mortgage'].includes(subtype_key) ? '-10000' : '10000', ...more }).id;
  const add = (subcategory_key, from, to, amount, project_id, more = {}) => ok('create_transaction', { subcategory_key, ...(from === null ? {} : { from_account_id: from, from_amount: amount }), ...(to === null ? {} : { to_account_id: to, to_amount: amount }),
    occurred_at: '2026-12-10T10:00', ...(project_id === undefined ? {} : { project_id }), ...more }).id;
  const page = id => get('view_project', { id });
  const figure = (data, key) => data.figures.find(entry => entry.key === key)?.amount;
  return { runtime, clock, send, ok, ask, get, project, account, add, page, figure };
}

test('money in, money out and real cost: each kind of transaction counts where it should, and nowhere twice', () => {
  const b = book();
  const flat = b.project('Harbour Flat'), other = b.project('Lakes Trip');
  const bank = b.account('Everyday'), savings = b.account('Pot'), card = b.account('Blue card', 'credit-card'), loan = b.account('Flat loan', 'mortgage'), fund = b.account('Fund', 'stocks-shares');
  b.add('rent-received', null, bank, '900', flat);
  b.add('service-charge', bank, null, '100.10', flat);
  b.add('repairs', card, null, '50', flat);                       // spent, though the card is paid later
  b.add('interest-charged', loan, null, '200', flat);             // a cost, not paid yet
  b.add('debt-repayment', bank, loan, '500', flat);               // paid; the cost was the interest
  b.add('debt-repayment', bank, card, '50', flat);                // paying the card is counted once already
  b.add('move-money', bank, savings, '70', flat);
  b.add('invest', bank, fund, '30', flat);
  b.add('groceries', bank, null, '999', other);
  b.add('groceries', bank, null, '999', '');
  const data = b.page(flat);
  assert.deepEqual(['in', 'out', 'cost'].map(key => b.figure(data, key)), ['900.00', '650.10', '-549.90']);
  assert.deepEqual(data.categories.rows.map(row => [row.name, row.income, row.out, row.cost]), [
    ['Rent received', '900.00', '0.00', '-900.00'], ['Debt repayment', '0.00', '500.00', '0.00'], ['Interest charged', '0.00', '0.00', '200.00'], ['Service charge', '0.00', '100.10', '100.10'], ['Repairs', '0.00', '50.00', '50.00']]);
  assert.deepEqual(data.months.rows.map(row => [row.key, row.income, row.out, row.cost]), [['2026-12', '900.00', '650.10', '-549.90']]);
  assert.ok(data.how.lines.some(line => line.includes('\u00a330.00 put into investments')));
  assert.equal(data.note, '');
  assert.equal(data.latest.rows.length, 5);
  assert.deepEqual([data.latest.link.go, data.latest.link.month, data.latest.link.label], ['transactions:group:project:' + flat, '2026-12', 'See Dec 2026 in Transactions']);
  assert.equal(data.sub, 'Property');
});

test('a loan repaid with no interest recorded says the cost reads too low; a project with nothing says what to do; an unknown one is refused', () => {
  const b = book();
  const flat = b.project('Harbour Flat'), bank = b.account('Everyday'), loan = b.account('Flat loan', 'mortgage');
  const none = b.page(flat);
  assert.deepEqual([none.figures, none.categories.rows, none.budget, none.latest.link], [[], [], null, null]);
  assert.match(none.empty_text, /^Nothing recorded for Harbour Flat yet\./);
  b.add('debt-repayment', bank, loan, '500', flat);
  const data = b.page(flat);
  assert.equal(data.figures[0].note, 'no loan interest recorded');
  assert.ok(data.how.lines.some(line => /reads too low/.test(line)));
  b.add('interest-charged', loan, null, '20', flat);
  assert.ok(!b.page(flat).how.lines.some(line => /reads too low/.test(line)));
  assert.equal(b.ask('view_project', { id: 'nope' }).error, 'project_not_found');
  assert.equal(b.ask('view_project').error, 'project_not_found');
});

test('an amount with no rate is said on the page of the project it is in, and on no other; so is one that has left the sheet', () => {
  const b = book();
  const flat = b.project('Harbour Flat'), other = b.project('Lakes Trip'), bank = b.account('Everyday'), rupees = b.account('Rupees', 'current', { currency_code: 'INR' });
  b.add('repairs', bank, null, '40', flat);
  b.add('repairs', bank, null, '5', other);
  const convert = b.runtime.ctx.convert_;
  b.runtime.ctx.convert_ = (amount, from, to, day) => { if (from !== to) throw new Error('no_rate'); return convert(amount, from, to, day); };
  b.add('repairs', rupees, null, '900', flat);
  const page = id => plain(b.runtime.ctx.viewProject_({ id })).data;
  assert.match(page(flat).note, /no exchange rate for INR/);
  assert.equal(page(flat).note_link.section !== '', true);
  assert.equal(b.figure(page(flat), 'cost'), '40.00');
  assert.deepEqual([page(other).note, page(other).note_link], ['', null]);
  b.runtime.ctx.currentCutoff_ = () => '2026-09-01';
  b.runtime.ctx.storeReports_([{ report_key: 'history-lines', period: 'all', generated_at: '2026-12-14T00:00:00.000Z',
    payload: JSON.stringify({ display_currency: 'GBP', cutoff: '2026-09-01', pages: 1, names: ['no-rate:EUR', 'repairs', bank, other], rows: [['2026-08', 0, 1, 2, -1, 3, -1, 0, 1]] }) }]);
  assert.match(page(other).note, /no exchange rate for EUR/);
  assert.doesNotMatch(page(flat).note, /EUR/);
});

test('the budget is set against the real cost: what is left, then what it is over by; a closed project keeps its page', () => {
  const b = book();
  const trip = b.project('Lakes Trip', { type_key: 'trip', budget_amount: '100', currency_code: 'GBP' }), bank = b.account('Everyday');
  b.add('flights', bank, null, '80', trip);
  assert.deepEqual(b.page(trip).budget.rows.map(row => [row.label, row.text, row.small, row.bar.tone]), [['\u00a380.00 of \u00a3100.00', '\u00a320.00 left', '80%', '']]);
  b.add('accommodation', bank, null, '45', trip);
  const over = b.page(trip);
  assert.deepEqual(over.budget.rows.map(row => [row.text, row.bar.tone, row.bar.percent]), [['\u00a325.00 over', 'over', '100.00']]);
  assert.equal(over.figures.find(entry => entry.key === 'budget').note, '\u00a325 over');
  const row = b.get('view_projects').rows[0];
  b.ok('close_project', { id: trip, expected_updated_at: row.updated_at });
  assert.match(b.page(trip).sub, /closed/);
  assert.equal(b.figure(b.page(trip), 'cost'), '125.00');
});

test('older months come from the history report only when it is about the same days and currency; else the page says what is missing', () => {
  const b = book();
  const flat = b.project('Harbour Flat'), bank = b.account('Everyday');
  b.add('repairs', bank, null, '40', flat);
  const names = ['spent', 'repairs', bank, flat];
  const store = (cutoff, more = {}) => {
    b.runtime.ctx.currentCutoff_ = () => cutoff;
    b.runtime.ctx.storeReports_([{ report_key: 'history-lines', period: 'all', generated_at: '2026-12-14T00:00:00.000Z',
      payload: JSON.stringify({ display_currency: 'GBP', cutoff: '2026-09-01', pages: 1, names, rows: [['2026-08', 0, 1, 2, -1, 3, -1, 1234, 2]], ...more }) }]);
    b.runtime.ctx.forgetReports_();
    return plain(b.runtime.ctx.viewProject_({ id: flat })).data;
  };
  const whole = store('2026-09-01');
  assert.deepEqual([b.figure(whole, 'cost'), whole.note, whole.months.rows.map(row => row.key)], ['52.34', '', ['2026-12', '2026-08']]);
  for (const [cutoff, more, words] of [['2026-10-01', {}, /next sync/], ['2026-09-01', { display_currency: 'INR' }, /worked out in INR/], ['2026-09-01', { pages: 2 }, /could not be read/]]) {
    const part = store(cutoff, more);
    assert.equal(b.figure(part, 'cost'), '40.00');
    assert.match(part.note, words);
    assert.match(part.note, /^Only what happened from 1 /);
  }
});

test('Transactions lists one project, or what has none: an adjustment never counts as having none, and there is no such choice without a project', () => {
  const b = book();
  const bank = b.account('Everyday');
  b.add('groceries', bank, null, '5', undefined);
  const kinds = () => b.get('view_transactions', { month: '2026-12' }).kinds.map(kind => kind.kind_key);
  assert.ok(!kinds().includes('no-project'));
  const flat = b.project('Harbour Flat');
  assert.equal(kinds().at(-1), 'no-project');
  const inside = b.add('repairs', bank, null, '7', flat);
  const ids = params => b.get('view_transactions', { month: '2026-12', ...params }).days.flatMap(day => day.rows.map(row => row.id));
  assert.deepEqual(ids({ group: 'project:' + flat }), [inside]);
  assert.equal(ids({ kind: 'no-project' }).includes(inside), false);
  assert.equal(ids({ kind: 'no-project' }).length, 1);
  const one = b.get('view_transactions', { month: '2026-12', group: 'project:' + flat });
  assert.deepEqual([one.filter.group_value, one.summary], ['Harbour Flat', '1 transaction \u00b7 in \u00a30 \u00b7 out \u00a37']);
  assert.match(b.get('view_transactions', { month: '2026-11', kind: 'no-project' }).empty_text, /No project/);
});

test('the form reminds of a project for the categories that nearly always have one, and saves either way', () => {
  const b = book();
  b.project('Harbour Flat');
  const bank = b.account('Everyday');
  const of = key => b.get('get_options').add_form.categories.find(entry => entry.subcategory_key === key).project_reminder;
  assert.equal(of('repairs'), 'This category usually belongs to a project. Choose one, or save it with none.');
  assert.equal(of('groceries'), '');
  const known = b.get('get_options').add_form.categories.map(entry => entry.subcategory_key);
  for (const key of plain(vm.runInContext('PROJECT_LIKELY', b.runtime.ctx))) assert.ok(known.includes(key), key);
  assert.equal(b.send('create_transaction', { subcategory_key: 'repairs', from_account_id: bank, from_amount: '5', occurred_at: '2026-12-10T10:00' }).ok, true);
});
