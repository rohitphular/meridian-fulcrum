// Review round 5, the rules and the words, browser side.
//   R5-5  the month list that failed at boot is asked for again by itself once a month screen has loaded,
//         and its retry button goes when it loads
//   R5-7  Home draws the sentence about interest already in Spending behind the disclosure under the tiles,
//         not as a loose paragraph
// Everything here is invented.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const settle = async (turns = 12) => { for (let n = 0; n < turns; n++) await new Promise(resolve => setImmediate(resolve)); };

function storage() {
  const held = new Map();
  return { getItem: key => (held.has(key) ? held.get(key) : null), setItem: (key, value) => { held.set(key, String(value)); }, removeItem: key => { held.delete(key); } };
}

// A book with a loan whose December repayment covered interest added to it.
function server() {
  const clock = { now: Date.parse('2026-12-15T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const answer = runtime.post(body); assert.equal(answer.ok, true, JSON.stringify(answer).slice(0, 300)); return answer.data; };
  post({ action: 'seed_lookups' });
  const account = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const bank = account({ name: 'Bank', opening_balance: '5000' });
  const loan = account({ name: 'Car loan', subtype_key: 'personal-loan', opening_balance: '-5000' });
  post({ action: 'create_transaction', subcategory_key: 'monthly-pay', to_account_id: bank, to_amount: '2000', occurred_at: '2026-12-01T09:00' });
  post({ action: 'create_transaction', subcategory_key: 'interest-charged', from_account_id: loan, from_amount: '39', occurred_at: '2026-12-05T12:00' });
  post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: bank, from_amount: '150', to_account_id: loan, to_amount: '150', occurred_at: '2026-12-10T12:00' });
  return { runtime, post, bank, loan };
}

// ── R5-5 ──────────────────────────────────────────────────────────────────────

test('R5-5 the month list that failed is asked for again once a month screen has drawn an answer, once per answer, and the retry button goes when it loads', async () => {
  const s = server();
  Object.defineProperty(globalThis, 'localStorage', { value: storage(), configurable: true });
  Object.defineProperty(globalThis, 'sessionStorage', { value: storage(), configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const dom = stubDom();
  globalThis.document = dom.document;
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  // What the server sends for the month list: a page that is not an answer, until it is put right.
  let html = true;
  const asked = [];
  globalThis.fetch = async url => {
    const params = Object.fromEntries(new URL(url).searchParams);
    for (const name of ['token', 'ip', 'city', 'country', 'ua']) delete params[name];
    asked.push(params.action);
    if (params.action === 'view_months' && html) return { ok: true, json: async () => { throw new SyntaxError('Unexpected token <'); } };
    const answer = JSON.parse(JSON.stringify(s.runtime.get(params)));
    return { ok: true, json: async () => answer };
  };
  const [{ state }, { LedgerAPI }, months] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/core/months.js')]);
  LedgerAPI.onBusy(() => {}, () => {});
  LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  const el = id => dom.document.getElementById(id);
  const count = () => asked.filter(action => action === 'view_months').length;

  // Boot: a month screen is shown and the list comes back unreadable.
  state.months = { status: 'idle', data: null };
  months.showMonth(true);
  await settle();
  assert.deepEqual([state.months.status, count(), el('monthRetry').hidden, el('monthPick').hidden], ['failed', 1, false, true]);
  assert.ok(el('monthRetry').innerHTML.includes(months.MONTHS_FAILED_TEXT));

  // The screen's own Try again loads the screen; while the list still fails it is asked once for that answer, not with every draw.
  const first = { title: 'December 2026' };
  assert.equal(months.monthsAgain(first), true);
  await settle();
  assert.deepEqual([state.months.status, count(), el('monthRetry').hidden], ['failed', 2, false]);
  assert.equal(months.monthsAgain(first), false);
  assert.equal(months.monthsAgain(null), false);
  assert.equal(months.monthsAgain(undefined), false);
  assert.equal(count(), 2);

  // The server answers again: the next answer a screen draws brings the list back and the button goes.
  html = false;
  const second = { title: 'December 2026' };
  assert.equal(months.monthsAgain(second), true);
  assert.equal(el('monthRetry').hidden, true, 'the button is not offered while the list is on its way');
  await settle();
  assert.deepEqual([state.months.status, count(), el('monthRetry').hidden, el('monthPick').hidden], ['ok', 3, true, false]);
  assert.ok(el('monthPick').innerHTML.includes('December 2026'));
  // A list that loaded is left alone, and so is one that failed while the screen is not about a month.
  assert.equal(months.monthsAgain({}), false);
  state.months = { status: 'failed', data: null };
  months.showMonth(false);
  assert.equal(months.monthsAgain({}), false);
  assert.equal(count(), 3);
});

test('R5-5 every draw of a section that has its answer asks: the navigation tells the month list after each one', () => {
  const nav = read('app/core/nav.js');
  assert.match(nav, /import \{ showMonth, fitMonth, isOlder, chooseCurrent, monthsAgain \} from '\.\/months\.js';/);
  assert.match(nav, /onDraw\(\(\) => \{ _syncLayer\(\); _syncPlace\(\); _syncTitle\(\); const shown = state\[state\.section\]; if \(shown\?\.status === 'ok'\) monthsAgain\(shown\.data\); \}\);/);
  // Home's Try again loads the screen and draws it through draw(), which is what the navigation hears.
  const home = read('app/sections/home.js');
  assert.match(home, /if \(b !== null && b\.id === 'homeRetry'\) \{ _load\(\); return; \}/);
  assert.match(home, /if \(state\.section === 'home' && _mount !== null\) draw\('home', renderHome, _mount\);/);
  assert.match(read('app/core/paint.js'), /if \(_afterDraw !== null\) _afterDraw\(\);/);
  // The sections about a month keep their answer under their own key, which is where the navigation looks.
  const sections = read('app/sections/sections.js');
  for (const key of ['home', 'transactions', 'budget', 'recurring']) assert.match(sections, new RegExp(`\\{ key: '${key}', [^}]*month: '(back|ahead)'`), key);
});

// ── R5-7 ──────────────────────────────────────────────────────────────────────

const SENTENCE = '\u00a339 of the repayments paid interest and fees that were added to the debt. That is already in Spending, so it is not in Debt repaid as well.';

test('R5-7 Home draws the sentence about interest behind the disclosure under the tiles, once, escaped, and not as a loose paragraph', async () => {
  stubDom();
  const { homePage, homeReadable } = await load('app/sections/home.js');
  const s = server();
  const data = s.runtime.get({ action: 'view_home', month: '2026-12' }).data;
  assert.equal(homeReadable(data), true);
  assert.deepEqual(data.how.lines, [SENTENCE]);
  const html = homePage({ status: 'ok', data, message: '' });
  const drawn = `<details class="how home-how"><summary>How this is worked out</summary><div class="how-b"><p>${SENTENCE}</p></div></details>`;
  assert.equal(html.split(SENTENCE).length, 2, 'said once');
  assert.ok(html.includes(drawn));
  assert.equal(html.includes(`<p class="sub home-cards">${SENTENCE}</p>`), false);
  // Under the month's figures, inside their column, before the cards that follow.
  const at = html.indexOf(drawn);
  assert.ok(html.indexOf('<div class="card home-tiles">') < at && at < html.indexOf('<div class="home-low">'));
  assert.ok(html.slice(at + drawn.length).startsWith('<div class="home-low">'), 'the last thing under the figures');
  // Escaped like every other word of the server's.
  const odd = homePage({ status: 'ok', data: { ...data, how: { label: 'How <b>', lines: ['<img src=x onerror=1> & "x"'] } }, message: '' });
  assert.ok(odd.includes('<summary>How &lt;b&gt;</summary><div class="how-b"><p>&lt;img src=x onerror=1&gt; &amp; &quot;x&quot;</p></div>'));
});

test('R5-7 with nothing to explain, or from a server that does not send it, there is no disclosure and no empty paragraph', async () => {
  stubDom();
  const { homePage, homeReadable } = await load('app/sections/home.js');
  const data = server().runtime.get({ action: 'view_home', month: '2026-11' }).data;
  assert.deepEqual(data.how, { label: 'How this is worked out', lines: [] });
  // (The "i" of a figure is its own: 1.17.)
  const page = d => homePage({ status: 'ok', data: d, message: '' }).replace(/<details class="how how-i">[\s\S]*?<\/details>/g, '');
  assert.equal(/class="how|undefined/.test(page(data)), false);
  const older = { ...data };
  delete older.how;
  assert.equal(homeReadable(older), true);
  assert.equal(/class="how|undefined/.test(page(older)), false);
  // The section adds no word of its own to it and works nothing out.
  const source = read('app/sections/home.js');
  assert.ok(source.includes("+ cardsNote(d.cards_paid)\n    + cardsNote(d.rounding)\n    + disclosure(d.how, { className: 'home-how' })\n"));
  assert.equal(/cardsNote\(d\.cost_repaid\)/.test(source), false);
  assert.equal(/of the repayments|How this is worked out/.test(source), false);
});
