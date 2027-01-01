// Settings as a list of sections (0.53), in a real browser: beside the section
// chosen on a wide window; on a phone the list, then one section with the way
// back. Every name in the list is one word, the server's. Choosing a section
// asks the server nothing; settings:<key> opens one from anywhere.
//
// Nothing here relies on timing: every step waits for what it expects to be on
// the page, and for the app to be idle. Positions are read with
// getBoundingClientRect, so the file holds as Chrome on Linux draws the page
// too (LEDGER_E2E_LINUX=1).
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, PHONE, DESKTOP } = require('./support/harness.cjs');

const WIDE = { width: 1800, height: 1000 };
const NARROW = { width: 320, height: 640 };

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

// The sections as the server lists them, asked of the backend itself (not through the page).
const listed = () => JSON.parse(JSON.stringify(app.standIn.runtime.get({ action: 'view_settings' }).data.sections));
const size = to => app.page.setViewport(to.width, to.height);
const open = section => app.page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: ${JSON.stringify(section)} } }))`);
const pane = key => app.page.waitFor(`document.querySelector('#setPane[data-section="${key}"]') !== null`, { message: `Settings to show ${key}` });
const focused = () => app.page.eval(`(() => { const n = document.activeElement; return n === null ? '' : n.id !== '' ? '#' + n.id : n.dataset.set !== undefined ? 'set:' + n.dataset.set : n.tagName.toLowerCase(); })()`);
// The page as it is when it has just been opened: nothing of Settings remembered (the session is the tab's, and stays).
const fresh = async () => { await app.page.reload(); await app.settled(); };
const hasFocus = what => app.page.waitFor(`(() => { const n = document.activeElement; const now = n === null ? '' : n.id !== '' ? '#' + n.id : n.dataset.set !== undefined ? 'set:' + n.dataset.set : n.tagName.toLowerCase(); return now === ${JSON.stringify(what)}; })()`, { message: `${what} to have the keyboard` });

// What Settings is made of on the page in front. Runs in the page.
function drawn() {
  const box = node => { if (node === null) return null; const r = node.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; };
  const seen = node => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(node).visibility !== 'hidden'; };
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const nav = document.getElementById('setNav'), pane = document.getElementById('setPane'), view = document.getElementById('view');
  const wrap = document.querySelector('.wrap');
  const style = getComputedStyle(wrap);
  return {
    mode: document.getElementById('setRoot')?.dataset.mode ?? '',
    nav: nav === null ? null : { tag: nav.tagName, label: nav.getAttribute('aria-label'), box: box(nav),
      items: [...nav.querySelectorAll('button[data-set]')].map(item => ({ key: item.dataset.set, label: text(item.querySelector('.set-l')), current: item.getAttribute('aria-current'), box: box(item),
        icon: item.firstElementChild.tagName.toLowerCase() === 'svg' && seen(item.firstElementChild), summary: item.querySelector('.set-s') !== null && seen(item.querySelector('.set-s')) ? text(item.querySelector('.set-s')) : '',
        chevron: seen(item.lastElementChild) && item.lastElementChild.tagName.toLowerCase() === 'svg' })) },
    pane: pane === null ? null : { key: pane.dataset.section, box: box(pane), title: text(document.getElementById('setTitle')), titleTag: document.getElementById('setTitle').tagName, back: [...view.querySelectorAll('.ph .crumbs a')].filter(seen).map(text),
      cards: [...pane.querySelectorAll('.card')].filter(seen).map(card => text(card.querySelector('.card-h h2'))),
      cardsRight: Math.max(...[...pane.querySelectorAll('.card')].filter(seen).map(card => Math.round(card.getBoundingClientRect().right))) },
    h1: [...view.querySelectorAll('h1')].filter(seen).map(text), h2: [...view.querySelectorAll('h2')].filter(seen).map(text),
    body: { left: Math.round(wrap.getBoundingClientRect().left + parseFloat(style.paddingLeft)), right: Math.round(wrap.getBoundingClientRect().right - parseFloat(style.paddingRight)) },
    over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
}

for (const to of [DESKTOP, WIDE]) {
  test(`at ${to.width}px the list stands at the left of the section chosen, every name one word, and each section shows its own cards across the body`, attempt(() => app, async () => {
    const page = app.page;
    await size(to);
    await fresh();
    await app.open('settings');
    const sections = listed();
    let now = await page.call(drawn);
    // Settings alone opens on the first section.
    assert.deepEqual([now.mode, now.pane.key, now.pane.title, now.pane.titleTag], ['wide', sections[0].key, sections[0].label, 'H1']);   // the section is the page's title, under the trail (0.55)
    assert.deepEqual([now.nav.tag, now.nav.label], ['NAV', 'Settings sections']);
    assert.deepEqual(now.nav.items.map(item => [item.key, item.label]), sections.map(section => [section.key, section.label]));
    for (const item of now.nav.items) {
      assert.match(item.label, /^\S+$/, `"${item.label}" is one word`);
      assert.ok(item.icon, `${item.key} has its icon`);
      assert.deepEqual([item.summary, item.chevron], ['', false], `${item.key}: the line and the arrow are the phone's`);
      assert.ok(item.box.height >= 44 && item.box.width >= 44, `${item.key} is ${item.box.width}x${item.box.height}`);
    }
    for (const section of sections) {
      await app.settingsSection(section.key);
      now = await page.call(drawn);
      const where = `${section.key} at ${to.width}px`;
      assert.deepEqual(now.h1, [section.label], where + ': the section is the page\u2019s one h1 (0.55)');
      assert.deepEqual(now.nav.items.filter(item => item.current === 'true').map(item => item.key), [section.key], where);
      assert.ok(now.pane.cards.length === section.cards.length && now.pane.cards.every(title => title !== ''), `${where}: ${now.pane.cards.join(' | ')}`);
      // The list at the left of the body, the section to the body's right edge.
      assert.ok(Math.abs(now.nav.box.left - now.body.left) <= 1, `${where}: the list starts at ${now.nav.box.left}, the body at ${now.body.left}`);
      assert.ok(now.nav.box.right <= now.pane.box.left, `${where}: the list ends at ${now.nav.box.right}, the section starts at ${now.pane.box.left}`);
      assert.ok(Math.abs(now.pane.box.right - now.body.right) <= 1, `${where}: the section ends at ${now.pane.box.right}, the body at ${now.body.right}`);
      // The cards themselves reach it: one card has the whole width, two stand side by side or one over the other.
      assert.ok(Math.abs(now.pane.cardsRight - now.body.right) <= 1, `${where}: the cards end at ${now.pane.cardsRight}, the body at ${now.body.right}`);
      assert.deepEqual(now.pane.back, ['Settings'], where);   // the trail's link (0.55)
      assert.equal(now.over, 0, where);
      await assertSound(page, `Settings, ${where}`);
    }
    await size(DESKTOP);
  }));
}

test('choosing a section asks the server nothing; the connection is checked when About is shown', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await fresh();
  await app.open('settings');
  await app.idle();
  const before = app.standIn.calls.length;
  for (const section of listed().filter(one => one.key !== 'about')) await app.settingsSection(section.key);
  await app.idle();
  assert.deepEqual(app.standIn.calls.slice(before).map(call => call.action), [], 'no request for a section that is chosen');
  await app.settingsSection('about');
  await app.says('#conCard', 'Connected');
  await app.idle();
  assert.deepEqual(app.standIn.calls.slice(before).map(call => call.action), ['ping']);
  await app.settingsSection('general');
  await app.settingsSection('about');
  await app.idle();
  assert.deepEqual(app.standIn.calls.slice(before).map(call => call.action), ['ping'], 'what the server said is still there the second time');
}));

for (const to of [PHONE, NARROW]) {
  test(`at ${to.width}px Settings is the list of sections; a tap shows one with the way back, and Back returns to the list with the keyboard on that section`, attempt(() => app, async () => {
    const page = app.page;
    await size(to);
    await app.open('home');
    await app.open('settings');
    const sections = listed();
    let now = await page.call(drawn);
    assert.deepEqual([now.mode, now.pane, now.h1, now.h2], ['list', null, ['Settings'], []]);
    assert.deepEqual(now.nav.items.map(item => [item.key, item.label, item.summary, item.current]), sections.map(section => [section.key, section.label, section.summary, 'false']));
    for (const item of now.nav.items) {
      assert.match(item.label, /^\S+$/);
      assert.ok(item.icon && item.chevron && item.summary !== '', `${item.key} has its icon, its line and its arrow`);
      assert.ok(item.box.height >= 44, `${item.key} is ${item.box.height}px high`);
    }
    assert.equal(now.over, 0);
    await assertSound(page, `Settings, the list at ${to.width}px`);
    for (const section of sections) {
      await page.click(`#setNav [data-set="${section.key}"]`);
      await pane(section.key);
      await app.settled();
      now = await page.call(drawn);
      const where = `${section.key} at ${to.width}px`;
      assert.deepEqual([now.mode, now.nav, now.pane.back, now.h1], ['pane', null, ['Settings'], [section.label]], where);   // the trail is one link back on a phone (0.55)
      assert.equal(now.pane.cards.length, section.cards.length - (section.cards.includes('import') ? 1 : 0), where);   // no Import on a phone (0.71)
      assert.equal(now.over, 0, where);
      await hasFocus('#setTitle');
      await assertSound(page, `Settings, ${where}`);
      await page.click('#view .ph .crumbs a');
      await page.locate('#setNav');
      await hasFocus('set:' + section.key);
    }
    await size(DESKTOP);
  }));
}

test('on a phone Escape and the browser\u2019s Back leave a section for the list, after what is open in it', attempt(() => app, async () => {
  const page = app.page;
  await size(PHONE);
  await app.open('home');
  await app.open('settings');
  await page.click('#setNav [data-set="general"]');
  await pane('general');
  await app.settled();
  // A value being changed is put away first.
  await page.click('#setPane [data-edit]');
  await page.locate('#setValue');
  await page.press('Escape');
  await page.waitFor(`document.getElementById('setValue') === null && document.getElementById('setPane') !== null`, { message: 'the editor to close and the section to stay' });
  await page.press('Escape');
  await page.locate('#setNav');
  await hasFocus('set:general');
  assert.equal((await page.call(drawn)).mode, 'list');
  // Escape on the list does nothing more.
  await page.press('Escape');
  assert.equal(await page.eval(`document.getElementById('setNav') !== null && document.querySelector('#view h1').textContent`), 'Settings');
  // The browser's own Back, from a section: the list, still in Settings.
  await page.click('#setNav [data-set="security"]');
  await pane('security');
  await app.settled();
  await page.eval('history.back()');
  await page.locate('#setNav');
  await hasFocus('set:security');
  assert.equal(await page.eval(`document.querySelector('[data-section="settings"][aria-current="page"]') !== null || document.getElementById('moreToggle').getAttribute('aria-current') === 'page'`), true);
  // Left and opened again, a phone starts from the list.
  await page.click('#setNav [data-set="rates"]');
  await pane('rates');
  await app.open('home');
  await app.open('settings');
  assert.equal((await page.call(drawn)).mode, 'list');
  await size(DESKTOP);
}));

test('settings:<key> opens that section from anywhere, on a wide window and on a phone; the section chosen stays through a reload of the data', attempt(() => app, async () => {
  const page = app.page;
  for (const to of [DESKTOP, PHONE]) {
    await size(to);
    await app.open('home');
    await open('settings:rates');
    await pane('rates');
    await app.settled();
    const now = await page.call(drawn);
    assert.deepEqual([now.mode, now.pane.title, now.h1], [to === DESKTOP ? 'wide' : 'pane', 'Rates', ['Rates']], `${to.width}px`);
    await app.says('#setPane', 'Latest rates');
    // Every screen is asked for again (as after a change): Rates is still the one in front.
    await page.eval(`document.dispatchEvent(new CustomEvent('lg:reload'))`);
    await app.settled();
    await pane('rates');
    await app.says('#setPane', 'Latest rates');
    // A name the server does not list opens Settings as it opens by itself.
    await app.open('home');
    await open('settings:nowhere');
    await page.waitFor(`document.getElementById('setRoot') !== null && document.getElementById('setRoot').dataset.mode !== undefined`, { message: 'Settings to be drawn' });
    await app.settled();
    assert.equal((await page.call(drawn)).mode, to === DESKTOP ? 'wide' : 'list', `${to.width}px`);
  }
  // On a wide window the section chosen is remembered while the page is open; nothing of it is kept on the device.
  await size(DESKTOP);
  await app.open('settings');
  await app.settingsSection('security');
  await app.open('home');
  await app.open('settings');
  assert.equal((await page.call(drawn)).pane.key, 'security');
  assert.deepEqual(await page.eval(`Object.keys(localStorage).filter(key => /set|nav/i.test(key) && key !== 'lg_section')`), []);
}));

test('the keyboard alone: Tab reaches the list, the arrows move along it, Enter opens a section and its heading takes the keyboard, Tab goes on into it', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await app.open('home');
  await app.open('settings');
  await app.settingsSection('general');
  const keys = listed().map(section => section.key);
  // From the top of the page, Tab comes to the list's first section after the navigation and the bar.
  await page.eval(`document.getElementById('skipLink').focus()`);
  let reached = false;
  for (let presses = 0; presses < 40 && !reached; presses++) { await page.press('Tab'); reached = await focused() === 'set:' + keys[0]; }
  assert.ok(reached, 'Tab reaches the list of sections');
  await page.press('Tab');
  assert.equal(await focused(), 'set:' + keys[1], 'Tab moves along the list too');
  await page.press('ArrowDown');
  assert.equal(await focused(), 'set:' + keys[2]);
  await page.press('ArrowUp');
  await page.press('ArrowUp');
  assert.equal(await focused(), 'set:' + keys[0]);
  await page.press('ArrowUp');
  assert.equal(await focused(), 'set:' + keys.at(-1), 'the arrows go round');
  await page.press('Home');
  assert.equal(await focused(), 'set:' + keys[0]);
  await page.press('End');
  assert.equal(await focused(), 'set:' + keys.at(-1));
  // The arrows only move the keyboard: the section in front is still the first.
  assert.equal((await page.call(drawn)).pane.key, 'general');
  await page.eval(`document.querySelector('#setNav [data-set="security"]').focus()`);
  await page.press('Enter');
  await pane('security');
  // (The section itself, which its title names: on a wide window the title stands above the list, 0.55. The ring is on the title.)
  await hasFocus('#setPane');
  assert.equal(await page.eval(`(() => { const s = getComputedStyle(document.getElementById('setTitle')), p = getComputedStyle(document.activeElement); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2 && p.outlineStyle === 'none'; })()`), true, 'the heading shows that the section has the keyboard');
  await page.press('Tab');
  assert.equal(await page.eval(`document.getElementById('setPane').contains(document.activeElement)`), true, 'Tab goes on into the section');
  assert.equal(await focused(), '#lockNow');
  await assertSound(page, 'Settings, by keyboard');
}));

test('Import is opened from Data, and its Back button returns to Data', attempt(() => app, async () => {
  const page = app.page;
  for (const to of [DESKTOP]) {
    await size(to);
    await app.open('home');
    await app.openSettings('data');
    await page.click('#setImport [data-go]');
    await app.says('#view h1', 'Import');
    await page.locate('#impRoot [data-go="settings:data"]');
    await app.idle();
    await page.click('#impRoot [data-go="settings:data"]');
    await pane('data');
    await app.settled();
    assert.equal((await page.call(drawn)).pane.title, 'Data', `${to.width}px`);
  }
  await size(DESKTOP);
}));

test('a screen that says an exchange rate is missing has a button that lands on Settings \u2192 Rates, where the fetch is', attempt(() => app, async () => {
  const page = app.page;
  // The rupee loses its rates: the book has a rupee account, so Accounts and Home now leave it out and say so.
  const ctx = app.standIn.runtime.ctx;
  const sheet = ctx.ratesSheet_();
  const at = sheet.rows[0].indexOf('currency_code');
  sheet.rows = sheet.rows.filter((row, index) => index === 0 || row[at] !== 'INR');
  ctx.bumpDataVersion_();
  for (const to of [DESKTOP, PHONE]) {
    await size(to);
    await app.open('accounts');
    await page.eval(`document.dispatchEvent(new CustomEvent('lg:reload'))`);
    await app.settled();
    await app.says('#view .msg.warn', 'Fetch today\u2019s rates in Settings.');
    const way = await page.eval(`(() => { const b = document.querySelector('#view .msg.warn button[data-jump]'); const r = b.getBoundingClientRect(); return { to: b.dataset.jump, words: b.textContent.trim(), width: r.width, height: r.height }; })()`);
    assert.deepEqual([way.to, way.words], ['settings:rates', 'Open Rates']);
    assert.ok(way.width >= 44 && way.height >= 44, `the button is ${way.width}x${way.height}`);
    await assertSound(page, `Accounts with a missing rate at ${to.width}px`);
    await page.click('#view .msg.warn button[data-jump]');
    await pane('rates');
    await app.settled();
    const now = await page.call(drawn);
    assert.deepEqual([now.mode, now.pane.title], [to === DESKTOP ? 'wide' : 'pane', 'Rates'], `${to.width}px`);
    // The keyboard came along: it is on the section (a wide window) or on its heading (a phone).
    await hasFocus(to === DESKTOP ? '#setPane' : '#setTitle');
    await page.locate('#ratesFetch');
    assert.equal(await page.eval(`document.querySelector('[data-section="settings"][aria-current="page"]') !== null || document.getElementById('moreToggle').getAttribute('aria-current') === 'page'`), true);
    await assertSound(page, `Settings on Rates at ${to.width}px`);
  }
  await size(DESKTOP);
}));

test('Appearance: a theme and a mode change every colour at once, are remembered through a reload, and Match device follows the device', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await open('settings:general');
  await pane('general');
  // What is drawn, not what is written: the page, a panel, the main colour, a dropdown’s arrow, the window’s own bar.
  const look = () => page.eval(`(() => { const of = (sel, what) => getComputedStyle(document.querySelector(sel))[what];
    return [of('body', 'backgroundColor'), of('#setPane .card', 'backgroundColor'), of('#setTitle', 'color'), of('#markSide', 'backgroundColor'), of('#tabNav [aria-current] svg', 'color'), getComputedStyle(document.documentElement).getPropertyValue('--chevron'), document.querySelector('meta[name="theme-color"]').content]; })()`);
  const set = () => page.eval(`[document.documentElement.dataset.palette, document.documentElement.dataset.theme, document.getElementById('themePick').textContent, document.querySelector('#modePick [aria-pressed="true"]').textContent]`);
  // (The device's change reaches a page as it draws, and an idle page here draws nothing until a picture of it is taken.)
  const device = async mode => { await page.setMedia({ dark: mode === 'dark', reducedMotion: true }); await page.send('Page.captureScreenshot', { format: 'png' }); };
  const pick = async (key, label) => {
    await page.click('#themePick');
    await page.waitFor('!document.getElementById("themePickList").hidden');
    await page.click(`[data-swatch="${key}"]`);
    await page.waitFor(`document.getElementById('themePick').textContent === ${JSON.stringify(label)}`);
    assert.equal(await focused(), '#themePick', 'the keyboard stays on the field');
  };
  await device('light');
  await page.click('[data-mode="light"]');
  const seen = [await look()];
  for (const [key, label] of [['ocean', 'Ocean'], ['plum', 'Plum'], ['graphite', 'Graphite']]) {
    await pick(key, label);
    assert.deepEqual(await set(), [key, 'light', label, 'Light']);
    seen.push(await look());
  }
  await page.click('[data-mode="dark"]');
  assert.deepEqual(await set(), ['graphite', 'dark', 'Graphite', 'Dark']);
  seen.push(await look());
  // (A card is white in every light theme.)
  for (const at of [0, 2, 3, 4, 5, 6]) assert.equal(new Set(seen.map(one => one[at])).size, 5, `${at}: ${seen.map(one => one[at]).join(' | ')}`);
  await page.reload();
  await app.settled();
  await open('settings:general');
  await pane('general');
  assert.deepEqual([await set(), await look()], [['graphite', 'dark', 'Graphite', 'Dark'], seen[4]]);
  // The button in the bar is the same choice.
  await page.click('#themeToggle');
  assert.deepEqual(await set(), ['graphite', 'light', 'Graphite', 'Light']);
  await page.click('[data-mode="device"]');
  await device('dark');
  await page.waitFor(`document.documentElement.dataset.theme === 'dark'`, { message: 'the app to follow the device' });
  assert.deepEqual(await set(), ['graphite', 'dark', 'Graphite', 'Match device']);
  await device('light');
  await page.waitFor(`document.documentElement.dataset.theme === 'light'`);
  for (const [name, to] of [['a phone', PHONE], ['320px', NARROW]]) {
    await size(to);
    await open('settings:general');
    await pane('general');
    await page.click('#themePick');
    await assertSound(page, `Appearance on ${name}`);
    await page.press('Escape');
    assert.equal(await page.eval('document.getElementById("themePickList").hidden'), true);
  }
  await size(DESKTOP);
  // (The screen is drawn again for the wider window, with its next frame: a list opened before that is shut by it.)
  await page.send('Page.captureScreenshot', { format: 'png' });
  await open('settings:general');
  await pane('general');
  await pick('ember', 'Ember');
  assert.deepEqual(await look(), seen[0]);
  await page.setMedia({});
}));
