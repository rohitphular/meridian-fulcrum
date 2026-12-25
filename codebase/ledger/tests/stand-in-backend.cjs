// The stand-in server (support/stand-in-server.cjs) that the end-to-end tests
// and `make ledger-stand-in` run: it starts on the sample sheet, serves the
// page with its own config, answers the backend's actions, lets in only its
// own PIN and code, and listens on this computer only. No browser is needed.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startStandIn, PIN, CODE, STAND_IN_URL, PAGE_PATH } = require('./support/stand-in-server.cjs');

const CLOCK = { now: Date.parse('2026-12-15T10:00:00Z') };
let standIn;
before(async () => { standIn = await startStandIn({ clock: CLOCK }); });
after(() => standIn?.close());

const post = body => fetch(`${standIn.url}/exec`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) }).then(response => response.json());
const get = params => fetch(`${standIn.url}/exec?${new URLSearchParams(params)}`).then(response => response.json());

test('it listens on 127.0.0.1 only, on a free port, and serves the page', async () => {
  assert.match(standIn.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(standIn.pageUrl, standIn.url + PAGE_PATH);
  const page = await fetch(standIn.pageUrl);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.equal(await page.text(), fs.readFileSync(path.join(__dirname, '../app/index.html'), 'utf8'), 'the page is the file in the repository, unchanged');
  assert.equal((await fetch(`${standIn.url}/codebase/ledger/_shared/utils.js`)).status, 200);
  assert.equal((await fetch(`${standIn.url}/`, { redirect: 'manual' })).headers.get('location'), PAGE_PATH);
});

test('nothing but the page\'s two folders is served', async () => {
  for (const address of ['/Makefile', '/codebase/ledger/../../Makefile', '/codebase/ledger/%2e%2e/%2e%2e/Makefile', '/codebase/ledger/app/..%2f..%2f..%2fMakefile', '/codebase/ledger/app/%2e%2e/api/app-config.gs',
    '/codebase/expense-tracker/app/index.html', '/codebase/ledger/README.md', '/codebase/ledger/api/app-config.gs', '/codebase/ledger/cicd/envs.json', '/codebase/ledger/.dev-key', '/codebase/ledger/tests/support/stand-in-server.cjs']) {
    const response = await fetch(standIn.url + address);
    assert.equal(response.status, 404, address);
  }
});

test('config.js is the stand-in\'s own: no real backend address, no local job, and requests go to /exec here', async () => {
  const real = fs.readFileSync(path.join(__dirname, '../app/config.js'), 'utf8');
  const served = await (await fetch(`${standIn.pageUrl}config.js?v=1`)).text();
  assert.notEqual(served, real);
  assert.ok(!served.includes('script.google.com'), 'the real backend is not named');
  assert.ok(!served.includes('8003'), 'the local job is not named');
  assert.ok(served.includes(JSON.stringify(STAND_IN_URL)));
  assert.match(STAND_IN_URL, /^https:\/\/[a-z-]+\.invalid\/exec$/, 'an address that can never exist (.invalid)');
  assert.match(served, /IS_LOCAL: false, LOCAL_API_URL: ''/);
  // Run as the page would: a request for the stand-in address goes to /exec on the page's own origin.
  const asked = [];
  const window = { fetch: (url, init) => { asked.push([url, init]); return 'sent'; } };
  new Function('window', 'location', served)(window, { origin: 'http://127.0.0.1:1' });
  assert.equal(window.fetch(`${STAND_IN_URL}?action=ping`, { method: 'GET' }), 'sent');
  window.fetch('https://ipapi.co/json/');
  assert.deepEqual(asked, [['http://127.0.0.1:1/exec?action=ping', { method: 'GET' }], ['https://ipapi.co/json/', undefined]]);
});

test('only the stand-in\'s own PIN and code sign in, and the session is the backend\'s own', async () => {
  for (const wrong of [{ pin: '0000', totp: CODE }, { pin: PIN, totp: '000000' }, {}]) {
    const refused = await post({ action: 'verify', ...wrong });
    assert.deepEqual([refused.ok, refused.error], [false, 'auth']);
  }
  assert.equal((await get({ action: 'view_home' })).error, 'auth', 'nothing is answered without a session');
  const signedIn = await post({ action: 'verify', pin: PIN, totp: CODE });
  assert.equal(signedIn.ok, true);
  const token = signedIn.data.token;
  assert.equal((await get({ action: 'view_home', token })).data.month, '2026-12');
  // Signing out ends it, as on the real backend.
  assert.equal((await post({ action: 'sign_out', token })).ok, true);
  assert.equal((await get({ action: 'view_home', token })).error, 'auth');
  // The calls are written down for the tests, a sign-in without what was typed.
  assert.deepEqual(standIn.calls.filter(call => call.action === 'verify').map(call => call.body), [null, null, null, null]);
  assert.ok(!JSON.stringify(standIn.calls).includes(`"pin"`));
});

test('the sample sheet is taken whole by the backend, on any day of a month', async () => {
  assert.deepEqual(Object.keys(standIn.ids), ['current', 'saver', 'rupee', 'card', 'loan', 'flat']);
  const token = (await post({ action: 'verify', pin: PIN, totp: CODE })).data.token;
  const home = (await get({ action: 'view_home', token })).data;
  assert.equal(home.tiles.find(tile => tile.key === 'income').text, '£2,500');
  assert.equal(home.tiles.find(tile => tile.key === 'spending').text, '£1,022');
  // The salary and the rent are in the sheet already, to the penny and on their days: only the loan repayment is news (0.42; three before).
  assert.equal((await get({ action: 'view_attention', token })).data.count, 1);
  // The seed throws if the backend refuses any of it: the first and the last day of a month, and a leap day.
  for (const day of ['2026-12-01T00:30:00Z', '2027-01-31T23:00:00Z', '2028-02-29T12:00:00Z', '2027-03-01T12:00:00Z']) {
    const other = await startStandIn({ clock: { now: Date.parse(day) } });
    try {
      const session = await fetch(`${other.url}/exec`, { method: 'POST', body: JSON.stringify({ action: 'verify', pin: PIN, totp: CODE }) }).then(response => response.json());
      const view = await fetch(`${other.url}/exec?action=view_home&token=${session.data.token}`).then(response => response.json());
      assert.equal(view.ok, true, day);
      assert.equal(view.data.tiles.find(tile => tile.key === 'income').text, '£2,500', day);
    } finally { await other.close(); }
  }
});

test('a network that has gone, and a newer version of the page, can be played', async () => {
  standIn.serve.version = '9.99';
  try {
    const afresh = await (await fetch(standIn.pageUrl, { headers: { Pragma: 'no-cache' } })).text();
    assert.match(afresh, /var LEDGER_VERSION = '9\.99';/);
    assert.doesNotMatch(await (await fetch(standIn.pageUrl)).text(), /9\.99/, 'an ordinary request for the page gets the page as it is');
  } finally { standIn.serve.version = null; }
  standIn.serve.down = true;
  try { await assert.rejects(fetch(standIn.pageUrl)); }
  finally { standIn.serve.down = false; }
  assert.equal((await fetch(standIn.pageUrl)).status, 200);
});
