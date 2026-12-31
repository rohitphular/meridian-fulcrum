// The end: the database holds what the screens say, and then nothing is left on either side.
'use strict';
const assert = require('node:assert/strict');

const START = 'unlock with the PIN';
const FIRST = 'sync: everything is in the database, and it agrees';
const RUPEES = 'rupees: an account, spending from it and money moved into it, each at the rate shown';
const VALUED = 'accounts: what the shares are worth today changes net worth, not what was paid in';
const LAST = 'payees: a used one is retired, and another takes the place of one with transactions';
const OFFLINE = 'no connection: what was seen is still there, a new transaction waits, and is sent when it is back';

module.exports = (steps, me) => {
  const { app, page } = me;

  steps.add('sync: after every change of the run, the database and the screens still say the same', { needs: [FIRST, RUPEES, VALUED, LAST, OFFLINE] }, async () => {
    const said = await me.sync();
    assert.match(said.Verify, /agree/);
    const { balances } = await me.site.database.look();
    // 3,331 less the 100 moved to rupees, the 6 at the corner and the 7 without a connection.
    assert.equal(balances['Test Current'], '3218.00');
    assert.equal(balances['Test Rupees'], '110200.00');
    assert.equal(balances['Test Saver'], '5300.00');
    if (me.kept.file !== undefined) assert.equal(balances['Test File Account'], '75.00');
    await page.reload(); await app.settled();
    await me.open('accounts');
    await me.shows('#accRoot', ['\u00a33,218.00', '\u20b91,10,200.00', '\u00a35,300.00', '\u00a33,500.00', '\u2212\u00a370.40', '\u2212\u00a35,800.00']);
  });

  steps.add('the end: a last reset leaves nothing in the sheet or the database', { needs: [START] }, async () => {
    await app.openSettings('data');
    await page.click('#resetOpen');
    await page.locate('#resetForm');
    await me.fill({ '#resetWords': 'CLEAR ALL LEDGER DATA', '#resetPin': me.phone ? '000000' : me.site.pin });
    if (me.phone) {
      await me.send('#resetYes');
      assert.ok(await me.has('#resetForm'), 'a wrong PIN clears nothing');
      await me.look('Factory reset, a wrong PIN');
      await page.fill('#resetPin', me.site.pin);
      if (await page.eval(`document.getElementById('resetWords').value`) === '') await page.fill('#resetWords', 'CLEAR ALL LEDGER DATA');
    }
    const loaded = await page.eval('performance.timeOrigin');
    await page.click('#resetYes');
    await page.waitFor(`performance.timeOrigin !== ${loaded}`, { message: 'the page to start afresh after the reset', timeout: 300000 });
    await app.settled();
    const said = await me.sync();
    assert.match(said.Pull, /cleared/i, said.Pull);
    const { rows } = await me.site.database.look();
    assert.deepEqual(Object.entries(rows).filter(([, count]) => count > 0), [], 'rows left in the database');
    await page.reload(); await app.settled();
    for (const section of ['accounts', 'transactions', 'payees', 'projects']) {
      await me.open(section); await me.quiet();
      assert.doesNotMatch(await me.text('#view'), /\bTest [A-Z]/, `${section} still shows something of the run`);
    }
    await me.look('the end, an empty book');
  });
};
