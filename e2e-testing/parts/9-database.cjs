// The database: a sync takes everything there, the two are compared, and older months leave the sheet
// without one figure changing on the screens.
'use strict';
const assert = require('node:assert/strict');

const BOOK = 'transactions: saving one and starting the next keeps the form open';
const SYNCED = 'sync: everything is in the database, and it agrees';

module.exports = (steps, me) => {
  // Runs a sync and answers what each of its steps said.
  me.sync = async () => {
    const done = await me.site.database.sync();
    const failed = done.filter(step => !step.done);
    if (failed.length > 0) throw new Error(`the sync stopped:\n${done.map(step => `${step.name}: ${step.text}`).join('\n')}`);
    return Object.fromEntries(done.map(step => [step.name, step.text]));
  };

  steps.add(SYNCED, { needs: [BOOK] }, async () => {
    const said = await me.sync();
    assert.match(said.Verify, /agree/);
    const held = await me.site.database.look();
    assert.equal(held.rows.accounts, 7);
    assert.equal(held.rows.transactions, 16);
    assert.deepEqual(held.balances, { 'Test Current': '3331.00', 'Test Saver': '5300.00', 'Test Shares': '3200.00', 'Test House': '200000.00', 'Test Card': '-70.40', 'Test Loan': '-5800.00', 'Test Wallet': '10.00' });
    for (const words of ['\u00a31,070', '\u00a32,500', '\u00a31,030', '\u00a3105,971', '\u00a3200']) assert.ok(held.home.includes(words), `Home, worked out from the database, does not say ${words}`);
  });

  steps.add('sync: the oldest month has left the sheet, and every figure is still what it was', { needs: [SYNCED] }, async () => {
    // (The page was open during the sync: it is loaded again, as it would be the next day.)
    await me.page.reload();
    await me.app.settled();
    await me.app.openSettings('data');
    await me.shows('#setPane', ['Transactions in the sheet 15']);
    await me.look('settings, after a sync');
    await me.open('accounts');
    await me.shows('#accRoot', ['Net worth today \u00a3105,971', '\u00a33,331.00', '\u00a35,300.00', '\u2212\u00a370.40', '\u2212\u00a35,800.00']);
    await me.open('home');
    await me.showMonth(1);
    await me.shows('#view', ['Left over \u00a31,070', 'Income \u00a32,500', 'Spending \u00a31,030']);
    await me.insights({ looking: false, synced: true });
    assert.doesNotMatch(await me.text('#view'), /No figures for/, 'an empty month is not a missing one');
    await me.explore();
    await me.open('home');
    await me.showMonth(2);
    assert.equal(await me.page.eval(`document.getElementById('monthPrev').disabled`), true, 'the arrows stop at the oldest month still in the sheet');
    await me.shows('#view', ['Left over \u00a31,620', '\u00a345']);
    await me.look('Home, the oldest month in the sheet');
    await me.showMonth(0);
  });

  steps.add('sync: a second one finds nothing to do', { needs: [SYNCED] }, async () => {
    const said = await me.sync();
    assert.match(said.Pull, /^(0 |Nothing|No )/i, said.Pull);
    assert.equal((await me.site.database.look()).rows.transactions, 16, 'the month that left the sheet is still in the database');
  });
};
