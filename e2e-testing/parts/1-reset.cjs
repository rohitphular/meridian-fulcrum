// Unlocking, the factory reset, and every screen with nothing in it.
'use strict';
const assert = require('node:assert/strict');

const SCREENS = ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'recurring', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories'];

module.exports = (steps, me) => {
  const { app, page } = me;

  // Every figure of the run is in pounds.
  me.inPounds = async () => {
    await app.openSettings('general');
    if ((await me.text('#setPane')).includes('Display currency GBP')) return;
    await page.click('#setPane [data-edit="display_currency"]');
    await me.pick('#setValue', 'GBP');
    await me.send('#setSave');
    await me.shows('#setPane', ['Display currency GBP']);
  };

  steps.add('unlock with the PIN', {}, async () => {
    await page.goto(me.site.pageUrl);
    await page.locate('#pinInput');
    await me.unlock();
    await me.says('#view h1', me.monthName(0));
  });

  steps.add('factory reset: the wrong words leave the button off, then everything goes', { needs: ['unlock with the PIN'] }, async () => {
    await app.openSettings('data');
    await page.click('#resetOpen');
    await page.locate('#resetForm');
    await me.look('Factory reset, asked');
    await me.fill({ '#resetWords': 'CLEAR', '#resetPin': me.site.pin });
    assert.equal(await page.eval(`document.getElementById('resetYes').disabled`), true, 'the button is off until the words are exact');
    await page.fill('#resetWords', 'CLEAR ALL LEDGER DATA');
    const loaded = await page.eval('performance.timeOrigin');
    await page.click('#resetYes');
    await page.waitFor(`performance.timeOrigin !== ${loaded}`, { message: 'the page to start afresh after the reset', timeout: 300000 });
    await app.settled();
    await me.inPounds();
  });

  steps.add('every screen is empty and says what to do', { needs: ['factory reset: the wrong words leave the button off, then everything goes'] }, async () => {
    const wrong = [];
    for (const section of SCREENS) {
      await me.open(section);
      await me.look(`empty ${section}`).catch(error => wrong.push(error.message));
      if (!['categories', 'beneficiaries'].includes(section)) { const all = await me.text('#view'); if (/£[1-9]/.test(all)) wrong.push(`${section} still shows money: ${all.slice(0, 200)}`); }
    }
    if (wrong.length > 0) throw new Error(wrong.join('\n'));
  });
};
