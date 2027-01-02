// Version 0.47, browser side, against the real backend files on the test
// runtime: questions asked in the same moment go as one request; a change
// takes out of what the page remembers only what was made from the tabs it
// wrote to, and never leaves a figure from before it; the screens likely to be
// opened next are asked for behind the one in front.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { world, MONTH } = require('./support/sample-world.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const turn = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
// Long enough for a batch to be sent and answered.
const settle = async () => { for (let n = 0; n < 4; n++) await turn(2); };

// The page's API talking to the sample book: `fetch` hands each request to the backend.
async function page({ batch = true, old = false } = {}) {
  const w = world();
  const { LedgerAPI } = await load('app/core/api.js');
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const net = { requests: [], lose: null };
  globalThis.fetch = async (url, options = {}) => {
    const post = options.method === 'POST';
    const fields = post ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    net.requests.push(fields.action === 'view_batch' ? { action: 'view_batch', asks: JSON.parse(fields.q).map(q => q.action) } : { action: fields.action });
    // A backend from before 0.47 knows no view_batch.
    if (old && fields.action === 'view_batch') return { ok: true, json: async () => ({ ok: false, error: 'unknown_action', message: 'The app asked for something the server does not know. Reload the app.' }) };
    const answer = post ? w.runtime.anon.post(fields) : w.runtime.anon.get(fields);
    if (old) delete answer.changed;
    if (net.lose === fields.action) throw new TypeError('Failed to fetch');
    return { ok: true, json: async () => JSON.parse(JSON.stringify(answer)) };
  };
  const busy = [];
  LedgerAPI.onBusy(kind => busy.push(kind), () => {});
  LedgerAPI.onRemembered(() => {});
  LedgerAPI.onAuthError(() => {});
  LedgerAPI.setSession(null);
  // The backend's clock is the book's; the page's is this computer's, so the session is given an end the page has not reached.
  LedgerAPI.setSession({ token: w.runtime.ctx.createSession_().token, expires_at: new Date(Date.now() + 3600000).toISOString(), meta: { ip: '203.0.113.9', ua: 'Test' } });
  if (batch) LedgerAPI.batchReads();
  const asked = () => net.requests.splice(0).map(request => (request.action === 'view_batch' ? request.asks : request.action));
  return { w, LedgerAPI, net, busy, asked };
}

// These tests share one module (core/api.js), so they run one after the other, each on a new session.

test('what a screen, the header, the month list and the bell ask in the same moment is one request, and each gets its own answer', async () => {
  const p = await page();
  const { LedgerAPI } = p;
  const [settings, attention, months, home] = await Promise.all([LedgerAPI.viewSettings(), LedgerAPI.viewAttention(), LedgerAPI.viewMonths(), LedgerAPI.viewHome('')]);
  assert.deepEqual(p.asked(), [['view_settings', 'view_attention', 'view_months', 'view_home']]);
  // The loader is raised by each question a screen waits for, from the moment it is asked (the bell's does not raise it).
  assert.deepEqual(p.busy, ['read', 'read', 'read']);
  // Each answer is what its own request answers.
  const alone = action => p.w.get(action).data;
  assert.deepEqual(settings.data, alone('view_settings'));
  assert.deepEqual(attention.data, alone('view_attention'));
  assert.deepEqual(months.data, alone('view_months'));
  assert.deepEqual(home.data, alone('view_home'));
  // They are remembered: nothing is asked again, and the month the server named is known too.
  await Promise.all([LedgerAPI.viewSettings(), LedgerAPI.viewHome(''), LedgerAPI.viewHome(MONTH)]);
  assert.deepEqual(p.asked(), []);
  // One question alone goes the same way (its answer then says which tabs it was made from); one asked in a later moment is its own request.
  await LedgerAPI.viewAccounts();
  await LedgerAPI.viewGoals();
  assert.deepEqual(p.asked(), [['view_accounts'], ['view_goals']]);
  // What is never remembered is never batched: a search as you type, one transaction, an export.
  await Promise.all([LedgerAPI.matchPayee('Cor'), LedgerAPI.ping(), LedgerAPI.exportTransactions(MONTH)]);
  assert.deepEqual(p.asked().sort(), ['export_transactions', 'match_payee', 'ping']);
  // A refusal inside a batch is that question's alone.
  const [report, payees] = await Promise.all([LedgerAPI.viewReport('net-worth', ''), LedgerAPI.viewPayees()]);
  assert.deepEqual([report.ok, report.error, typeof report.message, payees.ok], [false, 'report_missing', 'string', true]);
  LedgerAPI.setSession(null);
});

test('more questions than one request takes go in two; the same question asked twice at once is asked once', async () => {
  const { groupsOf } = await load('app/core/batch.js');
  const items = n => Array.from({ length: n }, (_, i) => ({ params: { action: 'view_home', month: '2026-' + String(i + 1).padStart(2, '0') } }));
  assert.deepEqual(groupsOf(items(8)).map(group => group.length), [8]);
  assert.deepEqual(groupsOf(items(11)).map(group => group.length), [8, 3]);
  // An address stays short: long questions are split earlier.
  const long = Array.from({ length: 6 }, (_, i) => ({ params: { action: 'view_transactions', q: 'x'.repeat(400) + i } }));
  assert.ok(groupsOf(long).every(group => encodeURIComponent(JSON.stringify(group.map(item => item.params))).length < 1500));
  assert.deepEqual(groupsOf([]), []);

  const p = await page();
  const [a, b] = await Promise.all([p.LedgerAPI.viewAccounts(), p.LedgerAPI.viewAccounts()]);
  assert.equal(a, b);
  assert.deepEqual(p.asked(), [['view_accounts']]);
  p.LedgerAPI.setSession(null);
});

test('a backend from before 0.47 is asked one question at a time from the first refusal on, and its changes forget everything', async () => {
  const p = await page({ old: true });
  const { LedgerAPI } = p;
  const [home, months] = await Promise.all([LedgerAPI.viewHome(MONTH), LedgerAPI.viewMonths()]);
  assert.deepEqual([home.ok, months.ok], [true, true]);
  assert.deepEqual(p.asked(), [['view_home', 'view_months'], 'view_home', 'view_months']);
  await Promise.all([LedgerAPI.viewAccounts(), LedgerAPI.viewGoals()]);
  assert.deepEqual(p.asked().sort(), ['view_accounts', 'view_goals'], 'no batch is tried again');
  // Its change does not say what it wrote to: after it (lg:reload calls afterChange) nothing is remembered.
  assert.equal((await LedgerAPI.setBudget('rent', '900', MONTH)).ok, true);
  LedgerAPI.afterChange();
  p.asked();
  await LedgerAPI.viewAccounts();
  assert.deepEqual(p.asked(), ['view_accounts']);
  LedgerAPI.setSession(null);
});

test('a change takes out only what was made from the tabs it wrote to, and what is asked next is never from before it', async () => {
  const p = await page();
  const { LedgerAPI } = p;
  const month = MONTH;
  await Promise.all([LedgerAPI.viewHome(month), LedgerAPI.viewAccounts(), LedgerAPI.viewBudget(month), LedgerAPI.viewBeneficiaries(), LedgerAPI.viewCategories()]);
  p.asked();
  const before = (await LedgerAPI.viewHome(month)).data;

  // A budget target: Budget is asked again; Home, Accounts and the lists are still what the server says.
  assert.deepEqual((await LedgerAPI.setBudget('rent', '900', month)).changed, ['budgets']);
  LedgerAPI.afterChange();   // lg:reload
  p.asked();
  await Promise.all([LedgerAPI.viewHome(month), LedgerAPI.viewAccounts(), LedgerAPI.viewBeneficiaries(), LedgerAPI.viewCategories()]);
  assert.deepEqual(p.asked(), [['view_home']], 'Home says what the budget needs until pay (1.20); nothing else among them is made from the budgets tab');
  await LedgerAPI.viewBudget(month);
  assert.deepEqual(p.asked(), [['view_budget']]);

  // A transaction: every figure made from it is asked again, and is the server's own.
  const saved = await LedgerAPI.createTransaction({ subcategory_key: 'groceries', from_account_id: p.w.ids.current, from_amount: '41.50', occurred_at: '2026-12-20T18:30' });
  assert.equal(saved.ok, true);
  LedgerAPI.afterChange();
  p.asked();
  const [home, accounts, people] = await Promise.all([LedgerAPI.viewHome(month), LedgerAPI.viewAccounts(), LedgerAPI.viewBeneficiaries()]);
  assert.deepEqual(p.asked(), [['view_home', 'view_accounts', 'view_beneficiaries']], 'what was spent for each beneficiary is made from transactions too (0.54), so it is asked again');
  assert.notDeepEqual(home.data, before);
  assert.deepEqual(home.data, p.w.get('view_home', { month }).data);
  assert.deepEqual(accounts.data, p.w.get('view_accounts').data);
  assert.equal(people.ok, true);

  // The whole walk again, by figure: after each change the page says what the sheet says, on every screen it remembers.
  const screens = () => Promise.all([LedgerAPI.viewHome(month), LedgerAPI.viewAccounts(), LedgerAPI.viewBudget(month), LedgerAPI.viewTransactions(month), LedgerAPI.viewPayees(), LedgerAPI.viewInsight('', ''), LedgerAPI.viewRecurring(month), LedgerAPI.viewDebts(), LedgerAPI.getOptions()]);
  const truth = () => [['view_home', { month }], ['view_accounts'], ['view_budget', { month }], ['view_transactions', { month }], ['view_payees'], ['view_insight'], ['view_recurring', { month }], ['view_debts', { month }], ['get_options']].map(([action, params]) => p.w.get(action, params).data);
  await screens();
  const changes = [
    () => LedgerAPI.createTransaction({ subcategory_key: 'eating-out', from_account_id: p.w.ids.rupee, from_amount: '700', occurred_at: '2026-12-19T13:00', payee_name: 'New Place' }),
    () => LedgerAPI.updateSetting('display_currency', 'INR'),
    () => LedgerAPI.setBudget('eating-out', '120', month),
    () => LedgerAPI.createAccount({ name: 'Pot', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-01', opening_balance: '10' }),
    () => LedgerAPI.createValuation({ account_id: p.w.ids.flat, valued_on: '2026-12-10', value: '215000' }),
    () => LedgerAPI.updateSetting('display_currency', 'GBP'),
  ];
  for (const change of changes) {
    const answer = await change();
    assert.equal(answer.ok, true, JSON.stringify(answer).slice(0, 200));
    LedgerAPI.afterChange();
    const shown = (await screens()).map(response => response.data);
    assert.deepEqual(shown, truth());
  }
  LedgerAPI.setSession(null);
});

test('an answer that was on its way when a change was saved is not remembered; a change whose answer was lost forgets everything', async () => {
  const p = await page();
  const { LedgerAPI } = p;
  await LedgerAPI.viewBeneficiaries();
  // Home is asked for, and before its answer is back a transaction is saved.
  const early = LedgerAPI.viewHome(MONTH);
  const saved = LedgerAPI.createTransaction({ subcategory_key: 'groceries', from_account_id: p.w.ids.current, from_amount: '5', occurred_at: '2026-12-20T18:30' });
  await Promise.all([early, saved]);
  LedgerAPI.afterChange();
  p.asked();
  const home = await LedgerAPI.viewHome(MONTH);
  assert.deepEqual(p.asked(), [['view_home']], 'asked again: what came back around the change is not trusted');
  assert.deepEqual(home.data, p.w.get('view_home', { month: MONTH }).data);

  // A refusal changes nothing, but the page cannot rely on that for what follows: lg:reload forgets everything.
  assert.equal((await LedgerAPI.setBudget('nope', '1', MONTH)).ok, false);
  LedgerAPI.afterChange();
  p.asked();
  await LedgerAPI.viewBeneficiaries();
  assert.deepEqual(p.asked(), [['view_beneficiaries']]);

  // The answer to a change never arrives: it may have been saved, so nothing is remembered from that moment.
  p.net.lose = 'set_budget';
  const lost = await LedgerAPI.setBudget('rent', '950', MONTH);
  p.net.lose = null;
  assert.deepEqual([lost.ok, lost.error], [false, 'connection_error']);
  p.asked();
  const budget = await LedgerAPI.viewBudget(MONTH);
  await LedgerAPI.viewBeneficiaries();
  assert.deepEqual(p.asked(), [['view_budget'], ['view_beneficiaries']]);
  assert.deepEqual(budget.data, p.w.get('view_budget', { month: MONTH }).data);

  // A report of a problem, sent behind the screen, is no change of the user's: a later reload still forgets everything.
  await LedgerAPI.viewAccounts();
  await LedgerAPI.logClientError({ message: 'x', stack: '', version: '0.47', section: 'home', kind: 'render', viewport: '1x1', online: true, agent: 'T', occurred_at: '2026-12-21T11:59:00.000Z' });
  LedgerAPI.afterChange();
  p.asked();
  await LedgerAPI.viewAccounts();
  assert.deepEqual(p.asked(), [['view_accounts']]);
  LedgerAPI.setSession(null);
});

test('what is asked ahead of time raises no loader, asks for nothing that is remembered, and is there when its screen opens', async () => {
  const p = await page();
  const { LedgerAPI } = p;
  await LedgerAPI.viewHome(MONTH);
  p.asked();
  p.busy.length = 0;
  const ahead = LedgerAPI.quietly(() => [LedgerAPI.viewHome(MONTH), LedgerAPI.viewAccounts(), LedgerAPI.viewTransactions(MONTH), LedgerAPI.getOptions()]);
  // The screen in front asks for one of them while it is on its way: it waits for that answer, and shows that it is waiting.
  const opened = LedgerAPI.viewAccounts();
  await Promise.all([...ahead, opened]);
  assert.deepEqual(p.asked(), [['view_accounts', 'view_transactions', 'get_options']]);
  assert.deepEqual(p.busy, ['read'], 'only the screen that was opened showed the loader');
  assert.equal(await opened, await ahead[1]);
  // Opened afterwards, each is drawn from what is remembered.
  p.busy.length = 0;
  await Promise.all([LedgerAPI.viewTransactions(MONTH), LedgerAPI.getOptions()]);
  assert.deepEqual([p.asked(), p.busy], [[], []]);
  // A remembered answer that is due to be looked up again is not looked up by asking ahead of time.
  LedgerAPI.recheck();
  await Promise.all(LedgerAPI.quietly(() => [LedgerAPI.viewAccounts()]));
  await settle();
  assert.deepEqual(p.asked(), []);
  await LedgerAPI.viewAccounts();
  await settle();
  assert.deepEqual(p.asked(), [['view_accounts']], 'the screen itself is what looks it up again');
  LedgerAPI.setSession(null);
});

test('prefetch: after a moment, three requests for the screens likely to be opened next; a mark while it works; nothing when locked or offline', async () => {
  const dataset = {};
  Object.defineProperty(globalThis, 'document', { value: { documentElement: { dataset }, visibilityState: 'visible', getElementById: () => null, addEventListener() {}, querySelector: () => null }, configurable: true });
  const p = await page();
  const { state } = await load('app/core/state.js');
  const { prefetchSoon, stopPrefetch } = await load('app/core/prefetch.js');
  state.locked = false;
  state.month = MONTH;
  await p.LedgerAPI.viewHome(MONTH);
  p.asked();
  p.busy.length = 0;
  prefetchSoon();
  assert.equal(dataset.prefetch, 'busy');
  await turn(300);
  assert.deepEqual(p.asked(), [], 'the screen in front goes first');
  await turn(250);
  await settle();
  // (A third, since 0.52: the screens that used to wait for their first opening.)
  assert.deepEqual(p.asked(), [['get_options', 'view_transactions', 'view_accounts', 'view_suggestions'], ['view_insight', 'view_recurring', 'view_budget', 'view_payees'], ['view_debts', 'view_owed', 'view_forecast', 'view_goals', 'view_categories', 'view_beneficiaries', 'view_projects', 'view_explore']]);
  assert.equal(dataset.prefetch, undefined);
  assert.deepEqual(p.busy, []);
  // The screens ask exactly what was asked ahead of time: each is there already.
  await Promise.all([p.LedgerAPI.viewTransactions(MONTH, { kind: '', q: '', subcategory_key: '', beneficiary: '' }), p.LedgerAPI.viewAccounts(), p.LedgerAPI.viewInsight('', ''), p.LedgerAPI.viewRecurring(MONTH),
    p.LedgerAPI.viewBudget(MONTH), p.LedgerAPI.viewPayees({ q: '', unset_only: '' }), p.LedgerAPI.getOptions()]);
  assert.deepEqual(p.asked(), []);
  // Asked again with everything remembered: nothing is sent.
  prefetchSoon();
  await turn(450);
  await settle();
  assert.deepEqual([p.asked(), dataset.prefetch], [[], undefined]);
  // Stopped before it starts (the app is locked), offline, or locked: nothing is sent.
  p.LedgerAPI.forget();
  prefetchSoon();
  stopPrefetch();
  assert.equal(dataset.prefetch, undefined);
  await turn(450);
  for (const set of [() => { state.locked = true; }, () => { state.locked = false; globalThis.navigator.onLine = false; }]) {
    set();
    prefetchSoon();
    await turn(450);
    await settle();
  }
  assert.deepEqual([p.asked(), dataset.prefetch], [[], undefined]);
  globalThis.navigator.onLine = true;
  p.LedgerAPI.setSession(null);
  delete globalThis.document;
});

test('the page is wired to all of it, keeps nothing on the device, and never sees a timing', () => {
  const main = read('app/main.js');
  assert.match(main, /LedgerAPI\.batchReads\(\);/);
  assert.match(main, /document\.addEventListener\('lg:reload', e => \{[\s\S]*?LedgerAPI\.afterChange\(\);[\s\S]*?prefetchSoon\(\);\n  \}\);/);
  assert.match(main, /document\.addEventListener\('lg:lock', \(\) => \{\n\s+state\.locked = true;\n\s+stopPrefetch\(\);/);
  assert.match(main, /if \(!state\.locked\) prefetchSoon\(\);/);
  // What is remembered is in memory only: none of the three files touches the device's storage.
  for (const file of ['app/core/api.js', 'app/core/batch.js', 'app/core/prefetch.js']) assert.equal(/localStorage\.|sessionStorage\.|indexedDB|caches\.|\bstore\.(set|get)\(/.test(read(file)), false, file);
  // The worker still keeps only the app's own files (offline-frontend.cjs shows it never keeps an answer of the backend).
  assert.equal(/exec|view_batch/.test(read('app/sw.js')), false);
  // `timings` is for the developer's key: no file of the page reads it.
  const files = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? files(dir + '/' + entry.name) : [dir + '/' + entry.name]));
  for (const file of files('app').concat(files('_shared')).filter(name => /\.(js|html)$/.test(name))) assert.equal(read(file).includes('timings'), false, file);
  // Both new modules are among the files the page loads by version.
  for (const name of ['core/batch.js', 'core/prefetch.js']) assert.ok(read('app/index.html').includes(`'${name}'`), name);
});
