// Task 10, browser side: the Who for chips of the add form (the keys go to the
// server, which does the split; the hint is the server's even split, looked
// up), the Beneficiaries card in Settings, and the two smaller places a
// beneficiary shows: a filter chip on Transactions, a field on a payee.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));

// A seeded server with a bank account and a savings account.
function server() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const add = fields => runtime.post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).data.id;
  const ids = { bank: add({ name: 'Lloyds', subtype_key: 'current', opening_balance: '1000' }), savings: add({ name: 'Marcus', subtype_key: 'savings' }) };
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const get = fields => runtime.get(fields).data;
  return { runtime, ids, post, get, form: () => get({ action: 'get_options' }).add_form };
}
const of = (form, key) => form.categories.find(row => row.subcategory_key === key);
const WHEN = '2026-12-20T18:30';
const draft = fields => ({ amount: '10', amount2: '', from: '', to: '', when: '', description: '', payee: '', who: null, ...fields });

test('the api has the beneficiary calls, and each sends what the server takes', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  for (const name of ['viewBeneficiaries', 'createBeneficiary', 'updateBeneficiary', 'retireBeneficiary']) assert.equal(typeof LedgerAPI[name], 'function', name);
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    const query = () => Object.fromEntries(new URL(seen.at(-1).url).searchParams);
    const body = () => JSON.parse(seen.at(-1).options.body);
    await LedgerAPI.viewBeneficiaries();
    assert.deepEqual([seen.at(-1).options.method, query()], ['GET', { action: 'view_beneficiaries', token: 'tok' }]);
    await LedgerAPI.createBeneficiary('Daya');
    assert.deepEqual([seen.at(-1).options.method, body()], ['POST', { action: 'create_beneficiary', beneficiary_value: 'Daya', token: 'tok' }]);
    await LedgerAPI.updateBeneficiary({ beneficiary_key: 'reena', expected_updated_at: 'u', birth_year: '' });
    assert.deepEqual(body(), { action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: 'u', birth_year: '', token: 'tok' });   // an emptied field is sent: it clears the value
    await LedgerAPI.retireBeneficiary('reena', 'u');
    assert.deepEqual(body(), { action: 'retire_beneficiary', beneficiary_key: 'reena', expected_updated_at: 'u', token: 'tok' });
    await LedgerAPI.viewTransactions('2026-12', { kind: '', q: '', subcategory_key: '', beneficiary: 'reena' });
    assert.deepEqual(query(), { action: 'view_transactions', month: '2026-12', beneficiary: 'reena', token: 'tok' });
    // The split goes in the body as a list, as it is.
    await LedgerAPI.createTransaction({ subcategory_key: 'groceries', beneficiaries: [{ beneficiary_key: 'rohit' }, { beneficiary_key: 'reena' }] });
    assert.deepEqual(body().beneficiaries, [{ beneficiary_key: 'rohit' }, { beneficiary_key: 'reena' }]);
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('the chips come from get_options: only spending has them, and yourself starts selected', async () => {
  const { hasWho, chosenWho, whoChips } = await load('app/sections/add.js');
  const { form } = server();
  const f = form();
  assert.deepEqual(['groceries', 'monthly-pay', 'move-money', 'balance-decrease'].map(key => hasWho(f, of(f, key))), [true, false, false, false]);
  assert.deepEqual(whoChips(f.who_for).map(chip => chip.beneficiary_value), ['Rohit', 'Reena', 'Aryan', 'Natasha']);
  assert.deepEqual(chosenWho(f.who_for, draft()), ['rohit']);
  assert.deepEqual(chosenWho(f.who_for, draft({ who: [] })), ['rohit']);
  assert.deepEqual(chosenWho(f.who_for, draft({ who: ['reena', 'aryan'] })), ['reena', 'aryan']);
  // A server that sends no chips (an older one): no row, and nothing is sent.
  assert.equal(hasWho({ ...f, who_for: undefined }, of(f, 'groceries')), false);
  // Someone an edited transaction has who is no longer offered is a chip too, once.
  const extra = [{ beneficiary_key: 'gran', beneficiary_value: 'Gran' }, { beneficiary_key: 'reena', beneficiary_value: 'Reena' }];
  assert.deepEqual(whoChips(f.who_for, extra).map(chip => chip.beneficiary_key), ['rohit', 'reena', 'aryan', 'natasha', 'gran']);
});

test('toggleWho: a chip goes in or out, in the chips\' order, and at least one is always selected', async () => {
  const { toggleWho, whoChips } = await load('app/sections/add.js');
  const w = server().form().who_for;
  const chips = whoChips(w);
  assert.deepEqual(toggleWho(w, chips, ['rohit'], 'aryan'), ['rohit', 'aryan']);
  assert.deepEqual(toggleWho(w, chips, ['rohit', 'aryan'], 'reena'), ['rohit', 'reena', 'aryan']);   // the order of the chips, not of the taps
  assert.deepEqual(toggleWho(w, chips, ['rohit', 'reena'], 'rohit'), ['reena']);
  assert.deepEqual(toggleWho(w, chips, ['reena'], 'reena'), ['rohit']);   // the last one out: yourself again
  assert.deepEqual(toggleWho(w, chips, ['rohit'], 'rohit'), ['rohit']);
  const selected = ['rohit'];
  toggleWho(w, chips, selected, 'reena');
  assert.deepEqual(selected, ['rohit']);   // a new list each time; the one in the draft is not changed in place
});

test('the hint under the chips is exactly what the server stores, for every number of people', async () => {
  const { splitHint, whoChips, transactionBody } = await load('app/sections/add.js');
  const { ids, post, get, form } = server();
  const f = form();
  const chips = whoChips(f.who_for);
  assert.equal(splitHint(f.who_for, chips, ['rohit', 'reena', 'aryan']), 'Split: Rohit 34%, Reena 33%, Aryan 33%');
  assert.equal(splitHint(f.who_for, chips, ['rohit']), 'Split: Rohit 100%');
  for (const who of [['rohit'], ['reena'], ['rohit', 'natasha'], ['reena', 'aryan', 'natasha'], ['rohit', 'reena', 'aryan', 'natasha']]) {
    const body = transactionBody(draft({ from: ids.bank, who }), of(f, 'groceries'), WHEN, f);
    const made = post({ action: 'create_transaction', ...body });
    assert.equal(splitHint(f.who_for, chips, who), get({ action: 'get_transaction', id: made.id }).split_text, who.join());
  }
  // More people than the server sent a split for: no line, never a guess.
  assert.equal(splitHint({ ...f.who_for, even_splits: [[100]] }, chips, ['rohit', 'reena']), '');
  // Nothing is worked out here: the shares are looked up in the server's table.
  const source = sectionSource('add');
  const hint = source.split('export function splitHint(')[1].split('\n}')[0];
  assert.ok(hint.includes('whoFor.even_splits[keys.length - 1]') && hint.includes('whoFor.split_text'));
  assert.equal(/Math\.|\/ |\* |100/.test(hint), false);
  assert.equal(/Math\.floor|Math\.round|% /.test(source), false);
});

test('transactionBody sends the selected keys on spending, without shares, and nothing on any other kind', async () => {
  const { transactionBody } = await load('app/sections/add.js');
  const { runtime, ids, form } = server();
  const f = form();
  const spend = transactionBody(draft({ from: ids.bank, who: ['rohit', 'reena', 'aryan'] }), of(f, 'groceries'), WHEN, f);
  assert.deepEqual(spend.beneficiaries, [{ beneficiary_key: 'rohit' }, { beneficiary_key: 'reena' }, { beneficiary_key: 'aryan' }]);
  assert.deepEqual(transactionBody(draft({ from: ids.bank }), of(f, 'groceries'), WHEN, f).beneficiaries, [{ beneficiary_key: 'rohit' }]);
  // The people chosen stay in the draft when the kind changes, but are not sent with it.
  const chosen = draft({ from: ids.bank, to: ids.savings, who: ['rohit', 'reena'] });
  for (const key of ['monthly-pay', 'move-money', 'balance-decrease']) assert.equal('beneficiaries' in transactionBody(chosen, of(f, key), WHEN, f), false, key);
  const saved = runtime.post({ action: 'create_transaction', ...transactionBody(chosen, of(f, 'move-money'), WHEN, f) });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  // The server's answer says the split it stored; the form shows that message as it is.
  const made = runtime.post({ action: 'create_transaction', ...spend });
  assert.equal(made.data.message, 'Saved. Lloyds is now £980.00. For Rohit 34%, Reena 33%, Aryan 33%.');
});

test('editing preselects the transaction\'s beneficiaries; unchanged they are not sent, so a custom split survives an edit', async () => {
  const { editDraft, transactionBody, splitHint, whoChips } = await load('app/sections/add.js');
  const { runtime, ids, post, get, form } = server();
  const f = form();
  const made = post({ action: 'create_transaction', subcategory_key: 'groceries', occurred_at: WHEN, from_account_id: ids.bank, from_amount: '10',
    beneficiaries: [{ beneficiary_key: 'reena', share_percent: 60 }, { beneficiary_key: 'rohit', share_percent: 40 }] });
  const loaded = get({ action: 'get_transaction', id: made.id });
  const filled = editDraft(loaded);
  assert.deepEqual(filled.draft.who, ['reena', 'rohit']);
  // What _loadEdit keeps beside the draft: the keys and the split in the server's words.
  const kept = { keys: loaded.beneficiaries.map(person => person.beneficiary_key), text: loaded.split_text };
  assert.equal(splitHint(f.who_for, whoChips(f.who_for), filled.draft.who, kept), 'Split: Reena 60%, Rohit 40%');
  const send = (d, keys) => runtime.post({ action: 'update_transaction', id: made.id, expected_updated_at: get({ action: 'get_transaction', id: made.id }).updated_at,
    ...transactionBody(d, of(f, 'groceries'), WHEN, f, keys) });
  // The amount changed, the people not (whatever order the chips give them): no split is sent, and 60/40 stays.
  const same = transactionBody({ ...filled.draft, amount: '20', who: ['rohit', 'reena'] }, of(f, 'groceries'), WHEN, f, kept.keys);
  assert.equal('beneficiaries' in same, false);
  assert.equal(send({ ...filled.draft, amount: '20', who: ['rohit', 'reena'] }, kept.keys).ok, true);
  assert.deepEqual(get({ action: 'get_transaction', id: made.id }).beneficiaries.map(person => [person.beneficiary_key, person.share_percent, person.amount]), [['reena', 60, '12.00'], ['rohit', 40, '8.00']]);
  // A person added: the keys are sent, the hint is the even split, and the server stores exactly that.
  const three = ['rohit', 'reena', 'aryan'];
  assert.equal(splitHint(f.who_for, whoChips(f.who_for), three, kept), 'Split: Rohit 34%, Reena 33%, Aryan 33%');
  assert.equal(send({ ...filled.draft, who: three }, kept.keys).ok, true);
  assert.equal(get({ action: 'get_transaction', id: made.id }).split_text, 'Split: Rohit 34%, Reena 33%, Aryan 33%');
  // A transfer has no one; the form then starts from yourself if it is made spending.
  const move = post({ action: 'create_transaction', subcategory_key: 'move-money', occurred_at: WHEN, from_account_id: ids.bank, from_amount: '5', to_account_id: ids.savings, to_amount: '5' });
  const moved = editDraft(get({ action: 'get_transaction', id: move.id }));
  assert.equal(moved.draft.who, null);
  assert.deepEqual(transactionBody(moved.draft, of(f, 'groceries'), WHEN, f, []).beneficiaries, [{ beneficiary_key: 'rohit' }]);
});

test('the Who for row is drawn from the payload, escaped, and a tap changes only the chips and the line under them', () => {
  const source = sectionSource('add');
  const field = source.split('function _who(form, d)')[1].split('\n}')[0];
  for (const use of ['esc(w.label)', 'esc(chip.beneficiary_key)', 'esc(chip.beneficiary_value)', 'esc(splitHint(']) assert.ok(field.includes(use), use);
  assert.ok(field.includes('class="chips"') && field.includes('aria-pressed=') && field.includes('type="button"'));
  assert.ok(source.includes("(hasWho(form, category) ? _who(form, d) : '')"));   // no row on income, a transfer or an adjustment
  for (const word of ['>Who for', "'Who for", 'Split:', 'rohit', 'Rohit', "'self'"]) assert.equal(source.includes(word), false, word);
  const tap = source.split('if (b.dataset.who !== undefined) {')[1].split('return;')[0];
  assert.ok(tap.includes('toggleWho(') && tap.includes("setAttribute('aria-pressed'") && tap.includes("el('addWhoHint').textContent = splitHint("));
  assert.equal(/_repaint\(|innerHTML/.test(tap), false);   // what is typed in the other fields is never redrawn
  // After a save the next entry is for yourself again.
  const saved = source.split('if (response.ok === true) {')[1].split('return;')[0];
  assert.ok(saved.includes('a.draft.who = null;'));
  assert.ok(read('app/core/state.js').includes("payee: '', who: null }"));
});

test('the Beneficiaries card renders view_beneficiaries: unset values show as Not set, never as a default', async () => {
  const { beneficiariesCard, beneficiaryBody } = await load('app/sections/settings.js');
  const { runtime, post, get } = server();
  const at = key => runtime.ctx.readLookup_('beneficiaries').find(row => row.beneficiary_key === key).updated_at;
  post({ action: 'update_beneficiary', beneficiary_key: 'reena', expected_updated_at: at('reena'), relationship_key: 'partner', is_dependent: 'false', birth_year: '1990' });
  post({ action: 'create_beneficiary', beneficiary_value: 'Tom <b>& Co' });
  post({ action: 'retire_beneficiary', beneficiary_key: 'aryan', expected_updated_at: at('aryan') });
  const data = get({ action: 'view_beneficiaries' });
  const state = fields => ({ status: 'ok', data, message: '', open: null, draft: null, error: '', retiring: false, name: '', addError: '', ...fields });
  const selected = (html, id) => html.split(`id="${id}"`)[1].split('</select>')[0].match(/<option value="([^"]*)" selected>([^<]*)</).slice(1);

  // Closed: one two-line row each, the server's line, and the add field.
  const closed = beneficiariesCard(state());
  assert.equal((closed.match(/class="row tap"/g) || []).length, 5);
  assert.ok(closed.includes('Partner · not a dependent · born 1990') && closed.includes('Relationship not set'));
  assert.ok(closed.includes('Tom &lt;b&gt;&amp; Co') && !closed.includes('<b>&'));
  assert.ok(closed.includes('id="benAdd"') && closed.includes('id="benName"') && !closed.includes('id="benEdit"'));
  assert.ok(closed.includes('>You</span>') && closed.includes('>Retired</span>'));

  // Never set: every list stands on "Not set" and the year is empty. No checkbox, so nothing can read as "no".
  const unset = beneficiariesCard(state({ open: 'natasha' }));
  assert.deepEqual(['benRelationship', 'benDependent', 'benHousehold'].map(id => selected(unset, id)), [['', 'Not set'], ['', 'Not set'], ['', 'Not set']]);
  assert.match(unset, /id="benBirth"[^>]*placeholder="Not set" value=""/);
  assert.equal(/type="checkbox"|checked/.test(unset), false);
  // Set: what was set, and still "Not set" for what was not.
  const set = beneficiariesCard(state({ open: 'reena' }));
  assert.deepEqual(['benRelationship', 'benDependent', 'benHousehold'].map(id => selected(set, id)), [['partner', 'Partner'], ['false', 'No'], ['', 'Not set']]);
  assert.match(set, /id="benBirth"[^>]*value="1990"/);
  assert.ok(set.includes('data-benact="retire"') && !set.includes('data-benact="retire-yes"'));
  // Retiring asks in the row first, in the server's words.
  const asking = beneficiariesCard(state({ open: 'reena', retiring: true }));
  assert.ok(asking.includes('Retire Reena?') && asking.includes('data-benact="retire-yes"') && asking.includes('data-benact="keep"'));
  // You: the relationship is not a list, and there is no retiring.
  const self = beneficiariesCard(state({ open: 'rohit' }));
  assert.ok(self.includes('Self: this is you.') && !self.includes('id="benRelationship"') && !self.includes('data-benact'));
  // Retired: shown, with the server's note, and no fields.
  const retired = beneficiariesCard(state({ open: 'aryan' }));
  assert.ok(retired.includes('Retired: no longer offered') && !retired.includes('id="benEdit"'));
  // A refused save: the sentence above the fields, which keep what was typed.
  const failed = beneficiariesCard(state({ open: 'reena', error: 'Choose a relationship <from> the list.', draft: { ...data.rows[1].form, birth_year: '20' } }));
  assert.ok(failed.includes('Choose a relationship &lt;from&gt; the list.') && /id="benBirth"[^>]*value="20"/.test(failed));
  // Loading, failed, and a refused add.
  assert.ok(beneficiariesCard(state({ status: 'loading', data: null })).includes('role="status"'));
  assert.ok(beneficiariesCard(state({ status: 'failed', data: null, message: 'No <network>' })).includes('No &lt;network&gt;'));
  const refused = beneficiariesCard(state({ name: 'Reena', addError: 'There is already a beneficiary with that name.' }));
  assert.ok(refused.includes('There is already a beneficiary with that name.') && /id="benName"[^>]*value="Reena"/.test(refused));

  // A change sends that one field, with the updated_at the row was drawn with; the server takes it.
  const body = beneficiaryBody(data.rows[1], 'is_household', 'true');
  assert.deepEqual(body, { beneficiary_key: 'reena', expected_updated_at: data.rows[1].updated_at, is_household: 'true' });
  post({ action: 'update_beneficiary', ...body });
  assert.equal(get({ action: 'view_beneficiaries' }).rows[1].form.is_household, 'true');
  // Emptied again: sent as '', stored as not set.
  post({ action: 'update_beneficiary', ...beneficiaryBody(get({ action: 'view_beneficiaries' }).rows[1], 'birth_year', '') });
  assert.equal(get({ action: 'view_beneficiaries' }).rows[1].form.birth_year, '');
});

test('the Settings card hardcodes no relationship or yes-or-no list, saves on change, and stays open across the reload', () => {
  const source = sectionSource('settings');
  for (const word of ['partner', 'child', 'parent', 'relative', 'friend', 'Not set', '>Yes<', '>No<', "'self'"]) assert.equal(source.includes(word), false, word);
  for (const use of ['about(state.settings, [d.summary])', 'badges(row.flags)', 'esc(row.name)', 'esc(row.line)', 'esc(row.note)', 'esc(row.retire.ask)', 'esc(row.relationship_text)', 'esc(d.add.label)', 'esc(d.add.button)',
    'esc(f.beneficiary_value)', 'esc(f.birth_year)', 'esc(d.not_set)', 'esc(o.label)', "message('err', b.error)", "message('err', b.addError)"]) assert.ok(source.includes(use), use);
  // A field changed: that one value goes to the server.
  assert.ok(/addEventListener\('change'[\s\S]*?const field = e\.target\.dataset\.benField;[\s\S]*?LedgerAPI\.updateBeneficiary\(beneficiaryBody\(row, field, value\)\)/.test(source));
  // A success says so briefly and reloads; nothing is loaded directly.
  const send = source.split('async function _benSend(call, field = null) {')[1].split('\n}')[0];
  assert.ok(send.includes('showMsg(response.data.message)') && send.includes("new CustomEvent('lg:reload')"));
  assert.equal(/_loadBeneficiaries\(\)/.test(send), false);
  assert.equal(/getElementById|fetch\(/.test(source), false);
  // The reload keeps the open row, so the next value can be set without opening it again.
  const reload = read('app/main.js').split("addEventListener('lg:reload'")[1].split('});')[0];
  assert.ok(reload.includes("state.beneficiaries = { ...state.beneficiaries, status: 'idle', data: null, message: '', draft: null, error: '', retiring: false, addError: '' }"));
  assert.equal(/state\.beneficiaries = \{[^}]*open:/.test(reload), false);
  assert.ok(read('app/core/state.js').includes("beneficiaries: { status: 'idle', data: null, message: '', open: null, draft: null, error: '', retiring: false, name: '', addError: '' }"));
  // Tap targets and wrapping come from the shared chip and field styles.
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  assert.ok(css.includes('.chips{display:flex;gap:8px;flex-wrap:wrap}') && css.includes('.chips button{min-height:44px'));
});

test('Transactions shows who a spend was for in the server\'s line, and a beneficiary filter as a chip that removes itself', async () => {
  const { listFilter } = await load('app/sections/transactions.js');
  assert.deepEqual(listFilter({ kind: '', q: '', sub: '', who: 'reena' }), { kind: '', q: '', subcategory_key: '', beneficiary: 'reena' });
  const source = sectionSource('transactions');
  assert.ok(source.includes('esc(d.filter.beneficiary_value)') && source.includes('id="txWhoClear"'));
  assert.ok(source.includes("if (b !== null && b.id === 'txWhoClear') { state.transactions.who = ''; _refresh(); return; }"));
  assert.equal(/who_for|for \$\{/.test(source), false);   // the line is the server's; nothing is put together here
  const { ids, post, get } = server();
  post({ action: 'create_transaction', subcategory_key: 'groceries', occurred_at: WHEN, from_account_id: ids.bank, from_amount: '10', beneficiaries: [{ beneficiary_key: 'rohit' }, { beneficiary_key: 'reena' }] });
  const data = get({ action: 'view_transactions', month: '2026-12', ...listFilter({ kind: '', q: '', sub: '', who: 'reena' }) });
  assert.deepEqual([data.days[0].rows[0].line, data.filter.beneficiary_value], ['Lloyds · for Rohit 50%, Reena 50%', 'For Reena']);
});

test('the payee edit form offers the people a payee can be, from the payload, and sends the one chosen', async () => {
  const { payeeBody } = await load('app/sections/payees.js');
  const source = read('app/sections/payees.js');
  for (const use of ['esc(d.beneficiary_label)', 'esc(d.beneficiary_hint)', '_options(d.beneficiaries, f.beneficiary_key)', 'data-field="beneficiary_key"']) assert.ok(source.includes(use), use);
  for (const word of ['Paid directly', 'rohit', 'Not set']) assert.equal(source.includes(word), false, word);
  const { ids, post, get } = server();
  post({ action: 'create_transaction', subcategory_key: 'groceries', occurred_at: WHEN, from_account_id: ids.bank, from_amount: '10', payee_name: 'Reena cash' });
  const row = get({ action: 'view_payees' }).rows[0];
  post({ action: 'update_payee', ...payeeBody(row, { ...row.form, beneficiary_key: 'reena' }) });
  assert.equal(get({ action: 'view_payees' }).rows[0].line, 'No type · used once · last 20 Dec 2026 · paid directly to Reena');
  // A server that sends no such field (an older one): the key is left out of the request, so nothing is cleared.
  assert.equal('beneficiary_key' in JSON.parse(JSON.stringify(payeeBody(row, { name: 'Reena cash', payee_type_key: '', channel: '', area: '' }))), false);
});
