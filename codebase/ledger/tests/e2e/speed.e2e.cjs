// Version 0.47, end to end in a real browser against the stand-in: the first
// screen takes one request; a screen that was asked for ahead of time is
// drawn at once, with the server asked again behind it; after a change only
// what was made from it is asked for again, and what is shown is the new
// figure; and no GET the page sends writes anything.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, TODAY } = require('./support/harness.cjs');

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

test('signing in and the first screen are one request to the backend; every other screen is asked for behind it in a few more', attempt(() => app, async () => {
  await app.signIn();
  // The sign-in itself answered what the first screen asks (0.52): no GET was needed to draw Home.
  const verify = app.standIn.requests[0];
  assert.equal(verify.action, 'verify');
  const sent = gets();
  const asks = sent.map(asksOf);
  for (const first of ['view_settings', 'view_attention', 'view_months']) assert.equal(asks.flat().includes(first), false, first + ' came with the sign-in and was asked for again');
  // Behind it and without the loader, in at most four requests: the months beside this one, then every screen of the navigation.
  assert.ok(sent.length <= 4 && sent.every(request => request.action === 'view_batch'), JSON.stringify(asks));
  assert.deepEqual(asks.slice(-3), [['view_transactions', 'view_accounts', 'view_suggestions'], ['view_insight', 'view_recurring', 'view_budget', 'view_payees'], ['view_debts', 'view_owed', 'view_forecast', 'view_goals', 'view_categories', 'view_beneficiaries', 'view_projects', 'view_explore']]);
  // No read writes: no cell, no tab, no property. Each request opened the spreadsheet once at most and read each tab once.
  for (const request of sent) {
    const s = request.services;
    assert.deepEqual([s.sheet_write, s.props_write, s.sheet_meta], [0, 0, 0]);
    assert.ok(s.open <= 1 && s.sheet_read === s.tabs.length && new Set(s.tabs).size === s.tabs.length, JSON.stringify(s));
  }
  assert.ok(sent.at(-1).services.tabs.length <= 4 && sent.at(-2).services.tabs.length <= 4, JSON.stringify(sent.map(request => request.services.tabs)));
  await assertSound(app.page, 'Home, first screen');
}));

test('a screen asked for ahead of time is drawn at once, never says Loading, and is looked up again behind what is shown', attempt(() => app, async () => {
  const page = app.page;
  await page.eval(WATCH);
  app.standIn.serve.delay = SLOW_MS;
  try {
    for (const [key, heading] of [['transactions', 'Transactions'], ['accounts', 'Accounts'], ['insights', 'Insights'], ['explore', 'Explore'], ['budget', 'Budget'], ['recurring', 'Recurring'], ['payees', 'Payees'], ['beneficiaries', 'Beneficiaries'], ['debts', 'Debts'], ['goals', 'Goals'], ['categories', 'Categories'], ['home', '']]) {
      const before = gets().length;
      const began = Date.now();
      await app.press(key);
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
      // One request for the screen itself, answered from the cache; at most one more behind it, for what stands
      // beside it (the months on either side, the other insights: 0.52).
      const asked = gets().slice(before);
      assert.ok(asked.length >= 1 && asked.length <= 2, `${key}: ${asked.map(request => asksOf(request).join('+')).join(', ')}`);
      assert.equal(asked[0].services.sheet, 0, `${key} was answered from the cache: no Spreadsheet call`);
      for (const request of asked) assert.deepEqual([request.services.sheet_write, request.services.props_write], [0, 0]);
    }
  } finally { app.standIn.serve.delay = 0; }
  assert.equal(await page.eval('window.__loadings'), 0, 'no screen said Loading');
  await assertSound(page, 'Home, after the round');
}));

test('after a change, only what was made from the tab it wrote to is asked for again, and what is shown is the new figure', attempt(() => app, async () => {
  const page = app.page;
  const backend = (action, params = {}) => app.standIn.runtime.get({ action, ...params }).data;
  // A budget target: Budget is asked for again, with what is made from it, and nothing else is.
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
  // The change itself answered what the screen in front and the header are drawn from (0.52): the new list was
  // drawn without a second request for it. What was forgotten is only what was made from the budgets tab: of the
  // screens asked for ahead of time, Budget (its other months are asked for again behind it), and since 1.5 Forecast
  // and Debts, which count the everyday spending the budget leaves, as Home does since 1.20.
  const again = [...new Set(app.standIn.calls.slice(from + 1).map(call => call.action))];
  assert.deepEqual(again.filter(action => !['view_budget', 'view_debts', 'view_forecast', 'view_home'].includes(action)), [], app.standIn.calls.slice(from).map(call => call.action + ':' + JSON.stringify(call.body)).join(' | ').slice(0, 1500));
  assert.equal(app.standIn.calls.slice(from + 1).some(call => call.action === 'view_budget' && call.body.month === TODAY.slice(0, 7)), false, 'the month on screen came with the change');
  for (const action of ['view_transactions', 'view_accounts', 'view_insight', 'view_recurring', 'view_payees']) assert.equal(again.includes(action), false, action + ' was not made from the budgets tab, and was asked for again');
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
  // (The header, the bell and the list the form goes back to came with the change itself.)
  for (const action of ['view_home', 'view_accounts', 'view_budget', 'view_insight', 'view_recurring', 'view_payees']) assert.ok(after.includes(action), action + ' was asked for again: ' + after.join(', '));
  for (const action of ['view_attention', 'view_settings', 'view_months']) assert.equal(after.includes(action), false, action + ' came with the change and was asked for again');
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

// ── The speed budget (0.52) ───────────────────────────────────────────────────
// What each thing a person does may cost, counted in requests and in what is on screen, never in milliseconds.
// The backend is held back while a press is looked at, so whatever is on screen then was drawn from memory.

const HOLD_MS = 1500;
// Does `press` (in the page) while the backend cannot answer, and says what the screen shows before it could have.
async function held(press) {
  const page = app.page;
  await app.idle();
  app.standIn.serve.delay = HOLD_MS;
  try {
    const seen = JSON.parse(await page.eval(`(async () => {
      ${press};
      await new Promise(done => setTimeout(done, 60));
      const view = document.getElementById('view');
      return JSON.stringify({
        busy: view.getAttribute('aria-busy') === 'true',
        loading: [...view.querySelectorAll('p.mut[role="status"]')].some(p => p.textContent.trim().startsWith('Loading')) || view.querySelector('[aria-busy="true"]') !== null,
        failed: view.querySelector('.msg.err') !== null,
        heading: view.querySelector('h1')?.textContent.trim() ?? '',
        month: document.getElementById('monthPick').value,
        text: view.innerText.replace(/\\s+/g, ' ').trim(),
      });
    })()`));
    return seen;
  } finally {
    app.standIn.serve.delay = 0;
    await app.idle();
  }
}
const fromMemory = (seen, label) => assert.deepEqual([seen.busy, seen.loading, seen.failed], [false, false, false], `${label} was not drawn from memory: ${JSON.stringify({ ...seen, text: seen.text.slice(0, 80) })}`);

test('budget: a step to the month before or after is drawn from memory on every screen about a month, and so is the step back', attempt(() => app, async () => {
  for (const key of ['home', 'transactions', 'budget', 'recurring']) {
    await app.open(key);
    const month = await app.page.eval(`document.getElementById('monthPick').value`);
    const back = await held(`document.getElementById('monthPrev').click()`);
    assert.notEqual(back.month, month, `${key}: the month moved`);
    fromMemory(back, `${key}, the month before`);
    // One more step back: that month was asked for behind the first step.
    fromMemory(await held(`document.getElementById('monthPrev').click()`), `${key}, two months before`);
    fromMemory(await held(`document.getElementById('monthNext').click()`), `${key}, forward again`);
    const again = await held(`document.getElementById('monthNext').click()`);
    fromMemory(again, `${key}, back on the month it started on`);
    assert.equal(again.month, month);
  }
  await assertSound(app.page, 'after the month steps');
}));

test('budget: another insight over the period on screen is drawn from memory; another period is one request', attempt(() => app, async () => {
  const page = app.page;
  await app.open('insights');
  const views = JSON.parse(await page.eval(`JSON.stringify([...document.getElementById('insView').options].map(option => option.value))`));
  assert.ok(views.length >= 5, views.join(','));
  // (The year in review has periods of its own: it is asked for when it is chosen.)
  for (const view of views.slice(1).filter(one => one !== 'year')) {
    const seen = await held(`const select = document.getElementById('insView'); select.value = ${JSON.stringify(view)}; select.dispatchEvent(new Event('change', { bubbles: true }))`);
    fromMemory(seen, `the insight ${view}`);
  }
  // Another period is asked for once (the other insights over it follow behind, in one more request).
  const spans = JSON.parse(await page.eval(`JSON.stringify([...document.getElementById('insSpan').options].filter(option => !option.selected).map(option => option.value))`));
  const before = gets().length;
  await page.choose('#insSpan', spans.at(-1));
  await app.idle();
  const sent = gets().slice(before);
  assert.ok(sent.length >= 1 && sent.length <= 2, sent.map(request => asksOf(request).join('+')).join(', '));
  assert.deepEqual(asksOf(sent[0]), ['view_insight']);
}));

test('budget: opening a row, the form of a new transaction, a sort and a search of a fixed list ask the backend for nothing', attempt(() => app, async () => {
  const page = app.page;
  const quiet = async (label, act) => {
    await app.idle();
    const before = app.standIn.requests.length;
    await act();
    await app.idle();
    assert.deepEqual(app.standIn.requests.slice(before).map(request => request.action), [], label);
  };
  await app.open('transactions');
  await quiet('opening a row', async () => { await page.click('#txRoot .row.tap'); await page.locate('#view [data-act="edit"]'); });
  await quiet('closing it', async () => { await page.press('Escape'); });
  await quiet('the form of a new transaction', async () => { await page.click('#txRoot .ph-acts > button.primary'); await page.locate('#addAmount'); await page.click('#addPick'); await page.locate('#addPickQ'); await page.type('eat'); await page.locate('[data-pick="eating-out"]'); await page.press('Escape'); });
  await app.open('payees');
  await quiet('sorting Payees', async () => { await page.click('#payList .rt-sort[data-sort="total"]'); await page.waitFor(`document.querySelector('#payList .rt-sort[data-sort="total"]').getAttribute('aria-pressed') === 'true'`, { message: 'Total to be the sort' }); });
  await app.open('categories');
  await quiet('searching Categories', async () => { await page.click('#catQ'); await page.type('rent'); await app.says('#view', 'Rent'); });
  await app.open('insights');
  await quiet('sorting an Insights table', async () => {
    const has = await page.eval(`document.querySelector('#insTable th button') !== null`);
    if (has) await page.click('#insTable th button');
  });
  // The list of transactions is searched by the server (it may hold more than is shown): one request for what
  // was typed, and the list it will replace is dimmed while it is on its way.
  await app.open('transactions');
  await app.idle();
  const before = app.standIn.requests.length;
  app.standIn.serve.delay = HOLD_MS;
  try {
    await page.click('#txQ');
    await page.type('corner');
    await page.waitFor(`document.getElementById('txList')?.getAttribute('aria-busy') === 'true'`, { message: 'the list to be dimmed while the search is on its way' });
  } finally { app.standIn.serve.delay = 0; }
  await app.idle();
  await page.waitFor(`document.getElementById('txList')?.getAttribute('aria-busy') !== 'true'`, { message: 'the searched list to be drawn' });
  assert.equal(app.standIn.requests.slice(before).length, 1, 'one request for the search');
  await page.fill('#txQ', '');
  await app.idle();
}));

test('budget: after a change the screen in front is drawn from the change\u2019s own answer: no second request for it, the header or the bell', attempt(() => app, async () => {
  const page = app.page;
  const month = TODAY.slice(0, 7);
  // What was asked for after the change `act` made, as [action, month].
  const after = async act => {
    await app.idle();
    const from = app.standIn.calls.length;
    await act();
    await app.idle();
    const calls = app.standIn.calls.slice(from);
    assert.equal(calls.filter(call => call.method === 'POST').length, 1, calls.map(call => call.action).join(', '));
    return calls.filter(call => call.method === 'GET').map(call => [call.action, call.body.month ?? '']);
  };
  const never = (asked, label, ...actions) => {
    for (const action of ['view_settings', 'view_attention', 'view_months', 'get_options', ...actions]) {
      assert.equal(asked.some(([name, of]) => name === action && (of === '' || of === month)), false, `${label}: ${action} came with the change and was asked for again (${JSON.stringify(asked)})`);
    }
  };
  // A new transaction, from the form: the list it goes back to came with the save.
  await app.newTransaction();
  await page.fill('#addAmount', '7.77');
  await page.click('#addPick');
  await page.locate('#addPickQ');
  await page.type('eating');
  await page.click('[data-pick="eating-out"]');
  await page.fill('#addDescription', 'E2E budget lunch');
  never(await after(async () => { await page.click('#addSave'); await app.toast('Saved'); }), 'a new transaction', 'view_transactions');
  await app.open('transactions');
  await app.says('#txRoot', 'E2E budget lunch');
  // An edit: back on the list, with the new amount, from the save's own answer.
  await page.click('.row.tap', 'E2E budget lunch');
  await page.click('[data-act="edit"]');
  await app.says('#view h1', 'Edit transaction');
  await page.waitFor('document.getElementById("addAmount")?.value === "7.77"');
  await page.fill('#addAmount', '8.88');
  never(await after(async () => { await page.click('#addSave'); await app.toast('Changes saved'); await app.says('#txRoot', '8.88'); }), 'an edit', 'view_transactions');
  // A delete, from the list.
  await page.click('.row.tap', 'E2E budget lunch');
  await page.click('[data-act="delete"]');
  never(await after(async () => { await page.click('[data-act="yes"]'); await app.toast('Deleted'); }), 'a delete', 'view_transactions');
  assert.equal((await app.text('#txRoot')).includes('E2E budget lunch'), false);
  await assertSound(page, 'Transactions, after the changes');
}));

test('budget: fifty redraws of the heaviest screens leave no listener and no element behind, and nothing runs on after Lock', attempt(() => app, async () => {
  const page = app.page;
  await page.send('Performance.enable');
  const counts = async () => {
    await page.send('HeapProfiler.collectGarbage');
    const { metrics } = await page.send('Performance.getMetrics');
    const of = name => metrics.find(metric => metric.name === name).value;
    return { nodes: of('Nodes'), listeners: of('JSEventListeners') };
  };
  // Asked for again and drawn again, as after a change. (What is asked for behind the screen is not waited for each time.)
  const redraw = async () => {
    await page.eval(`document.dispatchEvent(new CustomEvent('lg:reload'))`);
    await page.waitFor(`document.querySelector('#view[aria-busy="true"]') === null && document.getElementById('busyBar').classList.contains('hidden') && document.querySelector('#view h1') !== null`, { message: 'the screen to be drawn again' });
  };
  for (const key of ['transactions', 'insights', 'home']) {
    await app.open(key);
    // (Twice first: what the first redraws set up once is not a leak.)
    for (let n = 0; n < 2; n++) await redraw();
    await app.idle();
    const before = await counts();
    for (let n = 0; n < 50; n++) await redraw();
    await app.idle();
    const now = await counts();
    assert.ok(now.listeners <= before.listeners + 2, `${key}: ${before.listeners} listeners before fifty redraws, ${now.listeners} after`);
    assert.ok(now.nodes <= before.nodes * 1.1 + 20, `${key}: ${before.nodes} elements before fifty redraws, ${now.nodes} after`);
  }
  // Locked: nothing is asked for any more, by a timer or otherwise.
  await app.open('settings');
  await page.click('#lockNow');
  await page.locate('#pinInput');
  const from = app.standIn.requests.length;
  await page.eval(`new Promise(done => setTimeout(done, 700))`);
  assert.deepEqual(app.standIn.requests.slice(from).map(request => request.action).filter(action => action !== 'sign_out'), []);
}));
