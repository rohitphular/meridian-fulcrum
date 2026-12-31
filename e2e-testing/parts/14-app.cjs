// The app itself: alerts, light and dark, no connection, problems it noticed, the lock and the sign-in.
'use strict';
const assert = require('node:assert/strict');

const BOOK = 'transactions: saving one and starting the next keeps the form open';
const LAST = 'payees: a used one is retired, and another takes the place of one with transactions';

module.exports = (steps, me) => {
  const { app, page } = me;

  steps.add('alerts: a bill that was due is there, and leads to it', { needs: [BOOK] }, async () => {
    await me.fresh('recurring', '#recAdd', 'New recurring transaction');
    await me.fill({ '#recName': 'Test gym', '#recSub': 'Gym', '#rec_from': 'Test Current', '#recAmount': '21', '#recFreq': 'Every month', '#recDay': '1', '#recStart': me.day(1, 1) });
    await me.send('#recSave');
    await me.open('alerts');
    await me.shows('#view', ['Overdue', 'Test gym', '\u00a321']);
    await me.look('alerts');
    await me.choose('#view button', 'Test gym').catch(async () => { await page.click('#view button', 'Test gym'); });
    await me.says('#view h1', 'Recurring');
  });

  steps.add('light and dark: the button changes the colours, and they stay after loading again', { needs: [BOOK] }, async () => {
    const colour = () => page.eval(`getComputedStyle(document.body).backgroundColor`);
    // The button in the bar; on a phone, the switch under More.
    const press = async () => {
      if (!me.phone) await page.click('#themeToggle');
      else { await page.click('#moreToggle'); await page.click('#moreTheme'); await page.press('Escape'); }
      await app.idle();
    };
    const was = await colour();
    await press();
    const now = await colour();
    assert.notEqual(now, was);
    await page.reload(); await app.settled();
    assert.equal(await colour(), now, 'the choice is kept');
    await press();
    assert.equal(await colour(), was);
  });

  steps.add('no connection: what was seen is still there, a new transaction waits, and is sent when it is back', { needs: [BOOK, LAST] }, async () => {
    await me.open('transactions'); await me.showMonth(0); await me.quiet();
    await app.newTransaction();
    await me.open('home');
    await me.quiet();
    await me.offline(true);
    try {
      await me.open('transactions');
      await me.says('#txRoot', 'Test Grocer');
      await me.says('#staleNote', 'You are offline.');
      await me.look('transactions, no connection');
      await app.newTransaction();
      await page.click('[data-kind="spending"]');
      await page.click('#addPick'); await page.fill('#addPickQ', 'Coffee'); await me.choose('#addPicks button', 'Coffee & snacks');
      await page.fill('#addAmount', '7');
      await me.pick('#add_from', 'Test Current');
      await page.fill('#addDescription', 'Release test offline');
      await page.click('#addSave');
      await me.says('#addFlash', 'Saved on this device.');
      await me.says('#outboxPill', '1');
      await me.look('form transaction, waiting to be sent');
    } finally { await me.offline(false); }
    await page.waitFor(`document.getElementById('outboxPill').hidden`, { message: 'the waiting transaction to be sent' });
    await me.quiet();
    me.kept.offline = 7;
    await me.open('transactions');
    await me.shows('#txRoot', ['Release test offline', '\u2212\u00a37.00']);
    me.complaints();   // a page without a connection says so in its console
  });

  steps.add('app problems: one the page ran into is listed, and cleared', { needs: [BOOK] }, async () => {
    await page.eval(`setTimeout(() => { throw new Error('Release test: made on purpose'); }, 0)`);
    // The app sends it to the server by itself: loading again before that is done would lose it.
    await new Promise(done => setTimeout(done, 500));
    await me.quiet();
    me.complaints();
    await page.reload(); await app.settled();
    await app.openSettings('about');
    await me.shows('#setPane', ['made on purpose']);
    await me.look('settings, a problem');
    await page.click('#probClear');
    await me.send('#probYes');
    await me.shows('#setPane', ['No problems']);
  });

  steps.add('lock: it asks for the PIN again, a wrong one is refused, the right one opens the app', { needs: [BOOK] }, async () => {
    await app.openSettings('security');
    await me.look('settings, lock');
    await page.click('#lockNow');
    await page.locate('#pinInput');
    await me.look('locked', { heading: false });
    // One wrong PIN and no more in a run: three in a row would lock the live app. (The phone's is at the reset.)
    if (!me.phone) {
      await page.fill('#pinInput', '000000');
      if (await me.has('#totpInput')) await page.fill('#totpInput', '000000');
      await page.click('#pinSubmit');
      await page.waitFor(`!document.getElementById('pinErrorBox').classList.contains('hidden')`, { message: 'the wrong PIN to be refused' });
      assert.equal(await me.has('#tabNav'), false, 'nothing of the app is shown');
    }
    await me.unlock();
    await me.open('accounts');
    await me.shows('#accRoot', ['Test Saver', '\u00a35,300.00']);
  });
};
