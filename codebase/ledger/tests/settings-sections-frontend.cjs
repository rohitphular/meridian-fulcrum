// 0.53, browser side: Settings draws the server's list of sections and the
// cards of the one chosen. Beside the section on a wide window; on a phone the
// list, then one section with the way back. Choosing a section asks nothing.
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
  const sections = s.runtime.get({ action: 'view_settings' }).data.sections;
  return { s, p, asked, sections, html: () => p.dom.mount.innerHTML, choose: key => p.press('setRoot', { dataset: { set: key } }) };
}

test('a wide window: the list of sections stands beside the first one, every name the server\u2019s; the section is the h1, under the trail back to Settings (0.55)', async () => {
  wide = true;
  const { p, sections, html } = await screen();
  p.reset();
  await p.show('settings');
  const out = html();
  assert.ok(out.startsWith(`<div class="ph"><nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="#view" data-crumb="settings">Settings</a></li><li aria-current="page">${sections[0].label}</li></ol></nav><h1 id="setTitle" tabindex="-1">${sections[0].label}</h1></div><div class="set" id="setRoot" data-mode="wide"><nav class="set-nav" id="setNav" aria-label="Settings sections">`), out.slice(0, 300));
  // One button per section, in the server's order, with its one word; the first is the one in front.
  const items = [...out.matchAll(/<button type="button" data-set="([a-z]+)" aria-current="(true|false)">(<svg[\s\S]*?<\/svg>)<span class="set-w"><span class="set-l">([^<]+)<\/span>/g)].map(match => [match[1], match[4], match[2]]);
  assert.deepEqual(items, sections.map((section, index) => [section.key, section.label, index === 0 ? 'true' : 'false']));
  for (const [, label] of items) assert.match(label, /^\S+$/);
  assert.ok(out.includes(`<section class="set-pane" id="setPane" data-section="${sections[0].key}" aria-labelledby="setTitle" tabindex="-1"><div class="set-cols`));
  assert.equal(count(out, '<h1'), 1);
  assert.ok(out.includes('<div class="card-h"><h2>Preferences</h2></div>'), 'the section is the h1; a card under it is an h2');
  assert.equal(out.includes('set-head'), false);
  assert.equal(out.includes('id="setBack"'), false);
  // Only that section's cards are on the page.
  for (const gone of ['id="benCard"', 'id="syncCard"', 'id="setImport"', 'id="lockNow"', 'id="conCard"', 'id="probCard"', 'Latest rates']) assert.equal(out.includes(gone), false, gone);
});

test('choosing a section draws its cards alone and asks the server nothing; the connection is checked when About is shown, once', async () => {
  wide = true;
  const { p, asked, sections, html, choose } = await screen();
  p.reset();
  await p.show('settings');
  const marks = { general: ['Preferences'], rates: ['Exchange rates', 'Latest rates'], data: ['id="syncCard"', 'id="setImport"'], security: ['id="lockNow"', 'Authenticator code'], about: ['id="conCard"', 'id="probCard"'] };
  assert.deepEqual(Object.keys(marks), sections.map(section => section.key));
  asked.length = 0;
  for (const section of sections.filter(one => one.key !== 'about')) {
    await choose(section.key);
    const out = html();
    assert.ok(out.includes(`id="setPane" data-section="${section.key}"`) && out.includes(`<li aria-current="page">${section.label}</li></ol></nav><h1 id="setTitle" tabindex="-1">${section.label}</h1>`), section.key);
    assert.ok(out.includes(`data-set="${section.key}" aria-current="true"`) && count(out, 'aria-current="true"') === 1, section.key);
    for (const [key, pieces] of Object.entries(marks)) for (const piece of pieces) assert.equal(out.includes(piece), key === section.key, `${piece} on ${section.key}`);
    assert.equal(count(out, '<h1'), 1);
  }
  assert.deepEqual(asked, [], 'no request for a section that is chosen');
  assert.equal(p.state.connection.status, 'idle', 'the connection is not checked before About is shown');
  await choose('about');
  assert.deepEqual(asked, ['ping']);
  assert.match(text(html()), /Connection Backend Connected Environment \S+ Version 0\.56/);
  // Away and back: what the server said is still there, and nothing is asked again.
  await choose('general');
  await choose('about');
  assert.deepEqual(asked, ['ping']);
  assert.deepEqual(p.state.setNav, { key: 'about', open: true });
});

test('a phone: Settings is the list with a line under each name; a tap shows one section with the way back; Back and Escape return to the list', async () => {
  wide = false;
  const { p, asked, sections, html, choose } = await screen();
  p.reset();
  await p.show('settings');
  let out = html();
  assert.ok(out.includes('<div class="set" id="setRoot" data-mode="list"><nav class="set-nav" id="setNav" aria-label="Settings sections">'));
  assert.equal(out.includes('id="setPane"'), false);
  assert.equal(out.includes('aria-current="true"'), false);
  assert.equal(text(out), 'Settings ' + sections.map(section => `${section.label} ${section.summary}`).join(' '));
  assert.equal(count(out, '<small class="set-s">'), sections.length);
  assert.equal(p.nav.layerOpen(p.state), false);
  asked.length = 0;
  await choose('rates');
  out = html();
  assert.ok(out.includes('<div class="set" id="setRoot" data-mode="pane"><section class="set-pane" id="setPane" data-section="rates"'));
  assert.equal(out.includes('id="setNav"'), false);
  // The way back is the trail (0.55): its link to Settings, which a phone shows as the one link above the title.
  assert.ok(out.startsWith('<div class="ph"><nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="#view" data-crumb="settings">Settings</a></li><li aria-current="page">Rates</li></ol></nav><h1 id="setTitle" tabindex="-1">Rates</h1></div>'));
  assert.equal(out.includes('id="setBack"'), false);
  assert.equal(count(out, '<h1'), 1);
  // A section in front is a place of its own, with its own entry in the history: not a layer over the list.
  const { placeOf } = await load('app/core/trail.js');
  const { applyPlace } = await load('app/core/places.js');
  assert.deepEqual([p.nav.layerOpen(p.state), placeOf(p.state)], [false, 'settings:rates']);
  // Following the trail's link (or the browser's Back, which applies the place before) shows the list again.
  assert.equal(applyPlace(p.state, 'settings', { exact: true }), 'settings');
  await p.show('settings');
  assert.ok(html().includes('data-mode="list"'));
  assert.deepEqual([p.state.setNav, placeOf(p.state)], [{ key: 'rates', open: false }, 'settings']);
  // Escape goes up the same way, after whatever is open in the section.
  await choose('data');
  assert.deepEqual([p.nav.closeLayer(p.state), p.nav.goUp(p.state), p.state.setNav.open, p.state.setNav.key], [null, true, false, 'data']);
  assert.equal(p.nav.goUp(p.state), false);
  assert.deepEqual(asked, []);
  // On a wide window there is no list to go back to: Escape leaves the section where it is.
  wide = true;
  p.state.setNav = { key: 'data', open: true };
  assert.deepEqual([p.nav.closeLayer(p.state), p.nav.goUp(p.state), p.nav.layerOpen(p.state), p.state.setNav.open], [null, false, false, true]);
});

test('settings:<key> opens that section; Settings alone opens the first on a wide window and the list on a phone; leaving puts a phone back on its list', async () => {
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
  const sections = [{ key: 'general', label: 'General', cards: ['preferences'] }, { key: 'rates', label: 'Rates', cards: ['rates'] }];
  const shown = (nav, isWide) => { const now = settingsShown(sections, nav, isWide); return [now.mode, now.section.key]; };
  assert.deepEqual(shown({ key: '', open: false }, true), ['wide', 'general']);
  assert.deepEqual(shown({ key: '', open: false }, false), ['list', 'general']);
  assert.deepEqual(shown({ key: 'rates', open: true }, true), ['wide', 'rates']);
  assert.deepEqual(shown({ key: 'rates', open: true }, false), ['pane', 'rates']);
  // The section remembered from a wide window is not in front on a phone until it is opened.
  assert.deepEqual(shown({ key: 'rates', open: false }, false), ['list', 'rates']);
  // A name the server does not list: the first section, and a phone stays on its list.
  assert.deepEqual(shown({ key: 'nowhere', open: true }, true), ['wide', 'general']);
  assert.deepEqual(shown({ key: 'nowhere', open: true }, false), ['list', 'general']);
  // What is not a readable section, or names no card the page can draw, is left out.
  const ok = data => settingsSections({ status: 'ok', data });
  assert.deepEqual(ok({ sections: [null, 7, { key: 'a' }, { key: '', label: 'X', cards: ['rates'] }, { key: 'x', label: 'X', cards: ['nothing'] }, { key: 'rates', label: 'Rates', cards: ['rates', 'nothing'] }] }),
    [{ key: 'rates', label: 'Rates', icon: '', summary: '', cards: ['rates'] }]);
  assert.deepEqual([ok({}), ok({ sections: 'x' }), settingsSections({ status: 'loading', data: null })], [[], [], []]);
  // It survives a reload of the data: lg:reload starts state.settings afresh and leaves state.setNav alone.
  const reload = main.slice(main.indexOf("document.addEventListener('lg:reload'"), main.indexOf('// The last line of defence'));
  assert.ok(reload.includes("state.settings = { status: 'idle', data: null, message: '', clearing: false, editing: null };"));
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
  p.state.settings = { status: 'idle', data: null, message: '', clearing: false, editing: null };
  await p.show('settings');
  assert.ok(html().includes('id="setPane" data-section="rates"') && html().includes('Latest rates'));
});

test('the arrows move along the list, Home and End to its ends; the section\u2019s heading is asked to take the keyboard', async () => {
  wide = true;
  const { p, sections } = await screen();
  p.reset();
  await p.show('settings');
  const source = read('app/sections/settings.js');
  assert.ok(source.includes("if (item === null || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;"));
  assert.ok(source.includes("const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;"));
  assert.match(source, /function _choose\(key\) \{\n {2}state\.setNav = \{ key, open: true \};\n[^\n]*\n {2}focusNext\(_front\(\)\);\n {2}_repaint\(\);/);
  assert.ok(source.includes("const _front = () => (settingsWide() ? '#setPane' : '#setTitle');"));
  assert.equal(source.includes('function _back()'), false);   // the way back is the trail's link since 0.55 (core/places.js)
  assert.ok(read('app/core/nav.js').includes("focusNext('#setNav ' + byAttr('data-set', s.setNav.key));"));
  assert.ok(sections.length > 1);
});

test('the page holds none of the sections\u2019 names, and draws every card and every word through esc()', async () => {
  const source = read('app/sections/settings.js');
  const { sections } = await screen();
  for (const section of sections) {
    assert.equal(new RegExp(`['"\`>]${section.label}['"\`<]`).test(source), false, `settings.js names ${section.label}`);
    assert.equal(source.includes(`'${section.key}'`), false, `settings.js names the key ${section.key}`);
  }
  const { settingsHtml } = await load('app/sections/settings.js');
  const { state } = await load('app/core/state.js');
  wide = false;
  state.setNav = { key: '', open: false };
  const bad = '<img src=x onerror=1>';
  const out = settingsHtml({ status: 'ok', data: { nav_label: bad, back_label: bad, sections: [{ key: 'x"y', label: bad, icon: bad, summary: bad, cards: ['import'] }] } });
  assert.equal(out.includes('<img'), false);
  assert.equal(count(out, '&lt;img src=x onerror=1&gt;'), 3);
  state.setNav = { key: 'x"y', open: true };
  const pane = settingsHtml({ status: 'ok', data: { back_label: bad, sections: [{ key: 'x"y', label: bad, icon: '', summary: '', cards: ['import'] }] } });
  assert.equal(pane.includes('<img'), false);
  assert.ok(pane.includes('data-section="x&quot;y"'));
  state.setNav = { key: '', open: false };
  wide = true;
});

test('settings that could not be read: the sentence, Try again and Lock now; a server that names no section: every card as one page', async () => {
  const { settingsHtml } = await load('app/sections/settings.js');
  const failed = settingsHtml({ status: 'failed', data: null, message: 'No connection.' });
  assert.equal(text(failed), 'Settings No connection. Try again Lock now');
  assert.ok(failed.includes('id="settingsRetry"') && failed.includes('id="lockNow"'));
  assert.equal(text(settingsHtml({ status: 'loading', data: null, message: '' })), 'Settings Loading settings…');
  wide = true;
  const { s, p, html } = await screen();
  p.reset();
  await p.show('settings');
  const data = JSON.parse(JSON.stringify(s.runtime.get({ action: 'view_settings' }).data));
  delete data.sections;
  delete data.card_words;
  p.state.settings = { ...p.state.settings, data };
  await p.show('settings');
  const out = html();
  assert.ok(out.startsWith('<div class="ph"><h1>Settings</h1></div><div class="set-cols" id="setRoot">'));
  for (const piece of ['Preferences', 'Exchange rates', 'id="syncCard"', 'id="setImport"', 'id="lockNow"', 'id="conCard"', 'id="probCard"']) assert.ok(out.includes(piece), piece);
  assert.equal(out.includes('id="setNav"'), false);
});

test('a warning with a way: the server\u2019s label on a button that names the screen, escaped; without a link it is the plain warning', async () => {
  const { warning, message } = await load('_shared/components.js');
  const link = { label: 'Open Rates', icon: 'coins', section: 'settings:rates' };
  const out = warning('No rate for INR.', link);
  assert.match(out, /^<div class="msg warn" role="status"><svg[\s\S]*?<\/svg><div>No rate for INR\.<button type="button" class="link msg-go" data-jump="settings:rates"><svg[\s\S]*?<\/svg>Open Rates<\/button><\/div><\/div>$/);
  for (const none of [null, undefined, {}, { label: '', section: 'settings:rates' }, { label: 'Open', section: '' }, 'settings:rates']) assert.equal(warning('x', none), message('warn', 'x'));
  const bad = warning('<b>', { label: '<i>', icon: '', section: '"><script>' });
  assert.equal(/<b>|<i>|<script>/.test(bad), false);
  // One listener for every screen opens what the button names.
  assert.ok(read('app/main.js').includes("const way = e.target.closest?.('button[data-jump]') ?? null;\n    if (way !== null) document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: way.dataset.jump } }));"));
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

test('the stylesheet: the list beside the section from 900px, 44px targets, and the files stay within their lines', () => {
  const css = read('app/style/ledger-additions.css');
  assert.ok(css.includes('.set{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;align-items:start}'));
  assert.ok(css.includes('@media(min-width:900px){\n  .set{grid-template-columns:200px minmax(0,1fr);gap:24px}'));
  assert.ok(css.includes('.set-nav button{min-height:44px;'));
  assert.ok(css.includes('button.link.set-back{min-height:44px;') && css.includes('.msg button.link.msg-go{display:flex;min-height:44px;'));
  assert.match(read('app/core/utils.js'), /export const SETTINGS_WIDE = '\(min-width:900px\)';/);
  for (const file of ['app/sections/settings.js', 'app/sections/settings-cards.js', 'app/sections/settings-sync.js', 'api/settings-core.gs', 'api/settings-sections.gs', 'app/core/nav.js', 'app/main.js', 'app/style/ledger-additions.css']) {
    assert.ok(read(file).split('\n').length <= 500, file);
  }
  assert.ok(read('app/index.html').includes("'sections/settings-cards.js'"));
});
