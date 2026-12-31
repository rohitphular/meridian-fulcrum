// The book every figure of the run is worked out from (README.md, "The figures"), entered through the form.
'use strict';
const assert = require('node:assert/strict');

const ACCOUNTS = 'accounts: seven added, of five kinds, one of them shared';
const BOOK = 'transactions: twenty-eight entered over six months, of spending, income and transfers';

module.exports = (steps, me) => {
  const { app, page } = me;

  // One transaction, filled in as a person does. `on` is a day; left out, it is now.
  me.enter = async ({ kind = 'spending', what, amount, from, to, on, payee, people, project, description = '', look = false, more = false }) => {
    await app.newTransaction();
    await page.click(`[data-kind="${kind}"]`);
    await app.idle();
    await page.click('#addPick');
    await page.fill('#addPickQ', what);
    await me.choose('#addPicks button', what);
    await me.says('#addPick', what);
    await page.fill('#addAmount', amount);
    if (from !== undefined) await me.pick('#add_from', from);
    if (to !== undefined) await me.pick('#add_to', to);
    if (on !== undefined && on !== me.today) await me.set('#addWhen', `${on}T12:00`);
    if (payee !== undefined) { await page.fill('#addPayee', payee); await page.press('Tab'); await page.waitFor(`(document.getElementById('addPayeeHint')?.textContent ?? '').length > 0 && !document.getElementById('addPayeeHint').textContent.startsWith('Pick a payee')`, { message: 'what is known of the payee' }); await app.idle(); await me.says('#addPick', what); }
    if (people !== undefined) {
      await page.click('#addWhoOpen');
      for (const [name, wanted] of Object.entries(people)) {
        const on_ = await page.eval(`(() => { const b = [...document.querySelectorAll('#addWho [data-who]')].find(n => n.textContent.trim().startsWith(${JSON.stringify(name)})); if (b === undefined) return null; return b.getAttribute('aria-checked') === 'true'; })()`);
        if (on_ === null) throw new Error(`the form does not offer ${name}`);
        if (on_ !== wanted) await page.click('#addWho [data-who]', name);
      }
      await page.press('Escape');
    }
    if (project !== undefined) await me.pick('#addProject', project);
    if (description !== '') await page.fill('#addDescription', description);
    if (look) await me.look(`form ${kind} ${what}`);
    if (more) { await me.send('#addSaveMore'); return; }
    await me.send('#addSave');
    if (me.sentLater) await me.open('transactions');   // (the form stayed, for the next one)
    await me.says('#view h1', 'Transactions');
    await app.idle();
  };

  steps.add(BOOK, { needs: [ACCOUNTS, 'accounts: rename one, close it and reopen it; one that holds money cannot be closed', 'beneficiaries: add two, change one, remove one never used', 'payees: add, change, merge two into one, remove one never used'] }, async () => {
    // Three months alike but for the food, and a flight in the last of them.
    const usual = (back, food) => [
      { kind: 'income', what: 'Monthly pay', amount: '2500', to: 'Test Current', on: me.day(back, 1), payee: 'Test Works' },
      { what: 'Rent', amount: '800', from: 'Test Current', on: me.day(back, 2), payee: 'Test Lettings' },
      { what: 'Groceries', amount: food, from: 'Test Current', on: me.day(back, 10), payee: 'Test Grocer' },
      { kind: 'transfer', what: 'Invest', amount: '1000', from: 'Test Current', to: 'Test Shares', on: me.day(back, 20) },
    ];
    const book = [
      ...usual(5, '45'), ...usual(4, '60'), ...usual(3, '70'),
      { what: 'Flights', amount: '1070', from: 'Test Current', on: me.day(3, 15), payee: 'Test Airline' },
      { kind: 'income', what: 'Monthly pay', amount: '2500', to: 'Test Current', on: me.day(2, 1), payee: 'Test Works', look: true },
      { what: 'Rent', amount: '800', from: 'Test Current', on: me.day(2, 2), payee: 'Test Lettings' },
      { what: 'Groceries', amount: '80', from: 'Test Current', on: me.day(2, 9), payee: 'Test Grocer' },
      { kind: 'income', what: 'Monthly pay', amount: '2500', to: 'Test Current', on: me.day(1, 1), payee: 'Test Works' },
      { what: 'Rent', amount: '800', from: 'Test Current', on: me.day(1, 2), payee: 'Test Lettings' },
      { what: 'Groceries', amount: '120.40', from: 'Test Card', on: me.day(1, 5), payee: 'Test Grocer', people: { 'Test Friend': true }, look: true },
      { what: 'Eating out', amount: '60', from: 'Test Current', on: me.day(1, 10), payee: 'Test Bistro', project: 'Test Holiday Trip', description: 'A new payee, typed here' },
      { kind: 'transfer', what: 'Move money', amount: '300', from: 'Test Current', to: 'Test Saver', on: me.day(1, 12), look: true },
      { what: 'Interest charged', amount: '50', from: 'Test Loan', on: me.day(1, 14) },
      { kind: 'transfer', what: 'Debt repayment', amount: '250', from: 'Test Current', to: 'Test Loan', on: me.day(1, 15) },
      { kind: 'transfer', what: 'Invest', amount: '200', from: 'Test Current', to: 'Test Shares', on: me.day(1, 20) },
      { kind: 'transfer', what: 'Debt repayment', amount: '100', from: 'Test Current', to: 'Test Card', on: me.day(1, 22) },
      { what: 'Groceries', amount: '30', from: 'Test Current', payee: 'Test Grocer', people: { 'Test Friend': false } },
      { what: 'Coffee & snacks', amount: '4', from: 'Test Current', description: 'Coffee' },
      { kind: 'adjustment', what: 'Balance increase', amount: '10', to: 'Test Wallet', look: true },
    ];
    for (const one of book) await me.enter(one);
    await me.open('payees');
    await me.says('#payList', 'Test Bistro');
  });

  steps.add('transactions: the month\u2019s list says how many, what came in and what went out', { needs: [BOOK] }, async () => {
    await me.open('transactions');
    await me.showMonth(1);
    const head = await me.text('#view');
    assert.match(head, /9 transactions? \u00b7 in \u00a32,500 \u00b7 out \u00a31,030/);
    await me.look('transactions, last month');
    await me.showMonth(2);
    assert.match(await me.text('#view'), /3 transactions? \u00b7 in \u00a32,500 \u00b7 out \u00a3880/);
    await me.showMonth(0);
    assert.match(await me.text('#view'), /3 transactions? \u00b7 in \u00a30 \u00b7 out \u00a334/);
  });
};
