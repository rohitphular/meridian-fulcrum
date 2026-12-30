// Task 07, browser side: the add form with two accounts and, between two
// currencies, two amounts. It still decides nothing about eligibility or money.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionFiles, sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));

// A seeded server with two bank accounts in pounds, one in rupees, a card and a loan.
function server() {
  const runtime = gasRuntime({ clock: { now: Date.parse('2026-12-21T12:00:00Z') } });
  runtime.post({ action: 'seed_lookups' });
  const add = fields => runtime.post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).data.id;
  const ids = {
    bank: add({ name: 'Example Bank', subtype_key: 'current', opening_balance: '1000' }),
    savings: add({ name: 'Marcus', subtype_key: 'savings' }),
    rupees: add({ name: 'HDFC', subtype_key: 'savings', currency_code: 'INR' }),
    card: add({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-683' }),
    loan: add({ name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594' }),
  };
  return { runtime, ids, add, form: () => runtime.get({ action: 'get_options' }).data.add_form };
}
const of = (form, key) => form.categories.find(row => row.subcategory_key === key);
const draft = fields => ({ amount: '', amount2: '', from: '', to: '', when: '', description: '', ...fields });
const WHEN = '2026-12-20T18:30';

test('the kind control draws all four kinds from the server, and settle follows a chosen one', async () => {
  const { settle } = await load('app/sections/add.js');
  const form = server().form();
  assert.deepEqual(form.kinds.map(kind => kind.kind_key), ['spending', 'income', 'transfer', 'adjustment']);
  assert.deepEqual(settle({ sub: null, kind: 'transfer' }, form), { kind: 'transfer', sub: 'move-money' });
  assert.deepEqual(settle({ sub: 'debt-repayment', kind: 'spending' }, form), { kind: 'transfer', sub: 'debt-repayment' });
  assert.deepEqual(settle({ sub: null, kind: 'adjustment' }, form), { kind: 'adjustment', sub: 'balance-increase' });
  const source = sectionSource('add');
  assert.ok(source.includes('form.kinds.map(kind =>'));
  const { hasIcon } = await load('_shared/icons.js');
  for (const kind of form.kinds) assert.equal(hasIcon(kind.icon), true, kind.icon);
});

test('From and To can never be the same account: the one chosen as From leaves the To list', async () => {
  const { chosenSides } = await load('app/sections/add.js');
  const { form, ids } = server();
  const move = of(form(), 'move-money');
  // Nothing chosen: the first account, and the next one.
  const start = chosenSides(move, draft());
  assert.equal(start.from, move.from.account_ids[0]);
  assert.equal(start.toIds.includes(start.from), false);
  assert.equal(start.to, start.toIds[0]);
  assert.deepEqual(start.toIds, move.to.account_ids.filter(id => id !== start.from));
  // A chosen pair is kept.
  assert.deepEqual(chosenSides(move, draft({ from: ids.savings, to: ids.rupees })), { from: ids.savings, to: ids.rupees, toIds: move.to.account_ids.filter(id => id !== ids.savings) });
  // From moved onto the account To stood on: To steps to another.
  const clash = chosenSides(move, draft({ from: ids.rupees, to: ids.rupees }));
  assert.equal(clash.from, ids.rupees);
  assert.notEqual(clash.to, ids.rupees);
  assert.equal(clash.toIds.includes(ids.rupees), false);
  // Whatever is chosen, the two differ, for every two-sided subcategory.
  for (const row of form().categories.filter(r => r.from !== null && r.to !== null)) {
    for (const from of row.from.account_ids) for (const to of row.to.account_ids) {
      const chosen = chosenSides(row, draft({ from, to }));
      assert.ok(chosen.from !== chosen.to, row.subcategory_key);
    }
  }
  // Debt repayment: the lists come from the server as they are; nothing to remove.
  const repay = of(form(), 'debt-repayment');
  assert.deepEqual(chosenSides(repay, draft()).toIds, repay.to.account_ids);
  // One side only: no second list.
  assert.deepEqual(chosenSides(of(form(), 'groceries'), draft({ from: ids.card })), { from: ids.card, to: '', toIds: [] });
  assert.deepEqual(chosenSides(of(form(), 'balance-increase'), draft({ to: ids.loan })), { from: '', to: ids.loan, toIds: of(form(), 'balance-increase').to.account_ids });
});

test('with one account for both sides the form cannot be saved, and says a second is needed', async () => {
  const { needsSecond, blocked, chosenSides } = await load('app/sections/add.js');
  const runtime = gasRuntime();
  runtime.post({ action: 'seed_lookups' });
  runtime.post({ action: 'create_account', name: 'Only loan', institution: '', subtype_key: 'personal-loan', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0' });
  const form = runtime.get({ action: 'get_options' }).data.add_form;
  const refinance = of(form, 'refinance');
  assert.deepEqual([blocked(refinance), needsSecond(refinance, draft()), chosenSides(refinance, draft()).toIds], [false, true, []]);
  assert.ok(form.other_empty_text.length > 0);
  assert.deepEqual([blocked(of(form, 'move-money')), needsSecond(of(form, 'move-money'), draft())], [true, false]);   // no account at all: the earlier message
  assert.equal(needsSecond(of(form, 'balance-decrease'), draft()), false);
  const source = sectionSource('add');
  assert.ok(/blocked\(category\) \|\| needsSecond\(category, d\) \? ' disabled'/.test(source));
  assert.ok(source.includes('form.other_empty_text'));
});

test('two currencies: a second amount with its own label; one currency: one amount for both sides', async () => {
  const { twoCurrencies, amountLabel, transactionBody } = await load('app/sections/add.js');
  const { runtime, form, ids } = server();
  const f = form();
  const move = of(f, 'move-money');
  const cross = draft({ from: ids.bank, to: ids.rupees, amount: '500', amount2: '57,500' });
  const pair = twoCurrencies(f, move, cross);
  assert.deepEqual([pair.sent.id, pair.received.id], [ids.bank, ids.rupees]);
  assert.deepEqual([amountLabel(f, move, cross), pair.received.received_label], ['Amount sent (GBP)', 'Amount received (INR)']);
  const body = transactionBody(cross, move, WHEN, f);
  assert.deepEqual(body, { subcategory_key: 'move-money', occurred_at: WHEN, description: '', from_account_id: ids.bank, from_amount: '500', to_account_id: ids.rupees, to_amount: '57,500' });
  const saved = runtime.post({ action: 'create_transaction', ...body });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(saved.data.message, 'Saved. Example Bank is now £500.00. HDFC is now ₹57,500.00.');
  // The second amount left empty: the server's sentence, nothing saved.
  const refused = runtime.post({ action: 'create_transaction', ...transactionBody({ ...cross, amount2: '' }, move, WHEN, f) });
  assert.deepEqual([refused.ok, refused.error], [false, 'to_amount_required']);   // it names the amount that is missing (0.42)
  // Same currency: no second field, and a stale second amount is never sent.
  const same = draft({ from: ids.bank, to: ids.savings, amount: '100', amount2: '57,500' });
  assert.equal(twoCurrencies(f, move, same), null);
  assert.equal(amountLabel(f, move, same), 'Amount (GBP)');
  const sameBody = transactionBody(same, move, WHEN, f);
  assert.deepEqual([sameBody.from_amount, sameBody.to_amount], ['100', '100']);
  assert.equal(runtime.post({ action: 'create_transaction', ...sameBody }).ok, true);
  // One account: never two amounts.
  assert.equal(twoCurrencies(f, of(f, 'groceries'), draft({ from: ids.card })), null);
  assert.equal(twoCurrencies(f, of(f, 'balance-increase'), draft({ to: ids.rupees })), null);
  assert.equal(amountLabel(f, of(f, 'balance-increase'), draft({ to: ids.rupees })), 'Amount (INR)');
});

test('the server accepts exactly what the form sends for a repayment, borrowing and both adjustments', async () => {
  const { transactionBody } = await load('app/sections/add.js');
  const { runtime, form, ids } = server();
  const f = form();
  const send = (key, fields) => runtime.post({ action: 'create_transaction', ...transactionBody(draft(fields), of(f, key), WHEN, f) });
  assert.equal(send('debt-repayment', { amount: '100' }).data.message, 'Saved. Example Bank is now £900.00. Barclaycard is now −£583.00.');   // nothing chosen: the first of each list
  assert.equal(send('borrowing', { amount: '600', from: ids.loan, to: ids.bank }).data.message, 'Saved. Lendable is now −£2,194.00. Example Bank is now £1,500.00.');
  const up = transactionBody(draft({ amount: '12.34', to: ids.bank, from: ids.card }), of(f, 'balance-increase'), WHEN, f);
  assert.deepEqual(Object.keys(up).sort(), ['description', 'occurred_at', 'subcategory_key', 'to_account_id', 'to_amount']);   // a From left over from another category is not sent
  assert.equal(runtime.post({ action: 'create_transaction', ...up }).data.message, 'Saved. Example Bank is now £1,512.34.');
  const down = transactionBody(draft({ amount: '12.34', from: ids.bank, to: ids.card }), of(f, 'balance-decrease'), WHEN, f);
  assert.deepEqual(Object.keys(down).sort(), ['description', 'from_account_id', 'from_amount', 'occurred_at', 'subcategory_key']);
  assert.equal(runtime.post({ action: 'create_transaction', ...down }).ok, true);
});

test('the implied rate is worked out from the two typed amounts, and only shown', async () => {
  const { impliedRate } = await load('app/core/implied-rate.js');
  assert.equal(impliedRate('500', '57500'), '115.0000');
  assert.equal(impliedRate('500.00', '57,500'), '115.0000');
  assert.equal(impliedRate(' 3 ', '10'), '3.3333');
  assert.equal(impliedRate('57500', '500'), '0.008696');   // a small rate keeps four figures that say something
  for (const [a, b] of [['', '57500'], ['500', ''], ['0', '5'], ['5', '0'], ['abc', '5'], ['-5', '5'], ['5', '1e3'], [undefined, null]]) assert.equal(impliedRate(a, b), '', `${a} / ${b}`);
  const { rateLine, twoCurrencies } = await load('app/sections/add.js');
  const { form, ids } = server();
  const f = form();
  const typed = draft({ from: ids.bank, to: ids.rupees, amount: '500', amount2: '57500' });
  const pair = twoCurrencies(f, of(f, 'move-money'), typed);
  assert.equal(rateLine(f, pair, typed), 'Implied rate: 1 GBP = 115.0000 INR');
  assert.equal(rateLine(f, pair, { ...typed, amount2: '' }), f.rate_hint);
  // The division lives in one file; the form holds none, and never sends a rate.
  const source = sectionSource('add');
  assert.ok(source.includes("from '../core/implied-rate.js'"));
  assert.equal(/toFixed|toPrecision|parseFloat|Number\(|Intl\.|[\w)\]]\s[*/]\s[\w(]/.test(source), false);
  assert.equal(/rate/.test(source.split('export function transactionBody')[1].split('\n}')[0]), false);
  for (const file of [...sectionFiles('transactions'), 'app/sections/accounts.js', 'app/sections/categories.js']) assert.equal(read(file).includes('implied-rate'), false, file);
});

test('the form draws the second amount, the rate, the rule line and both account lists from the payload', () => {
  const source = sectionSource('add');
  for (const field of ['pair.received.received_label', 'd.amount2', 'rateLine(form, pair, d)', 'rule', 'emptyText', 'side.label', 'account.label']) {
    const uses = [...source.matchAll(new RegExp('\\$\\{([^}]*' + field.replace(/[.()]/g, '\\$&') + '[^}]*)\\}', 'g'))];
    assert.ok(uses.length > 0, field);
    for (const match of uses) assert.ok(match[1].includes('esc(') || /===/.test(match[1]), `${field}: ${match[0]}`);
  }
  assert.ok(source.includes('data-field="amount2" inputmode="decimal"'));
  assert.ok(source.includes('category.rule_text'));
  for (const word of ['Amount sent', 'Amount received', 'Implied rate', 'neither', 'From', 'debt-repayment', 'move-money', 'balance-increase', 'Account to']) assert.equal(source.includes(word), false, word);
  // After a save both amounts start again.
  const saved = source.split('if (response.ok === true) {')[1].split('return;')[0];
  assert.ok(saved.includes("a.draft.amount2 = ''"));
  assert.ok(read('app/core/state.js').includes("amount2: ''"));
  assert.ok((read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css')).includes('.add-rule{'));
  // Four kinds on the narrowest phones: two rows of two, each still a full tap target.
  assert.ok(/@media\(max-width:379px\)\{\.seg\.kinds\{[^}]*grid-template-columns:repeat\(2,[^}]*\}\.seg\.kinds button\{[^}]*min-height:48px/.test((read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'))));
});

test('Transactions draws a transfer row as the server wrote it: From → To and the second amount', () => {
  const { runtime, ids } = server();
  runtime.post({ action: 'create_transaction', subcategory_key: 'move-money', occurred_at: WHEN, from_account_id: ids.bank, from_amount: '500', to_account_id: ids.rupees, to_amount: '57500' });
  const row = runtime.get({ action: 'view_transactions', month: '2026-12' }).data.days[0].rows[0];
  assert.deepEqual([row.title, row.line, row.amount_text, row.small_text], ['Move money', 'Example Bank → HDFC', '£500.00', '→ ₹57,500.00']);
  const source = sectionSource('transactions');
  assert.ok(source.includes("row.small_text === '' ? '' : `<small>${esc(row.small_text)}</small>`"));
  assert.equal(source.includes('→') || source.includes('\\u2192'), false);   // the arrow is the server's
});
