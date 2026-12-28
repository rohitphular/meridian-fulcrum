// Offline, in a real browser with a real service worker (sw.js). The network
// is taken away for real: the stand-in drops every connection and the browser
// is told it is offline, so the page's files can only come from what the
// worker kept.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); });
after(() => app?.stop());

// The worker is in charge of the page and has kept every file the page named.
async function shellKept(page) {
  await page.waitFor('navigator.serviceWorker.controller !== null', { message: 'the service worker to take the page over' });
  return page.waitFor(`(async () => {
    const query = '?v=' + encodeURIComponent(LEDGER_VERSION);
    const wanted = ['./', 'config.js' + query, 'style/ledger.css' + query, 'style/ledger-additions.css' + query, 'style/ledger-system.css' + query, ...LEDGER_MODULES.map(file => file + query)].map(file => new URL(file, document.baseURI).href);
    const cache = await caches.open('ledger-shell-' + LEDGER_VERSION);
    const kept = (await cache.keys()).map(request => request.url);
    return wanted.every(url => kept.includes(url)) ? kept.length : null;
  })()`, { message: 'the worker to keep every file of the app' });
}

// Every address in Cache Storage, whatever cache it is in.
const everythingKept = page => page.eval(`(async () => {
  const urls = [];
  for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
  return urls;
})()`);

test('with no connection the app still opens, and the lock screen says it needs one', attempt(() => app, async () => {
  const page = app.page;
  await page.goto(app.standIn.pageUrl);
  await page.locate('#pinInput');
  assert.ok(await shellKept(page) > 30, 'the shell is kept after the first visit');
  assert.equal(await page.eval('document.getElementById("gateOffline").classList.contains("hidden")'), true);

  await app.setOffline(true);
  await app.says('#gateOffline', 'You are offline. Ledger needs a connection to unlock.');
  await page.reload();
  // The whole page came from the worker: the form is there, styled, and its script ran.
  await page.locate('#pinInput');
  await app.says('#gateOffline', 'You are offline. Ledger needs a connection to unlock.');
  assert.equal(await page.eval('document.getElementById("pinSubmitIco").querySelector("svg") !== null'), true, 'main.js ran from the kept copy');
  assert.equal(await page.eval('getComputedStyle(document.getElementById("pinOverlay")).borderRadius !== "0px"'), true, 'the stylesheet came from the kept copy');
  assert.equal(await page.eval('typeof window.CONFIG.SCRIPT_URL'), 'string');
  assert.ok(await page.eval('performance.getEntriesByType("navigation")[0].workerStart') > 0, 'the page itself was answered by the service worker');
  await assertSound(page, 'Lock screen, offline');

  // Trying to unlock says why it cannot, and keeps the code that was typed.
  await page.fill('#pinInput', '1234');
  await page.fill('#totpInput', '123456');
  await page.press('Enter');
  await app.says('#pinErrorBox', 'offline');
  assert.equal(await page.eval('document.getElementById("totpInput").value'), '123456');
  assert.equal(app.calls('verify').length, 0, 'nothing reached the backend');

  await app.setOffline(false);
  await page.waitFor('document.getElementById("gateOffline").classList.contains("hidden")', { message: 'the offline line to go' });
  await page.press('Enter');
  await app.settled();
  assert.equal(await page.eval('document.title'), 'Home \u00b7 Ledger');
}));

test('offline while signed in: a seen screen is remembered, a new transaction waits and is sent on reconnecting', attempt(() => app, async () => {
  const page = app.page;
  // Seen once while online.
  await app.open('transactions');
  await app.says('#txRoot', 'Corner Grocer');
  await app.newTransaction();
  await app.open('home');
  const created = app.calls('create_transaction').length;

  await app.setOffline(true);
  await app.open('transactions');
  await app.says('#txRoot', 'Corner Grocer');
  assert.match(await app.says('#staleNote', 'You are offline.'), /^Showing what was loaded at \d\d:\d\d\. You are offline\.$/);
  await assertSound(page, 'Transactions, remembered while offline');

  // A screen that was never seen has nothing to show, and says why. (Import, from Settings: since 0.52 every
  // screen of the navigation is asked for ahead of time, behind the first one, so each is remembered like one that was seen.)
  await page.click('#tabNav [data-section="settings"]');
  await page.click('#setNav [data-set="data"]');
  await page.click('#setImport [data-go]');
  await app.says('#view .msg.err', 'This device is offline. Check the connection and try again.');
  await assertSound(page, 'Import, never seen, offline');
  // And one asked for ahead of time is drawn from what is remembered, though it was never opened.
  await page.click('#tabNav [data-section="insights"]');
  await page.waitFor(`document.querySelector('#view h1') !== null && document.querySelector('#view .msg.err') === null`, { message: 'Insights to be drawn from what is remembered' });
  assert.match(await app.says('#staleNote', 'You are offline.'), /^Showing what was loaded at \d\d:\d\d\. You are offline\.$/);

  // A new transaction is kept on this device: the form stays, and says so (there is no row to show in the list yet).
  await app.newTransaction();
  await page.fill('#addAmount', '7.25');
  await page.fill('#addDescription', 'E2E offline coffee');
  await page.click('#addSave');
  await app.says('#addFlash', 'Saved on this device. It will be sent when you are back online.');
  assert.equal(await app.says('#outboxPill', '1'), '1 waiting to send');
  assert.equal(JSON.parse(await page.eval('localStorage.getItem("lg_outbox")')).length, 1);
  assert.equal(app.calls('create_transaction').length, created, 'nothing reached the backend');
  await assertSound(page, 'Add, with one waiting');

  // The list of what is waiting; Escape closes it and gives the pill the focus back.
  await page.click('#outboxPill');
  await page.waitFor('document.getElementById("outboxDialog").open');
  await app.says('#outboxDialog', 'E2E offline coffee');
  await assertSound(page, 'Waiting to send');
  await page.press('Escape');
  await page.waitFor('!document.getElementById("outboxDialog").open');
  assert.equal(await page.eval('document.activeElement.id'), 'outboxPill');

  // Back online: it is sent by itself and the pill goes.
  await app.setOffline(false);
  await app.toast('The waiting transaction was sent.');
  await page.waitFor('document.getElementById("outboxPill").hidden', { message: 'the pill to go' });
  assert.equal(await page.eval('localStorage.getItem("lg_outbox")'), null);
  assert.equal(app.calls('create_transaction').length, created + 1);
  assert.equal(app.calls('create_transaction').at(-1).body.description, 'E2E offline coffee');
  await app.open('transactions');
  await app.says('#txRoot', 'E2E offline coffee');
  assert.equal(await page.eval('document.getElementById("staleNote").classList.contains("hidden")'), true);
  await assertSound(page, 'Transactions, back online');
}));

test('the service worker kept only the app\'s own files: never an answer of the backend', attempt(() => app, async () => {
  const page = app.page;
  const kept = await everythingKept(page);
  const pageFolder = new URL('.', app.standIn.pageUrl).href;
  const shared = new URL('../_shared/', app.standIn.pageUrl).href;
  assert.ok(kept.length > 30);
  assert.deepEqual(kept.filter(url => url.includes('/exec')), [], 'no request to the backend is kept');
  assert.deepEqual(kept.filter(url => !url.startsWith(pageFolder) && !url.startsWith(shared)), [], 'only the page\'s own files are kept');
  assert.ok(app.standIn.calls.length > 10, 'and the backend was used all along');
  assert.deepEqual(await page.eval('caches.keys()'), [`ledger-shell-${await page.eval('LEDGER_VERSION')}`]);
}));
