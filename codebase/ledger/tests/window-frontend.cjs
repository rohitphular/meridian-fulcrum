// Task 16, browser side: in Local the month picker also lists the months the
// sheet no longer holds, Home and Transactions read those from the local job
// and are read-only, the screens that work on the sheet show the
// held-in-Postgres card, and the Sync card says where the window starts and
// what the next sync will do. Every word is a server's.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionFiles, sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));
// A file without its comments: what it can put on the screen.
const code = file => read(file).replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

function settings() {
  const runtime = gasRuntime({ clock: { now: Date.parse('2026-11-19T12:00:00Z') } });
  runtime.post({ action: 'seed_lookups' });
  return { status: 'ok', data: runtime.get({ action: 'view_settings' }).data, message: '', editing: null };
}
const SHEET = { current: '2026-11', months: [{ month: '2026-11', label: 'November 2026', short_label: 'Nov 2026' }, { month: '2026-08', label: 'August 2026', short_label: 'Aug 2026' }] };
const JULY = { month: '2026-07', label: 'July 2026 (Postgres)', short_label: 'Jul 2026 \u00b7 PG' };

test('the two older-month calls go to the local job only in Local, as GETs with the month and the filter, and never raise the loader', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  let busy = 0;
  try {
    LedgerAPI.onBusy(() => { busy++; }, () => {});
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec', IS_LOCAL: false, LOCAL_API_URL: '' };
    assert.equal((await LedgerAPI.localHome('2026-07')).error, 'local_unavailable');
    assert.equal((await LedgerAPI.localTransactions('2026-07')).error, 'local_unavailable');
    assert.equal(seen.length, 0);
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec', IS_LOCAL: true, LOCAL_API_URL: 'http://127.0.0.1:8003' };
    await LedgerAPI.localHome('2026-07');
    assert.deepEqual([seen.at(-1).url, seen.at(-1).options.method, seen.at(-1).options.body], ['http://127.0.0.1:8003/view/home?month=2026-07', 'GET', undefined]);
    await LedgerAPI.localTransactions('2026-07', { kind: 'spending', q: 'corner shop', subcategory_key: '', beneficiary: '' });
    assert.equal(seen.at(-1).url, 'http://127.0.0.1:8003/view/transactions?month=2026-07&kind=spending&q=corner+shop');
    // The session is not sent: the local job asks for none to read.
    assert.equal(seen.filter(call => call.url.includes('tok') || call.options.body !== undefined).length, 0);
    assert.equal(busy, 0);
  } finally { globalThis.fetch = realFetch; delete globalThis.CONFIG; LedgerAPI.setSession(null); }
});

test('the picker lists the sheet\u2019s months, then the older ones as the local job names them; an answer it cannot read adds nothing', async () => {
  const { withOlder, monthStep } = await load('app/core/months.js');
  const merged = withOlder(SHEET, { ok: true, data: { months: ['2026-11', '2026-08', '2026-07'], cutoff: '2026-08-01', older: [JULY] } });
  assert.deepEqual(merged.months.map(option => [option.month, option.label, option.short_label, option.older === true]), [
    ['2026-11', 'November 2026', 'Nov 2026', false], ['2026-08', 'August 2026', 'Aug 2026', false], ['2026-07', 'July 2026 (Postgres)', 'Jul 2026 \u00b7 PG', true]]);
  assert.equal(merged.current, '2026-11');
  // Previous from August lands on July; there is nothing before it.
  assert.equal(monthStep(merged.months, '2026-08', -1), '2026-07');
  assert.equal(monthStep(merged.months, '2026-07', -1), null);
  // A month the sheet still lists is never doubled, and never marked older.
  assert.equal(withOlder(SHEET, { ok: true, data: { older: [{ ...JULY, month: '2026-08' }] } }).months.length, 2);
  for (const answer of [null, undefined, { ok: false, error: 'connection_error' }, { ok: true, data: null }, { ok: true, data: { older: 'x' } }, { ok: true, data: { older: [null, { month: '2026-07' }, { month: 7, label: 'x', short_label: 'y' }] } }]) {
    assert.deepEqual(withOlder(SHEET, answer).months, SHEET.months);
  }
  const source = read('app/core/months.js');
  // A phone never asks the local job, and the picker holds no month name or mark of its own.
  assert.match(source, /runMode\(\) === 'local' \? LedgerAPI\.localMonths\(\) : Promise\.resolve\(null\)/);
  for (const word of ['Postgres', 'PG', 'January', 'Jul']) assert.equal(code('app/core/months.js').includes(word), false, word);
});

test('a month\u2019s answer says for itself that it is read-only: only the local job\u2019s answers do', async () => {
  const { heldText } = await load('app/core/months.js');
  assert.equal(heldText({ held: { read_only: true, text: 'Read-only: frozen history, held in Postgres only.' } }), 'Read-only: frozen history, held in Postgres only.');
  for (const data of [null, {}, { held: null }, { held: { read_only: false, text: 'x' } }, { held: { read_only: true } }, { held: 'yes' }]) assert.equal(heldText(data), '');
});

test('Home and Transactions read an older month from the local job, and Transactions offers no Edit or Delete for it', () => {
  const home = read('app/sections/home.js'), list = sectionSource('transactions');
  assert.match(home, /isOlder\(\) \? await LedgerAPI\.localHome\(state\.month\) : await LedgerAPI\.viewHome\(state\.month \?\? ''\)/);
  assert.match(list, /isOlder\(\) && t\.span !== 'all' \? await LedgerAPI\.localTransactions\(state\.month, listFilter\(t\)\) : await LedgerAPI\.viewTransactions\(state\.month \?\? '', listFilter\(t\), quiet\)/);
  // The actions of an open row: the sentence, in place of the two buttons.
  assert.match(list, /function _actions\(row\) \{\n[^\n]*\n[^\n]*\n  const held = heldText\(state\.transactions\.data\);\n  if \(held !== ''\) return `<span class="tx-ask">\$\{esc\(held\)\}<\/span>\$\{links\}`;/);
  assert.match(list, /insertAdjacentHTML\('beforeend', ` <b class="held-note">\$\{esc\(held\)\}<\/b>`\)/);
  // Neither offers a new transaction for a month that cannot take one: Transactions draws the buttons the answer
  // lists and no other (the local job sends none for a month read from Postgres), and has no button of its own.
  assert.equal(/txAdd|tx-first|button\('(Add|New) transaction'/.test(list), false);
  assert.match(list, /const actions = Array\.isArray\(data\?\.actions\) \? data\.actions : \[\];\n[^\n]*\n  if \(actions\.length === 0 \|\| selecting\(data\)\) return '';/);
  assert.match(home, /\$\{held \? '' : `<div class="ctl">\$\{button\(bar\.add_label/);
  for (const file of ['app/sections/home.js', ...sectionFiles('transactions')]) for (const word of ['Postgres', 'Read-only', 'rozen']) assert.equal(code(file).includes(word), false, word);
});

test('a screen that works on the sheet shows the held card for an older month, in the server\u2019s words, with the way back', async () => {
  const { heldCard, heldReadable } = await load('app/core/nav.js');
  const s = settings();
  assert.equal(heldReadable(s.data), true);
  const words = s.data.sync.window.older;
  const html = heldCard({ label: 'Recurring' }, 'July 2026 (Postgres)', words);
  assert.equal(text(html), 'Recurring July 2026 (Postgres) This month is no longer in the sheet. It is held in Postgres, read-only. Open Home or Transactions to see it, or go back to a month inside the window. Back to this month');
  assert.match(html, /<button type="button" id="heldBack" class="primary">/);
  const hostile = heldCard({ label: '<b>x</b>' }, '<i>m</i>', { held_text: '<img src=x>', held_hint: '<script>1</script>', back_label: '"><u>' });
  for (const tag of ['<b>x', '<i>m', '<img', '<script', '<u>']) assert.equal(hostile.includes(tag), false, tag);
  for (const data of [null, {}, { sync: {} }, { sync: { window: { older: { held_text: 'a', held_hint: 'b' } } } }]) assert.equal(heldReadable(data), false);
  const nav = read('app/core/nav.js');
  assert.match(nav, /section\.sheetOnly === true && isOlder\(\) && heldReadable\(state\.settings\.data\)/);
  assert.match(nav, /el\('heldBack'\)\.addEventListener\('click', chooseCurrent\)/);
  for (const word of ['Postgres', 'no longer', 'Back to']) assert.equal(code('app/core/nav.js').includes(word), false, word);
});

test('the Sync card says where the sheet starts, what is frozen, what the next sync will do, and the balance check as the job reports it', async () => {
  const { syncCard } = await load('app/sections/settings.js');
  const s = settings();
  s.data.sync.rows = [{ label: 'Sheet holds from', text: '1 Aug 2026' }, { label: 'Transactions in the sheet', text: '3' }, { label: 'Frozen', text: 'Anything before 1 Aug 2026 cannot be added, edited or deleted' }];
  s.data.sync.due_text = 'A new month has started since the last sync: the next sync moves the cut-off to 1 Sep 2026.';
  const job = check => ({ status: 'ok', data: { rows: [{ label: 'In Postgres', text: '10' }, check], tables: [], sync: { running: false, steps: [], message: '' } }, message: '', running: false, steps: [] });
  const html = syncCard(s, job({ label: 'Balance check', text: 'Sheet and Postgres agree on every account', tone: 'pos' }), 'local');
  assert.match(text(html), /Running as Local Sheet holds from 1 Aug 2026 Transactions in the sheet 3 Frozen Anything before 1 Aug 2026 cannot be added, edited or deleted In Postgres 10 Balance check Sheet and Postgres agree on every account A new month has started since the last sync: the next sync moves the cut-off to 1 Sep 2026\. Sync now About this Opened on your machine\..*$/);   // where the app runs is behind the card's disclosure (0.46)
  assert.match(html, /<span class="sync-res pos"><svg[\s\S]*?<\/svg><span>Sheet and Postgres agree on every account<\/span><\/span>/);
  const bad = syncCard(s, job({ label: 'Balance check', text: '<b>Bank</b> differs', tone: 'neg" onclick="x' }), 'local');
  assert.equal(bad.includes('<b>Bank'), false);
  assert.equal(bad.includes('onclick'), false);
  assert.match(syncCard(s, job({ label: 'Balance check', text: 'Blue Card differs', tone: 'neg' }), 'local'), /<span class="sync-res neg">/);
  // No sentence when the cut-off will not move; a phone shows the same rows and sentence, and no job figures.
  s.data.sync.due_text = '';
  assert.equal(syncCard(s, job({ label: 'Balance check', text: 'x', tone: 'pos' }), 'local').includes('sync-due'), false);
  assert.equal(text(syncCard(s, job({ label: 'Balance check', text: 'x', tone: 'pos' }), 'phone')).includes('Balance check'), false);
});

test('after a sync everything is asked for again, so the header\u2019s note about old rates clears; the add form will not offer a frozen date', () => {
  const source = sectionSource('settings');
  // Every way a run ends with a known result goes through _syncEnd, which asks for everything again.
  assert.match(source, /function _syncEnd\(outcome\) \{[\s\S]*?document\.dispatchEvent\(new CustomEvent\('lg:reload'\)\);\n\}/);
  assert.equal(source.match(/_syncEnd\(/g).length, 4, 'the definition, the answer itself, and the two ways a lost answer is followed');
  for (const word of ['Sheet holds from', 'Frozen', 'Balance check', 'cut-off', 'agree']) assert.equal(sectionFiles('settings').map(code).join('\n').includes(word), false, word);
  assert.match(sectionSource('add'), /form\.earliest_at !== '' \? ` min="\$\{esc\(form\.earliest_at\)\}"` : ''/);
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  for (const rule of ['.sync-due', '.held-text', '.held-hint', '.held-note']) assert.ok(css.includes(rule), rule);
});
