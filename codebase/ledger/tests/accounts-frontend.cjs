// Task 05, browser side: the Accounts section draws from the payloads and holds no lists.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));

function formOptions() {
  const runtime = gasRuntime();
  runtime.post({ action: 'seed_lookups' });
  return runtime.get({ action: 'get_options' }).data.account_form;
}

test('the api has the account calls', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  for (const name of ['viewAccounts', 'createAccount', 'updateAccount', 'closeAccount', 'createValuation', 'getOptions']) assert.equal(typeof LedgerAPI[name], 'function', name);
});

test('Accounts is a section, before Categories, with an icon that exists', async () => {
  const { hasIcon } = await load('_shared/icons.js');
  const sections = read('app/sections/sections.js');
  const keys = [...sections.matchAll(/key: '([a-z]+)'/g)].map(match => match[1]);
  assert.deepEqual(keys.filter(key => key !== 'alerts' && key !== 'payees' && key !== 'beneficiaries' && key !== 'home' && key !== 'recurring' && key !== 'debts' && key !== 'budget' && key !== 'insights' && key !== 'forecast' && key !== 'owed' && key !== 'goals' && key !== 'projects' && key !== 'explore'), ['transactions', 'accounts', 'categories', 'settings']);   // Payees joined in task 09, Home in task 11, Recurring in task 12, Debts in task 13, Budget in task 14, Insights in 0.31
  const iconName = /key: 'accounts', label: 'Accounts', icon: '([a-z]+)'/.exec(sections)[1];
  assert.equal(hasIcon(iconName), true);
});

test('findSubtype gives a subtype its term fields and its type\'s opening hint', async () => {
  const { findSubtype } = await load('app/sections/accounts.js');
  const { types } = formOptions();
  assert.deepEqual(findSubtype(types, 'credit-card').term_fields, ['interest_rate', 'credit_limit', 'statement_day']);
  assert.deepEqual(findSubtype(types, 'current').term_fields, []);
  assert.equal(findSubtype(types, 'mortgage').opening_hint, types.find(type => type.type_key === 'liability').opening_hint);
  assert.notEqual(findSubtype(types, 'mortgage').opening_hint, findSubtype(types, 'current').opening_hint);
  assert.equal(findSubtype(types, 'retired-kind'), null);
  assert.equal(findSubtype(types, ''), null);
});

test('accountBody sends the terms on screen for the type and keeps the others out', async () => {
  const { accountBody, findSubtype } = await load('app/sections/accounts.js');
  const { types } = formOptions();
  // Typed as a credit card, then the type was changed to a mortgage.
  const draft = { name: 'Home loan', institution: 'HDFC', subtype_key: 'mortgage', subtype_value: 'Mortgage', currency_code: 'INR', tracking_from: '2026-07-24',
    opening_balance: '-100', ownership_percent: '50', terms: { credit_limit: '3000', interest_rate: '8.5', rate_type: 'fixed' } };
  const body = accountBody(draft, findSubtype(types, draft.subtype_key).term_fields);
  assert.deepEqual(body, { name: 'Home loan', institution: 'HDFC', subtype_key: 'mortgage', currency_code: 'INR', tracking_from: '2026-07-24', opening_balance: '-100', ownership_percent: '50',
    terms: { interest_rate: '8.5', rate_type: 'fixed', original_principal: '', term_months: '', end_on: '', linked_account_id: '' } });
  assert.equal(draft.terms.credit_limit, '3000');   // still there if the type is changed back
  assert.deepEqual(accountBody(draft, []).terms, {});
});

test('the server accepts exactly what the form sends', async () => {
  const { accountBody, findSubtype } = await load('app/sections/accounts.js');
  const runtime = gasRuntime({ clock: { now: Date.parse('2026-12-21T12:00:00Z') } });
  runtime.post({ action: 'seed_lookups' });
  const form = runtime.get({ action: 'get_options' }).data.account_form;
  const today = runtime.get({ action: 'view_accounts' }).data.today;
  const draft = { name: 'Barclaycard', institution: '', tracking_from: today, ...form.defaults, subtype_key: 'credit-card', opening_balance: '-663', terms: { credit_limit: '3000', statement_day: '15' } };
  const created = runtime.post({ action: 'create_account', ...accountBody(draft, findSubtype(form.types, draft.subtype_key).term_fields) });
  assert.equal(created.ok, true, JSON.stringify(created));
  // The edit form's draft is the row's own `form`; saving it unchanged is accepted.
  const row = runtime.get({ action: 'view_accounts' }).data.groups.flatMap(group => group.accounts)[0];
  const saved = runtime.post({ action: 'update_account', id: row.id, updated_at: row.updated_at, ...accountBody(row.form, findSubtype(form.types, row.form.subtype_key).term_fields) });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.deepEqual(runtime.get({ action: 'view_accounts' }).data.groups[2].accounts[0].form, row.form);
});

test('the Accounts section escapes server text and hardcodes no type, currency, term or flag', () => {
  const source = read('app/sections/accounts.js');
  const fields = ['row.name', 'row.line', 'row.value_text', 'row.small_text', 'row.id', 'row.locked_reason', 'flag.label', 'flag.tone', 'action.label', 'action.key',
    'g.type_value', 'g.total_text', 'group.type_value', 'group.total_text', 'group.empty_text', 'd.net_worth.label', 'd.net_worth.text', 'type.type_value', 's.subtype_value', 's.subtype_key',
    'o.label', 'o.value', 'field.label', 'field.key', 'd.name', 'd.institution', 'd.tracking_from', 'd.opening_balance', 'd.ownership_percent', 'o.tracking_hint', 'o.ownership_hint', 'o.terms_hint',
    'v.valued_on', 'v.value', 'labels.date_label', 'labels.value_label', 'd.subtype_key'];
  for (const field of fields) {
    for (const match of source.matchAll(new RegExp('\\$\\{([^}]*\\b' + field.replace(/\./g, '\\.') + '\\b[^}]*)\\}', 'g'))) {
      assert.ok(match[1].includes('esc(') || /===|\?/.test(match[1]), `${field}: ${match[0]}`);
    }
  }
  // Nothing from the lookups or the rules is written into the section.
  for (const word of ['cash-bank', 'liability', 'investment', 'credit-card', 'mortgage', 'personal-loan', 'savings', 'fixed-deposit', 'property',
    'GBP', 'INR', 'XAU', 'interest_rate', 'credit_limit', 'statement_day', 'rate_type', 'end_on', 'fixed', 'variable',
    'joint', 'above_zero', 'over_limit', 'negative', 'Cash & Bank', 'Net worth', 'None yet']) {
    assert.equal(source.includes(word), false, word);
  }
  assert.equal(/toFixed|toLocaleString|Intl\.|parseFloat|Number\(/.test(source), false);   // no sums or money formatting in the browser
  assert.equal(/fetch\(|getElementById|loadAll/.test(source), false);
  assert.ok(source.includes("new CustomEvent('lg:reload')"));
  assert.equal(/LedgerAPI\.viewAccounts\(\)[\s\S]*_saved\(/.test(source.split('async function _load')[1]), false);   // a save never calls the loader itself
});

test('a reload clears the accounts and options state', () => {
  const main = read('app/main.js');
  assert.ok(/state\.accounts = \{ status: 'idle'/.test(main));
  assert.ok(/state\.options = \{ status: 'idle'/.test(main));
});

test('Categories shows the eligible-account words from the payload', () => {
  const source = read('app/sections/categories.js');
  assert.ok(source.includes('${esc(s.accounts_text)}'));
});
