// Every screen of the app, in a real browser: signed in to the stand-in, each
// section and form is opened at phone and desktop size, in light and in dark,
// and looked over (harness.cjs, lookOver): one visible h1, nothing wider than
// the window, no control under 44px, no "undefined", "NaN" or "[object" on
// screen, no error in the console, and a tab title that names the section.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, PHONE, DESKTOP, EXPECTED_OUTSIDE } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

// The sections, as the page's own navigation lists them: [{ key, label }].
const sections = () => app.page.eval(`[...document.querySelectorAll('#tabNav [data-section]')].map(b => ({ key: b.dataset.section, label: b.title }))`);

async function everyScreen(size, dark) {
  const page = app.page;
  const look = (label, options) => assertSound(page, `${label} at ${size.width}px, ${dark ? 'dark' : 'light'}`, options);
  await page.setViewport(size.width, size.height);
  await page.setMedia({ dark });
  // The theme is chosen as the page loads; the session is still this tab's.
  await page.reload();
  await app.settled();
  assert.equal(await page.eval('document.documentElement.getAttribute("data-theme")'), dark ? 'dark' : 'light');

  const list = await sections();
  assert.ok(list.length >= 12, `the navigation lists every section (${list.length})`);
  for (const [index, { key, label }] of list.entries()) {
    await app.open(key);
    assert.equal(await page.eval('document.title'), `${label} \u00b7 Ledger`, `the tab is named after ${key}`);
    // Said once to a screen reader when another section opens (the first is the one the app opened on).
    if (index > 0) assert.equal(await page.eval('document.getElementById("announcer").textContent'), label, `${key} is announced`);
    await look(key);
  }

  // The screens and forms that are opened from a section.
  await app.open('transactions');
  await app.action('[data-export="export"]');
  await page.locate('[data-scope="list"]');
  await look('Transactions, export open');
  await page.click('#txExportCancel');
  await page.click('[data-mode="select"]');
  await page.locate('label.tx-pick');
  await look('Transactions, selecting');
  await page.click('[data-sel="done"]');
  await app.action('[data-view="deleted"]');
  await app.says('#view h1', 'Recently deleted');
  await app.settled();
  await look('Recently deleted');
  await page.click('#txDeletedBack');
  await app.action('[data-go="import"]');
  await app.says('#view h1', 'Import statement');
  await app.settled();
  assert.equal(await page.eval('document.title'), 'Import statement \u00b7 Ledger');
  await look('Import statement');

  await app.open('accounts');
  await page.click('#accAdd');
  await page.locate('#accCancel');
  await look('Accounts, new account form');
  await page.click('#accCancel');
  await page.click('#accRoot .row.tap');
  await page.click('[data-act="reconcile"]');
  await app.says('#view h1', 'Reconcile');
  await app.settled();
  assert.equal(await page.eval('document.title'), 'Reconcile \u00b7 Ledger');
  await look('Reconcile');

  await app.open('goals');
  await page.click('#goalAdd');
  await page.locate('#goalForm');
  await look('Goals, new goal form');
  await page.click('#goalCancel');

  await app.open('home');
  await page.click('#attentionBell');
  await page.waitFor('document.getElementById("attentionDialog").open');
  await look('Needs attention list');
  await page.click('#attentionDialog [data-act="close"]');

  if (await page.eval('document.getElementById("moreToggle")?.getBoundingClientRect().width > 0')) {
    await page.click('#moreToggle');
    await page.waitFor('!document.getElementById("moreSheet").hidden');
    await look('More sheet', { heading: false });
    await page.press('Escape');
    await page.waitFor('document.getElementById("moreSheet").hidden');
  }
}

test('signed in without the fonts or the address lookup, and nothing else was asked of the outside', attempt(() => app, async () => {
  const page = app.page;
  const asked = [...new Set(page.outside)];
  // Both were asked for and refused (no host name resolves in this browser), and the app is in front all the same.
  assert.ok(asked.includes('ipapi.co'), 'sign-in asked for the address lookup');
  assert.ok(asked.includes('fonts.googleapis.com'), 'the page asked for its fonts');
  assert.deepEqual(asked.filter(host => !EXPECTED_OUTSIDE.includes(host)), []);
  assert.equal(await page.eval('document.title'), 'Home \u00b7 Ledger');
  assert.equal(app.calls('verify').length, 1);
  await assertSound(page, 'Home after sign-in');
}));

test('no outside host can be reached from this browser at all', attempt(() => app, async () => {
  const page = app.page;
  const before = page.outside.length;
  for (const url of ['https://script.google.com/macros/s/none/exec', 'https://example.org/', 'http://localhost:8003/status']) {
    assert.equal(await page.eval(`fetch(${JSON.stringify(url)}, { mode: 'no-cors' }).then(() => 'answered', () => 'refused')`), 'refused', url);
  }
  // Each attempt was written down (that is how a test fails for one); these three were the test's own.
  assert.deepEqual(page.outside.slice(before), ['script.google.com', 'example.org', 'localhost:8003']);
  page.outside.length = before;
}));

test('the checks themselves find what they are for', attempt(() => app, async () => {
  const page = app.page;
  await app.open('home');
  await page.eval(`(() => {
    const box = document.createElement('div');
    box.id = 'e2eBad';
    box.innerHTML = '<h1>Second heading</h1><button type="button" style="min-height:0;height:20px;width:20px;padding:0">x</button><p>Total: NaN and undefined</p><div style="width:2000px;height:1px"></div>';
    document.getElementById('view').appendChild(box);
    console.error('e2e: a console error');
  })()`);
  await assert.rejects(assertSound(page, 'A broken screen'), error => {
    for (const expected of ['2 visible h1', 'wider than the window', 'control under 44px: button "x" is 20x20', '"NaN" is on screen', '"undefined" is on screen', 'console.error: e2e: a console error']) {
      assert.ok(error.message.includes(expected), `${expected} is reported in:\n${error.message}`);
    }
    return true;
  });
  await page.eval('document.getElementById("e2eBad").remove()');
  page.errors.length = 0;
  await assertSound(page, 'Home, put right again');
}));

test('with reduced motion asked for, nothing animates', attempt(() => app, async () => {
  const page = app.page;
  const moving = () => page.eval(`[getComputedStyle(document.querySelector('#tabNav button')).transitionDuration, getComputedStyle(document.documentElement).scrollBehavior]`);
  assert.deepEqual(await moving(), ['0.15s, 0.15s', 'auto']);
  await page.setMedia({ reducedMotion: true });
  assert.equal(await page.eval('matchMedia("(prefers-reduced-motion: reduce)").matches'), true);
  assert.deepEqual(await moving(), ['0s', 'auto']);
  await page.setMedia({});
}));

test('every screen, desktop, light', attempt(() => app, () => everyScreen(DESKTOP, false)));
test('every screen, desktop, dark', attempt(() => app, () => everyScreen(DESKTOP, true)));
test('every screen, phone, light', attempt(() => app, () => everyScreen(PHONE, false)));
test('every screen, phone, dark', attempt(() => app, () => everyScreen(PHONE, true)));

test('the lock screen, phone and desktop', attempt(() => app, async () => {
  const page = await app.newPage(PHONE);
  await page.goto(app.standIn.pageUrl);
  await page.locate('#pinInput');
  assert.equal(await page.eval('document.title'), 'Ledger');
  await assertSound(page, 'Lock screen at 375px');
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await assertSound(page, 'Lock screen at 1280px');
  // A wrong PIN is refused by the stand-in, and said on the gate.
  await page.fill('#pinInput', '0000');
  await page.fill('#totpInput', '123456');
  await page.press('Enter');
  await app.says('#pinErrorBox', 'not right', page);
  assert.equal(await page.eval('sessionStorage.getItem("lg_session")'), null);
  await assertSound(page, 'Lock screen with a refusal');
}));
