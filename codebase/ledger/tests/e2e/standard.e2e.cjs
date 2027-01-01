// How every screen is built (SCREENS.md, since 0.67), held to in a real browser.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, DESKTOP, PHONE } = require('./support/harness.cjs');

let app;
const current = () => app.page.eval(`[...document.querySelectorAll(':is(#tabNav, #dock) :is([aria-current="page"], [aria-current="true"])')].filter(n => n.getClientRects().length > 0).map(n => n.dataset.section ?? n.id)`);
const size = one => app.page.setViewport(one.width, one.height);

before(async () => { app = await start({}); await app.signIn(); await size(DESKTOP); });
after(async () => { await app?.stop(); });

test('New transaction can be pressed while another month is on its way', attempt(() => app, async () => {
  const page = app.page;
  for (const [one, steps] of [[DESKTOP, 2], [PHONE, 4]]) {
    await size(one);
    await app.open('transactions'); await app.settled();
    app.standIn.serve.delay = 1200;
    try {
      // Several months at once: the last one has not been asked for ahead, nor before.
      await page.eval(`(() => { const back = document.getElementById('monthPrev'); for (let i = 0; i < ${steps}; i++) back.click(); })()`);
      await page.waitFor(`document.getElementById('view').getAttribute('aria-busy') === 'true'`, { message: 'the list to be on its way' });
      // A press by the pointer: what it lands on is the button itself.
      const at = await page.eval(`(() => { const r = [...document.querySelectorAll('#txRoot .ph-acts [data-go="add"], #dock [data-section="add"]')].find(n => n.getClientRects().length > 0).getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const b = document.elementFromPoint(x, y).closest('button'); b?.click(); return b?.textContent; })()`);
      assert.equal(at, one === PHONE ? 'New' : 'New transaction');   // a phone has it in the dock (0.71)
      await page.waitFor(`document.getElementById('addForm') !== null`, { message: 'the form' });
    } finally { app.standIn.serve.delay = 0; }
    await app.settled();
    await page.click('#addCancel'); await app.settled();
    for (let i = 0; i < steps; i++) await page.click('#monthNext');
    await app.settled();
  }
}));

test('while a recurring transaction is confirmed the menu shows Plan and its tab Recurring, as the trail does; a new transaction shows Transactions', attempt(() => app, async () => {
  const page = app.page;
  for (const one of [DESKTOP, PHONE]) {
    await size(one);
    await app.open('recurring'); await app.settled();
    if (one === PHONE) await app.settled();
    // The month before has the loan's payment still to confirm.
    await page.click('#monthPrev'); await app.settled();
    await page.eval(`[...document.querySelectorAll('#recRoot button')].find(b => b.textContent.trim() === 'Confirm').click()`);
    await page.waitFor(`document.getElementById('addForm') !== null`, { message: 'the form' });
    await app.settled();
    const tab = () => page.eval(`document.querySelector('#subNav [aria-current="page"]').dataset.section`);   // Plan goes by its first screen, Budget
    assert.deepEqual([await current(), await tab()], [['budget'], 'recurring']);
    await page.click('#addBack'); await app.settled();
    assert.deepEqual([await current(), await tab()], [['budget'], 'recurring']);
    await page.click('#monthNext'); await app.settled();
    await app.open('transactions'); await app.newTransaction(); await app.settled();
    assert.deepEqual(await current(), ['transactions']);
    await page.click('#addCancel'); await app.settled();
  }
}));

// ── Forms ─────────────────────────────────────────────────────────────────────

const SIZES = [{ width: 1920, height: 1000 }, DESKTOP, { width: 1100, height: 800 }, { width: 900, height: 900 }, PHONE];

// The rows of every form on screen that are not full: what is on them, and how much is left.
const gaps = () => app.page.eval(`(() => {
  const out = [];
  for (const form of document.querySelectorAll('.form')) {
    const box = form.getBoundingClientRect(), rows = new Map();
    for (const node of form.children) { const r = node.getBoundingClientRect(); if (r.width > 0) rows.set(Math.round(r.top), [...(rows.get(Math.round(r.top)) ?? []), [r.right, node.textContent.trim().slice(0, 24)]]); }
    for (const fields of rows.values()) { const right = Math.max(...fields.map(([at]) => at)); if (box.right - right > 2) out.push(fields.map(([, name]) => name).join(' | ') + ': ' + Math.round(box.right - right) + 'px'); }
  }
  return out;
})()`);
// (A change of the window's size is heard on the next frame.)
const frame = () => app.page.eval('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
const full = async what => { for (const one of SIZES) { await size(one); await app.settled(); await frame(); assert.deepEqual(await gaps(), [], `${what} at ${one.width}`); } await size(DESKTOP); await frame(); };
const has = selector => app.page.eval(`document.querySelector(${JSON.stringify(selector)}) !== null`);
const press = async words => { await app.page.eval(`[...document.querySelectorAll('#view button')].find(b => b.textContent.trim() === ${JSON.stringify(words)}).click()`); await app.settled(); };

test('every row of every form is full, in each of its kinds, at every width', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await app.open('transactions'); await app.newTransaction(); await app.settled();
  for (const kind of ['spending', 'income', 'transfer', 'adjustment']) { await page.eval(`document.querySelector('[data-kind="${kind}"]').click()`); await full('New transaction, ' + kind); }
  await page.eval(`document.querySelector('[data-kind="spending"]').click()`); await app.settled();
  await page.click('#addCancel'); await app.settled();
  await app.open('accounts'); await press('New account');
  for (const type of await page.eval(`[...document.querySelector('#accForm select[data-field="subtype_key"]').options].map(o => o.value)`)) {
    await page.choose('#accForm select[data-field="subtype_key"]', type);
    await full('New account, ' + type);
  }
  await page.click('#accCancel'); await app.settled();
  await app.open('recurring'); await page.click('#recAdd'); await app.settled();
  await full('New recurring transaction');
  for (const every of await page.eval(`[...document.querySelector('[data-field="frequency"]').options].map(o => o.value)`)) { await page.choose('[data-field="frequency"]', every); await full('Recurring, ' + every); }
  await page.click('#recCancel'); await app.settled();
  await app.open('goals'); await page.click('#goalAdd'); await app.settled();
  await full('New goal');
  await page.click('#goalCancel'); await app.settled();
  for (const [section, button, cancel] of [['payees', '#payNew', '[data-act="cancel-new"]'], ['beneficiaries', '#benNew', '[data-act="cancel-new"]'], ['projects', '#proNew', '[data-act="cancel-form"]']]) {
    await app.open(section); await page.click(button); await app.settled();
    await full('New, on ' + section);
    await page.click(cancel); await app.settled();
  }
  await page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'import' } }))`); await app.settled();
  for (const kind of await page.eval(`[...document.querySelector('#impType').options].map(o => o.value)`)) { await page.choose('#impType', kind); await app.settled(); await full('Import, ' + kind); }
}));

test('the category list opens over the form: no other field moves, and a press elsewhere, Escape and a choice shut it', attempt(() => app, async () => {
  const page = app.page;
  for (const one of [DESKTOP, PHONE]) {
    await size(one);
    await app.open('transactions'); await app.newTransaction(); await app.settled();
    const at = () => page.eval(`(() => { const top = document.getElementById('addForm').getBoundingClientRect().top; return JSON.stringify([...document.querySelectorAll('#addForm .field')].map(n => { const r = n.getBoundingClientRect(); return [Math.round(r.top - top), Math.round(r.left), Math.round(r.height)]; })); })()`);
    const shut = await at();
    await page.click('#addPick');
    await page.waitFor(`document.activeElement?.id === 'addPickQ'`, { message: 'the search box' });
    assert.equal(await at(), shut, 'nothing moves');
    const list = await page.eval(`(() => { const r = document.getElementById('addPickList').getBoundingClientRect(); return { left: r.left, right: r.right, height: r.height, rows: document.querySelectorAll('#addPicks button').length }; })()`);
    assert.ok(list.left >= 0 && list.right <= one.width && list.height >= 100 && list.rows > 5, JSON.stringify(list));
    // A press on another field shuts it, and lands on that field.
    await page.click('#addAmount');
    assert.deepEqual([await has('#addPickList'), await page.eval('document.activeElement.id')], [false, 'addAmount']);
    await page.click('#addPick'); await page.press('Escape');
    assert.deepEqual([await has('#addPickList'), await has('#addForm'), await page.eval('document.activeElement.id')], [false, true, 'addPick']);
    await page.click('#addPick'); await page.fill('#addPickQ', 'coffee'); await page.click('#addPicks button');
    assert.equal(await app.text('#addPickT'), 'Coffee & snacks');
    assert.equal(await has('#addPickList'), false);
    await page.click('#addCancel'); await app.settled();
  }
}));

test('with no projects every form shows the field on None, and one added from there comes back chosen, with what was typed', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  // The copy with no project in it, and nothing that has one.
  const { runtime } = app.standIn;
  for (const sheet of runtime.sheets) {
    const at = sheet.rows[0]?.indexOf('project_id') ?? -1;
    if (at >= 0) sheet.rows.slice(1).forEach(row => { row[at] = ''; });
    if (sheet.name === 'projects') sheet.rows.length = 1;
  }
  runtime.ctx.bumpDataVersion_();
  await page.eval(`document.dispatchEvent(new CustomEvent('lg:reload'))`); await app.settled();
  const value = selector => page.eval(`document.querySelector(${JSON.stringify(selector)}).value`);
  await app.open('transactions'); await app.newTransaction(); await app.settled();
  await page.fill('#addAmount', '12.34'); await page.fill('#addDescription', 'Half typed');
  assert.equal(await value('#addProject'), '');
  await page.click('[data-new-project]'); await app.settled();
  assert.equal(await has('#proForm'), true, 'the form of a new project');
  // Put away: the first form is as it was.
  await page.click('[data-act="cancel-form"]'); await app.settled();
  assert.deepEqual([await value('#addAmount'), await value('#addDescription'), await value('#addProject')], ['12.34', 'Half typed', '']);
  // The other three forms have it too.
  await app.open('accounts'); await press('New account'); await page.fill('#accForm [data-field="name"]', 'A Pot');
  assert.equal(await has('#accForm [data-new-project]'), true);
  await app.open('recurring'); await page.click('#recAdd'); await app.settled();
  assert.equal(await has('#recProject') && await has('#view [data-new-project]'), true);
  await page.click('#recCancel'); await app.settled();
  await app.open('payees'); await page.click('#payNew'); await app.settled();
  assert.equal(await has('#payProject') && await has('#view [data-new-project]'), true);
  await page.click('[data-act="cancel-new"]'); await app.settled();
  // Saved from the account's form: chosen there, and to choose on the others.
  await app.open('accounts'); await app.settled();
  await page.click('[data-new-project]'); await app.settled();
  await page.fill('#proName', 'Harbour Flat'); await page.click('#proSave');
  await page.waitFor(`document.querySelector('#aProject')?.selectedOptions[0]?.textContent === 'Harbour Flat'`, { message: 'the account form with the new project' });
  assert.equal(await value('#accForm [data-field="name"]'), 'A Pot');
  await app.settled();
  await page.click('#accCancel'); await app.settled();
  await app.open('projects'); await app.settled();
  await page.click('#proNew'); await page.click('[data-act="cancel-form"]'); await app.settled();
  assert.equal(await has('#proNew'), true, 'opened on its own screen, it stays there');
}));

// ── Bars, text and counts ─────────────────────────────────────────────────────

test('the bars of one card have tracks of one length, text under a title and on Rates uses the width, and Projects says a number under its heading', attempt(() => app, async () => {
  const page = app.page;
  for (const one of [DESKTOP, PHONE]) {
    await size(one);
    for (const section of ['accounts', 'budget']) {
      await app.open(section); await app.settled();
      const tracks = await page.eval(`[...document.querySelectorAll('.meters')].map(list => [...new Set([...list.querySelectorAll('.bar')].map(bar => Math.round(bar.getBoundingClientRect().width)))])`);
      assert.ok(tracks.length > 0 && tracks.every(card => card.length === 1 && card[0] > 60), `${section} at ${one.width}: ${JSON.stringify(tracks)}`);
    }
    await page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'settings:rates' } }))`); await app.settled();
    assert.equal(await page.eval(`(() => { const n = document.querySelector('.rate-intro'), s = getComputedStyle(n.parentNode); return Math.round(n.parentNode.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - n.getBoundingClientRect().width); })()`), 0);
    await app.open('projects'); await app.settled();
    assert.equal(await page.eval(`document.querySelector('#proList .amt small').getClientRects().length > 0`), one === PHONE);
  }
}));

// ── The order of a screen, and the buttons of a form ──────────────────────────

test('every screen has its parts in one order, and one main action, first', attempt(() => app, async () => {
  const page = app.page;
  for (const one of [DESKTOP, PHONE]) {
    await size(one);
    for (const section of ['transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'explore', 'payees', 'beneficiaries', 'projects', 'categories']) {
      await page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: '${section}', exact: true } }))`); await app.settled();
      const seen = await page.eval(`(() => { const tops = {}; for (const [name, selector] of Object.entries({ title: '#view h1', figures: '#view .strip', find: '#view .tools:not(.exp-tools,.bud-set) .tools-l', how: '#view .how', list: '#view .card, #view .goals, #view .cat-tree' })) {
        const node = [...document.querySelectorAll(selector)].find(n => n.getClientRects().length > 0 && !(name === 'how' && n.closest('.card'))); if (node) tops[name] = node.getBoundingClientRect().top; }
        const acts = [...document.querySelectorAll('#view .ph-acts>button')].filter(b => b.getClientRects().length > 0).map(b => b.classList.contains('primary')); return { tops, acts }; })()`);
      if (section === 'transactions') delete seen.tops.how;   // under its list (SCREENS.md)
      const order = ['title', 'figures', 'find', 'how', 'list'].filter(name => name in seen.tops), tops = order.map(name => seen.tops[name]);
      assert.deepEqual(tops, tops.slice().sort((a, b) => a - b), `${section} at ${one.width}: ${JSON.stringify(seen.tops)}`);
      assert.ok(seen.acts.filter(Boolean).length <= 1 && (seen.acts.indexOf(true) <= 0), `${section}: the main action is first`);
    }
  }
}));

test('every form for something new ends with "Add <thing>" and Cancel, the tick on the first, and shows no month at the top', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  for (const [section, open, words] of [['transactions', '#txRoot [data-go="add"]', 'Add transaction'], ['accounts', '#accAdd', 'Add account'], ['recurring', '#recAdd', 'Add recurring transaction'], ['goals', '#goalAdd', 'Add goal'],
    ['payees', '#payNew', 'Add payee'], ['beneficiaries', '#benNew', 'Add beneficiary'], ['projects', '#proNew', 'Add project']]) {
    await app.open(section); await page.click(open); await app.settled();
    const buttons = await page.eval(`[...document.querySelectorAll('#view form .ctl button')].filter(b => b.getClientRects().length > 0 && b.closest('.field') !== null && b.type !== 'reset').map(b => [b.textContent.trim(), b.classList.contains('primary')])`);
    const ctl = buttons.filter(([text]) => /^(Add |Save|Cancel)/.test(text));
    assert.deepEqual([ctl[0], ctl.at(-1)], [[words, true], ['Cancel', false]], section);
    assert.equal(await page.eval(`document.getElementById('monthPick').getClientRects().length`), 0, `${section}: no month`);
    await page.eval('history.back()'); await app.settled();
  }
}));
