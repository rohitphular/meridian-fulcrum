// Review round 5, speed, browser side (0.52), against the real backend files on
// the test runtime: a change carries the questions the page would ask next and
// its answer is remembered as theirs; a sign-in carries the first screen's; the
// months beside the one on screen and the other insights are asked for behind
// the screen in front; the page opens without a layout that folds away.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { world, MONTH } = require('./support/sample-world.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const turn = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const settle = async () => { for (let n = 0; n < 4; n++) await turn(2); };

// The page's API talking to the sample book. Every request is noted: { action, asks (a batch), then (a change) }.
async function page() {
  const w = world();
  const { LedgerAPI } = await load('app/core/api.js');
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const net = { requests: [], strip: false };
  globalThis.fetch = async (url, options = {}) => {
    const post = options.method === 'POST';
    const address = new URL(url);
    const fields = post ? JSON.parse(options.body) : Object.fromEntries(address.searchParams);
    const then = post ? address.searchParams.get('then') : null;
    net.requests.push({ action: fields.action, ...(fields.action === 'view_batch' ? { asks: JSON.parse(fields.q).map(q => q.action) } : {}), ...(post ? { then: then === null ? null : JSON.parse(then), body: fields } : {}) });
    let answer;
    if (fields.action === 'verify') answer = w.runtime.ctx.thenAnswered_({ ok: true, data: { token: net.token, expires_at: new Date(Date.now() + 3600000).toISOString() } }, then === null ? null : JSON.parse(then));
    else answer = post ? w.runtime.anon.post(fields, then === null ? {} : { then }) : w.runtime.anon.get(fields);
    answer = JSON.parse(JSON.stringify(answer));
    // A backend from before 0.52 answers the change alone.
    if (net.strip) delete answer.then;
    return { ok: true, json: async () => answer };
  };
  LedgerAPI.onBusy(() => {}, () => {});
  LedgerAPI.onRemembered(() => {});
  LedgerAPI.onAuthError(() => {});
  LedgerAPI.setSession(null);
  net.token = w.runtime.ctx.createSession_().token;
  const session = { token: net.token, expires_at: new Date(Date.now() + 3600000).toISOString(), meta: { ip: '203.0.113.9', ua: 'Test' } };
  LedgerAPI.batchReads();
  const sent = () => net.requests.splice(0);
  return { w, LedgerAPI, net, sent, session };
}

// These tests share one module (core/api.js), so they run one after the other, each on a new session.

test('a change carries what the screen in front, the one before it and the header ask, in its address, and its answer is remembered as theirs', async () => {
  const p = await page();
  const { LedgerAPI } = p;
  LedgerAPI.setSession(p.session);
  // Transactions was in front, then Budget.
  LedgerAPI.recheck();
  await LedgerAPI.viewTransactions(MONTH);
  LedgerAPI.recheck();
  await Promise.all([LedgerAPI.viewBudget(MONTH), LedgerAPI.getOptions()]);
  // (Asked behind the screen, or as someone types: not a question of the screen in front.)
  await Promise.all(LedgerAPI.quietly(() => [LedgerAPI.viewPayees()]));
  await LedgerAPI.matchPayee('Cor');
  p.sent();
  const saved = await LedgerAPI.setBudget('rent', '950', MONTH);
  assert.equal(saved.ok, true);
  const [request] = p.sent();
  assert.equal(request.action, 'set_budget');
  // The header's and the bell's first, then the screen in front (the newest first), then the one before it.
  assert.deepEqual(request.then, [{ action: 'view_settings' }, { action: 'view_attention' }, { action: 'view_months' }, { action: 'get_options' }, { action: 'view_budget', month: MONTH }, { action: 'view_transactions', month: MONTH }]);
  // Nothing of it is in the body: what is saved is exactly what it was.
  assert.deepEqual(Object.keys(request.body).sort(), ['action', 'amount', 'ip', 'month', 'subcategory_key', 'token', 'ua']);
  // As after every change (main.js, lg:reload): what the change said it wrote to is gone, the rest stays.
  LedgerAPI.afterChange();
  const [budget, settings, months, options, attention] = await Promise.all([LedgerAPI.viewBudget(MONTH), LedgerAPI.viewSettings(), LedgerAPI.viewMonths(), LedgerAPI.getOptions(), LedgerAPI.viewAttention()]);
  assert.deepEqual(p.sent(), [], 'the change answered them: nothing is asked');
  assert.ok(JSON.stringify(budget.data).includes('950'), 'and what is remembered is the book after the change');
  for (const [answer, action] of [[budget, 'view_budget'], [settings, 'view_settings'], [months, 'view_months'], [options, 'get_options'], [attention, 'view_attention']]) {
    assert.deepEqual(answer.data, JSON.parse(JSON.stringify(p.w.get(action, action === 'view_budget' ? { month: MONTH } : {}).data)), action);
  }
  // What was made from the budgets tab and was not asked for with the change is asked for again.
  await LedgerAPI.viewBudget('2026-11');
  assert.deepEqual(p.sent().map(one => one.asks), [['view_budget']]);
  LedgerAPI.setSession(null);
});

test('a preview and a problem report carry no questions; a backend that answers none is asked afterwards, as before; a refusal remembers nothing', async () => {
  const p = await page();
  const { LedgerAPI } = p;
  LedgerAPI.setSession(p.session);
  await LedgerAPI.viewBudget(MONTH);
  p.sent();
  await LedgerAPI.previewBulk([], 'category');
  await LedgerAPI.logClientError({ message: 'x', kind: 'error' });
  assert.deepEqual(p.sent().map(one => [one.action, one.then]), [['preview_bulk', null], ['log_client_error', null]]);
  // Refused: the screen is still what it was, and is not asked for again.
  const refused = await LedgerAPI.setBudget('rent', 'lots', MONTH);
  assert.equal(refused.ok, false);
  p.sent();
  await LedgerAPI.viewBudget(MONTH);
  assert.deepEqual(p.sent(), []);
  // An older backend: the change is saved, and the screen asks for itself.
  p.net.strip = true;
  assert.equal((await LedgerAPI.setBudget('rent', '700', MONTH)).ok, true);
  LedgerAPI.afterChange();
  p.sent();
  const budget = await LedgerAPI.viewBudget(MONTH);
  assert.deepEqual(p.sent().map(one => one.asks), [['view_budget']]);
  assert.ok(JSON.stringify(budget.data).includes('700'));
  LedgerAPI.setSession(null);
});

test('a sign-in carries the first screen\u2019s questions and the session comes back with their answers; another session never sees them', async () => {
  const p = await page();
  const { LedgerAPI } = p;
  const { state } = await load('app/core/state.js');
  const { firstQuestions } = await load('app/core/prefetch.js');
  state.section = null;
  state.month = null;
  const first = firstQuestions('budget');
  assert.deepEqual(first, [{ action: 'view_settings' }, { action: 'view_attention' }, { action: 'view_months' }, { action: 'view_budget' }, { action: 'get_options' }]);
  // A section that asks for nothing known opens as Home does.
  assert.equal(firstQuestions('nowhere')[3].action, 'view_home');
  assert.deepEqual(p.sent(), [], 'listing the questions sends nothing');
  const answer = await LedgerAPI.verify({ pin: '1234', totp: '123456' }, first);
  assert.equal(answer.ok, true);
  const [request] = p.sent();
  assert.deepEqual([request.action, request.then], ['verify', first]);
  assert.deepEqual(Object.keys(request.body).sort(), ['action', 'pin', 'totp'], 'the PIN and the code are in the body, the questions in the address');
  LedgerAPI.setSession({ ...p.session, token: answer.data.token });
  LedgerAPI.afterChange();
  const [settings, budget] = await Promise.all([LedgerAPI.viewSettings(), LedgerAPI.viewBudget(''), LedgerAPI.viewMonths(), LedgerAPI.viewAttention(), LedgerAPI.getOptions()]);
  assert.deepEqual(p.sent(), [], 'the first screen is drawn from the sign-in\u2019s own answer');
  assert.equal(settings.ok && budget.ok, true);
  // Asked with its month, as the screen does once the month list is in: the same answer.
  await LedgerAPI.viewBudget(budget.data.month);
  assert.deepEqual(p.sent(), []);
  // Signed in as someone else: nothing of it is there.
  await LedgerAPI.verify({ pin: '1234', totp: '123456' }, first);
  p.sent();
  LedgerAPI.setSession({ ...p.session, token: p.w.runtime.ctx.createSession_().token });
  await LedgerAPI.viewSettings();
  assert.deepEqual(p.sent().map(one => one.asks), [['view_settings']]);
  LedgerAPI.setSession(null);
});

test('follow: the newest question of the screen in front first, eight at the most, none twice; a screen that asked nothing keeps the one before it', async () => {
  const { follow } = await load('app/core/follow.js');
  follow.forget();
  const always = ['view_settings', 'view_attention', 'view_months', 'get_options'];
  assert.deepEqual(follow.questions().map(one => one.action), always);
  follow.asked({ action: 'view_transactions', month: '2026-12' });
  follow.visit();
  follow.asked({ action: 'get_options' });
  follow.asked({ action: 'view_accounts' });
  follow.asked({ action: 'view_goals' });
  follow.asked({ action: 'view_accounts' });
  assert.deepEqual(follow.questions().map(one => one.action), [...always, 'view_accounts', 'view_goals', 'view_transactions']);
  // A form that asked for nothing: the list it was opened from is still the screen before it.
  follow.visit();
  follow.visit();
  assert.deepEqual(follow.questions().map(one => one.action), [...always, 'view_accounts', 'view_goals']);
  for (const month of ['01', '02', '03', '04', '05', '06']) follow.asked({ action: 'view_home', month: '2026-' + month });
  assert.equal(follow.questions().length, 8);
  assert.deepEqual(follow.questions()[4], { action: 'view_home', month: '2026-06' });
  // The same question asked in full.
  assert.deepEqual(follow.sameAs({ action: 'view_home' }, { month: '2026-12' }), [{ action: 'view_home', month: '2026-12' }]);
  assert.deepEqual(follow.sameAs({ action: 'view_home', month: '2026-11' }, { month: '2026-11' }), []);
  assert.deepEqual(follow.sameAs({ action: 'view_insight' }, { views: [{ key: 'flow', selected: true }], spans: [{ value: '6m', selected: true }] }), [{ action: 'view_insight', view: 'flow', span: '6m' }]);
  // Only answers that can be drawn are remembered.
  assert.deepEqual(follow.answered([{ action: 'a' }, { action: 'b' }, { action: 'c' }], [{ ok: true, data: {} }, { ok: false, error: 'x' }, null]).map(([params]) => params.action), ['a']);
  assert.deepEqual(follow.answered([{ action: 'a' }], undefined), []);
  // Two changes on their way at once (a save, and what waited on the device): the one sent first may have been
  // answered from before the other, so its answers are not kept; a change that was alone has its kept.
  const one = follow.begin(), two = follow.begin();
  assert.deepEqual(follow.answered([{ action: 'a' }], [{ ok: true, data: {} }], one), []);
  assert.deepEqual(follow.answered([{ action: 'a' }], [{ ok: true, data: {} }], two), []);
  assert.equal(follow.answered([{ action: 'a' }], [{ ok: true, data: {} }], follow.begin()).length, 1);
  follow.forget();
  // No answer is kept in that file, and nothing on the device.
  assert.equal(/localStorage|sessionStorage|indexedDB|\bstore\./.test(read('app/core/follow.js')), false);
});

test('prefetch: beside the screen in front, the months on either side of the one on screen and the other insights; then every screen of the navigation', async () => {
  const dataset = {};
  Object.defineProperty(globalThis, 'document', { value: { documentElement: { dataset }, visibilityState: 'visible', getElementById: () => null, addEventListener() {}, querySelector: () => null }, configurable: true });
  const p = await page();
  const { LedgerAPI } = p;
  LedgerAPI.setSession(p.session);
  const { state } = await load('app/core/state.js');
  const { prefetchNear, prefetchSoon, stopPrefetch } = await load('app/core/prefetch.js');
  const months = (await LedgerAPI.viewMonths()).data;
  // (Transactions has no months to come beside it: 1.4.)
  months.months = months.months.filter(option => option.ahead !== true);
  state.locked = false;
  state.months = { status: 'ok', data: months };
  state.month = months.months[1].month;
  state.section = 'transactions';
  p.sent();
  prefetchNear();
  assert.equal(dataset.prefetch, 'busy');
  await turn(450);
  await settle();
  const near = p.sent();
  assert.deepEqual(near.map(one => one.asks), [['view_transactions', 'view_transactions']], 'one request, and nothing else');
  assert.equal(dataset.prefetch, undefined);
  // A step either way is then there already.
  await Promise.all([LedgerAPI.viewTransactions(months.months[0].month), LedgerAPI.viewTransactions(months.months[2].month)]);
  assert.deepEqual(p.sent(), []);
  // A screen that is not about a month has no neighbours.
  state.section = 'accounts';
  prefetchNear();
  await turn(450);
  await settle();
  assert.deepEqual(p.sent(), []);
  // Insights in front: the other insights, asked exactly as the screen asks when one is chosen.
  const insight = (await LedgerAPI.viewInsight('', '')).data;
  state.section = 'insights';
  state.insights = { ...state.insights, status: 'ok', data: insight, view: '', span: '' };
  p.sent();
  prefetchNear();
  await turn(450);
  await settle();
  const others = insight.views.filter(view => view.selected !== true && view.own_period !== true).map(view => view.key);
  assert.equal(p.sent().flatMap(one => one.asks).length, others.length);
  await Promise.all(others.map(key => LedgerAPI.viewInsight(key, '')));
  assert.deepEqual(p.sent(), []);
  // Everything: the screens of the navigation that used to wait for their first opening are among them.
  prefetchSoon();
  await turn(450);
  for (let n = 0; n < 6; n++) await settle();
  const all = p.sent().flatMap(one => one.asks);
  for (const action of ['view_home', 'view_accounts', 'view_recurring', 'view_budget', 'view_payees', 'view_debts', 'view_goals', 'view_categories', 'view_beneficiaries']) assert.ok(all.includes(action), action);
  // While everything is being asked for, "beside this screen" starts it over instead of cutting it short.
  LedgerAPI.forget();
  prefetchSoon();
  prefetchNear();
  await turn(450);
  for (let n = 0; n < 6; n++) await settle();
  assert.ok(p.sent().flatMap(one => one.asks).includes('view_goals'));
  stopPrefetch();
  LedgerAPI.setSession(null);
  delete globalThis.document;
});

test('the page is wired to it: sign-in sends the first questions, a month and a section ask for their neighbours, and the page opens as the gate has it', () => {
  assert.match(read('app/core/auth.js'), /verifyFn:\s+fields => LedgerAPI\.verify\(fields, firstQuestions\('home'\)\),/);
  const main = read('app/main.js');
  assert.match(main, /onOpen\(\(\) => \{ paintNotice\(null\); LedgerAPI\.recheck\(\); refreshViews\(state\); prefetchNear\(\); \}\);/);
  assert.match(main, /showSection\(state\.section\);\n    \/\/ The months on either side of this one are asked for behind it\.\n    prefetchNear\(\);/);
  assert.match(read('app/sections/insights.js'), /if \(state\.insights\.status === 'ok'\) prefetchNear\(\);/);
  // The device's address is looked up while the PIN is typed, once for each sign-in.
  const auth = read('_shared/auth.js');
  assert.match(auth, /el\('pinForm'\)\.addEventListener\('input', \(\) => \{ if \(!submitting\) metaOnce\(\); \}\);/);
  assert.match(auth, /const meta = await metaOnce\(\);\n\s+metaSoon = null;/);
  const html = read('app/index.html');
  // The frame is drawn as the gate has it until a session is known: nothing folds away on the first paint.
  assert.match(html, /<div class="app locked" id="appShell">\n<script>\n  try \{ if \(sessionStorage\.getItem\('lg_session'\) !== null\) document\.getElementById\('appShell'\)\.classList\.remove\('locked'\); \}/);
  // Every module is asked for at once, by the address the import map gives it.
  assert.match(html, /Object\.keys\(imports\)\.map\(function \(url\) \{ return '<link rel="modulepreload" href="' \+ imports\[url\] \+ '">'; \}\)/);
  assert.ok(html.includes(`'core/follow.js'`));
  // The fonts do not hold up the first paint.
  assert.match(html, /fonts\.googleapis\.com\/css2[^>]+rel="stylesheet" media="print" onload="this\.media='all'">/);
  // A search of the list dims what it will replace.
  assert.match(read('app/sections/transactions.js'), /if \(quiet\) el\('txList'\)\?\.setAttribute\('aria-busy', 'true'\);/);
  assert.ok(read('app/style/ledger-system.css').includes('#txList[aria-busy="true"]{opacity:.55}'));
  // A screen whose title the server has not sent yet still has its heading.
  assert.match(read('app/sections/import.js'), /imp\.data\?\.title \?\? labelOf\('import'\)/);
  assert.match(read('app/sections/reconcile.js'), /r\.data\?\.title \?\? labelOf\('reconcile'\)/);
});
