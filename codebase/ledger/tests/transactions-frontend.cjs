// Task 06, browser side: the add form and the Transactions list draw from the
// payloads, decide nothing about accounts or money, and keep what was typed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));

// A seeded server with a bank account, a card and a loan.
function server() {
  const runtime = gasRuntime({ clock: { now: Date.parse('2026-12-21T12:00:00Z') } });
  runtime.post({ action: 'seed_lookups' });
  const add = fields => runtime.post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).data.id;
  const ids = {
    bank: add({ name: 'Example Bank', subtype_key: 'current', opening_balance: '100' }),
    rupees: add({ name: 'ICICI', subtype_key: 'savings', currency_code: 'INR' }),
    card: add({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-663' }),
    loan: add({ name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1510' }),
  };
  return { runtime, ids, form: () => runtime.get({ action: 'get_options' }).data.add_form };
}
const of = (form, key) => form.categories.find(row => row.subcategory_key === key);
const draft = fields => ({ amount: '', from: '', to: '', when: '', description: '', ...fields });

test('the api has the transaction calls', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  for (const name of ['viewTransactions', 'viewMonths', 'createTransaction']) assert.equal(typeof LedgerAPI[name], 'function', name);
});

test('Transactions is a section, first after Home, and the form a transaction is added in is part of it, not a section (0.39); Home and Transactions are the month screens', async () => {
  const { hasIcon } = await load('_shared/icons.js');
  const { dockLayout } = await load('_shared/utils.js');
  const { FORMS, dockKeys } = await load('app/sections/forms.js');
  const sections = read('app/sections/sections.js');
  const entries = [...sections.matchAll(/\{ key: '([a-z]+)', label: '([A-Za-z ]+)',(?: dockLabel: '([A-Za-z]+)',)? icon: '([a-z]+)', render: \w+(, month: true)?(, sheetOnly: true)?(, headingTitle: true)?(?:, counted: true)? \}/g)];
  assert.deepEqual(entries.map(m => m[1]), ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings']);
  for (const m of entries) assert.equal(hasIcon(m[4]), true, m[4]);
  assert.deepEqual(entries.filter(m => m[5] !== undefined).map(m => m[1]), ['home', 'transactions', 'budget', 'debts', 'recurring']);   // Recurring is a month screen too (task 12), Debts (task 13) and Budget (task 14)
  // The screens that work on the sheet: for a month held in Postgres they show the held card (task 16).
  assert.deepEqual(entries.filter(m => m[6] !== undefined).map(m => m[1]), ['budget', 'debts', 'recurring']);
  // No section is the form, and none is called Add: sections.js does not know it.
  assert.equal(sections.includes("'add'") || sections.includes('renderAdd') || sections.includes('Add transaction'), false);
  // The form is opened from Transactions (forms.js): Transactions is the section shown as current while it is open,
  // it works on the sheet, and its heading changes (New transaction, Edit transaction), so its tab follows the heading (0.37).
  const form = FORMS.find(entry => entry.key === 'add');
  assert.deepEqual([form.label, form.dockLabel, form.parent, form.dock, form.sheetOnly, form.headingTitle, hasIcon(form.icon), typeof form.render], ['New transaction', 'New', 'transactions', true, true, true, true, 'function']);
  assert.deepEqual(FORMS.filter(entry => entry.dock === true).map(entry => entry.key), ['add']);
  assert.deepEqual(FORMS.filter(entry => entry.headingTitle === true).map(entry => entry.key), ['add', 'import']);   // Import's heading names the kind of file (0.40)
  assert.deepEqual(FORMS.map(entry => [entry.key, entry.parent]), [['add', 'transactions'], ['import', 'transactions'], ['reconcile', 'accounts']]);
  // Eight sections (Payees joined in task 09, Home in task 11, Recurring in task 12): four in the phone dock with Add raised in the middle, the rest under More.
  // The dock's raised button is the shortcut to the form, after Transactions; the side bar and More list the sections alone.
  assert.deepEqual(dockKeys(['home', 'transactions', 'accounts']), ['home', 'transactions', 'add', 'accounts']);
  const nav = read('app/core/nav.js');
  assert.ok(nav.includes('dockLayout(dockKeys(SECTIONS.map(s => s.key)))') && nav.includes("el('tabNav').innerHTML = SECTIONS.map(s => button(s, false)).join('');") && nav.includes('const fab = dock && raised && section.dock === true;'));
  assert.deepEqual(dockLayout(dockKeys(entries.map(m => m[1]))), { main: ['home', 'transactions', 'add', 'accounts'], rest: ['alerts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings'], raised: true });
});

test('settle keeps a chosen subcategory and its kind, else falls to the first of the kind', async () => {
  const { settle } = await load('app/sections/add.js');
  const form = server().form();
  const firstSpending = form.categories.find(row => row.kind_key === 'spending').subcategory_key;
  const firstIncome = form.categories.find(row => row.kind_key === 'income').subcategory_key;
  assert.deepEqual(settle({ sub: null, kind: null }, form), { kind: 'spending', sub: firstSpending });   // the server's default kind
  assert.deepEqual(settle({ sub: null, kind: 'income' }, form), { kind: 'income', sub: firstIncome });
  assert.deepEqual(settle({ sub: 'monthly-pay', kind: 'spending' }, form), { kind: 'income', sub: 'monthly-pay' });   // the kind follows the subcategory
  assert.deepEqual(settle({ sub: 'retired-thing', kind: 'income' }, form), { kind: 'income', sub: firstIncome });
  assert.deepEqual(settle({ sub: 'move-money', kind: 'transfer' }, form), { kind: 'transfer', sub: 'move-money' });   // offered since task 07
  assert.deepEqual(settle({ sub: null, kind: 'no-such-kind' }, form), { kind: 'spending', sub: firstSpending });
});

test('the picker lists the chosen kind, and with text searches every kind through the shared search', async () => {
  const { pickList } = await load('app/sections/add.js');
  const { searchCategories } = await load('app/core/category-search.js');
  const { categories } = server().form();
  const spending = pickList(categories, 'spending', '');
  assert.equal(spending.length > 20 && spending.every(row => row.kind_key === 'spending'), true);
  assert.deepEqual(pickList(categories, 'spending', '   '), spending);
  // Typing "sal" while on Spending finds income rows.
  const found = pickList(categories, 'spending', 'sal');
  assert.deepEqual(found.map(row => row.subcategory_key), ['monthly-pay', 'bonus', 'sale-of-item']);
  assert.deepEqual(found, searchCategories(categories, 'sal'));
  assert.deepEqual(pickList(categories, 'income', 'groc').map(row => [row.subcategory_key, row.kind_key]), [['groceries', 'spending']]);
  assert.deepEqual(pickList(categories, 'spending', 'zzzz'), []);
  assert.ok(sectionSource('add').includes("from '../core/category-search.js'"));
});

test('typed values survive a change of category: sal → Monthly pay switches the kind and keeps the amount', async () => {
  const { settle, pickList, transactionBody, amountLabel } = await load('app/sections/add.js');
  const { form, ids } = server();
  const f = form();
  // On Groceries with 6400 typed, a date and a description.
  const typed = draft({ amount: '6400', from: ids.bank, when: '2026-12-20T09:15', description: 'December' });
  const add = { sub: 'groceries', kind: 'spending', draft: typed };
  const pick = pickList(f.categories, add.kind, 'sal')[0];
  Object.assign(add, settle({ sub: pick.subcategory_key, kind: pick.kind_key }, f));
  assert.deepEqual([add.kind, add.sub], ['income', 'monthly-pay']);
  assert.equal(add.draft, typed);   // nothing typed was touched
  const body = transactionBody(add.draft, of(f, add.sub), add.draft.when);
  assert.deepEqual(body, { subcategory_key: 'monthly-pay', occurred_at: '2026-12-20T09:15', description: 'December', to_account_id: ids.bank, to_amount: '6400', payee_name: '' });
  assert.equal(amountLabel(f, of(f, add.sub), add.draft), 'Amount (GBP)');
});

test('chosenAccount keeps an eligible choice and otherwise takes the first the server offers', async () => {
  const { chosenAccount, blocked } = await load('app/sections/add.js');
  const { form, ids } = server();
  const f = form();
  const groceries = of(f, 'groceries');
  assert.equal(chosenAccount(groceries.from, ids.card), ids.card);
  assert.equal(chosenAccount(groceries.from, ids.loan), groceries.from.account_ids[0]);   // a loan cannot buy groceries
  assert.equal(chosenAccount(groceries.from, ''), groceries.from.account_ids[0]);
  assert.equal(chosenAccount(groceries.to, ids.bank), '');
  assert.equal(chosenAccount({ account_ids: [] }, ids.bank), '');
  assert.equal(blocked(groceries), false);
  assert.equal(blocked({ from: { account_ids: [] }, to: null }), true);
  assert.equal(blocked({ from: null, to: { account_ids: [] } }), true);
  assert.equal(blocked({ from: { account_ids: ['a'] }, to: { account_ids: ['b'] } }), false);
});

test('with no accounts every subcategory is blocked and says so', async () => {
  const { blocked } = await load('app/sections/add.js');
  const runtime = gasRuntime();
  runtime.post({ action: 'seed_lookups' });
  const form = runtime.get({ action: 'get_options' }).data.add_form;
  assert.equal(form.categories.every(blocked), true);
  for (const row of form.categories) for (const side of [row.from, row.to]) if (side !== null) assert.ok(side.empty_text.length > 0 && side.hint.length > 0 && side.label.length > 0);
  assert.ok(form.accounts_link.length > 0);
  // Before the lists are set up there is nothing to choose, and words to say so.
  const bare = gasRuntime().get({ action: 'get_options' }).data.add_form;
  assert.deepEqual([bare.categories, bare.kinds, bare.default_kind], [[], [], '']);
  assert.ok(bare.empty_text.length > 0);
});

test('the amount is labelled with the chosen account\'s currency', async () => {
  const { amountLabel } = await load('app/sections/add.js');
  const { form, ids } = server();
  const f = form();
  assert.equal(amountLabel(f, of(f, 'groceries'), draft({ from: ids.bank })), 'Amount (GBP)');
  assert.equal(amountLabel(f, of(f, 'groceries'), draft({ from: ids.rupees })), 'Amount (INR)');
  assert.equal(amountLabel(f, of(f, 'monthly-pay'), draft({ to: ids.rupees })), 'Amount (INR)');
  assert.equal(amountLabel(f, { from: { account_ids: [] }, to: null }, draft()), 'Amount');
});

test('the server accepts exactly what the form sends, for spending and for income', async () => {
  const { transactionBody, chosenAccount } = await load('app/sections/add.js');
  const { nowIn } = await load('app/core/clock.js');
  const { runtime, form, ids } = server();
  const f = form();
  const now = nowIn(f.timezone, new Date('2026-12-21T12:00:00Z'));
  const spend = transactionBody(draft({ amount: '20.00', from: ids.card, description: 'Tesco' }), of(f, 'groceries'), now);
  assert.deepEqual(Object.keys(spend).sort(), ['description', 'from_account_id', 'from_amount', 'occurred_at', 'payee_name', 'subcategory_key']);
  const first = runtime.post({ action: 'create_transaction', ...spend });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.data.message, 'Saved. Barclaycard is now −£683.00.');
  // Nothing chosen yet: the first eligible account goes.
  const pay = transactionBody(draft({ amount: '6,400' }), of(f, 'monthly-pay'), now);
  assert.equal(pay.to_account_id, chosenAccount(of(f, 'monthly-pay').to, ''));
  assert.equal(runtime.post({ action: 'create_transaction', ...pay }).ok, true);
  // No amount: a clear sentence, nothing saved.
  const refused = runtime.post({ action: 'create_transaction', ...transactionBody(draft({ from: ids.bank }), of(f, 'groceries'), now) });
  assert.deepEqual([refused.ok, refused.error, refused.message], [false, 'amount_invalid', 'Enter an amount greater than zero.']);
  assert.equal(runtime.get({ action: 'view_transactions' }).data.count, 2);
});

test('nowIn writes this moment as it reads in the home timezone', async () => {
  const { nowIn } = await load('app/core/clock.js');
  assert.equal(nowIn('Europe/London', new Date('2026-12-21T12:00:00Z')), '2026-12-21T12:00');
  assert.equal(nowIn('Europe/London', new Date('2026-06-30T23:30:00Z')), '2026-07-01T00:30');   // summer time
  assert.equal(nowIn('Asia/Kolkata', new Date('2026-12-31T20:00:00Z')), '2027-01-01T01:30');
  assert.equal(nowIn('America/New_York', new Date('2026-03-01T04:59:00Z')), '2026-02-28T23:59');
  assert.match(nowIn('Not/AZone', new Date('2026-12-21T12:00:00Z')), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
});

test('the month picker steps through the server\'s list and never past its ends', async () => {
  const { monthStep, monthIndex } = await load('app/core/months.js');
  const months = [{ month: '2026-12' }, { month: '2026-11' }, { month: '2026-09' }];   // newest first, as sent
  assert.equal(monthStep(months, '2026-12', -1), '2026-11');
  assert.equal(monthStep(months, '2026-11', -1), '2026-09');   // a month with nothing in it is not in the list
  assert.equal(monthStep(months, '2026-09', -1), null);
  assert.equal(monthStep(months, '2026-09', 1), '2026-11');
  assert.equal(monthStep(months, '2026-12', 1), null);
  assert.equal(monthStep(months, '2026-10', 1), null);
  assert.equal(monthStep(months, null, -1), null);
  assert.equal(monthIndex(months, '2026-11'), 1);
});

test('the add form escapes server text and hardcodes no kind, category, account rule or money', () => {
  const source = sectionSource('add');
  const fields = ['kind.kind_key', 'kind.kind_value', 'side.label', 'side.hint', 'side.empty_text', 'form.accounts_link', 'account.id', 'account.label',
    'category.description', 'category.subcategory_value', 'category.category_value', 'row.subcategory_key', 'row.subcategory_value', 'row.category_value', 'row.kind_value',
    'd.amount', 'd.description', 'd.when', 'a.q', 'a.flash.text', 'a.flash.warn', 'a.error', 'form.empty_text'];
  for (const field of fields) {
    const uses = [...source.matchAll(new RegExp('\\$\\{([^}]*\\b' + field.replace(/\./g, '\\.') + '\\b[^}]*)\\}', 'g'))];
    for (const match of uses) assert.ok(match[1].includes('esc(') || match[1].includes('message(') || /===/.test(match[1]), `${field}: ${match[0]}`);
  }
  // Messages are drawn by message(), which escapes its text.
  assert.ok(/message\('ok', a\.flash\.text\)/.test(source) && /message\('err', a\.error\)/.test(source));
  for (const word of ['income', 'spending', 'transfer', 'adjustment', 'Income', 'Spending', 'Paid from', 'Paid into', 'groceries', 'monthly-pay', 'payment', 'bank',
    'credit-card', 'current', 'GBP', 'INR', 'Europe/London', 'is now', 'over_credit_limit', 'liability_above_zero', 'amount_invalid']) {
    assert.equal(source.includes(word), false, word);
  }
  assert.equal(/toFixed|toLocaleString|parseFloat|Number\(|Intl\./.test(source), false);   // no arithmetic or money formatting in the browser
  assert.equal(/fetch\(|getElementById|loadAll/.test(source), false);
  assert.ok(source.includes("new CustomEvent('lg:reload')"));
  assert.ok(source.includes('inputmode="decimal"'));
  // After a save the amount, the description and When start again; the subcategory and account stay.
  const saved = source.split('if (response.ok === true) {')[1].split('return;')[0];
  for (const field of ['amount', 'description', 'when']) assert.ok(saved.includes(`a.draft.${field} = ''`), field);
  assert.equal(/a\.sub\s*=|a\.draft\.(from|to)\s*=/.test(saved), false);
  assert.equal(/LedgerAPI\.getOptions|loadOptions\(\)[^.]/.test(source.split('async function _save')[1].split('// ── Events')[0]), false);   // a save never calls the loader itself
});

test('the Transactions section escapes server text, keeps no list and does no sums', () => {
  const source = sectionSource('transactions');
  for (const field of ['row.id', 'row.title', 'row.line', 'row.amount_text', 'row.small_text', 'row.tone', 'day.label', 'day.spent_text']) {
    const uses = [...source.matchAll(new RegExp('\\$\\{([^}]*\\b' + field.replace(/\./g, '\\.') + '\\b[^}]*)\\}', 'g'))];
    assert.ok(uses.length > 0, field);
    for (const match of uses) assert.ok(match[1].includes('esc(') || /===/.test(match[1]), `${field}: ${match[0]}`);
  }
  assert.ok(source.includes("querySelector('.ph .sub').textContent = d.summary"));   // task 08: the line is redrawn with the list, as text
  assert.ok(source.includes('emptyState(\'list\', d.empty_text, '));
  for (const word of ['income', 'spending', 'transfer', 'adjustment', 'GBP', '£', 'spent ', 'Nothing recorded']) assert.equal(source.includes(word), false, word);
  assert.equal(/toFixed|toLocaleString|parseFloat|Number\(|Intl\.|\.sort\(|\.reduce\(/.test(source), false);
  assert.equal(/fetch\(|getElementById|loadAll/.test(source), false);
});

test('a reload clears the month list and the transactions, and keeps the add form', () => {
  const main = read('app/main.js');
  const reload = main.split("addEventListener('lg:reload'")[1].split('});')[0];
  assert.ok(/state\.months = \{ status: 'idle'/.test(reload));
  assert.ok(/state\.transactions = \{ \.\.\.state\.transactions, status: 'idle', data: null/.test(reload));   // task 08: the filter is kept
  assert.equal(/state\.add\s*=/.test(reload), false);
  assert.ok(main.includes("addEventListener('lg:month'") && main.includes("addEventListener('lg:open'"));
});

test('Categories opens the add form from a row, on every row but a retired one', () => {
  const source = read('app/sections/categories.js');
  assert.ok(/add: key => \{[\s\S]*?sub: key[\s\S]*?'lg:open'/.test(source));
  assert.ok(source.includes('row.actions_later'));
  const runtime = gasRuntime();
  runtime.post({ action: 'seed_lookups' });
  const rows = runtime.get({ action: 'view_categories' }).data.rows;
  for (const row of rows) {
    assert.equal(row.actions.includes('add'), true);
    assert.deepEqual(row.actions_later, [], row.subcategory_key);   // task 07: every kind can be recorded
  }
  // A retired row cannot be recorded, so its action waits too.
  const sheet = runtime.sheets.find(s => s.name === 'categories');
  sheet.rows[sheet.rows.findIndex(row => row.includes('groceries'))][sheet.rows[0].indexOf('is_active')] = false;
  runtime.ctx.bumpDataVersion_();
  assert.deepEqual(runtime.get({ action: 'view_categories' }).data.rows.find(row => row.subcategory_key === 'groceries').actions_later, ['add', 'recurring', 'budget']);   // task 12: nor can it recur
  sheet.rows[sheet.rows.findIndex(row => row.includes('groceries'))][sheet.rows[0].indexOf('is_active')] = true;
  runtime.ctx.bumpDataVersion_();
  // Every row the action is live on is a subcategory the form knows.
  const known = new Set(runtime.get({ action: 'get_options' }).data.add_form.categories.map(row => row.subcategory_key));
  for (const row of rows.filter(r => r.is_active && r.actions_later.length === 0)) assert.ok(known.has(row.subcategory_key), row.subcategory_key);
});

test('the stylesheet has the picker and keeps every control at 44px', () => {
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  for (const rule of ['.pick{', '.picker{', '.picklist{', '.picklist button{']) assert.ok(css.includes(rule), rule);
  assert.ok(/\.pick\{[^}]*min-height:58px/.test(css));
  assert.ok(/\.picklist button\{[^}]*min-height:54px/.test(css));
});
