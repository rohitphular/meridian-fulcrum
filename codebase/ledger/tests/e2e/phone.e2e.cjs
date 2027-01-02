// The app on a phone and nothing else (0.50), in a real browser on the sample
// book (the files of tests/support/import/, put in through the Import screen): every
// screen and the forms opened from them at 320px and 375px. On each: the page
// is no wider than the window, every control is a 44px target, no field is set
// smaller than 16px (a phone zooms into one that is), and with the page
// scrolled to its end nothing is left under the dock. Then what a narrow or a
// short window needs: neighbours in a bar 8px apart, the month read whole on a
// folded phone, the bar at the top out of the way on a phone on its side, and
// a sheet that scrolls inside itself.
//
// Widths are measured against document.documentElement.clientWidth, so the
// file holds as Chrome on Linux draws the page too (run-e2e.cjs runs it twice).
// Nothing here relies on timing: every step waits for the app to be idle.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, reveal, assertSound, TODAY, DESKTOP } = require('./support/harness.cjs');
const { importSamples } = require('./support/samples-import.cjs');

const SIZES = [{ width: 320, height: 640 }, { width: 375, height: 812 }];
const SECTIONS = ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings'];

let app;
before(async () => {
  app = await start({ seed: 'empty' });
  await app.signIn();
  await importSamples(app, TODAY);
  // The sample files hold no goal and no project: one of each is put in the sheet, so both screens have a row to open.
  const runtime = app.standIn.runtime, token = runtime.ctx.createSession_().token;
  const saver = runtime.get({ action: 'view_accounts', token }).data.groups.flatMap(group => group.accounts).find(account => account.name === 'Rainy Day Saver');
  assert.equal(runtime.post({ action: 'create_goal', token, name: 'Holiday', kind: 'save', account_id: saver.id, target_amount: '10000', target_on: '2027-06-30' }).ok, true);
  assert.equal(runtime.post({ action: 'create_project', token, name: 'Harbour Flat', type_key: 'property' }).ok, true);
});
after(() => app?.stop());

// What a phone needs of the screen in front beyond what assertSound looks at. Runs in the page.
function lookAtPhone() {
  const wrong = [];
  const shown = node => {
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && node.closest('[hidden], [inert]') === null && (typeof node.checkVisibility !== 'function' || node.checkVisibility({ visibilityProperty: true }));
  };
  const named = node => `${node.tagName.toLowerCase()}${node.id ? '#' + node.id : ''} "${(node.getAttribute('aria-label') || node.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30)}"`;
  // A field smaller than 16px is zoomed into when it takes the keyboard. (The month on a folded phone is the one
  // exception, below 320px: no phone that zooms is that narrow.)
  for (const node of document.querySelectorAll('input, select, textarea')) {
    if (!shown(node) || ['checkbox', 'radio', 'file', 'hidden'].includes(node.type)) continue;
    const size = parseFloat(getComputedStyle(node).fontSize);
    if (size < 16) wrong.push(`a field set in ${size}px: ${named(node)}`);
    const label = (node.labels !== null && node.labels.length > 0) || node.getAttribute('aria-label') || node.getAttribute('aria-labelledby');
    if (!label) wrong.push(`a field with no label: ${named(node)}`);
  }
  // Scrolled to its end, the page shows its last thing above the dock.
  // (A sheet over the page is over the dock too, and scrolls by itself.)
  const dock = document.getElementById('dock');
  if (document.querySelector('dialog[open]') === null && dock !== null && dock.getBoundingClientRect().height > 0) {
    const was = window.scrollY;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
    const top = dock.getBoundingClientRect().top;
    let last = null, bottom = 0;
    for (const node of document.querySelectorAll('#view *')) {
      if (!shown(node)) continue;
      const r = node.getBoundingClientRect();
      if (r.bottom > bottom) { bottom = r.bottom; last = node; }
    }
    if (last !== null && bottom > top + 0.5) wrong.push(`the dock covers the end of the page: ${named(last)} ends at ${Math.round(bottom)}, the dock starts at ${Math.round(top)}`);
    window.scrollTo({ top: was, behavior: 'instant' });
  }
  return wrong;
}

async function look(label) {
  const page = app.page;
  await app.idle();
  await assertSound(page, label, { heading: !label.includes('sheet') });
  assert.deepEqual(await page.call(lookAtPhone), [], label);
}

const shownIn = selector => app.page.eval(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); return n !== null && n.getBoundingClientRect().height > 0; })()`);

for (const size of SIZES) {
  test(`every screen at ${size.width}px: no wider than the window, 44px targets, 16px fields, and nothing under the dock at the end`, attempt(() => app, async () => {
    const page = app.page;
    await page.setViewport(size.width, size.height);
    await app.visit(SECTIONS, name => look(`${name} at ${size.width}px`));
    // Every insight.
    await app.open('insights');
    const views = JSON.parse(await page.eval(`JSON.stringify([...document.getElementById('insView').options].map(o => o.value))`));
    for (const view of views) {
      await page.choose('#insView', view);
      await app.idle();
      await look(`Insights, ${view}, at ${size.width}px`);
    }
  }));

  test(`what is opened from a screen at ${size.width}px: a row, the forms, a selection, the More sheet and the bell`, attempt(() => app, async () => {
    const page = app.page;
    await page.setViewport(size.width, size.height);
    // The form of a transaction, of every kind, and its list of categories.
    await app.newTransaction();
    const kinds = JSON.parse(await page.eval(`JSON.stringify([...document.querySelectorAll('#view [data-kind]')].map(n => n.dataset.kind))`));
    assert.ok(kinds.length >= 4, 'the form offers its kinds');
    for (const kind of kinds) {
      await page.click(`#view [data-kind="${kind}"]`);
      await app.idle();
      await look(`a new ${kind} at ${size.width}px`);
    }
    await page.click('#addPick');
    await page.locate('#addPickQ');
    await look(`the list of categories at ${size.width}px`);
    await page.press('Escape');
    await page.click('#addSave');
    await page.locate('#addForm .msg.err');
    await look(`a refused transaction at ${size.width}px`);
    await page.press('Escape');
    await app.says('#view h1', 'Transactions');
    await app.settled();
    // An open row, the folded actions and a selection.
    await page.click('#txRoot .row.tap');
    await page.locate('#txRoot [data-act="delete"]');
    await look(`an open transaction at ${size.width}px`);
    await page.press('Escape');
    await app.action('[data-mode="select"]');
    await page.locate('#txRoot button[data-sel="all"]');
    await page.click('#txRoot button[data-sel="all"]');
    await app.idle();
    await look(`a selection at ${size.width}px`);
    await page.press('Escape');
    await app.idle();
    // The forms opened from a list.
    for (const [key, opener, field] of [['accounts', '#accAdd', '#aName'], ['recurring', '#recAdd', '#recName'], ['goals', '#goalAdd', '#goalName'], ['payees', '#payNew', '#payName'], ['beneficiaries', '#benNew', '#benName'], ['projects', '#proNew', '#proName']]) {
      await app.open(key);
      await page.click(opener);
      await page.locate(field);
      await look(`the form of ${key} at ${size.width}px`);
      await page.press('Escape');
      await app.idle();
      assert.equal(await shownIn(field), false, `Escape closes the form of ${key}`);
    }
    // An open row of every list that has them.
    for (const key of ['accounts', 'owed', 'recurring', 'goals', 'payees', 'beneficiaries', 'projects', 'categories']) {
      await app.open(key);
      await reveal(page, '#view');
      await page.click('#view .row.tap:not(.grp)');
      await page.waitFor(`document.querySelector('#view .row.tap[aria-expanded="true"]') !== null`, { message: `a row of ${key} to open` });
      await look(`an open row of ${key} at ${size.width}px`);
      await page.press('Escape');
      await app.idle();
    }
    // The sheet and the list under the bell.
    await app.open('home');
    await page.click('#moreToggle');
    await page.waitFor('!document.getElementById("moreSheet").hidden');
    await look(`the More sheet at ${size.width}px`);
    await page.press('Escape');
    await page.waitFor('document.getElementById("moreSheet").hidden');
    await page.click('#attentionBell');
    await page.waitFor('document.getElementById("attentionDialog").open');
    assert.equal(await page.eval(`(() => { const r = document.getElementById('attentionDialog').getBoundingClientRect(); return r.left >= 0 && r.right <= document.documentElement.clientWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5; })()`), true, 'the list under the bell is inside the window');
    await page.press('Escape');
    await page.waitFor('!document.getElementById("attentionDialog").open');
  }));
}

test('neighbours in a bar are at least 8px apart at 320px and 375px: the header, the actions over the list and a selection', attempt(() => app, async () => {
  const page = app.page;
  // The least room between two controls of one bar that stand side by side. Runs in the page.
  const least = selector => page.eval(`(() => {
    const boxes = [...document.querySelectorAll(${JSON.stringify(selector)})].map(n => n.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
    let gap = Infinity;
    for (const a of boxes) for (const b of boxes) {
      if (a === b || a.bottom <= b.top || b.bottom <= a.top || b.left < a.right - 0.5) continue;
      gap = Math.min(gap, b.left - a.right);
    }
    return gap === Infinity ? null : Math.round(gap * 10) / 10;
  })()`);
  for (const size of SIZES) {
    await page.setViewport(size.width, size.height);
    await app.open('transactions');
    for (const [name, selector] of [['the header', '.top > .monthbox, .top > button:not([hidden])'], ['the actions over the list', '.tx-act > button']]) {
      const gap = await least(selector);
      assert.ok(gap === null || gap >= 7.5, `${name} at ${size.width}px: ${gap}px between neighbours`);
    }
    await app.action('[data-mode="select"]');
    await page.locate('#txRoot button[data-sel="all"]');
    const gap = await least('.tx-sel .ctl > button');
    assert.ok(gap === null || gap >= 7.5, `a selection at ${size.width}px: ${gap}px between neighbours`);
    await page.press('Escape');
    await app.idle();
  }
}));

test('a folded phone (280px) reads the month whole, and no screen is wider than the window', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(280, 653);
  await app.visit(SECTIONS, async name => assert.equal(await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0, `${name} at 280px`));
  // A switch can stand past the edge without the page growing wider, by the fonts of the machine.
  await app.open('settings');
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('#setNav button, #setNav .switch')].filter(n => n.getBoundingClientRect().right > innerWidth).map(n => n.className)`), [], 'Settings at 280px');
  await app.open('home');
  assert.equal(await page.eval(`(() => { const s = document.getElementById('monthPick'); return s.scrollWidth <= s.clientWidth + 1 && s.getBoundingClientRect().width >= 44; })()`), true, 'the month is not cut short');
}));

test('a phone on its side: the bar at the top scrolls away with the page, the sheet scrolls inside itself, and the page stays as wide as the window', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(568, 320, true);
  await app.open('transactions');
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.top')).position`), 'static');
  assert.equal(await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0);
  await page.eval(`window.scrollTo({ top: 400, behavior: 'instant' })`);
  assert.ok(await page.eval(`document.querySelector('.top').getBoundingClientRect().bottom <= 0`), 'the bar has left the window');
  await page.eval(`window.scrollTo({ top: 0, behavior: 'instant' })`);
  await page.click('#moreToggle');
  await page.waitFor('!document.getElementById("moreSheet").hidden');
  assert.deepEqual(JSON.parse(await page.eval(`(() => { const s = getComputedStyle(document.querySelector('.sheet-in')); const r = document.querySelector('.sheet-in').getBoundingClientRect(); return JSON.stringify([s.overflowY, s.overscrollBehaviorY, r.top >= 0]); })()`)), ['auto', 'contain', true]);
  await page.press('Escape');
  await page.waitFor('document.getElementById("moreSheet").hidden');
  // A taller window keeps the bar in place.
  await page.setViewport(375, 812);
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.top')).position`), 'sticky');
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));
