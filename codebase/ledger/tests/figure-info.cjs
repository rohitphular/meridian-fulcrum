// What a figure means, behind the "i" beside it (1.17). The words are the server's (api/figure-info.gs); the page only
// draws them. Every name and figure is invented.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const ROOT = path.join(__dirname, '..');
const load = file => import(pathToFileURL(path.join(ROOT, file)).href);
const plain = value => JSON.parse(JSON.stringify(value));

function world({ bare = false } = {}) {
  const clock = { now: Date.parse('2026-12-10T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const ok = (action, fields) => { clock.now += 1000; const answer = plain(runtime.post({ action, ...fields })); assert.equal(answer.ok, true, JSON.stringify([action, answer])); return answer.data; };
  const get = (action, params = {}) => plain(runtime.get({ action, ...params })).data;
  if (bare) return { ok, get, runtime };
  const account = (name, subtype, opening, more = {}) => ok('create_account', { name, institution: '', subtype_key: subtype, currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: String(opening), ...more }).id;
  const bank = account('Bank', 'current', 3000), loan = account('Loan', 'personal-loan', -2000);
  const repeat = (name, key, from, to, amount, day) => ok('create_recurring', { name, subcategory_key: key, from_account_id: from, to_account_id: to, amount: String(amount), frequency: 'monthly', day_of_month: String(day), start_on: '2026-12-01' });
  repeat('Pay', 'monthly-pay', '', bank, 2000, 28); repeat('Rent', 'rent', bank, '', 700, 15); repeat('Loan', 'debt-repayment', bank, loan, 100, 16);
  ok('set_budget', { subcategory_key: 'groceries', amount: '400', month: '2026-12' });
  ok('create_transaction', { occurred_at: '2026-12-05T12:00', subcategory_key: 'groceries', from_account_id: bank, from_amount: '50' });
  return { ok, get, runtime, account, bank, loan };
}
const debtFree = home => home.debt.info.lines[0].split('go on paying ')[1];
const infoOf = (figures, key) => figures.find(one => one.key === key || one.label === key)?.info;

test('Safe to spend and Planned surplus each say what they are made of, and name the other', () => {
  const w = world(), home = w.get('view_home'), budget = w.get('view_budget');
  assert.equal(home.safe.info.label, 'About Safe to spend');
  assert.equal(home.safe.info.lines[0], 'What is in Bank now, less what goes out before pay on 28 Dec.');
  assert.match(home.safe.info.lines[1], /Recurring still expects, and anything entered with a later date/);
  assert.match(home.safe.info.lines[2], /everyday spending are not taken off/);
  assert.match(home.safe.info.lines[3], /^Planned surplus on Budget is another figure/);
  const planned = infoOf(budget.figures, 'planned');
  assert.equal(planned.label, 'About Planned surplus', 'without the sign of the sum');
  assert.equal(planned.lines[0], 'Expected income \u00a32,000 \u2212 budget \u00a31,100 \u2212 debt repayments \u00a3100 = \u00a3800.');
  assert.ok(planned.lines.some(line => line.includes('Safe to spend on Home')));
  // With the extra set, both take it off and say so.
  w.ok('save_debt_plan', { change: 'extra', value: '300' });
  assert.equal(w.get('view_home').safe.info.lines[0], 'What is in Bank now, less what goes out before pay on 28 Dec, less the extra for debts.');
  assert.deepEqual([debtFree(home), debtFree(w.get('view_home'))], ['what you pay now.', 'what you pay now and the extra.']);
  assert.match(infoOf(w.get('view_budget').figures, 'planned').lines[0], /\u2212 debt repayments \u00a3400 = \u00a3500\.$/);
});

test('the first line of Safe to spend follows how it was worked out: more than one account, money coming in first, and short', () => {
  const ctx = world().runtime.ctx, said = state => plain(ctx.safeInfo_({ names: ['Bank'], before: 'pay on 28 Dec', short: false, later: false, into: 0, extra: 0, need: '', ...state }))[0];
  assert.equal(said({ names: ['Bank', 'Other'] }), 'What is in your 2 everyday accounts now, less what goes out before pay on 28 Dec.');
  assert.equal(said({ later: true }), 'The lowest Bank will hold before pay on 28 Dec, once each payment has gone out.');
  assert.equal(said({ into: 20, extra: 5 }), 'The lowest Bank will hold before pay on 28 Dec, once each payment has gone out, less the extra for debts.');
  assert.equal(said({ short: true, later: true }), 'More goes out before pay on 28 Dec than Bank will hold, so nothing is safe to spend.');
});

test('every figure that is worked out from others is explained, and a plain count or total is not', () => {
  const w = world(), home = w.get('view_home');
  const shared = { left_over: home.left_over, net_worth: home.net_worth, debt: home.debt };
  for (const [name, one] of Object.entries(shared)) assert.ok(one.info.lines.length > 0, name);
  const expected = {
    view_budget: { income: 0, budget: 1, debts: 0, planned: 1 }, view_recurring: { income: 0, commitments: 1, left: 1 },
    view_debts: { owed: 1, monthly: 1, to_pay: 1, cost: 1 }, view_forecast: { end: 1, now: 0, change: 0 }, view_explore: { total: 1 },
  };
  const all = [home.safe, ...Object.values(shared), w.get('view_accounts').net_worth, w.get('view_budget').split];
  for (const [action, keys] of Object.entries(expected)) {
    const figures = w.get(action).figures;
    for (const [key, has] of Object.entries(keys)) assert.equal(infoOf(figures, key) !== undefined, has === 1, `${action} ${key}`);
    all.push(...figures);
  }
  const insights = { flow: ['Left over', 'Savings rate'], worth: ['Net worth'], debt: ['Repaid', 'Interest and fees'], year: ['Interest and fees', 'Net worth'], split: ['Essential'], categories: ['A day on average'] };
  for (const [view, labels] of Object.entries(insights)) {
    const stats = Object.values(w.get('view_insight', { view }).nodes).flatMap(node => node.stats);
    for (const label of labels) assert.ok(infoOf(stats, label), `${view}: ${label}`);
    all.push(...stats);
  }
  const infos = all.filter(one => one.info !== undefined);
  assert.ok(infos.length >= 25, String(infos.length));
  for (const one of infos) {
    assert.equal(one.info.label, 'About ' + (one.label ?? one.title).replace(/^[\u2212=] /, ''));
    assert.ok(one.info.lines.length >= 1 && one.info.lines.length <= 5, one.info.label);
    for (const line of one.info.lines) assert.ok(line.length <= 190 && /^[A-Z\u00a3].*\.$/.test(line) && !/undefined|NaN|null|\.\.|  /.test(line), `${one.info.label}: ${line}`);
  }
});

test('an account owned with somebody is said to count for one part; a past month is not "so far", and has no bills to come', () => {
  const w = world();
  assert.equal(w.get('view_accounts').net_worth.info.lines.length, 1);
  w.account('House', 'current', 1000, { ownership_percent: '50' });
  assert.match(w.get('view_accounts').net_worth.info.lines[1], /your part of it/);
  assert.deepEqual(w.get('view_home').net_worth.info.lines, w.get('view_accounts').net_worth.info.lines);
  const now = w.get('view_home').left_over.info.lines, past = w.get('view_home', { month: '2026-11' }).left_over.info.lines;
  assert.ok(now[0].endsWith('so far this month.') && now.length === 3);
  assert.ok(past[0].endsWith('in November 2026.') && past.length === 2);
});

test('a book with nothing entered has nothing to explain', () => {
  const w = world({ bare: true });
  for (const action of ['view_home', 'view_accounts', 'view_recurring', 'view_debts', 'view_forecast', 'view_explore']) {
    assert.equal(JSON.stringify(w.get(action)).includes('"info":{'), false, action);
  }
});

test('the "i" is drawn beside its label and escaped; on Home it stands outside the button; without an explanation nothing changes', async () => {
  const { statStrip, meterCard } = await load('_shared/components.js');
  const { safeCard } = await load('app/sections/home.js');
  const bad = { label: 'About <b>', lines: ['<img src=x> & more'] };
  const html = statStrip([{ label: 'A', text: '1', info: bad }, { label: 'B', text: '2' }]);
  assert.match(html, /<dt>A<details class="how how-i"><summary>.*?<span class="vh">About &lt;b&gt;<\/span><\/summary><div class="how-b"><p>&lt;img src=x&gt; &amp; more<\/p><\/div><\/details><\/dt>/);
  assert.ok(html.endsWith('<div class="strip-i"><div><dt>B</dt><dd><b>2</b></dd></div></div></dl>'));
  for (const info of [undefined, null, {}, { label: 'x', lines: [] }]) assert.equal(statStrip([{ label: 'A', text: '1', info }]), statStrip([{ label: 'A', text: '1' }]));
  assert.ok(meterCard({ title: 'T', rows: [], empty_text: 'none', info: bad }).includes('About &lt;b&gt;'));
  const safe = world().get('view_home').safe, card = safeCard({ ...safe, title: '<b>', info: bad });
  assert.ok(!/<button[^>]*>(?:(?!<\/button>)[\s\S])*<details/.test(card), 'no button inside a button');
  assert.ok(card.includes('aria-label="&lt;b&gt;: ') && card.includes('<span class="eyebrow">&lt;b&gt;</span><details') && !card.includes('<img'));
  const { info, ...older } = safe;
  assert.ok(safeCard(older).includes('data-go="forecast"><span class="eyebrow">Safe to spend</span>') && !safeCard(older).includes('aria-label="Safe to spend:'), 'an older answer is drawn as before');
  // The page holds none of the words.
  assert.equal(/not taken off|Planned surplus is/.test(fs.readFileSync(path.join(ROOT, 'app/sections/home.js'), 'utf8')), false);
});
