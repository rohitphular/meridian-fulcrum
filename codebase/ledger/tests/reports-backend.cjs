// Task 17, server side: the reports tab. Only the local job may write it
// (write_reports); view_report reads one report back as it was written; Home
// lists the months that have left the sheet; Payees and Debts show all-time
// figures beside the sheet's own. Until a report has been written every
// screen answers exactly as it did before. Refusals are tested first.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const SECRET = 'test-job-secret-0123456789abcdef';
const CUTOFF = '2026-08-01';
const AT = '2026-11-19T12:30:00.000Z';

// Today is 19 November 2026. June and July are the months a sync moves out.
function setup({ secret = SECRET, now = '2026-11-19T12:00:00Z' } = {}) {
  const clock = { now: Date.parse(now) };
  const runtime = gasRuntime({ clock, properties: secret === null ? {} : { LEDGER_JOB_SECRET: secret } });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const account = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-06-01', opening_balance: '0', ...fields }).id;
  const ids = {
    bank: account({ name: 'Bank', opening_balance: '1000' }),
    card: account({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-400' }),
  };
  const add = fields => post({ action: 'create_transaction', ...fields }).id;
  const tx = {
    julyPay: add({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '2100', occurred_at: '2026-07-01T09:00', payee_name: 'Acme Works' }),
    julyShop: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '80', occurred_at: '2026-07-05T18:30', payee_name: 'Corner Shop' }),
    julyOnce: add({ subcategory_key: 'eating-out', from_account_id: ids.bank, from_amount: '12', occurred_at: '2026-07-06T20:00', payee_name: 'Old Cafe' }),
    julyInterest: add({ subcategory_key: 'interest-charged', from_account_id: ids.card, from_amount: '15', occurred_at: '2026-07-28T10:00' }),
    novShop: add({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '54.20', occurred_at: '2026-11-03T18:30', payee_name: 'Corner Shop' }),
    novInterest: add({ subcategory_key: 'interest-charged', from_account_id: ids.card, from_amount: '5', occurred_at: '2026-11-10T10:00' }),
  };
  const tab = name => runtime.sheets.find(sheet => sheet.name === name);
  const objects = name => { const sheet = tab(name); if (!sheet) return []; const [headers, ...rows] = sheet.rows; return rows.filter(row => row.some(cell => cell !== '')).map(row => Object.fromEntries(headers.map((header, i) => [header, row[i]]))); };
  const payee = name => objects('payees').find(row => row.name === name);
  // A session lasts minutes; a test that moves the clock on by days signs in again.
  let token = null;
  const get = params => runtime.get(token === null ? params : { ...params, token });
  const view = (action, more = {}) => { const response = get({ action, ...more }); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const moveTo = iso => { clock.now = Date.parse(iso); token = runtime.ctx.createSession_().token; };
  const job = body => { clock.now += 1000; return runtime.post({ job_secret: SECRET, ...body }); };
  // What a sync does to the sheet, in its order: checkpoints, prune, reports.
  const prune = () => {
    const iso = value => runtime.ctx.isoText_(value);
    const old = objects('transactions').filter(row => String(row.occurred_at).slice(0, 10) < CUTOFF);
    const bank = 1000 + 2100 - 80 - 12, card = -400 - 15;
    assert.equal(job({ action: 'write_checkpoints', checkpoint_on: CUTOFF, checkpoints: [{ account_id: ids.bank, balance: bank.toFixed(2) }, { account_id: ids.card, balance: card.toFixed(2) }] }).ok, true);
    const gone = new Set(old.map(row => row.id));
    // Each row with its updated_at and its values as Postgres holds them.
    const proof = name => row => [row.id, { updated_at: iso(row.updated_at), values: Object.fromEntries(Object.entries(runtime.ctx.prunedColumnKinds_()[name]).map(([column, kind]) => [column, runtime.ctx.proofText_(row[column], kind)])) }];
    const pruned = job({ action: 'prune_before', cutoff: CUTOFF, rows: {
      transactions: Object.fromEntries(old.map(proof('transactions'))),
      transaction_beneficiaries: Object.fromEntries(objects('transaction_beneficiaries').filter(row => gone.has(row.transaction_id)).map(proof('transaction_beneficiaries'))),
      exchange_rates: Object.fromEntries(objects('exchange_rates').filter(row => row.rate_on < CUTOFF).map(proof('exchange_rates'))),
    } });
    assert.equal(pruned.ok, true, JSON.stringify(pruned));
  };
  const reports = (currency = 'GBP') => [
    { report_key: 'monthly-summary', period: '2026-07', payload: month(currency, '2026-07', '2100.00', '107.00', '0.00', '0.00', '1993.00') },
    { report_key: 'monthly-summary', period: '2026-06', payload: month(currency, '2026-06', '0.00', '120.50', '50.00', '25.00', '-195.50') },
    { report_key: 'monthly-summary', period: '2026-11', payload: month(currency, '2026-11', '0.00', '59.20', '0.00', '0.00', '-59.20') },
    { report_key: 'payee-totals', period: 'all', payload: {
      display_currency: currency, currency, columns: ['id', 'name', 'used', 'spent', 'received', 'first_on', 'last_on'],
      rows: [
        [payee('Corner Shop').id, 'Corner Shop', 2, '134.20', '0.00', '2026-07-05', '2026-11-03'],
        [payee('Old Cafe').id, 'Old Cafe', 1, '12.00', '0.00', '2026-07-06', '2026-07-06'],
        [payee('Acme Works').id, 'Acme Works', 1, '0.00', '2100.00', '2026-07-01', '2026-07-01'],
      ],
      other: null, total: { payees: 3, used: 4, spent: '146.20', received: '2100.00' }, missing_rates: [],
    } },
    { report_key: 'debt-cost', period: 'all', payload: { display_currency: currency, rows: [{ id: ids.card, name: 'Card', currency: 'GBP', borrowed: '0.00', repaid: '0.00', interest_and_fees: '20.00' }], missing_rates: [] } },
  ];
  const write = (list = reports(), at = AT) => job({ action: 'write_reports', generated_at: at, reports: list });
  const snapshot = () => JSON.stringify(runtime.sheets.filter(sheet => sheet.name !== 'audit_access').map(sheet => [sheet.name, sheet.rows]));
  return { runtime, clock, post, ids, tx, tab, objects, payee, get, view, moveTo, job, prune, reports, write, snapshot };
}

function month(currency, period, income, spending, debt_repaid, invested, left_over) {
  return { display_currency: currency, currency, month: period, count: 1, income, spending, essential: spending, discretionary: '0.00', debt_repaid, invested, borrowed: '0.00', left_over, categories: [], missing_rates: [] };
}

function refusedUnchanged(world, send, error) {
  const before = world.snapshot();
  const response = send();
  assert.deepEqual([response.ok, response.error], [false, error], JSON.stringify(response));
  assert.equal(typeof response.message, 'string');
  assert.equal(world.snapshot(), before, 'a refused request wrote something');
  return response;
}

const debtOf = (data, name) => data.debts.find(row => row.name === name);
const payeeRow = (data, name) => data.rows.find(row => row.name === name);

// ── Before any report ─────────────────────────────────────────────────────────

test('with no reports view_report answers report_missing, and reading never makes the reports tab', () => {
  const world = setup();
  for (const params of [{ report_key: 'monthly-summary' }, { report_key: 'payee-totals', period: 'all' }, { report_key: '' }, {}]) {
    const response = world.get({ action: 'view_report', ...params });
    assert.deepEqual([response.ok, response.error], [false, 'report_missing']);
    assert.equal(response.message, 'That report has not been made yet. Reports are made by a sync from your machine.');
  }
  world.view('view_home'); world.view('view_payees'); world.view('view_debts'); world.view('view_settings');
  assert.equal(world.tab('reports'), undefined);
});

test('with no reports every screen answers as before: Home lists no earlier months, Payees and Debts show the sheet\u2019s own figures', () => {
  const world = setup();
  const home = world.view('view_home', { month: '2026-11' });
  assert.deepEqual(home.earlier_months, []);
  assert.deepEqual([home.earlier.title, home.earlier.sub, home.earlier.old, home.earlier.note], ['Earlier months', '', false, '']);
  const payees = world.view('view_payees');
  assert.equal(payees.summary.split(' \u00b7 ')[0] + '. ' + payees.covers_text, '3 payees. Totals cover everything recorded.');
  assert.deepEqual(payees.report, { exists: false, old: false, note: 'All-time figures appear after the first sync.' });
  assert.equal(payees.rows.every(row => row.all_time === null), true);
  assert.equal(payeeRow(payees, 'Corner Shop').line.includes('all time'), false);
  const debts = world.view('view_debts');
  assert.match(debtOf(debts, 'Card').more, /Interest and fees so far £20$/);
  assert.equal(debtOf(debts, 'Card').cost_source, 'sheet');
  assert.deepEqual(debts.report, { exists: false, old: false, note: '' });
  assert.deepEqual(world.view('view_settings').sync.rows.at(-1), { label: 'Reports', text: 'None yet. All-time figures appear after the first sync.' });
});

test('after a prune and before the first report, the screens say their totals cover the months in the sheet', () => {
  const world = setup();
  world.prune();
  const home = world.view('view_home', { month: '2026-11' });
  assert.deepEqual(home.earlier_months, []);
  const payees = world.view('view_payees');
  assert.equal(payees.summary.split(' \u00b7 ')[0] + '. ' + payees.covers_text, '3 payees. Totals cover the months in the sheet.');
  assert.deepEqual(payees.report, { exists: false, old: false, note: 'All-time totals appear after the next sync.' });
  const debts = world.view('view_debts');
  assert.match(debtOf(debts, 'Card').more, /Interest and fees so far £5 \(months in the sheet\)$/);
  assert.equal(debts.report.note, 'Interest and fees so far covers the months in the sheet. All-time figures appear after the next sync.');
});

// ── write_reports: refusals first ─────────────────────────────────────────────

test('write_reports is the local job\u2019s alone: app credentials, a wrong secret, no secret set and no session are all refused with nothing written', () => {
  const world = setup();
  const body = { action: 'write_reports', generated_at: AT, reports: world.reports() };
  // The app's own session, without the job's secret.
  assert.match(refusedUnchanged(world, () => world.runtime.post(body), 'job_only').message, /local sync job/);
  refusedUnchanged(world, () => world.runtime.post({ ...body, job_secret: 'not-the-secret-0123456789abcdef' }), 'job_only');
  // The secret without a session.
  const anon = world.runtime.anon.post({ ...body, job_secret: SECRET });
  assert.equal(anon.ok, false);
  assert.equal(world.tab('reports'), undefined);
  const unset = setup({ secret: null });
  refusedUnchanged(unset, () => unset.runtime.post({ ...body, reports: [], job_secret: SECRET }), 'job_not_setup');
  // It is a POST only.
  assert.equal(world.get({ action: 'write_reports', job_secret: SECRET, generated_at: AT }).ok, false);
  assert.equal(world.tab('reports'), undefined);
});

test('write_reports refuses anything it cannot store exactly, and one bad entry stops the whole write', () => {
  const world = setup();
  assert.equal(world.write().ok, true);
  const good = () => world.reports();
  const one = change => { const list = good(); Object.assign(list[0], change); return list; };
  const cases = [
    { generated_at: '2026-11-19 12:30', reports: good() },
    { generated_at: '', reports: good() },
    { generated_at: '2026-13-45T99:00:00Z', reports: good() },
    { generated_at: AT },
    { generated_at: AT, reports: 'all' },
    { generated_at: AT, reports: one({ report_key: 'Monthly Summary' }) },
    { generated_at: AT, reports: one({ report_key: '=SUM(A1)' }) },
    { generated_at: AT, reports: one({ report_key: '' }) },
    { generated_at: AT, reports: one({ period: '2026-7' }) },
    { generated_at: AT, reports: one({ period: '2026-13' }) },
    { generated_at: AT, reports: one({ period: 'ALL' }) },
    { generated_at: AT, reports: one({ period: 202607 }) },
    { generated_at: AT, reports: one({ payload: 'text' }) },
    { generated_at: AT, reports: one({ payload: [] }) },
    { generated_at: AT, reports: one({ payload: null }) },
    { generated_at: AT, reports: one({ payload: { income: '1.00' } }) },
    { generated_at: AT, reports: one({ payload: { display_currency: 'GBP', note: 'x'.repeat(46000) } }) },
    // The same report and period twice.
    { generated_at: AT, reports: [...good(), good()[0]] },
    { generated_at: AT, reports: [null] },
  ];
  for (const body of cases) {
    const response = refusedUnchanged(world, () => world.job({ action: 'write_reports', ...body }), 'reports_invalid');
    assert.equal(response.message, 'The reports sent were not valid, so nothing was written.');
  }
});

// ── write_reports: what it writes ─────────────────────────────────────────────

test('write_reports makes the tab with its columns and the sync columns, one row per report and period, the period kept as text', () => {
  const world = setup();
  const answer = world.write();
  assert.deepEqual([answer.ok, answer.data], [true, { generated_at: AT, written: 5 }]);
  const sheet = world.tab('reports');
  assert.deepEqual([...sheet.rows[0].slice(0, 4)], ['report_key', 'period', 'generated_at', 'payload']);
  for (const column of ['id', 'created_at', 'updated_at', 'deleted_at']) assert.ok(sheet.rows[0].includes(column), column);
  assert.equal(sheet.formulas, 0);
  const rows = world.objects('reports');
  assert.deepEqual(rows.map(row => [row.report_key, row.period, row.generated_at]), [
    ['monthly-summary', '2026-07', AT], ['monthly-summary', '2026-06', AT], ['monthly-summary', '2026-11', AT], ['payee-totals', 'all', AT], ['debt-cost', 'all', AT]]);
  assert.equal(rows.every(row => typeof row.period === 'string' && row.id !== '' && row.deleted_at === ''), true);
  assert.deepEqual(JSON.parse(rows[0].payload), world.reports()[0].payload);
  assert.equal(new Set(rows.map(row => row.id)).size, 5);
});

test('a second write replaces every row: same rows, the new time, no twins, and a period that is no longer sent is gone', () => {
  const world = setup();
  world.write();
  const later = '2026-11-20T08:00:00.000Z';
  assert.equal(world.write(world.reports(), later).data.written, 5);
  let rows = world.objects('reports');
  assert.equal(rows.length, 5);
  assert.equal(rows.every(row => row.generated_at === later), true);
  // June's only transaction was deleted: the job no longer sends June.
  const without = world.reports().filter(entry => entry.period !== '2026-06');
  assert.equal(world.write(without, later).data.written, 4);
  rows = world.objects('reports');
  assert.deepEqual(rows.map(row => row.period), ['2026-07', '2026-11', 'all', 'all']);
  assert.equal(world.tab('reports').rows.length, 6, 'the old fifth row is blanked, not left behind');
  assert.equal(world.get({ action: 'view_report', report_key: 'monthly-summary', period: '2026-06' }).error, 'report_missing');
  // No reports at all empties the tab.
  assert.equal(world.write([], later).data.written, 0);
  assert.equal(world.objects('reports').length, 0);
  assert.equal(world.get({ action: 'view_report', report_key: 'monthly-summary' }).error, 'report_missing');
});

test('a payload that starts like a formula is stored as text, and a report the screens do not know is kept and can be read', () => {
  const world = setup();
  const list = [{ report_key: 'net-worth', period: '2026-07', payload: { display_currency: 'GBP', currency: 'GBP', net_worth: '2593.00', note: '=HYPERLINK("x")' } }];
  assert.equal(world.write(list).ok, true);
  assert.equal(world.tab('reports').formulas, 0);
  const data = world.view('view_report', { report_key: 'net-worth', period: '2026-07' });
  assert.deepEqual(data.payload, list[0].payload);
});

// ── view_report ───────────────────────────────────────────────────────────────

test('view_report returns the payload as written, when it was generated, and the periods the report has', () => {
  const world = setup();
  world.write();
  const data = world.view('view_report', { report_key: 'monthly-summary', period: '2026-07' });
  assert.deepEqual(data.payload, world.reports()[0].payload);
  assert.deepEqual([data.report_key, data.period, data.generated_at, data.generated_text, data.old, data.old_text], ['monthly-summary', '2026-07', AT, '19 Nov 2026, 12:30', false, '']);
  assert.deepEqual(data.periods, ['2026-11', '2026-07', '2026-06']);
  assert.deepEqual(data.currency, { code: 'GBP', mismatch: false, text: '' });
  // Without a period: the newest month, or `all` for a report that has it.
  assert.equal(world.view('view_report', { report_key: 'monthly-summary' }).period, '2026-11');
  assert.equal(world.view('view_report', { report_key: 'payee-totals' }).period, 'all');
  for (const params of [{ report_key: 'monthly-summary', period: '2026-05' }, { report_key: 'no-such-report' }, { report_key: 'payee-totals', period: '2026-07' }]) {
    assert.equal(world.get({ action: 'view_report', ...params }).error, 'report_missing');
  }
  // It needs a session like every other read.
  assert.equal(world.runtime.anon.get({ action: 'view_report', report_key: 'monthly-summary' }).ok, false);
});

test('a report more than 7 days old is marked old and says to sync; at 7 days it is not', () => {
  const world = setup();
  world.write();
  world.moveTo('2026-11-26T12:00:00Z');
  assert.equal(world.view('view_report', { report_key: 'monthly-summary' }).old, false);
  world.moveTo('2026-11-27T12:00:00Z');
  const data = world.view('view_report', { report_key: 'monthly-summary' });
  assert.deepEqual([data.old, data.old_text], [true, 'This report is more than 7 days old. Sync from your machine to bring it up to date.']);
  assert.match(world.view('view_settings').sync.rows.at(-1).text, /^Generated 19 Nov 2026, 12:30 · more than 7 days old: sync to bring them up to date$/);
});

test('a report made in pounds while the display currency is now rupees is flagged, shown in pounds and never converted', () => {
  const world = setup();
  world.prune();
  world.write();
  world.post({ action: 'update_setting', key: 'display_currency', value: 'INR' });
  const data = world.view('view_report', { report_key: 'monthly-summary', period: '2026-07' });
  assert.deepEqual([data.display_currency, data.currency.code, data.currency.mismatch], ['INR', 'GBP', true]);
  assert.equal(data.currency.text, 'These figures are in GBP: the report was made while that was the display currency. The next sync makes it again in INR.');
  assert.equal(data.payload.income, '2100.00');
  const home = world.view('view_home', { month: '2026-11' });
  assert.deepEqual([home.earlier.currency_mismatch, home.earlier.note], [true, data.currency.text]);
  assert.deepEqual(home.earlier_months[0].cells.map(cell => cell.text), ['£2,100', '£107', '£0', '£0', '£1,993']);
  assert.equal(home.earlier_months[0].currency_code, 'GBP');
  const payees = world.view('view_payees');
  assert.equal(payees.report.note, data.currency.text);
  assert.equal(payeeRow(payees, 'Corner Shop').all_time.amount_text, 'all time £134.20');
});

// ── Home ──────────────────────────────────────────────────────────────────────

test('after reports, view_home lists only the months before the cut-off, newest first, with the day the report was generated', () => {
  const world = setup();
  world.write();
  // Reports but no cut-off yet: every month is still in the sheet.
  assert.deepEqual(world.view('view_home', { month: '2026-11' }).earlier_months, []);
  world.prune();
  const home = world.view('view_home', { month: '2026-11' });
  assert.deepEqual(home.earlier_months.map(row => [row.month, row.label]), [['2026-07', 'July 2026'], ['2026-06', 'June 2026']]);
  assert.deepEqual(home.earlier_months[0].cells.map(cell => [cell.key, cell.amount, cell.text, cell.tone]), [
    ['income', '2100.00', '£2,100', 'pos'], ['spending', '107.00', '£107', ''], ['debt', '0.00', '£0', ''], ['invest', '0.00', '£0', ''], ['left', '1993.00', '£1,993', 'pos']]);
  assert.deepEqual(home.earlier_months[1].cells.map(cell => [cell.text, cell.tone]), [['£0', ''], ['£121', ''], ['£50', ''], ['£25', ''], ['−£196', 'neg']]);
  assert.deepEqual([home.earlier.title, home.earlier.sub, home.earlier.old, home.earlier.currency_mismatch], [
    'Earlier months', 'No longer in the sheet. These figures come from the report generated 19 Nov 2026, 12:30.', false, false]);
  assert.deepEqual(home.earlier.columns, ['Month', 'Income', 'Spending', 'Debt repaid', 'Invested', 'Left over']);
  // The same list whichever month is open, and the month's own figures are untouched.
  assert.deepEqual(world.view('view_home', { month: '2026-08' }).earlier_months, home.earlier_months);
  assert.equal(home.tiles.find(tile => tile.label === 'Spending') !== undefined || home.tiles.length > 0, true);
  world.moveTo('2026-11-28T12:00:00Z');
  const old = world.view('view_home', { month: '2026-11' }).earlier;
  assert.deepEqual([old.old, old.old_text], [true, 'This report is more than 7 days old. Sync from your machine to bring it up to date.']);
});

test('a damaged report row hides that row and breaks no screen', () => {
  const world = setup();
  world.prune();
  world.write();
  const sheet = world.tab('reports');
  const payload = sheet.rows[0].indexOf('payload');
  sheet.rows[1][payload] = '{not json';
  world.runtime.ctx.bumpDataVersion_();
  const home = world.view('view_home', { month: '2026-11' });
  assert.deepEqual(home.earlier_months.map(row => row.month), ['2026-06']);
  assert.equal(world.get({ action: 'view_report', report_key: 'monthly-summary', period: '2026-07' }).error, 'report_missing');
  // A figure that is not a number is a dash, never NaN.
  sheet.rows[2][payload] = JSON.stringify({ display_currency: 'GBP', income: 'lots', spending: 12 });
  world.runtime.ctx.bumpDataVersion_();
  const cells = world.view('view_home', { month: '2026-11' }).earlier_months[0].cells;
  assert.deepEqual(cells.map(cell => cell.text), ['\u2013', '\u2013', '\u2013', '\u2013', '\u2013']);
  assert.equal(/NaN|undefined/.test(JSON.stringify(cells)), false);
});

// ── Payees ────────────────────────────────────────────────────────────────────

test('view_payees shows the sheet\u2019s totals and, beside them, each payee\u2019s all-time figures from the report', () => {
  const world = setup();
  world.prune();
  world.write();
  const data = world.view('view_payees');
  assert.equal(data.summary.split(' \u00b7 ')[0] + '. ' + data.covers_text, '3 payees. Totals cover the months in the sheet; all-time totals come from the report generated 19 Nov 2026.');
  assert.deepEqual(data.report, { exists: true, old: false, note: '' });
  const shop = payeeRow(data, 'Corner Shop');
  assert.equal(shop.amount_text, '£54.20');
  assert.deepEqual(shop.all_time, { used: 2, spent: '134.20', received: '0.00', first_on: '2026-07-05', last_on: '2026-11-03', amount_text: 'all time £134.20' });
  assert.match(shop.line, /used once · last 3 Nov 2026 · all time: used 2 times, first 5 Jul 2026$/);
  // Used only in months that have left the sheet.
  const cafe = payeeRow(data, 'Old Cafe');
  assert.match(cafe.line, /nothing in the sheet · all time: used once, first 6 Jul 2026$/);
  assert.equal(cafe.flags.some(flag => /not used|unused/i.test(flag.label)), false);
  assert.equal(payeeRow(data, 'Acme Works').all_time.amount_text, 'all time +£2,100.00');
  // A payee whose whole history is in the sheet: the figures are there, and nothing is said twice.
  const list = world.reports();
  list[3].payload.rows[0] = [world.payee('Corner Shop').id, 'Corner Shop', 1, '54.20', '0.00', '2026-11-03', '2026-11-03'];
  world.write(list);
  const same = payeeRow(world.view('view_payees'), 'Corner Shop');
  assert.deepEqual([same.all_time.used, same.all_time.spent, same.all_time.amount_text], [1, '54.20', '']);
  assert.match(same.line, /used once · last 3 Nov 2026$/);
  world.moveTo('2026-11-28T12:00:00Z');
  const old = world.view('view_payees').report;
  assert.deepEqual([old.old, old.note], [true, 'This report is more than 7 days old. Sync from your machine to bring it up to date.']);
});

test('a payee the report has seen used is retired, not removed, even when none of its transactions are left in the sheet', () => {
  const world = setup();
  world.prune();
  const unused = world.payee('Old Cafe');
  world.write();
  const row = world.payee('Old Cafe');
  const answer = world.post({ action: 'retire_payee', id: row.id, expected_updated_at: world.runtime.ctx.isoText_(row.updated_at) });
  assert.equal(answer.removed, false);
  assert.equal(world.payee('Old Cafe').deleted_at, '');
  assert.equal(world.payee('Old Cafe').is_active, false);
  assert.equal(unused.id, row.id);
});

// ── Debts ─────────────────────────────────────────────────────────────────────

test('view_debts takes interest and fees so far from the report once the sheet is a window, and says where it comes from', () => {
  const world = setup();
  world.prune();
  world.write();
  const data = world.view('view_debts');
  const card = debtOf(data, 'Card');
  assert.match(card.more, /Interest and fees so far £20 \(all time\)$/);
  assert.deepEqual([card.cost, card.cost_source], ['20.00', 'report']);
  assert.deepEqual(data.report, { exists: true, old: false, note: 'Interest and fees so far is the all-time figure from the report generated 19 Nov 2026, 12:30.' });
  // A debt the report does not have keeps the sheet's own figure.
  const loan = world.post({ action: 'create_account', institution: '', name: 'New loan', subtype_key: 'personal-loan', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-11-01', opening_balance: '-100' }).id;
  world.post({ action: 'create_transaction', subcategory_key: 'interest-charged', from_account_id: loan, from_amount: '2', occurred_at: '2026-11-12T10:00' });
  const fresh = debtOf(world.view('view_debts'), 'New loan');
  assert.match(fresh.more, /Interest and fees so far £2 \(months in the sheet\)$/);
  assert.equal(fresh.cost_source, 'sheet');
  world.moveTo('2026-11-28T12:00:00Z');
  const old = world.view('view_debts').report;
  assert.equal(old.old, true);
  assert.match(old.note, /generated 19 Nov 2026, 12:30\. This report is more than 7 days old\. Sync from your machine to bring it up to date\.$/);
});

// ── Settings, version, router ─────────────────────────────────────────────────

test('Settings says when the reports were generated; the version is 0.18 or later and the two actions are where they belong', () => {
  const world = setup();
  world.write();
  assert.deepEqual(world.view('view_settings').sync.rows.at(-1), { label: 'Reports', text: 'Generated 19 Nov 2026, 12:30' });
  const [major, minor] = world.get({ action: 'ping' }).data.version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 18);
  const gets = world.runtime.ctx.getActions_(), posts = world.runtime.ctx.postActions_();
  assert.equal(typeof gets.view_report, 'function');
  assert.equal(typeof posts.write_reports, 'function');
  assert.equal(Object.prototype.hasOwnProperty.call(gets, 'write_reports'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(posts, 'view_report'), false);
});
