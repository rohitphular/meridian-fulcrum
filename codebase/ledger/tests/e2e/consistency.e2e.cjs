// One page, one way (0.55): every screen and every state below one is walked
// in a real browser, on the sample book, at 1280px and at 1800px, and held to
// the same five rules:
//   (a) what is drawn spans the body: the page head, the toolbar, the strip and
//       the first card start at the body's left edge, and nothing that stands
//       across the body is narrower than 90% of it, unless it is in NARROW
//       below, with the reason;
//   (b) a form opened from a list is the shared whole-card form and has the
//       body's width from 1100px;
//   (c) there is exactly one h1, drawn by the page head, with the trail above
//       it when the screen is below the top level, and none at the top;
//   (d) on a screen that is a list the main action is in the page head, at
//       its right edge;
//   (e) what narrows or chooses (Show, Period, a search, a filter) stands in
//       the one toolbar, every control of it one height.
// The trail itself is walked too: its words, its links, Back and Forward, the
// deep link of every place, Escape, and the name of the browser tab.
// Runs as Chrome on Linux draws the page as well (LEDGER_E2E_LINUX=1).
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, TODAY } = require('./support/harness.cjs');
const { importSamples } = require('./support/samples-import.cjs');

const WIDTHS = [1280, 1800];

// What may stand across the body and be narrower than 90% of it, and why.
const NARROW = [
  ['.crumbs', 'the trail is as long as its words'],
  ['.how', 'a closed disclosure is one line of words; opened, its text keeps a readable measure'],
  ['.hint, .sub, .mut, p', 'a sentence keeps a readable measure'],
  ['.msg', 'a message keeps a readable measure'],
  ['.ctl', 'a row of buttons is as wide as its buttons'],
];

// Where the first card does not start at the body's left edge, and why.
const BESIDE = [
  ['settings', 'the list of sections stands at the body\'s left edge and the cards of the one chosen beside it: together they span the body'],
];

let app;

before(async () => {
  app = await start({ seed: 'empty', width: 1800, height: 1000 });
  await app.signIn();
  await importSamples(app, TODAY);
});
after(async () => { if (app) await app.stop(); });

const go = async link => {
  await app.page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: ${JSON.stringify(link)} } }))`);
  await app.settled();
};
const rowOf = (root, name) => app.page.eval(`(() => { const row = [...document.querySelectorAll('${root} .row.tap')].find(node => node.textContent.includes(${JSON.stringify(name)})); row.scrollIntoView({ block: 'center', behavior: 'instant' }); const own = row.closest('.row-w')?.querySelector('.more-b') ?? row; if (own.getAttribute('aria-expanded') !== 'true') own.click(); return true; })()`);
const escape = async () => { await app.page.press('Escape'); await app.settled(); };

// Every screen and every state below one: how it is reached, the trail it shows (none at the top level), whether
// it is a list (its main action in the head) and the form it holds.
const STATES = [
  { name: 'home', open: () => go('home'), trail: [] },
  { name: 'alerts', open: () => go('alerts'), trail: [] },
  { name: 'transactions', open: () => go('transactions'), trail: [], list: true },
  { name: 'transactions: new transaction', open: async () => { await go('transactions'); await app.newTransaction(); }, trail: ['Transactions', 'New transaction'], form: '#view form.add-form', close: escape },
  { name: 'accounts', open: () => go('accounts'), trail: [], list: true },
  { name: 'accounts: new account', open: async () => { await go('accounts'); await app.page.click('#accAdd'); await app.settled(); }, trail: ['Accounts', 'New account'], form: '#accForm', close: escape },
  { name: 'accounts: edit an account', open: async () => { await go('accounts'); await rowOf('#accRoot', 'Everyday Current'); await app.settled(); await app.page.click('#accRoot button[data-act="edit"]'); await app.settled(); },
    trail: ['Accounts', 'Everyday Current', 'Edit Everyday Current'], form: '#accForm', close: escape },
  { name: 'accounts: reconcile', open: async () => { await go('accounts'); await rowOf('#accRoot', 'Everyday Current'); await app.settled(); await app.page.click('#accRoot button[data-act="reconcile"]'); await app.settled(); },
    trail: ['Accounts', 'Everyday Current', 'Reconcile'], form: '#recForm' },
  { name: 'accounts: import', open: async () => { await go('accounts'); await go('import:accounts'); }, trail: ['Accounts', 'Import accounts'] },
  { name: 'budget', open: () => go('budget'), trail: [] },
  { name: 'debts', open: () => go('debts'), trail: [] },
  { name: 'debts: new debt', open: async () => { await go('debts'); await app.page.click('#debtAdd'); await app.settled(); }, trail: ['Debts', 'New debt'], form: '#accForm', close: escape },
  { name: 'recurring', open: () => go('recurring'), trail: [], list: true },
  { name: 'recurring: new', open: async () => { await go('recurring'); await app.page.click('#recAdd'); await app.settled(); }, trail: ['Recurring', 'New recurring transaction'], form: '#recForm', close: escape },
  { name: 'goals', open: () => go('goals'), trail: [], list: true },
  { name: 'goals: new goal', open: async () => { await go('goals'); await app.page.click('#goalAdd'); await app.settled(); }, trail: ['Goals', 'New goal'], form: '#goalForm', close: escape },
  { name: 'insights', open: () => go('insights:categories'), trail: [] },
  ...[['flow', 'Income and spending over time'], ['split', 'Where the money went'], ['beneficiaries', 'By beneficiary'], ['payees', 'Top payees'], ['worth', 'Net worth over time'], ['debt', 'Debt'], ['changes', 'What changed']]
    .map(([key, label]) => ({ name: 'insights: ' + key, open: () => go('insights:' + key), trail: ['Insights', label] })),
  { name: 'explore', open: () => go('explore'), trail: [] },
  { name: 'explore: narrowed', open: () => go('explore:spending/sub/6m/group=food'), trail: [] },
  { name: 'payees', open: () => go('payees:all'), trail: [], list: true },
  ...[['type', 'By type'], ['place', 'By place'], ['channel', 'Online and in person'], ['unset', 'Not set up']].map(([key, label]) => ({ name: 'payees: ' + key, open: () => go('payees:' + key), trail: ['Payees', label], list: true })),
  { name: 'payees: new payee', open: async () => { await go('payees:all'); await app.page.click('#payNew'); await app.settled(); }, trail: ['Payees', 'New payee'], form: '#payForm', close: escape },
  { name: 'payees: edit a payee', open: async () => { await go('payees:all'); await rowOf('#payList', 'Corner Grocer'); await app.settled(); await app.page.click('#payList button[data-act="edit"]'); await app.settled(); },
    trail: ['Payees', 'Corner Grocer', 'Edit payee'], form: '#payForm', close: escape },
  { name: 'beneficiaries', open: () => go('beneficiaries'), trail: [], list: true },
  { name: 'beneficiaries: new beneficiary', open: async () => { await go('beneficiaries'); await app.page.click('#benNew'); await app.settled(); }, trail: ['Beneficiaries', 'New beneficiary'], form: '#benForm', close: escape },
  { name: 'projects', open: () => go('projects'), trail: [], list: true },
  { name: 'projects: new project', open: async () => { await go('projects'); await app.page.click('#proNew'); await app.settled(); }, trail: ['Projects', 'New project'], form: '#proForm', close: escape },
  { name: 'categories', open: () => go('categories:spending'), trail: [] },
  ...[['income', 'Income'], ['transfer', 'Transfer'], ['adjustment', 'Adjustment']].map(([key, label]) => ({ name: 'categories: ' + key, open: () => go('categories:' + key), trail: ['Categories', label] })),
  ...[['general', 'General'], ['rates', 'Rates'], ['data', 'Data'], ['security', 'Security'], ['about', 'About']].map(([key, label]) => ({ name: 'settings: ' + key, open: () => go('settings:' + key), trail: ['Settings', label] })),
  { name: 'settings: data: import', open: async () => { await go('settings:data'); await app.page.click('#setImport button[data-go]'); await app.settled(); }, trail: ['Settings', 'Data', 'Import projects'] },
];

// Runs in the page: what breaks one of the five rules on the screen in front.
function broken(state, narrow) {
  const wrong = [];
  const view = document.getElementById('view');
  const body = view.getBoundingClientRect();
  const seen = node => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(node).visibility !== 'hidden'; };
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const name = node => node.tagName.toLowerCase() + (node.id ? '#' + node.id : '') + (typeof node.className === 'string' && node.className !== '' ? '.' + node.className.trim().split(/\s+/).join('.') : '');
  const wide = window.matchMedia('(min-width:1100px)').matches;

  // (c) One h1, the page head's; the trail above it below the top level, and none at the top.
  const heads = [...view.querySelectorAll('h1')].filter(seen);
  if (heads.length !== 1) wrong.push(`(c) ${heads.length} h1 on screen`);
  else if (heads[0].closest('.ph') === null) wrong.push('(c) the h1 is not the page head\'s');
  const navs = [...view.querySelectorAll('nav[aria-label="Breadcrumb"]')];
  const crumbs = navs.length === 0 ? [] : [...navs[0].querySelectorAll(':scope > ol > li')];
  if (navs.length > 1) wrong.push('(c) more than one trail');
  if (JSON.stringify(crumbs.map(text)) !== JSON.stringify(state.trail)) wrong.push(`(c) the trail is ${JSON.stringify(crumbs.map(text))}, not ${JSON.stringify(state.trail)}`);
  if (crumbs.length > 0) {
    if (navs[0].closest('.ph') === null || navs[0].compareDocumentPosition(heads[0]) !== Node.DOCUMENT_POSITION_FOLLOWING) wrong.push('(c) the trail is not above the h1 in the page head');
    const last = crumbs[crumbs.length - 1];
    if (last.getAttribute('aria-current') !== 'page' || last.querySelector('a') !== null) wrong.push('(c) the last place of the trail is not the current page');
    if (text(last) !== text(heads[0])) wrong.push(`(c) the h1 "${text(heads[0])}" is not the place the trail ends on`);
    for (const one of crumbs.slice(0, -1)) {
      const link = one.querySelector('a[data-crumb]');
      if (link === null || link.tabIndex < 0) wrong.push(`(c) "${text(one)}" in the trail is not a link the keyboard reaches`);
    }
  }

  // (a) What stands across the body starts at its left edge and is at least 90% of it.
  const root = view.firstElementChild !== null && view.children.length === 1 ? view.firstElementChild : view;
  const blocks = [...root.children].filter(seen);
  for (const node of blocks) {
    const box = node.getBoundingClientRect();
    const allowed = narrow.some(([selector]) => node.matches(selector));
    if (Math.abs(box.left - body.left) > 2) wrong.push(`(a) ${name(node)} starts ${Math.round(box.left - body.left)}px from the body's left edge`);
    if (!allowed && box.width < body.width * 0.9) wrong.push(`(a) ${name(node)} is ${Math.round(box.width)}px of the ${Math.round(body.width)}px body`);
    if (box.right - body.right > 2) wrong.push(`(a) ${name(node)} runs ${Math.round(box.right - body.right)}px past the body`);
  }
  const edge = (what, node) => {
    if (node === null || node === undefined || !seen(node)) return;
    const box = node.getBoundingClientRect();
    if (Math.abs(box.left - body.left) > 2) wrong.push(`(a) the ${what} starts ${Math.round(box.left - body.left)}px from the body's left edge`);
  };
  edge('page head', view.querySelector('.ph'));
  edge('toolbar', [...view.querySelectorAll('.tools')].find(seen));
  edge('strip', [...view.querySelectorAll('.strip')].filter(seen).find(node => node.parentElement === root));
  if (!state.beside) edge('first card', [...view.querySelectorAll('.card')].find(seen));
  const head = view.querySelector('.ph');
  if (head !== null && Math.abs(head.getBoundingClientRect().right - body.right) > 2) wrong.push('(a) the page head does not reach the body\'s right edge');

  // (b) A form opened from a list is the shared whole card, with the body's width from 1100px.
  for (const form of [...view.querySelectorAll('form.card')].filter(seen)) {
    if (!form.matches('.form-card, .add-form')) wrong.push(`(b) ${name(form)} is not the shared form`);
    const box = form.getBoundingClientRect();
    if (wide && Math.abs(box.width - body.width) > 2) wrong.push(`(b) ${name(form)} is ${Math.round(box.width)}px of the ${Math.round(body.width)}px body`);
    if (wide && getComputedStyle(form.querySelector('.form')).gridTemplateColumns.split(' ').length !== 4) wrong.push(`(b) ${name(form)} is not four columns`);
  }
  if (state.form !== null && document.querySelector(state.form) === null) wrong.push(`(b) no ${state.form} on screen`);

  // (d) A list has its main action in the page head, at its right edge.
  if (state.list === true) {
    const acts = view.querySelector('.ph .ph-acts');
    const main = acts === null ? null : acts.querySelector('button.primary');
    if (main === null || !seen(main)) wrong.push('(d) no main action in the page head');
    else if (Math.abs(acts.getBoundingClientRect().right - body.right) > 2) wrong.push(`(d) the head's actions end ${Math.round(body.right - acts.getBoundingClientRect().right)}px from the body's right edge`);
  }

  // (e) Show, Period, a search and a filter stand in the toolbar, every control of it one height.
  for (const pick of view.querySelectorAll('.pick-l, .search')) if (seen(pick) && pick.closest('.tools') === null) wrong.push(`(e) ${name(pick)} is outside the toolbar`);
  for (const bar of [...view.querySelectorAll('.tools')].filter(seen)) {
    // (A row of segments is one control: its buttons are inside its border.)
    const controls = [...bar.querySelectorAll('select, .search, .seg, button')].filter(node => seen(node) && node.parentElement.closest('.seg') === null);
    const heights = [...new Set(controls.map(node => Math.round(node.getBoundingClientRect().height)))];
    if (heights.length > 1 || (heights.length === 1 && heights[0] !== 44)) wrong.push(`(e) the controls of ${name(bar)} are ${heights.join(', ')}px tall`);
  }
  for (const seg of [...view.querySelectorAll('.seg.segs')].filter(seen)) {
    if (seg.closest('form') !== null) continue;
    const height = Math.round(seg.getBoundingClientRect().height);
    // (The mode of Settings, Appearance is a setting, a field of its card: it is the one of these that narrows nothing.)
    if (seg.closest('.tools') === null && seg.id !== 'modePick') wrong.push(`(e) ${name(seg)} is outside the toolbar`);
    if (height !== 44) wrong.push(`(e) ${name(seg)} is ${height}px tall`);
  }
  return wrong;
}

// The states in groups, so that no one test is a long one.
const GROUPS = [];
for (let at = 0; at < STATES.length; at += 9) GROUPS.push(STATES.slice(at, at + 9));

for (const width of WIDTHS) {
  GROUPS.forEach((group, index) => {
    test(`at ${width}px the five rules hold on ${group[0].name} to ${group[group.length - 1].name} (${index + 1} of ${GROUPS.length})`, attempt(() => app, async () => {
      const page = app.page;
      await page.setViewport(width, 1000);
      const wrong = {};
      for (const state of group) {
        await state.open();
        const found = await page.eval(`(${broken})(${JSON.stringify({ trail: state.trail, list: state.list === true, form: state.form ?? null, beside: BESIDE.some(([key]) => state.name === key || state.name.startsWith(key + ': ')) && !state.name.includes('import') })}, ${JSON.stringify(NARROW)})`);
        if (found.length > 0) wrong[state.name] = found;
        if (state.close) await state.close();
      }
      assert.deepEqual(wrong, {});
    }));
  });
}

test('the allow-list of what may be narrower than the body names a reason for each entry, and nothing on it is a card, a form or a table', () => {
  for (const [key, reason] of BESIDE) assert.ok(typeof reason === 'string' && reason.length > 10, key);
  for (const [selector, reason] of NARROW) {
    assert.ok(typeof reason === 'string' && reason.length > 10, selector);
    assert.equal(/card|form|table|strip|tools|\.ph\b/.test(selector), false, selector);
  }
});

const title = () => app.page.eval('document.title');
const trail = () => app.page.eval(`[...document.querySelectorAll('#view .ph nav[aria-label="Breadcrumb"] li')].map(node => node.textContent.trim())`);
const heading = () => app.page.eval(`document.querySelector('#view .ph h1').textContent.trim()`);
const back = async () => { await app.page.eval('history.back()'); await app.settled(); };
const forward = async () => { await app.page.eval('history.forward()'); await app.settled(); };

test('the trail is the way back: its links, the browser\u2019s Back and Forward, Escape and the tab\u2019s name all follow the same places', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(1800, 1000);
  // Settings: a section is a place below it.
  await go('home');
  await go('settings:rates');
  assert.deepEqual([await trail(), await heading(), await title()], [['Settings', 'Rates'], 'Rates', 'Rates \u00b7 Settings \u00b7 Ledger']);
  await page.click('#setNav [data-set="security"]');
  await app.settled();
  assert.deepEqual([await trail(), await title()], [['Settings', 'Security'], 'Security \u00b7 Settings \u00b7 Ledger']);
  await back();
  assert.deepEqual(await trail(), ['Settings', 'Rates']);
  await forward();
  assert.deepEqual(await trail(), ['Settings', 'Security']);
  await back();
  await back();
  assert.equal(await page.eval(`document.querySelector('[data-section="home"][aria-current="page"]') !== null`), true, 'Back from the first place of Settings is the screen before it');

  // Payees: a view is a place; its trail leads back to the list, and so does Back.
  await go('payees:all');
  assert.deepEqual([await trail(), await heading(), await title()], [[], 'Payees', 'Payees \u00b7 Ledger']);
  await page.choose('#payShow', 'type');
  await app.settled();
  assert.deepEqual([await trail(), await heading(), await title()], [['Payees', 'By type'], 'By type', 'By type \u00b7 Payees \u00b7 Ledger']);
  await page.choose('#payShow', 'place');
  await app.settled();
  assert.deepEqual(await trail(), ['Payees', 'By place']);
  await back();
  assert.deepEqual([await trail(), await page.eval(`document.getElementById('payShow').value`)], [['Payees', 'By type'], 'type']);
  await forward();
  assert.deepEqual(await trail(), ['Payees', 'By place']);
  await page.click('#view .ph .crumbs a', 'Payees');
  await app.settled();
  assert.deepEqual([await trail(), await heading(), await page.eval(`document.getElementById('payShow').value`)], [[], 'Payees', 'all']);
  // Escape goes up from a view; a form is a place below the list, left by Escape and by its Cancel.
  await page.choose('#payShow', 'channel');
  await app.settled();
  await page.press('Escape');
  await app.settled();
  assert.deepEqual(await trail(), []);
  await page.click('#payNew');
  await app.settled();
  assert.deepEqual([await trail(), await title()], [['Payees', 'New payee'], 'New payee \u00b7 Payees \u00b7 Ledger']);
  await page.click('#payForm button[data-act="cancel-new"]');
  await app.settled();
  assert.deepEqual([await trail(), await heading()], [[], 'Payees']);
  await page.click('#payNew');
  await app.settled();
  await back();
  assert.deepEqual([await trail(), await heading()], [[], 'Payees']);

  // Categories: a type is a place.
  await go('categories:income');
  assert.deepEqual([await trail(), await title()], [['Categories', 'Income'], 'Income \u00b7 Categories \u00b7 Ledger']);
  await page.click('#view .ph .crumbs a', 'Categories');
  await app.settled();
  assert.deepEqual([await trail(), await heading()], [[], 'Categories']);
}));

test('Insights: every level opened is a place in the trail, with a link of its own; Reconcile and Import say where they are', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(1800, 1000);
  await go('insights:beneficiaries');
  assert.deepEqual(await trail(), ['Insights', 'By beneficiary']);
  // Into a person, then into a category of theirs: the table's own buttons.
  await page.click('#insTable button.ins-open');
  await app.settled();
  const person = (await trail())[2];
  assert.ok(typeof person === 'string' && person !== '');
  await page.click('#insTable button.ins-open');
  await app.settled();
  const deep = await trail();
  assert.deepEqual([deep.length, deep.slice(0, 3), await heading(), await title()], [4, ['Insights', 'By beneficiary', person], deep[3], `${deep[3]} \u00b7 ${person} \u00b7 By beneficiary \u00b7 Insights \u00b7 Ledger`]);
  // The place is a link: it opens again from anywhere.
  const link = await page.eval(`history.state.at`);
  await go('home');
  await go(link);
  assert.deepEqual(await trail(), deep);
  // Back walks the levels; a link of the trail jumps to its own.
  await page.click('#view .ph .crumbs a', 'By beneficiary');
  await app.settled();
  assert.deepEqual(await trail(), ['Insights', 'By beneficiary']);
  await back();
  assert.deepEqual(await trail(), deep);
  await page.press('Escape');
  await app.settled();
  assert.deepEqual(await trail(), deep.slice(0, 3));
  await page.click('#view .ph .crumbs a', 'Insights');
  await app.settled();
  assert.deepEqual([await trail(), await heading()], [[], 'Insights']);

  // Reconcile is below the account it is for; its middle place opens Accounts on that account.
  await go('accounts');
  await rowOf('#accRoot', 'Everyday Current');
  await app.settled();
  await page.click('#accRoot button[data-act="reconcile"]');
  await app.settled();
  assert.deepEqual([await trail(), await title()], [['Accounts', 'Everyday Current', 'Reconcile'], 'Reconcile \u00b7 Everyday Current \u00b7 Accounts \u00b7 Ledger']);
  await page.click('#view .ph .crumbs a', 'Everyday Current');
  await app.settled();
  assert.deepEqual([await heading(), await page.eval(`document.querySelector('#accRoot .row.tap.open')?.textContent.includes('Everyday Current') === true`)], ['Accounts', true]);
  // Import says the screen it was opened from.
  await go('settings:data');
  await page.click('#setImport button[data-go]');
  await app.settled();
  assert.deepEqual(await trail(), ['Settings', 'Data', 'Import projects']);
  await page.click('#view .ph .crumbs a', 'Data');
  await app.settled();
  assert.deepEqual(await trail(), ['Settings', 'Data']);
}));

test('a phone shows the trail as one link back to the place above', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(375, 812);
  await go('settings:rates');
  const shown = () => page.eval(`[...document.querySelectorAll('#view .ph .crumbs li')].filter(node => node.getBoundingClientRect().height > 0).map(node => node.textContent.trim())`);
  assert.deepEqual([await shown(), await heading()], [['Settings'], 'Rates']);
  const box = await page.eval(`(() => { const r = document.querySelector('#view .ph .crumbs li:nth-last-child(2) a').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })()`);
  assert.ok(box.h >= 44, `the link back is ${box.h}px tall`);
  await page.click('#view .ph .crumbs li:nth-last-child(2) a');
  await page.locate('#setNav');
  await app.settled();
  assert.deepEqual([await heading(), await page.eval(`document.getElementById('setNav') !== null`)], ['Settings', true]);
  await go('insights:beneficiaries');
  await page.click('#insTable button.ins-open');
  await app.settled();
  assert.deepEqual(await shown(), ['By beneficiary']);
  await page.setViewport(1800, 1000);
}));

test('the name in the trail of a goal or a recurring one being edited opens it in its list (0.58)', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(1280, 900);
  const [head, ...rows] = app.standIn.runtime.sheets.find(sheet => sheet.name === 'accounts').rows;
  const saver = rows.find(row => row[head.indexOf('subtype_key')] === 'savings')[head.indexOf('id')];
  const made = app.standIn.runtime.post({ action: 'create_goal', kind: 'save', name: 'Trail Goal', target_amount: '90000', target_on: '', account_id: saver, notes: '' });
  assert.equal(made.ok, true, JSON.stringify(made));
  await page.reload();
  await app.settled();
  await app.open('recurring');
  await page.eval(`(() => { const all = document.getElementById('recAll'); all.open = true; all.querySelector('.row.tap').click(); })()`);
  await app.idle();
  const name = await page.eval(`document.querySelector('#recAll .row.tap.open .t').textContent.trim()`);
  await page.click('#recAll .row-acts button', 'Edit');
  await app.settled();
  assert.deepEqual(await trail(), ['Recurring', name, 'Edit ' + name]);
  await page.click('#view .ph .crumbs a', name);
  await app.settled();
  assert.deepEqual(await page.eval(`[document.getElementById('recForm') === null, document.getElementById('recAll').open, document.querySelector('#recAll .row.tap.open .t')?.textContent.trim()]`), [true, true, name]);
  await app.open('goals');
  await page.click('#goalRoot .row.tap');
  await app.idle();
  const goal = await page.eval(`document.querySelector('#goalRoot .row.tap[aria-expanded="true"] .t').textContent.trim()`);
  await page.click('#goalRoot .more-b');
  await page.click('#goalRoot .row-acts button', 'Edit');
  await app.settled();
  assert.equal((await trail())[1], goal);
  await page.click('#view .ph .crumbs a', goal);
  await app.settled();
  assert.deepEqual(await page.eval(`[document.getElementById('goalForm') === null, document.querySelector('#goalRoot .row.tap[aria-expanded="true"] .t')?.textContent.trim()]`), [true, goal]);
}));
