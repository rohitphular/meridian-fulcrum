// Version 0.47, end to end in a real browser against the stand-in: the first
// screen takes one request; a screen that was asked for ahead of time is
// drawn at once, with the server asked again behind it; after a change only
// what was made from it is asked for again, and what is shown is the new
// figure; and no GET the page sends writes anything.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound } = require('./support/harness.cjs');

// How long the stand-in takes to answer while the paint order is looked at: the real backend takes two seconds or more.
const SLOW_MS = 900;

let app;
before(async () => { app = await start(); });
after(() => app?.stop());

const gets = () => app.standIn.requests.filter(request => request.method === 'GET');
const asksOf = request => app.standIn.calls.filter(call => call.services === request.services).map(call => call.action);
// Counts, from now on, every frame the browser draws in which a screen says "Loading…".
const WATCH = `(() => {
  window.__loadings = 0;
  const look = () => {
    if ([...document.querySelectorAll('#view p.mut[role="status"]')].some(p => p.textContent.trim().startsWith('Loading'))) window.__loadings++;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})()`;

test('the first screen takes one request to the backend, and the screens likely to be opened next are asked for behind it in two more', attempt(() => app, async () => {
  await app.signIn();
  const sent = gets();
  assert.deepEqual(sent.map(request => request.action), ['view_batch', 'view_batch', 'view_batch'], 'three requests in all, each of several questions');
  // The first: everything the first screen is drawn from (Home, the header, the month list, the bell).
  assert.deepEqual(asksOf(sent[0]).sort(), ['view_attention', 'view_home', 'view_months', 'view_settings']);
  // Then, behind it and without the loader, what is not remembered yet.
  assert.deepEqual(asksOf(sent[1]), ['get_options', 'view_transactions', 'view_accounts']);
  assert.deepEqual(asksOf(sent[2]), ['view_insight', 'view_recurring', 'view_budget', 'view_payees']);
  // No read writes: no cell, no tab, no property. Each request opened the spreadsheet once at most and read each tab once.
  for (const request of sent) {
    const s = request.services;
    assert.deepEqual([s.sheet_write, s.props_write, s.sheet_meta], [0, 0, 0]);
    assert.ok(s.open <= 1 && s.sheet_read === s.tabs.length && new Set(s.tabs).size === s.tabs.length, JSON.stringify(s));
  }
  // The second and third found every tab in the cache but the ones the first had not needed.
  assert.ok(sent[1].services.tabs.length <= 4 && sent[2].services.tabs.length <= 4, JSON.stringify([sent[1].services.tabs, sent[2].services.tabs]));
  await assertSound(app.page, 'Home, first screen');
}));

test('a screen asked for ahead of time is drawn at once, never says Loading, and is looked up again behind what is shown', attempt(() => app, async () => {
  const page = app.page;
  await page.eval(WATCH);
  app.standIn.serve.delay = SLOW_MS;
  try {
    for (const [key, heading] of [['transactions', 'Transactions'], ['accounts', 'Accounts'], ['insights', 'Insights'], ['budget', 'Budget'], ['recurring', 'Recurring'], ['payees', 'Payees'], ['home', '']]) {
      const before = gets().length;
      const began = Date.now();
      await page.click(`#tabNav [data-section="${key}"]`);
      // Drawn, with its figures, long before the backend could have answered.
      await page.waitFor(`(() => {
        const view = document.getElementById('view');
        const h1 = view.querySelector('h1');
        return document.querySelector('[data-section="${key}"][aria-current="page"]') !== null && h1 !== null && h1.textContent.includes(${JSON.stringify(heading)})
          && view.querySelector('.msg.err') === null && view.innerText.trim().length > 40;
      })()`, { message: `${key} to be drawn` });
      const took = Date.now() - began;
      assert.ok(took < SLOW_MS - 150, `${key} took ${took} ms to draw: it waited for the backend`);
      // Behind it the thin bar shows the server is being asked again, and it is: one request, answered from the cache.
      await page.waitFor(`!document.getElementById('busyBar').classList.contains('hidden')`, { message: `the bar to show ${key} is being refreshed` });
      await app.idle();
      const asked = gets().slice(before);
      assert.equal(asked.length, 1, `${key}: ${asked.map(request => request.action).join(', ')}`);
      assert.equal(asked[0].services.sheet, 0, `${key} was answered from the cache: no Spreadsheet call`);
      assert.deepEqual([asked[0].services.sheet_write, asked[0].services.props_write], [0, 0]);
    }
  } finally { app.standIn.serve.delay = 0; }
  assert.equal(await page.eval('window.__loadings'), 0, 'no screen said Loading');
  await assertSound(page, 'Home, after the round');
}));

test('after a change, only what was made from the tab it wrote to is asked for again, and what is shown is the new figure', attempt(() => app, async () => {
  const page = app.page;
  const backend = (action, params = {}) => app.standIn.runtime.get({ action, ...params }).data;
  // A budget target: Budget is asked for again, and nothing else is.
  await app.open('budget');
  await page.eval(WATCH);
  await page.choose('#budSub', 'rent');
  await page.fill('#budAmount', '950');
  let from = app.standIn.calls.length;
  await page.press('Enter');
  // Saved, and the list is drawn again with the target in it.
  await app.says('#budRoot', '\u00a3950.00');
  await app.idle();
  assert.deepEqual(app.standIn.calls.at(from).action, 'set_budget');
  assert.deepEqual(app.standIn.calls.at(from).services.written, ['budgets']);
  // What the screen in front and the header are drawn from is looked up again behind them, as with every draw. What
  // was forgotten is only what was made from the budgets tab: of the screens asked for ahead of time, Budget alone.
  const again = [...new Set(app.standIn.calls.slice(from + 1).map(call => call.action))];
  assert.ok(again.includes('view_budget'), again.join(', '));
  for (const action of ['view_home', 'view_transactions', 'view_accounts', 'view_insight', 'view_recurring', 'view_payees']) assert.equal(again.includes(action), false, action + ' was not made from the budgets tab, and was asked for again');
  // Accounts is still what the server says, and is drawn without a wait. (Budget itself was asked for again and
  // may have said Loading while it was: that is not what is counted here.)
  await page.eval('window.__loadings = 0');
  await app.open('accounts');
  assert.ok((await app.text('#accRoot')).includes(backend('view_accounts').net_worth.text));
  assert.equal(await page.eval('window.__loadings'), 0);

  // A transaction: every screen made from it is asked for again, and Home says the new figures.
  const was = backend('view_home').left_over.text;
  await app.newTransaction();
  await page.fill('#addAmount', '321.00');
  await page.click('#addPick');
  await page.locate('#addPickQ');
  await page.type('eating');
  await page.click('[data-pick="eating-out"]');
  await page.fill('#addDescription', 'E2E speed dinner');
  from = app.standIn.calls.length;
  await page.click('#addSave');
  await app.toast('Saved');
  await app.idle();
  const after = [...new Set(app.standIn.calls.slice(from + 1).map(call => call.action))];
  for (const action of ['view_transactions', 'view_home', 'view_accounts', 'view_budget', 'view_insight', 'view_recurring', 'view_payees', 'view_attention']) assert.ok(after.includes(action), action + ' was asked for again: ' + after.join(', '));
  await app.open('home');
  const now = backend('view_home').left_over.text;
  assert.notEqual(now, was);
  assert.ok((await app.text('#view')).includes(now), `Home says ${now}`);
  await app.open('accounts');
  assert.ok((await app.text('#accRoot')).includes(backend('view_accounts').net_worth.text));
  // Every GET of the whole walk wrote nothing.
  for (const request of gets()) assert.deepEqual([request.services.sheet_write, request.services.props_write], [0, 0], request.action);
  // And nothing the backend answered is kept on the device: only the session, the theme and the like.
  const kept = await page.eval(`JSON.stringify([Object.keys(localStorage), Object.keys(sessionStorage)])`);
  assert.equal(/view_|home|budget|answers|memory/i.test(kept), false, kept);
  await assertSound(page, 'Accounts, after a change');
}));
