// Accounts, end to end in a real browser against the stand-in: an account that
// is closed does not vanish. It is listed under Closed accounts, folded, in no
// total and on no form, and can be opened again. And an account that cannot be
// closed says why before anything is asked.
//
//   LEDGER_E2E_SHOTS=/some/folder   also saves a picture of each step, on a
//                                   desktop and on a phone
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, attempt, openMenu, assertSound, PHONE, DESKTOP } = require('./support/harness.cjs');

const SHOTS = process.env.LEDGER_E2E_SHOTS ?? '';
const NAME = 'QA Zero';

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

// The page is never wider than the room the window gives it (without the scrollbar).
const fits = page => page.eval('document.documentElement.scrollWidth <= document.documentElement.clientWidth');

// Looks the screen over on a desktop and on a phone, and saves a picture of each when asked to.
async function look(page, label, name) {
  for (const [size, tag] of [[DESKTOP, '1280'], [PHONE, '375']]) {
    await page.setViewport(size.width, size.height);
    await app.idle(page);
    await assertSound(page, `${label}, ${tag}`);
    assert.equal(await fits(page), true, `${label}, ${tag}: the page is wider than the window`);
    if (SHOTS !== '') { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot(path.join(SHOTS, `${name}-${tag}.png`)); }
  }
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.idle(page);
}

// The names the forms offer, as the backend lists them.
const offered = () => app.standIn.runtime.ctx.accountOptions_().map(account => account.name);
const netWorth = () => app.text('#accRoot .acc-strip');
const inFold = selector => app.page.eval(`document.querySelector(${JSON.stringify('#accClosed ' + selector)}) !== null`);

test('a closed account is listed under Closed accounts, out of the totals and the forms, and Reopen brings it back', attempt(() => app, async () => {
  const page = app.page;
  await app.open('accounts');
  assert.equal(await page.eval('document.getElementById("accClosed") === null'), true, 'nothing is closed yet: no fold');
  const totals = await netWorth();

  // A new account with nothing in it.
  await page.click('#accAdd');
  await page.fill('#aName', NAME);
  await page.click('#accSave');
  await app.toast('Account added.');
  await app.settled();
  await app.says('#accRoot .cols', NAME);
  assert.ok(offered().includes(NAME));

  // Edit → Close: it is empty, so the question is asked, and Yes closes it.
  await openMenu(page, '#accRoot .cols', NAME);
  await page.click('#accRoot .row-acts [data-act="edit"]');
  await page.locate('#accForm');
  assert.equal(await page.eval('document.getElementById("accClose").disabled'), false);
  await page.click('#accClose');
  await app.says('#accForm .acc-ask', 'Close this account? Its history stays, and it can be reopened.');
  await page.click('#accCloseYes');
  await app.toast(`${NAME} is closed. Its history stays.`);
  await app.settled();

  // It has not vanished: a fold under the groups says there is one, shut until asked for.
  await page.locate('#accClosed');
  await app.says('#accClosed summary', 'Closed accounts 1');
  assert.equal(await page.eval('document.getElementById("accClosed").open'), false);
  assert.equal((await app.text('#accRoot .cols')).includes(NAME), false, 'not among the open accounts');
  assert.equal(await netWorth(), totals, 'the totals are what they were');
  assert.equal(offered().includes(NAME), false, 'not on any form');
  await look(page, 'Accounts with the fold shut', 'accounts-closed-shut');

  // Opened, it lists the account with its last line; the row opens to Reopen.
  await page.click('#accClosed summary');
  await app.says('#accClosed', 'Closed accounts are left out of net worth');
  await app.says('#accClosed .row', NAME);
  assert.match(await app.text('#accClosed .row .m'), /^Current \u00b7 closed \d{1,2} \w{3} \d{4}$/);
  assert.equal(await inFold('[data-act="reopen"]'), false);
  await page.click('#accClosed .row.tap');
  await page.locate('#accClosed [data-act="reopen"]');
  assert.equal(await page.eval('document.querySelector("#accClosed .row.tap").getAttribute("aria-expanded")'), 'true');
  await look(page, 'Closed accounts, a row opened', 'accounts-closed-open');
  // Drawn again for another size, the fold is still open.
  assert.equal(await page.eval('document.getElementById("accClosed").open'), true);

  // The keyboard: the row is a button, and Reopen is the next stop after it.
  await page.eval('document.querySelector("#accClosed .row.tap").focus()');
  if (await page.eval('document.querySelector("#accClosed .row-acts") === null')) await page.press('Enter');
  await page.press('Tab');
  assert.equal(await page.eval('document.activeElement.dataset.act'), 'reopen');

  await page.click('#accClosed [data-act="reopen"]');
  await app.toast(`${NAME} is open again.`);
  await app.settled();
  await app.says('#accRoot .cols', NAME);
  assert.equal(await page.eval('document.getElementById("accClosed") === null'), true, 'nothing is closed any more: the fold has gone');
  assert.equal(await netWorth(), totals);
  assert.ok(offered().includes(NAME));
  assert.deepEqual([app.calls('close_account').length, app.calls('reopen_account').length], [1, 1]);
  await look(page, 'Accounts after reopening', 'accounts-reopened');
}));

test('an account with a balance says why it cannot be closed, with Close switched off: the question is never asked', attempt(() => app, async () => {
  const page = app.page;
  await app.open('accounts');
  const closes = app.calls('close_account').length;
  await openMenu(page, '#accRoot .cols', 'Everyday Current');
  await page.click('#accRoot .row-acts [data-act="edit"]');
  await page.locate('#accForm');
  assert.equal(await page.eval('document.getElementById("accClose").disabled'), true);
  await app.says('#accCloseWhy', 'Everyday Current still has a balance of');
  await app.says('#accCloseWhy', 'Bring it to zero before closing.');
  assert.equal(await page.eval('document.getElementById("accClose").getAttribute("aria-describedby")'), 'accCloseWhy');
  assert.equal(await page.eval('document.querySelector("#accForm .acc-ask") === null'), true);
  await look(page, 'Edit an account that cannot be closed', 'accounts-not-closable');
  assert.equal(app.calls('close_account').length, closes);
  await page.click('#accCancel');
}));

test('new terms from a day on: the form asks since when, and says what was in force before', attempt(() => app, async () => {
  const page = app.page;
  const sets = () => app.standIn.runtime.ctx.termsHistory_()[app.standIn.runtime.ctx.readAccounts_().find(row => row.name === 'Sample Card').id];
  const edit = async () => {
    await openMenu(page, '#accRoot .cols', 'Sample Card');
    await page.click('#accRoot .row-acts [data-act="edit"]');
    await page.locate('#accForm');
  };
  const since = day => page.eval(`(() => { const field = document.getElementById('t_changed_on'); field.value = ${JSON.stringify(day)}; field.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await app.open('accounts');
  await edit();
  await app.says('#accForm', 'Leave empty to correct what was entered.');
  // A day ahead is refused in words, with what was typed still there.
  await page.fill('#t_interest_rate', '26.9');
  await since('2030-01-01');
  await page.click('#accSave');
  await app.says('#accForm', 'New terms cannot start in the future.');
  assert.equal(await page.eval(`document.getElementById('t_interest_rate').value`), '26.9');
  const today = app.standIn.runtime.ctx.todayText_();
  await since(today);
  await page.click('#accSave');
  await page.waitFor(`document.getElementById('accForm') === null`, { message: 'the form to close' });
  await app.settled(page);
  assert.equal(JSON.stringify(sets().map(row => [row.interest_rate, row.valid_until])), JSON.stringify([[24.9, today], [26.9, '']]));
  await edit();
  assert.equal(await page.eval(`document.getElementById('t_interest_rate').value`), '26.9');
  assert.equal(await page.eval(`document.getElementById('t_changed_on').value`), '');
  await app.says('#accForm .acc-terms', 'interest rate 24.9%.');
  await look(page, 'Edit an account whose terms changed', 'accounts-terms-changed');
  await page.click('#accCancel');
}));
