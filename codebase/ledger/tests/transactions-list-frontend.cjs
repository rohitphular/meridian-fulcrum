// Task 08, browser side: the Transactions list sends its filter to the server
// and narrows nothing itself; Edit reuses the add form; Delete asks in the row.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));

// A seeded server with a bank account in pounds, one in rupees and a card.
function server() {
  const runtime = gasRuntime({ clock: { now: Date.parse('2026-12-21T12:00:00Z') } });
  runtime.post({ action: 'seed_lookups' });
  const add = fields => runtime.post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).data.id;
  const ids = {
    bank: add({ name: 'Example Bank', subtype_key: 'current', opening_balance: '1000' }),
    savings: add({ name: 'Marcus', subtype_key: 'savings' }),
    rupees: add({ name: 'HDFC', subtype_key: 'savings', currency_code: 'INR' }),
    card: add({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-683' }),
  };
  return { runtime, ids, form: () => runtime.get({ action: 'get_options' }).data.add_form };
}
const of = (form, key) => form.categories.find(row => row.subcategory_key === key);
const WHEN = '2026-12-20T18:30';

test('the api has the list calls, and view_transactions carries the filter without empty values', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  for (const name of ['getTransaction', 'updateTransaction', 'deleteTransaction']) assert.equal(typeof LedgerAPI[name], 'function', name);
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    const query = () => Object.fromEntries(new URL(seen.at(-1).url).searchParams);
    await LedgerAPI.viewTransactions('2026-12', { kind: 'transfer', q: 'coffee & tea', subcategory_key: '' });
    assert.deepEqual(query(), { action: 'view_transactions', month: '2026-12', kind: 'transfer', q: 'coffee & tea', token: 'tok' });
    await LedgerAPI.viewTransactions('', { kind: '', q: '', subcategory_key: 'groceries' });
    assert.deepEqual(query(), { action: 'view_transactions', subcategory_key: 'groceries', token: 'tok' });
    await LedgerAPI.viewTransactions('2026-12');   // as task 06 calls it
    assert.deepEqual(query(), { action: 'view_transactions', month: '2026-12', token: 'tok' });
    await LedgerAPI.getTransaction('abc');
    assert.deepEqual([seen.at(-1).options.method, query().action, query().id], ['GET', 'get_transaction', 'abc']);
    await LedgerAPI.deleteTransaction('abc', '2026-12-21T12:00:00.000Z');
    assert.equal(seen.at(-1).options.method, 'POST');
    assert.deepEqual(JSON.parse(seen.at(-1).options.body), { action: 'delete_transaction', id: 'abc', expected_updated_at: '2026-12-21T12:00:00.000Z', token: 'tok' });
    await LedgerAPI.updateTransaction({ id: 'abc', expected_updated_at: 'u', subcategory_key: 'groceries' });
    assert.deepEqual(JSON.parse(seen.at(-1).options.body), { action: 'update_transaction', id: 'abc', expected_updated_at: 'u', subcategory_key: 'groceries', token: 'tok' });
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('the list sends kind, search and subcategory to the server and filters nothing in the browser', async () => {
  const { listFilter } = await load('app/sections/transactions.js');
  assert.deepEqual(listFilter({ kind: 'transfer', q: '  coffee ', sub: '' }), { kind: 'transfer', q: 'coffee', subcategory_key: '', beneficiary: '', group: '' });
  assert.deepEqual(listFilter({ kind: '', q: '', sub: 'groceries' }), { kind: '', q: '', subcategory_key: 'groceries', beneficiary: '', group: '' });
  const source = sectionSource('transactions');
  assert.ok(source.includes("LedgerAPI.viewTransactions(state.month ?? '', listFilter(t), quiet)"));
  // No narrowing here: nothing is filtered, searched or matched over the rows.
  assert.equal(/\.filter\(|\.includes\(q|toLowerCase|category-search|searchCategories/.test(source.replace('GONE.includes(response.error)', '')), false);
  // Typing waits before asking; the kind asks at once; both go through the one request function.
  assert.ok(/addEventListener\('input'[\s\S]*?clearTimeout\(_typing\);\s*_typing = setTimeout\(_refresh, SEARCH_PAUSE_MS\)/.test(source));
  assert.ok(/addEventListener\('change'[\s\S]*?Object\.assign\(state\.transactions, \{ kind: e\.target\.value, group: '', via: false \}\);\s*_refresh\(\)/.test(source));
  // A later answer wins: an older one is dropped.
  assert.ok(source.includes('if (ticket !== _ticket) return false;'));
  // The kinds, the placeholder, the chip's name and the empty words are the server's.
  for (const field of ['kind.kind_key', 'kind.kind_value', 'd.search_label', 'd.filter.subcategory_value', 'd.truncated_text', 't.q']) {
    const uses = [...source.matchAll(new RegExp('\\$\\{([^}]*\\b' + field.replace(/\./g, '\\.') + '\\b[^}]*)\\}', 'g'))];
    assert.ok(uses.length > 0, field);
    for (const match of uses) assert.ok(match[1].includes('esc(') || /===/.test(match[1]), `${field}: ${match[0]}`);
  }
  assert.ok(source.includes("emptyState('search', d.empty_text)"));
  for (const word of ['All kinds', 'Search description', 'matches']) assert.equal(source.includes(word), false, word);
  // The search box is not redrawn with the list, so typing is never interrupted.
  const paint = source.split('function _paint()')[1].split('\n}')[0];
  assert.equal(paint.includes('txQ'), false);
  assert.ok(paint.includes("el('txList').innerHTML"));
});

test('the filter survives a reload and a change of month; Categories opens the list on one subcategory', () => {
  const main = read('app/main.js');
  for (const event of ['lg:reload', 'lg:month']) {
    const body = main.split(`addEventListener('${event}'`)[1].split('});')[0];
    assert.ok(body.includes("state.transactions = { ...state.transactions, status: 'idle', data: null, message: '', open: null, deleting: null, exporting: false }"), event);
    assert.equal(/kind:|q:|sub:/.test(body), false, event);
  }
  assert.ok(read('app/core/state.js').includes("transactions: { status: 'idle', data: null, message: '', open: null, deleting: null, kind: '', q: '', sub: '', who: '', group: '', via: false, exporting: false, more: false, focusNew: false }"));
  const categories = read('app/sections/categories.js');
  const handler = categories.split('transactions: key => {')[1].split('},')[0];
  assert.ok(handler.includes("kind: '', q: '', sub: key") && handler.includes("status: 'idle'"));
  assert.ok(handler.includes("new CustomEvent('lg:open', { detail: { section: 'transactions' } })"));
  // The server offers the action on every row, and never holds it back.
  const runtime = gasRuntime();
  runtime.post({ action: 'seed_lookups' });
  const view = runtime.get({ action: 'view_categories' }).data;
  assert.ok(view.actions.some(action => action.key === 'transactions'));
  for (const row of view.rows) assert.ok(row.actions.includes('transactions') && !row.actions_later.includes('transactions'), row.subcategory_key);
});

test('a row shows Edit and Delete; Delete asks in the same line and sends the updated_at the row carried', () => {
  const source = sectionSource('transactions');
  const actions = source.split('function _actions(row)')[1].split('\n}')[0];
  assert.ok(actions.includes('Delete this transaction?') && actions.includes("'Yes, delete'") && actions.includes("'Keep'"));
  assert.ok(actions.includes("button('Edit'") && actions.includes("button('Delete'"));
  assert.ok(source.includes("(open ? `<div class=\"row-acts\">${_actions(row)}</div>` : '')"));
  assert.equal(/confirm\(|alert\(/.test(source), false);   // no browser dialogs
  const remove = source.split('async function _delete(id)')[1].split('\n}')[0];
  assert.ok(remove.includes('LedgerAPI.deleteTransaction(row.id, row.updated_at)'));
  // Since 0.34 the toast carries the server's Undo offer with the message.
  assert.ok(/response\.ok === true\) \{[^}]*?showMsg\(response\.data\.message, 'success', undoAction\(response\.data\.undo, _restore\)\);\s*document\.dispatchEvent\(new CustomEvent\('lg:reload'\)\)/.test(remove));
  // Refused: the server's sentence; changed or gone elsewhere: the list is loaded again.
  assert.ok(remove.includes("showMsg(response.message, 'warn')") && remove.includes('GONE.includes(response.error)'));
  assert.ok(source.includes("const GONE = ['stale_write', 'transaction_not_found']"));
  // Only "Yes, delete" sends anything.
  assert.equal(source.split('deleteTransaction').length, 2);
  assert.ok(source.includes("if (b.dataset.act === 'yes') _delete(id);"));
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  for (const rule of ['.tools{', '.tools .search{', '.tx-ask{', '.tx-sub{']) assert.ok(css.includes(rule), rule);
});

test('editDraft fills the form from get_transaction, and what it sends back is saved by the server', async () => {
  const { editDraft, transactionBody, settle, chosenSides, twoCurrencies } = await load('app/sections/add.js');
  const { runtime, ids, form } = server();
  const made = runtime.post({ action: 'create_transaction', subcategory_key: 'move-money', occurred_at: WHEN, description: 'To India',
    from_account_id: ids.bank, from_amount: '500', to_account_id: ids.rupees, to_amount: '57500' }).data;
  const got = runtime.get({ action: 'get_transaction', id: made.id }).data;
  const filled = editDraft(got);
  assert.deepEqual(filled, { sub: 'move-money', kind: 'transfer',
    draft: { amount: '500.00', amount2: '57500.00', from: ids.bank, to: ids.rupees, when: WHEN, description: 'To India', payee: '', project: '', who: null } });
  const f = form();
  assert.deepEqual(settle(filled, f), { kind: 'transfer', sub: 'move-money' });
  const category = of(f, 'move-money');
  assert.deepEqual([chosenSides(category, filled.draft).from, chosenSides(category, filled.draft).to], [ids.bank, ids.rupees]);
  assert.notEqual(twoCurrencies(f, category, filled.draft), null);   // so the second amount is drawn, filled
  // Unchanged, it saves as it was; with both amounts changed, both are saved.
  const send = draft => runtime.post({ action: 'update_transaction', id: got.id, expected_updated_at: runtime.get({ action: 'get_transaction', id: got.id }).data.updated_at,
    ...transactionBody(draft, category, draft.when, f) });
  assert.equal(send(filled.draft).ok, true);
  const changed = send({ ...filled.draft, amount: '400', amount2: '46,400' });
  assert.equal(changed.data.message, 'Changes saved. Example Bank is now £600.00. HDFC is now ₹46,400.00.');
  // The To account changed to one in pounds: one amount, and the old second amount is not sent.
  const same = { ...filled.draft, amount: '400', to: ids.savings };
  assert.equal(twoCurrencies(f, category, same), null);
  assert.equal(send(same).data.message, 'Changes saved. Example Bank is now £600.00. Marcus is now £400.00. HDFC is now ₹0.00.');
  // A spend: one amount, one account; changing its subcategory keeps what was typed.
  const spend = runtime.post({ action: 'create_transaction', subcategory_key: 'groceries', occurred_at: WHEN, from_account_id: ids.card, from_amount: '9.80', description: 'Tesco' }).data;
  const one = editDraft(runtime.get({ action: 'get_transaction', id: spend.id }).data);
  assert.deepEqual(one.draft, { amount: '9.80', amount2: '', from: ids.card, to: '', when: WHEN, description: 'Tesco', payee: '', project: '', who: ['rohit'] });
  // The people it came with, unchanged, are not sent (task 10): the server keeps its split.
  const body = transactionBody(one.draft, of(f, 'eating-out'), one.draft.when, f, one.draft.who);
  assert.deepEqual(body, { subcategory_key: 'eating-out', occurred_at: WHEN, description: 'Tesco', from_account_id: ids.card, from_amount: '9.80', payee_name: '', project_id: '' });
});

test('endEdit puts the form back on the new entry it held, and does nothing when no edit is on', async () => {
  const { endEdit } = await load('app/sections/add.js');
  const held = { amount: '12', amount2: '', from: 'a', to: '', when: '', description: 'half typed' };
  const add = { sub: 'move-money', kind: 'transfer', subOf: {}, pick: true, q: 'x', error: 'old', flash: null, saving: false,
    draft: { amount: '500.00', amount2: '57500.00', from: 'b', to: 'c', when: WHEN, description: 'To India' },
    editing: { id: 't1', status: 'ok', updated_at: 'u', note: '', message: '', keep: { sub: 'groceries', kind: 'spending', draft: held } } };
  endEdit(add);
  assert.deepEqual([add.editing, add.sub, add.kind, add.pick, add.q, add.error], [null, 'groceries', 'spending', false, '', '']);
  assert.deepEqual(add.draft, held);
  assert.notEqual(add.draft, held);   // a copy: the kept draft is not shared
  const before = JSON.stringify(add);
  endEdit(add);
  assert.equal(JSON.stringify(add), before);
});

test('Edit opens the add form with an editing id: title, button and Cancel change, and a save returns to the list', () => {
  const list = sectionSource('transactions');
  const edit = list.split('function _edit(id)')[1].split('\n}')[0];
  assert.ok(edit.includes("a.editing = { id, status: 'idle'") && edit.includes('keep: { sub: a.sub, kind: a.kind, draft: { ...a.draft } }'));
  assert.ok(edit.includes("new CustomEvent('lg:open', { detail: { section: 'add' } })"));
  const source = sectionSource('add');
  assert.ok(source.includes("const title = e === null ? NEW_TITLE : 'Edit transaction';"));
  assert.ok(source.includes("e === null ? form.save_new_label : form.save_label"));
  // Cancel is there on a new entry too since 0.39 (the form is part of Transactions); an expected item being confirmed has its own way back.
  assert.ok(source.includes("(c !== null ? '' : button('Cancel', { id: 'addCancel', iconName: 'x' }))"));
  assert.ok(source.includes("if (b.id === 'addCancel') { _leaveEdit(false); return; }"));
  // The form is filled from get_transaction, never from the list's row.
  const loadEdit = source.split('async function _loadEdit()')[1].split('\n}')[0];
  assert.ok(loadEdit.includes('LedgerAPI.getTransaction(e.id)') && loadEdit.includes('Object.assign(state.add, editDraft(data))') && loadEdit.includes('e.updated_at = data.updated_at'));
  // One save path: the same body as a new entry, sent as an update with the updated_at last seen.
  assert.ok(source.includes('if (a.editing !== null) { _saveEdit(body); return; }'));
  const save = source.split('async function _saveEdit(body)')[1].split('\n}')[0];
  assert.ok(save.includes('LedgerAPI.updateTransaction({ id: e.id, expected_updated_at: e.updated_at, ...body })'));
  assert.ok(/response\.ok === true\) \{[\s\S]*?showMsg\([\s\S]*?_leaveEdit\(true\);/.test(save));
  // stale_write: the server's sentence above the form, and the transaction is loaded again.
  assert.ok(/a\.error = response\.message;[\s\S]*?if \(response\.error === 'stale_write'\) e\.status = 'idle';\s*_repaint\(\)/.test(save));
  assert.ok(/response\.error === 'transaction_not_found'\) \{ showMsg\(response\.message, 'warn'\); _leaveEdit\(true\); return; \}/.test(save));
  // Back to the list: after a change through lg:reload, never a loader called by hand; Cancel reloads nothing.
  const leave = source.split('function _leaveEdit(reload)')[1].split('\n}')[0];
  assert.ok(leave.includes('endEdit(state.add)') && leave.includes("state.section = 'transactions'") && leave.includes("new CustomEvent('lg:reload')"));
  assert.ok(/if \(!reload\) \{ document\.dispatchEvent\(new CustomEvent\('lg:open', \{ detail: \{ section: 'transactions' \} \}\)\); return; \}/.test(leave));
  assert.equal(/loadAll|renderTransactions|viewTransactions/.test(source), false);
  // The note about a retired category or a closed account is the server's.
  assert.ok(source.includes("message('warn', e.note)"));
  for (const word of ['no longer in use', 'changed somewhere else', 'Changes saved', 'Deleted.', 'is now']) assert.equal(source.includes(word) || list.includes(word), false, word);
});

test('leaving the add form drops an edit, so Add is a new entry the next time', () => {
  const nav = read('app/core/nav.js');
  assert.ok(nav.includes("if (state.section !== null && state.section !== section.key) document.dispatchEvent(new CustomEvent('lg:leave', { detail: { section: state.section } }));"));
  assert.ok(nav.indexOf("'lg:leave'") < nav.indexOf('state.section = section.key'));
  const main = read('app/main.js');
  assert.ok(main.includes("document.addEventListener('lg:leave', e => { if (e.detail.section === 'add') endEdit(state.add); });"));
  assert.ok(read('app/core/state.js').includes('editing: null }'));
});
