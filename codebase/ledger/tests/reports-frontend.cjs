// Task 17, browser side: Home's Earlier months card, the all-time figure
// under a payee's total, and the line that says where an all-time figure comes
// from. Every word and figure is the server's; nothing is drawn until a report
// exists.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionFiles } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));
const code = file => read(file).replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const SECRET = 'test-job-secret-0123456789abcdef';
const AT = '2026-11-19T12:30:00.000Z';

// A sheet whose July has been moved out, with or without the reports written.
function server({ reports = true, name = 'Corner Shop' } = {}) {
  const clock = { now: Date.parse('2026-11-19T12:00:00Z') };
  const runtime = gasRuntime({ clock, properties: { LEDGER_JOB_SECRET: SECRET } });
  runtime.post({ action: 'seed_lookups' });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const account = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-06-01', opening_balance: '0', ...fields }).id;
  const ids = { bank: account({ name: 'Bank', opening_balance: '1000' }), card: account({ name: 'Card', subtype_key: 'credit-card', opening_balance: '-400' }) };
  post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '54.20', occurred_at: '2026-11-03T18:30', payee_name: name });
  post({ action: 'create_transaction', subcategory_key: 'interest-charged', from_account_id: ids.card, from_amount: '5', occurred_at: '2026-11-10T10:00' });
  const job = body => { clock.now += 1000; const response = runtime.post({ job_secret: SECRET, ...body }); assert.equal(response.ok, true, JSON.stringify(response)); return response; };
  job({ action: 'write_checkpoints', checkpoint_on: '2026-08-01', checkpoints: [{ account_id: ids.bank, balance: '1000.00' }, { account_id: ids.card, balance: '-400.00' }] });
  const payee = runtime.get({ action: 'view_payees' }).data.rows[0];
  const month = (period, income, spending, left) => ({ report_key: 'monthly-summary', period, payload: { display_currency: 'GBP', currency: 'GBP', month: period, income, spending, debt_repaid: '50.00', invested: '0.00', left_over: left } });
  if (reports) {
    job({ action: 'write_reports', generated_at: AT, reports: [
      month('2026-07', '2100.00', '107.00', '1943.00'), month('2026-06', '0.00', '120.50', '-170.50'),
      { report_key: 'payee-totals', period: 'all', payload: { display_currency: 'GBP', currency: 'GBP', columns: ['id', 'name', 'used', 'spent', 'received', 'first_on', 'last_on'], rows: [[payee.id, name, 2, '134.20', '0.00', '2026-07-05', '2026-11-03']], other: null, total: {}, missing_rates: [] } },
      { report_key: 'debt-cost', period: 'all', payload: { display_currency: 'GBP', rows: [{ id: ids.card, name: 'Card', currency: 'GBP', borrowed: '0.00', repaid: '0.00', interest_and_fees: '20.00' }], missing_rates: [] } },
    ] });
  }
  const view = (action, more = {}) => runtime.get({ action, ...more }).data;
  return { runtime, clock, view };
}

test('the api has viewReport: a GET carrying the report and the period, or the report alone', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    const query = () => Object.fromEntries(new URL(seen.at(-1).url).searchParams);
    await LedgerAPI.viewReport('monthly-summary', '2026-07');
    assert.deepEqual([seen.at(-1).options.method, query()], ['GET', { action: 'view_report', report_key: 'monthly-summary', period: '2026-07', token: 'tok' }]);
    await LedgerAPI.viewReport('payee-totals', '');
    assert.deepEqual(query(), { action: 'view_report', report_key: 'payee-totals', token: 'tok' });
    // The browser has no way to write a report.
    assert.equal(code('app/core/api.js').includes('write_reports'), false);
  } finally { globalThis.fetch = realFetch; delete globalThis.CONFIG; LedgerAPI.setSession(null); }
});

test('on a phone Home lists the earlier months as the server sent them, newest first, with where the figures come from', async () => {
  const { earlierCard, homePage, homeReadable } = await load('app/sections/home.js');
  const data = server().view('view_home', { month: '2026-11' });
  assert.equal(homeReadable(data), true);
  const html = earlierCard(data, 'phone');
  assert.equal(text(html), 'Earlier months No longer in the sheet. These figures come from the report generated 19 Nov 2026, 12:30. Month Income Spending Debt repaid Invested Left over July 2026 £2,100 £107 £50 £0 £1,943 June 2026 £0 £121 £50 £0 −£171');
  assert.match(html, /<div class="scroll" tabindex="0" role="region" aria-label="Earlier months"><table>/);
  assert.match(html, /<td class="n neg">−£171<\/td>/);
  assert.match(html, /<td class="n pos">£2,100<\/td>/);
  assert.equal((html.match(/<tr>/g) || []).length, 3);
  // It is part of the page, after where the money went.
  delete globalThis.CONFIG;
  const page = homePage({ status: 'ok', data, message: '' });
  assert.ok(page.endsWith(html + '</div>'));
  assert.ok(page.indexOf('class="home-low"') < page.indexOf(html));
});

test('Home draws no Earlier months card without a report, with no months, or in Local', async () => {
  const { earlierCard, homePage, homeReadable } = await load('app/sections/home.js');
  const none = server({ reports: false }).view('view_home', { month: '2026-11' });
  assert.equal(homeReadable(none), true);
  assert.equal(earlierCard(none, 'phone'), '');
  assert.equal(homePage({ status: 'ok', data: none, message: '' }).includes('Earlier months'), false);
  const data = server().view('view_home', { month: '2026-11' });
  assert.equal(earlierCard(data, 'local'), '');
  try {
    globalThis.CONFIG = { IS_LOCAL: true };
    assert.equal(homePage({ status: 'ok', data, message: '' }).includes('Earlier months'), false);
  } finally { delete globalThis.CONFIG; }
  // An answer from before this version, or from the local job, has no list at all.
  const { earlier_months: _months, earlier: _earlier, ...old } = data;
  assert.equal(earlierCard(old, 'phone'), '');
  assert.equal(earlierCard({ ...data, earlier: null }, 'phone'), '');
});

test('an old report and a report in another currency are said above the table, in the server\u2019s words', async () => {
  const { earlierCard } = await load('app/sections/home.js');
  const world = server();
  world.clock.now = Date.parse('2026-11-28T12:00:00Z');
  const token = world.runtime.ctx.createSession_().token;
  world.runtime.post({ action: 'update_setting', key: 'display_currency', value: 'INR', token });
  const data = world.runtime.get({ action: 'view_home', month: '2026-11', token }).data;
  const html = earlierCard(data, 'phone');
  assert.match(text(html), /generated 19 Nov 2026, 12:30\. This report is more than 7 days old\. Sync from your machine to bring it up to date\. These figures are in GBP: the report was made while that was the display currency\. The next sync makes it again in INR\. Month Income/);
  assert.equal((html.match(/class="msg warn"/g) || []).length, 2);
  assert.match(html, /£2,100/);
});

test('everything in the card is escaped', async () => {
  const { earlierCard } = await load('app/sections/home.js');
  const data = server().view('view_home', { month: '2026-11' });
  const bad = '<img src=x onerror=1>';
  const html = earlierCard({ ...data, earlier: { ...data.earlier, title: bad, sub: bad, columns: data.earlier.columns.map(() => bad), old: true, old_text: bad, note: bad },
    earlier_months: [{ label: bad, cells: [{ text: bad, tone: '"><i>' }] }] }, 'phone');
  assert.equal(html.includes('<img'), false);
  assert.equal(html.includes('"><i>'), false);
});

test('a payee shows its total in the sheet and, under it, the all-time figure when the report has one', async () => {
  const { payeeAmount, reportNote } = await load('app/sections/payees.js');
  const data = server().view('view_payees');
  const row = data.rows[0];
  assert.equal(text(payeeAmount(row)), '£54.20 all time £134.20');
  assert.match(payeeAmount(row), /<small class="pay-all">all time £134\.20<\/small><\/div>$/);
  assert.equal(data.summary.split(' \u00b7 ')[0] + '. ' + data.covers_text, '1 payee. Totals cover the months in the sheet; all-time totals come from the report generated 19 Nov 2026.');
  assert.equal(reportNote(data.report), '');
  // Without a report the row is exactly as before, and a quiet line says why.
  const none = server({ reports: false }).view('view_payees');
  assert.equal(text(payeeAmount(none.rows[0])), '£54.20');
  assert.equal(payeeAmount(none.rows[0]).includes('pay-all'), false);
  assert.equal(reportNote(none.report), '');
  assert.ok(none.how.lines.includes('All-time totals appear after the next sync.'));   // behind the disclosure (0.46)
  // Only an all-time figure, and an answer with no report field at all.
  assert.equal(text(payeeAmount({ ...row, amount_text: '', small_text: '' })), 'all time £134.20');
  assert.equal(payeeAmount({ amount_text: '', small_text: '', tone: '', all_time: null }), '');
  assert.equal(reportNote(undefined), '');
  assert.equal(reportNote({ exists: true, old: true, note: '<b>old</b>' }).includes('<b>old</b>'), false);
  assert.match(reportNote({ exists: true, old: true, note: 'Old.' }), /^<div class="msg warn"/);
  const evil = server({ name: '<img src=x>' }).view('view_payees').rows[0];
  assert.equal(payeeAmount({ ...evil, all_time: { amount_text: '<img src=x>' } }).includes('<img'), false);
});

test('Debts says where interest and fees so far comes from, under the list, and nothing while the sheet holds everything', async () => {
  const { debtsPage, debtsReadable } = await load('app/sections/debts.js');
  const data = server().view('view_debts');
  assert.equal(debtsReadable(data), true);
  const html = debtsPage({ status: 'ok', data, message: '', open: data.list.rows[0].id });
  assert.match(text(html), /Interest and fees so far £20 \(all time\)/);
  // Where it comes from is behind the disclosure (0.46); only an old report is a warning on the page.
  assert.ok(html.includes('<p>Interest and fees so far is the all-time figure from the report generated 19 Nov 2026, 12:30.</p>'));
  assert.equal(html.includes('report-note'), false);
  const none = server({ reports: false }).view('view_debts');
  assert.match(text(debtsPage({ status: 'ok', data: none, message: '', open: none.list.rows[0].id })), /How this is worked out.*All-time figures appear after the next sync\..*Interest and fees so far £5 \(months in the sheet\)/);
  const { report: _report, ...before } = data;
  assert.equal(debtsPage({ status: 'ok', data: before, message: '' }).includes('report-note'), false);
  assert.match(debtsPage({ status: 'ok', data: { ...data, report: { exists: true, old: true, note: 'Old.' } }, message: '' }), /<div class="msg warn"[^>]*>.*Old\./s);
});

test('the sections work no figure out and name no report: the words and numbers are the server\u2019s', () => {
  for (const file of ['app/sections/home.js', 'app/sections/payees.js', 'app/sections/debts.js', ...sectionFiles('settings')]) {
    const source = code(file);
    for (const word of ['monthly-summary', 'payee-totals', 'debt-cost', 'all time', 'Earlier months', 'days old', 'generated ']) {
      assert.equal(source.includes(word), false, `${file} has "${word}"`);
    }
  }
  assert.equal(/toFixed|parseFloat|Number\(/.test(code('app/sections/home.js')), false);
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  for (const rule of ['.home-earlier']) assert.ok(css.includes(rule), rule);
});
