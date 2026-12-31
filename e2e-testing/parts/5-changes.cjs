// Transactions changed every way there is, and put back: the book ends as it was entered.
'use strict';
const assert = require('node:assert/strict');

const BOOK = 'transactions: sixteen entered, of spending, income and transfers';

module.exports = (steps, me) => {
  const { app, page } = me;
  // The month's list, whatever of Transactions was in front.
  const now = async (from = 0) => { await me.open('home'); await me.open('transactions'); await me.showMonth(from); };
  const OUT = /4 transactions? \u00b7 in \u00a30 \u00b7 out \u00a359/;
  const AS_IT_WAS = /3 transactions? \u00b7 in \u00a30 \u00b7 out \u00a334/;

  steps.add('transactions: one added, changed, repeated, deleted, undone, deleted again and restored', { needs: [BOOK] }, async () => {
    await me.enter({ what: 'Books', amount: '20', from: 'Test Current', payee: 'Test Bookshop', description: 'Release test book' });
    await now();
    await me.row('#txList', 'Release test book');
    await me.press('Edit', '#txList');
    await me.says('#view h1', 'Edit');
    await page.fill('#addAmount', '25');
    await me.look('form transaction, changed');
    await me.send('#addSave');
    await me.shows('#txRoot', [OUT, '\u2212\u00a325.00']);
    await me.row('#txList', 'Release test book');
    await me.press('Repeat', '#txList');
    await me.says('#view h1', 'New transaction');
    assert.equal(await page.eval(`document.getElementById('addDescription').value`), 'Release test book');
    await page.click('#addCancel');
    await now();
    await me.row('#txList', 'Release test book');
    await page.click('#txList [data-act="delete"]');
    await me.look('transaction, asked to delete');
    await me.send('#txList [data-act="yes"]');
    await me.shows('#txRoot', [AS_IT_WAS]);
    await me.send('#msgAction');
    await me.shows('#txRoot', [OUT, 'Release test book']);
    await me.row('#txList', 'Release test book');
    await page.click('#txList [data-act="delete"]');
    await me.send('#txList [data-act="yes"]');
    await app.action('[data-view="deleted"]');
    await me.says('#view h1', 'Recently deleted');
    await me.quiet();
    await me.row('#txList', 'Release test book').catch(() => {});
    await me.look('recently deleted');
    await me.send('[data-restore]');
    await now();
    await me.shows('#txRoot', [OUT]);
  });

  steps.add('transactions: several given another category and another payee at once, then deleted together', { needs: ['transactions: one added, changed, repeated, deleted, undone, deleted again and restored'] }, async () => {
    await me.enter({ what: 'Books', amount: '5', from: 'Test Current', payee: 'Test Bookshop', description: 'Release test map' });
    await now();
    const choose = async () => { await app.action('[data-mode="select"]'); await me.quiet(); for (const name of ['Release test book', 'Release test map']) await page.click('label.tx-pick', name); await me.says('#txSelCount', '2 selected'); };
    const done = async () => { if (await me.has('[data-sel="done"]')) await page.click('[data-sel="done"]'); await me.quiet(); };
    await choose();
    await me.look('transactions, two chosen');
    await page.click('[data-bulk="category"]');
    await me.pick('#txBulkValue', 'Gifts');
    await me.send('#txBulkYes');
    await done();
    await me.row('#txList', 'Release test map');
    await me.shows('#txList', ['Gifts']);
    await choose();
    await page.click('[data-bulk="payee"]');
    await page.fill('#txBulkValue', 'Test Grocer');
    await page.press('Tab');
    await me.look('transactions, a payee for two');
    await me.send('#txBulkYes');
    await done();
    await me.silent('#txList', 'Test Bookshop');
    await choose();
    await page.click('[data-bulk="delete"]');
    await me.send('#txBulkYes');
    await now();
    await me.shows('#txRoot', [AS_IT_WAS]);
  });

  steps.add('transactions: found by words, amount and kind, and by a press on a figure elsewhere', { needs: [BOOK] }, async () => {
    await now(1);
    for (const [typed, there, gone] of [['bistro', 'Test Bistro', 'Test Lettings'], ['120.40', 'Test Grocer', 'Test Bistro'], ['lettings', 'Test Lettings', 'Test Bistro']]) {
      await page.fill('#txQ', typed);
      await me.says('#txList', there);
      await me.silent('#txList', gone);
    }
    await page.fill('#txQ', 'zzzz');
    await me.silent('#txList', 'Test Lettings');
    assert.equal(await me.has('#txList .row.tap'), false, 'a search for nothing still shows rows');
    await me.look('transactions, nothing found');
    await page.fill('#txQ', '');
    await me.pick('#txKind', 'Transfer');
    await me.quiet();
    await me.says('#txList', 'Test Current \u2192 Test Loan');
    await me.silent('#txList', 'Test Bistro');
    await me.pick('#txKind', 'All kinds');
    await me.quiet();
    await me.open('home');
    await me.showMonth(1);
    await page.click('#view [data-go="transactions:group:discretionary"]');
    await me.says('#view h1', 'Transactions');
    await me.quiet();
    await me.shows('#txList', ['Test Bistro']);
    await me.silent('#txList', 'Test Lettings');
    await me.look('transactions, from a figure on Home');
  });

  steps.add('transactions: saving one and starting the next keeps the form open', { needs: [BOOK, 'transactions: several given another category and another payee at once, then deleted together'] }, async () => {
    await me.enter({ what: 'Books', amount: '3', from: 'Test Current', description: 'Release test one', more: true });
    await me.says('#view h1', 'New transaction');
    assert.equal(await page.eval(`document.getElementById('addAmount').value`), '');
    await page.click('#addCancel');
    await now();
    await me.row('#txList', 'Release test one');
    await page.click('#txList [data-act="delete"]');
    await me.send('#txList [data-act="yes"]');
    await me.shows('#txRoot', [AS_IT_WAS]);
  });
};
