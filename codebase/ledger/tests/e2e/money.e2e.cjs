// Reconciling an account, goals, and what needs attention, end to end in a
// real browser against the stand-in.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, PHONE, DESKTOP } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

const bellCount = () => app.page.eval('Number(document.getElementById("attentionBell").textContent.trim())');

test('reconcile: a statement that disagrees, then one that agrees, and what Accounts says after', attempt(() => app, async () => {
  const page = app.page;
  await app.open('accounts');
  assert.doesNotMatch(await app.text('#accRoot'), /Reconciled to/);
  await page.click('#accRoot .row.tap', 'Everyday Current');
  await page.click('[data-act="reconcile"]');
  await app.says('#view h1', 'Reconcile');
  await app.says('#recForm', 'Not reconciled yet.');
  assert.equal(await page.eval('document.getElementById("recDate").value'), '2026-11-30', 'the form starts on the end of last month');

  // The statement says more than Ledger does: the difference, and nothing to save.
  await page.fill('#recBalance', '8000');
  await page.press('Enter');
  const off = await app.says('#recResult', 'lower than the statement');
  assert.match(off, /Ledger is £1,050\.00 lower than the statement on 30 Nov 2026/);
  assert.match(off, /Difference \u2212£1,050\.00/);
  assert.equal(await page.eval('document.getElementById("recSave")'), null, 'a statement that disagrees cannot be recorded');
  assert.ok(await page.eval('document.querySelectorAll("#view .rec-list .row").length') > 10, 'the transactions to compare are listed');
  await assertSound(page, 'Reconcile, statement disagrees');
  await page.setViewport(PHONE.width, PHONE.height);
  await assertSound(page, 'Reconcile, statement disagrees, phone');
  await page.setViewport(DESKTOP.width, DESKTOP.height);

  // The statement agrees: it is recorded.
  await page.fill('#recBalance', '6950.00');
  await page.click('#recCheck');
  await page.locate('#recSave');
  assert.equal(await page.eval('document.querySelector("#recResult .msg").classList.contains("ok")'), true);
  await assertSound(page, 'Reconcile, statement agrees');
  await page.click('#recSave');
  await app.says('#view .msg.ok', 'Everyday Current is reconciled to 30 Nov 2026 at £6,950.00.');
  const saved = app.calls('save_reconciliation').at(-1).body;
  assert.equal(saved.statement_balance, '6950.00');
  assert.equal(saved.statement_date, '2026-11-30');

  await page.click('[data-go="accounts"]');
  await app.says('#accRoot', 'Reconciled to 30 Nov');
  const row = await page.eval(`[...document.querySelectorAll('#accRoot .row.tap')].find(r => r.textContent.includes('Everyday Current')).innerText.replace(/\\s+/g, ' ')`);
  assert.match(row, /Everyday Current .*Reconciled to 30 Nov/);
  await assertSound(page, 'Accounts after reconciling');
}));

test('goals and what needs attention: a new goal reaches Home and the bell', attempt(() => app, async () => {
  const page = app.page;
  await app.open('alerts');
  const home = await app.says('#alertsRoot', 'Overdue');
  // Since 0.42 the salary and the rent of the sample month are recorded by their own transactions, so only the loan payment is left.
  assert.match(home, /Car Loan payment £120 was due 28 days ago and is not confirmed\./);
  assert.doesNotMatch(home, /Rent £900/);
  await app.open('home');
  assert.equal(await page.eval('document.querySelector("#view .home-goals")'), null, 'no Goals card before there is a goal');
  const before = await bellCount();
  assert.equal(before, 1);
  assert.equal(await page.eval('document.getElementById("attentionBell").getAttribute("aria-label")'), '1 thing needs attention');

  // A goal the account has already passed: it is reached at once.
  await app.open('goals');
  await app.says('#goalRoot', 'No goals yet.');
  await page.click('#goalAdd');
  await page.fill('#goalName', 'E2E rainy day');
  await page.choose('#goalAccount', 'Rainy Day Saver (GBP)');
  await page.fill('#goal-target_amount', '600');
  await assertSound(page, 'Goals, form filled');
  await page.click('#goalSave');
  await app.says('#goalRoot', 'E2E rainy day');
  assert.equal(await page.eval('document.getElementById("goalForm")'), null, 'the form closes after the save');
  assert.equal(app.calls('create_goal').at(-1).body.target_amount, '600');
  await assertSound(page, 'Goals with one goal');

  // The bell counts it, Home shows it among its cards, and the bell's drawer opens it.
  await page.waitFor(`Number(document.getElementById('attentionBell').textContent.trim()) === ${before + 1}`, { message: 'the bell to count the goal' });
  await app.open('home');
  await app.says('#view .home-goals', 'E2E rainy day');
  assert.match(await app.text('#view .home-goals'), /£700 of £600/);
  await assertSound(page, 'Home with a goal');
  for (const size of [PHONE, DESKTOP]) {
    await page.setViewport(size.width, size.height);
    await page.click('#attentionBell');
    await page.waitFor('document.getElementById("attentionDialog").open');
    await app.says('#attentionDialog', 'E2E rainy day is reached. Close the goal when you are ready.');
    assert.equal(await page.eval('document.querySelectorAll("#attentionDialog .att-row").length'), before + 1);
    await assertSound(page, `Alerts drawer at ${size.width}px`);
    if (size === PHONE) await page.click('#attentionDialog [data-act="close"]');
  }
  await page.click('#attentionDialog .att-row', 'E2E rainy day');
  await page.waitFor('document.querySelector(\'[data-section="goals"][aria-current="page"]\') !== null && !document.getElementById("attentionDialog").open', { message: 'the goal to be opened from the list' });
  await app.says('#goalRoot', 'E2E rainy day');
}));
