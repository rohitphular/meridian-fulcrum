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
    assert.equal(held.rows.transactions, 28);
    assert.deepEqual([held.rows.owed, held.rows.owed_repayments], me.kept.owed ?? [0, 0], 'what is owed, and what came back of it');
    assert.deepEqual(held.balances, { 'Test Current': '3331.00', 'Test Saver': '5300.00', 'Test Shares': '3200.00', 'Test House': '200000.00', 'Test Card': '-70.40', 'Test Loan': '-5800.00', 'Test Wallet': '10.00' });
    for (const words of ['\u00a31,070', '\u00a32,500', '\u00a31,030', '\u00a3105,971', '\u00a3200']) assert.ok(held.home.includes(words), `Home, worked out from the database, does not say ${words}`);
  });

  steps.add('sync: the two oldest months have left the sheet, and every figure is still what it was', { needs: [SYNCED] }, async () => {
    // (The page was open during the sync: it is loaded again, as it would be the next day.)
    await me.page.reload();
    await me.app.settled();
    await me.app.openSettings('copy');
    await me.shows('#setPane', ['Transactions in the sheet 20']);
    await me.look('settings, after a sync');
    await me.open('accounts');
    await me.shows('#accRoot', ['Net worth today \u00a3105,971', '\u00a33,331.00', '\u00a35,300.00', '\u2212\u00a370.40', '\u2212\u00a35,800.00']);
    await me.open('home');
    await me.showMonth(1);
    await me.shows('#view', ['Left over \u00a31,070', 'Income \u00a32,500', 'Spending \u00a31,030']);
    await me.insights({ looking: false, synced: true });
    await me.years(false);
    await me.explore();
    await me.open('home');
    await me.showMonth(3);
    assert.equal(await me.page.eval(`document.getElementById('monthPrev').disabled`), true, 'the arrows stop at the oldest month still in the sheet');
    await me.shows('#view', ['Left over \u2212\u00a3440', 'Income \u00a32,500', 'Spending \u00a31,940', 'Travel \u00a31,070']);
    await me.look('Home, the oldest month in the sheet');
    await me.showMonth(0);
  });

  // Six shops of food: 45 and 60 in the months that left the sheet, 70, 80, 120.40 and 30 in those still there.
  steps.add('transactions: a search looks through every month, those that left the sheet too', { needs: ['sync: the two oldest months have left the sheet, and every figure is still what it was'] }, async () => {
    await me.open('home'); await me.showMonth(0);
    await me.open('transactions');
    await me.page.fill('#txQ', 'grocer');
    await me.silent('#txList', 'Coffee');
    await me.shows('#txRoot', [/1 transaction \u00b7 in \u00a30 \u00b7 out \u00a330/]);
    await me.pick('#txSpan', 'All months');
    await me.says('#txList', '\u2212\u00a345.00');
    await me.shows('#txRoot', [/6 transactions \u00b7 in \u00a30 \u00b7 out \u00a3405/, '\u2212\u00a345.00', '\u2212\u00a360.00', '\u2212\u00a3120.40']);
    assert.equal(await me.has('#monthPick'), false, 'the month in the header says nothing of this list');
    await me.look('transactions, every month searched');
    // The oldest is there to read, not to change.
    await me.page.click('#txList .row.tap', '\u2212\u00a345.00');
    await me.says('#txList', 'it can be read here, not changed');
    // (Its links to the payee and the category are still there.)
    for (const act of ['edit', 'delete', 'copy']) assert.equal(await me.has(`#txList .row-acts button[data-act="${act}"]`), false, 'an older one can be changed: ' + act);
    await me.pick('#txSpan', 'One month');
    await me.quiet();
    await me.page.fill('#txQ', '');
    await me.says('#txList', 'Coffee');
    await me.shows('#txRoot', [/3 transactions? \u00b7 in \u00a30 \u00b7 out \u00a334/]);
  });

  steps.add('sync: a second one finds nothing to do', { needs: [SYNCED] }, async () => {
    const said = await me.sync();
    assert.match(said.Pull, /^(0 |Nothing|No )/i, said.Pull);
    assert.equal((await me.site.database.look()).rows.transactions, 28, 'the months that left the sheet are still in the database');
  });
};
