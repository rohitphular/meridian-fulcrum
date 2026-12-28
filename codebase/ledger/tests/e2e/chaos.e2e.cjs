// Review round 4 (0.51): things going wrong, in a real browser. The stand-in
// loses an answer, sends Google's HTML page instead of JSON, or holds a sheet
// that was changed by hand; the browser blocks the app's storage, or its clock
// is hours out. Nothing is lost or saved twice, and each time the page says
// what happened and what to do.
'use strict';
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, attempt, assertSound } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());
afterEach(() => { app.standIn.serve.chaos = null; });
// The browser's own note of a request that was made to fail here is expected.
const expected = page => { page.errors.length = 0; };

const rows = name => {
  const sheet = app.standIn.runtime.sheets.find(entry => entry.name === name);
  const [headers, ...lines] = sheet.rows;
  return lines.map(line => Object.fromEntries(headers.map((header, i) => [header, line[i]])));
};
const live = description => rows('transactions').filter(row => row.description === description && row.deleted_at === '');
// A page of its own, with `source` run before anything of the app's.
async function pageWith(source) {
  const page = await app.newPage();
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source });
  return page;
}
const LOST = 'The server did not answer, so the app cannot tell whether this was saved. Look for it before you try again.';

test('a new transaction whose answer is lost waits, says so without calling the device offline, and is sent again by itself: one row', attempt(() => app, async () => {
  // The first wait before a retry (15 s, core/outbox.js) is shortened for this page; nothing else about it is changed.
  const page = await pageWith(`(() => { const real = window.setTimeout; window.setTimeout = (fn, ms, ...rest) => real(fn, ms === 15000 ? 250 : ms, ...rest); })();`);
  await app.signIn(page);
  await app.newTransaction(page);
  let lose = true;
  app.standIn.serve.chaos = (method, action) => (action === 'create_transaction' && lose ? 'lost' : null);
  await page.fill('#addAmount', '7.25');
  await page.fill('#addDescription', 'Chaos lost answer');
  await page.click('#addSave');
  const flash = await app.says('#addFlash', 'Saved on this device: the server did not answer.', page);
  assert.doesNotMatch(flash, /offline|back online/);
  expected(page);
  await assertSound(page, 'New transaction, kept after a lost answer');
  assert.equal(live('Chaos lost answer').length, 1, 'the server did save it');
  // The server answers again: nobody presses anything.
  lose = false;
  await page.waitFor('document.getElementById("outboxPill").hidden === true', { message: 'the waiting entry to be sent by itself' });
  await app.idle(page);
  assert.equal(live('Chaos lost answer').length, 1, 'sent again, saved once');
  assert.ok(app.calls('create_transaction').length >= 2);
  assert.equal(await page.eval('localStorage.getItem("lg_outbox")'), null);
}));

test('an edit whose answer is lost says nobody can tell; saving again explains that the first save went through, and shows it', attempt(() => app, async () => {
  const page = app.page;
  await app.open('transactions');
  await page.click('#txRoot .row', 'Corner Grocer');
  await page.click('[data-act="edit"]');
  await app.says('#view h1', 'Edit');
  await app.settled();
  let lose = true;
  app.standIn.serve.chaos = (method, action) => (action === 'update_transaction' && lose ? 'lost' : null);
  await page.fill('#addAmount', '61.40');
  await page.click('#addSave');
  await app.says('#addForm', LOST);
  assert.equal(await page.eval('document.getElementById("addAmount").value'), '61.40', 'what was typed is kept');
  lose = false;
  await app.idle();
  await page.click('#addSave');
  await app.says('#addForm', 'Your earlier save may have gone through after all: its answer was lost.');
  await app.settled();
  assert.doesNotMatch(await app.text('#addForm'), /changed somewhere else/);
  await page.waitFor('document.getElementById("addAmount") !== null && document.getElementById("addAmount").value === "61.40"', { message: 'the form to show what the server has' });
  assert.equal(app.calls('update_transaction').length, 2);
  expected(page);
  await assertSound(page, 'Edit after a lost answer');
  await page.click('#addCancel');
  await app.settled();
}));

test('a delete whose answer is lost does not say the server was not reached', attempt(() => app, async () => {
  const page = app.page;
  await app.open('transactions');
  app.standIn.serve.chaos = (method, action) => (action === 'delete_transaction' ? 'lost' : null);
  await page.click('#txRoot .row', 'Corner Grocer');
  await page.click('[data-act="delete"]');
  await page.click('[data-act="yes"]');
  const toast = await app.toast('cannot tell whether this was saved');
  assert.doesNotMatch(toast, /could not be reached/);
  app.standIn.serve.chaos = null;
  await app.idle();
  expected(page);
}));

test('a screen seen before stays when the server sends a page that is not an answer, and the notice does not call the device offline', attempt(() => app, async () => {
  const page = app.page;
  await app.open('goals');
  await app.open('accounts');
  const before = await app.text('#view');
  await app.open('goals');
  app.standIn.serve.chaos = method => (method === 'GET' ? 'html' : null);
  await page.click('#tabNav [data-section="accounts"]');
  const notice = await app.says('#staleNote', 'The server could not be reached just now.');
  assert.match(notice, /^Showing what was loaded at \d\d:\d\d\. The server could not be reached just now\.$/);
  await app.settled();
  assert.equal(await app.text('#view'), before, 'the screen keeps what it showed');
  expected(page);
  await assertSound(page, 'Accounts, shown from the last answer');
  app.standIn.serve.chaos = null;
  await app.open('goals');
  await app.open('accounts');
  assert.equal(await page.eval('document.getElementById("staleNote").classList.contains("hidden")'), true);
}));

test('offline with Settings never opened, Lock now is still there and locks', attempt(() => app, async () => {
  const page = app.page;
  await app.setOffline(true);
  await page.click('#tabNav [data-section="settings"]');
  // (Since 0.53 the connection is on About and the lock on Security; neither waits for the server.)
  // Whether the settings were fetched ahead before the connection went decides which screen this is: the sections
  // (Lock now under Security) or the failed screen (Lock now beside Try again). Lock now is there either way.
  await page.locate('#setNav, #lockNow');
  if (await page.eval('document.getElementById("setNav") !== null')) {
    await page.click('#setNav [data-set="about"]');
    await page.locate('#connectionRetry');
    await page.click('#setNav [data-set="security"]');
  }
  await page.locate('#lockNow');
  await page.click('#lockNow');
  await page.locate('#pinInput');
  assert.equal(await page.eval('document.getElementById("view").innerHTML'), '');
  await app.setOffline(false);
  expected(page);
  await app.unlock();
}));

test('a cell changed by hand in the sheet: no NaN anywhere, and the row is named under the bell and on Home, which leads to its screen', attempt(() => app, async () => {
  const page = app.page;
  const accounts = app.standIn.runtime.sheets.find(entry => entry.name === 'accounts');
  const at = accounts.rows[0].indexOf('ownership_percent');
  const was = accounts.rows[1][at];
  accounts.rows[1][at] = 'half';
  try {
    await page.reload();
    await app.settled();
    await app.open('home');
    const card = await app.says('#view .home-att', 'In the sheet, row 2 of the accounts tab has a share that is not a number');
    assert.match(card, /Correct it in the sheet\./);
    await assertSound(page, 'Home, with a damaged cell in the sheet');
    for (const key of ['accounts', 'insights', 'debts']) { await app.open(key); await assertSound(page, key + ', with a damaged cell in the sheet'); }
    await page.click('#attentionBell');
    await app.says('#attentionDialog', 'row 2 of the accounts tab');
    await page.click('#attentionDialog .att-row', 'row 2 of the accounts tab');
    await app.says('#view h1', 'Accounts');
    await app.settled();
  } finally {
    accounts.rows[1][at] = was;
  }
}));

test('a statement saved as UTF-16 is read as what it is; a file that is not text is refused with what to do', attempt(() => app, async () => {
  const page = app.page;
  const text = 'Date,Description,Amount\r\n10/12/2026,CHAOS CAFE,-4.20\r\n11/12/2026,CHAOS CAFE,-3.80\r\n';
  const utf16 = path.join(app.downloads, 'statement-utf16.csv');
  fs.writeFileSync(utf16, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
  const sheet = path.join(app.downloads, 'statement.xlsx');
  fs.writeFileSync(sheet, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, 0x08, 0x00, 0x00, 0x00, 0x21, 0x00, 0x01, 0x02, 0x03, 0x04]));
  const choose = async (file, after = false) => {
    await app.open('transactions');
    await app.action('[data-go="import"]');
    await app.says('#view h1', 'Import statement');
    // The heading is there before the answer (0.52): wait for the form itself, or for the way back to it.
    await page.waitFor('document.getElementById("impFile") !== null || document.querySelector(\'[data-act="reset"]\') !== null', { message: 'Import to be drawn' });
    if (await page.eval('document.getElementById("impFile") === null')) await page.click('[data-act="reset"]');
    await page.locate('#impFile');
    await page.setFiles('#impFile', [file]);
    // After a refusal the screen names the file it has read: the one before it is not sent again.
    if (after) await app.says('#impRoot', path.basename(file));
    await page.waitFor('document.getElementById("impPreview").disabled === false', { message: 'the file to be read' });
    await page.click('#impPreview');
  };
  await choose(sheet);
  await app.says('#impRoot', 'That file is not plain text');
  await assertSound(page, 'Import, a file that is not text');
  await choose(utf16, true);
  await page.locate('#impRoot .imp-row');
  await app.says('#impRoot .msg', '2 rows in this file');
  assert.match(await app.text('#impRoot'), /CHAOS CAFE/);
  await assertSound(page, 'Import preview of a UTF-16 file');
}));

test('a device whose clock is seven hours fast can sign in and stays signed in', attempt(() => app, async () => {
  const page = await pageWith(`(() => { const Shown = Date, off = 7 * 3600000; window.Date = class Date extends Shown {
    constructor(...args) { if (args.length === 0) super(Shown.now() + off); else super(...args); }
    static now() { return Shown.now() + off; } }; })();`);
  await app.signIn(page);
  assert.equal(await page.eval('document.getElementById("pinOverlay").classList.contains("hidden")'), true, 'the gate did not come back');
  await app.open('accounts', page);
  await app.says('#view h1', 'Accounts', page);
  assert.equal(await page.eval('document.getElementById("pinOverlay").classList.contains("hidden")'), true);
}));

test('with the browser blocking the app’s storage the app still opens, signs in and works', attempt(() => app, async () => {
  const page = await pageWith(`for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } });`);
  await page.goto(app.standIn.pageUrl);
  await page.locate('#pinInput');
  await app.unlock(page);
  assert.equal(await page.eval('document.querySelector(\'#tabNav [data-section="home"]\').getAttribute("aria-current")'), 'page');
  await app.open('accounts', page);
  await assertSound(page, 'Accounts, with storage blocked');
  // Coming back to the front does not lock it: the session is held for the page.
  await page.eval('document.dispatchEvent(new Event("visibilitychange"))');
  await app.open('goals', page);
  assert.equal(await page.eval('document.getElementById("pinOverlay").classList.contains("hidden")'), true);
}));

// Review round 5: the header's "Months did not load. Try again" used to stay after the screen itself had recovered.
test('the month list that failed while the app opened comes back by itself once the screen has loaded, and its retry button goes', attempt(() => app, async () => {
  const page = await app.newPage();
  await app.signIn(page);
  await app.open('home', page);
  app.standIn.serve.chaos = method => (method === 'GET' ? 'html' : null);
  await page.reload();
  await page.locate('#homeRetry');
  await page.waitFor(`document.getElementById('monthRetry').hidden === false && document.getElementById('monthSelect').hidden === true`, { message: 'the header to say the months did not load' });
  assert.equal(await app.text('#monthRetry', page), 'Months did not load. Try again');
  expected(page);
  // The server answers again, and only the screen's own Try again is pressed.
  app.standIn.serve.chaos = null;
  await page.click('#homeRetry');
  await page.waitFor(`document.getElementById('monthRetry').hidden === true && document.getElementById('monthSelect').hidden === false && document.getElementById('monthSelect').options.length > 0`, { message: 'the month list to come back without its own retry being pressed' });
  await app.settled(page);
  assert.equal(await page.eval(`document.querySelector('#homeRetry') === null`), true);
  expected(page);
  await assertSound(page, 'Home, after the month list came back');
}));
