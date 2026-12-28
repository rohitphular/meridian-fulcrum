// Version 0.33, browser side: what needs attention. One answer
// (view_attention) is drawn by the bell in the header and its drawer, on the
// Alerts screen (0.56), as Home's Goals card and as the badge on the installed
// app's icon. The page decides nothing about it: what is listed, in what
// groups and order, the words and where each item leads are the server's.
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

// A server on 21 December 2026 with seven things to say: two overdue, three
// due, a reconciliation that broke and a goal that is behind. `quiet` has
// accounts and nothing to say.
function server({ quiet = false } = {}) {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  const add = fields => post({ action: 'create_account', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).id;
  const ids = { bank: add({ name: 'Monzo', subtype_key: 'current', opening_balance: '5000' }), pot: add({ name: 'Pot', opening_balance: '500' }), card: add({ name: 'Barclaycard', subtype_key: 'credit-card', opening_balance: '-900' }) };
  const made = {};
  if (!quiet) {
    const recurring = fields => post({ action: 'create_recurring', subcategory_key: 'groceries', from_account_id: ids.bank, frequency: 'monthly', start_on: '2026-12-01', ...fields }).id;
    made.rent = recurring({ name: NASTY, amount: '1000', day_of_month: '19', subcategory_key: 'rent' });
    made.old = recurring({ name: 'Rates', amount: '80', day_of_month: '28', start_on: '2026-11-01', end_on: '2026-11-30' });
    recurring({ name: 'Gym', amount: '30', day_of_month: '21' });
    recurring({ name: 'Water', amount: '25.50', day_of_month: '22' });
    recurring({ name: 'Card direct debit', amount: '200', day_of_month: '25', subcategory_key: 'debt-repayment', to_account_id: ids.card });
    post({ action: 'save_reconciliation', account_id: ids.bank, statement_date: '2026-11-30', statement_balance: '5000' });
    post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: ids.bank, from_amount: '4.25', occurred_at: '2026-11-29T12:00' });
    made.goal = post({ action: 'create_goal', name: 'Holiday <b>fund</b>', kind: 'save', account_id: ids.pot, target_amount: '5000', start_amount: '500', target_on: '2027-06-30' }).id;
  }
  return { runtime, clock, ids, made, post, view: () => runtime.get({ action: 'view_attention' }).data };
}

// The page, the network and the session, in node.
async function page(s, hooks = {}) {
  await load('app/main.js');   // before there is a document: it must not start itself
  const dom = stubDom([...read('app/index.html').matchAll(/ id="([\w-]+)"/g)].map(match => match[1]).concat(['loadingOverlay', 'loadingCancel', 'loadingText', 'busyBar']));
  globalThis.document = dom.document;
  globalThis.window = { scrollTo() {} };
  globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec' };
  const badge = { set: [], cleared: 0 };
  const device = { onLine: true, userAgent: 'test', setAppBadge: count => { badge.set.push(count); return Promise.resolve(); }, clearAppBadge: () => { badge.cleared++; return Promise.resolve(); } };
  Object.defineProperty(globalThis, 'navigator', { value: hooks.navigator ?? device, configurable: true });
  const seen = [], events = [], busy = [];
  const gate = { hold: null };
  globalThis.fetch = async (url, options = {}) => {
    const body = options.method === 'POST' ? JSON.parse(options.body) : Object.fromEntries(new URL(url).searchParams);
    for (const name of ['token', 'ip', 'city', 'country', 'ua']) delete body[name];
    seen.push(body.action);
    let answer = JSON.parse(JSON.stringify(options.method === 'POST' ? s.runtime.post(body) : s.runtime.get(body)));
    if (typeof hooks.answer === 'function') answer = hooks.answer(body.action, answer) ?? answer;
    if (gate.hold !== null && body.action === 'view_attention') await gate.hold;
    return { ok: true, json: async () => answer };
  };
  const [{ state }, { LedgerAPI }, paint, { SECTIONS }, { FORMS }, att, home] = await Promise.all([load('app/core/state.js'), load('app/core/api.js'), load('app/core/paint.js'),
    load('app/sections/sections.js'), load('app/sections/forms.js'), load('app/core/attention.js'), load('app/sections/home.js')]);
  LedgerAPI.onBusy(() => busy.push('on'), () => busy.push('off'));
  LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 3600000).toISOString(), meta: {} });
  LedgerAPI.forget();
  paint.nameSections([...SECTIONS, ...FORMS]);
  Object.assign(state, { locked: false, moreOpen: false, section: 'home', month: '2026-12' });
  state.attention = { status: 'idle', data: null, message: '' };
  state.home = { status: 'idle', data: null, message: '' };
  Object.assign(state.recurring, { open: null }); Object.assign(state.accounts, { open: null }); Object.assign(state.goals, { open: null });
  for (const type of ['lg:attention', 'lg:open', 'lg:month', 'lg:reload']) dom.document.addEventListener(type, event => events.push(type === 'lg:open' ? 'lg:open ' + event.detail.section : type));
  const bell = dom.document.getElementById('attentionBell'), dialog = dom.document.getElementById('attentionDialog'), body = dom.document.getElementById('attentionBody');
  dialog.open = false;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  bell.hidden = true; bell.innerHTML = ''; body.innerHTML = '';
  const showHome = async () => { state.section = 'home'; paint.draw('home', home.renderHome, dom.mount); await settle(); };
  const click = (root, b) => { for (const fn of dom.document.getElementById(root)?.listeners.click ?? []) fn({ target: { closest: selector => (selector === 'button' ? b : null), dataset: {}, classList: { contains: () => false } }, preventDefault() {} }); };
  return { dom, state, LedgerAPI, att, home, seen, events, busy, badge, gate, bell, dialog, body, showHome, click, html: () => dom.mount.innerHTML };
}

const strip = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '');
const words = html => strip(html).replace(/<[^>]+>/g, '\u0000');
function strings(node, out = []) {
  if (typeof node === 'string') { if (node !== '') out.push(node); }
  else if (node !== null && typeof node === 'object') for (const value of Object.values(node)) strings(value, out);
  return out;
}
async function leftover(html, data) {
  const { esc } = await load('_shared/utils.js');
  let rest = words(html);
  for (const text of [...new Set(strings(data))].sort((a, b) => b.length - a.length)) rest = rest.split(esc(text)).join('\u0000');
  return rest.replace(/[\u0000\s]/g, '');
}

test('the api has viewAttention: a GET with nothing in it, remembered like any screen, and asked for without covering the page', async () => {
  const p = await page(server());
  const first = await p.LedgerAPI.viewAttention();
  assert.deepEqual([first.ok, first.data.count, p.seen], [true, 7, ['view_attention']]);
  assert.deepEqual(p.busy, []);
  // The instant-screen memory holds it: the next ask is answered from what is in hand.
  const again = await p.LedgerAPI.viewAttention();
  assert.deepEqual(again.data, first.data);
  // And it is dropped with everything else when something changes.
  const api = read('app/core/api.js');
  assert.match(api, /viewAttention: \(\) => _get\(\{ action: 'view_attention' \}, true\),/);
  assert.match(api, /const _remembers = params => params\.action === 'get_options' \|\| String\(params\.action\)\.startsWith\('view_'\);/);
});

test('Alerts: the server\u2019s groups as cards, in its order and words, under its line; loading, a failure with a way to try again, and an empty list each say so', async () => {
  const { alertsPage } = await load('app/sections/alerts.js');
  const { esc } = await load('_shared/utils.js');
  const data = server().view();
  const html = alertsPage({ status: 'ok' }, data);
  assert.ok(html.startsWith(`<div class="ph">`) && html.includes(`<h1>${esc(data.title)}</h1><p class="sub">${esc(data.summary)}</p>`), html.slice(0, 200));
  assert.deepEqual([...html.matchAll(/<div class="card"><div class="card-h"><h2>([^<]*)<\/h2><\/div><ul class="att-list">/g)].map(match => match[1]), data.groups.map(group => esc(group.title)));
  assert.deepEqual([...strip(html).matchAll(/data-att data-index="(\d+)"><span class="chip (\w*)"><\/span><span>([^<]*)<\/span><\/button>/g)].map(match => [match[1], match[2], match[3]]),
    data.groups.flatMap(group => group.at).map(i => [String(i), data.items[i].tone, esc(data.items[i].text)]));
  assert.equal(await leftover(html, data), '');
  const quiet = server({ quiet: true }).view();
  assert.ok(alertsPage({ status: 'ok' }, quiet).includes(esc(quiet.empty_text)) && !alertsPage({ status: 'ok' }, quiet).includes('att-row'));
  assert.ok(alertsPage({ status: 'loading', message: '' }, null).includes('Loading alerts'));
  const failed = alertsPage({ status: 'failed', message: 'No <net>.' }, null);
  assert.ok(failed.includes('No &lt;net&gt;.') && failed.includes('id="alertsRetry"'));
});

test('Home\u2019s Goals card: each goal\u2019s name and state, a bar as wide as the server says with its figures as text, the one sentence, and the link; nothing when there is no open goal', async () => {
  const { goalsCard } = await load('app/core/attention.js');
  const { esc } = await load('_shared/utils.js');
  const { badge } = await load('_shared/components.js');
  const data = server().view();
  const html = goalsCard(data);
  const row = data.goals.rows[0];
  assert.ok(strip(html).startsWith(`<div class="card home-goals"><div class="card-h"><h2>${esc(data.goals.title)}</h2><button type="button" class="link" id="homeGoals">${esc(data.goals.link_label)}</button></div>`));   // the one card header: title left, one action right (0.46)
  assert.ok(html.includes(`<div class="t">${esc(row.name)} ${badge(row.state_label, row.tone)}</div>`));   // the one badge, in the tone of the goal's state
  assert.ok(html.includes(`<div class="bar" role="img" aria-label="${esc(row.bar_label)}: ${esc(row.percent_text)}"><i${['over', 'warn'].includes(row.tone) ? ` class="${row.tone}"` : ''} style="width:${row.percent}%"></i></div>`));
  assert.ok(html.includes(`<div class="m">${esc(row.progress_text)} \u00b7 ${esc(row.percent_text)}</div><div class="m goal-says">${esc(row.status_text)}</div>`));
  assert.equal(await leftover(html, data), '\u00b7');
  assert.equal(html.includes('class="hint"'), false);
  const more = JSON.parse(JSON.stringify(data));
  more.goals.rows = [row, row, row, row]; more.goals.more_text = 'and 9 more';
  assert.ok(goalsCard(more).includes('<p class="hint">and 9 more</p>') && goalsCard(more).split('role="listitem"').length - 1 === 4);
  for (const none of [null, {}, { goals: null }, { goals: { rows: [] } }, server({ quiet: true }).view()]) assert.equal(goalsCard(none), '');
});

test('on Home: what needs attention is not there any more, only the Goals card, which comes and goes with the answer', async () => {
  const s = server();
  const p = await page(s);
  await p.showHome();
  // Home is drawn before the answer is here: no card, and Home asked for nothing about attention itself.
  assert.deepEqual([p.html().includes('home-goals'), p.seen.includes('view_attention')], [false, false]);
  await p.att.loadAttention();
  assert.deepEqual(p.events, ['lg:attention']);
  await p.showHome();   // what main.js does on lg:attention when Home is showing
  const html = p.html();
  // Since 0.56 the month's two boxes lead, side by side, and the goals are among the cards under them.
  assert.match(html, /^<div id="homeRoot"><div class="ph">[\s\S]*?<\/div><div class="home-top"><div class="card hero home-hero">/);
  assert.ok(html.indexOf('home-hero') < html.indexOf('home-tiles') && html.indexOf('home-tiles') < html.indexOf('class="home-low"') && html.indexOf('class="home-low"') < html.indexOf('home-goals'));
  assert.equal(html.includes('att-row'), false);
  // The main page wires it: Home and Alerts are drawn again when the answer arrives.
  assert.match(read('app/main.js'), /document\.addEventListener\('lg:attention', \(\) => \{ if \(state\.section === 'home' \|\| state\.section === 'alerts'\) redrawSection\(\); \}\);/);
  assert.match(read('app/sections/home.js'), /mount\.innerHTML = `<div id="homeRoot">\$\{homePage\(state\.home, shownAttention\(\)\)\}<\/div>`;/);
  const quiet = await page(server({ quiet: true }));
  await quiet.att.loadAttention();
  await quiet.showHome();
  assert.equal(quiet.html().includes('home-goals'), false);
});

test('the bell: hidden at zero, otherwise the server\u2019s count on it and the server\u2019s sentence as its name; gone when the app locks', async () => {
  const p = await page(server());
  p.att.paintBell();
  assert.deepEqual([p.bell.hidden, p.bell.innerHTML, p.bell.attributes['aria-label']], [true, '', '']);
  await p.att.loadAttention();
  const data = p.state.attention.data;
  assert.equal(p.bell.hidden, false);
  assert.match(p.bell.innerHTML, /^<svg[\s\S]*<\/svg><b>7<\/b>$/);
  assert.equal(p.bell.attributes['aria-label'], data.count_text);
  // The count is the one sent, not one counted here.
  p.state.attention.data = { ...data, count: 12, count_text: 'twelve things' };
  p.att.paintBell();
  assert.ok(p.bell.innerHTML.endsWith('<b>12</b>') && p.bell.attributes['aria-label'] === 'twelve things');
  // Locked: nothing of it is shown, whatever is in hand.
  p.state.locked = true;
  p.att.paintBell();
  assert.deepEqual([p.bell.hidden, p.bell.innerHTML, p.att.shownAttention()], [true, '', null]);
  p.state.locked = false;
  // Nothing needs attention: hidden.
  const quiet = await page(server({ quiet: true }));
  await quiet.att.loadAttention();
  assert.deepEqual([quiet.state.attention.status, quiet.state.attention.data.count, quiet.bell.hidden, quiet.bell.innerHTML], ['ok', 0, true, '']);
  // The page has the bell in its header, hidden until there is something, and the list it opens.
  const index = read('app/index.html');
  assert.ok(index.includes('<button type="button" id="attentionBell" class="icb bell" aria-haspopup="dialog" hidden></button>'));
  assert.ok(index.includes('<dialog class="drawer" id="attentionDialog" aria-labelledby="attentionTitle"><div id="attentionBody"></div></dialog>'));
  assert.ok(index.indexOf('id="outboxPill"') < index.indexOf('id="attentionBell"') && index.indexOf('id="attentionBell"') < index.indexOf('id="ccyBadge"'));
  assert.ok(index.includes("'core/attention.js'"));
});

test('the badge on the installed app: set to the count where the browser can, cleared at zero and on lock, and silent where it cannot or will not', async () => {
  const p = await page(server());
  await p.att.loadAttention();
  assert.deepEqual([p.badge.set, p.badge.cleared], [[7], 0]);
  p.state.locked = true;
  p.att.paintBell();
  assert.deepEqual([p.badge.set, p.badge.cleared], [[7], 1]);
  p.state.locked = false;
  // main.js paints the bell when the app locks.
  const lock = read('app/main.js').split("addEventListener('lg:lock'")[1].split('});')[0];
  assert.ok(lock.includes('paintBell();') && lock.indexOf('forgetData(state);') < lock.indexOf('paintBell();'));
  const quiet = await page(server({ quiet: true }));
  await quiet.att.loadAttention();
  assert.deepEqual([quiet.badge.set, quiet.badge.cleared], [[], 1]);

  // A browser without it, one that refuses, one that throws, and none at all: nothing is thrown and nothing is logged.
  const rejections = [];
  const onRejection = reason => rejections.push(reason);
  process.on('unhandledRejection', onRejection);
  try {
    const { setBadge } = p.att;
    for (const device of [{}, { setAppBadge: null, clearAppBadge: 'no' }, { setAppBadge: () => Promise.reject(new Error('NotAllowedError')), clearAppBadge: () => Promise.reject(new Error('no')) },
      { setAppBadge: () => { throw new Error('SecurityError'); }, clearAppBadge: () => { throw new Error('SecurityError'); } }, { setAppBadge: () => undefined, clearAppBadge: () => 5 }, undefined]) {
      Object.defineProperty(globalThis, 'navigator', { value: device, configurable: true });
      assert.doesNotThrow(() => { setBadge(3); setBadge(0); });
    }
    await settle();
    assert.deepEqual(rejections, []);
  } finally {
    process.off('unhandledRejection', onRejection);
  }
  const source = read('app/core/attention.js');
  assert.ok(source.includes("typeof nav?.setAppBadge === 'function'") && source.includes("typeof nav?.clearAppBadge === 'function'"));
  assert.equal(/Notification|PushManager|pushManager|requestPermission/.test(source + read('app/sw.js')), false);
});

test('it is asked for once after sign-in and once after every change, never with a screen that is opened', async () => {
  const main = read('app/main.js');
  assert.equal(main.split('loadAttention()').length - 1, 2);
  assert.match(main, /if \(startAuth\(\)\) \{ state\.locked = false; paintPill\(\); loadSettings\(\); loadAttention\(\); showSection\(store\.get\('section'\)\); sendOutbox\(\); \}/);
  const reload = main.split("addEventListener('lg:reload'")[1].split('});')[0];
  assert.ok(reload.includes('loadAttention();') && reload.indexOf('if (state.locked) return;') < reload.indexOf('loadAttention();'));
  // No section asks for it, and showing a section does not. Alerts asks once more only when Try again is pressed.
  assert.deepEqual([...read('app/sections/alerts.js').matchAll(/loadAttention\(\)[^\n]*/g)].map(match => match[0]), ['loadAttention(); _repaint(); return; }']);
  for (const file of fs.readdirSync(path.join(ROOT, 'app/sections')).filter(name => name !== 'alerts.js')) assert.equal(/viewAttention|loadAttention/.test(read('app/sections/' + file)), false, file);
  for (const file of ['app/core/nav.js', 'app/core/paint.js', 'app/core/header.js']) assert.equal(/viewAttention|loadAttention/.test(read(file)), false, file);
  const p = await page(server());
  await p.att.loadAttention();
  for (let n = 0; n < 3; n++) await p.showHome();
  assert.equal(p.seen.filter(action => action === 'view_attention').length, 1);
  // What is on screen stays until the new answer is here.
  const before = p.state.attention.data;
  let release;
  p.gate.hold = new Promise(resolve => { release = resolve; });
  p.LedgerAPI.forget();
  const asked = p.att.loadAttention();
  await settle(3);
  assert.deepEqual([p.state.attention.status, p.state.attention.data, p.bell.hidden], ['loading', before, false]);
  release(); p.gate.hold = null;
  await asked;
  assert.equal(p.state.attention.status, 'ok');
});

test('an answer that was overtaken, or that arrives after a lock, is dropped; one the page cannot read shows nothing at all', async () => {
  const s = server();
  let bad = false;
  const p = await page(s, { answer: (action, answer) => { if (bad && action === 'view_attention') answer.data.items[0] = null; return answer; } });
  // Two asks: only the later one is taken.
  let release;
  p.gate.hold = new Promise(resolve => { release = resolve; });
  const first = p.att.loadAttention();
  await settle(3);
  p.gate.hold = null;
  p.LedgerAPI.forget();
  s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: s.ids.bank, from_amount: '30', occurred_at: '2026-12-21T09:00', recurring_id: s.runtime.get({ action: 'view_recurring', month: '2026-12' }).data.rows.find(row => row.name === 'Gym').id });
  await p.att.loadAttention();
  assert.equal(p.state.attention.data.count, 6);
  release();
  await first;
  assert.deepEqual([p.state.attention.data.count, p.events.filter(type => type === 'lg:attention').length], [6, 1]);
  // Locked while the answer is on its way: it is not kept and nothing is drawn.
  p.LedgerAPI.forget();
  p.gate.hold = new Promise(resolve => { release = resolve; });
  const late = p.att.loadAttention();
  await settle(3);
  p.state.locked = true;
  p.state.attention = { status: 'idle', data: null, message: '' };   // forgetData, as lg:lock does
  p.att.paintBell();
  release(); p.gate.hold = null;
  await late;
  assert.deepEqual([p.state.attention.data, p.bell.hidden, p.events.filter(type => type === 'lg:attention').length], [null, true, 1]);
  p.state.locked = false;
  // Unreadable: no bell, no cards, no badge, and Home is still Home.
  bad = true;
  p.LedgerAPI.forget();
  await p.att.loadAttention();
  assert.deepEqual([p.state.attention.status, p.state.attention.data, p.bell.hidden, p.att.goalsCard(p.att.shownAttention())], ['failed', null, true, '']);
  await p.showHome();
  assert.ok(p.html().includes('id="homeRoot"') && !p.html().includes('home-goals') && !p.html().includes('failRoot'));
  const { attentionReadable } = p.att;
  const good = s.view();
  assert.equal(attentionReadable(good), true);
  for (const wrong of [null, {}, { ...good, count: '7' }, { ...good, count: -1 }, { ...good, items: null }, { ...good, items: [{}] }, { ...good, groups: null }, { ...good, groups: [{ title: 'x' }] }, { ...good, summary: undefined }, { ...good, goals: { rows: [null] } }, { ...good, goals: 'x' }, { ...good, title: null }]) {
    assert.equal(attentionReadable(wrong), false, JSON.stringify(wrong).slice(0, 80));
  }
});

test('the bell opens the drawer with the whole list in its groups; a row leads where the server says: the section, the month when it names one, and the row', async () => {
  const s = server();
  const p = await page(s);
  const { esc } = await load('_shared/utils.js');
  p.att.initAttention();
  await p.att.loadAttention();
  const data = p.state.attention.data;
  for (const fn of p.bell.listeners.click) fn({});
  assert.equal(p.dialog.open, true);
  const list = strip(p.body.innerHTML);
  assert.ok(list.startsWith(`<div class="dr-head"><div><h2 id="attentionTitle">${esc(data.title)}</h2><p class="sub">${esc(data.summary)}</p></div><button type="button" class="icb" data-act="close" aria-label="${esc(data.close_label)}"></button></div><div class="dr-body"><h3 class="att-group">${esc(data.groups[0].title)}</h3><ul class="att-list">`));
  assert.ok(list.endsWith(`<div class="dr-foot"><button type="button" data-act="open">${esc(data.open_label)}</button></div>`));
  assert.deepEqual([...list.matchAll(/data-att data-index="(\d+)"><span class="chip (\w*)"><\/span><span>([^<]*)<\/span>/g)].map(match => [Number(match[1]), match[2], match[3]]), data.items.map((item, i) => [i, item.tone, esc(item.text)]));
  assert.equal(await leftover(p.body.innerHTML, data), '');

  // An overdue day in last month: the month changes, the row is opened, the section is shown, and the list shuts.
  const old = data.items.findIndex(item => item.month === '2026-11');
  assert.ok(old >= 0);
  p.events.length = 0;
  p.click('attentionDialog', { dataset: { att: '', index: String(old) } });
  assert.deepEqual([p.state.month, p.state.recurring.open, p.events, p.dialog.open, p.body.innerHTML], ['2026-11', s.made.old + ':2026-11-28', ['lg:month', 'lg:open recurring'], false, '']);
  // The same month again: no month event.
  p.state.month = '2026-12';
  p.events.length = 0;
  const rent = data.items.findIndex(item => item.open === s.made.rent + ':2026-12-19');
  p.att.followItem(data.items[rent]);
  assert.deepEqual([p.state.month, p.state.recurring.open, p.events], ['2026-12', s.made.rent + ':2026-12-19', ['lg:open recurring']]);
  // An account and a goal: no month, the row opened.
  p.events.length = 0;
  p.att.followItem(data.items.find(item => item.kind === 'reconcile'));
  p.att.followItem(data.items.find(item => item.kind === 'goal'));
  assert.deepEqual([p.state.accounts.open, p.state.goals.open, p.state.month, p.events], [s.ids.bank, s.made.goal, '2026-12', ['lg:open accounts', 'lg:open goals']]);
  // The button at its foot opens the screen with the same list.
  p.events.length = 0;
  for (const fn of p.bell.listeners.click) fn({});
  p.click('attentionDialog', { dataset: { act: 'open' } });
  assert.deepEqual([p.dialog.open, p.events], [false, ['lg:open alerts']]);
  // Close, and a press on the dimmed page, shut it; a press that is not on a row does nothing.
  for (const fn of p.bell.listeners.click) fn({});
  p.click('attentionDialog', { dataset: { act: 'close' } });
  assert.equal(p.dialog.open, false);
  for (const fn of p.bell.listeners.click) fn({});
  for (const fn of p.dialog.listeners.click) fn({ target: p.dialog });
  assert.equal(p.dialog.open, false);
  p.events.length = 0;
  p.att.followItem(null); p.att.followItem({ text: 'x' }); p.att.followItem(p.att.itemAt(data, '99'));
  assert.deepEqual(p.events, []);
  assert.deepEqual([p.att.itemAt(data, '0'), p.att.itemAt(data, '6'), p.att.itemAt(null, '0')], [data.items[0], data.items[6], null]);
  // The list follows the answer: when nothing is left it shuts itself.
  for (const fn of p.bell.listeners.click) fn({});
  p.state.attention.data = { ...data, count: 0, items: [], groups: [] };
  p.att.paintBell();
  assert.deepEqual([p.dialog.open, p.bell.hidden], [false, true]);
});

test('on Alerts a row leads the same way; Try again asks once more; on Home the Goals link opens Goals', async () => {
  const s = server();
  const p = await page(s);
  const { renderAlerts } = await load('app/sections/alerts.js');
  p.att.initAttention();
  await p.att.loadAttention();
  const data = p.state.attention.data;
  p.state.section = 'alerts';
  renderAlerts(p.dom.mount);
  p.events.length = 0;
  p.click('alertsRoot', { id: '', dataset: { att: '', index: '0' } });
  assert.deepEqual([p.events.at(-1), p.state[data.items[0].section].open], ['lg:open ' + data.items[0].section, data.items[0].open]);
  const asked = p.seen.filter(action => action === 'view_attention').length;
  p.LedgerAPI.forget();
  p.click('alertsRoot', { id: 'alertsRetry', dataset: {} });
  await settle();
  assert.equal(p.seen.filter(action => action === 'view_attention').length, asked + 1);
  await p.showHome();
  p.events.length = 0;
  p.click('homeRoot', { id: 'homeGoals', dataset: {} });
  assert.deepEqual(p.events, ['lg:open goals']);
});

test('nothing the server sends reaches the page as markup, on Alerts, in the Goals card, the drawer or the bell', async () => {
  const att = await load('app/core/attention.js');
  const data = server().view();
  // A name typed by a person is in a sentence, and is escaped there.
  assert.ok(data.items.some(item => item.text.includes('<img src=x')));
  assert.equal(/<img|<b>fund/.test(att.alertGroups(data, 'card') + att.goalsCard(data) + att.attentionList(data)), false);
  const keep = ['tone', 'icon', 'percent'];
  const spoil = node => { for (const [key, value] of Object.entries(node)) { if (typeof value === 'string') { if (!keep.includes(key) && value !== '') node[key] = NASTY; } else if (value !== null && typeof value === 'object') spoil(value); } };
  spoil(data);
  for (const html of [att.alertGroups(data, 'card'), att.goalsCard(data), att.attentionList(data)]) {
    assert.equal(/<img|onerror=alert\(1\)>|"Tom's"/.test(strip(html)), false);
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Tom&#39;s&quot;'));
  }
  const p = await page(server());
  p.state.attention = { status: 'ok', data: { ...data, count: 3 }, message: '' };
  p.att.paintBell();
  assert.equal(/<img/.test(p.bell.innerHTML), false);
  assert.equal(p.bell.attributes['aria-label'], NASTY);   // an attribute set as text, not written as markup
});

test('the module works nothing out: no counting, no sorting, no dates, no words of its own about what is due', () => {
  const source = read('app/core/attention.js').replace(/\/\/.*$/gm, '');
  assert.equal(/\.sort\(|\.slice\(|\.filter\(|\.length\s*[-+><]|Math\.|new Date|Date\.now|toLocaleString|Intl\./.test(source), false);
  assert.equal(/overdue|due |reconcil|behind|reached|\bmore\b(?!_text)/i.test(source.replace(/more_text/g, '')), false);
  assert.equal(/fetch\(|XMLHttpRequest|localStorage|sessionStorage|getElementById/.test(source), false);
  assert.deepEqual([...source.matchAll(/LedgerAPI\.(\w+)/g)].map(match => match[1]), ['viewAttention']);
  // Home places its Goals card, and Alerts only draws the groups.
  assert.ok(read('app/sections/home.js').includes('${goalsCard(attention)}') && read('app/sections/alerts.js').includes("alertGroups(data, 'card')"));
});

test('the styles: the bell is a 44px control that gives way on a narrow phone as the outbox pill does, and a row is a full-width target of at least 44px', () => {
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  const block = css.slice(css.indexOf('/* Goals (0.33)'), css.indexOf('/* export and reconcile (0.32)'));
  // The bell is an .icb like the theme button: the size is that class's.
  assert.match(css, /\.icb\{width:44px;padding:0;flex:none\}/);
  assert.match(block, /\.app\.locked \.bell\{display:none\}/);
  assert.match(block, /\.att-row\{width:100%;[^}]*min-height:56px/);
  // With the month picker showing, the rates note goes first, then the currency badge and the brand.
  assert.ok(block.includes('@media(max-width:479px){.top:has(.monthbox select:not([hidden])):has(.bell:not([hidden])) #ratesNote{display:none}}'));
  assert.match(block, /@media\(max-width:399px\)\{\.top:has\(\.monthbox select:not\(\[hidden\]\)\):has\(\.bell:not\(\[hidden\]\)\) #ccyBadge,[^{]*\.brand\{display:none\}/);
  // The count on the bell: white on ember, as the app's other counts are.
  assert.match(block, /\.bell b\{[^}]*background:var\(--ember\);color:var\(--on-ember\)/);
});
