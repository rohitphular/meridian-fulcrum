// 0.64, server side: Explore (view_explore). One measure over one period,
// grouped by one thing and narrowed by any others. Every name is invented.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');
const { world } = require('./support/sample-world.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
const pence = text => Math.round(Number(text) * 100);

// A book with two projects, a loan, a card, two people, a second currency and months from August to December.
function book(today = '2026-12-15T10:00:00Z') {
  const clock = { now: Date.parse(today) };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const ok = (action, fields = {}) => { clock.now += 1000; const answer = plain(runtime.post({ action, ...fields })); assert.equal(answer.ok, true, `${action}: ${JSON.stringify(answer)}`); return answer.data; };
  const get = (action, params = {}) => { const answer = plain(runtime.get({ action, ...params })); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const account = (name, subtype_key, opening_balance, currency_code = 'GBP') => ok('create_account', { name, institution: '', subtype_key, currency_code, ownership_percent: '100', tracking_from: '2026-07-24', opening_balance }).id;
  const add = (subcategory_key, from, to, amount, day, more = {}) => ok('create_transaction', { subcategory_key, ...(from ? { from_account_id: from, from_amount: amount } : {}), ...(to ? { to_account_id: to, to_amount: amount } : {}), occurred_at: day + 'T10:00', ...more }).id;
  const explore = params => get('view_explore', params);
  return { runtime, clock, ok, get, account, add, explore };
}

function seeded() {
  const b = book();
  const flat = b.ok('create_project', { name: 'Harbour Flat', type_key: 'property' }).id, trip = b.ok('create_project', { name: 'Lakes Trip', type_key: 'trip' }).id;
  const bank = b.account('Everyday', 'current', '10000'), card = b.account('Blue card', 'credit-card', '-10'), loan = b.account('Flat loan', 'mortgage', '-90000');
  const people = b.get('view_beneficiaries').rows.map(row => row.key ?? row.beneficiary_key);
  const friend = b.ok('create_beneficiary', { beneficiary_value: 'Asha', relationship_key: 'friend' }).beneficiary_key ?? b.get('view_beneficiaries').rows.map(row => row.key ?? row.beneficiary_key).find(key => !people.includes(key));
  for (const month of ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12']) {
    b.add('monthly-pay', null, bank, '2000', month + '-01');
    b.add('rent-received', null, bank, '900.10', month + '-02', { project_id: flat });
    b.add('interest-charged', loan, null, '310.07', month + '-03', { project_id: flat });
    b.add('debt-repayment', bank, loan, '500', month + '-04', { project_id: flat });
    b.add('groceries', card, null, '33.33', month + '-05', { payee_name: 'Corner Shop', beneficiaries: [people[0], friend] });
    b.add('debt-repayment', bank, card, '33.33', month + '-06');
  }
  b.add('repairs', bank, null, '120', '2026-10-10', { project_id: flat, payee_name: 'Fixer' });
  b.add('flights', bank, null, '400', '2026-12-10', { project_id: trip });
  return { ...b, flat, trip, bank, card, loan, friend };
}

const totalOf = data => data.figures.find(entry => entry.key === 'total')?.amount;
const sumOf = data => data.list.rows.reduce((sum, row) => sum + pence(row.amount), 0);

test('whatever it is grouped by, over any period and for any measure, the rows add up to the total and each month to its own', () => {
  const b = seeded();
  const first = b.explore();
  assert.deepEqual([first.measure.value, first.by.value, first.span.value, first.sub], ['spending', 'group', '6m', 'Spending by category group \u00b7 Jul 2026 to Dec 2026']);
  for (const span of first.span.options) for (const measure of first.measure.options) {
    const totals = new Set();
    for (const by of first.by.options) {
      if (by.value === 'person' && measure.value !== 'spending') continue;
      const data = b.explore({ span: span.value, measure: measure.value, by: by.value });
      assert.equal(sumOf(data), pence(totalOf(data)), `${span.value} ${measure.value} ${by.value}`);
      totals.add(totalOf(data));
    }
    assert.equal(totals.size, 1, `${span.value} ${measure.value}: ${[...totals]}`);
  }
  assert.equal(b.explore({ by: 'type' }).list.rows.find(row => row.key === '-').name, 'No project');
  assert.deepEqual(b.explore({ by: 'month', span: '6m' }).list.rows.map(row => row.key), ['2026-12', '2026-11', '2026-10', '2026-09', '2026-08']);
});

test('narrowed to one project over all time it says what the page of the project says', () => {
  const b = seeded();
  for (const id of [b.flat, b.trip]) {
    const page = b.get('view_project', { id }), of = key => page.figures.find(entry => entry.key === key).amount;
    for (const key of ['cost', 'in', 'out']) assert.equal(totalOf(b.explore({ project: id, span: 'all', measure: key })) ?? '0.00', of(key), key);
    const rows = b.explore({ project: id, span: 'all', measure: 'cost', by: 'sub' }).list.rows.map(row => [row.key, row.amount]).sort();
    assert.deepEqual(rows, page.categories.rows.filter(row => row.income !== '0.00' || row.cost !== '0.00').map(row => [row.key, row.cost]).sort());
  }
});

test('one month of spending and of income is what Home says of it, in a book of several currencies', () => {
  const w = world();
  for (const month of ['2026-10', '2026-11', '2026-12']) {
    const tiles = Object.fromEntries(w.get('view_home', { month }).data.tiles.map(tile => [tile.key, tile.amount]));
    for (const [measure, tile] of [['spending', 'spending'], ['in', 'income']]) {
      const data = w.get('view_explore', { span: 'all', by: 'month', measure }).data;
      assert.equal(data.list.rows.find(row => row.key === month)?.amount ?? '0.00', tiles[tile], `${month} ${tile}`);
    }
  }
});

test('a row opens into the next thing, one filter at a time, until the transactions behind it are all that is left', () => {
  const b = seeded();
  let params = { span: '6m', by: 'type' };
  const path = [];
  for (let n = 0; n < 8; n++) {
    const data = b.explore(params), row = data.list.rows[0];
    path.push([data.by.value, row.name]);
    if (row.open === null) break;
    params = { ...params, [row.open.filter]: row.key, by: row.open.by };
  }
  assert.deepEqual(path.map(step => step[0]), ['type', 'project', 'group', 'sub', 'payee', 'month', 'month']);
  const last = b.explore(params);
  assert.deepEqual(last.filters.map(filter => filter.key), ['group', 'sub', 'payee', 'project', 'type', 'month']);
  assert.equal(last.latest.title, '1 transaction');
  assert.equal(last.latest.rows[0].title, 'Interest charged');
  assert.equal(b.explore().latest, null, 'no list under a figure of the whole book');
  // What there is to choose from is what there is, and never a thing chosen already.
  const some = b.explore({ sub: 'groceries' });
  assert.ok(!some.narrow.groups.some(group => group.label === 'Category'));
  assert.deepEqual(some.narrow.groups.find(group => group.label === 'Payee').options.map(one => one.label), ['Corner Shop']);
});

test('for a beneficiary only spending is offered, whatever was asked, and their share is what the split says', () => {
  const b = seeded();
  const data = b.explore({ measure: 'in', by: 'person', span: 'all', sub: 'groceries' });
  assert.deepEqual([data.measure.value, data.measure.options.length], ['spending', 1]);
  assert.ok(data.how.lines.some(line => /shared out between beneficiaries/.test(line)));
  // 33.33 in halves is 16.67 and 16.66, five times over.
  assert.deepEqual(data.list.rows.map(row => row.amount).sort(), ['83.30', '83.35']);
  assert.equal(b.explore({ person: b.friend, span: 'all' }).measure.value, 'spending');
});

test('the period before is compared only when it was recorded from its start; months have none; the rows then add up to it as well', () => {
  const b = seeded();
  const two = b.explore({ span: 'month' });
  assert.equal(two.figures.find(entry => entry.key === 'before').note, 'Nov 2026');
  // The interest and the food are the same each month; the flights are new.
  assert.deepEqual(two.list.rows.map(row => [row.name, row.cells.change]), [['Travel', '+\u00a3400.00'], [two.list.rows[1].name, 'same'], [two.list.rows[2].name, 'same']]);
  const last = b.explore({ span: 'last', by: 'sub' });
  assert.deepEqual(last.list.rows.find(row => row.key === 'repairs').cells, { share: '0%', before: '\u00a3120.00', change: '\u2212\u00a3120.00' });
  // Nothing in the period itself: the figures say so beside the period before, and the rows still add up.
  const gone = b.explore({ span: 'last', sub: 'repairs' });
  assert.deepEqual([totalOf(gone), gone.figures.find(entry => entry.key === 'before').amount, sumOf(gone)], ['0.00', '120.00', 0]);
  for (const params of [{ span: '3m' }, { span: 'all' }, { span: 'month', by: 'month' }]) assert.ok(!b.explore(params).figures.some(entry => entry.key === 'before'), JSON.stringify(params));
});

test('the longest list ends in one row of all the others, and still adds up; a merged payee is one row', () => {
  const b = book();
  const bank = b.account('Everyday', 'current', '10000');
  for (let n = 0; n < 65; n++) b.add('groceries', bank, null, String(100 - n), '2026-12-01', { payee_name: `Shop ${String.fromCharCode(65 + n % 26)}${n}` });
  const data = b.explore({ by: 'payee', span: 'month' });
  assert.deepEqual([data.list.rows.length, data.list.rows.at(-1).name, data.list.rows.at(-1).open], [61, '5 others', null]);
  assert.equal(sumOf(data), pence(totalOf(data)));
  // Every one of them can still be chosen.
  assert.equal(data.narrow.groups.find(group => group.label === 'Payee').options.length, 65);
  const [one, two] = b.get('view_payees').rows;
  b.ok('merge_payee', { from_id: one.id, into_id: two.id, expected_updated_at: one.updated_at });
  assert.ok(!b.explore({ by: 'payee', span: 'month' }).list.rows.some(row => row.name === one.name));
});

test('a new month is asked about on its first day, though nothing was written; a day ahead, in the next month, is in all time', () => {
  const b = book('2026-12-31T23:30:00Z');
  const bank = b.account('Everyday', 'current', '10000');
  b.add('groceries', bank, null, '5', '2026-12-01');
  b.add('groceries', bank, null, '7', '2027-01-01');
  assert.equal(totalOf(b.explore({ span: 'all' })), '12.00');
  assert.equal(totalOf(b.explore({ span: 'month' })), '5.00');
  b.clock.now = Date.parse('2027-01-01T00:10:00Z');
  assert.equal(totalOf(b.explore({ span: 'month' })), '7.00');
});

test('an older month that is missing is said only for a period that needs it; nothing there says what to do; without projects they are not offered', () => {
  const b = book();
  const none = b.explore();
  assert.deepEqual([none.figures, none.list.rows, none.empty_text], [[], [], 'Nothing recorded in this period yet.']);
  assert.ok(!none.by.options.some(one => one.value === 'project' || one.value === 'type'));
  const bank = b.account('Everyday', 'current', '10000');
  b.add('groceries', bank, null, '5', '2026-12-01');
  assert.match(b.explore({ sub: 'repairs' }).empty_text, /Remove one/);
  b.runtime.ctx.currentCutoff_ = () => '2026-09-01';
  const note = span => plain(b.runtime.ctx.viewExplore_({ span })).data.note;
  assert.deepEqual([note('month'), note('last')], ['', '']);
  assert.match(note('6m'), /^Only what happened from 1 Sep/);
  assert.match(note('all'), /next sync/);
  // What has left the sheet cannot be listed, so what is listed is not counted as if it were all.
  const listed = span => plain(b.runtime.ctx.viewExplore_({ span, sub: 'groceries' })).data.latest.title;
  assert.deepEqual([listed('month'), listed('6m')], ['1 transaction', 'Newest transactions']);
  // Anything it does not know is as if it was not asked.
  const odd = b.explore({ span: 'x', by: 'x', measure: 'x' });
  assert.deepEqual([odd.span.value, odd.by.value, odd.measure.value], ['6m', 'group', 'spending']);
});

test('custom dates (0.66): to the day while the sheet has them, in either order, beside as many days before; whole months beside whole months', () => {
  const b = book();
  const bank = b.account('Everyday', 'current', '10000');
  for (const [day, amount] of [['2026-10-31', '1'], ['2026-11-01', '2'], ['2026-11-30', '4'], ['2026-12-02', '8'], ['2026-12-03', '16'], ['2026-12-05', '32'], ['2026-12-06', '64']]) b.add('groceries', bank, null, amount, day);
  const of = (span, more = {}) => { const data = b.explore({ span, ...more }); return [data.sub.split(' \u00b7 ')[1], totalOf(data), data.figures.find(entry => entry.key === 'before')?.amount ?? null]; };
  assert.deepEqual(of('2026-12-03_2026-12-05'), ['3 Dec to 5 Dec 2026', '48.00', '12.00']);
  assert.deepEqual(of('2026-12-05_2026-12-03'), ['3 Dec to 5 Dec 2026', '48.00', '12.00']);
  assert.deepEqual(of('2026-12-06_2026-12-06'), ['6 Dec 2026', '64.00', '32.00']);
  assert.deepEqual(of('2026-11-01_2026-11-30'), ['Nov 2026', '6.00', '1.00']);
  assert.deepEqual(of('2026-10-31_2026-11-01'), ['31 Oct to 1 Nov 2026', '3.00', '0.00']);
  const first = b.explore({ span: 'custom' });
  assert.deepEqual([first.span.value, first.custom.from, first.custom.to], ['2026-12-01_2026-12-15', { label: 'From', value: '2026-12-01' }, { label: 'To', value: '2026-12-15' }]);
  assert.equal(totalOf(first), '120.00');
  // What is no date is as if none was given; no other period has dates to change.
  assert.equal(b.explore({ span: '2026-02-30_2026-12-05' }).custom.from.value, '2026-12-01');
  const plainly = b.explore({ span: '6m' });
  assert.deepEqual([plainly.span.value, plainly.span.options.length, plainly.custom.from.value, plainly.custom.to.value], ['6m', first.span.options.length - 1, '2026-12-01', '2026-12-15'], 'the box starts from this month so far');
  for (const by of first.by.options) { const data = b.explore({ span: '2026-11-01_2026-12-05', by: by.value }); assert.equal(sumOf(data), pence(totalOf(data)), by.value); }
});

test('custom dates in months that have left the sheet are whole months, and the screen says so', () => {
  const b = book();
  const bank = b.account('Everyday', 'current', '10000');
  b.add('groceries', bank, null, '5', '2026-11-03');
  b.runtime.ctx.currentCutoff_ = () => '2026-11-01';
  const rows = [['2026-08', 0, 1, -1, -1, -1, -1, 700, 1], ['2026-09', 0, 1, -1, -1, -1, -1, 1100, 1], ['2026-10', 0, 1, -1, -1, -1, -1, 1300, 1]];
  b.runtime.ctx.reportOf_ = key => (key === 'history-lines' ? { generated_at: 'x', payload: { display_currency: 'GBP', cutoff: '2026-11-01', pages: 1, names: ['spent', 'groceries'], rows } } : null);
  const of = span => plain(b.runtime.ctx.viewExplore_({ span })).data;
  const mixed = of('2026-10-20_2026-11-03');
  assert.deepEqual([mixed.custom.from.value, mixed.custom.to.value, totalOf(mixed)], ['2026-10-01', '2026-11-03', '18.00']);
  assert.equal(mixed.note, 'Days before 1 Nov 2026 are kept as whole months, so this counts 1 Oct to 3 Nov 2026.');
  assert.ok(!mixed.figures.some(entry => entry.key === 'before'), 'the days before are not known one by one');
  const old = of('2026-09-10_2026-09-12');
  assert.deepEqual([old.custom.to.value, totalOf(old), old.figures.find(entry => entry.key === 'before').amount], ['2026-09-30', '11.00', '7.00']);
  // To the day where the days are known, nothing is said.
  assert.equal(of('2026-11-02_2026-11-05').note, '');
});
