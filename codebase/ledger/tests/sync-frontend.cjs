// Task 15, browser side: the app knows whether it was opened on this machine
// (Local) or anywhere else (Phone), says so in the header badge, and Settings
// draws the sync card from what the two servers send. Sync now exists only in
// Local, and only when the local job answers.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

function settings() {
  const runtime = gasRuntime({ clock: { now: Date.parse('2026-11-19T12:00:00Z') } });
  runtime.post({ action: 'seed_lookups' });
  return { status: 'ok', data: runtime.get({ action: 'view_settings' }).data, message: '', editing: null };
}
const job = (more = {}) => ({ status: 'ok', data: { rows: [{ label: 'In Postgres', text: '57' }, { label: 'Waiting to sync', text: '2 transactions' }, { label: 'Last synced', text: 'Tue 22 Dec 2026, 10:04' }], tables: [], sync: { running: false, steps: [], message: '' } }, message: '', running: false, steps: [], ...more });
const idle = { status: 'idle', data: null, message: '', running: false, steps: [] };
const config = hostname => { const context = { window: {}, location: { hostname } }; vm.runInNewContext(read('app/config.js'), context); return context.window.CONFIG; };

test('config.js gives the local job\u2019s address only when the page is opened on this machine', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    assert.deepEqual([config(host).IS_LOCAL, config(host).LOCAL_API_URL], [true, 'http://127.0.0.1:8003'], host);
  }
  for (const host of ['rohitphular.github.io', 'example.com', '192.168.1.20', 'localhost.evil.example']) {
    assert.deepEqual([config(host).IS_LOCAL, config(host).LOCAL_API_URL], [false, ''], host);
  }
  assert.match(config('localhost').SCRIPT_URL, /^https:\/\/script\.google\.com\//);
  // The same address the job listens on.
  assert.match(read('jobs/core/config.py'), /API_HOST = "127\.0\.0\.1"\nAPI_PORT = 8003/);
});

test('the local calls go to the local job only in Local, carry the session only on Sync now, and never raise the loader', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  let busy = 0;
  try {
    LedgerAPI.onBusy(() => { busy++; }, () => {});
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };

    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec', IS_LOCAL: false, LOCAL_API_URL: '' };
    for (const call of [LedgerAPI.localStatus, LedgerAPI.localSync, LedgerAPI.localMonths]) assert.equal((await call()).error, 'local_unavailable');
    // An address is never used unless the page itself is local, and never one that is not this machine.
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec', IS_LOCAL: false, LOCAL_API_URL: 'http://127.0.0.1:8003' };
    assert.equal((await LedgerAPI.localStatus()).error, 'local_unavailable');
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec', IS_LOCAL: true, LOCAL_API_URL: 'https://elsewhere.example' };
    assert.equal((await LedgerAPI.localSync()).error, 'local_unavailable');
    assert.equal(seen.length, 0);

    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec', IS_LOCAL: true, LOCAL_API_URL: 'http://127.0.0.1:8003' };
    await LedgerAPI.localStatus();
    assert.deepEqual([seen.at(-1).url, seen.at(-1).options.method, seen.at(-1).options.body], ['http://127.0.0.1:8003/status', 'GET', undefined]);
    await LedgerAPI.localMonths();
    assert.deepEqual([seen.at(-1).url, seen.at(-1).options.method], ['http://127.0.0.1:8003/months', 'GET']);
    await LedgerAPI.localSync();
    assert.deepEqual([seen.at(-1).url, seen.at(-1).options.method, seen.at(-1).options.headers['Content-Type']], ['http://127.0.0.1:8003/sync', 'POST', 'text/plain']);
    assert.deepEqual(JSON.parse(seen.at(-1).options.body), { token: 'tok' });
    assert.equal(seen.filter(call => call.url.includes('tok')).length, 0);
    assert.equal(busy, 0);

    // The job is not running: a plain failure the screen can act on.
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    assert.equal((await LedgerAPI.localStatus()).error, 'connection_error');
    // No session: Sync now is not sent at all.
    LedgerAPI.setSession(null);
    seen.length = 0;
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    assert.equal((await LedgerAPI.localSync()).error, 'auth');
    assert.equal(seen.length, 0);
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
    LedgerAPI.onBusy(() => {}, () => {});
    delete globalThis.CONFIG;
  }
});

test('the header badge says Local or Online (the server\u2019s word for anywhere else, 0.43) in the server\u2019s word, then the display currency', async () => {
  const { badgeText } = await load('app/core/header.js');
  const { runMode } = await load('app/core/utils.js');
  const data = settings().data;
  assert.equal(badgeText(data, 'local'), 'Local \u00b7 GBP');
  assert.equal(badgeText(data, 'phone'), 'Online \u00b7 GBP');
  // An older server that sends no sync card: the currency alone, as before.
  assert.equal(badgeText({ header: data.header }, 'local'), 'GBP');
  try {
    globalThis.CONFIG = { IS_LOCAL: true };
    assert.equal(runMode(), 'local');
    globalThis.CONFIG = { IS_LOCAL: false };
    assert.equal(runMode(), 'phone');
    delete globalThis.CONFIG;
    assert.equal(runMode(), 'phone');
  } finally { delete globalThis.CONFIG; }
  assert.match(read('app/core/header.js'), /badgeText\(state\.settings\.data, runMode\(\)\)/);
});

test('on a phone the card shows the sheet\u2019s figure and a sentence that sync runs from your machine, and no Sync now', async () => {
  const { syncCard } = await load('app/sections/settings.js');
  const html = syncCard(settings(), idle, 'phone');
  // The facts first; where the app runs, what the first sync will do and where it is run from are behind the card's disclosure (0.46).
  assert.equal(text(html), 'Sync Running as Online Sheet holds from The start: nothing has left it yet Transactions in the sheet 0 Frozen Nothing yet Reports None yet. All-time figures appear after the first sync. About this Opened from GitHub Pages. Reads and writes the sheet only: the current month and the three before it. The first sync that finds history before 1 Aug 2026 moves it out of the sheet: it stays in Postgres, and each account keeps its balance. Sync runs from your machine: open the app there and press Sync now.');
  assert.match(html, /<details class="how"><summary>About this<\/summary>/);
  assert.equal(html.includes('<button'), false);
  assert.equal(html.includes('id="syncNow"'), false);
  // Even if a local answer were somehow in state, a phone never draws it.
  const stray = syncCard(settings(), job({ steps: [{ key: 'pull', name: 'Pull', status: 'done', text: 'x' }] }), 'phone');
  assert.equal(stray.includes('In Postgres') || stray.includes('<button') || stray.includes('Pull'), false);
});

test('in Local the card adds the job\u2019s figures and Sync now once the job has answered', async () => {
  const { syncCard } = await load('app/sections/settings.js');
  const s = settings();
  assert.match(text(syncCard(s, idle, 'local')), /Running as Local Sheet holds from The start: nothing has left it yet Transactions in the sheet 0 Frozen Nothing yet Reports None yet\. All-time figures appear after the first sync\. The first sync .* keeps its balance\. Looking for the local job\u2026 About this Opened on your machine\. Entries still go to the sheet; any month can be read from Postgres; Sync now copies the sheet there and keeps the sheet to its window\.$/);
  assert.equal(syncCard(s, idle, 'local').includes('<button'), false);
  const html = syncCard(s, job(), 'local');
  assert.match(text(html), /^Sync Running as Local Sheet holds from The start: nothing has left it yet Transactions in the sheet 0 Frozen Nothing yet Reports None yet\. All-time figures appear after the first sync\. In Postgres 57 Waiting to sync 2 transactions Last synced Tue 22 Dec 2026, 10:04 The first sync .* keeps its balance\. Sync now About this Opened on your machine\. Entries still go to the sheet; any month can be read from Postgres; Sync now copies the sheet there and keeps the sheet to its window\.$/);   // what the next sync will do stays beside the button that does it
  assert.match(html, /<button type="button" class="primary" id="syncNow">/);
  assert.equal(html.includes('disabled'), false);
});

test('while a sync runs the button is off and each step shows as the job reports it; a failed step is red and later steps are not run', async () => {
  const { syncCard } = await load('app/sections/settings.js');
  const s = settings();
  const running = syncCard(s, job({ running: true, steps: [{ key: 'pull', name: 'Pull', status: 'done', text: '3 changed rows copied to Postgres (2 transactions)' }, { key: 'verify', name: 'Verify', status: 'running', text: 'Running\u2026' }] }), 'local');
  assert.match(running, /id="syncNow" disabled>/);
  assert.match(text(running), /Syncing\u2026 Pull 3 changed rows copied to Postgres \(2 transactions\) Verify Running\u2026 About this Opened on your machine\. Entries still go to the sheet; any month can be read from Postgres; Sync now copies the sheet there and keeps the sheet to its window\.$/);
  assert.match(running, /<tr data-step="done"><td>Pull<\/td><td><div class="sync-res pos">/);

  const failed = syncCard(s, job({ steps: [{ key: 'pull', name: 'Pull', status: 'failed', text: 'transactions row 4: from_amount is not an amount' }, { key: 'verify', name: 'Verify', status: 'not_run', text: 'Not run' }] }), 'local');
  assert.match(failed, /<tr data-step="failed"><td>Pull<\/td><td><div class="sync-res neg">/);
  assert.match(failed, /<tr data-step="not_run"><td>Verify<\/td><td><div class="sync-res mut"><span>Not run<\/span>/);
  assert.match(failed, /id="syncNow">/);
  // A status this build does not know is drawn muted, with the job's words.
  assert.match(syncCard(s, job({ steps: [{ key: 'rates', name: 'Rates', status: 'skipped', text: 'Nothing missing' }] }), 'local'), /<div class="sync-res mut"><span>Nothing missing<\/span>/);
});

test('when the local job does not answer the card says sync is unavailable and offers Try again; a refusal shows the job\u2019s own sentence', async () => {
  const { syncCard } = await load('app/sections/settings.js');
  const s = settings();
  const down = syncCard(s, { ...idle, status: 'unavailable' }, 'local');
  assert.match(text(down), /Transactions in the sheet 0 Frozen Nothing yet Reports None yet\. All-time figures appear after the first sync\. The first sync .* keeps its balance\. Sync is unavailable: the local job is not answering\. Start it with make serve in codebase\/ledger\/jobs, then try again\. Try again About this Opened on your machine\. Entries still go to the sheet; any month can be read from Postgres; Sync now copies the sheet there and keeps the sheet to its window\.$/);
  assert.equal(down.includes('id="syncNow"'), false);
  assert.match(down, /id="syncRetry"/);
  const refused = syncCard(s, { ...idle, status: 'failed', message: 'Postgres could not be reached. Start it, check its settings, then try again.' }, 'local');
  assert.match(text(refused), /Postgres could not be reached\. Start it, check its settings, then try again\. Try again About this Opened on your machine\. Entries still go to the sheet; any month can be read from Postgres; Sync now copies the sheet there and keeps the sheet to its window\.$/);
  assert.equal(refused.includes('id="syncNow"'), false);
});

test('everything the servers send is escaped, and nothing is drawn until view_settings has a readable sync card', async () => {
  const { syncCard, syncReadable, localStatusReadable } = await load('app/sections/settings.js');
  const s = settings();
  s.data.sync.rows[0].text = '<img src=x>';
  s.data.sync.modes.local.text = '<b>bold</b>';
  const html = syncCard(s, job({ data: { rows: [{ label: '<i>x</i>', text: '<script>1</script>' }], tables: [], sync: { running: false, steps: [] } }, steps: [{ key: 'pull', name: '<u>Pull</u>', status: '"><x', text: '<img onerror=1>' }] }), 'local');
  for (const raw of ['<img', '<b>', '<i>', '<script', '<u>', '"><x']) assert.equal(html.includes(raw), false, raw);
  assert.equal(syncCard({ status: 'loading', data: null }, idle, 'local'), '');
  assert.equal(syncCard({ status: 'ok', data: { sync: { modes: {} } } }, idle, 'local'), '');
  assert.equal(syncCard({ status: 'ok', data: {} }, idle, 'phone'), '');
  assert.equal(syncReadable(settings().data.sync), true);
  assert.equal(localStatusReadable(job().data), true);
  for (const bad of [null, {}, { rows: [] }, { rows: [], sync: {} }, { rows: 'x', sync: { steps: [] } }]) assert.equal(localStatusReadable(bad), false);
});

test('Settings holds no words, figures or step list of its own, asks the local job only in Local, and keeps a run across a reload', () => {
  const source = sectionSource('settings');
  // Comments may name them; the code may not.
  const code = source.split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
  for (const word of ['Sync now', 'Running as', 'In Postgres', 'Waiting to sync', 'Last synced', 'Pull', 'Verify', 'GitHub', '8003', 'fetch(']) assert.equal(code.includes(word), false, word);
  assert.match(source, /if \(runMode\(\) === 'local' && state\.sync\.status === 'idle'\) _loadSync\(\);/);
  assert.match(source, /if \(state\.sync\.running \|\| state\.sync\.status !== 'ok'\) return;/);
  const main = read('app/main.js');
  assert.match(main, /state\.sync = \{ \.\.\.state\.sync, status: 'idle', data: null, message: '' \};/);
  // Only api.js talks to the network, the local job included.
  for (const file of fs.readdirSync(path.join(ROOT, 'app/sections'))) assert.equal(read('app/sections/' + file).includes('LOCAL_API_URL'), false, file);
  assert.match((read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css')), /\.sync-res\.pos span\{color:var\(--ink\)\}/);
});

test('the two icons the card uses exist, and the section list is unchanged', async () => {
  const { hasIcon } = await load('_shared/icons.js');
  const { SECTIONS } = await load('app/sections/sections.js');
  const modes = settings().data.sync.modes;
  for (const name of [modes.phone.icon, modes.local.icon, 'sync', 'check', 'alert']) assert.equal(hasIcon(name), true, name);
  assert.deepEqual(SECTIONS.map(section => section.key), ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'recurring', 'goals', 'insights', 'payees', 'beneficiaries', 'categories', 'settings']);
});
