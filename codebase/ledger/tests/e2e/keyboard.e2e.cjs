// The app with a keyboard and nothing else, in a real browser against the
// stand-in: every step here is a key press (Tab, Enter, Escape, letters and
// digits). The mouse is never used after sign-in.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, PHONE, DESKTOP } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

const focused = () => app.page.eval(`(() => { const n = document.activeElement; return n === null ? '' : n.id !== '' ? '#' + n.id : n.tagName.toLowerCase() + [...n.attributes].filter(a => a.name.startsWith('data-')).map(a => '[' + a.name + '="' + a.value + '"]').join(''); })()`);

// Presses Tab until the element in focus matches the selector.
async function tabTo(selector, { shift = false, most = 80 } = {}) {
  const page = app.page;
  const trail = [];
  for (let presses = 0; presses < most; presses++) {
    await page.press('Tab', { shift });
    if (await page.eval(`document.activeElement !== null && document.activeElement.matches(${JSON.stringify(selector)})`)) {
      // What has the focus can be seen: it is in the window and has a focus ring or is a field.
      assert.equal(await page.eval(`(() => { const r = document.activeElement.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight; })()`), true, `${selector} is on screen when it has the focus`);
      return;
    }
    trail.push(await focused());
  }
  throw new Error(`Tab never reached ${selector} in ${most} presses: ${trail.join(' → ')}`);
}

test('Tab from the top reaches the skip link, and the skip link goes to the main region', attempt(() => app, async () => {
  const page = app.page;
  await page.reload();
  await app.settled();
  await page.press('Tab');
  assert.equal(await focused(), '#skipLink');
  assert.equal(await page.eval(`(() => { const r = document.getElementById('skipLink').getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.width > 40 && r.height > 20; })()`), true, 'the skip link is on screen while it has the focus');
  await page.press('Enter');
  assert.equal(await focused(), '#view');
  assert.equal(await page.eval('location.hash'), '', 'the address stays as it is');
  // The next Tab is inside the main region, not back in the navigation.
  await page.press('Tab');
  assert.equal(await page.eval('document.getElementById("view").contains(document.activeElement)'), true);
}));

test('a transaction is added with the keyboard only', attempt(() => app, async () => {
  const page = app.page;
  await page.reload();
  await app.settled();
  // The form is opened from Transactions: its New transaction button (0.39).
  await tabTo('#tabNav [data-section="transactions"]');
  await page.press('Enter');
  await app.settled();
  await tabTo('#txRoot .ph-acts > button.primary');
  assert.equal(await page.eval('document.activeElement.textContent.trim()'), 'New transaction');
  await page.press('Enter');
  await app.says('#view h1', 'New transaction');
  await app.settled();
  assert.equal(await page.eval('document.title'), 'New transaction \u00b7 Transactions \u00b7 Ledger');
  assert.equal(await page.eval('document.querySelector(\'#tabNav [data-section="transactions"]\').getAttribute("aria-current")'), 'page', 'Transactions is still the current section');
  // The form opens ready to type the amount.
  await page.waitFor('document.activeElement?.id === "addAmount"', { message: 'the amount field to have the focus' });
  await page.type('9.99');
  await tabTo('#addPick');
  await page.press('Enter');
  await page.waitFor('document.activeElement?.id === "addPickQ"', { message: 'the picker to open with its search field in focus' });
  await page.type('coffee');
  await tabTo('[data-pick="coffee-snacks"]');
  await page.press('Enter');
  await app.says('#addPick', 'Coffee & snacks');
  assert.equal(await focused(), '#addPick', 'the focus goes back to the button that opened the picker');
  // The description is behind "More details" (1.1): a press opens it, and Tab goes on into it.
  await tabTo('#addMore > summary');
  await page.press('Enter');
  await tabTo('#addDescription');
  await page.type('E2E keys only');
  // Save and add another: the entry is saved and the form stays, with the keyboard in the amount for the next one.
  await tabTo('#addSaveMore');
  await page.press('Enter');
  await app.says('#addFlash', 'Saved');
  await page.waitFor('document.activeElement?.id === "addAmount" && document.activeElement.value === ""', { message: 'the amount field to be empty and in focus for the next entry' });
  const sent = app.calls('create_transaction').at(-1).body;
  assert.equal(sent.from_amount, '9.99');
  assert.equal(sent.subcategory_key, 'coffee-snacks');
  assert.equal(sent.description, 'E2E keys only');
  assert.deepEqual(page.errors, []);
}));

test('Escape closes what is open and gives the focus back to what opened it', attempt(() => app, async () => {
  const page = app.page;

  // The picker of the add form.
  await tabTo('#addPick', { shift: true });
  await page.press('Enter');
  await page.waitFor('document.activeElement?.id === "addPickQ"');
  await page.press('Escape');
  await page.waitFor('document.getElementById("addPickQ") === null', { message: 'the picker to close' });
  assert.equal(await focused(), '#addPick');

  // The list under the bell (a dialog).
  await tabTo('#attentionBell', { shift: true });
  await page.press('Enter');
  await page.waitFor('document.getElementById("attentionDialog").open');
  assert.equal(await page.eval('document.getElementById("attentionDialog").contains(document.activeElement)'), true, 'the focus is inside the dialog');
  await page.press('Escape');
  await page.waitFor('!document.getElementById("attentionDialog").open');
  assert.equal(await focused(), '#attentionBell');

  // A form opened from a list: the new-account form.
  await tabTo('#tabNav [data-section="accounts"]');
  await page.press('Enter');
  await app.settled();
  await tabTo('#accAdd');
  await page.press('Enter');
  await page.locate('#accCancel');
  await page.press('Escape');
  await page.waitFor('document.getElementById("accCancel") === null', { message: 'the form to close' });
  assert.equal(await focused(), '#accAdd');

  // On a phone: the More sheet.
  await page.setViewport(PHONE.width, PHONE.height);
  await tabTo('#moreToggle');
  await page.press('Enter');
  await page.waitFor('!document.getElementById("moreSheet").hidden');
  assert.equal(await page.eval('document.getElementById("moreGrid").contains(document.activeElement)'), true, 'the focus is inside the sheet');
  assert.equal(await page.eval('document.querySelector("#appShell > .main").inert'), true, 'the page behind the sheet cannot be reached');
  await assertSound(page, 'More sheet, opened with the keyboard', { heading: false });
  // Tab goes round the sheet and the dock under it and reaches nothing else:
  // not the page behind, and not the skip link, whose target cannot be reached.
  for (let i = 0; i < 20; i++) {
    await page.press('Tab');
    const where = await focused();
    assert.equal(await page.eval('document.getElementById("moreSheet").contains(document.activeElement) || document.activeElement === document.body || document.getElementById("dock").contains(document.activeElement)'), true, `Tab ${i + 1} left the sheet and the dock for ${where}`);
  }
  await page.press('Escape');
  await page.waitFor('document.getElementById("moreSheet").hidden');
  assert.equal(await focused(), '#moreToggle');
  assert.equal(await page.eval('document.querySelector("#appShell > .main").inert'), false);
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  assert.deepEqual(page.errors, []);
}));
