// Debts, in a real browser (0.77): a debt is an account under Liabilities, and
// it is added and changed from here with the form of Accounts. The form stands
// under Debts, offers the kinds of debt alone, and Save, Cancel, Escape and
// Back all come back to Debts.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, openGroups, openMenu, reveal, PHONE, DESKTOP } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

const heading = () => app.page.eval(`document.querySelector('#view h1').textContent.trim()`);
const trail = () => app.page.eval(`[...document.querySelectorAll('#view .crumbs li')].map(n => n.textContent.trim())`);
const current = () => app.page.eval(`document.querySelector('#tabNav [aria-current="page"]').dataset.section`);
const LIST = '#debtList';
const rowOf = name => openMenu(app.page, LIST, name);   // its menu: the row itself says the rest (0.99)
const onDebts = async why => { await app.settled(); assert.deepEqual([await heading(), await current(), await app.page.eval(`document.getElementById('accForm') === null`)], ['Debts', 'debts', true], why); };

for (const [size, tag] of [[DESKTOP, 'desktop'], [PHONE, 'phone']]) {
  test(`a debt is added, changed and closed from Debts, on a ${tag}`, attempt(() => app, async () => {
    const page = app.page, name = `QA Card ${tag}`;
    await page.setViewport(size.width, size.height);
    await app.open('debts');
    await app.settled();
    await page.click('#debtAdd');
    await page.locate('#accForm');
    await app.settled();
    assert.deepEqual([await heading(), await trail(), await current()], ['New debt', ['Debts', 'New debt'], 'debts']);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('#aSub optgroup')].map(n => n.label)`), ['Liabilities']);
    assert.equal(await page.eval(`document.activeElement.id`), 'aName');
    assert.equal(await page.eval(`document.getElementById('accSave').textContent.trim()`), 'Add debt');
    await assertSound(page, `new debt, ${tag}`);
    // Refused, it stays with what was typed; a change of type keeps it too.
    await page.fill('#aOpen', '-120');
    await page.click('#accSave');
    await app.says('#accForm .msg', 'An account needs a name.');
    await page.choose('#aSub', 'personal-loan');
    assert.equal(await page.eval(`document.getElementById('aOpen').value`), '-120');
    await page.fill('#aName', name);
    await page.click('#accSave');
    await app.toast('Account added.');
    await onDebts('saved');
    await openGroups(page);
    await app.says(LIST, name);
    await page.click(LIST + ' .row.tap', name);
    await app.says(LIST + ' .row-facts', '\u00a3120.00');

    // Opened, its row offers Edit and Show Transactions.
    await rowOf(name);
    await app.settled();
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('#debtList .row-acts button')].map(n => n.textContent.trim())`).then(all => all.slice(-2)), ['Edit', 'Transactions']);
    await assertSound(page, `a debt opened, ${tag}`);
    await page.click('#debtList [data-act="edit"]');
    await page.locate('#accForm');
    assert.deepEqual([await heading(), await trail()], [`Edit ${name}`, ['Debts', name, `Edit ${name}`]]);
    await assertSound(page, `edit a debt, ${tag}`);
    await page.fill('#aName', name + ' two');
    await page.fill('#aOpen', '0');
    await page.click('#accSave');
    await app.toast('Changes saved.');
    await onDebts('changed');
    await reveal(page, LIST, name + ' two');

    // Its transactions.
    await rowOf(name + ' two');
    await page.click('#debtList [data-act="transactions"]');
    await app.settled();
    assert.equal(await heading(), 'Transactions');
    await app.says('#txRoot', name + ' two');

    // Nothing is owed on it: it can be closed.
    await app.open('debts');
    await app.settled();
    if (await page.eval(`document.querySelector('#debtList [data-act="edit"]') === null`)) await rowOf(name + ' two');
    await page.click('#debtList [data-act="edit"]');
    await page.click('#accClose');
    await app.says('#accForm .acc-ask', 'Close this account?');
    await page.click('#accCloseYes');
    await app.toast('is closed. Its history stays.');
    await onDebts('closed');
    assert.equal((await app.text('#debtRoot')).includes(name), false);
    await page.setViewport(DESKTOP.width, DESKTOP.height);
  }));
}

test('Cancel, Escape, Back and the trail all leave the form for Debts, and Accounts is as it was', attempt(() => app, async () => {
  const page = app.page;
  const ways = {
    Cancel: () => page.click('#accCancel'),
    Escape: () => page.press('Escape'),
    Back: () => page.eval('history.back()'),
    trail: () => page.click('#view .crumbs a[data-crumb="debts"]'),
  };
  for (const [way, leave] of Object.entries(ways)) {
    await app.open('home');
    await app.open('debts');
    await app.settled();
    await page.click('#debtAdd');
    await page.locate('#accForm');
    await app.settled();
    await leave();
    await page.waitFor(`document.getElementById('accForm') === null`, { message: `${way}: the form to go` });
    await onDebts(way);
    // One step back from there is the screen before Debts.
    await page.eval('history.back()');
    await page.waitFor(`document.querySelector('#tabNav [aria-current="page"]').dataset.section === 'home'`, { message: `${way}: Home before Debts` });
  }
  await app.open('accounts');
  await app.settled();
  assert.equal(await heading(), 'Accounts');
  // Left half typed for Accounts, it is an account's form there, of any type.
  await app.open('debts');
  await app.settled();
  await page.click('#debtAdd');
  await page.fill('#aName', 'Half typed');
  await app.open('accounts');
  await app.settled();
  assert.deepEqual([await heading(), await page.eval(`document.getElementById('aName').value`), await page.eval(`document.querySelectorAll('#aSub optgroup').length > 1`)], ['New account', 'Half typed', true]);
  await page.click('#accCancel');
  await app.settled();
  assert.equal(await heading(), 'Accounts');
  await app.open('debts');
  await onDebts('Debts again');
}));

test('an answer that is lost, or a list that has changed, keeps the form on Debts; the keyboard opens a row', attempt(() => app, async () => {
  const page = app.page;
  await app.open('debts');
  await app.settled();
  await page.eval(`document.querySelector('#debtList .row.tap').focus()`);
  await page.press('Enter');
  await app.settled();
  assert.deepEqual(await page.eval(`[document.activeElement.getAttribute('aria-expanded'), document.querySelectorAll('#debtList .row-facts').length]`), ['true', 1]);
  await openMenu(page, LIST);
  await page.click('#debtList [data-act="edit"]');
  await page.locate('#accForm');
  const id = await page.eval(`document.querySelector('#view .crumbs a[data-crumb^="debts:open:"]').dataset.crumb.split(':')[2]`);
  await page.fill('#aInst', 'Typed here');
  // Asked for again with the form open, as after a sign-in or a refused save.
  await page.eval(`document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }))`);
  await app.settled();
  assert.deepEqual([await current(), await page.eval(`document.getElementById('aInst').value`)], ['debts', 'Typed here']);
  // Its name in the trail goes back to its row, marked; no menu opens by itself (0.89).
  await page.click('#view .crumbs a[data-crumb^="debts:open:"]');
  await onDebts('its name');
  assert.equal(await page.eval(`document.querySelector('#debtList .row.tap.open').dataset.open`), id);
  await page.press('Escape');
  await app.settled();
  assert.equal(await page.eval(`document.querySelectorAll('#debtList .row-acts').length`), 0);
}));
