// The session, the "new version" banner and the app's own error reports, end
// to end in a real browser against the stand-in.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, until } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

const session = page => page.eval('JSON.parse(sessionStorage.getItem("lg_session"))');
// What the backend answers a read made with `token`.
const ask = token => fetch(`${app.standIn.url}/exec?action=view_home&token=${encodeURIComponent(token)}`).then(response => response.json());
// Words that are only on screen when figures are: an account, a payee, an amount.
const FIGURES = ['Everyday Current', 'Corner Grocer', 'Example Works', '£'];

test('Lock now takes every figure out of the page and ends the session on the server', attempt(() => app, async () => {
  const page = app.page;
  await app.open('accounts');
  await app.open('transactions');
  await app.says('#txRoot', 'Corner Grocer');
  const { token } = await session(page);
  assert.equal((await ask(token)).ok, true);

  await app.openSettings('security');
  await page.click('#lockNow');
  await page.locate('#pinInput');
  await until(() => app.calls('sign_out').length === 1 || null, { message: 'the server to be told' });
  assert.equal(await page.eval('document.getElementById("view").innerHTML'), '');
  const html = await page.eval('document.documentElement.outerHTML');
  for (const words of FIGURES) assert.ok(!html.includes(words), `"${words}" is nowhere in the page after locking`);
  assert.equal(await page.eval('document.title'), 'Ledger');
  assert.equal(await page.eval('sessionStorage.getItem("lg_session")'), null);
  assert.equal(await page.eval('document.getElementById("attentionBell").hidden'), true);
  assert.equal(await page.eval('document.getElementById("pinErrorBox").classList.contains("hidden")'), true, 'the server was told, so the gate has nothing to add');
  // The session is over on the server too: its token opens nothing.
  const refused = await ask(token);
  assert.equal(refused.ok, false);
  assert.equal(refused.error, 'auth');
  await assertSound(page, 'Lock screen after Lock now');

  // Unlocking again is a new session, on the section the app was left on.
  await app.unlock();
  assert.notEqual((await session(page)).token, token);
  assert.match(await page.eval('document.title'), /(^|\u00b7 )Settings \u00b7 Ledger$/);   // Settings, on the section it was left on (0.55)
}));

test('opened anew the app is on Home, whatever it was left on (0.65)', attempt(() => app, async () => {
  const page = app.page;
  await app.open('payees');
  await page.reload();
  await page.waitFor(`document.querySelector('[data-section="home"][aria-current="page"]') !== null`, { message: 'Home after a reload' });
  await app.settled();
}));

test('a second tab has no session of its own, and locking one tab leaves the other signed in', attempt(() => app, async () => {
  const first = app.page;
  const second = await app.newPage();
  await second.goto(app.standIn.pageUrl);
  await second.locate('#pinInput');
  assert.equal(await second.eval('sessionStorage.getItem("lg_session")'), null);
  assert.equal(await second.eval('document.getElementById("view").innerHTML'), '');
  const html = await second.eval('document.documentElement.outerHTML');
  for (const words of FIGURES) assert.ok(!html.includes(words), `"${words}" is not in the second tab`);
  assert.equal(await second.eval('localStorage.getItem("lg_session")'), null, 'the session is never in storage that tabs share');

  // The first tab is still signed in and still works.
  await app.open('home', first);
  await app.says('#view', 'Net worth', first);

  // Signed in on both: each has its own session, and locking one leaves the other.
  await app.unlock(second);
  const tokens = [(await session(first)).token, (await session(second)).token];
  assert.notEqual(tokens[0], tokens[1]);
  await app.openSettings('security', first);
  await first.click('#lockNow');
  await first.locate('#pinInput');
  await app.open('accounts', second);
  await app.says('#accRoot', 'Everyday Current', second);
  assert.equal((await ask(tokens[0])).error, 'auth');
  assert.equal((await ask(tokens[1])).ok, true);
  await assertSound(second, 'Accounts in the second tab');
  await second.close();
  app.pages.splice(app.pages.indexOf(second), 1);
  await app.unlock(first);
}));

test('a newer version: a banner while signed in, a quiet reload at the lock screen, never a loop', attempt(() => app, async () => {
  const page = app.page;
  const version = await page.eval('LEDGER_VERSION');
  app.standIn.serve.version = '9.99';
  try {
    // Signed in: the page is not reloaded under the user; a banner offers it.
    await page.reload();
    await app.settled();
    await app.says('#versionBanner', 'A new version of Ledger is ready.');
    assert.equal(await page.eval('sessionStorage.getItem("lg_page_version")'), null);
    await assertSound(page, 'Home with the new-version banner');
    await page.eval('window.__before = true');
    await page.click('#versionReload');
    await page.waitFor('window.__before === undefined && document.readyState === "complete"', { message: 'the page to load again' });
    await app.settled();
    assert.equal(await page.eval('sessionStorage.getItem("lg_page_version")'), '9.99');
    // Still signed in, and the banner does not come back for the same version.
    assert.notEqual(await session(page), null);
    await until(async () => (await page.eval('performance.getEntriesByType("resource").some(entry => entry.name === location.href)')) || null, { message: 'the page to have asked for itself afresh' });
    assert.equal(await page.eval('document.getElementById("versionBanner").classList.contains("hidden")'), true);
    assert.equal(await page.eval('LEDGER_VERSION'), version);

    // At the lock screen with nothing typed: it loads again by itself, once.
    const fresh = await app.newPage();
    await fresh.goto(app.standIn.pageUrl);
    await fresh.waitFor('sessionStorage.getItem("lg_page_version") === "9.99" && document.readyState === "complete" && document.getElementById("pinInput") !== null', { message: 'the lock screen to load again by itself' });
    await fresh.locate('#pinInput');
    assert.equal(await fresh.eval('performance.getEntriesByType("navigation")[0].type'), 'reload');
    assert.equal(await fresh.eval('document.getElementById("versionBanner").classList.contains("hidden")'), true);
    await assertSound(fresh, 'Lock screen after the quiet reload');
    await fresh.close();
    app.pages.splice(app.pages.indexOf(fresh), 1);
  } finally {
    app.standIn.serve.version = null;
  }
}));

test('an error in the page is reported to the server scrubbed, and listed under Settings after a reload', attempt(() => app, async () => {
  const page = app.page;
  await app.open('transactions');
  await app.says('#txRoot', 'Corner Grocer');
  assert.equal(app.calls('log_client_error').length, 0);
  assert.deepEqual(page.errors, []);

  // Something throws where nothing catches it, with a payee and an amount in its words.
  await page.eval(`setTimeout(() => { throw new Error('E2E boom while reading "Corner Grocer" for 1234.56'); }, 0)`);
  await until(() => app.calls('log_client_error').length === 1 || null, { message: 'the report to reach the server' });
  const report = app.calls('log_client_error')[0].body;
  assert.equal(report.message, 'Error: E2E boom while reading "[text]" for [n]');
  assert.ok(!JSON.stringify({ ...report, token: '' }).includes('Corner Grocer'));
  assert.ok(!JSON.stringify({ ...report, token: '' }).includes('1234'));
  assert.equal(report.kind, 'error');
  assert.equal(report.section, 'transactions');
  assert.equal(report.version, await page.eval('LEDGER_VERSION'));
  assert.equal(report.viewport, '1280x800');
  assert.equal(report.agent, `${process.platform === 'darwin' ? 'Mac' : 'Linux'} Chrome`);
  assert.doesNotMatch(report.stack, /127\.0\.0\.1|http:/);

  // The screen says it could not be shown, and offers to try again.
  await app.says('#view', 'Try again');
  // The console has the error the test threw and the app's own line about the screen, and nothing else.
  assert.equal(page.errors.length, 2, page.errors.join('\n'));
  assert.ok(page.errors.some(line => /^uncaught: Error: E2E boom/.test(line)));
  assert.ok(page.errors.includes('console.error: failSection: section=transactions'));
  page.errors.length = 0;
  await assertSound(page, 'Transactions after an error');

  // After a reload the owner finds it under Settings → App problems.
  await page.reload();
  await app.settled();
  await app.openSettings('about');
  const card = await app.says('#probCard', 'E2E boom');
  assert.match(card, /Error: E2E boom while reading "\[text\]" for \[n\]/);
  assert.doesNotMatch(card, /Corner Grocer|1234/);
  await assertSound(page, 'Settings with an app problem');

  // Clear asks first, then empties the list.
  await page.click('#probClear');
  await page.click('#probYes');
  await page.waitFor('document.querySelector("#probCard .prob-list") === null', { message: 'the list to be cleared' });
  assert.equal(app.calls('clear_client_errors').length, 1);
}));
