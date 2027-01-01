// Fixes from the 0.41 walkthrough, browser side. Each screen draws what the
// server sends and decides nothing.
//   B04  Accounts lists the closed accounts under a fold; one can be reopened
//   W05  an account that cannot be closed says why, and is never asked about
//   W06  the line under Terms is the chosen kind of account's own
//   the words of the Accounts form and its toasts are the server's
//   W04  Goals: the server's words for "no open goals"; Delete, with Undo
//   B20  Import goes back to where it was opened from, and the navigation shows that
//   B19  New transaction opened from Reconcile comes back to the comparison
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const settle = async (turns = 12) => { for (let n = 0; n < turns; n++) await new Promise(resolve => setImmediate(resolve)); };
const strip = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '');
const NASTY = '<img src=x onerror=alert(1)> & "Caf\u00e9"';
const ESCAPED = '&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Caf\u00e9&quot;';

// A book on 15 December 2026: a bank account with money in it, an empty pot,
// a closed account whose name is markup, a mortgage, and two goals, one closed.
function server() {
  const clock = { now: Date.parse('2026-12-15T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const add = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const ids = { bank: add({ name: 'Everyday', opening_balance: '1000' }), pot: add({ name: 'Pot', subtype_key: 'savings' }), old: add({ name: NASTY, institution: 'Old Bank', subtype_key: 'savings' }),
    gone: add({ name: 'Twin', subtype_key: 'savings' }), tin: add({ name: 'Tin', subtype_key: 'savings', opening_balance: '20' }) };
  const stamp = id => runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).find(row => row.id === id).updated_at;
  post({ action: 'close_account', id: ids.old, updated_at: stamp(ids.old) });
  // Closed, and its name taken since by an open account: it cannot be reopened.
  post({ action: 'close_account', id: ids.gone, updated_at: stamp(ids.gone) });
  ids.twin = add({ name: 'Twin', subtype_key: 'savings' });
  const goal = fields => post({ action: 'create_goal', kind: 'save', ...fields }).id;
  const goals = { holiday: goal({ name: 'Holiday', account_id: ids.pot, target_amount: '500' }), tin: goal({ name: NASTY, account_id: ids.tin, target_amount: '10' }) };
  const goalStamp = id => { const data = runtime.get({ action: 'view_goals' }).data; return [...data.goals, ...data.closed].find(row => row.id === id).updated_at; };
  post({ action: 'close_goal', id: goals.tin, expected_updated_at: goalStamp(goals.tin) });
  return { runtime, clock, ids, goals, post, goalStamp };
}

// A section in node, against that server. `answer` may change what an action answers.
async function screen(s, section, hooks = {}) {
  await load('app/main.js');   // before there is a document: it must not start itself
  const dom = stubDom([...read('app/index.html').matchAll(/ id="([\w-]+)"/g)].map(match => match[1]).concat(['loadingOverlay', 'loadingCancel', 'loadingText', 'busyBar']));
  globalThis.document = dom.document;
  globalThis.window = { scrollTo() {} };
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const seen = [], events = [], opened = [];
  globalThis.fetch = async (url, options = {}) => {
    const body = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    for (const name of ['token', 'ip', 'city', 'country', 'ua']) delete body[name];
    seen.push({ method: options.method ?? 'GET', ...body });
    s.clock.now += 1000;
    let answer = JSON.parse(JSON.stringify(options.method === 'POST' ? s.runtime.post(body) : s.runtime.get(body)));
    if (typeof hooks.answer === 'function') answer = hooks.answer(body.action, answer) ?? answer;
    return { ok: true, json: async () => answer };
  };
  const [{ state }, { LedgerAPI }, paint, { SECTIONS }, forms, acc, goals, imp, rec, ui] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/core/paint.js'),
    load('app/sections/sections.js'), load('app/sections/forms.js'), load('app/sections/accounts.js'), load('app/sections/goals.js'), load('app/sections/import.js'), load('app/sections/reconcile.js'), load('_shared/ui.js')]);
  LedgerAPI.onBusy(() => {}, () => {});
  LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  LedgerAPI.forget();
  paint.nameSections([...SECTIONS, ...forms.FORMS]);
  Object.assign(state, { locked: false, moreOpen: false, section });
  state.options = { status: 'idle', data: null, message: '' };
  state.accounts = { status: 'idle', data: null, message: '', open: null, form: null, valuing: null };
  state.goals = { status: 'idle', data: null, message: '', open: null, closing: null, form: null, error: '', error_id: null };
  state.import = { status: 'idle', data: null, message: '', type: '', table: null, filter: '', account: '', fileName: '', text: '', preview: null, mapping: null, choices: {}, open: null, mapOpen: false, error: '', busy: false, requestId: null, done: '' };
  state.reconcile = { status: 'idle', data: null, message: '', account: '', date: null, balance: '', replace: false, preview: null, error: '', busy: false, requestId: null, done: '' };
  const renders = { accounts: acc.renderAccounts, goals: goals.renderGoals, import: imp.renderImport, reconcile: rec.renderReconcile };
  const roots = { accounts: 'accRoot', goals: 'goalRoot', import: 'impRoot', reconcile: 'recRoot' };
  const show = async (key = section) => { state.section = key; paint.draw(key, renders[key], dom.mount); await settle(); };
  // What main.js does on lg:reload, for these screens.
  const reload = async (key = section) => {
    LedgerAPI.forget();
    state.options = { status: 'idle', data: null, message: '' };
    state.accounts = { status: 'idle', data: null, message: '', open: null, form: null, valuing: null };
    state.goals = { ...state.goals, status: 'idle', data: null, message: '', closing: null, form: null, error: '', error_id: null };
    state.import = { ...state.import, status: 'idle', data: null, message: '' };
    state.reconcile = { ...state.reconcile, status: 'idle', data: null, message: '', preview: null };
    await show(key);
  };
  // The recorders are added by the test once the screen is drawn: a screen may listen before them, as it does before main.js.
  const record = () => { dom.document.addEventListener('lg:reload', event => events.push(event.detail ?? null)); dom.document.addEventListener('lg:open', event => opened.push(event.detail.section)); };
  const fire = async (type, event) => { for (const fn of dom.document.getElementById(roots[state.section])?.listeners[type] ?? []) fn(event); await settle(); };
  const press = fields => { const b = { id: '', dataset: {}, ...fields }; return fire('click', { target: { closest: selector => (selector === 'button' ? b : null), dataset: {}, classList: { contains: () => false } }, preventDefault() {} }); };
  const tap = id => { const row = { dataset: { open: id }, classList: { contains: () => true } }; return fire('click', { target: { closest: selector => (selector === '.row.tap' ? row : null), dataset: {}, classList: { contains: () => false } }, preventDefault() {} }); };
  const html = () => dom.mount.innerHTML;
  const toast = () => ({ text: dom.document.getElementById('msgText').textContent, action: dom.document.getElementById('msgAction') });
  const sent = action => seen.filter(call => call.action === action);
  return { dom, state, seen, sent, events, opened, forms, acc, goals, imp, rec, ui, show, reload, record, fire, press, tap, menu: id => press({ dataset: { menu: id } }), html, toast, done: () => ui.hideMsg() };
}

// ── B04: the closed accounts ──────────────────────────────────────────────────

test('Accounts lists the closed accounts under a fold, in the server\u2019s words, shut until asked for; nothing typed reaches the page as markup', async () => {
  const s = server();
  const p = await screen(s, 'accounts');
  try {
    await p.show();
    const closed = p.state.accounts.data.closed;
    const html = strip(p.html());
    assert.ok(html.includes(`<details class="card fold" id="accClosed"><summary>${closed.title} <span class="badge b-neutral">2</span></summary><p class="hint acc-closed-hint">${closed.hint}</p><div class="list">`));
    // After the groups, and each closed account once, with its last line.
    assert.ok(html.indexOf('id="accClosed"') > html.indexOf('<div class="cols">'));
    const fold = html.slice(html.indexOf('id="accClosed"'));
    for (const row of closed.accounts) assert.equal(fold.split(`data-open="${row.id}"`).length - 1, 1);
    assert.ok(fold.includes(`<div class="t">${ESCAPED}</div><div class="m">Old Bank \u00b7 Savings \u00b7 closed 15 Dec 2026</div>`));
    assert.equal(p.html().includes(NASTY), false);
    assert.equal(fold.includes('data-act='), false);
    // A closed account is in no group above the fold.
    assert.equal(html.slice(0, html.indexOf('id="accClosed"')).includes(ESCAPED), false);
    // The fold keeps its place through a redraw.
    await p.fire('toggle', { target: { id: 'accClosed', open: true } });
    await p.show();
    assert.ok(p.html().includes('<details class="card fold" id="accClosed" open>'));
    // With none closed there is no fold at all.
    p.state.accounts.data.closed.accounts = [];
    await p.show();
    assert.equal(p.html().includes('accClosed'), false);
  } finally { p.done(); }
});

test('Show Transactions on an open account and on a closed one opens Transactions narrowed to it, and sends nothing (0.74)', async () => {
  const s = server();
  const p = await screen(s, 'accounts');
  try {
    await p.show();
    p.record();
    const open = p.state.accounts.data.groups.flatMap(group => group.accounts)[0].id;
    const sent = p.seen.length;
    for (const id of [open, s.ids.old]) {
      await p.tap(id);
      assert.ok(strip(p.html()).includes(`<button type="button" data-act="transactions" data-id="${id}">Transactions</button>`));
      await p.press({ dataset: { act: 'transactions', id } });
    }
    assert.deepEqual(p.opened, [open, s.ids.old].map(id => 'transactions:group:account:' + id));
    assert.equal(p.seen.length, sent);
  } finally { p.done(); }
});

test('a closed account opens to Reopen: one request with the copy the screen holds, the server\u2019s sentence, and everything asked for again', async () => {
  const s = server();
  const p = await screen(s, 'accounts');
  try {
    await p.show();
    p.record();
    const row = p.state.accounts.data.closed.accounts.find(entry => entry.id === s.ids.old);
    await p.tap(s.ids.old);
    assert.match(strip(p.html()), new RegExp(`<div class="row-acts"><button type="button" data-act="reopen" data-id="${s.ids.old}">Reopen</button><button type="button" data-act="transactions" data-id="${s.ids.old}">Transactions</button></div>`));
    await p.press({ dataset: { act: 'reopen', id: s.ids.old } });
    assert.deepEqual(p.sent('reopen_account'), [{ method: 'POST', action: 'reopen_account', id: s.ids.old, updated_at: row.updated_at }]);
    assert.deepEqual(p.events, [null]);
    assert.equal(p.toast().text, `${NASTY} is open again.`);
    await p.reload();
    assert.deepEqual([p.state.accounts.data.closed.accounts.map(entry => entry.id), p.state.accounts.data.groups.flatMap(group => group.accounts).some(entry => entry.id === s.ids.old)], [[s.ids.gone], true]);
  } finally { p.done(); }
});

test('one that cannot be reopened says why in the server\u2019s sentence and its button is off; a refusal is shown in its row', async () => {
  const s = server();
  let refuse = false;
  const p = await screen(s, 'accounts', { answer: (action, answer) => (action === 'reopen_account' && refuse ? { ok: false, error: 'account_name_taken', message: NASTY } : answer) });
  try {
    await p.show();
    p.record();
    const row = p.state.accounts.data.closed.accounts.find(entry => entry.id === s.ids.gone);
    assert.deepEqual(row.reopen, { allowed: false, reason: 'An open account is now called Twin. Rename that one first, then reopen this one.' });
    await p.tap(s.ids.gone);
    assert.ok(strip(p.html()).includes(`<span class="hint" id="accReopenWhy">${row.reopen.reason}</span><button type="button" data-act="reopen" data-id="${s.ids.gone}" disabled aria-describedby="accReopenWhy">Reopen</button>`));
    // Pressed all the same (a page that was changed by hand): nothing is sent.
    await p.press({ dataset: { act: 'reopen', id: s.ids.gone } });
    assert.equal(p.sent('reopen_account').length, 0);
    // A refusal the page did not expect: the server's sentence, escaped, in the row; nothing is reloaded.
    refuse = true;
    await p.tap(s.ids.old);
    await p.press({ dataset: { act: 'reopen', id: s.ids.old } });
    assert.ok(strip(p.html()).includes(`<div class="row-acts"><div class="msg err"`) && p.html().includes(ESCAPED));
    assert.deepEqual(p.events, []);
    // Shut and opened again, the sentence has gone.
    await p.tap(s.ids.old);
    await p.tap(s.ids.old);
    assert.equal(p.html().includes('msg err'), false);
  } finally { p.done(); }
});

// ── W05: the rule before the question ─────────────────────────────────────────

test('an account that cannot be closed shows the server\u2019s reason with Close switched off, and is never asked about; one that can is asked in the server\u2019s words', async () => {
  const s = server();
  const p = await screen(s, 'accounts');
  try {
    await p.show();
    p.record();
    const data = p.state.accounts.data;
    const bank = data.groups.flatMap(group => group.accounts).find(row => row.id === s.ids.bank);
    assert.deepEqual(bank.close, { allowed: false, reason: 'Everyday still has a balance of £1,000.00. Bring it to zero before closing.' });
    await p.press({ dataset: { act: 'edit', id: s.ids.bank } });
    let html = strip(p.html());
    assert.ok(html.includes(`<span class="acc-end"><button type="button" id="accClose" disabled aria-describedby="accCloseWhy">${data.close_form.label}</button></span></div><span class="hint" id="accCloseWhy">${bank.close.reason}</span>`));
    await p.press({ id: 'accClose' });
    assert.deepEqual([p.state.accounts.form.closing, p.html().includes('acc-ask'), p.sent('close_account').length], [false, false, 0]);
    await p.press({ id: 'accCancel' });

    // The pot is empty: Close is on, no reason is shown, and the question is the server's.
    await p.press({ dataset: { act: 'edit', id: s.ids.pot } });
    html = strip(p.html());
    assert.ok(html.includes(`<span class="acc-end"><button type="button" id="accClose">${data.close_form.label}</button></span></div></div>`));
    assert.equal(html.includes('accCloseWhy'), false);
    await p.press({ id: 'accClose' });
    html = strip(p.html());
    assert.ok(html.includes(`<span class="acc-ask">${data.close_form.ask}</span><button type="button" id="accCloseYes" class="danger">${data.close_form.yes_label}</button><button type="button" id="accCloseNo">${data.close_form.no_label}</button>`));
    const stamp = data.groups.flatMap(group => group.accounts).find(row => row.id === s.ids.pot).updated_at;
    // The goal that follows the pot does not stop it: the server is the only judge.
    await p.press({ id: 'accCloseYes' });
    assert.deepEqual(p.sent('close_account'), [{ method: 'POST', action: 'close_account', id: s.ids.pot, updated_at: stamp }]);
    assert.equal(p.toast().text, 'Pot is closed. Its history stays.');
    assert.deepEqual(p.events, [null]);
  } finally { p.done(); }
});

// ── W06, and the form's words ─────────────────────────────────────────────────

test('the line under Terms is the chosen kind of account\u2019s: savings does not speak of a monthly payment, a mortgage does', async () => {
  const s = server();
  const p = await screen(s, 'accounts');
  try {
    await p.show();
    await p.press({ id: 'accAdd' });
    const { findSubtype } = p.acc;
    const types = p.state.options.data.account_form.types;
    const under = () => (strip(p.html()).match(/<h2>Terms<\/h2><span class="hint">([^<]*)<\/span>/) ?? [])[1];
    for (const key of ['savings', 'fixed-deposit', 'mortgage', 'personal-loan', 'credit-card']) {
      p.state.accounts.form.draft.subtype_key = key;
      await p.show();
      assert.equal(under(), findSubtype(types, key).terms_hint, key);
    }
    p.state.accounts.form.draft.subtype_key = 'savings';
    await p.show();
    assert.deepEqual([under(), p.html().includes('monthly payment')], ['Optional.', false]);
    p.state.accounts.form.draft.subtype_key = 'mortgage';
    await p.show();
    assert.equal(under(), 'Optional. The monthly payment is not here: it is set on Recurring.');
    // A kind with no terms has no Terms heading at all.
    p.state.accounts.form.draft.subtype_key = 'current';
    await p.show();
    assert.equal(under(), undefined);
  } finally { p.done(); }
});

test('the Accounts form\u2019s title, its buttons and every toast are the server\u2019s words; the section keeps none of them, and no fallback', async () => {
  const s = server();
  const p = await screen(s, 'accounts');
  try {
    await p.show();
    const data = p.state.accounts.data;
    // The main button, and the button of the empty screen, say what add_action says.
    data.add_action.label = NASTY;
    data.form.new_title = `${NASTY} title`;
    data.form.add_label = NASTY;   // round 5: the form's own button (Add account) is the form's word, not the main button's (New account)
    await p.show();
    assert.ok(strip(p.html()).includes(`<button type="button" id="accAdd" class="primary">${ESCAPED}</button>`));
    await p.press({ id: 'accAdd' });
    assert.ok(strip(p.html()).includes(`<h1>${ESCAPED} title</h1>`) && strip(p.html()).includes(`<button type="submit" class="primary" id="accSave">${ESCAPED}</button><button type="button" id="accCancel">${data.form.cancel_label}</button>`));
    await p.press({ id: 'accCancel' });
    await p.press({ dataset: { act: 'edit', id: s.ids.pot } });
    assert.ok(strip(p.html()).includes('<h1>Edit Pot</h1>') && strip(p.html()).includes(`id="accSave">${data.form.save_label}</button>`));
    // Saved: the toast is the sentence of the answer.
    p.record();
    await p.fire('submit', { preventDefault() {} });
    assert.deepEqual([p.sent('update_account').length, p.toast().text, p.events], [1, 'Changes saved.', [null]]);
  } finally { p.done(); }
  const source = read('app/sections/accounts.js');
  for (const words of ['Add account', 'New account', 'Save changes', 'Close account', 'Close this account', 'Yes, close', 'Account closed', 'Account added', 'Changes saved', 'Valuation saved', 'Tap an account', 'Closed accounts', 'open again']) {
    assert.equal(source.includes(words), false, words);
  }
  assert.equal(/add_action[^\n]*\?[^\n]*:\s*\{ label:/.test(source), false);   // no stand-in for the server's button
  assert.ok(source.includes('const add = d.add_action;') && source.includes('_saved(response.data.message)'));
  assert.equal(source.split('_saved(response.data.message)').length - 1, 4);
});

test('an answer without the words the screen needs is a failed screen with Try again, never words of the app\u2019s own', async () => {
  const s = server();
  for (const drop of ['add_action', 'form', 'close_form', 'closed', 'sub']) {
    const p = await screen(s, 'accounts', { answer: (action, answer) => { if (action === 'view_accounts') delete answer.data[drop]; return answer; } });
    try {
      await p.show();
      assert.deepEqual([p.state.accounts.status, p.html().includes('id="accRetry"'), p.html().includes('accAdd')], ['failed', true, false], drop);
    } finally { p.done(); }
  }
});

// ── W04: Goals ────────────────────────────────────────────────────────────────

test('Goals with closed goals and none open says what the server says: no open goals, above the Closed list', async () => {
  const s = server();
  s.post({ action: 'close_goal', id: s.goals.holiday, expected_updated_at: s.goalStamp(s.goals.holiday) });
  const p = await screen(s, 'goals');
  try {
    await p.show();
    const data = p.state.goals.data;
    assert.deepEqual([data.goals.length, data.closed.length, data.empty_text.startsWith('No open goals.')], [0, 2, true]);
    const html = strip(p.html());
    assert.ok(html.includes(`<p>${data.empty_text}</p>`) || html.includes(data.empty_text));
    assert.equal(html.includes('No goals yet'), false);
    assert.ok(html.indexOf(data.empty_text) < html.indexOf(`<h2>${data.closed_title}</h2>`));
    assert.equal(read('app/sections/goals.js').includes('No goals'), false);
  } finally { p.done(); }
});

test('an open goal can be deleted: the server\u2019s question first, one request with the copy on screen, and a toast whose Undo brings it back', async () => {
  const s = server();
  const p = await screen(s, 'goals');
  try {
    await p.show();
    p.record();
    const data = p.state.goals.data;
    const goal = data.goals[0];
    await p.menu(goal.id);
    assert.ok(strip(p.html()).includes(`data-act="close" data-id="${goal.id}">${goal.close_label}</button><button type="button" data-act="delete" data-id="${goal.id}">${data.delete_label}</button></div>`));
    await p.press({ dataset: { act: 'delete', id: goal.id } });
    assert.ok(strip(p.html()).includes(`<span class="acc-ask">${data.delete_confirm.text}</span><button type="button" class="danger" data-act="delete-yes" data-id="${goal.id}">${data.delete_confirm.yes_label}</button><button type="button" data-act="delete-no" data-id="${goal.id}">${data.delete_confirm.no_label}</button>`));
    assert.equal(p.html().includes(data.confirm.text), false);
    assert.equal(p.sent('delete_goal').length, 0);
    // No: nothing is sent, and the three actions are back.
    await p.press({ dataset: { act: 'delete-no', id: goal.id } });
    assert.deepEqual([p.state.goals.closing, p.sent('delete_goal').length, p.html().includes('acc-ask'), p.html().includes('data-act="delete"')], [null, 0, false, true]);
    // Escape and Back put the question away as they do the one about closing.
    await p.press({ dataset: { act: 'delete', id: goal.id } });
    const { closeLayer } = await load('app/core/nav.js');
    assert.deepEqual([closeLayer(p.state), p.state.goals.closing], ['section', null]);
    // Yes: one delete, then everything is asked for again; the toast offers Undo under the server's word.
    await p.press({ dataset: { act: 'delete', id: goal.id } });
    await p.press({ dataset: { act: 'delete-yes', id: goal.id } });
    assert.deepEqual(p.sent('delete_goal'), [{ method: 'POST', action: 'delete_goal', id: goal.id, expected_updated_at: goal.updated_at }]);
    assert.deepEqual(p.events, [null]);
    const toast = p.toast();
    assert.deepEqual([toast.text, toast.action.textContent, toast.action.hidden], ['Deleted Holiday.', 'Undo', false]);
    await p.reload();
    assert.equal(p.state.goals.data.goals.length, 0);
    // Undo: one restore, the server's sentence, and the list asked for again.
    for (const fn of toast.action.listeners.click) fn({});
    await settle();
    assert.deepEqual(p.sent('restore_goal'), [{ method: 'POST', action: 'restore_goal', id: goal.id }]);
    assert.deepEqual([p.events, p.toast().text], [[null, null], 'Holiday is back.']);
    await p.reload();
    assert.deepEqual(p.state.goals.data.goals.map(row => row.id), [goal.id]);
  } finally { p.done(); }
});

test('a closed goal opens to Delete alone, asked the same way; from a server that offers no delete it is the plain list it was', async () => {
  const s = server();
  const p = await screen(s, 'goals');
  try {
    await p.show();
    p.record();
    const data = p.state.goals.data;
    const row = data.closed[0];
    assert.equal(row.id, s.goals.tin);
    assert.ok(strip(p.html()).includes(`<div class="row tap" tabindex="0" role="button" aria-expanded="false" data-open="${row.id}">`));
    assert.equal(p.html().includes(NASTY), false);
    await p.tap(row.id);
    assert.ok(strip(p.html()).includes(`<div class="row-acts goal-acts"><button type="button" data-act="delete" data-id="${row.id}">${data.delete_label}</button></div>`));
    await p.press({ dataset: { act: 'delete', id: row.id } });
    assert.ok(strip(p.html()).includes(`<span class="acc-ask">${data.delete_confirm.text}</span>`));
    await p.press({ dataset: { act: 'delete-yes', id: row.id } });
    assert.deepEqual(p.sent('delete_goal'), [{ method: 'POST', action: 'delete_goal', id: row.id, expected_updated_at: row.updated_at }]);
    assert.equal(p.toast().text, `Deleted ${NASTY}.`);
    await p.reload();
    assert.deepEqual([p.state.goals.data.closed.length, p.html().includes(`<h2>${data.closed_title}</h2>`)], [0, false]);
  } finally { p.done(); }
  // An answer kept from before the server offered it has no words for Delete: none is drawn.
  const q = await screen(server(), 'goals', { answer: (action, answer) => {
    if (action === 'view_goals') { delete answer.data.delete_label; delete answer.data.delete_confirm; }
    return answer;
  } });
  try {
    await q.show();
    const { goalsReadable } = q.goals;
    assert.equal(goalsReadable(q.state.goals.data), true);
    assert.ok(strip(q.html()).includes('<div class="list" role="list"><div class="row" role="listitem">'));
    assert.equal(q.html().includes('data-act="delete"'), false);
    await q.tap(q.state.goals.data.goals[0].id);
    assert.equal(q.html().includes('data-act="delete"'), false);
  } finally { q.done(); }
});

test('a delete the server refuses shows its sentence with the goal; one that is out of date says so and asks for the list again', async () => {
  const s = server();
  let answerWith = null;
  const p = await screen(s, 'goals', { answer: (action, answer) => (action === 'delete_goal' && answerWith !== null ? answerWith : answer) });
  try {
    await p.show();
    p.record();
    const goal = p.state.goals.data.goals[0];
    await p.menu(goal.id);
    answerWith = { ok: false, error: 'something_else', message: NASTY };
    await p.press({ dataset: { act: 'delete-yes', id: goal.id } });
    assert.ok(p.html().includes(ESCAPED) && p.html().includes('msg err'));
    assert.deepEqual([p.events, p.state.goals.closing], [[], null]);
    answerWith = { ok: false, error: 'stale_write', message: 'This was changed somewhere else. Reload and try again.' };
    await p.press({ dataset: { act: 'delete-yes', id: goal.id } });
    assert.deepEqual([p.events, p.toast().text], [[null], 'This was changed somewhere else. Reload and try again.']);
  } finally { p.done(); }
});

// ── B20: Import goes back to where it was opened from ─────────────────────────

test('Import remembers the screen it was opened from: Back goes there in the server\u2019s words, and the navigation shows that section', async () => {
  const s = server();
  const p = await screen(s, 'settings');
  try {
    const { openImport, importBack } = p.imp;
    const { FORMS, importParent } = p.forms;
    const form = FORMS.find(entry => entry.key === 'import');
    // Opened from nowhere that is known, it belongs to Transactions, as it always did.
    assert.equal(form.parent, 'transactions');
    // Settings → Import from CSV: main.js calls openImport before the screen is shown.
    openImport(p.state, 'accounts');
    assert.deepEqual([p.state.import.from, p.state.import.type, form.parent], ['settings', 'accounts', 'settings']);
    await p.show('import');
    p.record();
    const data = p.state.import.data;
    assert.ok(strip(p.html()).includes('<button type="button" data-go="settings:data">Back to Settings</button>'));
    assert.equal(p.html().includes('data-go="accounts"'), false);
    // Another kind chosen on the screen itself: still back to Settings.
    await p.fire('change', { target: { id: 'impType', value: 'statement', dataset: {} } });
    assert.deepEqual([p.state.import.type, p.state.import.from, form.parent], ['statement', 'settings', 'settings']);
    assert.ok(strip(p.html()).includes('<button type="button" data-go="settings:data">Back to Settings</button>') && !p.html().includes('data-go="transactions"'));
    // (On the section of Settings that Import is in: 0.53.)
    await p.press({ dataset: { go: 'settings:data' } });
    assert.deepEqual(p.opened, ['settings:data']);
    // Opened from Accounts next time, it is Accounts' again.
    p.state.section = 'accounts';
    openImport(p.state, 'accounts');
    assert.deepEqual([p.state.import.from, form.parent, importBack(data, null, p.state.import.from)], ['accounts', 'accounts', { label: 'Back to Accounts', section: 'accounts' }]);
    // From Reconcile (a screen of Accounts): Back to Reconcile, and Accounts is what the navigation shows.
    p.state.section = 'reconcile';
    openImport(p.state, '');
    assert.deepEqual([form.parent, importBack(data, null, 'reconcile')], ['accounts', { label: 'Back to Reconcile', section: 'reconcile' }]);
    // A screen the server has no words for: the kind's own way back, as before.
    const type = data.types.find(entry => entry.key === 'payees');
    assert.deepEqual(importBack(data, type, 'home'), { label: 'Back to Payees', section: 'payees' });
    assert.deepEqual(importBack(data, null, undefined), { label: data.back_label, section: data.back_section });
    assert.deepEqual(importBack({ ...data, backs: undefined }, type, 'settings'), { label: 'Back to Payees', section: 'payees' });
    assert.deepEqual(['', undefined, null, 7, 'import', 'add', 'reconcile', 'payees'].map(importParent), ['transactions', 'transactions', 'transactions', 'transactions', 'transactions', 'transactions', 'accounts', 'payees']);
  } finally { p.done(); }
  // The navigation reads `parent` each time it is drawn, and remembers it as the section to open on.
  const nav = read('app/core/nav.js');
  assert.ok(nav.includes('_byKey(state.section)?.parent ?? state.section'));
  assert.ok(read('app/core/places.js').includes("if (key === 'import') openImport(s, rest.join(':'));\n"));
  assert.equal(/Back to /.test(read('app/sections/import.js')), false);
});

// ── B19: back from New transaction to the comparison ──────────────────────────

test('New transaction opened from a comparison comes back to it, saved or cancelled, with the date and balance kept and the comparison asked for again', async () => {
  const s = server();
  const p = await screen(s, 'reconcile');
  try {
    const { returnFromAdd, startReconcile } = p.rec;
    startReconcile(p.state, s.ids.bank);
    await p.show();
    p.record();   // after the screen: in the browser it listens before main.js does
    await p.fire('input', { target: { id: 'recDate', value: '2026-12-10' } });
    await p.fire('input', { target: { id: 'recBalance', value: '900' } });
    await p.fire('submit', { preventDefault() {} });
    assert.equal(p.sent('preview_reconcile').length, 1);
    assert.match(strip(p.html()), /<button type="button" data-go="add" data-out="compare">New transaction<\/button>/);
    assert.deepEqual([p.state.reconcile.away, returnFromAdd(p.state, 'transactions')], [undefined, null]);

    // New transaction is pressed: the form opens, and Reconcile waits for it.
    await p.press({ dataset: { go: 'add', out: 'compare' } });
    assert.deepEqual([p.opened, p.state.reconcile.away, p.state.reconcile.recheck], [['add'], true, true]);
    assert.deepEqual([returnFromAdd(p.state, 'transactions'), returnFromAdd(p.state, 'add'), returnFromAdd(p.state, 'home')], ['reconcile', null, null]);
    p.state.section = 'add';

    // Cancel: the form asks for its list (add.js), and gets this screen instead.
    const asked = { section: 'transactions' };
    p.dom.document.dispatchEvent(new CustomEvent('lg:open', { detail: asked }));
    assert.deepEqual([asked.section, p.opened, p.state.reconcile.away], ['reconcile', ['add', 'reconcile'], false]);
    await p.show('reconcile');
    assert.deepEqual([p.sent('preview_reconcile').length, p.state.reconcile.date, p.state.reconcile.balance, p.state.reconcile.recheck], [2, '2026-12-10', '900', false]);
    assert.deepEqual(p.sent('preview_reconcile')[1], p.sent('preview_reconcile')[0]);
    assert.ok(p.html().includes('id="recResult"'));

    // Again, and this time it is saved: the form names its list and asks for everything again.
    await p.press({ dataset: { go: 'add', out: 'compare' } });
    p.state.section = 'add';
    s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: s.ids.bank, from_amount: '100', occurred_at: '2026-12-09T10:00' });
    p.state.section = 'transactions';
    p.dom.document.dispatchEvent(new CustomEvent('lg:reload'));
    assert.deepEqual([p.state.section, p.state.reconcile.away, p.state.reconcile.recheck], ['reconcile', false, true]);
    await p.reload('reconcile');
    assert.deepEqual([p.sent('preview_reconcile').length, p.state.reconcile.balance, p.state.reconcile.recheck], [3, '900', false]);
    // The balance typed now matches: the server says so, and offers to record it.
    assert.deepEqual([p.state.reconcile.preview.can_save, p.html().includes('id="recSave"')], [true, true]);
    // Drawn again, nothing more is asked.
    await p.show('reconcile');
    assert.equal(p.sent('preview_reconcile').length, 3);
  } finally { p.done(); }
});

test('the form left any other way does not come back: the navigation, Back, or a reload that is not the form\u2019s save', async () => {
  const s = server();
  const p = await screen(s, 'reconcile');
  try {
    p.rec.startReconcile(p.state, s.ids.bank);
    await p.show();
    p.record();
    await p.fire('input', { target: { id: 'recBalance', value: '900' } });
    await p.fire('submit', { preventDefault() {} });
    await p.press({ dataset: { go: 'add', out: 'compare' } });
    p.state.section = 'add';
    // The navigation was used: the form is left (nav.js says so), and that is the end of it.
    p.dom.document.dispatchEvent(new CustomEvent('lg:leave', { detail: { section: 'add' } }));
    assert.equal(p.state.reconcile.away, false);
    const asked = { section: 'transactions' };
    p.state.section = 'home';
    p.dom.document.dispatchEvent(new CustomEvent('lg:open', { detail: asked }));
    p.state.section = 'transactions';
    p.dom.document.dispatchEvent(new CustomEvent('lg:reload'));
    assert.deepEqual([asked.section, p.state.section], ['transactions', 'transactions']);
    // "Save and add another" asks for everything again with the form still on screen: it stays.
    p.state.reconcile.away = true;
    p.state.section = 'add';
    p.dom.document.dispatchEvent(new CustomEvent('lg:reload'));
    assert.deepEqual([p.state.section, p.state.reconcile.away], ['add', true]);
    // A link of the form that is not from the comparison (Back to Accounts) arms nothing.
    p.state.reconcile.away = false;
    p.state.reconcile.recheck = false;
    p.state.section = 'reconcile';
    await p.show('reconcile');
    await p.press({ dataset: { go: 'accounts' } });
    assert.deepEqual([p.state.reconcile.away, p.state.reconcile.recheck], [false, false]);
  } finally { p.done(); }
});

test('what Reconcile relies on: the form goes back to its list in the two ways it is heard, and Reconcile listens before the app does', () => {
  // add.js, _leaveEdit: Cancel asks for Transactions; a save names it as the section and asks for everything again.
  const add = read('app/sections/add.js');
  const leave = add.slice(add.indexOf('function _leaveEdit(reload)'), add.indexOf('async function _saveEdit'));
  assert.ok(leave.includes("if (!reload) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'transactions' } })); return; }"));
  assert.ok(leave.indexOf("state.section = 'transactions';") !== -1 && leave.indexOf("state.section = 'transactions';") < leave.indexOf("new CustomEvent('lg:reload')"));
  // main.js adds its listeners when the app starts, after every module has been read; it reads the section from the event as it is then.
  const main = read('app/main.js');
  assert.ok(main.indexOf('function init()') !== -1 && main.indexOf('function init()') < main.indexOf("document.addEventListener('lg:open'"));
  assert.ok(read('app/core/places.js').includes("const [key, ...rest] = String(link ?? '').split(':');"));
  assert.ok(main.includes('showSection(e.detail?.section ?? state.section ?? \'home\');'));
  // Reconcile listens as soon as it is read, in the capture phase, and once per page.
  const rec = read('app/sections/reconcile.js');
  assert.match(rec, /\n_wire\(\);\n/);
  assert.equal(rec.split("document.addEventListener('lg:open'").length - 1, 1);
  assert.match(rec, /document\.addEventListener\('lg:open', e => \{[\s\S]*?\}, true\);/);
  assert.match(rec, /document\.addEventListener\('lg:reload', \(\) => \{[\s\S]*?\}, true\);/);
  // No rule about money or a match has come into the screen with it.
  assert.equal(/Math\.|parseFloat|Number\(|toFixed/.test(rec), false);
});
