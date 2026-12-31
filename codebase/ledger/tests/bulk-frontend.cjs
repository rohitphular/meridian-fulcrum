// Version 0.34, browser side: a selection on Transactions and what its actions
// ask, the toast's Undo, Recently deleted, Repeat, and what a payee fills in.
// The screen draws what the server sends and sends what the user chose:
// which rows can be ticked, which categories fit, the words, the limit and
// what may be restored are all the server's.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));
const NASTY = '<b>"x"</b> & $1';

// A server with rows of every kind in December, one on a closed account, and one deleted.
function server() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const sheet = runtime.ctx.ratesSheet_();
  [['GBP', 68.42], ['INR', 7868.30]].forEach(([currency_code, rate], index) => {
    const row = { rate_on: '2026-07-01', currency_code, rate, source: 'script', id: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'), created_at: '2026-07-01T00:00:00.000Z', updated_at: '2026-07-01T00:00:00.000Z', deleted_at: '' };
    sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const account = fields => post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const ids = {
    bank: account({ name: 'Example Bank', subtype_key: 'current', opening_balance: '5000' }), card: account({ name: 'Barclaycard', subtype_key: 'credit-card' }),
    rupees: account({ name: 'HDFC', subtype_key: 'savings', currency_code: 'INR' }), old: account({ name: 'Old saver', subtype_key: 'savings' }),
  };
  const tx = fields => post({ action: 'create_transaction', occurred_at: '2026-12-10T12:00', ...fields });
  const made = {
    shop: tx({ subcategory_key: 'groceries', from_account_id: ids.card, from_amount: '42.50', payee_name: 'Tesco', description: 'weekly shop',
      beneficiaries: [{ beneficiary_key: 'rohit', share_percent: '50' }, { beneficiary_key: 'reena', share_percent: '30' }, { beneficiary_key: 'aryan', share_percent: '20' }] }),
    lunch: tx({ subcategory_key: 'eating-out', from_account_id: ids.bank, from_amount: '18.40', payee_name: NASTY, description: NASTY }),
    pay: tx({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '3000', payee_name: 'Vega', occurred_at: '2026-12-01T09:00' }),
    abroad: tx({ subcategory_key: 'move-money', from_account_id: ids.bank, from_amount: '100', to_account_id: ids.rupees, to_amount: '11500', description: 'home' }),
    fix: tx({ subcategory_key: 'balance-decrease', from_account_id: ids.bank, from_amount: '3.21', description: 'bank fee found' }),
    out: tx({ subcategory_key: 'move-money', from_account_id: ids.bank, from_amount: '5', to_account_id: ids.old, to_amount: '5' }),
    back: tx({ subcategory_key: 'move-money', from_account_id: ids.old, from_amount: '5', to_account_id: ids.bank, to_amount: '5' }),
    gone: tx({ subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '7.77', description: NASTY }),
  };
  post({ action: 'close_account', id: ids.old, updated_at: runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts).find(row => row.id === ids.old).updated_at });
  post({ action: 'delete_transaction', id: made.gone.id, expected_updated_at: made.gone.transaction.updated_at });
  const view = () => runtime.get({ action: 'view_transactions', month: '2026-12' }).data;
  return { runtime, post, ids, made, view, form: () => runtime.get({ action: 'get_options' }).data.add_form, get: id => runtime.get({ action: 'get_transaction', id }).data };
}
const rowsOf = data => data.days.flatMap(day => day.rows);
// No hole where a value should be, and nothing of the nasty text as markup.
const clean = html => { assert.equal(/\b(undefined|NaN)\b|\[object Object\]|>null</.test(html.replace(/<svg[\s\S]*?<\/svg>/g, '')), false, html.slice(0, 300)); assert.equal(html.includes('<b>'), false, html.slice(0, 300)); };

test('the api has the five new calls: the changes carry the rows and a request_id, the preview and the restore are POSTs', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    const body = () => JSON.parse(seen.at(-1).options.body);
    const rows = [{ id: 'a', expected_updated_at: 'u' }];
    await LedgerAPI.previewBulk(rows, 'category');
    assert.deepEqual(body(), { action: 'preview_bulk', rows, change: 'category', token: 'tok' });
    await LedgerAPI.bulkUpdateTransactions(rows, { subcategory_key: 'rent' }, 'rid');
    assert.deepEqual(body(), { action: 'bulk_update_transactions', rows, change: { subcategory_key: 'rent' }, request_id: 'rid', token: 'tok' });
    await LedgerAPI.bulkDeleteTransactions(rows, 'rid');
    assert.deepEqual(body(), { action: 'bulk_delete_transactions', rows, request_id: 'rid', token: 'tok' });
    await LedgerAPI.restoreTransactions(['a', 'b']);
    assert.deepEqual(body(), { action: 'restore_transactions', ids: ['a', 'b'], token: 'tok' });
    for (const call of seen) assert.equal(call.options.method, 'POST');
    await LedgerAPI.viewDeletedTransactions();
    assert.deepEqual([seen.at(-1).options.method, new URL(seen.at(-1).url).searchParams.get('action')], ['GET', 'view_deleted_transactions']);
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('the toast can carry one action: a real button, shown only with one, that runs once, stays ten seconds and waits while it is being reached', async () => {
  const dom = stubDom();
  globalThis.document = dom.document;
  const { showMsg, hideMsg } = await load('_shared/ui.js');
  const banner = dom.document.getElementById('msgBanner'), button = dom.document.getElementById('msgAction');
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  const timers = [];
  globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  globalThis.clearTimeout = () => {};
  try {
    let ran = 0;
    showMsg('Deleted.', 'success', { label: 'Undo', seconds: 10, run: () => { ran++; } });
    assert.deepEqual([button.hidden, button.textContent, banner.attributes.role, timers.at(-1).ms], [false, 'Undo', 'status', 10000]);
    assert.equal(banner.className, 'msg toast ok');
    banner.classList.remove('hidden');   // the stand-in page keeps the class list apart from className
    // Pressed: it runs once, and the toast goes with its button.
    for (const fn of button.listeners.click) fn();
    assert.deepEqual([ran, banner.classList.names.has('hidden')], [1, true]);
    for (const fn of button.listeners.click) fn();
    assert.equal(ran, 1, 'a second press finds nothing to run');
    assert.equal(button.listeners.click.length, 1, 'wired once');
    // The server's seconds, and ten when it says none.
    showMsg('Deleted.', 'success', { label: 'Undo', seconds: 4, run() {} });
    assert.equal(timers.at(-1).ms, 4000);
    showMsg('Deleted.', 'success', { label: 'Undo', run() {} });
    assert.equal(timers.at(-1).ms, 10000);
    assert.equal(button.listeners.click.length, 1);
    // While the keyboard or the pointer is on it, it stays; leaving starts the wait again.
    const count = timers.length;
    for (const type of ['focusin', 'pointerenter']) assert.equal(banner.listeners[type].length, 1, type);
    for (const fn of banner.listeners.focusout) fn();
    assert.deepEqual([timers.length, timers.at(-1).ms], [count + 1, 10000]);
    // When its time is up the offer is gone too.
    banner.classList.remove('hidden');
    timers.at(-1).fn();
    assert.equal(banner.classList.names.has('hidden'), true);
    // The next message takes the button away; a message with no action never shows one.
    showMsg('Deleted.', 'success', { label: 'Undo', run: () => { ran++; } });
    showMsg('Saved.');
    assert.deepEqual([button.hidden, button.textContent, timers.at(-1).ms], [true, '', 4500]);
    for (const fn of button.listeners.click) fn();
    assert.equal(ran, 1, 'the button of a message that is gone does nothing');
    for (const action of [null, undefined, {}, { label: 'Undo' }, { label: '', run() {} }, { label: 7, run() {} }, 'undo']) { showMsg('Saved.', 'success', action); assert.equal(button.hidden, true); }
    // A warning with an action still stays until it is dismissed or its time is up; one without stays.
    showMsg('Not restored.', 'warn');
    assert.equal(banner.attributes.role, 'alert');
    hideMsg();
  } finally {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
  }
  // In the page it is a button between the text and Dismiss: reached with Tab, read with the message.
  assert.match(read('app/index.html'), /<div id="msgText"><\/div>\s*<button type="button" id="msgAction" hidden><\/button>\s*<button type="button" id="msgClose"/);
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  assert.ok(css.includes('.toast button{border:0;background:none;min-height:44px;'), 'every button of the toast is 44px tall');
  assert.match(css, /\.toast #msgAction\{width:auto;padding:0 12px;/);
  // The label is set as text, never as HTML.
  assert.ok(read('_shared/ui.js').includes("button.textContent = offered ? action.label : '';"));
});

test('a selection is drawn from the server\u2019s offer: its words, its actions, its limit; with no offer nothing can be ticked', async () => {
  const s = server();
  const { state } = await load('app/core/state.js');
  const { bulkOffer, selectionBar, screenActions, canTick, chosenRows, stillThere, tickAll, pickRow } = await load('app/sections/transactions.js');
  const data = s.view();
  const offer = bulkOffer(data);
  assert.equal(offer, data.bulk);
  for (const bad of [undefined, null, 'x', {}, { ...data.bulk, actions: null }, { ...data.bulk, actions: [null] }, { ...data.bulk, limit: '200' }, { ...data.bulk, count_text: null }, { ...data.bulk, limit: 0 }]) {
    assert.equal(bulkOffer({ ...data, bulk: bad }), null);
  }
  // The screen's buttons: Select turns the list into a selection, Recently deleted shows the other list.
  state.selection = { on: false, ids: [], form: null };
  const buttons = screenActions(data);
  assert.ok(buttons.includes('data-mode="select"') && buttons.includes('data-view="deleted"') && buttons.includes('>Select<') && buttons.includes('>Recently deleted<'));
  const shop = rowsOf(data).find(row => row.id === s.made.shop.id), pay = rowsOf(data).find(row => row.id === s.made.pay.id);
  const closed = rowsOf(data).filter(row => [s.made.out.id, s.made.back.id].includes(row.id));
  try {
    state.transactions.data = data;
    state.selection = { on: true, ids: [shop.id, pay.id], form: null };
    assert.equal(screenActions(data), '', 'the bar takes the place of the screen\u2019s buttons');
    const bar = selectionBar(data, state.selection);
    assert.ok(bar.includes('<b id="txSelCount" role="status">2 selected</b>'));
    for (const word of ['Select all shown', 'Clear', 'Done', 'Change category', 'Change payee', 'Delete', 'Tick the transactions to change.']) assert.ok(bar.includes(word), word);
    assert.deepEqual([...bar.matchAll(/data-bulk="(\w+)"( disabled)?/g)].map(match => [match[1], match[2] === undefined]), [['category', true], ['payee', true], ['delete', true]]);
    assert.match(bar, /<button type="button" class="danger" data-bulk="delete">/);
    // With nothing ticked, or while an action is asking, the actions cannot be pressed.
    assert.equal(selectionBar(data, { on: true, ids: [], form: null }).split(' disabled>').length, 4);
    assert.ok(selectionBar(data, { on: true, ids: [], form: null }).includes('>0 selected<'));
    // A row: one label around its tick, named for a screen reader by the server's words.
    const ticked = pickRow(shop);
    assert.match(ticked, /^<label class="row tx-pick on"><span class="imp-tick"><input type="checkbox" data-pick="[\w-]+" aria-label="Select Tesco" checked><\/span>/);
    assert.ok(ticked.includes('Groceries') && ticked.includes(shop.amount_text));
    assert.equal(/role="button"|data-open|data-act/.test(ticked), false, 'nothing else on the row can be pressed');
    // One the server will not change cannot be ticked, and says why in its words.
    for (const row of closed) {
      assert.equal(canTick(row), false);
      const html = pickRow(row);
      assert.ok(html.includes('class="row tx-pick off"') && html.includes(' disabled>') && !html.includes(' checked'));
      assert.ok(html.includes('<span class="m tx-why">Old saver is closed, so this transaction can no longer be changed or deleted.</span>'));
    }
    assert.equal(canTick(shop), true);
    // Text a person typed is text.
    const nasty = pickRow(rowsOf(data).find(row => row.id === s.made.lunch.id));
    clean(nasty);
    assert.ok(nasty.includes('&lt;b&gt;'));
    clean(selectionBar({ ...data, bulk: { ...data.bulk, count_text: NASTY + ' {count}', hint: NASTY, all_label: NASTY, actions: [{ key: NASTY, label: NASTY, icon: NASTY, tone: NASTY }] } }, state.selection));
    // What the changes are sent: each row ticked with the updated_at the list showed.
    assert.deepEqual(chosenRows(data, [pay.id, shop.id, 'not-listed']).sort((a, b) => a.id.localeCompare(b.id)), [shop, pay].map(row => ({ id: row.id, expected_updated_at: row.updated_at })).sort((a, b) => a.id.localeCompare(b.id)));
    // After fresh data: a row no longer listed, or no longer changeable, is no longer ticked.
    assert.deepEqual(stillThere(data, [shop.id, 'gone', closed[0].id, pay.id]), [shop.id, pay.id]);
    // Select all shown: every row that can be ticked, never the closed ones, never more than the limit.
    const all = tickAll(data, [pay.id], offer.limit);
    assert.deepEqual([all.ids[0], all.ids.length, all.over, all.ids.includes(closed[0].id)], [pay.id, rowsOf(data).length - 2, false, false]);
    assert.deepEqual(tickAll(data, [pay.id], 2), { ids: [pay.id, all.ids[1]], over: true });
    // An answer with a hole in it is no row to tick.
    const holed = { ...data, days: [{ ...data.days[0], rows: [null, ...data.days[0].rows] }] };
    assert.doesNotThrow(() => { stillThere(holed, [shop.id]); tickAll(holed, [], 5); chosenRows(holed, [shop.id]); });
  } finally {
    state.transactions.data = null;
    state.selection = { on: false, ids: [], form: null };
  }
});

test('how a selection behaves: only a tick ticks, the limit is the server\u2019s, a filter clears it, Escape and Back leave it, and it survives a redraw', async () => {
  const source = sectionSource('transactions');
  // The whole row is the label of its tick: the browser ticks it, and a scroll that starts on a row is no click.
  assert.ok(source.includes("if (e.target.dataset.pick !== undefined) { _tick(e.target); return; }"));
  assert.equal(/touchstart|touchend|pointerdown|mousedown/.test(source), false, 'no press handling of its own: a drag never ticks');
  const tick = source.split('function _tick(box)')[1].split('\n}')[0];
  assert.ok(tick.includes('sel.ids.length >= b.limit') && tick.includes('_syncSelection(b.limit_text)'), 'over the limit the tick does not stay and the bar says why');
  // A tick draws nothing again: the count, the buttons and the rows are updated in place, so the tick keeps the keyboard.
  const sync = source.split('function _syncSelection(note = \'\')')[1].split('\n}')[0];
  assert.equal(/innerHTML|_repaint|_paint\(/.test(sync), false);
  assert.ok(sync.includes("el('txSelCount').textContent = text") && sync.includes('node.disabled = sel.ids.length === 0 || sel.form !== null'));
  // Another search or filter clears what is ticked; the mode stays.
  const refresh = source.split('async function _refresh()')[1].split('\n}')[0];
  assert.ok(refresh.includes('state.selection.ids = [];') && refresh.includes('state.selection.form = null;') && !refresh.includes('on: false'));
  // Fresh data keeps what is ticked and still there; an answer that offers no selection ends it.
  assert.ok(source.includes("state.selection = bulkOffer(data) === null ? { on: false, ids: [], form: null } : { ...state.selection, ids: stillThere(data, state.selection.ids) };"));
  // Entering puts the keyboard on the bar, leaving puts it back on Select.
  const mode = source.split('function _selectMode(on)')[1].split('\n}')[0];
  assert.ok(mode.includes("button[data-sel=\"all\"]") && mode.includes('button[data-mode]') && mode.includes('target.focus({ preventScroll: true })'));
  // Done: the change succeeded, so the selection is over and every screen is asked for again.
  const send = source.split('async function _sendBulk()')[1].split('\n}')[0];
  assert.match(send, /if \(response\.ok === true\) \{\s*showMsg\(response\.data\.message, 'success', undoAction\(response\.data\.undo, _restore\)\);[\s\S]*?state\.selection = \{ on: false, ids: \[\], form: null \};\s*document\.dispatchEvent\(new CustomEvent\('lg:reload'\)\)/);
  // Refused: the server's sentence in the form, the ticks and the question kept.
  assert.ok(send.includes('form.error = response.message;') && send.includes("response.data?.reload === true || LOST_ANSWERS.includes(response.error)"));
  // Only the server's own "remove" deletes.
  assert.ok(send.includes('const remove = form.data.remove === true;') && send.includes('if (!remove && change === null) return;'));

  // Escape and Back: the question first, then the selection, then Recently deleted.
  const { closeLayer, layerOpen } = await load('app/core/nav.js');
  const blank = () => ({ section: 'transactions', moreOpen: false, transactions: { deleting: null, exporting: false }, selection: { on: false, ids: [], form: null }, deleted: { open: false } });
  let s = blank();
  assert.deepEqual([layerOpen(s), closeLayer(s)], [false, null]);
  s.selection = { on: true, ids: ['a', 'b'], form: { key: 'delete' } };
  assert.equal(layerOpen(s), true);
  assert.deepEqual([closeLayer(s), s.selection.form, s.selection.on, s.selection.ids], ['section', null, true, ['a', 'b']]);
  assert.deepEqual([closeLayer(s), s.selection.on, s.selection.ids, layerOpen(s)], ['section', false, [], false]);
  assert.equal(closeLayer(s), null);
  s = blank();
  s.deleted.open = true;
  assert.deepEqual([layerOpen(s), closeLayer(s), s.deleted.open, layerOpen(s)], [true, 'section', false, false]);
  // A state from before 0.34 (no such slices) closes nothing and throws nothing.
  assert.equal(closeLayer({ section: 'transactions', moreOpen: false, transactions: { deleting: null } }), null);

  // Another month, or the section left: the list is the month's again. A reload keeps what is ticked.
  const { endSelection } = await load('app/sections/transactions.js');
  const st = { selection: { on: true, ids: ['a'], form: {} }, deleted: { status: 'ok', data: {}, message: '', open: true } };
  endSelection(st);
  assert.deepEqual(st, { selection: { on: false, ids: [], form: null }, deleted: { status: 'ok', data: {}, message: '', open: false } });
  const main = read('app/main.js');
  assert.match(main, /document\.addEventListener\('lg:leave', e => \{ if \(e\.detail\.section === 'transactions'\) endSelection\(state\); \}\);/);
  assert.match(main, /exporting: false \};\n\s*\/\/ Another month is another list[^\n]*\n\s*endSelection\(state\);/);
  const reload = main.split("document.addEventListener('lg:reload'")[1].split('\n  });')[0];
  assert.ok(reload.includes("state.deleted = { ...state.deleted, status: 'idle', data: null, message: '' };") && !reload.includes('state.selection'));
  assert.ok(read('app/core/state.js').includes("selection: { on: false, ids: [], form: null },") && read('app/core/state.js').includes("deleted: { status: 'idle', data: null, message: '', open: false },"));
});

test('what an action asks is drawn from preview_bulk: only the categories that fit, the server\u2019s reason when none does, and the name its field is sent under', async () => {
  const s = server();
  const { bulkForm, bulkReadable, bulkChange } = await load('app/sections/transactions.js');
  const data = s.view();
  const pick = (...made) => made.map(one => { const row = rowsOf(data).find(entry => entry.id === one.id); return { id: row.id, expected_updated_at: row.updated_at }; });
  const ask = (rows, change) => s.runtime.post({ action: 'preview_bulk', rows, change }).data;
  const form = (answer, value = '') => ({ key: 'x', status: 'ok', data: answer, value, error: '', requestId: 'r' });

  assert.ok(bulkForm({ key: 'category', status: 'loading', data: null, value: '', error: '' }).includes('role="status">Checking the selection'));
  const category = ask(pick(s.made.shop, s.made.lunch), 'category');
  assert.equal(bulkReadable(category), true);
  let html = bulkForm(form(category, 'rent'));
  assert.ok(html.includes('<h2>Change the category of 2 transactions</h2>') && html.includes('<label for="txBulkValue">Category</label>') && html.includes('>Change 2</button>') && html.includes('>Cancel</button>'));
  assert.ok(html.includes('<option value="">Choose a category</option>'), 'nothing is chosen until the user chooses');
  assert.ok(html.includes('<option value="rent" selected>Rent</option>'));
  // Every option is one the server listed, and it lists no income, transfer or adjustment for two spends.
  const offered = category.field.groups.flatMap(group => group.options.map(option => option.value));
  assert.deepEqual([...html.matchAll(/<option value="([\w-]+)"/g)].map(match => match[1]), offered);
  for (const key of ['monthly-pay', 'move-money', 'balance-decrease']) assert.equal(offered.includes(key), false, key);
  assert.equal(html.split('<optgroup label="').length - 1, category.field.groups.length);
  assert.deepEqual(bulkChange(form(category, 'rent')), { subcategory_key: 'rent' });

  const payee = ask(pick(s.made.shop, s.made.pay), 'payee');
  html = bulkForm(form(payee, NASTY));
  assert.ok(html.includes('data-combo="txBulkNames"') && html.includes('maxlength="') && html.includes('<option value="Tesco"></option>') && html.includes('<option value="Vega"></option>'));
  clean(html);
  assert.deepEqual(bulkChange(form(payee, 'Corner Shop')), { payee_name: 'Corner Shop' });

  // Nothing fits: the server's sentence, and no button that confirms.
  for (const blocked of [ask(pick(s.made.shop, s.made.pay), 'category'), ask(pick(s.made.shop, s.made.abroad), 'payee')]) {
    assert.equal(bulkReadable(blocked), true);
    html = bulkForm(form(blocked));
    assert.ok(html.includes(blocked.blocked_text.replace(/'/g, '&#39;')) || html.includes(blocked.blocked_text));
    assert.equal(/txBulkYes|txBulkValue|type="submit"/.test(html), false);
    assert.ok(html.includes('id="txBulkNo"'));
  }

  // Delete: a question, a danger button, no field; and it is the server that says it removes.
  const remove = ask(pick(s.made.shop, s.made.abroad), 'delete');
  html = bulkForm(form(remove));
  assert.ok(html.includes('<h2>Delete 2 transactions?</h2>') && html.includes('class="danger" id="txBulkYes"') && html.includes('>Yes, delete 2</button>') && html.includes('>Keep</button>') && html.includes('Recently deleted for 30 days'));
  assert.deepEqual([remove.remove, category.remove, bulkChange(form(remove))], [true, false, null]);
  // A refusal is shown in the form, as text.
  clean(bulkForm({ ...form(remove), error: NASTY }));
  assert.ok(bulkForm({ ...form(remove), error: 'Nothing was deleted.' }).includes('role="alert"'));

  // An answer with one bad element is either not readable (the app says so) or drawn with no hole in it.
  const mutations = node => {
    const out = [];
    const walk = (at, trail) => {
      if (at === null || typeof at !== 'object') return;
      for (const key of Array.isArray(at) ? (at.length > 0 ? [0] : []) : Object.keys(at)) {
        const value = at[key], here = trail.concat([key]);
        if (Array.isArray(value)) { out.push([here, [null]]); if (value.length > 0) out.push([here.concat([0]), null]); } else if (value !== null && typeof value === 'object') out.push([here, null]);
        if (typeof value === 'string') out.push([here, null]);
        walk(value, here);
      }
    };
    walk(node, []);
    return out;
  };
  let tried = 0, refused = 0;
  for (const good of [category, payee, remove]) {
    for (const [trail, value] of mutations(good)) {
      const bad = JSON.parse(JSON.stringify(good));
      let node = bad;
      for (const key of trail.slice(0, -1)) node = node[key];
      node[trail.at(-1)] = value;
      tried++;
      if (!bulkReadable(bad)) { refused++; continue; }
      const drawn = bulkForm(form(bad));
      assert.equal(/\bundefined\b|\[object Object\]|>null</.test(drawn), false, `${trail.join('.')}: ${drawn.slice(0, 200)}`);
      // A select whose name was lost sends nothing; it can never turn into a delete.
      if (bad.field !== null && typeof bad.field?.name !== 'string') assert.equal(bulkChange(form(bad, 'x')), null);
    }
  }
  assert.ok(tried > 30 && refused > 10, `${tried} tried, ${refused} not readable`);
  for (const bad of [null, 'x', {}, { title: 'T', cancel_label: 'C', confirm_label: 'Y', hint: 'h', field: { type: 'select', label: 'L', name: 'subcategory_key', groups: [null] } },
    { title: 'T', cancel_label: 'C', confirm_label: 'Y', hint: 'h', field: { type: 'select', label: 'L', groups: [] } }]) assert.equal(bulkReadable(bad), false);
});

test('a delete offers Undo in its toast for as long as the server says, and Undo restores exactly those rows', async () => {
  const s = server();
  const { undoAction } = await load('app/sections/transactions.js');
  const row = rowsOf(s.view()).find(entry => entry.id === s.made.lunch.id);
  const answer = s.runtime.post({ action: 'delete_transaction', id: row.id, expected_updated_at: row.updated_at }).data;
  const asked = [];
  const action = undoAction(answer.undo, ids => asked.push(ids));
  assert.deepEqual([action.label, action.seconds], ['Undo', 10]);
  action.run();
  assert.deepEqual(asked, [[row.id]]);
  assert.equal(s.runtime.post({ action: 'restore_transactions', ids: asked[0] }).data.message, 'Restored 1 transaction.');
  for (const none of [undefined, null, {}, { label: 'Undo', ids: [] }, { label: '', ids: ['a'] }, { label: 'Undo' }, 'undo']) assert.equal(undoAction(none, () => {}), null);
  const source = sectionSource('transactions');
  const restore = source.split('async function _restore(ids)')[1].split('\n}')[0];
  assert.match(restore, /LedgerAPI\.restoreTransactions\(ids\)[\s\S]*?if \(response\.ok === true\) \{\s*showMsg\(response\.data\.message\);\s*document\.dispatchEvent\(new CustomEvent\('lg:reload'\)\)/);
  assert.ok(restore.includes("showMsg(response.message, 'warn')"), 'refused: the server\u2019s sentence');
  // Both deletes hand the toast the server's offer.
  assert.equal(source.split("showMsg(response.data.message, 'success', undoAction(response.data.undo, _restore))").length, 3);
});

test('Recently deleted is drawn from its own answer: each row with Restore, or the server\u2019s reason; its own words, escaped', async () => {
  const s = server();
  const { state } = await load('app/core/state.js');
  const { deletedReadable, deletedRow, renderTransactions } = await load('app/sections/transactions.js');
  // A deleted row on the account that is closed cannot come back.
  const data = s.runtime.get({ action: 'view_deleted_transactions' }).data;
  assert.equal(deletedReadable(data), true);
  const row = data.rows[0];
  const html = deletedRow(row);
  clean(html);
  assert.ok(html.includes(`data-restore="${row.id}"`) && html.includes('>Restore</button>') && html.includes('Deleted 21 Dec 2026') && html.includes('&lt;b&gt;'));
  assert.equal(/role="button"|data-open|data-act/.test(html), false);
  const locked = deletedRow({ ...row, locked_text: 'Old saver is closed, so it cannot be brought back.', actions: [] });
  assert.ok(locked.includes('<span class="tx-ask">Old saver is closed, so it cannot be brought back.</span>') && !locked.includes('data-restore'));
  // Only the action the server calls restore is a button.
  assert.equal(deletedRow({ ...row, actions: [{ key: 'purge', label: 'Delete for ever', icon: 'trash' }, null] }).includes('<button'), false);
  for (const bad of [null, {}, { ...data, rows: null }, { ...data, rows: [null] }, { ...data, rows: [{ ...row, actions: null }] }, { ...data, title: null }, { ...data, back_label: undefined }]) assert.equal(deletedReadable(bad), false);

  // The screen: loading, then the list with its title, its line and the way back; empty says so; a failure offers Try again.
  const dom = stubDom();
  globalThis.document = dom.document;
  const before = { ...state.deleted }, section = state.section;
  try {
    state.section = 'elsewhere';   // nothing is asked for again while this test draws
    state.deleted = { status: 'ok', data, message: '', open: true };
    renderTransactions(dom.mount);
    let page = dom.mount.innerHTML;
    for (const part of ['<h1>Recently deleted</h1>', '1 transaction deleted in the last 30 days', 'id="txDeletedBack"', 'Back to Transactions', 'id="txDeleted"', 'exactly as it was']) assert.ok(page.includes(part), part);
    assert.equal(/txKind|txQ|tx-sel|data-mode/.test(page), false, 'the month\u2019s list and its controls are not there');
    clean(page);
    state.deleted = { status: 'ok', data: { ...data, rows: [], count: 0, summary: '' }, message: '', open: true };
    renderTransactions(dom.mount);
    assert.ok(dom.mount.innerHTML.includes('Nothing was deleted in the last 30 days.') && !dom.mount.innerHTML.includes('data-restore'));
    state.deleted = { status: 'failed', data: null, message: NASTY, open: true };
    renderTransactions(dom.mount);
    page = dom.mount.innerHTML;
    clean(page);
    assert.ok(page.includes('id="txDeletedRetry"') && page.includes('id="txDeletedBack"'));
    state.deleted = { status: 'loading', data: null, message: '', open: true };
    renderTransactions(dom.mount);
    assert.ok(dom.mount.innerHTML.includes('role="status">Loading what was deleted'));
  } finally {
    state.deleted = before;
    state.section = section;
  }
  const source = sectionSource('transactions');
  assert.ok(source.includes("if (b !== null && b.dataset.restore !== undefined) { _restore([b.dataset.restore]); return; }"));
  assert.equal(/permanent|purge|hard.?delete/i.test(source), false, 'nothing here removes a row for good');
});

test('a row offers what the server lists between Edit and Delete, and Repeat opens the add form on a copy dated now, for every kind', async () => {
  const s = server();
  const { state } = await load('app/core/state.js');
  const { rowActions } = await load('app/sections/transactions.js');
  const { startRepeat, transactionBody, settle, lastLine } = await load('app/sections/add.js');
  const data = s.view();
  const row = id => rowsOf(data).find(entry => entry.id === id);
  assert.match(rowActions(row(s.made.shop.id)), /^<button type="button" data-id="[\w-]+" data-act="repeat"><svg[\s\S]*?<\/svg>Repeat<\/button>$/);
  assert.equal(rowActions(row(s.made.out.id)), '', 'none on a row the server offers none for');
  for (const bad of [undefined, null, 'x', [null], [{ key: 'repeat' }], [{ label: 'Repeat' }]]) assert.equal(rowActions({ id: 'a', actions: bad }), '');
  clean(rowActions({ id: NASTY, actions: [{ key: NASTY, label: NASTY, icon: NASTY }] }));
  const source = sectionSource('transactions');
  assert.ok(source.includes("return button('Edit', { iconName: 'pencil', data: { ...data, act: 'edit' } }) + rowActions(row) + button('Delete', { iconName: 'trash', data: { ...data, act: 'delete' } });"));
  const repeat = source.split('async function _repeat(id)')[1].split('\n}')[0];
  assert.ok(repeat.includes('LedgerAPI.getTransaction(id)') && repeat.includes('startRepeat(state.add, data)') && repeat.includes("detail: { section: 'add' }"));

  const form = s.form();
  const fresh = () => ({ sub: null, kind: null, subOf: {}, pick: false, q: 'x', draft: { amount: '1', amount2: '', from: '', to: '', when: '2026-01-01T00:00', description: 'half typed', payee: '', who: null }, payeeHint: 'x',
    touched: { sub: false, from: false, to: false }, error: 'x', flash: { text: 'x', warn: '' }, saving: false, requestId: 'old-id', sent: { id: 'old-id', text: '' }, editing: null, confirming: null });
  const stored = id => { const sheet = s.runtime.sheets.find(tab => tab.name === 'transactions'); const [head, ...rows] = sheet.rows; return Object.fromEntries(head.map((h, i) => [h, rows.find(r => r[head.indexOf('id')] === id)[i]])); };
  const splits = id => { const sheet = s.runtime.sheets.find(tab => tab.name === 'transaction_beneficiaries'); const [head, ...rows] = sheet.rows; return rows.filter(r => r[head.indexOf('transaction_id')] === id && r[head.indexOf('deleted_at')] === '').map(r => [r[head.indexOf('beneficiary_key')], Number(r[head.indexOf('share_percent')])]).sort(); };

  for (const [name, one] of Object.entries({ shop: s.made.shop, lunch: s.made.lunch, pay: s.made.pay, abroad: s.made.abroad, fix: s.made.fix })) {
    const original = s.get(one.id);
    const add = fresh();
    startRepeat(add, original);
    // Everything it had but its date; an id of its own; nothing left of what the form held.
    assert.deepEqual([add.sub, add.draft.amount, add.draft.from, add.draft.to, add.draft.description, add.draft.payee, add.draft.when], [original.subcategory_key, original.amount, original.from_account_id, original.to_account_id, original.description, original.payee_name, ''], name);
    assert.match(add.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.deepEqual([add.requestId === 'old-id', add.sent, add.error, add.flash, add.pick, add.q, add.payeeHint, add.editing, add.confirming], [false, null, '', null, false, '', '', null, null], name);
    assert.deepEqual(add.touched, { sub: true, from: true, to: true }, 'its payee fills in nothing');
    Object.assign(add, settle(add, form));
    assert.equal(add.kind, original.kind_key, name);
    // Saved as it stands, the server takes it, and stores the same transaction on another day.
    const category = form.categories.find(entry => entry.subcategory_key === add.sub);
    const body = transactionBody(add.draft, category, '2026-12-21T12:30', form, null, '', add.split ?? null);
    const saved = s.post({ action: 'create_transaction', ...body, request_id: add.requestId });
    const was = stored(one.id), now = stored(saved.id);
    for (const column of ['subcategory_key', 'from_account_id', 'from_amount', 'to_account_id', 'to_amount', 'description', 'payee_id']) assert.deepEqual(now[column], was[column], `${name} ${column}`);
    assert.notEqual(String(now.occurred_at), String(was.occurred_at), name);
    assert.deepEqual(splits(saved.id), splits(one.id), `${name}: the same people with the same shares`);
  }
  // The shares it came with are sent while the same people are chosen; other people get the server's even split.
  const add = fresh();
  startRepeat(add, s.get(s.made.shop.id));
  assert.deepEqual(add.split.shares, [{ beneficiary_key: 'rohit', share_percent: 50 }, { beneficiary_key: 'reena', share_percent: 30 }, { beneficiary_key: 'aryan', share_percent: 20 }]);
  const groceries = form.categories.find(entry => entry.subcategory_key === 'groceries');
  assert.deepEqual(transactionBody(add.draft, groceries, 'w', form, null, '', add.split).beneficiaries, add.split.shares);
  assert.deepEqual(transactionBody({ ...add.draft, who: ['rohit', 'reena'] }, groceries, 'w', form, null, '', add.split).beneficiaries, [{ beneficiary_key: 'rohit' }, { beneficiary_key: 'reena' }]);
  // Someone retired since is left out, and then the shares are not carried.
  const original = s.get(s.made.shop.id);
  const retired = { ...original, beneficiaries: original.beneficiaries.map(person => (person.beneficiary_key === 'aryan' ? { ...person, is_active: false } : person)) };
  startRepeat(add, retired);
  assert.deepEqual([add.draft.who, add.split], [['rohit', 'reena'], null]);
  // It ends an edit or a confirmation the form was on, and never repeats into one.
  const editing = { ...fresh(), editing: { id: 'e', status: 'ok', keep: { sub: 'rent', kind: 'spending', draft: { ...fresh().draft } } } };
  startRepeat(editing, original);
  assert.deepEqual([editing.editing, editing.sub], [null, 'groceries']);
  // An edit and a confirmation never send a repeat's shares.
  const save = sectionSource('add').split('async function _save(more = false)')[1].split('\n}')[0];
  assert.ok(save.includes('a.editing === null && confirming === null ? a.split ?? null : null'));
  assert.equal(typeof lastLine, 'function');
  assert.equal(state.add.split, undefined, 'the form starts with none');
});

test('a payee used before fills in its category, account and people, says so in the server\u2019s words, never overwrites a choice, and Undo puts the form back', async () => {
  const s = server();
  const { payeePrefill, whoPrefill, applyPayeeMemory, undoPayeeMemory, filledLine, chosenWho } = await load('app/sections/add.js');
  const form = s.form();
  const last = name => s.runtime.get({ action: 'match_payee', name }).data.last;
  const tesco = last('tesco');
  assert.deepEqual([tesco.subcategory_key, tesco.from_account_id, tesco.beneficiaries, tesco.fill_text, tesco.undo_label], ['groceries', s.ids.card, ['rohit', 'reena', 'aryan'], 'Filled from your last Tesco.', 'Undo']);
  const fresh = () => ({ sub: 'rent', kind: 'spending', subOf: { spending: 'rent' }, pick: false, q: '', draft: { amount: '9', amount2: '', from: s.ids.bank, to: '', when: '', description: '', payee: 'tesco', who: null }, payeeHint: '',
    touched: { sub: false, from: false, to: false }, error: '', flash: null, saving: false, requestId: null, sent: null, editing: null, confirming: null });
  const apply = (add, name, memory) => applyPayeeMemory(add, form, name, memory, payeePrefill(add, form, memory));

  // Nothing chosen by hand: all three are filled, and the line says where from.
  let add = fresh();
  assert.equal(apply(add, 'tesco', tesco), true);
  assert.deepEqual([add.sub, add.kind, add.subOf.spending, add.draft.from, add.draft.who, add.draft.amount], ['groceries', 'spending', 'groceries', s.ids.card, ['rohit', 'reena', 'aryan'], '9']);
  let line = filledLine(add);
  assert.ok(line.includes('id="addFilled" role="status"') && line.includes('<span>Filled from your last Tesco.</span>') && line.includes('<button type="button" class="link" id="addFillUndo">') && line.includes('Undo</button>'));
  // Undo: exactly as it was, the name still typed, and the same name fills in nothing again.
  assert.equal(undoPayeeMemory(add), true);
  assert.deepEqual([add.sub, add.kind, add.subOf.spending, add.draft.from, add.draft.who, add.draft.payee, add.draft.amount], ['rent', 'spending', 'rent', s.ids.bank, null, 'tesco', '9']);
  assert.equal(filledLine(add), '');
  assert.equal(apply(add, 'tesco', tesco), false);
  assert.deepEqual([add.sub, add.draft.who], ['rent', null]);
  assert.equal(undoPayeeMemory(add), false, 'nothing more to take back');
  // Another name is another payee: it may fill in.
  assert.equal(apply(add, 'Tesco', tesco), true);

  // What was chosen by hand stays: the category, the account, the people, each on its own.
  add = { ...fresh(), touched: { sub: true, from: false, to: false } };
  apply(add, 'tesco', tesco);
  assert.deepEqual([add.sub, add.draft.from, add.draft.who], ['rent', s.ids.card, ['rohit', 'reena', 'aryan']]);
  add = { ...fresh(), touched: { sub: false, from: true, to: false } };
  apply(add, 'tesco', tesco);
  assert.deepEqual([add.sub, add.draft.from], ['groceries', s.ids.bank]);
  add = fresh();
  add.draft.who = ['natasha'];
  apply(add, 'tesco', tesco);
  assert.deepEqual([add.sub, add.draft.who], ['groceries', ['natasha']]);
  // Everything chosen by hand: nothing happens and nothing is said.
  add = { ...fresh(), touched: { sub: true, from: true, to: true } };
  add.draft.who = ['natasha'];
  assert.equal(apply(add, 'tesco', tesco), false);
  assert.deepEqual([add.sub, add.draft.from, add.draft.who, add.filled], ['rent', s.ids.bank, ['natasha'], undefined]);
  // Never into a transaction being edited.
  add = { ...fresh(), editing: { id: 'e' } };
  assert.equal(apply(add, 'tesco', tesco), false);
  assert.equal(filledLine({ ...fresh(), editing: { id: 'e' }, filled: { name: 'tesco', text: 'x', undo_label: 'Undo', before: {}, undone: false } }), '');

  // The people: only when every one is a chip the form offers, the category takes people, and they are not just you.
  const groceries = form.categories.find(entry => entry.subcategory_key === 'groceries'), pay = form.categories.find(entry => entry.subcategory_key === 'monthly-pay');
  assert.deepEqual(whoPrefill(fresh(), form, groceries, tesco), ['rohit', 'reena', 'aryan']);
  assert.equal(whoPrefill(fresh(), form, groceries, { ...tesco, beneficiaries: ['rohit', 'nobody'] }), null);
  assert.equal(whoPrefill(fresh(), form, groceries, { ...tesco, beneficiaries: [...form.who_for.default_keys] }), null);
  assert.equal(whoPrefill(fresh(), form, pay, tesco), null);
  for (const none of [null, undefined, {}, { beneficiaries: [] }, { beneficiaries: 'rohit' }, { beneficiaries: [null] }]) assert.equal(whoPrefill(fresh(), form, groceries, none), null);
  assert.deepEqual(chosenWho(form.who_for, fresh().draft), form.who_for.default_keys);
  // An answer from before 0.34 (no words) still fills in, and shows no line with nothing to say.
  add = fresh();
  assert.equal(apply(add, 'tesco', { subcategory_key: 'groceries', from_account_id: s.ids.card, to_account_id: '' }), true);
  assert.deepEqual([add.sub, add.filled, filledLine(add)], ['groceries', null, '']);
  // The words are the server's, as text.
  add = fresh();
  apply(add, 'tesco', { ...tesco, fill_text: NASTY, undo_label: NASTY });
  line = filledLine(add);
  clean(line);
  assert.ok(line.includes('&lt;b&gt;'));

  const source = sectionSource('add');
  assert.equal(/Filled from|your last/.test(source), false, 'the sentence is not written in the browser');
  const asked = source.split('async function _matchPayee()')[1].split('\n}')[0];
  assert.ok(asked.includes('if (!applyPayeeMemory(a, state.options.data.add_form, name, response.data.last, payeePrefill(a, state.options.data.add_form, response.data.last))) return;'));
  // A choice made by hand after the fill takes the offer to undo it all away.
  assert.equal(source.split('a.filled = null;').length >= 4, true);
  assert.ok(source.includes("if (b.id === 'addFillUndo') {") && source.includes('_dropFilled();'));
  assert.match((read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css')), /\.add-filled button\.link,\.add-kept button\.link\{min-height:44px;/);
});

test('entering several in a row: the amount has the keyboard when the form opens and after each save, with a decimal keypad; the date starts at now and the last one is a press away', async () => {
  const { lastLine } = await load('app/sections/add.js');
  const source = sectionSource('add');
  assert.ok(source.includes('<input id="addAmount" data-field="amount" inputmode="decimal" placeholder="0.00"'));
  assert.ok(source.includes('<input id="addAmount2" data-field="amount2" inputmode="decimal" placeholder="0.00"'));
  // Focus: once per opening, only for a new entry, never while the picker is open, and again after a save.
  const focus = source.split('function _focusAmount()')[1].split('\n}')[0];
  assert.ok(focus.includes('if (!_wantAmount) return;') && focus.includes('if (a.editing !== null) { _wantAmount = false; return; }') && focus.includes("if (field === null || a.pick) return;") && focus.includes('field.focus({ preventScroll: true })'));
  assert.ok(source.includes("document.addEventListener('lg:leave', e => { if (e.detail?.section === 'add') _wantAmount = true; });"));
  const saved = source.split('if (response.ok === true) {')[1].split('return;')[0];
  assert.ok(saved.includes('_wantAmount = true;'));
  // What stays for the next entry is what stayed before 0.34 (the category and the accounts); the rest starts again.
  for (const reset of ["a.draft.amount = ''", "a.draft.description = ''", "a.draft.when = ''", "a.draft.payee = ''", 'a.draft.who = null', 'a.split = null', 'a.filled = null']) assert.ok(saved.includes(reset), reset);
  assert.equal(/a\.draft\.(from|to) = ''|a\.sub = null/.test(saved), false);
  assert.ok(saved.indexOf('a.lastWhen = a.draft.when;') < saved.indexOf("a.draft.when = ''"), 'the date that was typed is remembered before When goes back to now');
  // An entry kept on this device because the server was not reached is as it was: nothing new rides on it.
  assert.ok(source.includes("else Object.assign(a, { draft: { ...a.draft, amount: '', amount2: '', description: '', when: '', payee: '', project: null, who: null }, payeeHint: '', touched: { sub: false, from: false, to: false } });"));

  // The line under When: only for a new entry, only when the last one had a date of its own, only while this one has none.
  const add = { editing: null, confirming: null, lastWhen: '2026-12-10T12:00', draft: { when: '' } };
  const line = lastLine(add);
  assert.ok(line.includes('id="addWhenLast"') && line.includes('class="link"'));
  assert.equal(line.includes('2026-12-10'), false, 'no date is formatted in the browser');
  for (const none of [{ ...add, lastWhen: '' }, { ...add, lastWhen: undefined }, { ...add, draft: { when: '2026-12-11T09:00' } }, { ...add, editing: { id: 'e' } }, { ...add, confirming: { recurring_id: 'r' } }]) assert.equal(lastLine(none), '');
  assert.match(source, /if \(b\.id === 'addWhenLast'\) \{\s*_capture\(\);\s*a\.draft\.when = a\.lastWhen;/);
});

test('the stylesheet: the bar stays in sight, every new control is 44px, nothing new has a colour of its own; and the version is the new one', () => {
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  const block = css.slice(css.indexOf('/* bulk edit, undo and faster entry (0.34)'), css.indexOf('/* Goals (0.33)'));
  assert.ok(block.length > 500);
  assert.ok(block.includes('.tx-sel{position:sticky;top:calc(var(--sat) + 66px);'));
  assert.equal(/#[0-9A-Fa-f]{3,8}\b|rgb\(/.test(block), false);
  assert.equal(/min-height:(?!44px)\d/.test(block), false, 'no control is made shorter than 44px');
  assert.ok(css.includes('.imp-tick{flex:0 0 44px;min-height:44px;'), 'the tick is a 44px target');
  assert.ok(block.includes('.row .m.tx-why{white-space:normal;'), 'the reason a row cannot be ticked is read whole');
  // On a phone the bar's words stay and only its icons go; the limit's sentence is never hidden.
  assert.ok(block.includes('.tx-sel .hint:not(.warn){display:none}'));
  assert.match(read('app/sw.js'), /const VERSION = '0\.73';/);
  assert.match(read('app/index.html'), /var LEDGER_VERSION = '0\.73';/);
});
