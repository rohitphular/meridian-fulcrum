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

  // The quotes at the top of Home (1.8).
  steps.add('quotes: one is added, changed and deleted, and the panel on Home has it while it is there', { needs: [BOOK] }, async () => {
    const onHome = async () => { await me.open('home'); return page.eval(`[...document.querySelectorAll('#quotes .qt-l blockquote')].map(n => n.textContent)`); };
    await app.openSettings('quotes');
    await me.look('settings, quotes');
    await me.fill({ '#quoteWords': 'Test quote one', '#quoteWho': 'Test person' });
    await me.send('#quoteSave');
    await me.shows('.qs-l', ['Test quote one', 'Test person']);
    await app.settled();
    await page.click('.qs-l [aria-label="Edit: Test quote one"]');
    await page.fill('#quoteWords', 'Test quote two');
    await me.send('#quoteSave');
    await me.shows('.qs-l', ['Test quote two']);
    const there = await onHome();
    assert.ok(there.includes('Test quote two') && !there.includes('Test quote one'), there.join(' | '));
    await me.look('home, quotes');
    await app.openSettings('quotes');
    await page.click('.qs-l [aria-label="Delete: Test quote two"]');
    await me.send('#quoteYes');
    await page.waitFor(`!document.querySelector('.qs-l').textContent.includes('Test quote two')`, { message: 'the quote to be gone' });
    assert.ok(!(await onHome()).includes('Test quote two'));
  });

  // The menu (1.4): one list at a desk; on a phone three of it in the bar and the rest as boxes under More.
  steps.add('menu: the whole list, in its order, and every screen of it opens', { needs: [BOOK] }, async () => {
    const MENU = ['Home', 'Transactions', 'Accounts', 'Budget', 'Recurring', 'Forecast', 'Debts', 'Owed', 'Goals', 'Insights', 'Explore', 'Payees', 'Beneficiaries', 'Projects', 'Categories', 'Settings'];
    const DOCK = ['Home', 'Transactions', 'Budget'];
    const words = selector => page.eval(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter(n => n.getClientRects().length > 0).map(n => n.textContent.replace(/\\s+/g, ' ').trim())`);
    await me.open('home');
    if (me.phone) {
      assert.deepEqual(await words('#dock button'), ['Home', 'Transactions', 'New', 'Budget', 'More']);
      await page.click('#moreToggle');
      assert.deepEqual(await words('#moreGrid button'), MENU.filter(name => !DOCK.includes(name)));
      await me.look('the More sheet', { heading: false });
      await page.click('#moreToggle');
    } else assert.deepEqual(await words('#tabNav button'), MENU);
    for (const name of MENU) {
      const boxed = me.phone && !DOCK.includes(name);
      if (boxed) await page.click('#moreToggle');
      await page.click(boxed ? '#moreGrid button' : me.phone ? '#dock button' : '#tabNav button', name);
      await app.settled(); await me.quiet();
      assert.deepEqual(await page.eval(`[...document.querySelectorAll('#tabNav [aria-current="page"], #dock [aria-current="page"]')].filter(n => n.getClientRects().length > 0).map(n => n.textContent.trim())`), [boxed ? 'More' : name]);
    }
  });

  // The month in the header (1.4): back on the screens that look back, ahead on the ones that plan, none on Debts.
  steps.add('months: Home goes back only, Recurring and Budget go ahead, Debts has none', { needs: [BOOK] }, async () => {
    const at = () => page.eval(`[document.getElementById('monthPick').value, document.getElementById('monthNext').disabled, document.getElementById('monthPick').getClientRects().length > 0]`);
    await me.open('home');
    const [now, last] = await at();
    assert.equal(last, true, 'nothing after this month on Home');
    await me.open('recurring');
    await page.click('#monthNext'); await app.settled(); await me.quiet();
    await page.click('#monthNext'); await app.settled(); await me.quiet();
    const [ahead] = await at();
    assert.ok(ahead > now);
    await me.look('Recurring, two months ahead');
    await me.open('budget');
    assert.equal((await at())[0], ahead);
    await me.look('Budget, two months ahead');
    await me.open('debts');
    assert.equal((await at())[2], false);
    await me.open('home');
    assert.equal((await at())[0], now);
  });

  // Every screen in every theme, in light and dark (me.look does both): what is drawn, and a picture to look through.
  steps.add('themes: each one changes the whole app, every screen of it, and stays after loading again', { needs: [BOOK] }, async () => {
    const look = () => page.eval(`[getComputedStyle(document.body).backgroundColor, getComputedStyle(document.documentElement).getPropertyValue('--teal').trim(), document.querySelector('meta[name="theme-color"]').content].join(' ')`);
    const pick = async name => {
      await me.open('settings');
      await page.click(`#setNav [data-swatch][aria-label="${name}"]`);
      await page.waitFor(`document.querySelector('#setNav [data-swatch][aria-checked="true"]').getAttribute('aria-label') === '${name}'`, { message: `${name} to be chosen` });
    };
    const was = await look(), seen = new Set([was]), wrong = [];
    for (const name of ['Ocean', 'Forest', 'Indigo', 'Gold']) {
      await pick(name);
      await me.look(`${name}, settings`);
      const now = await look();
      assert.ok(!seen.has(now), `${name} looks as another does: ${now}`);
      seen.add(now);
      await page.reload(); await app.settled();
      assert.equal(await look(), now, `${name} is kept`);
      for (const section of ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'recurring', 'forecast', 'owed', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories']) {
        await me.open(section); await me.quiet();
        await me.look(`${name}, ${section}`).catch(error => wrong.push(error.message));
      }
      await app.newTransaction();
      await me.look(`${name}, form transaction`).catch(error => wrong.push(error.message));
    }
    await pick('Ember');
    assert.equal(await look(), was);
    if (wrong.length > 0) throw new Error(wrong.join('\n'));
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
    await me.shows('#setPane', ['Working normally']);
  });

  steps.add('lock: it asks for the PIN again, a wrong one is refused, the right one opens the app', { needs: [BOOK] }, async () => {
    await me.open('settings');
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
