// Version 0.20, browser side: planned surplus and the all-time list on Budget,
// net worth by month on Home, and the line over the Payees summaries. Each is
// drawn from what the server sends, word for word, and is not drawn at all
// until the server sends it. The restore has no place in the page.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const SECRET = 'test-job-secret-0123456789abcdef';
const AT = '2026-11-19T12:30:00.000Z';
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const screen = (data, more = {}) => ({ status: 'ok', data, message: '', sub: '', amount: '', error: '', focus: false, ...more });

// A seeded server on 19 November 2026 with pay, rent and a target.
function server({ income = true, targets = true, recurring = true } = {}) {
  const clock = { now: Date.parse('2026-11-19T12:00:00Z') };
  const runtime = gasRuntime({ clock, properties: { LEDGER_JOB_SECRET: SECRET } });
  runtime.post({ action: 'seed_lookups' });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const bank = post({ action: 'create_account', name: 'Example Bank', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '5000' }).id;
  const recur = fields => post({ action: 'create_recurring', frequency: 'monthly', day_of_month: '1', start_on: '2026-08-01', end_on: '', ...fields });
  if (income) recur({ name: 'Salary', subcategory_key: 'monthly-pay', to_account_id: bank, amount: '6400' });
  if (recurring) recur({ name: 'Rent', subcategory_key: 'rent', from_account_id: bank, amount: '1000' });
  if (targets) { post({ action: 'set_budget', subcategory_key: 'groceries', amount: '250', month: '2026-11' }); post({ action: 'set_budget', subcategory_key: 'rent', amount: '1200', month: '2026-11' }); }
  post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '180', occurred_at: '2026-11-10T12:00', beneficiaries: ['rohit', 'reena'] });
  const reports = list => { clock.now += 1000; const answer = runtime.post({ action: 'write_reports', job_secret: SECRET, generated_at: AT, reports: list }); assert.equal(answer.ok, true, JSON.stringify(answer)); };
  const view = (action, more = {}) => runtime.get({ action, ...more }).data;
  return { runtime, post, reports, view, budget: () => view('view_budget', { month: '2026-11' }), home: () => view('view_home', { month: '2026-11' }), options: () => ({ status: 'ok', data: view('get_options'), message: '' }) };
}
const worth = (month, asOf, net) => ({ report_key: 'net-worth', period: month, payload: { display_currency: 'GBP', currency: 'GBP', month, as_of: asOf, owned: net, owed: '0.00', net_worth: net, missing_rates: [] } });
const people = { report_key: 'beneficiary-totals', period: 'all', payload: { display_currency: 'GBP', currency: 'GBP', total: '400.00', missing_rates: [], rows: [
  { key: 'rohit', name: 'Rohit', relationship: 'self', spent: '250.00', by_year: { 2025: '100.00', 2026: '150.00' } },
  { key: 'reena', name: 'Reena', relationship: 'spouse', spent: '150.00', by_year: { 2026: '150.00' } }] } };

test('Budget draws planned surplus first in the strip under the form: the title and the figure, and how it was reached behind the disclosure, in the server\u2019s words', async () => {
  const { budgetPage, budgetStrip } = await load('app/sections/budget.js');
  const { disclosure, infoButton } = await load('_shared/components.js');
  const s = server();
  const data = s.budget();
  const html = budgetPage(screen(data), s.options());
  const strip = budgetStrip(data);
  assert.ok(html.includes(strip) && strip !== '' && html.includes(infoButton(data.how)));
  assert.ok(html.indexOf('bud-set') < html.indexOf('bud-figures') && html.indexOf('<details class="how how-i"') < html.indexOf('bud-set') && html.indexOf('bud-figures') < html.indexOf('class="two'));
  // The figure in whole units with one short note; the sentence that reaches it, and what was assumed, are behind its own "i" (1.17), and no longer behind the page's.
  assert.match(strip.replace(/<details class="how how-i">[\s\S]*?<\/details>/g, ''), /^<dl class="strip bud-figures"><div class="strip-i lead"><div><dt>Planned surplus<\/dt><dd><b>£4,950<\/b><small>income − commitments − targets<\/small><\/dd>/);
  const said = data.figures[0].info;
  assert.deepEqual([said.label, said.lines[0], said.lines[3]], ['About Planned surplus', 'Expected income £6,400 − commitments £1,000 − targets £450.', 'Rent: the recurring amount is a commitment, and only the rest of its target is counted.']);
  assert.ok(said.lines[2].includes('Safe to spend on Home') && !data.how.lines.some(line => line.startsWith('Expected income')));
  assert.ok(strip.includes(infoButton(said)) && text(disclosure(said)).startsWith('About Planned surplus Expected income £6,400 − commitments £1,000 − targets £450.'));
  // The figure is in the ink of money: no colour unless the server says the plan is short.
  assert.doesNotMatch(strip.slice(0, strip.indexOf('</div></div>')), /neg|pos/);
  const short = budgetStrip({ figures: [{ ...data.figures[0], tone: 'neg', text: '−£350' }] });
  assert.match(short, /<b class="neg">−£350<\/b>/);
});

test('with no expected income Budget shows a dash for the figure and the sentence behind the disclosure; with nothing planned it shows no such figure', async () => {
  const { budgetPage, budgetStrip } = await load('app/sections/budget.js');
  const s = server({ income: false });
  const short = s.budget();
  assert.match(budgetStrip(short).replace(/<details class="how how-i">[\s\S]*?<\/details>/g, ''), /<dt>Planned surplus<\/dt><dd><b>—<\/b><small>no income expected yet<\/small><\/dd>/);
  assert.equal(short.figures[0].info.lines[0], 'No income is expected in November 2026, so there is no planned surplus yet. Add your pay on Recurring.');
  const none = server({ income: false, targets: false, recurring: false });
  const data = none.budget();
  assert.equal(data.figures.some(figure => figure.key === 'planned'), false);
  assert.doesNotMatch(budgetPage(screen(data), none.options()), /Planned surplus/);
  // With no targets but income, the figure and the line that says so.
  const plain = server({ targets: false }).budget();
  assert.deepEqual([plain.figures[0].text, plain.figures[0].info.lines[0]], ['£5,400', 'Expected income £6,400 − commitments £1,000. No target applies to November 2026 yet.']);
});

test('a Budget answer without planned surplus, from an older server, still draws; nothing is worked out in the page', async () => {
  const { budgetPage, budgetStrip, peopleAllTime } = await load('app/sections/budget.js');
  const s = server();
  const data = s.budget();
  delete data.planned;
  delete data.figures;
  delete data.how;
  delete data.beneficiaries.all_time;
  const html = budgetPage(screen(data), s.options());
  assert.ok(html.includes('By beneficiary') && !html.includes('bud-figures') && !html.includes('class="how"') && !html.includes('bud-all'));
  for (const value of [undefined, null, 'x', {}, { show: false }]) { assert.equal(budgetStrip({ planned: value }), ''); assert.equal(peopleAllTime(value), ''); }
  // Whatever the server sends is escaped.
  const strip = budgetStrip({ figures: [{ label: '<i>T</i>', text: '<b>1</b>', tone: '"x', note: '<s>n</s>' }] });
  assert.ok(!/<i>|<u>|<s>|<b>1/.test(strip) && strip.includes('&lt;i&gt;T&lt;/i&gt;'));
  assert.doesNotMatch(read('app/sections/budget.js'), /parseFloat|toFixed|Math\./);
  assert.doesNotMatch(read('app/sections/home.js'), /parseFloat|toFixed|Math\./);
});

test('By beneficiary gains an all-time list under the month\u2019s once a report exists, and not before', async () => {
  const { budgetPage, peopleAllTime } = await load('app/sections/budget.js');
  const s = server();
  const before = s.budget();
  assert.equal(peopleAllTime(before.beneficiaries.all_time), '');
  assert.doesNotMatch(budgetPage(screen(before), s.options()), /bud-all|All time/);
  s.reports([people]);
  const data = s.budget();
  const html = budgetPage(screen(data), s.options());
  const list = peopleAllTime(data.beneficiaries.all_time);
  assert.ok(html.includes(list) && list !== '');
  // Inside the By beneficiary card, after the month's own rows.
  const card = html.slice(html.indexOf('bud-people'));
  assert.ok(card.indexOf('bud-note') < card.indexOf('bud-all'));
  assert.equal(text(list), 'All time Everything recorded up to the last sync, from the report generated 19 Nov 2026, 12:30. Rohit Self · 2026 £150 · 2025 £100 £250 63% Reena Spouse £150 38%');
  // Old, or in another currency: the server's two sentences, as warnings.
  const warned = peopleAllTime({ ...data.beneficiaries.all_time, old: true, old_text: 'Old report.', note: 'In pounds.' });
  assert.equal((warned.match(/class="msg warn"/g) || []).length, 2);
  assert.equal(text(peopleAllTime({ ...data.beneficiaries.all_time, rows: [], empty_text: 'Nothing yet.' })).endsWith('Nothing yet.'), true);
});

test('Home draws net worth by month once a report exists: newest first, a bar the server measured, the change in words', async () => {
  const { homePage, worthCard } = await load('app/sections/home.js');
  const s = server();
  const before = s.home();
  assert.equal(worthCard(before.worth_by_month), '');
  assert.doesNotMatch(homePage({ status: 'ok', data: before, message: '' }), /home-worth|Net worth by month/);
  s.reports([worth('2026-09', '2026-09-30', '2000.00'), worth('2026-10', '2026-10-31', '-500.00'), worth('2026-11', '2026-11-19', '1000.00')]);
  const data = s.home();
  const html = homePage({ status: 'ok', data, message: '' });
  const card = worthCard(data.worth_by_month);
  assert.ok(html.includes(card) && card !== '');
  // The title with how many months beside it, the months, and what the card is behind its disclosure (0.46).
  assert.equal(text(card), 'Net worth by month 3 months Nov 2026, to 19 Nov £1,000 +£1,500 from Oct Oct 2026 −£500 −£2,500 from Sep Sep 2026 £2,000 First month recorded '
    + 'How this is worked out What you owned minus what you owed at each month end, from the report generated 19 Nov 2026, 12:30.');
  // The widths are the server's percentages, written as they came.
  assert.deepEqual([...card.matchAll(/style="width:([0-9.]+)%"/g)].map(match => match[1]), ['50.00', '25.00', '100.00']);
  assert.deepEqual(data.worth_by_month.rows.map(row => row.percent), ['50.00', '25.00', '100.00']);
  // Red only for a month below zero.
  assert.equal((card.match(/class="amt neg"/g) || []).length, 1);
  assert.equal((card.match(/class="row tap" role="button" tabindex="0" data-go="insights:worth"/g) || []).length, 3);
  assert.match(card, /role="group" aria-label="Net worth at each month end, newest first"/);
});

test('a Home answer without the card, with it hidden, or with no rows draws no card; what the server sends is escaped', async () => {
  const { homePage, worthCard, homeReadable } = await load('app/sections/home.js');
  const s = server();
  const data = s.home();
  for (const value of [undefined, null, 'x', {}, { show: false, rows: [{}] }, { show: true, rows: [] }, { show: true }]) assert.equal(worthCard(value), '');
  delete data.worth_by_month;
  assert.equal(homeReadable(data), true);
  assert.doesNotMatch(homePage({ status: 'ok', data, message: '' }), /home-worth/);
  const card = worthCard({ show: true, title: '<i>T</i>', sub: '<u>s</u>', label: '"l"', old: true, old_text: '<b>old</b>', note: '', rows: [{ label: '<b>m</b>', percent: '"><x', text: '<s>1</s>', change_text: '<q>c</q>', negative: false }] });
  assert.ok(!/<i>T|<u>s|<b>m|<s>1|<q>c|"><x/.test(card));
  assert.equal((card.match(/class="msg warn"/g) || []).length, 1);
  assert.doesNotMatch(read('app/sections/home.js'), /parseFloat|toFixed|Math\./);
});

test('Payees says what its three summaries cover behind the disclosure, in the server\u2019s words, and nothing when the server says nothing', async () => {
  const { disclosure } = await load('_shared/components.js');
  assert.equal(disclosure({ label: 'How this is worked out', lines: ['The three summaries cover all time.'] }),
    '<details class="how"><summary>How this is worked out</summary><div class="how-b"><p>The three summaries cover all time.</p></div></details>');
  for (const value of ['', undefined, null, 3, {}, { label: 'x', lines: [] }, { label: '', lines: ['a'] }]) assert.equal(disclosure(value), '');
  assert.ok(disclosure({ label: 'L', lines: ['<b>x</b>'] }).includes('<p>&lt;b&gt;x&lt;/b&gt;</p>'));
  const source = read('app/sections/payees.js');
  assert.ok(source.includes("el('payHow').innerHTML = infoButton(d.how);"));   // beside the title (0.99)
  // Before any sync the server sends an empty line, and the disclosure does not say it.
  const view = server().view('view_payees');
  assert.equal(view.cards_note, '');
  // Once a report exists the line is one of the disclosure's.
  const s = server();
  s.reports([people]);
  const after = s.view('view_payees');
  assert.ok(after.cards_note === '' || after.how.lines.includes(after.cards_note));
});

test('the styles for the new pieces exist, and none of them sets a width that could push a phone sideways', () => {
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  for (const name of ['.bud-all', '.home-worth', '.how']) assert.ok(css.includes(name + '{') || css.includes(name + ' ') || css.includes(name + ','), name);
  const mine = css.split('\n').filter(line => /\.bud-all|\.home-worth|\.how[ {>,]/.test(line)).join('\n');
  assert.doesNotMatch(mine, /(^|[;{])width:\s*\d+px|min-width:\s*(1[3-9]\d|[2-9]\d\d)px/);
  // The lists under the form still sit flush when the planned surplus card is between them.
  assert.ok(css.includes('.bud-set~.two .card{margin-bottom:0}'));
});

test('the restore is not offered anywhere in the page', () => {
  const walk = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? walk(dir + '/' + entry.name) : [dir + '/' + entry.name]));
  for (const file of [...walk('app'), ...walk('_shared')].filter(name => /\.(js|html)$/.test(name))) {
    assert.doesNotMatch(read(file), /restore_data|LEDGER_RESTORE|RESTORE LEDGER SHEET/, file);
  }
});

test('the restore\u2019s words and its two switches are written the same in the backend, the job, its start script, the Makefiles and the README', () => {
  const config = read('api/app-config.gs');
  const words = /RESTORE_CONFIRM_TEXT\s*=\s*'([^']+)'/.exec(config)[1];
  const property = /RESTORE_ALLOWED_PROPERTY\s*=\s*'([^']+)'/.exec(config)[1];
  assert.deepEqual([words, property], ['RESTORE LEDGER SHEET', 'LEDGER_RESTORE_ALLOWED']);
  const job = read('jobs/sync/restore.py');
  assert.equal(/^CONFIRM_TEXT = "([^"]+)"/m.exec(job)[1], words);
  const variable = /^SWITCH = "([^"]+)"/m.exec(job)[1];
  const on = /^SWITCH_ON = "([^"]+)"/m.exec(job)[1];
  assert.equal(/RESTORE_ALLOWED_VALUE\s*=\s*'([^']+)'/.exec(config)[1], on);
  const script = read('jobs/cicd/start-up.sh');
  assert.ok(script.includes(`"${words}"`) && script.includes(variable));
  // A restore never applies a migration: it only reads Postgres.
  assert.match(script, /if \[\[ "\$MODE" == "serve" \|\| "\$MODE" == "sync" \|\| "\$MODE" == "nightly" \|\| "\$MODE" == "reset" \]\]; then\n\s+echo "\[prod\] Running migrations\.\.\."/);
  assert.ok(read('jobs/Makefile').includes(`${variable}=${on} make restore CONFIRM='${words}'`));
  const root = fs.readFileSync(path.resolve(ROOT, '../../Makefile'), 'utf8');
  assert.match(root, /^ledger-restore:.*\n\t@\$\(MAKE\) -C codebase\/ledger\/jobs restore CONFIRM="\$\(CONFIRM\)"/m);
  const readme = read('README.md');
  assert.ok(readme.includes(`${variable}=${on} make ledger-restore CONFIRM='${words}'`), 'the README gives the command exactly');
  for (const name of [property, variable]) assert.ok(readme.includes('`' + name + '`'), name);
  assert.doesNotMatch(readme, /There is no command that writes Postgres back/);
  // Version history is still the first choice.
  assert.ok(readme.indexOf('version history') !== -1 && readme.indexOf('version history') < readme.indexOf('make ledger-restore`, when'));
  // The messages a person will read are written for one.
  const router = read('api/app-messages.gs');
  for (const code of ['restore_not_confirmed', 'restore_not_allowed', 'restore_invalid', 'restore_not_empty']) assert.match(router, new RegExp(code + ":\\s+'Nothing was written\\."));
});

test('the page and the backend are both version 0.34', () => {
  assert.match(read('app/index.html'), /var LEDGER_VERSION = '1\.18';/);
  assert.match(read('api/app-config.gs'), /const APP_VERSION\s+= '1\.18';/);
});
