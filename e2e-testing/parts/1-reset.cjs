// Unlocking, the factory reset, and every screen with nothing in it.
'use strict';
const assert = require('node:assert/strict');

const SCREENS = ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'recurring', 'forecast', 'owed', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories'];

module.exports = (steps, me) => {
  const { app, page } = me;

  // Every figure of the run is in pounds.
  me.showIn = async code => {
    await app.openSettings('currency');
    if (await page.eval(`document.querySelector('#setPane [data-choose="${code}"]').getAttribute('aria-checked') === 'true'`)) { if (await me.has('#setClose')) await page.click('#setClose'); return; }
    await me.look(`settings, ${code}`);
    await me.send(`#setPane [data-choose="${code}"]`);
  };
  me.inPounds = async () => {
    await me.showIn('GBP');
    await me.shows('#setNav', ['Show amounts in £ GBP']);
  };

  steps.add('unlock with the PIN', {}, async () => {
    await page.goto(me.site.pageUrl);
    await page.locate('#pinInput');
    await me.unlock();
    await me.says('#view h1', me.monthName(0));
    // How a screen looks is measured in the app's own font, which comes from the internet.
    if (!await page.eval(`document.fonts.ready.then(() => [...document.fonts].some(f => f.family.includes('Space Grotesk') && f.status === 'loaded'))`)) console.log('       (The app’s own font did not load: how the screens look is measured in this computer’s font.)');
  });

  steps.add('factory reset: the wrong words leave the button off, then everything goes', { needs: ['unlock with the PIN'] }, async () => {
    await app.openSettings('about');
    await page.click('#resetOpen');
    await page.locate('#resetForm');
    await me.look('Factory reset, asked');
    await me.fill({ '#resetWords': 'CLEAR', '#resetPin': me.site.pin });
    assert.equal(await page.eval(`document.getElementById('resetYes').disabled`), true, 'the button is off until the words are exact');
    await page.fill('#resetWords', 'CLEAR ALL LEDGER DATA');
    await me.resetNow();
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
