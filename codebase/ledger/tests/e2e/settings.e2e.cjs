// Settings as one page (1.7), in a real browser: rows in groups, each a name,
// its value and one control. What a row opens stands beside the rows on a wide
// window and comes over them in a sheet under 900px. Opening one asks the
// server nothing; settings:<key> opens one from anywhere.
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
const TABLET = { width: 820, height: 1180 };

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

// The sections as the server lists them, asked of the backend itself (not through the page).
const listed = () => JSON.parse(JSON.stringify(app.standIn.runtime.get({ action: 'view_settings' }).data.sections));
const size = to => app.page.setViewport(to.width, to.height);
const open = section => app.page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: ${JSON.stringify(section)} } }))`);
const pane = async key => {
  await app.page.waitFor(`document.querySelector('#setPane[data-section="${key}"]') !== null`, { message: `Settings to show ${key}` });
  await app.page.waitFor(`document.getAnimations().every(one => one.playState !== 'running' || one.effect.getComputedTiming().iterations === Infinity)`, { message: 'the sheet to have come up' });
};
const focused = () => app.page.eval(`(() => { const n = document.activeElement; return n === null ? '' : n.id !== '' ? '#' + n.id : n.dataset.set !== undefined ? 'set:' + n.dataset.set : n.tagName.toLowerCase(); })()`);
// The page as it is when it has just been opened: nothing of Settings remembered (the session is the tab's, and stays).
const fresh = async () => { await app.page.reload(); await app.settled(); };
const hasFocus = what => app.page.waitFor(`(() => { const n = document.activeElement; const now = n === null ? '' : n.id !== '' ? '#' + n.id : n.dataset.set !== undefined ? 'set:' + n.dataset.set : n.tagName.toLowerCase(); return now === ${JSON.stringify(what)}; })()`, { message: `${what} to have the keyboard` });

// What Settings is made of on the page in front. Runs in the page.
function drawn() {
  const box = node => { const r = node.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; };
  const seen = node => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(node).visibility !== 'hidden'; };
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const nav = document.getElementById('setNav'), pane = document.getElementById('setPane'), sheet = document.getElementById('setSheet');
  const wrap = document.querySelector('.wrap'), style = getComputedStyle(wrap);
  return {
    mode: document.getElementById('setRoot')?.dataset.mode ?? '',
    groups: [...nav.querySelectorAll('.set-g')].map(group => [text(group.querySelector('h2')), [...group.querySelectorAll('.set-r')].filter(seen).map(row => text(row.querySelector('.set-l')))]),
    rows: [...nav.querySelectorAll('.set-r')].filter(seen).map(row => ({ label: text(row.querySelector('.set-l')), value: text(row.querySelector('.set-v')), box: box(row), current: row.getAttribute('aria-current'),
      inside: [...row.children].every(one => one.getBoundingClientRect().right <= row.getBoundingClientRect().right + 1), lines: Math.round(row.querySelector('.set-l').getBoundingClientRect().height / (1.4 * parseFloat(getComputedStyle(row.querySelector('.set-l')).fontSize))) })),
    nav: box(nav), sheet: sheet === null ? null : { ...box(sheet), modal: sheet.matches(':modal') },
    pane: pane === null ? null : { key: pane.dataset.section, box: box(pane), title: text(document.getElementById('setTitle')) },
    h1: [...document.querySelectorAll('#view h1')].filter(seen).map(text),
    body: { left: Math.round(wrap.getBoundingClientRect().left + parseFloat(style.paddingLeft)), right: Math.round(wrap.getBoundingClientRect().right - parseFloat(style.paddingRight)) },
    over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
}
const answer = () => JSON.parse(JSON.stringify(app.standIn.runtime.get({ action: 'view_settings' }).data));
const shut = async () => { await app.page.waitFor(`document.getElementById('setSheet') === null`, { message: 'the sheet to be shut' }); await app.settled(); };

for (const to of [DESKTOP, WIDE]) {
  test(`at ${to.width}px the rows stand at the left and what is open at the right, to the body's edge`, attempt(() => app, async () => {
    const page = app.page;
    await size(to);
    await fresh();
    await app.open('settings');
    const data = answer();
    let now = await page.call(drawn);
    assert.deepEqual([now.mode, now.pane.key, now.pane.title, now.h1], ['wide', data.sections[0].key, data.sections[0].label, ['Settings']]);
    assert.deepEqual(now.groups, data.groups.map(group => [group.label, group.rows.map(row => row.label)]));
    for (const row of now.rows) assert.ok(row.box.height >= 44 && row.inside && row.lines === 1, `${row.label}: ${JSON.stringify(row)}`);
    for (const section of data.sections) {
      await app.settingsSection(section.key);
      now = await page.call(drawn);
      const where = `${section.key} at ${to.width}px`;
      assert.deepEqual([now.pane.title, now.rows.filter(row => row.current === 'true').map(row => row.label)], [section.label, [section.label]], where);
      assert.ok(Math.abs(now.nav.left - now.body.left) <= 1 && now.nav.right <= now.pane.box.left && Math.abs(now.pane.box.right - now.body.right) <= 1, `${where}: ${JSON.stringify([now.nav, now.pane.box, now.body])}`);
      // (What is open stays in sight when a row far down was pressed: it is sticky.)
      assert.ok(now.pane.box.top >= now.nav.top - 1 && now.pane.box.top >= 60 && now.pane.box.top < to.height / 2, `${where}: ${now.pane.box.top}`);
      assert.equal(now.over, 0, where);
      await assertSound(page, `Settings, ${where}`);
    }
    await size(DESKTOP);
  }));
}

test('opening a row asks the server nothing; the connection is checked when About is shown', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await fresh();
  await app.open('settings');
  await app.idle();
  const before = app.standIn.calls.length;
  for (const section of listed().filter(one => one.key !== 'about')) await app.settingsSection(section.key);
  await app.idle();
  assert.deepEqual(app.standIn.calls.slice(before).map(call => call.action), []);
  await app.settingsSection('about');
  await app.says('#conCard', 'Working normally');
  await page.click('#setTech summary');
  await app.says('#setTech', 'Home timezone');
  await app.settingsSection('currency');
  await app.settingsSection('about');
  await app.idle();
  assert.deepEqual(app.standIn.calls.slice(before).map(call => call.action), ['ping'], 'what the server said is still there the second time');
}));

for (const to of [TABLET, PHONE, NARROW]) {
  test(`at ${to.width}px the rows are the page; a tap brings a sheet up from the bottom, and its cross gives the keyboard back to the row`, attempt(() => app, async () => {
    const page = app.page;
    await app.open('home');
    await size(to);
    await app.open('settings');
    const data = answer();
    let now = await page.call(drawn);
    assert.deepEqual([now.mode, now.pane, now.sheet, now.h1], ['list', null, null, ['Settings']]);
    // (A phone has no Import: 0.71.)
    assert.deepEqual(now.groups, data.groups.map(group => [group.label, group.rows.filter(row => to === TABLET || row.key !== 'import').map(row => row.label)]));
    for (const row of now.rows) assert.ok(row.box.height >= 44 && row.inside && row.lines === 1, `${row.label} at ${to.width}px: ${JSON.stringify(row)}`);
    assert.equal(now.over, 0);
    await assertSound(page, `Settings, the rows at ${to.width}px`);
    for (const section of data.sections) {
      await page.click(`#setNav [data-set="${section.key}"]`);
      await pane(section.key);
      await app.settled();
      now = await page.call(drawn);
      const where = `${section.key} at ${to.width}px`;
      assert.deepEqual([now.mode, now.pane.title, now.sheet.modal], ['sheet', section.label, true], where);
      assert.ok(Math.abs(now.sheet.bottom - to.height) <= 1 && now.sheet.top >= to.height * 0.1 && now.sheet.width <= 640, `${where}: ${JSON.stringify(now.sheet)}`);
      assert.equal(now.over, 0, where);
      await hasFocus('#setPane');
      await assertSound(page, `Settings, ${where}`);
      await page.click('#setClose');
      await shut();
      await hasFocus('set:' + section.key);
    }
    await size(DESKTOP);
  }));
}

test('a currency is chosen by one press: the sheet shuts, the row says it, and every screen follows', attempt(() => app, async () => {
  const page = app.page;
  await size(PHONE);
  await app.openSettings('currency');
  await page.click('#setPane [data-choose="INR"]');
  await shut();
  await page.waitFor(`document.querySelector('#setNav [data-set="currency"] .set-v').textContent === '\u20b9 INR'`, { message: 'the row to say rupees' });
  await hasFocus('set:currency');
  await app.open('accounts');
  await app.says('#accRoot', '\u20b9');
  await size(DESKTOP);
  await app.openSettings('currency');
  await page.click('#setPane [data-choose="GBP"]');
  await app.toast('Saved.');
  await page.waitFor(`document.querySelector('#setNav [data-set="currency"] .set-v').textContent === '\u00a3 GBP'`, { message: 'the row to say pounds' });
}));

test('the daily rates are switched on and off on their own row', attempt(() => app, async () => {
  const page = app.page;
  const ctx = app.standIn.runtime.ctx;
  await size(DESKTOP);
  await app.open('settings');
  const on = value => page.waitFor(`document.querySelector('#setNav [data-switch="daily_fetch"]').getAttribute('aria-checked') === '${value}'`, { message: `the switch to be ${value}` });
  const was = await page.eval(`document.querySelector('#setNav [data-switch="daily_fetch"]').getAttribute('aria-checked')`);
  // (Google has not allowed the trigger in the stand-in: allowed here for this one step.)
  const real = ctx.ScriptApp, triggers = [];
  const made = name => { const b = { getHandlerFunction: () => name, timeBased: () => b, everyDays: () => b, atHour: () => b, create: () => { triggers.push(b); return b; } }; return b; };
  ctx.ScriptApp = { getProjectTriggers: () => triggers.slice(), newTrigger: made, deleteTrigger: one => { triggers.splice(triggers.indexOf(one), 1); } };
  try {
    if (was === 'true') { await page.click('#setNav [data-switch="daily_fetch"]'); await on(false); }
    await page.click('#setNav [data-switch="daily_fetch"]');
    await on(true);
    await app.settled();
    await page.click('#setNav [data-switch="daily_fetch"]');
    await on(false);
    assert.equal(triggers.length, 0);
    await app.settled();
  } finally { ctx.ScriptApp = real; }
}));

test('under 900px Escape and the browser\u2019s Back shut the sheet and leave the rows; a press beside it does too', attempt(() => app, async () => {
  const page = app.page;
  await size(PHONE);
  await app.open('home');
  await app.open('settings');
  for (const way of [() => page.press('Escape'), () => page.eval('history.back()'), () => page.eval(`document.getElementById('setSheet').click()`)]) {
    await page.click('#setNav [data-set="everyday"]');
    await pane('everyday');
    await app.settled();
    await way();
    await shut();
    await hasFocus('set:everyday');
    assert.deepEqual([(await page.call(drawn)).mode, await page.eval(`document.querySelector('#view h1').textContent`)], ['list', 'Settings']);
  }
  // Left with a sheet open and opened again, it starts from the rows.
  await open('settings:rates');
  await pane('rates');
  await page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'home' } }))`);
  await app.settled();
  assert.equal(await page.eval(`document.querySelector('dialog[open]')`), null);
  await app.open('settings');
  assert.equal((await page.call(drawn)).mode, 'list');
  await size(DESKTOP);
}));

test('settings:<key> opens that row from anywhere; the names there were before still lead somewhere; what is open stays through a reload of the data', attempt(() => app, async () => {
  const page = app.page;
  for (const to of [DESKTOP, PHONE]) {
    await size(to);
    await app.open('home');
    await open('settings:rates');
    await pane('rates');
    await app.settled();
    await app.says('#setPane', 'Latest rates');
    await page.eval(`document.dispatchEvent(new CustomEvent('lg:reload'))`);
    await app.settled();
    await pane('rates');
    await app.says('#setPane', 'Latest rates');
    for (const [old, now] of [['general', 'currency'], ['data', 'copy']]) { await open('settings:' + old); await pane(now); await app.settled(); }
    for (const gone of ['security', 'nowhere']) {
      await page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'home' } }))`);
      await app.settled();
      await open('settings:' + gone);
      await page.waitFor(`(document.getElementById('setRoot')?.dataset.mode ?? '') !== ''`, { message: 'Settings to be drawn' });
      await app.settled();
      assert.equal((await page.call(drawn)).mode, to === DESKTOP ? 'wide' : 'list', `${gone} at ${to.width}px`);
    }
  }
  await size(DESKTOP);
  assert.deepEqual(await page.eval(`Object.keys(localStorage).filter(key => /set|nav/i.test(key) && key !== 'lg_section')`), [], 'nothing of it is kept on the device');
}));

test('the keyboard alone: Tab reaches the rows, the arrows move along them, Enter opens one and the keyboard is in it', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await app.open('home');
  await app.open('settings');
  await app.settingsSection('currency');
  await page.eval(`document.getElementById('skipLink').focus()`);
  let reached = false;
  for (let presses = 0; presses < 40 && !reached; presses++) { await page.press('Tab'); reached = await focused() === 'set:currency'; }
  assert.ok(reached, 'Tab reaches the rows');
  await page.press('Tab');
  assert.equal(await focused(), 'set:everyday');
  await page.press('ArrowDown');
  assert.equal(await focused(), 'set:payday');
  await page.press('Home');
  assert.equal(await focused(), 'set:currency');
  await page.press('ArrowUp');
  assert.equal(await focused(), 'set:about', 'the arrows go round');
  assert.equal((await page.call(drawn)).pane.key, 'currency', 'the arrows only move the keyboard');
  await page.press('Enter');
  await pane('about');
  await hasFocus('#setPane');
  await page.press('Tab');
  assert.equal(await page.eval(`document.getElementById('setPane').contains(document.activeElement)`), true, 'Tab goes on into it');
  await assertSound(page, 'Settings, by keyboard');
}));

test('Import is a row, and its Back button returns to Settings', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await app.open('home');
  await app.open('settings');
  await page.click('#setNav [data-go]');
  await app.says('#view h1', 'Import');
  await app.idle();
  await page.click('#impRoot [data-go="settings"]');
  await page.locate('#setNav');
  await app.settled();
  assert.deepEqual((await page.call(drawn)).h1, ['Settings']);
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
    await app.open('home');
    await size(to);
    await app.open('accounts');
    await page.eval(`document.dispatchEvent(new CustomEvent('lg:reload'))`);
    await app.settled();
    await app.says('#view .msg.warn', 'Fetch today\u2019s rates in Settings.');
    const way = await page.eval(`(() => { const b = document.querySelector('#view .msg.warn button[data-jump]'); const r = b.getBoundingClientRect(); return { to: b.dataset.jump, words: b.textContent.trim(), width: r.width, height: r.height }; })()`);
    assert.deepEqual([way.to, way.words], ['settings:rates', 'Open exchange rates']);
    assert.ok(way.width >= 44 && way.height >= 44, `the button is ${way.width}x${way.height}`);
    await assertSound(page, `Accounts with a missing rate at ${to.width}px`);
    await page.click('#view .msg.warn button[data-jump]');
    await pane('rates');
    await app.settled();
    const now = await page.call(drawn);
    assert.deepEqual([now.mode, now.pane.title], [to === DESKTOP ? 'wide' : 'sheet', 'Exchange rates'], `${to.width}px`);
    await hasFocus('#setPane');   // the keyboard came along
    await page.locate('#ratesFetch');
    assert.equal(await page.eval(`document.querySelector('[data-section="settings"][aria-current="page"]') !== null || document.getElementById('moreToggle').getAttribute('aria-current') === 'page'`), true);
    await assertSound(page, `Settings on Rates at ${to.width}px`);
  }
  await size(DESKTOP);
}));

test('a colour and a mode change the whole app at once, are remembered through a reload, and Auto follows the device', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await app.open('settings');
  // What is drawn, not what is written: the page, the heading, the main colour, a dropdown's arrow, the window's own bar.
  const look = () => page.eval(`(() => { const of = (sel, what) => getComputedStyle(document.querySelector(sel))[what];
    return [of('body', 'backgroundColor'), of('#view h1', 'color'), of('#markSide', 'backgroundColor'), of('#tabNav [aria-current="page"] svg', 'color'), getComputedStyle(document.documentElement).getPropertyValue('--chevron').trim(), document.querySelector('meta[name="theme-color"]').content]; })()`);
  const set = () => page.eval(`[document.documentElement.dataset.palette, document.documentElement.dataset.theme, document.querySelector('#setNav [data-swatch][aria-checked="true"]').title, document.querySelector('#modePick [aria-pressed="true"]').textContent]`);
  // (The device's change reaches a page as it draws, and an idle page here draws nothing until a picture of it is taken.)
  const device = async mode => { await page.setMedia({ dark: mode === 'dark', reducedMotion: true }); await page.send('Page.captureScreenshot', { format: 'png' }); };
  const pick = async (key, label) => {
    await page.click(`#setNav [data-swatch="${key}"]`);
    await page.waitFor(`document.documentElement.dataset.palette === '${key}'`);
    await page.waitFor(`document.activeElement?.dataset.swatch === '${key}'`, { message: 'the keyboard to stay on the dot' });
  };
  await device('light');
  await page.click('[data-mode="light"]');
  await pick('ember');
  const seen = [await look()];
  for (const [key, label] of [['ocean', 'Ocean'], ['forest', 'Forest'], ['indigo', 'Indigo'], ['gold', 'Gold']]) {
    await pick(key);
    assert.deepEqual(await set(), [key, 'light', label, 'Light']);
    // The dot is the colour the theme is.
    assert.equal(await page.eval(`getComputedStyle(document.querySelector('[data-swatch="${key}"] i')).backgroundColor === getComputedStyle(document.getElementById('markSide')).backgroundColor`), true, key);
    seen.push(await look());
  }
  await page.click('[data-mode="dark"]');
  assert.deepEqual(await set(), ['gold', 'dark', 'Gold', 'Dark']);
  seen.push(await look());
  for (const at of [0, 1, 2, 3, 4, 5]) assert.equal(new Set(seen.map(one => one[at])).size, 6, `${at}: ${seen.map(one => one[at]).join(' | ')}`);
  await page.reload();
  await app.settled();
  await app.open('settings');
  assert.deepEqual([await set(), await look()], [['gold', 'dark', 'Gold', 'Dark'], seen[5]]);
  // The button in the bar is the same choice.
  await page.click('#themeToggle');
  assert.deepEqual(await set(), ['gold', 'light', 'Gold', 'Light']);
  await page.click('[data-mode="device"]');
  await device('dark');
  await page.waitFor(`document.documentElement.dataset.theme === 'dark'`, { message: 'the app to follow the device' });
  assert.deepEqual(await set(), ['gold', 'dark', 'Gold', 'Auto']);
  await device('light');
  await page.waitFor(`document.documentElement.dataset.theme === 'light'`);
  // A device left on a theme that is no longer there opens in Ember.
  await page.eval(`localStorage.setItem('lg_palette', JSON.stringify('plum'))`);
  await page.reload();
  await app.settled();
  await app.open('settings');
  assert.deepEqual([(await set()).slice(0, 3), await look()], [['ember', 'light', 'Ember'], seen[0]]);
  await page.setMedia({});
}));
