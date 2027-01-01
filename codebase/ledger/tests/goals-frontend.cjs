// Version 0.33, browser side: Goals draws what view_goals sends and works
// nothing out. Every word, figure, tone and bar width is the server's; the
// form's kinds, fields, accounts and limits are the server's; what a person
// typed never reaches the page unescaped; and a save goes out once, carrying
// what was typed as it was typed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const settle = async (turns = 12) => { for (let n = 0; n < turns; n++) await new Promise(resolve => setImmediate(resolve)); };
const NASTY = '<img src=x onerror=alert(1)> & "Tom\'s"';

// A server on 21 December 2026: a pot that grows too slowly for its goal, a
// rupee account (so a goal has a second line in pounds), a card being paid
// off, and a goal that was closed. The names hold markup.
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
  const add = fields => post({ action: 'create_account', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const ids = {
    bank: add({ name: 'Monzo', subtype_key: 'current', opening_balance: '9000' }), pot: add({ name: NASTY, opening_balance: '500' }),
    rupees: add({ name: 'HDFC', currency_code: 'INR', opening_balance: '56000' }), card: add({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-690' }),
    tin: add({ name: 'Tin', opening_balance: '20' }), spare: add({ name: 'Spare' }),
  };
  for (const [amount, at] of [['300', '2026-09-10T10:00'], ['400', '2026-10-10T10:00'], ['500', '2026-11-10T10:00']]) {
    post({ action: 'create_transaction', subcategory_key: 'move-money', from_account_id: ids.bank, from_amount: amount, to_account_id: ids.pot, to_amount: amount, occurred_at: at });
  }
  const goal = fields => post({ action: 'create_goal', ...fields }).id;
  const goals = {
    holiday: goal({ name: NASTY, kind: 'save', account_id: ids.pot, target_amount: '5000', start_amount: '500', target_on: '2027-06-30' }),
    rupee: goal({ name: 'Rupee fund', kind: 'save', account_id: ids.rupees, target_amount: '100000' }),
    card: goal({ name: 'Clear the card', kind: 'pay-off', account_id: ids.card, target_on: '2027-03-31' }),
    tin: goal({ name: 'Tin <b>full</b>', kind: 'save', account_id: ids.tin, target_amount: '10' }),
  };
  const rows = () => { const tab = runtime.sheets.find(entry => entry.name === 'goals'); const [headers, ...lines] = tab.rows; return lines.map(line => Object.fromEntries(headers.map((h, i) => [h, line[i]]))); };
  const stamp = id => runtime.ctx.isoText_(rows().find(row => row.id === id).updated_at);
  post({ action: 'close_goal', id: goals.tin, expected_updated_at: stamp(goals.tin) });
  return { runtime, clock, ids, goals, post, rows, stamp, view: () => runtime.get({ action: 'view_goals' }).data };
}

// The screen in node. `lost` makes the next answer to that action go missing
// after the server has acted on it; `answer` may change what an action answers.
async function screen(s, hooks = {}) {
  await load('app/main.js');   // before there is a document: it must not start itself
  const dom = stubDom([...read('app/index.html').matchAll(/ id="([\w-]+)"/g)].map(match => match[1]).concat(['loadingOverlay', 'loadingCancel', 'loadingText', 'busyBar']));
  globalThis.document = dom.document;
  globalThis.window = { scrollTo() {} };
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
  const seen = [], events = [], opened = [];
  const net = { lost: '' };
  globalThis.fetch = async (url, options = {}) => {
    const body = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    for (const name of ['token', 'ip', 'city', 'country', 'ua']) delete body[name];
    seen.push({ method: options.method ?? 'GET', ...body });
    let answer = JSON.parse(JSON.stringify(options.method === 'POST' ? s.runtime.post(body) : s.runtime.get(body)));
    if (typeof hooks.answer === 'function') answer = hooks.answer(body.action, answer) ?? answer;
    if (net.lost === body.action) { net.lost = ''; throw new TypeError('Failed to fetch'); }
    return { ok: true, json: async () => answer };
  };
  const [{ state }, { LedgerAPI }, paint, { SECTIONS }, { FORMS }, goals, ui] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/core/paint.js'),
    load('app/sections/sections.js'), load('app/sections/forms.js'), load('app/sections/goals.js'), load('_shared/ui.js')]);
  LedgerAPI.onBusy(() => {}, () => {});
  LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  LedgerAPI.forget();
  paint.nameSections([...SECTIONS, ...FORMS]);
  Object.assign(state, { locked: false, moreOpen: false, section: 'goals' });
  state.goals = { status: 'idle', data: null, message: '', open: null, closing: null, form: null, error: '', error_id: null };
  dom.document.addEventListener('lg:reload', event => events.push(event.detail ?? null));
  dom.document.addEventListener('lg:open', event => opened.push(event.detail.section));
  const show = async () => { state.section = 'goals'; paint.draw('goals', goals.renderGoals, dom.mount); await settle(); };
  // What main.js does on lg:reload, for this screen.
  const reload = async ({ keepForms = false } = {}) => {
    const form = state.goals.form;
    LedgerAPI.forget();
    state.goals = { ...state.goals, status: 'idle', data: null, message: '', closing: null, form: keepForms ? form : null, error: '', error_id: null };
    await show();
  };
  const fire = async (type, event) => { for (const fn of dom.document.getElementById('goalRoot')?.listeners[type] ?? []) fn(event); await settle(); };
  const press = fields => { const b = { id: '', dataset: {}, ...fields }; return fire('click', { target: { closest: selector => (selector === 'button' ? b : null), dataset: {}, classList: { contains: () => false } }, preventDefault() {} }); };
  const tap = id => { const row = { dataset: { open: id }, classList: { contains: () => true } }; return fire('click', { target: { closest: selector => (selector === '.row.tap' ? row : null), dataset: {}, classList: { contains: () => false } }, preventDefault() {} }); };
  const menu = id => press({ dataset: { menu: id } });   // its three dots (0.89)
  // The stand-in page has no fields to read: typing puts the value where every keystroke would.
  const type = fields => { Object.assign(state.goals.form.draft, fields); };
  const submit = () => fire('submit', { preventDefault() {} });
  const pick = kind => { state.goals.form.draft.kind = kind; return fire('change', { target: { closest: () => ({}), dataset: { field: 'kind' } } }); };
  const html = () => dom.mount.innerHTML;
  const sent = action => seen.filter(call => call.action === action);
  return { dom, state, forget: () => LedgerAPI.forget(), seen, sent, events, opened, net, goals, show, reload, press, tap, menu, type, submit, pick, html, done: () => ui.hideMsg() };
}

const strip = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '');
const words = html => strip(html).replace(/<[^>]+>/g, '\u0000');
// Every string the server sent, longest first.
function strings(node, out = []) {
  if (typeof node === 'string') { if (node !== '') out.push(node); }
  else if (node !== null && typeof node === 'object') for (const value of Object.values(node)) strings(value, out);
  return out;
}
// What is left of a page's text once every string the server sent is taken out of it.
async function leftover(html, data) {
  const { esc } = await load('_shared/utils.js');
  let rest = words(html);
  for (const text of [...new Set(strings(data))].sort((a, b) => b.length - a.length)) rest = rest.split(esc(text)).join('\u0000');
  return rest.replace(/[\u0000\s]/g, '');
}
const ok = data => ({ status: 'ok', data, message: '', open: null, closing: null, form: null, error: '', error_id: null });

test('the api has the four calls: the screen is a GET, a create, an update and a close are signed POSTs that carry their fields as they are', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  const seen = [];
  try {
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, userAgent: 'test' }, configurable: true });
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 60000).toISOString() });
    globalThis.fetch = async (url, options = {}) => { seen.push({ url, options }); return { ok: true, json: async () => ({ ok: true, data: {} }) }; };
    await LedgerAPI.viewGoals();
    await LedgerAPI.createGoal({ name: 'Holiday', kind: 'save', account_id: 'a', target_amount: ' 5,000 ', request_id: 'r' });
    await LedgerAPI.updateGoal({ id: 'g', expected_updated_at: 't', name: 'Holiday' });
    await LedgerAPI.closeGoal('g', 't');
    assert.deepEqual([seen[0].options.method ?? 'GET', Object.fromEntries(new URL(seen[0].url).searchParams)], ['GET', { action: 'view_goals', token: 'tok' }]);
    // Nothing typed ever goes in an address.
    assert.equal(seen.some(call => /Holiday|5,000|5%2C000/.test(call.url)), false);
    assert.deepEqual(seen.slice(1).map(call => [call.options.method, JSON.parse(call.options.body)]), [
      ['POST', { action: 'create_goal', name: 'Holiday', kind: 'save', account_id: 'a', target_amount: ' 5,000 ', request_id: 'r', token: 'tok' }],
      ['POST', { action: 'update_goal', id: 'g', expected_updated_at: 't', name: 'Holiday', token: 'tok' }],
      ['POST', { action: 'close_goal', id: 'g', expected_updated_at: 't', token: 'tok' }],
    ]);
  } finally {
    globalThis.fetch = realFetch;
    LedgerAPI.setSession(null);
  }
});

test('Goals is a section after Recurring, under More on a phone, not a month screen, with an icon of its own that exists', async () => {
  const { hasIcon, ICONS } = await load('_shared/icons.js');
  const { dockLayout } = await load('_shared/utils.js');
  const { dockKeys } = await load('app/sections/forms.js');
  const { SECTIONS } = await load('app/sections/sections.js');
  const keys = SECTIONS.map(section => section.key);
  assert.deepEqual(keys, ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings']);
  const entry = SECTIONS.find(section => section.key === 'goals');
  assert.deepEqual([entry.label, entry.icon, entry.month, entry.sheetOnly, hasIcon(entry.icon), typeof entry.render], ['Goals', 'flag', undefined, undefined, true, 'function']);
  assert.equal(SECTIONS.filter(section => section.icon === entry.icon).length, 1);
  // Drawn like the others: paths only, no fill or colour of its own.
  for (const name of ['flag', 'bell']) assert.match(ICONS[name], /^(<path d="[^"]+"\/>)+$/);
  const dock = dockLayout(dockKeys(keys));   // the dock also holds the shortcut to the form (0.39)
  assert.deepEqual(dock.main, ['home', 'transactions', 'add', 'accounts']);
  assert.ok(dock.rest.includes('goals'));
  // The page lists the module, so a release fetches it; the icons the server names exist.
  assert.ok(read('app/index.html').includes("'sections/goals.js'"));
  const data = server().view();
  for (const name of [data.icon, ...data.goals.map(goal => goal.icon), ...data.closed.map(row => row.icon)]) assert.equal(hasIcon(name), true, name);
});

test('the page from a real answer: every word on it is one the server sent, in the server\u2019s order', async () => {
  const { goalsPage, goalsReadable } = await load('app/sections/goals.js');
  const { esc } = await load('_shared/utils.js');
  const data = server().view();
  assert.equal(goalsReadable(data), true);
  const html = goalsPage(ok(data));
  // The title row holds the screen's main button (0.41).
  assert.ok(html.startsWith(`<div class="ph ph-row"><div class="ph-t"><h1>${esc(data.title)}</h1><p class="sub">${esc(data.sub)}</p></div><div class="ph-acts"><button type="button" id="goalAdd" class="primary">`));
  // One card per goal, in the order sent.
  // Then the closed ones, which open too since they can be deleted (0.42).
  assert.deepEqual([...html.matchAll(/data-open="([^"]+)"/g)].map(match => match[1]), [...data.goals, ...data.closed].map(goal => goal.id));
  assert.equal(data.goals.length, 3);
  const text = words(html);
  for (const goal of data.goals) {
    for (const piece of [goal.name, goal.kind_label, goal.account_name, goal.percent_text, goal.state_label, goal.progress_text, goal.status_text]) assert.ok(text.includes(esc(piece)), piece);
    if (goal.needed_text !== '') assert.ok(text.includes(esc(goal.needed_text)));
    if (goal.date_text !== '') assert.ok(text.includes(esc(goal.date_text)));
  }
  for (const row of data.closed) for (const piece of [row.name, row.text, row.badge.label]) assert.ok(text.includes(esc(piece)), piece);
  assert.ok(text.includes(esc(data.closed_title)) && text.includes(esc(data.add_label)));
  // And nothing else: with what the server sent taken out, only the dots between the parts are left.
  assert.match(await leftover(html, data), /^\u00b7*$/);
  // The same for a goal that is open, one being closed, and the form.
  const open = { ...ok(data), open: data.goals[0].id };
  assert.match(await leftover(goalsPage(open), data), /^\u00b7*$/);
  assert.match(await leftover(goalsPage({ ...open, closing: data.goals[0].id }), data), /^\u00b7*$/);
  assert.match(await leftover(goalsPage({ ...ok(data), form: { id: null, draft: { name: '', kind: 'save', account_id: '', target_amount: '', start_amount: '', target_on: '' }, error: '' } }), data), /^\u00b7*$/);
});

test('a progress bar is as wide as the server says, in the server\u2019s tone, and its figures are beside it as text and in its name', async () => {
  const { goalsPage } = await load('app/sections/goals.js');
  const { esc } = await load('_shared/utils.js');
  const { badge } = await load('_shared/components.js');
  const data = server().view();
  const html = goalsPage(ok(data));
  for (const goal of data.goals) {
    // The one bar and the one badge (0.46): the bar is amber or red only when the server's tone says so, the badge is in the tone of the goal's state.
    assert.ok(html.includes(`<div class="bar" role="img" aria-label="${esc(goal.bar_label)}: ${esc(goal.percent_text)}"><i${['over', 'warn'].includes(goal.tone) ? ` class="${goal.tone}"` : ''} style="width:${goal.percent}%"></i></div>`), goal.name);
    assert.ok(html.includes(badge(goal.state_label, goal.tone)) && badge(goal.state_label, goal.tone) !== '');
    assert.ok(html.includes(`<p class="facts goal-says">${esc(goal.status_text)}</p>`));
  }
  // The second line, at today's rate, only where the server sent one.
  const rupee = data.goals.find(goal => goal.name === 'Rupee fund');
  assert.ok(rupee.equivalent_text !== '' && html.includes(`<p class="facts mut">${esc(rupee.equivalent_text)}</p>`));
  assert.equal(html.split('<p class="facts mut">').length - 1, data.goals.filter(goal => goal.equivalent_text !== '').length);
  // A different answer is a different picture: nothing is worked out from the figures.
  const other = JSON.parse(JSON.stringify(data));
  Object.assign(other.goals[0], { percent: '7.25', percent_text: 'seven', tone: 'warn', state_label: 'Fine', progress: '0.00', needed: '0.00' });
  const again = goalsPage(ok(other));
  assert.ok(again.includes('aria-label="Share of the goal reached: seven"><i class="warn" style="width:7.25%"></i>') && again.includes('<span class="badge b-warning">Fine</span>'));
  // The tones are ones the stylesheet has (a bar with no tone of its own is the plain one).
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  for (const needle of ['.bar i.warn{', '.bar i{', '.badge.b-positive{', '.badge.b-warning{', '.chip.ok{', '.chip.warn{']) assert.ok(css.includes(needle), needle);
});

test('an open goal shows its facts and its two actions; the question before closing is the server\u2019s', async () => {
  const s = server();
  const p = await screen(s);
  const { esc } = await load('_shared/utils.js');
  await p.show();
  const data = p.state.goals.data;
  const goal = data.goals[0];
  assert.equal(p.html().includes('goal-acts'), false);
  await p.tap(goal.id);
  assert.equal(p.state.goals.open, goal.id);
  for (const fact of goal.facts) assert.ok(strip(p.html()).includes(`${esc(fact.label)}</span><b>${esc(fact.text)}</b>`) || (strip(p.html()).includes(esc(fact.label)) && strip(p.html()).includes(esc(fact.text))), fact.label);
  assert.equal(p.html().includes('goal-acts'), false);
  await p.menu(goal.id);
  assert.ok(strip(p.html()).includes(`data-act="edit" data-id="${goal.id}">${esc(data.edit_label)}</button>`) && strip(p.html()).includes(`data-act="close" data-id="${goal.id}">${esc(goal.close_label)}</button>`));
  // Its dots again shut the menu and leave the facts; the row again shuts those.
  await p.menu(goal.id);
  assert.deepEqual([p.state.goals.open, p.html().includes('goal-acts')], [goal.id, false]);
  await p.tap(goal.id);
  assert.equal(p.state.goals.open, null);
  await p.menu(goal.id);
  await p.press({ dataset: { act: 'close', id: goal.id } });
  assert.ok(p.html().includes(`<span class="acc-ask">${esc(data.confirm.text)}</span>`));
  assert.ok(strip(p.html()).includes(`>${esc(data.confirm.yes_label)}</button>`) && strip(p.html()).includes(`>${esc(data.confirm.no_label)}</button>`));
  assert.equal(p.sent('close_goal').length, 0);
  // No: nothing is sent and the two actions are back.
  await p.press({ dataset: { act: 'close-no', id: goal.id } });
  assert.deepEqual([p.state.goals.closing, p.sent('close_goal').length, p.html().includes('acc-ask')], [null, 0, false]);
  // Yes: one close, carrying the copy the screen holds, then everything is asked for again.
  await p.press({ dataset: { act: 'close', id: goal.id } });
  await p.press({ dataset: { act: 'close-yes', id: goal.id } });
  assert.deepEqual(p.sent('close_goal'), [{ method: 'POST', action: 'close_goal', id: goal.id, expected_updated_at: goal.updated_at }]);
  assert.deepEqual(p.events, [null]);
  await p.reload();
  assert.equal(p.state.goals.data.goals.some(row => row.id === goal.id), false);
  assert.equal(p.state.goals.data.closed[0].id, goal.id);
  p.done();
});

test('the form is drawn from the server\u2019s lists: the kinds, the fields and accounts of the kind chosen, the limit of the name and the days the date takes', async () => {
  const s = server();
  const p = await screen(s);
  const { esc } = await load('_shared/utils.js');
  await p.show();
  await p.press({ id: 'goalAdd' });
  const form = p.state.goals.data.form;
  const [save, payoff] = form.kinds;
  let html = strip(p.html());
  assert.ok(html.includes(`<h1>${esc(form.new_title)}</h1>`));   // the form is a place below Goals (0.55): its name is the title
  assert.deepEqual(p.state.goals.form.draft, { name: '', kind: save.key, account_id: '', target_amount: '', start_amount: '', target_on: '' });
  assert.ok(html.includes(`<input id="goalName" data-field="name" autocapitalize="sentences" maxlength="${form.name_max}" value="">`));
  assert.ok(html.includes(`<select id="goalKind" data-field="kind"><option value="${save.key}" selected>${esc(save.label)}</option><option value="${payoff.key}">${esc(payoff.label)}</option></select><span class="hint">${esc(save.hint)}</span>`));
  assert.ok(html.includes(`<label for="goalAccount">${esc(save.account_label)}</label><select id="goalAccount" data-field="account_id">${save.accounts.map(option => `<option value="${option.id}">${esc(option.label)}</option>`).join('')}</select>`));
  assert.deepEqual([...html.matchAll(/<input id="goal-(\w+)" data-field="(\w+)" inputmode="decimal"/g)].map(match => match[2]), save.fields.map(field => field.key));
  for (const field of save.fields) assert.ok(html.includes(`<label for="goal-${field.key}">${esc(field.label)}</label>`) && html.includes(`<span class="hint">${esc(field.hint)}</span>`));
  assert.ok(html.includes(`<input id="goalDate" data-field="target_on" type="date" min="${form.date_min}" max="${form.date_max}" value="">`));
  assert.ok(html.includes(`<span class="hint">${esc(form.note)}</span>`) && html.includes(`${esc(form.add_save_label)}</button>`) && html.includes(`${esc(form.cancel_label)}</button>`));
  // The other kind: its own accounts and its own fields, and what was typed stays.
  p.type({ name: 'Card gone', target_on: '2027-09-30' });
  await p.pick(payoff.key);
  html = strip(p.html());
  assert.ok(html.includes(`<label for="goalAccount">${esc(payoff.account_label)}</label><select id="goalAccount" data-field="account_id">${payoff.accounts.map(option => `<option value="${option.id}">${esc(option.label)}</option>`).join('')}</select>`));
  assert.deepEqual([...html.matchAll(/<input id="goal-(\w+)" data-field="(\w+)" inputmode="decimal"/g)].map(match => match[2]), payoff.fields.map(field => field.key));
  assert.ok(html.includes('value="Card gone"') && html.includes('value="2027-09-30"'));
  // Cancel puts it away and sends nothing.
  await p.press({ id: 'goalCancel' });
  assert.deepEqual([p.state.goals.form, p.seen.filter(call => call.method === 'POST').length, p.html().includes('goalForm')], [null, 0, false]);
  // The section names no kind and no state of its own.
  const source = read('app/sections/goals.js');
  assert.equal(/'save'|'pay-off'|'on_track'|'behind'|'achieved'|'no_pace'|'account_closed'/.test(source), false);
  // A kind with no account to link says so, in the server's words, and cannot be saved.
  const { goalsPage } = await load('app/sections/goals.js');
  const data = JSON.parse(JSON.stringify(p.state.goals.data));
  data.form.kinds[1].accounts = [];
  const none = strip(goalsPage({ ...ok(data), form: { id: null, draft: { name: '', kind: payoff.key, account_id: '', target_amount: '', start_amount: '', target_on: '' }, error: '' } }));
  assert.ok(none.includes(esc(payoff.no_accounts_text)) && none.includes('id="goalSave" disabled>') && none.includes(`data-go="accounts">${esc(form.accounts_label)}</button>`) && !none.includes('goalAccount'));
});

test('saving a new goal sends what was typed, as typed, once, with an id of its own; then everything is asked for again', async () => {
  const s = server();
  const p = await screen(s);
  await p.show();
  await p.press({ id: 'goalAdd' });
  p.type({ name: ' Rainy day ', account_id: s.ids.spare, target_amount: ' \u00a31,500.00 ', start_amount: '', target_on: '2027-12-31' });
  await p.submit();
  const sent = p.sent('create_goal');
  assert.equal(sent.length, 1);
  const { request_id: id, ...rest } = sent[0];
  assert.deepEqual(rest, { method: 'POST', action: 'create_goal', name: ' Rainy day ', kind: 'save', account_id: s.ids.spare, target_on: '2027-12-31', target_amount: ' \u00a31,500.00 ', start_amount: '' });
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(p.events, [null]);
  await p.reload();
  assert.deepEqual([p.state.goals.form, p.state.goals.data.goals.some(goal => goal.name === 'Rainy day')], [null, true]);
  // The section never asks for the list itself after a save: main.js does, on lg:reload.
  const source = read('app/sections/goals.js');
  assert.equal(source.split("new CustomEvent('lg:reload'").length - 1, 7);
  assert.equal(/_saved\([^)]*\)[^}]*_load\(\)/.test(source), false);
  p.done();
});

test('a refusal is the server\u2019s sentence above the form, and the form keeps every value; the server is the only judge', async () => {
  const s = server();
  const p = await screen(s);
  const { esc } = await load('_shared/utils.js');
  await p.show();
  await p.press({ id: 'goalAdd' });
  // Everything is wrong and it is sent anyway: nothing is checked here.
  p.type({ name: '', account_id: s.ids.spare, target_amount: 'lots', target_on: '2020-01-01' });
  await p.submit();
  assert.equal(p.sent('create_goal').length, 1);
  const refusal = s.runtime.post({ action: 'create_goal', name: '', kind: 'save', account_id: s.ids.spare, target_amount: 'lots', target_on: '2020-01-01' });
  assert.equal(refusal.error, 'goal_name_required');
  let html = strip(p.html());
  assert.ok(html.indexOf(`<div class="msg err" role="alert">`) > html.indexOf('<form') && html.indexOf(`<div class="msg err" role="alert">`) < html.indexOf('<div class="form">'));
  assert.ok(html.includes(esc(refusal.message)));
  assert.ok(html.includes('value="lots"') && html.includes('value="2020-01-01"') && html.includes(`<option value="${s.ids.spare}" selected>`));
  assert.deepEqual(p.events, []);
  // The account that is taken: the server's sentence, with the names in it escaped.
  p.type({ name: 'Second', account_id: s.ids.pot, target_amount: '100', target_on: '' });
  await p.submit();
  html = strip(p.html());
  assert.ok(html.includes(esc(`${NASTY} already backs the goal \u201c${NASTY}\u201d.`)));
  assert.equal(html.includes('<img'), false);
  // Put right, it is saved with the same id: it was one attempt at one goal.
  p.type({ account_id: s.ids.spare });
  await p.submit();
  const sent = p.sent('create_goal');
  assert.deepEqual([sent.length, new Set(sent.map(call => call.request_id)).size, p.events.length], [3, 1, 1]);
  assert.equal(s.rows().filter(row => row.name === 'Second').length, 1);
  p.done();
});

test('editing sends the copy the screen holds; a goal changed elsewhere is said and the screen is loaded again', async () => {
  const s = server();
  const p = await screen(s);
  await p.show();
  const goal = p.state.goals.data.goals.find(row => row.id === s.goals.card);
  await p.tap(goal.id);
  await p.press({ dataset: { act: 'edit', id: goal.id } });
  const form = p.state.goals.data.form;
  assert.ok(strip(p.html()).includes(`<h1>${form.edit_title}</h1>`));
  // The form starts from the values the server sent for it, not from the figures on the card.
  assert.deepEqual(p.state.goals.form.draft, goal.values);
  p.type({ name: 'Card to zero' });
  await p.submit();
  assert.deepEqual(p.sent('update_goal'), [{ method: 'POST', action: 'update_goal', id: goal.id, expected_updated_at: goal.updated_at, name: 'Card to zero', kind: 'pay-off', account_id: s.ids.card, target_on: '2027-03-31', target_amount: '' }]);
  assert.deepEqual(p.events, [null]);
  // Without loading again the screen's copy is old: the next save is refused as stale, said, and everything is asked for again.
  p.state.goals.form = { id: goal.id, draft: { ...goal.values, name: 'Again' }, error: '', requestId: '', sent: null };
  await p.submit();
  assert.equal(p.sent('update_goal').length, 2);
  assert.deepEqual(p.events, [null, null]);
  assert.equal(s.rows().find(row => row.id === goal.id).name, 'Card to zero');
  // Closing a goal that was closed elsewhere: the same.
  await p.reload();
  const other = p.state.goals.data.goals.find(row => row.id === s.goals.rupee);
  s.post({ action: 'close_goal', id: other.id, expected_updated_at: other.updated_at });
  await p.press({ dataset: { act: 'close-yes', id: other.id } });
  assert.equal(p.events.length, 3);
  // A form or a question about a goal that is no longer in the list is put away when the list arrives.
  p.state.goals.form = { id: other.id, draft: null, error: '', requestId: '', sent: null };
  p.state.goals.closing = other.id;
  await p.reload({ keepForms: true });
  assert.deepEqual([p.state.goals.form, p.state.goals.closing, p.html().includes('goalForm')], [null, null, false]);
  p.done();
});

test('an answer that was lost: the form stays, the list is asked for again, and saving again is still one goal', async () => {
  const s = server();
  const p = await screen(s);
  await p.show();
  await p.press({ id: 'goalAdd' });
  p.type({ name: 'Rainy day', account_id: s.ids.spare, target_amount: '1500' });
  p.net.lost = 'create_goal';
  await p.submit();
  assert.equal(s.rows().filter(row => row.name === 'Rainy day').length, 1);   // the server did save it
  assert.deepEqual(p.events, [{ keepForms: true }]);
  assert.ok(p.state.goals.form !== null && p.state.goals.form.error !== '');
  await p.reload({ keepForms: true });
  assert.ok(p.html().includes('value="Rainy day"'));
  // Pressed again, unchanged: the server answers with the one it has.
  await p.submit();
  const sent = p.sent('create_goal');
  assert.deepEqual([sent.length, sent[0].request_id === sent[1].request_id, s.rows().filter(row => row.name === 'Rainy day').length], [2, true, 1]);
  assert.deepEqual(p.events, [{ keepForms: true }, null]);

  // Changed before the second press: the first one is what was saved, and the form becomes an edit of it with the changes kept.
  const s2 = server();
  const p2 = await screen(s2);
  await p2.show();
  await p2.press({ id: 'goalAdd' });
  p2.type({ name: 'Rainy day', account_id: s2.ids.spare, target_amount: '1500' });
  p2.net.lost = 'create_goal';
  await p2.submit();
  await p2.reload({ keepForms: true });
  p2.type({ target_amount: '2500' });
  await p2.submit();
  const made = s2.rows().find(row => row.name === 'Rainy day');
  assert.deepEqual([Number(made.target_amount), p2.state.goals.form.id, p2.state.goals.form.error, p2.state.goals.form.draft.target_amount], [1500, made.id, p2.goals.GOAL_CORRECTION_TEXT, '2500']);
  await p2.reload({ keepForms: true });
  await p2.submit();
  assert.equal(p2.sent('update_goal').length, 1);
  assert.equal(Number(s2.rows().find(row => row.name === 'Rainy day').target_amount), 2500);
  p.done(); p2.done();
});

test('nothing a person typed reaches the page as markup: names, sentences, labels, options and the form\u2019s own values', async () => {
  const { goalsPage } = await load('app/sections/goals.js');
  const data = server().view();
  // Every string the server could send is hostile, except the ids, tones and icons the page uses as they are.
  const keep = ['id', 'account_id', 'tone', 'icon', 'key', 'kind', 'percent', 'updated_at', 'date_min', 'date_max', 'target_on'];
  const spoil = node => { for (const [key, value] of Object.entries(node)) { if (typeof value === 'string') { if (!keep.includes(key) && value !== '') node[key] = NASTY; } else if (value !== null && typeof value === 'object') spoil(value); } };
  spoil(data);
  const draft = { name: NASTY, kind: 'save', account_id: '', target_amount: NASTY, start_amount: NASTY, target_on: '' };
  for (const g of [ok(data), { ...ok(data), open: data.goals[0].id }, { ...ok(data), open: data.goals[0].id, closing: data.goals[0].id, error: NASTY, error_id: data.goals[0].id },
    { ...ok(data), form: { id: null, draft, error: NASTY } }, { status: 'failed', data: null, message: NASTY }]) {
    const html = strip(goalsPage(g));
    assert.equal(/<img|onerror=alert\(1\)>|"Tom's"/.test(html), false, html.slice(0, 200));
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Tom&#39;s&quot;'));
  }
});

test('the section works nothing out: no sums, no comparing of amounts, no dates, no formatting of money; it reaches the network only through the api', () => {
  const source = read('app/sections/goals.js').replace(/\/\/.*$/gm, '');
  assert.equal(/Math\.|parseFloat|Number\(|toFixed|toLocaleString|Intl\.|new Date|Date\.now|[£₹$]\d/.test(source), false);
  assert.equal(/\b(progress|needed|pace|monthly_needed|total|percent)\b\s*[-+*/<>]/.test(source), false);
  assert.equal(/fetch\(|XMLHttpRequest|localStorage|sessionStorage|getElementById/.test(source), false);
  assert.deepEqual([...source.matchAll(/LedgerAPI\.(\w+)/g)].map(match => match[1]).sort(), ['closeGoal', 'createGoal', 'deleteGoal', 'restoreGoal', 'updateGoal', 'viewGoals']);
  // innerHTML first, events after; and one repaint path, through the guarded draw.
  const render = source.slice(source.indexOf('export function renderGoals'), source.indexOf('const _isKind'));
  assert.ok(render.indexOf('mount.innerHTML =') < render.indexOf('_attachEvents()'));
  assert.equal(source.split('.innerHTML').length - 1, 1);
  assert.match(source, /if \(state\.section === 'goals' && _mount !== null\) draw\('goals', renderGoals, _mount\);/);
});

test('an answer the page cannot read is a failed screen with a sentence and Try again; while loading it says so', async () => {
  const s = server();
  let bad = true;
  const p = await screen(s, { answer: (action, answer) => { if (bad && action === 'view_goals') answer.data.form.kinds = []; return answer; } });
  await p.show();
  assert.deepEqual([p.state.goals.status, p.state.goals.message], ['failed', 'The server sent an answer the app could not read. Try again.']);
  assert.ok(p.html().includes('The server sent an answer the app could not read. Try again.') && p.html().includes('id="goalRetry"'));
  bad = false;
  p.forget();   // main.js shows a newer answer when it arrives; here the old one is simply dropped
  await p.press({ id: 'goalRetry' });
  assert.equal(p.state.goals.status, 'ok');
  const { goalsPage, goalsReadable } = await load('app/sections/goals.js');
  assert.ok(goalsPage({ status: 'loading', data: null }).includes('<p class="mut" role="status">Loading your goals\u2026</p>'));
  for (const wrong of [null, {}, { ...s.view(), goals: [null] }, { ...s.view(), closed: [{}] }, { ...s.view(), confirm: null }, { ...s.view(), form: null }, { ...s.view(), goals: [{ id: 'x', name: 'y', facts: [null], values: {} }] }]) assert.equal(goalsReadable(wrong), false);
  // An empty book: the server's sentence and the button to add one.
  const { esc } = await load('_shared/utils.js');
  const empty = s.view();
  empty.goals = []; empty.closed = [];
  const html = goalsPage(ok(empty));
  assert.ok(html.includes(esc(empty.empty_text)) && html.includes('id="goalAdd"') && !html.includes('class="goals"'));
});

test('Goals keeps its place: Back shuts the question, then the form; the open goal and the form survive a lock; a saved change closes the form', async () => {
  const nav = read('app/core/nav.js');
  const layers = nav.slice(nav.indexOf('  goals: s => {'), nav.indexOf('};', nav.indexOf('  goals: s => {')));
  assert.ok(layers.indexOf('closing') < layers.indexOf('form'), layers);
  assert.match(nav, /if \(s\.section === 'goals'\) return s\.goals\.form !== null;/);
  const main = read('app/main.js');
  assert.ok(main.includes('goals: { form: s.goals.form },'));
  assert.ok(main.includes("if (s.goals.form !== null) s.goals.form.error = '';"));
  assert.ok(main.includes("state.goals = { ...state.goals, status: 'idle', data: null, message: '', closing: null, form: null, error: '', error_id: null };"));
  const { state } = await load('app/core/state.js');
  assert.deepEqual(Object.keys(state.goals), ['status', 'data', 'message', 'open', 'closing', 'form', 'error', 'error_id']);
});

test('the styles: a goal\u2019s controls are at least 44px, the page cannot overflow a narrow phone, and the tones are pairs the app already uses', () => {
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  const block = css.slice(css.indexOf('/* Goals (0.33)'), css.indexOf('/* export and reconcile (0.32)'));
  assert.ok(block.length > 200);
  // Nothing in it has a fixed width that a 320px screen could not hold.
  for (const match of block.matchAll(/(?:^|[;{])(?:min-)?width:(\d+)px/g)) assert.ok(Number(match[1]) <= 288, match[0]);
  assert.ok(Number(block.match(/\.att-row\{[^}]*min-height:(\d+)px/)[1]) >= 44);
  assert.match(css, /\.card-h>button\.link\{min-height:44px/);
  assert.match(block, /\.goals \.row\{[^}]*min-height:44px/);
  assert.match(block, /\.goal-says\{[^}]*overflow-wrap:anywhere/);
  // Colours come from the theme's tokens, so dark mode follows; and each tone is a pair the app already uses for text.
  assert.equal(/#[0-9a-f]{3,8}\b|rgb\(/i.test(block), false);
  const rule = selector => css.split(selector + '{')[1].split('}')[0];
  assert.equal(rule('.badge.b-positive'), 'background:var(--teal-soft);color:var(--ink)');
  assert.equal(rule('.chip.ok'), rule('.chip.income'));
  assert.equal(rule('.chip.warn'), rule('.chip.adjustment'));
});
