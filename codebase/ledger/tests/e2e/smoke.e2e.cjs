// Every screen of the app, in a real browser: signed in to the stand-in, each
// section and form is opened at phone and desktop size, in light and in dark
// (and since 0.39 on a tablet and on a 1920px window, where a section's body
// is as wide as the window lets it be),
// and looked over (harness.cjs, lookOver): one visible h1, nothing wider than
// the window, no control under 44px, no "undefined", "NaN" or "[object" on
// screen, no error in the console, and a tab title that names the section.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, PHONE, TABLET, DESKTOP, WIDE, EXPECTED_OUTSIDE } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

// The sections, as the page's own navigation lists them: [{ key, label }].
const sections = () => app.page.eval(`[...document.querySelectorAll('#tabNav [data-section]')].map(b => ({ key: b.dataset.section, label: b.title }))`);

// A section's body is as wide as the window lets it be (0.39). Answers what is
// wrong: the body stops short of the content area, a card or list stops short
// of the body for no reason (a tile in a grid and a form are meant to), or one
// field is absurdly wide. Runs in the page.
function bodyWidth() {
  const wrong = [];
  const view = document.getElementById('view');
  const wrap = view.closest('.wrap');
  const style = getComputedStyle(wrap);
  const room = wrap.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const main = document.querySelector('#appShell > .main').getBoundingClientRect();
  const side = document.querySelector('#appShell > .side').getBoundingClientRect();
  if (Math.abs(main.width - (document.documentElement.clientWidth - side.width)) > 1) wrong.push(`the content area is ${Math.round(main.width)}px of the ${Math.round(document.documentElement.clientWidth - side.width)}px beside the navigation`);
  const whole = main.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  if (style.maxWidth !== 'none' || Math.abs(view.getBoundingClientRect().width - room) > 1 || Math.abs(room - whole) > 1) wrong.push(`the body is ${Math.round(view.getBoundingClientRect().width)}px of ${Math.round(whole)}px`);
  if (parseFloat(style.paddingLeft) > 32 || parseFloat(style.paddingRight) > 32) wrong.push('the body has more than the page padding beside it');
  // What is drawn across the body reaches both of its edges.
  const root = view.firstElementChild?.id ? view.firstElementChild : view;
  const across = [...root.children].filter(node => node.getBoundingClientRect().height > 0 && !node.matches('.narrow, .addwrap, form, .acc-form, .pay-new, .tx-bulk, .tx-exp, .ph, .chips, .hint, .sub, p, .ctl, .search, .msg'));
  const left = view.getBoundingClientRect().left, right = view.getBoundingClientRect().right;
  if (across.length > 0 && !across.some(node => Math.abs(node.getBoundingClientRect().left - left) <= 1 && Math.abs(node.getBoundingClientRect().right - right) <= 1)) wrong.push(`nothing on this screen spans the body: ${across.map(node => `${node.className}:${Math.round(node.getBoundingClientRect().width)}`).join(', ')}`);
  for (const field of view.querySelectorAll('input, select, textarea')) {
    const width = field.getBoundingClientRect().width;
    if (width > 760) wrong.push(`a field is ${Math.round(width)}px wide: ${field.id || field.getAttribute('aria-label')}`);
  }
  return wrong;
}

// A form keeps a readable width and starts at the body's left edge: it is
// never centred, and never as wide as a 1920px window. Runs in the page.
function formWidth(selector) {
  const form = document.querySelector(selector);
  if (form === null) return [`no ${selector} on screen`];
  const box = form.getBoundingClientRect();
  const view = document.getElementById('view').getBoundingClientRect();
  const wrong = [];
  // From 1100px a form that is a whole card spans the body (0.44); below that it keeps a readable width.
  const spans = window.matchMedia('(min-width:1100px)').matches && form.matches('.add-form, .acc-form');
  if (spans && Math.abs(box.width - view.width) > 1) wrong.push(`${selector} is ${Math.round(box.width)}px of the ${Math.round(view.width)}px body`);
  if (!spans && box.width > 720.5) wrong.push(`${selector} is ${Math.round(box.width)}px wide`);
  if (Math.abs(box.left - view.left) > 1) wrong.push(`${selector} starts ${Math.round(box.left - view.left)}px from the body's left edge`);
  if (view.width >= 720 && box.width < 600) wrong.push(`${selector} is only ${Math.round(box.width)}px wide`);
  return wrong;
}

// A dropdown's arrow (0.39): drawn by the stylesheet in the middle of the
// field's height, the same distance from the field's edge as its words are
// from the other edge, with room kept for it so the words stop before it.
// Answers what is wrong with the dropdowns on screen. Runs in the page.
function dropdowns(dark) {
  const wrong = [];
  const fields = [...document.querySelectorAll('#view select')].filter(node => node.getBoundingClientRect().height > 0);
  if (fields.length === 0) wrong.push('no dropdown on this screen');
  for (const field of fields) {
    const s = getComputedStyle(field);
    const name = field.id || field.getAttribute('aria-label');
    if (s.appearance !== 'none') wrong.push(`${name}: the browser draws its own arrow (${s.appearance})`);
    if (!s.backgroundImage.includes('svg') || !s.backgroundImage.includes(dark ? '%2398A3B4' : '%23566173')) wrong.push(`${name}: the arrow is not the stylesheet's, in the theme's muted colour`);
    if (s.backgroundRepeat !== 'no-repeat' || s.backgroundSize !== '12px 12px') wrong.push(`${name}: the arrow is ${s.backgroundSize}, ${s.backgroundRepeat}`);
    // 12px from the right edge, in the middle of the height.
    if (s.backgroundPositionX !== 'calc(100% - 12px)' && s.backgroundPositionX !== 'right 12px') wrong.push(`${name}: the arrow is at ${s.backgroundPositionX} across`);
    if (s.backgroundPositionY !== '50%' && s.backgroundPositionY !== 'center') wrong.push(`${name}: the arrow is at ${s.backgroundPositionY} down`);
    if (s.paddingLeft !== '12px' || s.paddingRight !== '36px') wrong.push(`${name}: the words have ${s.paddingLeft} before them and ${s.paddingRight} after`);
    if (s.textOverflow !== 'ellipsis' || s.whiteSpace !== 'nowrap') wrong.push(`${name}: a long choice is not cut short before the arrow`);
    if (field.getBoundingClientRect().height < 43.5) wrong.push(`${name}: under 44px tall`);
  }
  return wrong;
}

const openImport = size => (size === PHONE ? app.page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'import' } }))`) : app.action('[data-go="import"]'));

async function everyScreen(size, dark) {
  const page = app.page;
  const look = (label, options) => assertSound(page, `${label} at ${size.width}px, ${dark ? 'dark' : 'light'}`, options);
  await page.setViewport(size.width, size.height);
  await page.setMedia({ dark });
  // The theme is chosen as the page loads; the session is still this tab's.
  await page.reload();
  await app.settled();
  assert.equal(await page.eval('document.documentElement.getAttribute("data-theme")'), dark ? 'dark' : 'light');

  const list = await sections();
  assert.ok(list.length >= 11, `the navigation lists every section (${list.length})`);
  // The form a transaction is added in is part of Transactions (0.39): the navigation has no entry for it.
  assert.equal(list.some(({ key, label }) => key === 'add' || /add transaction|new transaction/i.test(label)), false);
  for (const [index, { key, label }] of list.entries()) {
    await app.open(key);
    // (A screen that opens on a place below itself, as Settings on its first section, names that place first: 0.55.)
    assert.match(await page.eval('document.title'), new RegExp(`(^|\u00b7 )${label} \u00b7 Ledger$`), `the tab is named after ${key}`);
    // Said once to a screen reader when another section opens (the first is the one the app opened on).
    if (index > 0) assert.equal(await page.eval('document.getElementById("announcer").textContent'), label, `${key} is announced`);
    await look(key);
    assert.deepEqual(await page.call(bodyWidth), [], `${key} uses the width it has at ${size.width}px`);
    // Settings shows one of its sections at a time (0.53): each is looked over as well.
    if (key === 'settings') for (const part of await app.settingsKeys()) {
      await app.settingsSection(part);
      await look(`settings: ${part}`);
      assert.deepEqual(await page.call(bodyWidth), [], `settings: ${part} uses the width it has at ${size.width}px`);
    }
  }

  // The screens and forms that are opened from a section.
  await app.newTransaction();
  assert.equal(await page.eval('document.title'), 'New transaction \u00b7 Transactions \u00b7 Ledger');
  await look('New transaction');
  assert.deepEqual(await page.call(formWidth, '#addForm'), [], `the form keeps a readable width at ${size.width}px`);
  await app.open('transactions');
  // (No Export on a phone, and Import opens there only by its address: 0.71.)
  if (size !== PHONE) {
    await app.action('[data-export="export"]');
    await page.locate('[data-scope="list"]');
    await look('Transactions, export open');
    await page.click('#txExportCancel');
  }
  await app.action('[data-mode="select"]');
  await page.locate('label.tx-pick');
  await look('Transactions, selecting');
  await page.click('[data-sel="done"]');
  await app.action('[data-view="deleted"]');
  await app.says('#view h1', 'Recently deleted');
  await app.settled();
  await look('Recently deleted');
  await page.click('#txDeletedBack');
  await openImport(size);
  await app.says('#view h1', 'Import statement');
  await app.settled();
  assert.equal(await page.eval('document.title'), 'Import statement \u00b7 Transactions \u00b7 Ledger');   // the screen it was opened from (0.55)
  await look('Import statement');

  await app.open('accounts');
  await page.click('#accAdd');
  await page.locate('#accCancel');
  await look('Accounts, new account form');
  assert.deepEqual(await page.call(formWidth, '#accRoot .acc-form'), [], `the account form keeps a readable width at ${size.width}px`);
  await page.click('#accCancel');
  await page.click('#accRoot .row.tap');
  await page.click('[data-act="reconcile"]');
  await app.says('#view h1', 'Reconcile');
  await app.settled();
  assert.equal(await page.eval('document.title'), 'Reconcile \u00b7 Everyday Current \u00b7 Accounts \u00b7 Ledger');
  await look('Reconcile');

  await app.open('goals');
  // (With no goal a phone has the button in the empty screen: 0.71.)
  await page.click('#goalAdd, #goalRoot [data-add]');
  await page.locate('#goalForm');
  await look('Goals, new goal form');
  assert.deepEqual(await page.call(formWidth, '#goalForm'), [], `the goal form keeps a readable width at ${size.width}px`);
  await page.click('#goalCancel');

  await app.open('home');
  await page.click('#attentionBell');
  await page.waitFor('document.getElementById("attentionDialog").open');
  await look('Alerts drawer');
  await page.click('#attentionDialog [data-act="close"]');

  if (await page.eval('document.getElementById("moreToggle")?.getBoundingClientRect().width > 0')) {
    await page.click('#moreToggle');
    await page.waitFor('!document.getElementById("moreSheet").hidden');
    await look('More sheet', { heading: false });
    await page.press('Escape');
    await page.waitFor('document.getElementById("moreSheet").hidden');
  }
}

test('signed in without the fonts or the address lookup, and nothing else was asked of the outside', attempt(() => app, async () => {
  const page = app.page;
  const asked = [...new Set(page.outside)];
  // Both were asked for and refused (no host name resolves in this browser), and the app is in front all the same.
  assert.ok(asked.includes('ipapi.co'), 'sign-in asked for the address lookup');
  assert.ok(asked.includes('fonts.googleapis.com'), 'the page asked for its fonts');
  assert.deepEqual(asked.filter(host => !EXPECTED_OUTSIDE.includes(host)), []);
  assert.equal(await page.eval('document.title'), 'Home \u00b7 Ledger');
  assert.equal(app.calls('verify').length, 1);
  await assertSound(page, 'Home after sign-in');
}));

test('no outside host can be reached from this browser at all', attempt(() => app, async () => {
  const page = app.page;
  const before = page.outside.length;
  for (const url of ['https://script.google.com/macros/s/none/exec', 'https://example.org/', 'http://localhost:8003/status']) {
    assert.equal(await page.eval(`fetch(${JSON.stringify(url)}, { mode: 'no-cors' }).then(() => 'answered', () => 'refused')`), 'refused', url);
  }
  // Each attempt was written down (that is how a test fails for one); these three were the test's own.
  assert.deepEqual(page.outside.slice(before), ['script.google.com', 'example.org', 'localhost:8003']);
  page.outside.length = before;
}));

test('the checks themselves find what they are for', attempt(() => app, async () => {
  const page = app.page;
  await app.open('home');
  await page.eval(`(() => {
    const box = document.createElement('div');
    box.id = 'e2eBad';
    box.innerHTML = '<h1>Second heading</h1><button type="button" style="min-height:0;height:20px;width:20px;padding:0">x</button><p>Total: NaN and undefined</p><div style="width:2000px;height:1px"></div>';
    document.getElementById('view').appendChild(box);
    console.error('e2e: a console error');
  })()`);
  await assert.rejects(assertSound(page, 'A broken screen'), error => {
    for (const expected of ['2 visible h1', 'wider than the window', 'control under 44px: button "x" is 20x20', '"NaN" is on screen', '"undefined" is on screen', 'console.error: e2e: a console error']) {
      assert.ok(error.message.includes(expected), `${expected} is reported in:\n${error.message}`);
    }
    return true;
  });
  await page.eval('document.getElementById("e2eBad").remove()');
  page.errors.length = 0;
  await assertSound(page, 'Home, put right again');

  // The checks of 0.39: a body that is capped and centred again, a form as wide as the window, a dropdown with the browser's own arrow.
  await page.setViewport(WIDE.width, WIDE.height);
  assert.deepEqual(await page.call(bodyWidth), []);
  await page.eval(`document.querySelector('.wrap').style.cssText = 'max-width:960px;margin:0 auto'`);
  assert.ok((await page.call(bodyWidth)).some(line => /^the body is 9\d\dpx of 16\d\dpx$/.test(line)), 'a capped body is reported');
  await page.eval(`document.querySelector('.wrap').style.cssText = ''`);
  await app.open('accounts');
  await page.eval(`for (const node of document.querySelectorAll('#accRoot > *')) node.style.maxWidth = '900px'`);
  assert.ok((await page.call(bodyWidth)).some(line => line.startsWith('nothing on this screen spans the body')), 'a body nothing spans is reported');
  await app.open('transactions');
  await app.newTransaction();
  assert.deepEqual(await page.call(formWidth, '#addForm'), []);
  await page.eval(`document.querySelector('.addwrap').style.cssText = 'max-width:680px'`);
  assert.ok((await page.call(formWidth, '#addForm')).some(line => /is 680px of the \d{4}px body/.test(line)), 'a form held narrow on a wide window is reported');
  await page.eval(`document.querySelector('.addwrap').style.cssText = 'max-width:680px;margin:0 auto'`);
  assert.ok((await page.call(formWidth, '#addForm')).some(line => line.includes('from the body\'s left edge')), 'a centred form is reported');
  await page.eval(`document.querySelector('.addwrap').style.cssText = ''`);
  assert.deepEqual(await page.call(dropdowns, false), []);
  await page.eval(`document.querySelector('#addForm select').style.cssText = 'appearance:auto;padding-right:12px;background-position:right 2px top'`);
  const said = (await page.call(dropdowns, false)).join(' | ');
  for (const expected of ['the browser draws its own arrow', 'the arrow is at calc(100% - 2px) across', 'the arrow is at 0% down', '12px after']) assert.ok(said.includes(expected), `${expected} is reported in: ${said}`);
  await page.eval(`document.querySelector('#addForm select').style.cssText = ''`);
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('home');
}));

test('with reduced motion asked for, nothing animates', attempt(() => app, async () => {
  const page = app.page;
  const moving = () => page.eval(`[getComputedStyle(document.querySelector('#tabNav button')).transitionDuration, getComputedStyle(document.documentElement).scrollBehavior]`);
  assert.deepEqual(await moving(), ['0.15s, 0.15s', 'auto']);
  await page.setMedia({ reducedMotion: true });
  assert.equal(await page.eval('matchMedia("(prefers-reduced-motion: reduce)").matches'), true);
  assert.deepEqual(await moving(), ['0s', 'auto']);
  await page.setMedia({});
}));

test('every screen, desktop, light', attempt(() => app, () => everyScreen(DESKTOP, false)));
test('every screen, 1920px, light', attempt(() => app, () => everyScreen(WIDE, false)));
test('every screen, 1920px, dark', attempt(() => app, () => everyScreen(WIDE, true)));
test('every screen, tablet, light', attempt(() => app, () => everyScreen(TABLET, false)));
test('every screen, desktop, dark', attempt(() => app, () => everyScreen(DESKTOP, true)));
test('every screen, phone, light', attempt(() => app, () => everyScreen(PHONE, false)));
test('every screen, phone, dark', attempt(() => app, () => everyScreen(PHONE, true)));

for (const [size, dark] of [[PHONE, false], [PHONE, true], [DESKTOP, false], [DESKTOP, true]]) {
  test(`a dropdown's arrow is in the middle of its field, 12px from the edge, and a long choice stops before it: ${size.width}px, ${dark ? 'dark' : 'light'}`, attempt(() => app, async () => {
    const page = app.page;
    await page.setViewport(size.width, size.height);
    await page.setMedia({ dark });
    await page.reload();
    await app.settled();
    const check = async label => assert.deepEqual(await page.call(dropdowns, dark), [], `${label} at ${size.width}px, ${dark ? 'dark' : 'light'}`);
    // The filter of Transactions, the accounts of the form, Budget's subcategories, an import's account, a selection's question.
    await app.open('transactions');
    await check('Transactions');
    await app.newTransaction();
    await check('New transaction');
    // A choice far longer than its field is cut short, and the field is no wider for it.
    const long = await page.eval(`(() => {
      const field = document.querySelector('#addForm select');
      const before = field.getBoundingClientRect().width;
      const option = field.options[field.selectedIndex];
      option.textContent = 'An account with a very long name indeed '.repeat(6);
      const box = field.getBoundingClientRect();
      return { before, after: box.width, cut: field.scrollWidth > field.clientWidth || getComputedStyle(field).textOverflow === 'ellipsis', over: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    })()`);
    assert.equal(long.after, long.before, 'a long choice does not widen the field');
    assert.ok(long.cut && long.over <= 0, 'and does not widen the page');
    await app.open('budget');
    if (size === PHONE && await page.eval(`document.getElementById('budOpen').getAttribute('aria-expanded') !== 'true'`)) await page.click('#budOpen');
    await check('Budget');
    await app.open('transactions');
    await openImport(size);
    await app.says('#view h1', 'Import statement');
    await app.settled();
    // The heading is there before the answer (0.52): wait for the form itself, or for the way back to it.
    await page.waitFor('document.getElementById("impFile") !== null || document.querySelector(\'[data-act="reset"]\') !== null', { message: 'Import to be drawn' });
    if (await page.eval('document.getElementById("impFile") === null')) await page.click('[data-act="reset"]');
    await page.locate('#impFile');
    await check('Import statement');
    await page.setMedia({});
  }));
}

test('the lock screen, phone and desktop', attempt(() => app, async () => {
  const page = await app.newPage(PHONE);
  await page.goto(app.standIn.pageUrl);
  await page.locate('#pinInput');
  assert.equal(await page.eval('document.title'), 'Ledger');
  await assertSound(page, 'Lock screen at 375px');
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await assertSound(page, 'Lock screen at 1280px');
  // A wrong PIN is refused by the stand-in, and said on the gate.
  await page.fill('#pinInput', '0000');
  await page.fill('#totpInput', '123456');
  await page.press('Enter');
  await app.says('#pinErrorBox', 'not right', page);
  assert.equal(await page.eval('sessionStorage.getItem("lg_session")'), null);
  await assertSound(page, 'Lock screen with a refusal');
}));
