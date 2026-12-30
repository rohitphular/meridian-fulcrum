// Version 0.35, browser side: every screen and state is drawn from seeded
// server answers and its markup is checked mechanically against the rules a
// keyboard and a screen reader depend on: every control has a name, every id
// that is pointed at exists, ids are not repeated, there is exactly one h1 and
// no heading level is skipped, every picture is named or hidden, and whatever
// is pressed without being a button says it is one and can take the focus.
// What only a browser can show (focus order, contrast as drawn, reflow) is
// checked on screen; the colours themselves are in contrast-frontend.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { stubDom } = require('./support/stub-dom.cjs');
const { parse, all, byId, classes, closest, textOf } = require('./support/html-tree.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const settle = async (turns = 12) => { for (let n = 0; n < turns; n++) await new Promise(resolve => setImmediate(resolve)); };

const INDEX = read('app/index.html');
const BODY = INDEX.slice(INDEX.indexOf('<body>') + 6, INDEX.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
const STATIC_IDS = [...BODY.matchAll(/ id="([\w-]+)"/g)].map(match => match[1]);

// ── The rules ─────────────────────────────────────────────────────────────────

// The side bar and the phone's dock are the same navigation at two widths: the
// stylesheet shows one of them (asserted below), and so does the audit.
let WIDTH = 'wide';
const offAtWidth = node => (WIDTH === 'wide' ? node.attrs.id === 'dock' || node.attrs.id === 'moreSheet' : classes(node).includes('side'));
const hiddenNode = node => offAtWidth(node) || 'hidden' in node.attrs || classes(node).includes('hidden') || (node.tag === 'dialog' && !('open' in node.attrs)) || node.tag === 'datalist' || node.tag === 'template';
// What is on the page for a screen reader: not hidden, and not inside anything hidden.
const shown = node => closest(node, up => up.tag !== '#root' && (hiddenNode(up) || up.attrs['aria-hidden'] === 'true')) === null;
const describe = node => `<${node.tag}${node.attrs.id ? ' id="' + node.attrs.id + '"' : ''}${node.attrs.class ? ' class="' + node.attrs.class + '"' : ''}>`;

// The accessible name, by the steps that matter here: aria-labelledby,
// aria-label, a label (for= or around it), then what the element says itself.
function nameOf(node, tree) {
  const ids = (node.attrs['aria-labelledby'] ?? '').split(/\s+/).filter(Boolean);
  if (ids.length > 0) return ids.map(id => { const target = byId(tree, id); return target === null ? '' : textOf(target); }).join(' ').trim();
  if ((node.attrs['aria-label'] ?? '').trim() !== '') return node.attrs['aria-label'].trim();
  if (['input', 'select', 'textarea'].includes(node.tag)) {
    const label = node.attrs.id === undefined ? undefined : all(tree, other => other.tag === 'label' && other.attrs.for === node.attrs.id)[0];
    if (label !== undefined && textOf(label) !== '') return textOf(label);
    const around = closest(node, up => up.tag === 'label');
    if (around !== null && textOf(around) !== '') return textOf(around);
    return (node.attrs.title ?? '').trim();
  }
  if (node.tag === 'img') return (node.attrs.alt ?? '').trim();
  const said = textOf(node);
  return said !== '' ? said : (node.attrs.title ?? '').trim();
}

const NATIVE = new Set(['button', 'a', 'input', 'select', 'textarea', 'summary', 'label', 'option']);
const CONTROL = node => ['button', 'select', 'textarea', 'summary'].includes(node.tag) || (node.tag === 'a' && 'href' in node.attrs)
  || (node.tag === 'input' && node.attrs.type !== 'hidden') || ['button', 'link', 'checkbox', 'switch', 'tab', 'menuitem'].includes(node.attrs.role);

// Every failure of `tree`, as sentences. An empty list is a pass.
function audit(tree, { page = true, width = 'wide' } = {}) {
  WIDTH = width;
  const out = [];
  const live = all(tree, shown);
  // 1. Every control has a name.
  for (const node of live.filter(CONTROL)) if (nameOf(node, tree) === '') out.push(`no accessible name: ${describe(node)}`);
  // 2. Every id that is pointed at exists; a label points at a control.
  const ids = new Map();
  for (const node of all(tree, other => other.attrs.id !== undefined)) ids.set(node.attrs.id, (ids.get(node.attrs.id) ?? 0) + 1);
  for (const node of live) {
    for (const name of ['for', 'aria-describedby', 'aria-labelledby', 'aria-controls', 'list', 'aria-errormessage']) {
      if (node.attrs[name] === undefined) continue;
      if (name === 'for' && node.tag !== 'label') continue;
      for (const id of node.attrs[name].split(/\s+/).filter(Boolean)) if (!ids.has(id)) out.push(`${name}="${id}" on ${describe(node)} points at nothing`);
    }
  }
  for (const label of live.filter(node => node.tag === 'label')) {
    const target = label.attrs.for !== undefined ? byId(tree, label.attrs.for) : all(label, node => ['input', 'select', 'textarea'].includes(node.tag))[0] ?? null;
    if (target === null || !['input', 'select', 'textarea'].includes(target.tag)) out.push(`a label that labels no field: ${describe(label)} "${textOf(label)}"`);
  }
  // 3. No id twice.
  for (const [id, count] of ids) if (count > 1) out.push(`id="${id}" is used ${count} times`);
  // 4 and 5. One h1; no level skipped on the way down. A dialog is a page of its own.
  if (page) {
    const outside = live.filter(node => /^h[1-6]$/.test(node.tag) && closest(node, up => up.tag === 'dialog') === null);
    const h1 = outside.filter(node => node.tag === 'h1');
    if (h1.length !== 1) out.push(`${h1.length} h1 elements: ${h1.map(textOf).join(' | ')}`);
    let last = 0;
    for (const node of outside) {
      const level = Number(node.tag[1]);
      if (level > last + 1) out.push(`heading level skipped: h${last} then ${describe(node)} "${textOf(node)}"`);
      last = level;
    }
    if (outside.length > 0 && outside[0].tag !== 'h1') out.push(`the first heading is ${describe(outside[0])}, not the h1`);
  }
  for (const node of live.filter(other => /^h[1-6]$/.test(other.tag))) if (textOf(node) === '') out.push(`an empty heading: ${describe(node)}`);
  // 6. A picture is named or hidden.
  for (const node of all(tree, other => (other.tag === 'svg' || other.tag === 'img') && closest(other.parent, up => up.tag !== '#root' && (hiddenNode(up) || up.attrs['aria-hidden'] === 'true')) === null)) {
    const named = node.tag === 'img' ? node.attrs.alt !== undefined : (node.attrs.role === 'img' && (node.attrs['aria-label'] ?? '') !== '');
    if (!named && node.attrs['aria-hidden'] !== 'true') out.push(`a picture neither named nor hidden: ${describe(node)}`);
  }
  for (const node of live.filter(other => other.attrs.role === 'img' || other.attrs.role === 'region' || other.attrs.role === 'dialog' || other.tag === 'dialog' || other.attrs.role === 'group' || other.attrs.role === 'progressbar')) {
    if (nameOf({ ...node, children: [] }, tree) === '') out.push(`role ${node.attrs.role ?? node.tag} with no name: ${describe(node)}`);
  }
  // 7. What is pressed without being a button says so and takes the focus.
  for (const node of live) {
    const pressed = classes(node).includes('tap') || node.attrs.onclick !== undefined || ['button', 'link', 'checkbox', 'tab'].includes(node.attrs.role);
    if (pressed && !NATIVE.has(node.tag)) {
      if (!['button', 'link', 'checkbox', 'tab'].includes(node.attrs.role)) out.push(`pressed but with no role: ${describe(node)}`);
      if (node.attrs.tabindex !== '0') out.push(`pressed but not in the tab order: ${describe(node)}`);
    }
    if (node.attrs.tabindex !== undefined && Number(node.attrs.tabindex) > 0) out.push(`a tabindex above 0: ${describe(node)}`);
    // Something that takes the focus without being a control says what it is.
    if (node.attrs.tabindex === '0' && !NATIVE.has(node.tag) && node.attrs.role === undefined) out.push(`in the tab order with no role: ${describe(node)}`);
    for (const name of ['aria-pressed', 'aria-expanded', 'aria-selected', 'aria-checked', 'aria-current', 'aria-invalid', 'aria-hidden', 'aria-modal', 'aria-busy']) {
      if (node.attrs[name] !== undefined && !['true', 'false', 'page', 'mixed'].includes(node.attrs[name])) out.push(`${name}="${node.attrs[name]}" on ${describe(node)}`);
    }
    // A list is made of items, and an item is in a list.
    if (node.attrs.role === 'list' && node.children.some(child => child.tag !== '#text' && shown(child) && child.attrs.role !== 'listitem')) out.push(`a role="list" with a child that is no listitem: ${describe(node)}`);
    if (node.attrs.role === 'listitem' && node.parent.attrs.role !== 'list') out.push(`a listitem outside a list: ${describe(node)}`);
    if ((node.tag === 'ul' || node.tag === 'ol') && node.children.some(child => child.tag !== '#text' && child.tag !== 'li')) out.push(`a list with a child that is no li: ${describe(node)}`);
    if (node.tag === 'li' && !['ul', 'ol'].includes(node.parent.tag)) out.push(`an li outside a list: ${describe(node)}`);
    // A control inside a control cannot be reached.
    if (CONTROL(node) && closest(node.parent, up => up.tag !== '#root' && (up.tag === 'button' || up.attrs.role === 'button' || up.tag === 'a')) !== null) out.push(`a control inside a control: ${describe(node)}`);
    // An error is announced; a table says what its columns are.
    if (classes(node).includes('msg') && classes(node).includes('err') && node.attrs.role !== 'alert') out.push(`a failure message that is no alert: ${describe(node)}`);
    if (node.tag === 'th' && node.attrs.scope === undefined && closest(node, up => up.tag === 'thead') === null) out.push(`a row heading with no scope: ${describe(node)}`);
  }
  // 8. A hint or a refusal inside a field is tied to that field's control.
  for (const field of live.filter(node => classes(node).includes('field'))) {
    const control = all(field, node => ['input', 'select', 'textarea'].includes(node.tag) && shown(node))[0];
    if (control === undefined) continue;
    const tied = (control.attrs['aria-describedby'] ?? '').split(/\s+/);
    for (const hint of all(field, node => classes(node).includes('hint') && shown(node))) {
      if (hint.attrs.id === undefined || !tied.includes(hint.attrs.id)) out.push(`a hint not tied to its field: ${describe(control)} "${textOf(hint).slice(0, 40)}"`);
    }
  }
  if (page) {
    const mains = live.filter(node => node.tag === 'main');
    if (mains.length !== 1) out.push(`${mains.length} main regions`);
    const navs = live.filter(node => node.tag === 'nav');
    const names = navs.map(node => node.attrs['aria-label'] ?? '');
    if (names.some(name => name === '') || new Set(names).size !== names.length) out.push(`navigation regions need a name each of their own: ${JSON.stringify(names)}`);
    for (const nav of navs) if (all(nav, node => node.attrs['aria-current'] === 'page').length > 1) out.push(`more than one current item in ${describe(nav)}`);
  }
  return out;
}

// ── The page ──────────────────────────────────────────────────────────────────

// A server with something on every screen (as in resilience-frontend.cjs), and something gone wrong in the app.
function server() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const sheet = runtime.ctx.ratesSheet_();
  [['GBP', 68.42], ['INR', 7868.30]].forEach(([currency_code, rate], index) => {
    const row = { rate_on: '2026-07-01', currency_code, rate, source: 'script', id: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'), created_at: '2026-07-01T00:00:00.000Z', updated_at: '2026-07-01T00:00:00.000Z', deleted_at: '' };
    sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const account = fields => post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const bank = account({ name: 'Example Bank', subtype_key: 'current', opening_balance: '5000' });
  const card = account({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-683', terms: { credit_limit: '3000', interest_rate: '24.9' } });
  const isa = account({ name: 'ISA', subtype_key: 'stocks-shares', opening_balance: '100' });
  const rupees = account({ name: 'HDFC', subtype_key: 'savings', currency_code: 'INR', opening_balance: '35200' });
  post({ action: 'create_beneficiary', beneficiary_value: 'Asha' });
  post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '42.50', occurred_at: '2026-12-10T12:00', payee_name: 'Tesco', description: 'weekly shop' });
  post({ action: 'create_transaction', subcategory_key: 'monthly-pay', to_account_id: bank, to_amount: '3000', occurred_at: '2026-12-01T09:00' });
  post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: bank, from_amount: '100', to_account_id: card, to_amount: '100', occurred_at: '2026-12-05T10:00' });
  post({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: bank, amount: '950', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01' });
  post({ action: 'set_budget', subcategory_key: 'groceries', amount: '200', month: '2026-12' });
  post({ action: 'create_goal', name: 'Card gone', kind: 'pay-off', account_id: card, target_on: '2027-06-30' });
  const gone = post({ action: 'create_transaction', subcategory_key: 'eating-out', from_account_id: bank, from_amount: '12', occurred_at: '2026-12-11T13:00', payee_name: 'Cafe' });
  post({ action: 'delete_transaction', id: gone.id, expected_updated_at: gone.transaction.updated_at });
  post({ action: 'log_client_error', message: 'TypeError: rows is undefined', stack: 'at draw (/app/core/paint.js:52:9)', version: '0.35', section: 'home', kind: 'render', viewport: '375x812', online: true, agent: 'iPhone Safari', occurred_at: '2026-12-21T11:59:00.000Z' });
  return { runtime, post, bank, card, isa, rupees };
}

// The page as index.html has it, with a stand-in element for each of its ids
// that starts as the page wrote it (hidden or not, its classes).
async function page(s) {
  // The session the app believes it has (Settings reads it back from here).
  const session = { token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} };
  const held = new Map([['lg_session', JSON.stringify(session)]]);
  Object.defineProperty(globalThis, 'sessionStorage', { value: { getItem: key => (held.has(key) ? held.get(key) : null), setItem: (key, value) => held.set(key, String(value)), removeItem: key => held.delete(key) }, configurable: true });
  const main = await load('app/main.js');   // before there is a document: it must not start itself
  const dom = stubDom(STATIC_IDS.concat(['loadingOverlay', 'loadingCancel', 'loadingText', 'busyBar']));
  const shell = parse(BODY);
  for (const id of STATIC_IDS) {
    const node = byId(shell, id), element = dom.document.getElementById(id);
    element.hidden = 'hidden' in node.attrs;
    element.classList.names = new Set(classes(node));
    element.tagName = node.tag.toUpperCase();
  }
  globalThis.document = dom.document;
  globalThis.scrollTo = () => {};
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  globalThis.LEDGER_VERSION = '0.35';
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const kept = new Map();
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: key => (kept.has(key) ? kept.get(key) : null), setItem: (key, value) => kept.set(key, String(value)), removeItem: key => kept.delete(key) }, configurable: true });
  globalThis.fetch = async (url, options = {}) => {
    const body = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    for (const name of ['token', 'ip', 'city', 'country', 'ua']) delete body[name];
    const answer = JSON.parse(JSON.stringify(options.method === 'POST' ? s.runtime.post(body) : s.runtime.get(body)));
    return { ok: true, json: async () => answer };
  };
  const [{ state }, { LedgerAPI }, paint, { SECTIONS }, nav, { FORMS }, attention, offline, header, months, ui] = await Promise.all(['app/core/state.js', 'app/core/api.js', 'app/core/paint.js',
    'app/sections/sections.js', 'app/core/nav.js', 'app/sections/forms.js', 'app/core/attention.js', 'app/core/offline.js', 'app/core/header.js', 'app/core/months.js', 'app/core/ui.js'].map(load));
  LedgerAPI.onBusy(() => {}, () => {});
  LedgerAPI.setSession(session);
  paint.nameSections([...SECTIONS, ...FORMS]);
  const el = id => dom.document.getElementById(id);
  const every = [...SECTIONS, ...FORMS];
  const view = paint.viewMount(dom.mount);   // what nav.js hands every section

  // The whole page as a tree: index.html, with what the app has since put into each of its elements.
  const tree = () => {
    const root = parse(BODY);
    const apply = (node, element) => {
      if (element.hidden === true) node.attrs.hidden = ''; else delete node.attrs.hidden;
      for (const [name, value] of Object.entries(element.attributes)) node.attrs[name] = value;
      if (String(element.innerHTML) !== '') node.children = parse(element.innerHTML).children.map(child => ({ ...child, parent: node }));
      else if (String(element.textContent) !== '') node.children = [{ tag: '#text', text: String(element.textContent), attrs: {}, children: [], parent: node }];
      const reparent = parent => { for (const child of parent.children) { child.parent = parent; reparent(child); } };
      reparent(node);
    };
    for (const id of STATIC_IDS) {
      const node = byId(root, id), element = el(id);
      const names = new Set(element.classList.names);
      // className written whole (the toast) wins over the class list.
      node.attrs.class = element.className !== '' ? element.className : [...names].join(' ');
      if (id === 'attentionDialog' || id === 'outboxDialog') { if (element.open === true) node.attrs.open = ''; }
      apply(node, element);
    }
    const view = byId(root, 'view');
    view.children = parse(dom.mount.innerHTML).children;
    for (const child of view.children) child.parent = view;
    // What a section wrote into a part of itself afterwards (a list under a search field).
    for (let pass = 0; pass < 3; pass++) for (const [id, element] of dom.drawn) { const node = byId(root, id); if (node !== null && String(element.innerHTML) !== '') apply(node, { ...element, hidden: 'hidden' in node.attrs, attributes: element.attributes, innerHTML: element.innerHTML, textContent: '' }); }
    return root;
  };

  const reset = () => {
    main.forgetData(state);
    Object.assign(state, { locked: false, moreOpen: false, month: null });
    state.selection = { on: false, ids: [], form: null };
    state.deleted = { status: 'idle', data: null, message: '', open: false };
    Object.assign(state.accounts, { open: null, form: null, valuing: null });
    Object.assign(state.recurring, { open: null, form: null, allOpen: false });
    Object.assign(state.payees, { open: null, mode: null, draft: null, error: '', into: '' });
    Object.assign(state.transactions, { open: null, deleting: null, q: '', kind: '', sub: '', who: '', exporting: false });
    Object.assign(state.reconcile, { account: s.bank, date: null, balance: '', replace: false, preview: null, error: '', busy: false, requestId: null, done: '' });
    Object.assign(state.categories, { open: null, q: '', kind: '' });
    Object.assign(state.settings, { editing: null, clearing: false });
    state.setNav = { key: '', open: false };
    Object.assign(state.goals, { open: null, closing: null, form: null, error: '', error_id: null });
    Object.assign(state.add, { pick: false, q: '', error: '', flash: null, editing: null, confirming: null });
    Object.assign(state.budget, { error: '' });
    Object.assign(state.beneficiaries, { open: null, draft: null, error: '', retiring: false, addError: '' });
    Object.assign(state.import, { account: '', fileName: '', text: '', preview: null, mapping: null, choices: {}, open: null, mapOpen: false, error: '', busy: false, requestId: null, done: '' });
    dom.mount.innerHTML = '';
  };
  // The shell as main.js starts it, then the section.
  const show = async key => {
    state.section = key;
    for (const id of ['pinOverlay']) el(id).classList.add('hidden');
    el('appShell').classList.remove('locked');
    el('view').classList.remove('hidden');
    if (state.settings.status !== 'ok') await header.loadSettings();
    await attention.loadAttention();
    nav.drawNav();
    months.showMonth(every.find(section => section.key === key).month === true);
    offline.paintPill();
    paint.draw(key, every.find(section => section.key === key).render, view);
    await settle();
  };
  // A press on something a section drew: its root's listeners get an event whose target is that control.
  const fire = async (rootId, type, target, extra = {}) => {
    const node = { id: '', dataset: {}, value: '', tagName: 'BUTTON', disabled: false, classList: { contains: () => false }, focus() {}, getAttribute: () => null, ...target };
    node.closest = selector => (/^button|\[data-|^\.chips|^summary/.test(selector) && node.tagName === 'BUTTON' ? node : selector === '.row.tap' && node.row === true ? node : selector.startsWith('#') ? node : selector === 'label' && node.tagName === 'LABEL' ? node : null);
    node.matches = () => false;
    for (const fn of el(rootId)?.listeners[type] ?? []) fn({ type, target: node, key: extra.key, preventDefault() {}, stopPropagation() {}, ...extra });
    await settle();
  };
  const press = (rootId, target) => fire(rootId, 'click', target);
  return { main, dom, state, LedgerAPI, paint, nav, attention, offline, ui, el, tree, reset, show, press, fire, every, SECTIONS, FORMS };
}

// What is still being waited for.
const loading = tree => all(tree, node => node.attrs.role === 'status' && shown(node) && /^(Loading|Checking|Looking)/.test(textOf(node))).map(textOf);

module.exports = { audit, parse, server, page, loading };

// ── Every screen ──────────────────────────────────────────────────────────────

if (require.main === module) {
  const clean = (p, what, options) => {
    const tree = p.tree();
    assert.equal(p.dom.mount.innerHTML.includes('failRoot'), false, `${what} draws`);
    assert.deepEqual(loading(tree), [], `${what} finishes loading`);
    return [...new Set(audit(tree, options))];
  };

  test('every section, drawn whole from the server\u2019s answers, passes every rule at both widths', async () => {
    const s = server();
    const p = await page(s);
    const failures = {};
    for (const section of p.every) {
      p.reset();
      await p.show(section.key);
      for (const width of ['wide', 'phone']) {
        const found = clean(p, section.key, { width });
        if (found.length > 0) failures[`${section.key} (${width})`] = found;
      }
    }
    assert.deepEqual(failures, {});
    // One of the two navigations is on screen at a time: that is the stylesheet's doing.
    const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
    assert.match(css, /\n\.dock\{display:none;/);
    assert.match(css, /@media\(max-width:719px\)\{\.side\{display:none\}[^\n]*\.app:not\(\.locked\) \.dock\{display:grid\}/);
  });

  test('every section of Settings, chosen from its list, passes every rule at both widths', async () => {
    const s = server();
    const p = await page(s);
    const keys = s.runtime.get({ action: 'view_settings' }).data.sections.map(section => section.key);
    assert.ok(keys.length >= 2);
    const failures = {};
    for (const key of keys) {
      p.reset();
      p.state.setNav = { key, open: true };
      await p.show('settings');
      assert.ok(p.dom.mount.innerHTML.includes(`id="setPane" data-section="${key}"`), key);
      for (const width of ['wide', 'phone']) {
        const found = clean(p, 'settings: ' + key, { width });
        if (found.length > 0) failures[`${key} (${width})`] = found;
      }
    }
    assert.deepEqual(failures, {});
  });

  test('every form, question and list that opens over a section passes the same rules, and so does a refusal in each form', async () => {
    const s = server();
    const p = await page(s);
    const tx = s.runtime.get({ action: 'view_transactions', month: '2026-12' }).data.days.flatMap(day => day.rows)[0].id;
    const setting = s.runtime.get({ action: 'view_settings' }).data;
    const STATES = [
      ['accounts: a row opened', 'accounts', () => p.press('accRoot', { tagName: 'DIV', row: true, dataset: { open: s.bank } })],
      ['accounts: the form to add one', 'accounts', () => p.press('accRoot', { id: 'accAdd' })],
      ['accounts: the form to edit one, refused', 'accounts', async () => { await p.press('accRoot', { dataset: { act: 'edit', id: s.card } }); p.state.accounts.form.error = 'Enter a name.'; await p.show('accounts'); }],
      ['accounts: Close this account?', 'accounts', async () => { await p.press('accRoot', { dataset: { act: 'edit', id: s.bank } }); await p.press('accRoot', { id: 'accClose' }); }],
      ['accounts: a new value', 'accounts', async () => { await p.press('accRoot', { tagName: 'DIV', row: true, dataset: { open: s.isa } }); await p.press('accRoot', { dataset: { act: 'valuation', id: s.isa } }); p.state.accounts.valuing.error = 'Enter a value.'; await p.show('accounts'); }],
      ['recurring: the form to add one', 'recurring', () => p.press('recRoot', { id: 'recAdd' })],
      ['recurring: the form, refused', 'recurring', async () => { await p.press('recRoot', { id: 'recAdd' }); p.state.recurring.form.error = 'Enter an expected amount greater than zero.'; await p.show('recurring'); }],
      ['goals: the form to add one', 'goals', () => p.press('goalRoot', { id: 'goalAdd' })],
      ['goals: the form, refused', 'goals', async () => { await p.press('goalRoot', { id: 'goalAdd' }); p.state.goals.form.error = 'Give the goal a name.'; await p.show('goals'); }],
      ['payees: the form to add one', 'payees', () => p.press('payRoot', { id: 'payNew' })],
      ['transactions: a selection', 'transactions', () => p.press('txRoot', { dataset: { mode: 'select' } })],
      ['transactions: a selection with one ticked and its question', 'transactions', async () => { await p.press('txRoot', { dataset: { mode: 'select' } }); p.state.selection.ids = [tx]; await p.show('transactions'); await p.press('txRoot', { dataset: { bulk: 'category' } }); }],
      ['transactions: Export', 'transactions', () => p.press('txRoot', { dataset: { export: '' } })],
      ['transactions: Recently deleted', 'transactions', () => p.press('txRoot', { dataset: { view: 'deleted' } })],
      ['transactions: a row opened, then Delete?', 'transactions', async () => { p.state.transactions.open = tx; p.state.transactions.deleting = tx; await p.show('transactions'); }],
      ['settings: a setting being changed', 'settings', async () => { p.state.settings.editing = setting.settings.find(row => row.input !== '').key; await p.show('settings'); }],
      ['settings: Clear the problems?', 'settings', async () => { p.state.setNav = { key: 'about', open: true }; p.state.settings.clearing = true; await p.show('settings'); }],
      ['add: the category picker', 'add', async () => { p.state.add.pick = true; await p.show('add'); }],
      ['add: a refusal', 'add', async () => { p.state.add.error = 'Enter an amount greater than zero.'; await p.show('add'); }],
      ['budget: a refusal', 'budget', async () => { p.state.budget.error = 'Enter an amount.'; await p.show('budget'); }],
    ];
    const failures = {};
    for (const [what, key, open] of STATES) {
      p.reset();
      await p.show(key);
      const drawn = () => { const tree = p.tree(); return all(tree, () => true).length + textOf(byId(tree, 'view')); };
      const before = drawn();
      await open();
      assert.notEqual(drawn(), before, `${what} changes the screen`);
      const found = clean(p, what);
      if (found.length > 0) failures[what] = found;
    }
    assert.deepEqual(failures, {});
  });

  test('the shell: the gate, the More sheet, the bell\u2019s list, what is waiting, the toast and a failed screen', async () => {
    const s = server();
    const p = await page(s);
    const failures = {};
    const note = (what, found) => { if (found.length > 0) failures[what] = [...new Set(found)]; };

    // The gate: one h1 (Unlock), both fields labelled and required, nothing of the app behind it.
    p.reset();
    await p.show('home');
    p.el('pinOverlay').classList.remove('hidden');
    p.el('appShell').classList.add('locked');
    p.el('view').classList.add('hidden');
    p.dom.mount.innerHTML = '';
    let tree = p.tree();
    note('the gate', audit(tree).filter(line => line !== '0 main regions'));
    assert.deepEqual(all(tree, node => node.tag === 'h1' && closest(node, up => classes(up).includes('hidden')) === null).map(textOf), ['Unlock']);
    for (const id of ['pinInput', 'totpInput']) assert.ok('required' in byId(tree, id).attrs && byId(tree, id).attrs.enterkeyhint !== undefined, id);

    // The More sheet (a phone): a named dialog, and the button that opens it says it is open.
    p.reset();
    await p.show('home');
    p.state.moreOpen = true;
    p.nav.drawNav();
    tree = p.tree();
    note('the More sheet', audit(tree, { width: 'phone' }));
    const sheet = byId(tree, 'moreSheet');
    assert.deepEqual([sheet.attrs.role, sheet.attrs['aria-modal'], sheet.attrs['aria-label'], 'hidden' in sheet.attrs], ['dialog', 'true', 'More sections', false]);
    assert.equal(byId(tree, 'moreToggle').attrs['aria-expanded'], 'true');
    assert.ok(all(sheet, node => node.tag === 'button').length > 0);
    p.state.moreOpen = false;
    p.nav.drawNav();

    // The bell: named by the server's sentence, and its list is a dialog with its own title.
    tree = p.tree();
    const bell = byId(tree, 'attentionBell');
    assert.ok(!('hidden' in bell.attrs) && bell.attrs['aria-label'] !== '' && bell.attrs['aria-haspopup'] === 'dialog');
    // Its count is said once when it changes, and not again while it stays the same.
    p.state.locked = true; p.attention.paintBell(); p.state.locked = false;
    p.el('announcer').textContent = '';
    p.attention.paintBell();
    assert.equal(p.el('announcer').textContent, bell.attrs['aria-label']);
    p.el('announcer').textContent = '';
    p.attention.paintBell();
    assert.equal(p.el('announcer').textContent, '');
    p.attention.openAttention();
    p.el('attentionDialog').open = true;
    tree = p.tree();
    note('the bell\u2019s list', audit(tree));
    assert.equal(byId(tree, 'attentionTitle').tag, 'h2');
    p.attention.closeAttention();
    p.el('attentionDialog').open = false;

    // What is waiting to be sent, as its dialog draws it (one entry refused, one being asked about).
    const entries = [{ body: { request_id: 'r1', from_amount: '4.20', occurred_at: '2026-12-21T10:00', description: '<b>x</b>' }, refused: 'That account is closed.' }, { body: { request_id: 'r2', to_amount: '9', occurred_at: '2026-12-21T11:00' }, refused: '' }];
    note('what is waiting', audit(parse(p.offline.listPage(entries, { asking: 'r2', note: { tone: 'warn', text: 'Still offline.' }, busy: false })), { page: false }));

    // The toast: a status when it went well; an alert when it did not; its button is a real one.
    p.ui.showMsg('Deleted.', 'success', { label: 'Undo', run() {} });
    tree = p.tree();
    note('the toast with Undo', audit(tree));
    assert.equal(byId(tree, 'msgBanner').attrs.role, 'status');
    assert.deepEqual(all(byId(tree, 'msgBanner'), node => node.tag === 'button' && shown(node)).map(node => nameOf(node, tree)), ['Undo', 'Dismiss']);
    p.ui.showMsg('That did not save.', 'warn');
    assert.equal(byId(p.tree(), 'msgBanner').attrs.role, 'alert');
    p.ui.hideMsg();

    // A failed screen: the section's name as the h1, an alert, Try again and Reload.
    const quiet = console.error;
    console.error = () => {};
    try { p.paint.failSection('home', p.paint.viewMount(p.dom.mount)); } finally { console.error = quiet; }
    tree = p.tree();
    note('a failed screen', audit(tree));
    const failed = byId(tree, 'failRoot');
    assert.deepEqual(all(failed, node => node.tag === 'h1').map(textOf), ['Home']);
    assert.equal(all(failed, node => node.attrs.role === 'alert').length, 1);
    assert.deepEqual(all(failed, node => node.tag === 'button').map(node => [node.attrs.id, textOf(node)]), [['sectionRetry', 'Try again'], ['sectionReload', 'Reload']]);

    assert.deepEqual(failures, {});
  });

  test('the rules catch what they are for: each kind of fault in a small page is named', () => {
    const faults = [
      ['<main><h1>T</h1><button><svg aria-hidden="true"></svg></button></main>', /no accessible name: <button>/],
      ['<main><h1>T</h1><input id="a"></main>', /no accessible name: <input id="a">/],
      ['<main><h1>T</h1><label for="b">B</label><input id="a" aria-label="x"></main>', /for="b" on <label> points at nothing/],
      ['<main><h1>T</h1><p id="x">a</p><p id="x">b</p></main>', /id="x" is used 2 times/],
      ['<main><h2>T</h2></main>', /0 h1 elements/],
      ['<main><h1>T</h1><h1>U</h1></main>', /2 h1 elements/],
      ['<main><h1>T</h1><h3>U</h3></main>', /heading level skipped/],
      ['<main><h1>T</h1><svg></svg></main>', /a picture neither named nor hidden/],
      ['<main><h1>T</h1><div class="row tap">x</div></main>', /pressed but with no role/],
      ['<main><h1>T</h1><div class="row tap" role="button">x</div></main>', /pressed but not in the tab order/],
      ['<main><h1>T</h1><div class="bar" role="img"></div></main>', /role img with no name/],
      ['<main><h1>T</h1><div class="msg err">no</div></main>', /a failure message that is no alert/],
      ['<main><h1>T</h1><div class="field"><label for="a">A</label><input id="a"><span class="hint">h</span></div></main>', /a hint not tied to its field/],
      ['<main><h1>T</h1><button aria-pressed="yes">x</button></main>', /aria-pressed="yes"/],
      ['<main><h1>T</h1><button>a<button>b</button></button></main>', /a control inside a control/],
      ['<main><h1>T</h1><div role="list"><div>a</div></div></main>', /a role="list" with a child that is no listitem/],
      ['<h1>T</h1>', /0 main regions/],
      ['<main><h1>T</h1></main><nav></nav>', /navigation regions need a name/],
    ];
    for (const [html, expected] of faults) assert.ok(audit(parse(html)).some(line => expected.test(line)), html);
    assert.deepEqual(audit(parse('<main><h1>T</h1><h2>U</h2><div class="field"><label for="a">A</label><input id="a" aria-describedby="h"><span class="hint" id="h">h</span></div><button>Go</button></main>')), []);
  });

  test('the page itself: a language, a skip link first, one main that can take the focus, live regions, and the section said when it changes', async () => {
    assert.match(INDEX, /<html lang="en"/);
    const shell = parse(BODY);
    const first = all(shell, node => CONTROL(node))[0];
    assert.deepEqual([first.tag, first.attrs.href, textOf(first)], ['a', '#view', 'Skip to content']);
    assert.deepEqual([byId(shell, 'view').tag, byId(shell, 'view').attrs.tabindex], ['main', '-1']);
    for (const [id, role] of [['msgBanner', 'status'], ['versionBanner', 'status'], ['staleNote', 'status'], ['gateOffline', 'status'], ['pinErrorBox', 'alert'], ['announcer', 'status']]) assert.equal(byId(shell, id).attrs.role, role, id);
    for (const id of ['outboxDialog', 'attentionDialog']) assert.deepEqual([byId(shell, id).tag, byId(shell, id).attrs['aria-labelledby'] !== undefined], ['dialog', true]);
    const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
    assert.match(css, /\.skip\{[^}]*transform:translateY\(-200%\)\}\n\.skip:focus\{transform:none;/);
    assert.match(css, /\.vh\{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset\(50%\)\}/);

    // Another section: the tab's title names it and the announcer says it, once.
    const s = server();
    const p = await page(s);
    p.reset();
    p.state.section = null;
    p.nav.showSection('home');
    await settle();
    assert.equal(globalThis.document.title, 'Home \u00b7 Ledger');
    p.el('announcer').textContent = '';
    p.nav.showSection('budget');
    await settle();
    assert.deepEqual([globalThis.document.title, p.el('announcer').textContent], ['Budget \u00b7 Ledger', 'Budget']);
    p.el('announcer').textContent = '';
    p.nav.showSection('budget');   // the same one again says nothing
    assert.equal(p.el('announcer').textContent, '');
  });

  test('the tab is named after the heading on screen: an edit says "Edit transaction", and a screen with no heading keeps its section\u2019s name (0.37)', async () => {
    const { tabTitle } = await load('app/core/nav.js');
    assert.equal(tabTitle('New transaction', 'Edit transaction'), 'Edit transaction \u00b7 Ledger');
    assert.equal(tabTitle('New transaction', 'New transaction'), 'New transaction \u00b7 Ledger');
    for (const none of ['', '   ', null, undefined]) assert.equal(tabTitle('Home', none), 'Home \u00b7 Ledger');
    // The heading is read from the page after every draw, so a section that draws itself again is named again.
    const nav = read('app/core/nav.js');
    assert.match(nav, /onDraw\(\(\) => \{ _syncLayer\(\); _syncPlace\(\); _syncTitle\(\); /);
    const sync = nav.split('function _syncTitle()')[1].split('\n}')[0];
    assert.ok(sync.includes("el('view')?.querySelector('.ph h1')") && sync.includes('document.title = tabTitle(section.label,'));
    // Only the section that says its heading changes, or one below the top level (0.55): Home's heading is the month, and its tab still says Home.
    assert.ok(sync.includes("if (trail.length < 2 && section.headingTitle !== true) { document.title = tabTitle(section.label, ''); return; }"));
    // A screen below the top level is named by its trail, the place first.
    assert.equal(tabTitle('Settings', 'Rates', ['Settings', 'Rates']), 'Rates \u00b7 Settings \u00b7 Ledger');
    assert.equal(tabTitle('Insights', 'Groceries', ['Insights', 'By beneficiary', 'Rohit', 'Groceries']), 'Groceries \u00b7 Rohit \u00b7 By beneficiary \u00b7 Insights \u00b7 Ledger');
    // That is the form a transaction is added and edited in, which is part of Transactions since 0.39 (forms.js), and no section.
    const { SECTIONS } = await load('app/sections/sections.js');
    const { FORMS } = await load('app/sections/forms.js');
    assert.deepEqual([...SECTIONS, ...FORMS].filter(section => section.headingTitle === true).map(section => section.key), ['add', 'import']);   // Import's heading names the kind of file since 0.40
    assert.deepEqual(SECTIONS.filter(section => section.headingTitle === true), []);
    // Opened, it is announced as it reads too: "Edit transaction" on an edit.
    assert.ok(nav.includes("el('announcer').textContent = _heading(section) ?? section.label;"));
    assert.ok(sync.includes('if (state.locked === true || state.section === null) return;'), 'never behind the sign-in gate');
    // The add form's heading is the one thing that differs, and it is still written once.
    assert.ok(read('app/sections/add-form.js').includes("const title = e === null ? NEW_TITLE : 'Edit transaction';") && read('app/sections/add-form.js').includes("export const NEW_TITLE = 'New transaction';"));
  });

  test('what moves, and what is focused: every transition and animation stands down for reduced motion, and the focus ring is never taken away', () => {
    const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css')).replace(/\/\*[\s\S]*?\*\//g, ''), tokens = read('_shared/style-tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');
    // In ledger.css nothing moves outside a no-preference block.
    const outside = css.replace(/@media\(prefers-reduced-motion:no-preference\)\{(?:[^{}]*\{[^{}]*\})*\}/g, '');
    assert.deepEqual(outside.match(/(?<![-\w])(transition|animation|scroll-behavior)\s*:/g) ?? [], []);
    // The shared loader's two animations are switched off by name.
    const moving = [...tokens.matchAll(/([^{}]+)\{[^{}]*(?<![-\w])animation\s*:\s*(?!none)[^{}]*\}/g)].map(match => match[1].trim());
    const reduced = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(tokens)[1];
    for (const selector of moving) assert.ok(reduced.includes(`${selector} { animation: none`), selector);
    assert.ok(moving.length >= 2);
    // A ring on everything that takes the focus, and no rule that removes one (the main region's is see-through by design).
    assert.match(css, /select:focus,input:focus,textarea:focus,button:focus-visible,\.tap:focus-visible,summary:focus-visible,\[tabindex\]:focus-visible\{outline:2px solid var\(--ember\);outline-offset:1px\}/);
    assert.deepEqual((css + tokens).match(/outline\s*:\s*(none|0)\b/g) ?? [], []);
    assert.deepEqual((css.match(/[^{}]*\{[^{}]*outline-color:transparent[^{}]*\}/g) ?? []).map(rule => rule.trim()), ['#view:focus-visible{outline-color:transparent}']);
    // Every control is a full target: fields and buttons are 44px by rule.
    assert.match(css, /select,input,textarea\{[^}]*min-height:44px\}/);
    assert.match(css, /\nbutton\{[^}]*min-height:44px/);
  });
}
