// The sample book (stand-in-seed.cjs) with what the tests of the cache need
// around it (0.47): a source of rates, a session that can be renewed, what a
// request cost, and every GET action with what it is asked.
'use strict';
const assert = require('node:assert/strict');
const { gasRuntime } = require('./gas-runtime.cjs');
const seedSample = require('./stand-in-seed.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT
const MONTH = '2026-12';
const SECRET = 'test-job-secret-0123456789abcdef';
const META = { ip: '203.0.113.9', city: 'Town', country: 'Land', ua: 'Test' };

// The sample book, a source of rates that answers, and a trigger service.
function world() {
  const clock = { now: NOON };
  const source = { calls: 0 };
  const runtime = gasRuntime({
    clock,
    properties: { LEDGER_JOB_SECRET: SECRET },
    globals: {
      UrlFetchApp: { fetch: url => {
        source.calls++;
        const symbol = decodeURIComponent(url.split('/chart/')[1].split('?')[0]);
        const price = { 'GC=F': 2650, 'GBP=X': 0.79, 'INR=X': 84.1 }[symbol];
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: price } }] } }) };
      } },
      ScriptApp: {
        getProjectTriggers: () => [],
        newTrigger: () => { const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, create: () => {} }; return b; },
      },
    },
  });
  const ids = seedSample(runtime);
  // Its own session, so a test can move to another day and sign in again.
  let token = runtime.ctx.createSession_().token;
  const signIn = () => { token = runtime.ctx.createSession_().token; return token; };
  const tomorrow = () => { clock.now += 86400000; signIn(); };
  const tab = name => runtime.sheets.find(sheet => sheet.name === name);
  const objects = name => { const sheet = tab(name); if (!sheet) return []; const [headers, ...rows] = sheet.rows; return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]]))); };
  const iso = value => runtime.ctx.isoText_(value);
  const get = (action, params = {}) => runtime.anon.get({ action, ...params, ...META, token });
  // A change as it is answered, refused or not.
  const send = body => { clock.now += 1000; return runtime.anon.post({ ...body, ...META, token }); };
  const post = body => { const answer = send(body); assert.equal(answer.ok, true, `${body.action}: ${JSON.stringify(answer).slice(0, 300)}`); return answer; };
  const wipe = () => { for (const key of [...runtime.cache.store.keys()]) if (/^lg:[qt]:/.test(key)) runtime.cache.store.delete(key); };
  const answers = () => { for (const key of [...runtime.cache.store.keys()]) if (key.startsWith('lg:q:')) runtime.cache.store.delete(key); };
  const cost = fn => { runtime.services.reset(); const answer = fn(); return { answer, services: runtime.services.read() }; };
  // The sample book has no project: one, so that its page can be asked for.
  ids.project = post({ action: 'create_project', name: 'Loft works', type_key: 'project' }).data.id;
  wipe();
  return { runtime, clock, source, ids, tab, objects, iso, get, send, post, wipe, answers, cost, signIn, tomorrow };
}

// Every GET action, with what it is asked. `tabs` is how many tabs the sample book makes it read.
function questions(w) {
  const tx = w.objects('transactions')[0].id;
  return [
    ['ping'], ['get_options'], ['view_categories'], ['check_lookups'], ['view_settings'], ['view_accounts'], ['view_transactions', { month: MONTH }], ['view_all_transactions', { q: 'a' }], ['view_months'],
    ['get_transaction', { id: tx }], ['match_payee', { name: 'Cor' }], ['view_payees'], ['view_beneficiaries'], ['view_home', { month: MONTH }], ['view_recurring', { month: MONTH }], ['view_suggestions'],
    ['view_debts', { month: MONTH }], ['view_budget', { month: MONTH }], ['check_balances'], ['check_columns'], ['check_reset'], ['view_reset'], ['view_report', { report_key: 'net-worth' }], ['view_import'], ['view_insights'],
    ['view_insight'], ['export_transactions', { month: MONTH }], ['view_reconcile', { account_id: w.ids.current }], ['view_goals'], ['view_owed'], ['view_forecast'], ['view_projects'], ['view_project', { id: w.ids.project }], ['view_explore'], ['view_attention'],
  ];
}
// The ones whose whole answer is kept.
const KEPT = ['get_options', 'view_categories', 'view_settings', 'view_accounts', 'view_transactions', 'view_all_transactions', 'view_months', 'view_payees', 'view_beneficiaries', 'view_home', 'view_recurring', 'view_suggestions',
  'view_debts', 'view_budget', 'view_import', 'view_insights', 'view_insight', 'view_reconcile', 'view_goals', 'view_owed', 'view_forecast', 'view_projects', 'view_project', 'view_explore', 'view_attention'];
// The most Spreadsheet calls a GET may make with nothing cached: one to open, then two per tab (find it, read it).
const MOST_TABS = 18;

// Every screen, asked the ways the page asks.
function screens(w) {
  const list = questions(w).filter(([action]) => action !== 'ping' && action !== 'get_transaction');
  list.push(['view_home', {}], ['view_home', { month: '2026-11' }], ['view_transactions', { month: '2026-11' }], ['view_transactions', { month: MONTH, q: 'grocer' }],
    ['view_insight', { view: 'debt' }], ['view_insight', { view: 'net-worth' }], ['view_insights', { span: '12m' }], ['view_budget', { month: '2026-11' }],
    ['view_reconcile', { account_id: w.ids.card }], ['view_payees', { q: 'corner' }]);
  return list;
}
const ask = w => screens(w).map(([action, params]) => [action, params ?? {}, w.get(action, params)]);

module.exports = { world, questions, screens, ask, KEPT, MOST_TABS, NOON, MONTH, SECRET, META };
