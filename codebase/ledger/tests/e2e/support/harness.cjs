// What every end-to-end test file starts with: its own stand-in backend, its
// own Chrome and a signed-out tab, all on a fixed "today"; the things the
// tests do over and over (sign in, open a section, look the page over); and
// what is saved when a test fails.
//
//   const { start, attempt } = require('./support/harness.cjs');
//   let app;
//   before(async () => { app = await start(); });
//   after(() => app.stop());
//   test('…', attempt(() => app, async () => { await app.signIn(); … }));
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch, until } = require('./browser.cjs');
const { startStandIn, PIN, CODE, SEEDS } = require('../../support/stand-in-server.cjs');

// The day every test runs on, on both sides: the backend's clock and the page's.
const TODAY = '2026-12-15';
const START = Date.parse(`${TODAY}T10:00:00Z`);
const ARTIFACTS = path.resolve(__dirname, '../artifacts');

const PHONE = { width: 375, height: 812 };
const TABLET = { width: 768, height: 1024 };
const DESKTOP = { width: 1280, height: 800 };
const WIDE = { width: 1920, height: 1080 };

// Hosts the page asks for that are not part of the app, and are refused here
// like every other host: the fonts and the address lookup at sign-in. The app
// has to work without them; any other outside host fails the test.
const EXPECTED_OUTSIDE = ['fonts.googleapis.com', 'fonts.gstatic.com', 'ipapi.co'];

// True in the page while no request is on its way and no screen says "Loading…" or is being asked for again behind what it shows (0.48): none that shows, and (since
// 0.47) none behind the screen for the screens likely to be opened next (core/prefetch.js).
const IDLE = `() => ['busyBar', 'loadingOverlay'].every(id => { const n = document.getElementById(id); return n === null || n.classList.contains('hidden'); })
  && document.documentElement.dataset.prefetch !== 'busy'
  && document.querySelector('#view[aria-busy="true"]') === null
  && ![...document.querySelectorAll('#view p.mut[role="status"]')].some(p => p.textContent.trim().startsWith('Loading'))`;

// `seed` names the sheet the stand-in starts with: 'sample' (stand-in-seed.cjs),
// or 'empty' for a book with no account (stand-in-seed-empty.cjs).
// `linux` (or LEDGER_E2E_LINUX=1, which run-e2e.cjs sets for a second run of the layout files) draws the page as
// Chrome on Linux or Windows does, which is where CI runs: a scrollbar that takes 15px of the window (so
// clientWidth is 15px less than the width the media queries see) and a wide fallback font in place of the app's.
// A layout that holds here holds there; one that only fits by the width of this computer's font does not.
const LINUX_STYLE = 'html{overflow-y:scroll!important}::-webkit-scrollbar{width:15px;height:15px;background:#8884}::-webkit-scrollbar-thumb{background:#888}'
  + '*,*::before,*::after{font-family:Verdana,"DejaVu Sans",sans-serif!important}';
const AS_LINUX = `(() => {
  const add = () => { if (document.documentElement === null || document.getElementById('e2e-linux') !== null) return false;
    const style = document.createElement('style'); style.id = 'e2e-linux'; style.textContent = ${JSON.stringify(LINUX_STYLE)}; document.documentElement.appendChild(style); return true; };
  if (!add()) new MutationObserver((_, seen) => { if (add()) seen.disconnect(); }).observe(document, { childList: true });
})();`;

async function start({ width = DESKTOP.width, height = DESKTOP.height, seed = 'sample', linux = process.env.LEDGER_E2E_LINUX === '1', today = TODAY, site = null } = {}) {
  // `site` is an app that is already served, for the release test (e2e-testing/): { pageUrl, pin, code, online, fonts, own,
  // clockOffset, close }. No stand-in is started for it, and what only a stand-in can do (its calls) is not there.
  // `today` (yyyy-MM-dd) is another day for a file about one: a new year (keep.e2e.cjs).
  const offset = site !== null ? site.clockOffset : START + Date.parse(today) - Date.parse(TODAY) - Date.now();
  const clock = { get now() { return Date.now() + offset; } };
  const standIn = site !== null ? { pageUrl: site.pageUrl, serve: {}, calls: [], close: site.close } : await startStandIn({ clock, seed: SEEDS[seed] });
  const pin = site?.pin ?? PIN, code = site === null ? CODE : site.code;
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-e2e-downloads-'));
  let browser;
  try { browser = await launch({ clockOffset: offset, online: site?.online === true, fonts: site?.fonts === true }); }
  catch (error) { await standIn.close(); throw error; }
  const app = {
    standIn, browser, downloads,
    page: null,
    pages: [],

    async newPage(size = { width, height }) {
      const page = await browser.newPage({ ...size, downloads });
      page.own = site?.own ?? [];
      page.patience = site?.patience ?? page.patience;
      if (linux) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: AS_LINUX });
      if (process.env.LEDGER_E2E_TRACE === '1') trace(page);
      app.pages.push(page);
      return page;
    },

    // Opens the app in `page` and unlocks it with the stand-in's own PIN and
    // code, typed on the keyboard. Ends on the section the app opens with.
    async signIn(page = app.page) {
      await page.goto(standIn.pageUrl);
      await app.unlock(page);
    },

    async unlock(page = app.page) {
      await page.fill('#pinInput', pin);
      // (The code is asked for only when it is switched on.)
      if (await page.eval(`(document.getElementById('totpInput')?.getClientRects().length ?? 0) > 0`)) await page.fill('#totpInput', code);
      await page.press('Enter');
      await app.settled(page);
    },

    // Nothing is being fetched and nothing still says "Loading…": the thin
    // bar and the overlay are gone, so what is on screen is not about to change.
    idle: (page = app.page) => page.waitFor(`(${IDLE})()`, { message: 'the app to stop loading' }),

    // The section is on screen with its heading, and the app is idle.
    settled: (page = app.page) => page.waitFor(`(() => {
      const view = document.getElementById('view');
      return view !== null && !view.classList.contains('hidden') && view.querySelector('h1') !== null && (${IDLE})();
    })()`, { message: 'the section to be drawn' }),

    // Presses the way to a section in the navigation that is on screen, and waits for nothing: the side bar and its tabs
    // on a wide window, the dock (and its More sheet) on a phone.
    async press(key, page = app.page) {
      const shown = sel => page.eval(`(() => { const n = document.querySelector(${JSON.stringify(sel)}); if (!n) return false; const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0; })()`);
      if (await shown(`#tabNav [data-section="${key}"]`)) await page.click(`#tabNav [data-section="${key}"]`);
      else if (await shown(`#dock [data-section="${key}"]`)) await page.click(`#dock [data-section="${key}"]`);
      else if (await shown(`#subNav [data-section="${key}"]`)) await page.click(`#subNav [data-section="${key}"]`);
      // Alerts is opened by the bell, which is there while it has something to say.
      else if (key === 'alerts') await page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'alerts' } }))`);
      // Another screen of a place (0.94): the place in the menu, then its tab; on a phone what the dock has no room for is under More.
      else {
        const first = Object.entries(PLACES).find(([, keys]) => keys.includes(key))?.[0] ?? key;
        if (await shown(`#tabNav [data-section="${first}"]`) || await shown(`#dock [data-section="${first}"]`)) {
          await page.click(await shown(`#tabNav [data-section="${first}"]`) ? `#tabNav [data-section="${first}"]` : `#dock [data-section="${first}"]`);
          await page.click(`#subNav [data-section="${key}"]`);
        } else { await page.click('#moreToggle'); await page.click(`#moreGrid [data-section="${key}"]`); }
      }
    },

    // Opens a section and waits until it is drawn.
    async open(key, page = app.page) {
      await app.press(key, page);
      await page.waitFor(`document.querySelector('[data-section="${key}"][aria-current="page"]') !== null || ${JSON.stringify(key)} === 'alerts'`, { message: `${key} to be the current section` });
      await app.settled(page);
    },

    // Settings on one of its sections (0.53), chosen from its list: beside the section on a wide window, the
    // screen itself on a phone (from another section there, by the way back first).
    async settingsSection(key, page = app.page) {
      await page.waitFor(`document.getElementById('setNav') !== null || document.getElementById('setPane') !== null`, { message: 'the sections of Settings' });
      if (await page.eval(`document.querySelector('#setPane[data-section="${key}"]') === null`)) {
        if (await page.eval(`document.getElementById('setNav') === null`)) { await page.click('.ph .crumbs a'); await page.locate('#setNav'); }
        await page.click(`#setNav [data-set="${key}"]`);
      }
      await page.waitFor(`document.querySelector('#setPane[data-section="${key}"]') !== null`, { message: `Settings to show ${key}` });
      await app.settled(page);
    },

    // Opens Settings and that section of it.
    async openSettings(key, page = app.page) {
      await app.open('settings', page);
      await app.settingsSection(key, page);
    },

    // The sections Settings lists, as the page drew them from the server's answer (Settings is in front).
    async settingsKeys(page = app.page) {
      await page.waitFor(`document.getElementById('setNav') !== null || document.getElementById('setPane') !== null`, { message: 'the sections of Settings' });
      if (await page.eval(`document.getElementById('setNav') === null`)) { await page.click('.ph .crumbs a'); await page.locate('#setNav'); }
      return page.eval(`[...document.querySelectorAll('#setNav [data-set]')].map(node => node.dataset.set)`);
    },

    // Every screen of `keys` in turn, each handed to `look` by name once it is drawn; Settings, which shows one
    // of its sections at a time (0.53), is handed over as it opens and then once for each section.
    async visit(keys, look, page = app.page) {
      for (const key of keys) {
        await app.open(key, page);
        await look(key, key);
        if (key !== 'settings') continue;
        for (const part of await app.settingsKeys(page)) { await app.settingsSection(part, page); await look(`settings: ${part}`, key); }
      }
    },

    // Opens the form for a new transaction the way the screen in front offers
    // it: the raised + of the phone's dock, or on a wide window the New
    // transaction button beside the title of Transactions (the form is part
    // of Transactions, not a section: 0.39; in the title row since 0.41).
    async newTransaction(page = app.page) {
      const dock = await page.eval(`(() => { const n = document.querySelector('#dock [data-section="add"]'); if (!n) return false; const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0; })()`);
      if (dock) await page.click('#dock [data-section="add"]');
      else { await app.open('transactions', page); await page.click('#txRoot .ph-acts > button.primary'); }
      await app.says('#view h1', 'New transaction', page);
      await page.locate('#addAmount');
      await app.settled(page);
    },

    // Presses one of the actions above the Transactions list.
    async action(selector, page = app.page) {
      await app.idle(page);
      await page.click('.tx-act ' + selector);
    },

    // What a part of the page says, as one line.
    text: (selector = '#view', page = app.page) => page.eval(`(document.querySelector(${JSON.stringify(selector)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`),

    // Waits until that part of the page says `words`, and answers all it says.
    says: (selector, words, page = app.page) => page.waitFor(
      `(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (n === null || n.getBoundingClientRect().height === 0) return null; const t = n.innerText.replace(/\\s+/g, ' ').trim(); return t.includes(${JSON.stringify(words)}) ? t : null; })()`,
      { message: `${selector} to say "${words}"` }),

    // Waits for the toast at the foot of the page to say `words`.
    toast: (words, page = app.page) => app.says('#msgBanner', words, page),

    // Takes the network away, or gives it back. The stand-in drops every
    // connection, so nothing gets an answer whoever asks (the page or its
    // service worker), and the browser is told it is offline. The connection
    // goes first and comes back first, so the app never hears "online" while
    // nothing can be reached.
    async setOffline(offline, page = app.page) {
      standIn.serve.down = offline;
      await page.setOffline(offline);
    },

    // The calls the backend has had for `action` (stand-in-server.cjs).
    calls: action => standIn.calls.filter(call => call.action === action),

    async stop() {
      await browser.close().catch(() => {});
      await standIn.close().catch(() => {});
      fs.rmSync(downloads, { recursive: true, force: true });
    },
  };
  try { app.page = await app.newPage(); }
  catch (error) { await app.stop(); throw error; }
  return app;
}

// LEDGER_E2E_TRACE=1 prints every step a test takes in the page and how long it took.
function trace(page) {
  for (const name of ['goto', 'reload', 'click', 'fill', 'type', 'press', 'choose', 'setFiles', 'setViewport', 'setOffline', 'waitFor']) {
    const real = page[name].bind(page);
    let depth = 0;
    page[name] = async (...args) => {
      const began = Date.now();
      depth++;
      try { return await real(...args); }
      finally { if (--depth === 0) console.error(`  ${String(Date.now() - began).padStart(5)} ms  ${name}(${(args[0] === '#pinInput' || args[0] === '#resetPin' ? [args[0], '(hidden)'] : args).map(arg => (typeof arg === 'object' ? JSON.stringify(arg) : String(arg).replace(/\s+/g, ' ').slice(0, 90))).join(', ')})`); }
    };
  }
}

// What must hold on any screen of the app. Answers a list of what is wrong
// (empty when nothing is). Runs in the page.
function lookOver(heading = true) {
  const wrong = [];
  const seen = node => {
    const r = node.getBoundingClientRect();
    const s = getComputedStyle(node);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && node.closest('[hidden], [inert]') === null;
  };
  const named = node => `${node.tagName.toLowerCase()}${node.id ? '#' + node.id : ''}${typeof node.className === 'string' && node.className ? '.' + node.className.trim().split(/\s+/).join('.') : ''} "${(node.getAttribute('aria-label') || node.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30)}"`;

  const headings = [...document.querySelectorAll('h1')].filter(seen);
  if (heading && headings.length !== 1) wrong.push(`${headings.length} visible h1 (${headings.map(h => h.textContent.trim()).join(' | ')})`);

  // Against the room the page can use: without the scrollbar a Linux Chrome takes 15px for.
  const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (overflow > 0) wrong.push(`the page is ${overflow}px wider than the window`);

  // A date field left to the browser is wider than its place on an iPhone, with its date in the middle (0.80). Chrome does not show it, so the cause is looked for.
  for (const n of document.querySelectorAll('input[type="date"], input[type="datetime-local"]')) if (seen(n) && getComputedStyle(n).appearance !== 'none') wrong.push(`a date field an iPhone would draw its own way: ${named(n)}`);

  // Every control is at least 44px each way. Exempt: a link inside a sentence,
  // the skip link (off screen until it has the focus), and a tick box or radio
  // button whose label is the 44px target.
  for (const node of document.querySelectorAll('button, a[href], select, input, textarea, summary, [role="button"]')) {
    if (!seen(node) || node.disabled || node.type === 'hidden') continue;
    if (node.id === 'skipLink') continue;
    if (node.tagName === 'A' && getComputedStyle(node).display === 'inline') continue;
    let box = node.getBoundingClientRect();
    if (node.type === 'checkbox' || node.type === 'radio') {
      const label = node.closest('label') ?? (node.id ? document.querySelector(`label[for="${node.id}"]`) : null);
      if (label !== null) box = label.getBoundingClientRect();
    }
    if (box.width < 43.5 || box.height < 43.5) wrong.push(`control under 44px: ${named(node)} is ${Math.round(box.width)}x${Math.round(box.height)}`);
  }

  const text = document.body.innerText;
  for (const bad of ['undefined', 'NaN', '[object']) if (text.includes(bad)) wrong.push(`"${bad}" is on screen: …${text.slice(Math.max(0, text.indexOf(bad) - 40), text.indexOf(bad) + 40).replace(/\s+/g, ' ')}…`);
  return [...new Set(wrong)];
}

// Fails the test with everything that is wrong on the screen in front, the
// errors the page has logged, and any host it should not have asked for.
// `heading` false is for a sheet over the page: the page behind it, and its h1, cannot be reached.
// Presses the three dots of the row on screen whose words include `name` (0.89): its own button, or the row itself
// when it has nothing but its menu. Resolves once the menu floats over the page.
// The places of the menu that have more than one screen, by the first of them (app/sections/sections.js, GROUPS).
const PLACES = { budget: ['recurring', 'forecast', 'goals'], debts: ['owed'], insights: ['explore'], accounts: ['payees', 'beneficiaries', 'projects', 'categories', 'settings'] };

// Brings the row whose words include `name` on screen (0.99): a long list starts as closed groups, or stops at a few
// rows with "Show all", so what holds the row is opened first, the way a person would.
async function reveal(page, list, name = '') {
  const FOUND = `[...document.querySelectorAll(${JSON.stringify(list + ' .row')})].some(row => row.matches('.tap:not(.grp)') && row.textContent.includes(${JSON.stringify(name)}))`;
  await page.waitFor(`document.querySelector(${JSON.stringify(list)}) !== null`, { message: list });
  for (let tries = 0; tries < 8 && !(await page.eval(FOUND)); tries++) {
    const pressed = await page.eval(`(() => { const shut = document.querySelector('#view .grp[aria-expanded="false"], #view .cat-fold[aria-expanded="false"], #view [data-group][aria-expanded="false"], #view .cat-fold[aria-expanded="false"], #view #planAll[aria-expanded="false"]'); if (shut === null) return false; shut.click(); return true; })()`);
    if (!pressed) break;
    await new Promise(done => setTimeout(done, 60));
  }
  await page.waitFor(FOUND, { message: `the row ${name}` });
}

// Opens every closed group of the screen in front, and a list that stops at a few rows, for a test that reads all of it.
async function openGroups(page) {
  for (let tries = 0; tries < 60; tries++) {
    const pressed = await page.eval(`(() => { const shut = document.querySelector('#view [data-group][aria-expanded="false"], #view .cat-fold[aria-expanded="false"], #view #planAll[aria-expanded="false"]'); if (shut === null) return false; shut.click(); return true; })()`);
    if (!pressed) return;
    await new Promise(done => setTimeout(done, 30));
  }
}

async function openMenu(page, list, name = '') {
  const MENU = `document.querySelector('#view .row-acts[data-floating]')`;
  await reveal(page, list, name);
  await page.eval(`(() => { const row = [...document.querySelectorAll(${JSON.stringify(list + ' .row.tap:not(.grp)')})].find(node => node.textContent.includes(${JSON.stringify(name)}));
    row.scrollIntoView({ block: 'center', behavior: 'instant' }); const own = row.closest('.row-w')?.querySelector('.more-b') ?? row; if (own.getAttribute('aria-expanded') !== 'true') own.click(); })()`);
  await page.waitFor(`${MENU} !== null`, { message: `the menu of ${name}` });
}

async function assertSound(page, label, { heading = true } = {}) {
  const wrong = await page.call(lookOver, heading);
  wrong.push(...page.errors);
  const strangers = [...new Set(page.outside)].filter(host => !EXPECTED_OUTSIDE.includes(host) && !page.own.includes(host));
  if (strangers.length > 0) wrong.push(`the page asked for outside hosts: ${strangers.join(', ')}`);
  if (wrong.length > 0) throw new Error(`${label}:\n  - ${wrong.join('\n  - ')}`);
}

// Wraps a test: when it fails, a screenshot of every tab and what each tab's
// console said are saved under tests/e2e/artifacts/, and the path is printed.
function attempt(getApp, body) {
  return async t => {
    try { await body(t); }
    catch (error) {
      const app = getApp();
      if (app !== undefined && app !== null) {
        const stem = path.join(ARTIFACTS, `${path.basename(require.main?.filename ?? 'test', '.cjs')}${process.env.LEDGER_E2E_LINUX === '1' ? '-linux' : ''}--${t.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 80)}`);
        fs.mkdirSync(ARTIFACTS, { recursive: true });
        for (const [index, page] of app.pages.entries()) {
          const base = app.pages.length === 1 ? stem : `${stem}--tab${index + 1}`;
          await page.screenshot(`${base}.png`).catch(() => {});
          fs.writeFileSync(`${base}.log`, [`${error.stack ?? error}`, '', '--- console ---', ...page.console.map(line => `[${line.type}] ${line.text}`), '', '--- backend calls ---', ...app.standIn.calls.map(call => `${call.method} ${call.action}`)].join('\n'));
        }
        console.error(`\nSaved a screenshot and the console of the failed test: ${stem}.png / .log`);
      }
      throw error;
    }
  };
}

module.exports = { start, attempt, assertSound, openMenu, openGroups, reveal, lookOver, until, TODAY, PHONE, TABLET, DESKTOP, WIDE, PIN, CODE, ARTIFACTS, EXPECTED_OUTSIDE };
