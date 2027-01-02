// Settings, browser side (1.7): the server's rows in their groups, and what the
// one chosen opens: beside them on a wide window, in a sheet over them under
// that. Choosing a row asks the server nothing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, after } = require('node:test');
const { server, page } = require('./a11y-frontend.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const count = (html, piece) => html.split(piece).length - 1;

// The window is wide or a phone as the test says (the page asks matchMedia).
let wide = true;
globalThis.matchMedia = query => ({ matches: String(query).includes('min-width:900px') ? wide : false, addEventListener() {} });
after(() => { delete globalThis.matchMedia; });

// A page on the server's answers, and every action the page asks the server for from now on.
async function screen() {
  const s = server();
  const p = await page(s);
  const asked = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const body = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    asked.push(body.action === 'view_batch' ? 'view_batch' : body.action);
    return real(url, options);
  };
  const { sections, groups } = s.runtime.get({ action: 'view_settings' }).data;
  return { s, p, asked, sections, groups, html: () => p.dom.mount.innerHTML, choose: key => p.press('setRoot', { dataset: { set: key } }) };
}

test('a wide window: every row in its group, and the first that opens stands beside them; the page is the h1, a group and what is open an h2', async () => {
  wide = true;
  const { p, groups, sections, html } = await screen();
  p.reset();
  await p.show('settings');
  const out = html();
  assert.ok(out.startsWith('<div class="ph"><h1>Settings</h1></div><div class="set" id="setRoot" data-mode="wide"><div class="set-nav" id="setNav">'), out.slice(0, 300));
  assert.deepEqual([...out.matchAll(/<section class="set-g" aria-labelledby="(setG\d)"><h2 id="(setG\d)">([^<]+)<\/h2>/g)].map(match => [match[1] === match[2], match[3]]), groups.map(group => [true, group.label]));
  assert.deepEqual([...out.matchAll(/<span class="set-l" id="setL_([a-z]+)">([^<]+)<\/span>/g)].map(match => [match[1], match[2]]), groups.flatMap(group => group.rows).map(row => [row.key, row.label]));
  // The rows that open are buttons, the one in front marked; a value is said on its row.
  assert.deepEqual([...out.matchAll(/class="set-r" data-set="([a-z]+)" aria-current="(true|false)"/g)].map(match => [match[1], match[2]]), sections.map((section, at) => [section.key, String(at === 0)]));
  for (const row of groups.flatMap(group => group.rows).filter(one => one.value !== '')) assert.ok(out.includes(`">${row.value}</span>`), row.key);
  assert.ok(out.includes(`<section class="card set-pane" id="setPane" data-section="${sections[0].key}" aria-labelledby="setTitle" tabindex="-1"><div class="set-pane-h"><h2 id="setTitle">${sections[0].label}</h2></div>`));
  assert.equal(count(out, '<h1'), 1);
  assert.equal(out.includes('<dialog'), false);
  for (const gone of ['id="syncCard"', 'id="conCard"', 'id="resetCard"', 'Latest rates']) assert.equal(out.includes(gone), false, gone);
  assert.ok(out.includes('role="switch" aria-checked="false" data-switch="daily_fetch"') && out.includes('id="lockNow"') && out.includes('data-go="import:projects"'));
});

test('choosing a row draws its cards alone and asks the server nothing; the connection is checked when About is shown, once', async () => {
  wide = true;
  const { p, asked, sections, html, choose } = await screen();
  p.reset();
  await p.show('settings');
  const marks = { currency: ['data-key="display_currency"'], everyday: ['data-of="everyday_accounts"'], payday: [], rates: ['Latest rates'], quotes: ['id="quotesCard"', 'id="quoteForm"'], copy: ['id="syncCard"'], about: ['id="conCard"', 'id="resetCard"', 'Technical details'] };
  assert.deepEqual(Object.keys(marks), sections.map(section => section.key));
  asked.length = 0;
  for (const section of sections.filter(one => one.key !== 'about')) {
    await choose(section.key);
    const out = html();
    assert.ok(out.includes(`id="setPane" data-section="${section.key}"`) && out.includes(`<h2 id="setTitle">${section.label}</h2>`), section.key);
    assert.ok(out.includes(`data-set="${section.key}" aria-current="true"`) && count(out, 'aria-current="true"') === 1, section.key);
    for (const [key, pieces] of Object.entries(marks)) for (const piece of pieces) assert.equal(out.includes(piece), key === section.key, `${piece} on ${section.key}`);
  }
  assert.deepEqual(asked, [], 'no request for a row that is chosen');
  assert.equal(p.state.connection.status, 'idle', 'the connection is not checked before About is shown');
  await choose('about');
  assert.deepEqual(asked, ['ping']);
  assert.match(text(html()), /Ledger 1\.18 App problems 1 problem [\s\S]* Technical details Version 1\.18 Environment \S+ Home timezone \S+ Authenticator code Off Factory reset/);
  await choose('currency');
  await choose('about');
  assert.deepEqual(asked, ['ping']);
  assert.deepEqual(p.state.setNav, { key: 'about', open: true });
});

test('under 900px the rows are the page, and one that opens comes over them in a sheet; Back and Escape leave the rows', async () => {
  wide = false;
  const { p, asked, html, choose } = await screen();
  p.reset();
  await p.show('settings');
  let out = html();
  assert.ok(out.includes('<div class="set" id="setRoot" data-mode="list"><div class="set-nav" id="setNav">'));
  for (const gone of ['id="setPane"', '<dialog', 'aria-current="true"']) assert.equal(out.includes(gone), false, gone);
  asked.length = 0;
  await choose('rates');
  out = html();
  // The rows stay where they were, under the sheet, which has a name and a way to close it.
  assert.ok(out.includes('id="setNav"') && out.includes('<dialog class="set-sheet" id="setSheet" aria-labelledby="setTitle"><div class="set-pane" id="setPane" data-section="rates"'));
  assert.ok(out.includes('<button type="button" class="set-x" id="setClose" aria-label="Close">'));
  assert.equal(count(out, '<h1'), 1);
  // It is a place of its own, with its own entry in the history.
  const { placeOf } = await load('app/core/trail.js');
  const { applyPlace } = await load('app/core/places.js');
  assert.deepEqual([p.nav.layerOpen(p.state), placeOf(p.state)], [false, 'settings:rates']);
  assert.equal(applyPlace(p.state, 'settings', { exact: true }), 'settings');
  await p.show('settings');
  assert.ok(html().includes('data-mode="list"'));
  assert.deepEqual([p.state.setNav, placeOf(p.state)], [{ key: 'rates', open: false }, 'settings']);
  await choose('copy');
  assert.deepEqual([p.nav.closeLayer(p.state), p.nav.goUp(p.state), p.state.setNav.open, p.state.setNav.key], [null, true, false, 'copy']);
  assert.equal(p.nav.goUp(p.state), false);
  await choose('copy');
  await p.press('setRoot', { id: 'setClose', dataset: {} });
  assert.ok(html().includes('data-mode="list"'));
  assert.deepEqual(asked, []);
  // On a wide window one is always open: Escape leaves it where it is.
  wide = true;
  p.state.setNav = { key: 'copy', open: true };
  assert.deepEqual([p.nav.closeLayer(p.state), p.nav.goUp(p.state), p.nav.layerOpen(p.state), p.state.setNav.open], [null, false, false, true]);
});

test('one of a list is saved by the press that chooses it; several are ticked, then saved; a switch sends on or off', async () => {
  wide = true;
  const { s, p, asked, html, choose } = await screen();
  p.reset();
  await p.show('settings');
  await choose('currency');
  assert.deepEqual([...html().matchAll(/role="radio" aria-checked="(\w+)" data-key="display_currency" data-choose="(\w+)"/g)].filter(match => match[1] === 'true').map(match => match[2]), ['GBP']);
  asked.length = 0;
  const radio = (value, on) => ({ dataset: { key: 'display_currency', choose: value }, getAttribute: () => String(on) });
  await p.press('setRoot', radio('GBP', true));
  assert.deepEqual(asked, [], 'the one that is chosen already sends nothing');
  await p.press('setRoot', radio('INR', false));
  assert.equal(asked[0], 'update_setting');
  const held = () => s.runtime.get({ action: 'view_settings' }).data;
  assert.equal(held().header.display_currency, 'INR');
  s.post({ action: 'update_setting', key: 'display_currency', value: 'GBP' });
  asked.length = 0;
  await p.press('setRoot', { dataset: { switch: 'daily_fetch' }, getAttribute: () => 'true' });
  assert.equal(asked[0], 'remove_triggers');
  asked.length = 0;
  await p.press('setRoot', { dataset: { switch: 'daily_fetch' }, getAttribute: () => 'false' });
  assert.equal(asked[0], 'install_triggers');
});

test('settings:<key> opens that section; Settings alone opens the first on a wide window and the rows alone under that; leaving shuts the sheet', async () => {
  const { openSettings, settingsShown, settingsSections } = await load('app/sections/settings.js');
  const main = read('app/main.js');
  assert.ok(read('app/core/places.js').includes("if (typeof rest[0] === 'string' && rest[0] !== '') openSettings(s, rest[0]);"));
  assert.ok(main.includes("document.addEventListener('lg:leave', e => { if (e.detail.section === 'settings') state.setNav.open = false; });"));
  const s = { setNav: { key: '', open: false }, settings: { editing: 'display_currency' } };
  openSettings(s, '');
  assert.deepEqual(s.setNav, { key: '', open: false });
  openSettings(s, undefined);
  assert.deepEqual(s.setNav, { key: '', open: false });
  openSettings(s, 'rates');
  assert.deepEqual([s.setNav, s.settings.editing], [{ key: 'rates', open: true }, null]);
  const sections = [{ key: 'general', label: 'General', cards: ['sync'] }, { key: 'rates', label: 'Rates', cards: ['rates'] }];
  const shown = (nav, isWide) => { const now = settingsShown(sections, nav, isWide); return [now.mode, now.section.key]; };
  assert.deepEqual(shown({ key: '', open: false }, true), ['wide', 'general']);
  assert.deepEqual(shown({ key: '', open: false }, false), ['list', 'general']);
  assert.deepEqual(shown({ key: 'rates', open: true }, true), ['wide', 'rates']);
  assert.deepEqual(shown({ key: 'rates', open: true }, false), ['sheet', 'rates']);
  // The section remembered from a wide window is not in front on a phone until it is opened.
  assert.deepEqual(shown({ key: 'rates', open: false }, false), ['list', 'rates']);
  // A name the server does not list: the first section, and a phone stays on its list.
  assert.deepEqual(shown({ key: 'nowhere', open: true }, true), ['wide', 'general']);
  assert.deepEqual(shown({ key: 'nowhere', open: true }, false), ['list', 'general']);
  // What is not a readable section, or names no card the page can draw, is left out.
  const ok = data => settingsSections({ status: 'ok', data });
  assert.deepEqual(ok({ sections: [null, 7, { key: 'a' }, { key: '', label: 'X', cards: ['rates'] }, { key: 'x', label: 'X', cards: ['nothing'] }, { key: 'rates', label: 'Rates', cards: ['rates', 'nothing'] }] }),
    [{ key: 'rates', label: 'Rates', cards: ['rates'] }]);
  assert.deepEqual([ok({}), ok({ sections: 'x' }), settingsSections({ status: 'loading', data: null })], [[], [], []]);
  // It survives a reload of the data: lg:reload starts state.settings afresh and leaves state.setNav alone.
  const reload = main.slice(main.indexOf("document.addEventListener('lg:reload'"), main.indexOf('// The last line of defence'));
  assert.ok(reload.includes("state.settings = { status: 'idle', data: null, message: '', clearing: false, reset: null, editing: null };"));
  assert.equal(reload.includes('setNav'), false);
  // And it is kept in memory only.
  assert.equal(/store\.set\('set|localStorage|sessionStorage/.test(read('app/sections/settings.js')), false);
});

test('the chosen section is still in front after the data is loaded again, and a deep link from another screen lands on it', async () => {
  wide = true;
  const { p, html } = await screen();
  p.reset();
  p.state.section = 'home';
  const { openSettings } = await load('app/sections/settings.js');
  openSettings(p.state, 'rates');
  await p.show('settings');
  assert.ok(html().includes('id="setPane" data-section="rates"'));
  p.state.settings = { status: 'idle', data: null, message: '', clearing: false, reset: null, editing: null };
  await p.show('settings');
  assert.ok(html().includes('id="setPane" data-section="rates"') && html().includes('Latest rates'));
});

test('the arrows move along the rows, Home and End to their ends; what is opened is asked to take the keyboard, and gives it back', () => {
  const source = read('app/sections/settings.js');
  assert.ok(source.includes("const item = e.target.closest?.('#setNav button.set-r') ?? null;"));
  assert.ok(source.includes("if (item === null || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;"));
  assert.match(source, /function _choose\(key\) \{\n {2}state\.setNav = \{ key, open: true \};\n[^\n]*\n {2}focusNext\('#setPane'\);\n {2}_repaint\(\);/);
  assert.match(source, /function _shut\(\) \{[\s\S]*?focusNext\('#setNav ' \+ byAttr\('data-set', key\)\);/);
  assert.ok(read('app/core/nav.js').includes("focusNext('#setNav ' + byAttr('data-set', s.setNav.key));"));
});

test('the page holds none of the rows\u2019 names, and draws every word through esc()', async () => {
  const source = read('app/sections/settings.js');
  const { groups } = await screen();
  for (const row of groups.flatMap(group => group.rows)) if (row.key !== 'lock') assert.equal(new RegExp(`['"\`>]${row.label}['"\`<]`).test(source), false, `settings.js names ${row.label}`);
  const { settingsHtml } = await load('app/sections/settings.js');
  const { state } = await load('app/core/state.js');
  const bad = '<img src=x onerror=1>';
  const row = (key, control) => ({ key, label: bad, icon: bad, control, value: bad, note: bad, setting: bad, section: bad });
  const data = { close_label: bad, groups: [{ label: bad, rows: ['open', 'switch', 'go', 'lock', 'mode', 'colour'].map((control, at) => row(at === 0 ? 'x"y' : control, control)) }], sections: [{ key: 'x"y', label: bad, cards: ['about'] }], settings: [], card_words: {} };
  for (const [isWide, open] of [[true, false], [false, true]]) {
    wide = isWide;
    state.setNav = { key: 'x"y', open };
    const out = settingsHtml({ status: 'ok', data });
    assert.equal(out.includes('<img'), false);
    assert.ok(out.includes('data-section="x&quot;y"'));
  }
  state.setNav = { key: '', open: false };
  wide = true;
});

test('settings that could not be read: the sentence, Try again and Lock now; an answer with no row to open is one that could not be read', async () => {
  const { settingsHtml } = await load('app/sections/settings.js');
  const failed = settingsHtml({ status: 'failed', data: null, message: 'No connection.' });
  assert.equal(text(failed), 'Settings No connection. Try again Lock now');
  assert.ok(failed.includes('id="settingsRetry"') && failed.includes('id="lockNow"'));
  assert.equal(text(settingsHtml({ status: 'loading', data: null, message: '' })), 'Settings Loading settings…');
  assert.match(text(settingsHtml({ status: 'ok', data: {} })), /^Settings The server sent an answer the app could not read\. Try again\. Try again Lock now$/);
});

test('a warning with a way: the server\u2019s label on a button that names the screen, escaped; without a link it is the plain warning', async () => {
  const { warning, message } = await load('_shared/components.js');
  const link = { label: 'Open exchange rates', icon: 'coins', section: 'settings:rates' };
  const out = warning('No rate for INR.', link);
  assert.match(out, /^<div class="msg warn" role="status"><svg[\s\S]*?<\/svg><div>No rate for INR\.<button type="button" class="link msg-go" data-jump="settings:rates"><svg[\s\S]*?<\/svg>Open exchange rates<\/button><\/div><\/div>$/);
  for (const none of [null, undefined, {}, { label: '', section: 'settings:rates' }, { label: 'Open', section: '' }, 'settings:rates']) assert.equal(warning('x', none), message('warn', 'x'));
  const bad = warning('<b>', { label: '<i>', icon: '', section: '"><script>' });
  assert.equal(/<b>|<i>|<script>/.test(bad), false);
  // One listener for every screen opens what the button names.
  assert.ok(read('app/main.js').includes("const way = e.target.closest?.('button[data-jump]') ?? null;\n    if (way === null) return;\n    keepRow(way.dataset.id);\n    document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: way.dataset.jump } }));"));
  for (const file of ['home', 'accounts', 'budget', 'debts', 'recurring']) assert.ok(read(`app/sections/${file}.js`).includes("(d.note === '' ? '' : warning(d.note, d.note_link))"), file);
  assert.ok(read('app/sections/insights.js').includes('.map(note => warning(note.text, note.link))'));
});

test('Home with an amount no rate reaches draws the warning with the way to Rates', async () => {
  wide = true;
  const { s, p, html } = await screen();
  // The rupee has no rate any more, and a rupee account has spent this month.
  const sheet = s.runtime.ctx.ratesSheet_();
  const at = sheet.rows[0].indexOf('currency_code');
  sheet.rows = sheet.rows.filter((row, index) => index === 0 || row[at] !== 'INR');
  s.runtime.ctx.bumpDataVersion_();
  s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: s.rupees, from_amount: '500', occurred_at: '2026-12-12T12:00' });
  p.reset();
  p.state.month = '2026-12';
  await p.show('home');
  const out = html();
  assert.ok(out.includes('There is no exchange rate for INR'));
  assert.match(out, /Fetch today’s rates in Settings\.<button type="button" class="link msg-go" data-jump="settings:rates">/);
});

test('the stylesheet: the open row beside the rows from 900px, 44px targets, and the files stay within their lines', () => {
  const css = read('app/style/ledger-pages.css');
  assert.ok(css.includes('.set{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;align-items:start}'));
  assert.ok(css.includes('@media(min-width:900px){\n  .set{grid-template-columns:minmax(360px,420px) minmax(0,1fr)}'));
  assert.ok(css.includes('.set-r{min-height:46px}') && css.includes('.dots button{width:44px;height:44px;'));
  assert.ok(read('app/style/ledger-additions.css').includes('.msg button.link.msg-go{display:flex;min-height:44px;'));
  assert.match(read('app/core/utils.js'), /export const SETTINGS_WIDE = '\(min-width:900px\)';/);
  for (const file of ['app/sections/settings.js', 'app/sections/settings-cards.js', 'app/sections/settings-sync.js', 'api/settings-core.gs', 'api/settings-sections.gs', 'app/core/nav.js', 'app/main.js', 'app/style/ledger-additions.css', 'app/style/ledger-pages.css']) {
    assert.ok(read(file).split('\n').length <= 500, file);
  }
  assert.ok(read('app/index.html').includes("'sections/settings-cards.js'"));
});
