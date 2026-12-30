// Version 0.23, browser side: the app under failure. An answer with one bad
// element never leaves a screen on "Loading…"; a save whose answer was lost is
// not made twice and its correction is not dropped; locking forgets the
// figures and keeps what was typed; a late answer is dropped; Escape and Back
// close what is open; a failure toast stays; a `$` in a name is only a `$`.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionFiles, sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));
const settle = async (turns = 12) => { for (let n = 0; n < turns; n++) await new Promise(resolve => setImmediate(resolve)); };

// A server with something on every screen.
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
  account({ name: 'ISA', subtype_key: 'stocks-shares', opening_balance: '100' });
  post({ action: 'create_beneficiary', beneficiary_value: 'Asha' });
  post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '42.50', occurred_at: '2026-12-10T12:00', payee_name: 'Tesco', description: 'weekly shop' });
  post({ action: 'create_transaction', subcategory_key: 'monthly-pay', to_account_id: bank, to_amount: '3000', occurred_at: '2026-12-01T09:00' });
  post({ action: 'create_transaction', subcategory_key: 'debt-repayment', from_account_id: bank, from_amount: '100', to_account_id: card, to_amount: '100', occurred_at: '2026-12-05T10:00' });
  post({ action: 'create_recurring', name: 'Rent', subcategory_key: 'rent', from_account_id: bank, amount: '950', frequency: 'monthly', day_of_month: '1', start_on: '2026-12-01' });
  post({ action: 'set_budget', subcategory_key: 'groceries', amount: '200', month: '2026-12' });
  // A goal (0.33). With the rent above, which is overdue, Home has both of its new cards.
  post({ action: 'create_goal', name: 'Card gone', kind: 'pay-off', account_id: card, target_on: '2027-06-30' });
  // Something deleted, so Recently deleted has a row to draw (0.34).
  const gone = post({ action: 'create_transaction', subcategory_key: 'eating-out', from_account_id: bank, from_amount: '12', occurred_at: '2026-12-11T13:00', payee_name: 'Cafe' });
  post({ action: 'delete_transaction', id: gone.id, expected_updated_at: gone.transaction.updated_at });
  return { runtime, post, bank, card };
}

// The page, the network and the session a section needs, in node. `answer`
// may change what an action answers.
async function page(s, hooks = {}) {
  const main = await load('app/main.js');   // before there is a document: it must not start itself
  const dom = stubDom([...read('app/index.html').matchAll(/ id="([\w-]+)"/g)].map(match => match[1]).concat(['loadingOverlay', 'loadingCancel', 'loadingText', 'busyBar']));
  globalThis.document = dom.document;
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const seen = [];
  globalThis.fetch = async (url, options = {}) => {
    const body = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    for (const name of ['token', 'ip', 'city', 'country', 'ua']) delete body[name];
    seen.push(body);
    if (typeof hooks.before === 'function') { const early = await hooks.before(body, options); if (early !== undefined) return early; }
    let answer = JSON.parse(JSON.stringify(options.method === 'POST' ? s.runtime.post(body) : s.runtime.get(body)));
    if (typeof hooks.answer === 'function') answer = hooks.answer(body.action, answer) ?? answer;
    return { ok: true, json: async () => answer };
  };
  const [{ state }, { LedgerAPI }, paint, { SECTIONS }, nav] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/core/paint.js'), load('app/sections/sections.js'), load('app/core/nav.js')]);
  const { FORMS } = await load('app/sections/forms.js');
  const attention = await load('app/core/attention.js');
  LedgerAPI.onBusy(() => {}, () => {});
  LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  paint.nameSections([...SECTIONS, ...FORMS]);
  const mount = dom.mount;
  // `variant` (0.34): the Transactions list as a selection with every row ticked, or as Recently deleted.
  const reset = (variant = '') => {
    main.forgetData(state);
    state.selection = { on: variant === 'select', ids: variant === 'select' ? s.runtime.get({ action: 'view_transactions', month: '2026-12' }).data.days.flatMap(day => day.rows).map(row => row.id) : [], form: null };
    state.deleted = { status: 'idle', data: null, message: '', open: variant === 'deleted' };
    Object.assign(state, { locked: false, moreOpen: false, month: null });
    Object.assign(state.accounts, { open: null, form: null, valuing: null });
    Object.assign(state.recurring, { open: null, form: null });
    Object.assign(state.payees, { open: null, mode: null, draft: null, error: '' });
    // The Export choices are open, so they are drawn from every answer too (0.32).
    Object.assign(state.transactions, { open: null, deleting: null, q: '', kind: '', sub: '', who: '', exporting: true });
    // Reconcile is open for the bank account, with nothing typed (0.32).
    Object.assign(state.reconcile, { account: s.bank, date: null, balance: '', replace: false, preview: null, error: '', busy: false, requestId: null, done: '' });
    Object.assign(state.categories, { open: null, q: '', kind: '' });
    Object.assign(state.settings, { editing: null });
    Object.assign(state.goals, { open: null, closing: null, form: null, error: '', error_id: null });
    mount.innerHTML = '';
  };
  // Home's two cards are drawn from what needs attention, which is asked for before any screen (0.33).
  const show = async key => { state.section = key; if (key === 'home') await attention.loadAttention(); paint.draw(key, [...SECTIONS, ...FORMS].find(section => section.key === key).render, mount); await settle(); };
  return { main, dom, state, LedgerAPI, paint, SECTIONS, nav, mount, seen, reset, show, hooks };
}

// Every way one part of an answer can be wrong while the whole still parses:
// each list emptied to [null], its first element null, each object null.
function mutations(data, depth = 4) {
  const out = [];
  const walk = (node, trail, left) => {
    if (node === null || typeof node !== 'object' || left === 0) return;
    for (const key of Array.isArray(node) ? (node.length > 0 ? [0] : []) : Object.keys(node)) {
      const value = node[key], here = trail.concat([key]);
      if (Array.isArray(value)) { out.push([here, [null]]); if (value.length > 0) out.push([here.concat([0]), null]); }
      else if (value !== null && typeof value === 'object') out.push([here, null]);
      walk(value, here, left - 1);
    }
  };
  walk(data, [], depth);
  return out;
}
function apply(data, [trail, value]) {
  let node = data;
  for (const key of trail.slice(0, -1)) node = node[key];
  node[trail[trail.length - 1]] = value;
}

// The screens and the answers each is drawn from.
const SCREENS = {
  home: ['view_home', 'view_months', 'view_settings', 'view_attention'],
  transactions: ['view_transactions', 'view_months'],
  // Two more states of the Transactions screen (0.34): a selection with every
  // row ticked, and Recently deleted. What a selection's actions ask
  // (preview_bulk, a POST) is put through the same in bulk-frontend.cjs.
  'transactions:select': ['view_transactions'],
  'transactions:deleted': ['view_deleted_transactions'],
  add: ['get_options'],
  accounts: ['view_accounts', 'get_options'],
  budget: ['view_budget', 'get_options'],
  debts: ['view_debts'],
  recurring: ['view_recurring', 'get_options'],
  goals: ['view_goals'],
  insights: ['view_insights'],
  explore: ['view_explore'],
  payees: ['view_payees'],
  categories: ['view_categories'],
  beneficiaries: ['view_beneficiaries'],
  projects: ['view_projects'],
  settings: ['view_settings'],
  // A form screen, opened from an Accounts row (0.32). Its comparison, which is
  // a POST, is put through the same in reconcile-frontend.cjs.
  reconcile: ['view_reconcile'],
};
// Where the rows a tap opens are, in each screen's own answer.
const ROWS = {
  transactions: ['txRoot', data => data.days.flatMap(day => day.rows).map(row => row.id)],
  accounts: ['accRoot', data => data.groups.flatMap(group => group.accounts).map(row => row.id)],
  payees: ['payRoot', data => data.rows.map(row => row.id)],
  recurring: ['recRoot', data => data.rows.map(row => row.key)],
  goals: ['goalRoot', data => data.goals.map(goal => goal.id)],
  categories: ['catRoot', data => data.rows.slice(0, 3).map(row => row.subcategory_key)],
};

test('an answer with one bad element never leaves a screen on Loading: it is drawn, or it is a failed screen with a sentence and Try again', async () => {
  const s = server();
  let change = null;
  const p = await page(s, { answer: (action, answer) => { if (change !== null && change.action === action && answer.ok === true) apply(answer.data, change.mutation); return answer; } });
  const rejections = [];
  const onRejection = reason => rejections.push(reason);
  process.on('unhandledRejection', onRejection);
  const stuck = [], holes = [], counts = {}, tally = { failed: 0, drawn: 0 };
  try {
    for (const [key, actions] of Object.entries(SCREENS)) {
      const [section, variant = ''] = key.split(':');
      // The true answers draw the screen: the stand-in page is good enough to draw on.
      change = null;
      p.reset(variant);
      await p.show(section);
      assert.equal(p.mount.innerHTML.includes('failRoot'), false, `${key} draws from a good answer`);
      assert.equal(/role="status">Loading/.test(p.mount.innerHTML), false, `${key} finishes loading`);
      if (variant === 'select') assert.ok(p.mount.innerHTML.includes('id="txSel"') && p.dom.document.getElementById('txList').innerHTML.includes('data-pick='), 'the selection is what is drawn');
      if (variant === 'deleted') assert.ok(p.mount.innerHTML.includes('id="txDeleted"') && p.mount.innerHTML.includes('data-restore='), 'Recently deleted is what is drawn');
      for (const action of actions) {
        const good = s.runtime.get({ action, month: '2026-12', account_id: s.bank });
        assert.equal(good.ok, true, action);
        for (const mutation of mutations(JSON.parse(JSON.stringify(good.data)))) {
          change = { action, mutation };
          p.reset(variant);
          rejections.length = 0;
          await p.show(section);
          // A row is tapped, as a person would: what throws there is caught by the page's last line of defence.
          if (ROWS[key] !== undefined && p.state[key].status === 'ok') {
            const [rootId, ids] = ROWS[key];
            let rows = [];
            try { rows = ids(p.state[key].data).slice(0, 2); } catch (_) { rows = []; }
            for (const id of rows) {
              const row = { dataset: { open: id }, classList: { contains: () => true } };
              const event = { target: { closest: selector => (selector === '.row.tap' ? row : null), dataset: {}, classList: { contains: () => false } }, preventDefault() {} };
              try { for (const fn of p.dom.document.getElementById(rootId)?.listeners.click ?? []) fn(event); }
              catch (_) { p.paint.failSection(key, p.mount); }
            }
            await settle(4);
          }
          for (const reason of rejections.splice(0)) { assert.ok(reason instanceof Error); p.paint.failSection(section, p.mount); }
          const html = p.mount.innerHTML;
          const where = `${key} ${action} ${mutation[0].join('.')} = ${JSON.stringify(mutation[1])}`;
          counts[key] = (counts[key] ?? 0) + 1;
          if (/role="status">Loading/.test(html) || html === '') stuck.push(where);
          if (html.includes('failRoot')) assert.ok(html.includes('The server sent an answer the app could not read. Try again.') && html.includes('id="sectionRetry"'), where);
          const failed = html.includes('failRoot') || /id="\w+Retry"/.test(html);
          tally[failed ? 'failed' : 'drawn']++;
          // Drawn after all: then nothing on it is a hole where a value should be.
          if (!failed && /\b(undefined|NaN)\b|\[object Object\]|>null</.test(html.replace(/<svg[\s\S]*?<\/svg>/g, ''))) holes.push(where);
        }
      }
    }
  } finally {
    process.off('unhandledRejection', onRejection);
  }
  assert.deepEqual(stuck, []);
  assert.deepEqual(holes, []);
  assert.ok(tally.failed > 100, `${tally.failed} bad answers ended on a failed screen, ${tally.drawn} were drawn`);
  if (process.env.LEDGER_TALLY) console.log(JSON.stringify(tally));
  for (const key of Object.keys(SCREENS)) assert.ok(counts[key] >= 5, `${key}: ${counts[key]} bad answers tried`);
});

test('the failed screen: the section\u2019s name, the sentence, and a Try again that asks for everything again', async () => {
  const p = await page(server());
  const events = [];
  p.dom.document.addEventListener('lg:reload', event => events.push(event.type));
  p.reset();
  p.state.section = 'home';
  p.paint.draw('home', () => { throw new TypeError('x is undefined'); }, p.mount);
  assert.match(p.mount.innerHTML, /^<div id="failRoot" class="narrow"><div class="ph"><h1>Home<\/h1><\/div><div class="card"><div class="msg err" role="alert">/);
  assert.ok(p.mount.innerHTML.includes('The server sent an answer the app could not read. Try again.'));
  assert.match(p.mount.innerHTML, /<button type="button" id="sectionRetry" class="primary"><svg/);
  for (const fn of p.dom.document.getElementById('sectionRetry').listeners.click) fn({});
  assert.equal(p.dom.document.getElementById('addRoot'), null, 'the stand-in page has only what was drawn');
  assert.deepEqual(events, ['lg:reload']);
  // Every section repaints through the guarded draw.
  for (const section of p.SECTIONS) {
    const source = read(`app/sections/${section.key}.js`);
    assert.match(source, new RegExp(`if \\(state\\.section === '${section.key}' && _mount !== null\\) draw\\('${section.key}', render\\w+, _mount\\);`), section.key);
  }
  const main = read('app/main.js');
  assert.match(main, /addEventListener\('error', e => \{ if \(e\.error instanceof Error\) failCurrent\(\); \}\);/);
  assert.match(main, /addEventListener\('unhandledrejection', e => \{ if \(e\.reason instanceof Error\) failCurrent\(\); \}\);/);
});

test('nothing is drawn while the app is locked, and locking forgets every figure but keeps what was typed', async () => {
  const p = await page(server());
  p.reset();
  await p.show('accounts');
  await p.show('home');
  assert.ok(p.state.home.data !== null && p.state.accounts.data !== null && p.state.options.data !== null);
  // Half-filled forms on three screens.
  p.state.accounts.form = { id: null, draft: { name: 'Monzo' }, error: 'Your session ended. Unlock again.', closing: false };
  p.state.recurring.form = { id: null, sub: null, draft: { name: 'Gym' }, error: '', stopping: false, endTouched: false };
  p.state.add.draft.amount = '12.50';
  p.state.beneficiaries.draft = { beneficiary_value: 'Da' };
  const before = p.main.openForms(p.state);
  p.main.forgetData(p.state);
  for (const [key, slice] of Object.entries(p.state)) {
    if (slice !== null && typeof slice === 'object' && 'data' in slice) assert.deepEqual([key, slice.data, slice.status], [key, null, 'idle']);
  }
  assert.deepEqual([p.state.accounts.form.draft.name, p.state.recurring.form.draft.name, p.state.add.draft.amount, p.state.beneficiaries.draft.beneficiary_value], ['Monzo', 'Gym', '12.50', 'Da']);
  // After a saved change the reload closes the forms; after sign-in it puts them back.
  p.state.accounts.form = null;
  p.main.restoreForms(p.state, before);
  assert.equal(p.state.accounts.form.draft.name, 'Monzo');

  // The mount every section draws on does nothing while locked.
  const view = p.dom.element('view');
  const mount = p.paint.viewMount(view);
  p.state.locked = true;
  mount.innerHTML = '<p>£1,234</p>';
  assert.equal(view.innerHTML, '');
  p.state.locked = false;
  mount.innerHTML = '<p>£1,234</p>';
  assert.equal(view.innerHTML, '<p>£1,234</p>');
  // And a section is not drawn at all (so it asks the server for nothing) until the app is unlocked.
  let drawn = 0;
  p.state.locked = true;
  p.paint.draw('home', () => { drawn++; }, p.mount);
  p.state.locked = false;
  p.paint.draw('home', () => { drawn++; }, p.mount);
  assert.equal(drawn, 1);

  const main = read('app/main.js');
  const lock = main.split("addEventListener('lg:lock'")[1].split('});')[0];
  for (const needle of ['state.locked = true;', 'forgetData(state);', 'hideMsg();', 'paintHeader();']) assert.ok(lock.includes(needle), needle);
  const reload = main.split("addEventListener('lg:reload'")[1].split('});')[0];
  assert.match(reload, /if \(signedIn\) \{ state\.locked = false; clearFormErrors\(state\); \}\n\s+if \(state\.locked\) return;/);
  assert.match(reload, /if \(keepForms\) restoreForms\(state, open\);/);
  assert.match(read('app/core/auth.js'), /lockEvent:\s+'lg:lock'/);
});

test('an answer that arrives after the app was locked is dropped, a cancelled change says so, and a change tells the loader it is one', async () => {
  const s = server();
  let release = null;
  const p = await page(s, { before: body => (body.action === 'view_home' && release === null ? new Promise(resolve => { release = resolve; }).then(() => undefined) : undefined) });
  const errors = [];
  p.LedgerAPI.onAuthError(response => errors.push(response.error));
  const late = p.LedgerAPI.viewHome('2026-12');
  await settle(2);
  p.LedgerAPI.setSession(null);          // Lock now
  release();
  const answer = await late;
  assert.deepEqual([answer.ok, answer.error, answer.data], [false, 'signed_out', undefined]);
  assert.deepEqual(errors, [], 'the gate is not raised a second time');
  // The same when someone has signed in again in the meantime: the answer belongs to the old session.
  p.LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });

  const kinds = [];
  p.LedgerAPI.onBusy(kind => kinds.push('start ' + kind), kind => kinds.push('end ' + kind));
  await p.LedgerAPI.viewCategories();
  await p.LedgerAPI.setBudget('groceries', '210', '2026-12');
  await p.LedgerAPI.matchPayee('Tes');   // asked while typing: no loader at all
  await p.LedgerAPI.viewTransactions('2026-12', {}, true);
  await p.LedgerAPI.viewPayees({}, true);
  assert.deepEqual(kinds, ['start read', 'end read', 'start write', 'end write']);
  p.LedgerAPI.onBusy(() => {}, () => {});

  // A change that never answers can be given up on; nobody knows whether it was saved.
  const { LOST_ANSWERS } = await load('app/core/api.js');
  globalThis.fetch = (url, options) => new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const hung = p.LedgerAPI.setBudget('groceries', '220', '2026-12');
  await settle(2);
  p.LedgerAPI.cancelWrites();
  const cancelled = await hung;
  assert.deepEqual([cancelled.ok, cancelled.error], [false, 'request_cancelled']);
  assert.ok(cancelled.message.includes('may still have been saved'));
  assert.deepEqual(LOST_ANSWERS, ['connection_error', 'request_timeout', 'invalid_response', 'request_cancelled']);
  // A success always has its data; a failure always has a code and a sentence.
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true }) });
  assert.deepEqual(await p.LedgerAPI.ping(), { ok: true, data: {} });
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: false }) });
  assert.deepEqual(await p.LedgerAPI.ping(), { ok: false, error: 'request_failed', message: 'Something went wrong. Try again.' });
  const api = read('app/core/api.js');
  assert.match(api, /const POST_TIMEOUT_MS = 60000;/);
  // A saved entry whose answer carried no sentence still says Saved, in one box and not two empty ones.
  assert.match(sectionSource('add'), /const flash = \{ text: typeof said === 'string' && said !== '' \? said : 'Saved\.', warn: typeof warned === 'string' \? warned : '' \};/);
});

test('a save pressed again after its answer was lost, with the form changed, becomes an edit of the saved row with the changes kept', async () => {
  const s = server();
  const { rememberSent, correctionLost, correctSaved, draftRequestId, CORRECTION_TEXT, transactionBody } = await load('app/sections/add.js');
  const form = s.runtime.get({ action: 'get_options' }).data.add_form;
  const category = form.categories.find(row => row.subcategory_key === 'groceries');
  const add = { sub: 'groceries', kind: 'spending', draft: { amount: '12.50', amount2: '', from: s.bank, to: '', when: '', description: 'lunch', payee: '', who: null }, requestId: null, sent: null, editing: null, confirming: null, error: '', flash: null };
  const send = () => { rememberSent(add); const id = draftRequestId(add); return [id, s.runtime.post({ action: 'create_transaction', ...transactionBody(add.draft, category, '2026-12-10T12:00', form, null, ''), request_id: id })]; };
  const [id, first] = send();                       // saved, but the answer never arrived
  assert.equal(first.ok, true);
  // Pressed again unchanged: already saved, nothing to correct.
  const [, same] = send();
  assert.deepEqual([same.data.already_saved, correctionLost(add, id, same.data)], [true, false]);
  // The amount is corrected, and Save is pressed again.
  add.draft.amount = '21.50';
  const [, again] = send();
  assert.equal(again.data.already_saved, true);
  assert.equal(again.data.transaction.from_amount, '12.50', 'the server kept the first version');
  assert.equal(correctionLost(add, id, again.data), true);
  correctSaved(add, again.data);
  assert.deepEqual([add.editing.id, add.editing.status, add.editing.updated_at, add.draft.amount, add.error, add.requestId, add.sent],
    [first.data.id, 'ok', first.data.transaction.updated_at, '21.50', CORRECTION_TEXT, null, null]);
  // Save changes now applies the correction to that row; there is still one transaction.
  const saved = s.runtime.post({ action: 'update_transaction', id: add.editing.id, expected_updated_at: add.editing.updated_at, ...transactionBody(add.draft, category, '2026-12-10T12:00', form, add.editing.who?.keys ?? [], '') });
  assert.deepEqual([saved.ok, saved.data.transaction.from_amount], [true, '21.50']);
  assert.equal(s.runtime.get({ action: 'view_transactions', month: '2026-12' }).data.days.flatMap(day => day.rows).filter(row => row.line.includes('lunch') || row.title === 'lunch').length, 1);
  // When the edit ends the form is an empty new entry on the same account, not the corrected one again.
  assert.deepEqual([add.editing.keep.draft.amount, add.editing.keep.draft.from], ['', s.bank]);
  const source = sectionSource('add');
  assert.match(source, /rememberSent\(a\);\n  const requestId = draftRequestId\(a\);/);
  assert.match(source, /if \(response\.ok === true && correctionLost\(a, requestId, response\.data\)\) \{\n\s+correctSaved\(a, response\.data\);/);

  // The same for a new recurring item, and its create carries the draft's id.
  const { recurringCorrectionLost } = await load('app/sections/recurring.js');
  assert.equal(recurringCorrectionLost({ sent: '{"amount":"950"}' }, { already_saved: true, id: 'x' }, '{"amount":"975"}'), true);
  assert.equal(recurringCorrectionLost({ sent: '{"amount":"950"}' }, { already_saved: true, id: 'x' }, '{"amount":"950"}'), false);
  assert.equal(recurringCorrectionLost({ sent: '{"amount":"950"}' }, { id: 'x', message: 'Added Rent.' }, '{"amount":"975"}'), false);
  const recurring = read('app/sections/recurring.js');
  assert.match(recurring, /await LedgerAPI\.createRecurring\(\{ \.\.\.body, request_id: f\.requestId \}\)/);
  assert.match(read('app/sections/accounts.js'), /await LedgerAPI\.createAccount\(\{ \.\.\.body, request_id: f\.requestId \}\)/);
  assert.match(read('app/sections/beneficiaries.js'), /await LedgerAPI\.createBeneficiary\(name, requestId, more\)/);
});

test('after a lost answer every form keeps what was typed and asks for fresh data; an account that is there by then is reported as saved', async () => {
  const s = server();
  const { accountExists } = await load('app/sections/accounts.js');
  const data = s.runtime.get({ action: 'view_accounts' }).data;
  assert.deepEqual([accountExists(data, ' example bank '), accountExists(data, 'Monzo'), accountExists(data, '')], [true, false, false]);
  const keep = "document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } }));";
  for (const file of ['accounts', 'recurring', 'payees', 'budget', 'beneficiaries']) {
    const source = read(`app/sections/${file}.js`);
    assert.ok(source.includes('LOST_ANSWERS.includes(response.error)') && source.includes(keep), file);
  }
  // An account changed in another tab: the form stays and the list is asked for again, so the next save is not refused for ever.
  assert.match(read('app/sections/accounts.js'), /if \(response\.error === 'stale_write'\) \{ document\.dispatchEvent\(new CustomEvent\('lg:reload', \{ detail: \{ keepForms: true \} \}\)\); return; \}/);
  // No section calls its loader after a change: the reload event does it (and keeps the forms when asked to).
  for (const [file, fn] of [['accounts', 'function _lost(target)'], ['recurring', 'function _refused(response)'], ['payees', 'async function _send(id, call)'], ['budget', 'async function _set()']]) {
    const body = read(`app/sections/${file}.js`).split(fn)[1].split('\n}')[0];
    assert.equal(/_load\(\)|_ask\(\)/.test(body), false, file);
  }
});

test('Escape and Back close the topmost thing that is open, one at a time; forms and the More sheet get a history entry', async () => {
  const { closeLayer, layerOpen, heldLabel } = await load('app/core/nav.js');
  const blank = () => ({ section: 'accounts', moreOpen: false, accounts: { form: null, valuing: null }, recurring: { form: null }, payees: { mode: null, draft: null, error: '' },
    settings: { editing: null }, beneficiaries: { mode: null, draft: null, error: '' }, transactions: { deleting: null }, add: { pick: false, q: '' } });
  let s = blank();
  assert.deepEqual([closeLayer(s), layerOpen(s)], [null, false]);
  s.accounts.form = { id: 'a', closing: true };
  s.moreOpen = true;
  assert.equal(layerOpen(s), true);
  assert.deepEqual([closeLayer(s), s.moreOpen, s.accounts.form.closing], ['more', false, true]);       // the sheet first
  assert.deepEqual([closeLayer(s), s.accounts.form.closing], ['section', false]);                        // then the question
  assert.deepEqual([closeLayer(s), s.accounts.form], ['section', null]);                                 // then the form
  assert.equal(closeLayer(s), null);
  s.accounts.valuing = { id: 'a' };
  assert.deepEqual([layerOpen(s), closeLayer(s), s.accounts.valuing], [true, 'section', null]);
  s = { ...blank(), section: 'recurring' };
  s.recurring.form = { id: 'r', stopping: true };
  assert.deepEqual([closeLayer(s), s.recurring.form.stopping, closeLayer(s), s.recurring.form], ['section', false, 'section', null]);
  s = { ...blank(), section: 'transactions' };
  s.transactions.deleting = 't';
  assert.deepEqual([layerOpen(s), closeLayer(s), s.transactions.deleting], [false, 'section', null]);
  s = { ...blank(), section: 'settings' };
  s.settings.editing = 'display_currency';
  assert.deepEqual([closeLayer(s), s.settings.editing, closeLayer(s)], ['section', null, null]);
  // Beneficiaries is a screen of its own (0.54): its form and its question close as a payee's do.
  s = { ...blank(), section: 'beneficiaries' };
  s.beneficiaries.mode = 'retire';
  assert.deepEqual([layerOpen(s), closeLayer(s), s.beneficiaries.mode, closeLayer(s)], [true, 'section', null, null]);
  s = { ...blank(), section: 'payees' };
  s.payees.mode = 'edit';
  assert.deepEqual([layerOpen(s), closeLayer(s), s.payees.mode], [true, 'section', null]);
  // A form on a screen that is not in front is not what Escape closes.
  s = { ...blank(), section: 'home' };
  s.accounts.form = { id: null, closing: false };
  assert.deepEqual([closeLayer(s), layerOpen(s), s.accounts.form !== null], [null, false, true]);

  const nav = read('app/core/nav.js');
  assert.match(nav, /if \(e\.key !== 'Escape' \|\| e\.defaultPrevented\) return;\n\s+if \(_closeTop\(true\)\) \{ e\.preventDefault\(\); return; \}/);   // Escape closes an open row as well (0.43)
  assert.match(nav, /addEventListener\?\.\('popstate', _onPop\)/);
  assert.match(nav, /history\.pushState\(entry, ''\)/);
  // Enter saves the setting that is being edited.
  assert.match(sectionSource('settings'), /if \(e\.key === 'Enter' && e\.target\.id === 'setValue' && e\.target\.tagName === 'INPUT' && state\.settings\.editing !== null\) \{ e\.preventDefault\(\); _save\(state\.settings\.editing\); \}/);

  // The held card's month, when the list of months is not there (after a reload) or has a bad entry.
  assert.equal(heldLabel({ status: 'ok', data: { months: [{ month: '2026-07', label: 'July 2026 (Postgres)' }] } }, '2026-07'), 'July 2026 (Postgres)');
  for (const months of [{ status: 'idle', data: null }, { status: 'loading', data: null }, { status: 'ok', data: { months: [null] } }, { status: 'ok', data: { months: [] } }]) assert.equal(heldLabel(months, '2026-07'), '2026-07');
  assert.equal(heldLabel({ status: 'idle', data: null }, null), '');
});

test('the More sheet is a dialog, the page behind it is inert, and the focus goes in and comes back', () => {
  const html = read('app/index.html'), nav = read('app/core/nav.js');
  assert.match(html, /<div class="sheet" id="moreSheet" role="dialog" aria-modal="true" aria-label="More sections" hidden>/);
  assert.match(html, /<main id="view" tabindex="-1"><\/main>/);
  // The skip link too, since 0.36: its target is the page behind the sheet.
  assert.match(nav, /for \(const node of document\.querySelectorAll\('#appShell > \.skip, #appShell > \.side, #appShell > \.main'\)\) node\.inert = open;/);
  assert.match(read('app/main.js'), /for \(const node of document\.querySelectorAll\('#appShell > \.skip, #appShell > \.side, #appShell > \.main'\)\) node\.inert = false;/);
  assert.match(nav, /const target = open \? el\('moreGrid'\)\.querySelector\('button'\) : el\('moreToggle'\);\n\s+if \(target !== null\) target\.focus\(\{ preventScroll: true \}\);/);
  assert.match(nav, /keepFocus\(el\('appShell'\), \(\) => \{/);
  assert.match(nav, /aria-haspopup="dialog" aria-expanded=/);
});

test('a failure toast is an alert that stays; a success is a status that goes; the loader says what it is doing', async () => {
  const dom = stubDom();
  globalThis.document = dom.document;
  const { showMsg, hideMsg } = await load('_shared/ui.js');
  const banner = dom.document.getElementById('msgBanner');
  const realSet = globalThis.setTimeout;
  const timers = [];
  globalThis.setTimeout = (fn, ms) => { timers.push(ms); return 0; };
  try {
    showMsg('Saved.');
    assert.deepEqual([banner.attributes.role, banner.className, timers], ['status', 'msg toast ok', [4500]]);
    showMsg('The server could not be reached.', 'warn');
    assert.deepEqual([banner.attributes.role, banner.className, timers.length], ['alert', 'msg toast err', 1], 'no timer for a warning');
    assert.equal(dom.document.getElementById('msgText').textContent, 'The server could not be reached.');
    // A missing sentence never shows as "undefined".
    showMsg(undefined, 'warn');
    assert.equal(dom.document.getElementById('msgText').textContent, 'Something went wrong. Try again.');
    hideMsg();
  } finally {
    globalThis.setTimeout = realSet;
  }
  const ui = read('_shared/ui.js'), tokens = read('_shared/style-tokens.css');
  assert.match(ui, /_overlay\.setAttribute\('role', 'status'\);/);
  assert.match(ui, /<p id="loadingText">Working…<\/p>/);
  assert.match(ui, /const OVERLAY_DELAY_MS = 400;/);
  assert.match(ui, /if \(kind !== 'write'\) \{\n\s+_reads\+\+;\n\s+_getBar\(\)\.classList\.remove\('hidden'\);\n\s+return;/, 'a read never covers the page');
  assert.match(tokens, /@media \(prefers-reduced-motion: reduce\) \{\n\s+\.forge-spinner \{ animation: none;/);
  assert.match(read('app/main.js'), /onLoadingCancel\(\(\) => LedgerAPI\.cancelWrites\(\)\);/);
});

test('sign-in: a code typed in any digits is read, a code the server never saw is kept, the session is checked when the app comes back, and a failed sign-out is said', async () => {
  const dom = stubDom();
  globalThis.document = dom.document;
  const { createAuthModule } = await load('_shared/auth.js');
  const map = new Map();
  const storage = { getItem: k => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) };
  let clock = 1000;
  const sent = [], events = [];
  let answer = { ok: false, error: 'connection_error', message: 'The server could not be reached. Check the connection and try again.' };
  let signOut = { ok: true, data: {} };
  dom.document.addEventListener('lg:lock', () => events.push('lock'));
  dom.document.addEventListener('lg:reload', event => events.push('reload ' + JSON.stringify(event.detail)));
  const auth = createAuthModule({ sessionKey: 'lg_session', storage, now: () => clock, onSession: () => {}, verifyFn: async fields => { sent.push(fields); return answer; },
    signOutFn: async () => signOut, metaFn: async () => ({ ip: 'unknown' }), reloadEvent: 'lg:reload', lockEvent: 'lg:lock' });
  const el = id => dom.document.getElementById(id);
  el('pinOverlay').classList.remove('hidden');
  el('pinInput').value = '١٢٣٤';
  el('totpInput').value = ' ۱۲۳ ４５６ ';
  await auth.submitPin();
  assert.deepEqual([sent[0].pin, sent[0].totp], ['1234', '123456']);
  assert.equal(el('totpInput').value, ' ۱۲۳ ４５６ ', 'the server was not reached: the code is still good and is kept');
  assert.equal(el('pinError').textContent, answer.message);
  // The server refused: the code is used up.
  answer = { ok: false, error: 'auth', message: 'Wrong PIN or code.' };
  await auth.submitPin();
  assert.deepEqual([el('totpInput').value, el('pinInput').value], ['', '']);
  // Signed in: the reload says so, so the forms that were open come back.
  answer = { ok: true, data: { token: 'tok', expires_at: new Date(5000).toISOString() } };
  el('pinInput').value = '1234';
  el('totpInput').value = '123456';
  await auth.submitPin();
  assert.deepEqual(events, ['reload {"signedIn":true}']);
  assert.equal(el('pinOverlay').classList.contains('hidden'), true);
  // The phone slept past the end of the session; the app comes back to the front.
  clock = 6000;
  auth.checkSession();
  assert.deepEqual(events.slice(1), ['lock']);
  assert.deepEqual([el('pinOverlay').classList.contains('hidden'), el('pinError').textContent], [false, 'Your session ended. Unlock again.']);
  auth.checkSession();
  assert.equal(events.length, 2, 'a gate that is showing is left alone');
  // Lock now with the server unreachable: this device is locked, and the gate says what is not known.
  clock = 1000;
  map.set('lg_session', JSON.stringify({ token: 'tok', expires_at: new Date(5000).toISOString(), meta: {} }));
  el('pinOverlay').classList.add('hidden');
  signOut = { ok: false, error: 'connection_error', message: 'x' };
  await auth.lockNow();
  assert.equal(map.has('lg_session'), false);
  assert.equal(el('pinError').textContent, 'This device is locked. The server could not be told, so the session may stay open there until it runs out.');
  const source = read('_shared/auth.js');
  assert.match(source, /document\.addEventListener\('visibilitychange', \(\) => \{ if \(document\.visibilityState !== 'hidden'\) checkSession\(\); \}\);/);
  assert.match(source, /addEventListener\?\.\('pageshow', checkSession\)/);
});

test('a name with a $ in it is only a name, the month list says when it failed, and every text field takes its limit from the server', async () => {
  const { fill } = await load('app/core/paint.js');
  assert.equal(fill('Split equally: {split}', { split: 'A$$AP $& $1 50%, You 50%' }), 'Split equally: A$$AP $& $1 50%, You 50%');
  assert.equal(fill('Implied rate: 1 {from} = {rate} {to}', { from: 'GBP', rate: '106.5000', to: 'INR' }), 'Implied rate: 1 GBP = 106.5000 INR');
  assert.equal(fill('{unknown} stays', {}), '{unknown} stays');
  for (const file of [...sectionFiles('add'), 'app/sections/recurring.js']) assert.equal(/\.replace\('\{/.test(read(file)), false, file);

  const { monthsReadable, MONTHS_FAILED_TEXT } = await load('app/core/months.js');
  const good = { current: '2026-12', months: [{ month: '2026-12', label: 'December 2026', short_label: 'Dec 2026' }] };
  assert.equal(monthsReadable(good), true);
  for (const bad of [null, {}, { ...good, months: [null] }, { ...good, months: null }, { ...good, current: 12 }, { ...good, months: [{ month: '2026-12' }] }]) assert.equal(monthsReadable(bad), false);
  const months = read('app/core/months.js');
  assert.match(months, /if \(wanted && \(state\.months\.status === 'idle' \|\| state\.months\.status === 'failed'\)\) _load\(\);/);
  assert.match(months, /retry\.hidden = !\(_wanted && m\.status === 'failed'\);/);
  assert.equal(MONTHS_FAILED_TEXT, 'Months did not load. Try again');
  assert.match(read('app/index.html'), /<button type="button" id="monthRetry" class="month-retry" hidden><\/button>/);

  const { maxLength } = await load('app/core/utils.js');
  assert.deepEqual([maxLength({ name: 80 }, 'name'), maxLength({ name: 80 }, 'area'), maxLength(undefined, 'name'), maxLength({ name: '80' }, 'name'), maxLength({ name: 0 }, 'name')], [' maxlength="80"', '', '', '', '']);
  // No length is written in a section: each comes from `limits`. (Birth year's four digits are the field's shape, not a text limit.)
  for (const file of fs.readdirSync(path.join(ROOT, 'app/sections'))) {
    const source = read('app/sections/' + file).replace('maxlength="4"', '');
    assert.equal(/maxlength="\d/.test(source), false, file);
  }
  const fields = { 'add-form.js': ['addPayee', 'addDescription'], 'accounts.js': ['aName', 'aInst'], 'recurring.js': ['recName', 'recPayee'], 'payees-form.js': ['payName', 'payArea'], 'beneficiaries.js': ['benName'] };
  for (const [file, ids] of Object.entries(fields)) for (const id of ids) assert.match(read('app/sections/' + file), new RegExp(`(?:<input id="${id}"[^>]*|nameField\\('${id}'.*)\\$\\{maxLength\\(`), id);
});

test('a row the server will not change shows its sentence in place of Edit and Delete, and the valuation field starts where the server says', () => {
  const list = sectionSource('transactions'), accounts = read('app/sections/accounts.js');
  assert.match(list, /if \(typeof row\.locked_text === 'string' && row\.locked_text !== ''\) return `<span class="tx-ask">\$\{esc\(row\.locked_text\)\}<\/span>`;/);
  assert.ok(list.indexOf('row.locked_text') < list.indexOf("button('Edit'"), 'before the buttons are made');
  assert.equal(/closed|is_active/.test(list.split('function _actions(row)')[1].split('\n}')[0].replace(/\/\/[^\n]*/g, '')), false, 'the rule is the server\u2019s');
  assert.match(accounts, /labels\.earliest_on !== '' \? ` min="\$\{esc\(labels\.earliest_on\)\}"` : ''/);
  assert.match(accounts, /<span class="hint val-hint" id="valHint">\$\{esc\(labels\.hint\)\}<\/span>/);
});

test('the page loads a new version by itself only when nothing can be lost; otherwise it offers Reload', () => {
  const html = read('app/index.html');
  assert.match(html, /<div class="msg version hidden" id="versionBanner" role="status">\s*<div>A new version of Ledger is ready\.<\/div>\s*<button type="button" class="primary" id="versionReload">Reload<\/button>/);
  assert.match(html, /var typed = \['pinInput', 'totpInput'\]\.some\(/);
});
