// Version 0.47, server side: what a request costs, and that the cache never
// shows a figure from before a change.
//   - every GET writes nothing, reads each tab it needs once, and reads no tab
//     at all when its answer (or its tabs) are in the cache;
//   - (after every kind of change every screen says what the sheet says: cache-changes-backend.cjs);
//   - a value over 100 KB is kept in pieces; a cache that fails is a read of the sheet;
//   - several questions in one request (view_batch); `timings` only for the developer key.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { world, questions, ask, KEPT, MOST_TABS, MONTH, META } = require('./support/sample-world.cjs');

// ── What a request costs ──────────────────────────────────────────────────────

test('every GET action has a plan, and nothing but a GET action has one', () => {
  const w = world();
  const actions = Object.keys(w.runtime.ctx.getActions_()).sort();
  assert.deepEqual(Object.keys(w.runtime.ctx.readPlans_()).sort(), actions);
  assert.deepEqual(questions(w).map(([action]) => action).sort(), actions, 'this file asks every one of them');
  const plans = w.runtime.ctx.readPlans_();
  assert.deepEqual(actions.filter(action => plans[action].keep).sort(), KEPT.slice().sort().filter(action => action !== 'view_report').concat(['view_report']).sort());
});

test('with nothing cached, every GET opens the spreadsheet once, reads each tab it needs once, and writes nothing: no cell, no tab, no property', () => {
  const w = world();
  w.get('ping');   // the address is known not to be locked
  for (const [action, params] of questions(w)) {
    w.wipe();
    const before = JSON.stringify(w.runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
    const { answer, services } = w.cost(() => w.get(action, params));
    assert.equal(answer.ok === true || answer.error === 'report_missing', true, `${action}: ${JSON.stringify(answer).slice(0, 200)}`);
    assert.deepEqual([services.sheet_write, services.props_write, services.flush, services.lock, services.fetch], [0, 0, 0, 0, 0], action + ' wrote something');
    assert.equal(JSON.stringify(w.runtime.sheets.map(sheet => [sheet.name, sheet.rows])), before, action + ' changed the sheet');
    assert.ok(services.open <= 1, action + ' opened the spreadsheet more than once');
    // Each tab is found once and read once: never a header read, never a second look.
    assert.equal(services.sheet_meta, 0, action + ' asked a tab about itself');
    assert.equal(services.sheet_read, services.tabs.length, `${action} read ${services.sheet_read} times for ${services.tabs.length} tabs`);
    // A tab this book has never made (reports, before a first sync, among them) is looked for and not read.
    assert.ok(services.sheet_lookup <= services.tabs.length + 9, `${action} looked for ${services.sheet_lookup} tabs to read ${services.tabs.length}`);
    // The bell also holds every row of every tab against the rules (sheet-rules.gs), and check_columns looks at every header row.
    assert.ok(services.tabs.length <= (['view_attention', 'check_columns'].includes(action) ? 27 : MOST_TABS), `${action} read ${services.tabs.length} tabs`);
    // One read of the properties (the versions; view_settings asks whether the daily fetch is on), one or two of the cache.
    assert.ok(services.props_read <= 2 && services.cache_read <= 2, `${action}: properties ${services.props_read}, cache ${services.cache_read}`);
    assert.ok(services.cache_write <= 1, action + ' wrote to the cache more than once');
  }
});

test('ping makes no Spreadsheet call at all: one read of the properties and one of the cache', () => {
  const w = world();
  w.get('ping');
  const { answer, services } = w.cost(() => w.get('ping'));
  assert.equal(answer.data.version, '1.14');
  assert.deepEqual([services.sheet, services.props_read, services.props_write, services.cache_read, services.cache_write], [0, 1, 0, 1, 0]);
});

test('a kept answer is given without a single Spreadsheet call; with only the tabs kept it is worked out without one either', () => {
  const w = world();
  w.get('ping');
  for (const [action, params] of questions(w)) {
    w.wipe();
    const first = w.get(action, params);
    // Asked again: the answer itself (or, for one that is never kept, its tabs) comes from the cache.
    const again = w.cost(() => w.get(action, params));
    assert.deepEqual(again.answer, first, action);
    assert.equal(again.services.sheet, 0, `${action} made ${again.services.sheet} Spreadsheet calls with everything cached`);
    assert.deepEqual([again.services.props_write, again.services.cache_write], [0, 0], action);
    assert.ok(again.services.cache_read <= 2 && again.services.props_read <= 2, action);
    // The answer dropped, its tabs still there (what a change to another tab leaves behind).
    w.answers();
    const warm = w.cost(() => w.get(action, params));
    assert.deepEqual(warm.answer, first, action);
    assert.equal(warm.services.sheet, 0, `${action} went to the sheet with its tabs cached`);
  }
});

test('the page of a project is asked for again once a sync has written the reports it is made from', () => {
  const w = world();
  const ask = () => w.get('view_project', { id: w.ids.project });
  w.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: w.ids.current, from_amount: '5', occurred_at: MONTH + '-02T10:00', project_id: w.ids.project });
  const before = ask();
  assert.equal(before.data.figures[0].amount, '5.00');
  w.runtime.ctx.currentCutoff_ = () => '2026-01-01';
  w.runtime.ctx.storeReports_([{ report_key: 'history-lines', period: 'all', generated_at: '2026-01-02T00:00:00.000Z',
    payload: JSON.stringify({ display_currency: 'GBP', cutoff: '2026-01-01', pages: 1, names: ['spent', 'groceries', w.ids.current, w.ids.project], rows: [['2025-12', 0, 1, 2, -1, 3, -1, 700, 1]] }) }]);
  assert.equal(ask().data.figures[0].amount, '12.00');
  w.runtime.cache.puts.length = 0;
  ask();
  assert.equal(w.runtime.cache.puts.length, 0, 'and is kept again');
});

test('the answers that are kept are the screens; a check of the sheet, a search as you type and an export are worked out every time', () => {
  const w = world();
  for (const [action, params] of questions(w)) {
    w.wipe();
    w.runtime.cache.puts.length = 0;
    const answer = w.get(action, params);
    const kept = w.runtime.cache.puts.filter(put => put.key.startsWith('lg:q:')).map(put => put.key);
    if (KEPT.includes(action)) assert.deepEqual(kept.map(key => key.split(':')[2]), [action], action);
    else assert.deepEqual(kept, [], action + (answer.ok ? '' : ' (refused)'));
    for (const put of w.runtime.cache.puts) assert.ok(put.bytes <= 100000 && put.key.length <= 250, put.key);
  }
});

test('a refusal is never kept, and neither is an answer to someone who is not signed in', () => {
  const w = world();
  w.wipe();
  w.runtime.cache.puts.length = 0;
  assert.equal(w.get('view_report', { report_key: 'net-worth' }).error, 'report_missing');
  assert.equal(w.get('view_reconcile', { account_id: 'nobody' }).ok, false);
  assert.equal(w.runtime.anon.get({ action: 'view_home' }).error, 'auth');
  assert.deepEqual(w.runtime.cache.puts.filter(put => put.key.startsWith('lg:q:')), []);
  // And signing in again does not find someone else's answer: the key says nothing about who asked.
  const mine = w.get('view_home', { month: MONTH });
  assert.deepEqual(w.runtime.get({ action: 'view_home', month: MONTH, ip: '198.51.100.7', ua: 'Other' }), mine);
});

// ── The cache itself ──────────────────────────────────────────────────────────

test('a value over 100 KB is kept in pieces and read back whole; one piece lost is the whole value lost', () => {
  const w = world();
  const ctx = w.runtime.ctx;
  const big = { rows: Array.from({ length: 4000 }, (_, i) => ({ n: i, text: 'Caf\u00e9 \u20b9 ' + 'x'.repeat(60), amount: i * 1.01 })) };
  assert.ok(JSON.stringify(big).length > 300000);
  w.runtime.cache.puts.length = 0;
  ctx.cachePutMany_({ 'lg:q:big': big, 'lg:q:small': { ok: true } });
  const pieces = w.runtime.cache.puts.filter(put => put.key.startsWith('lg:q:big:'));
  assert.ok(pieces.length >= 4, 'in ' + pieces.length + ' pieces');
  for (const put of w.runtime.cache.puts) assert.ok(put.bytes <= 100000, `${put.key} is ${put.bytes} bytes`);
  const back = ctx.cacheGetMany_(['lg:q:big', 'lg:q:small', 'lg:q:none']);
  assert.equal(JSON.stringify(back['lg:q:big']), JSON.stringify(big));
  assert.equal(JSON.stringify(back['lg:q:small']), '{"ok":true}');
  assert.equal('lg:q:none' in back, false);
  // A piece that has gone (the cache drops what it likes): the value is not there, and never half there.
  w.runtime.cache.store.delete('lg:q:big:2');
  assert.equal('lg:q:big' in ctx.cacheGetMany_(['lg:q:big']), false);
  // Pieces of an older value under the same key are never joined to a newer one's.
  ctx.cachePutMany_({ 'lg:q:big': big });
  const stale = w.runtime.cache.store.get('lg:q:big:1');
  ctx.cachePutMany_({ 'lg:q:big': { rows: big.rows.slice().reverse() } });
  w.runtime.cache.store.set('lg:q:big:1', stale);
  assert.equal('lg:q:big' in ctx.cacheGetMany_(['lg:q:big']), false);
  // Too big to keep at all: nothing is kept, and nothing fails.
  w.runtime.cache.puts.length = 0;
  ctx.cachePutMany_({ 'lg:q:huge': { text: 'y'.repeat(2000000) } });
  assert.deepEqual(w.runtime.cache.puts, []);
});

test('a tab with dates and numbers comes back from the cache cell for cell', () => {
  const w = world();
  const ctx = w.runtime.ctx;
  const values = [['id', 'rate_on', 'rate', 'note', 'flag'], ['a', new Date(Date.UTC(2026, 11, 1)), 91.4978, 'Caf\u00e9 \u20b9', true], ['b', '', 0, '\u0001d-not-a-date', false], ['c', new Date(Date.UTC(2026, 5, 30, 23)), -0.5, '', '']];
  const flat = rows => JSON.stringify(rows.map(row => row.map(cell => (Object.prototype.toString.call(cell) === '[object Date]' ? 'date:' + cell.getTime() : cell))));
  const stored = JSON.parse(ctx.cacheText_(ctx.tabCacheValue_(values)));
  // The spreadsheet's timezone goes with a tab that holds a date: a date cell is midnight in it.
  assert.equal(stored.z, 'Europe/London');
  const back = ctx.tabFromCache_(stored);
  assert.equal(flat(back), flat(values));
  assert.equal(Object.prototype.toString.call(back[1][1]), '[object Date]');
  assert.equal(ctx.tabCacheValue_([['a'], ['b']]).z, '');
  // A tab that is not there is kept as that, so it is not looked for again; anything else unreadable is not used.
  assert.equal(ctx.tabFromCache_(JSON.parse(ctx.cacheText_(ctx.tabCacheValue_(null)))), null);
  assert.equal(ctx.tabFromCache_({ v: [[1]] }), undefined);
});

test('a cache that cannot be read or written is a read of the sheet: every screen still answers, and the same', () => {
  const w = world();
  const good = ask(w);
  w.wipe();
  w.runtime.cache.fail.read = key => /^lg:[qt]:/.test(key);
  const blind = w.cost(() => ask(w));
  for (let i = 0; i < good.length; i++) assert.deepEqual(blind.answer[i], good[i], good[i][0]);
  w.runtime.cache.fail.read = false;
  w.wipe();
  w.runtime.cache.fail.write = key => /^lg:[qt]:/.test(key);
  const mute = ask(w);
  for (let i = 0; i < good.length; i++) assert.deepEqual(mute[i], good[i], good[i][0]);
  w.runtime.cache.fail.write = false;
  // A piece that is not what was written (cut short) is not used.
  ask(w);
  for (const key of [...w.runtime.cache.store.keys()]) if (/^lg:[qt]:.*:0$/.test(key)) w.runtime.cache.store.set(key, w.runtime.cache.store.get(key).slice(0, 40));
  const cut = ask(w);
  for (let i = 0; i < good.length; i++) assert.deepEqual(cut[i], good[i], good[i][0]);
});

// ── Several questions in one request ──────────────────────────────────────────

test('view_batch answers each question exactly as its own request would, in order, and reads each tab once for all of them', () => {
  const w = world();
  const asked = [{ action: 'view_settings' }, { action: 'view_attention' }, { action: 'view_months' }, { action: 'view_home', month: MONTH }, { action: 'get_options' }, { action: 'view_report', report_key: 'net-worth' }, { action: 'nope' }];
  const alone = asked.map(question => w.get(question.action, question));
  w.wipe();
  const batch = w.cost(() => w.get('view_batch', { q: JSON.stringify(asked) }));
  assert.equal(batch.answer.ok, true);
  const answers = batch.answer.data.answers;
  assert.equal(answers.length, asked.length);
  answers.forEach((answer, i) => {
    const { tabs, ...rest } = answer;
    assert.deepEqual(rest, alone[i], asked[i].action);
    // What it was made from, for the page to hold a change against: only on an answer that is kept.
    assert.equal(Array.isArray(tabs), alone[i].ok === true, asked[i].action);
  });
  assert.deepEqual([answers[5].error, answers[6].error], ['report_missing', 'unknown_action']);
  assert.ok(answers[3].tabs.includes('transactions') && answers[3].tabs.includes('accounts') && !answers[3].tabs.includes('budgets'), answers[3].tabs.join(','));
  // One open, each tab once, nothing written; one read of the cache for everything.
  const s = batch.services;
  assert.deepEqual([s.open, s.sheet_write, s.props_write, s.sheet_meta], [1, 0, 0, 0]);
  assert.equal(s.sheet_read, s.tabs.length);
  assert.equal(new Set(s.tabs).size, s.tabs.length);
  assert.ok(s.cache_read <= 2 && s.cache_write === 1 && s.props_read <= 2);
  // Asked again, all of it comes from the cache.
  const again = w.cost(() => w.get('view_batch', { q: JSON.stringify(asked) }));
  assert.deepEqual(again.answer, batch.answer);
  assert.equal(again.services.sheet, 0);
});

test('view_batch is behind sign-in, takes a list of at most twelve questions, and never a batch inside a batch', () => {
  const w = world();
  assert.equal(w.runtime.anon.get({ action: 'view_batch', q: '[{"action":"view_home"}]' }).error, 'auth');
  assert.equal(w.runtime.post({ action: 'view_batch', q: '[]' }).error, 'unknown_action');
  for (const q of [undefined, '', 'x', '{}', '[]', '[1]', '[{"month":"2026-12"}]', '[{"action":"view_batch","q":"[]"}]', '[{"action":"view_home","token":"x"}]', '[{"action":"view_home","month":7}]',
    JSON.stringify(Array.from({ length: 13 }, () => ({ action: 'view_months' })))]) {
    assert.equal(w.get('view_batch', q === undefined ? {} : { q }).error, 'invalid_request', String(q));
  }
  assert.equal(w.get('view_batch', { q: JSON.stringify(Array.from({ length: 12 }, () => ({ action: 'view_months' }))) }).data.answers.length, 12);
});

// ── Sign-in costs one read ────────────────────────────────────────────────────

test('a request reads the session and the lock in one call to the cache; a wrong sign-in is still counted from the sheet', () => {
  const w = world();
  w.get('view_months');
  const { services } = w.cost(() => w.get('view_months'));
  assert.deepEqual([services.cache_read, services.props_read, services.sheet], [1 + 1, 1, 0]);   // the session with the lock, then the answer with its tabs
  // An address locked by hand in the sheet is refused at the next request, whatever was remembered about it.
  const audit = w.tab('audit_access');
  if (audit) {
    const head = audit.rows[0];
    audit.rows.push(head.map(name => ({ ip: META.ip, is_locked: true, success: false, timestamp: new Date(w.clock.now).toISOString() }[name] ?? '')));
    assert.equal(w.get('view_months').error, 'locked');
    audit.rows.pop();
    assert.equal(w.get('view_months').ok, true);
  }
});

// ── Timings: for the developer key only ───────────────────────────────────────

test('timings are part of a developer read and of nothing the page is sent', () => {
  const KEY = 'k'.repeat(48);
  const w = world();
  w.runtime.props.store.set('LEDGER_DEV_KEY', KEY);
  for (const [action, params] of questions(w)) {
    const answer = w.get(action, params);
    assert.equal(JSON.stringify(answer).includes('"timings"'), false, action);
    assert.equal('bytes' in answer, false, action);
  }
  const batch = w.get('view_batch', { q: '[{"action":"view_home"},{"action":"view_months"}]' });
  assert.equal(JSON.stringify(batch).includes('timings'), false);
  for (const body of [{ action: 'set_budget', subcategory_key: 'rent', amount: '900', month: MONTH }, { action: 'preview_import', account_id: w.ids.current, text: 'Date,Description,Amount\n01/12/2026,X,-1\n' }]) {
    assert.equal(JSON.stringify(w.post(body)).includes('timings'), false, body.action);
  }
  // With the key: how long each part took, by name.
  w.wipe();
  const read = w.runtime.anon.post({ action: 'dev_read', dev_key: KEY, read: 'view_home', params: { month: MONTH } });
  const dev = read.ok === true ? read : w.runtime.anon.get({ action: 'view_home', month: MONTH, dev_key: KEY });
  assert.equal(dev.ok, true, JSON.stringify(dev).slice(0, 200));
  const t = dev.timings;
  assert.ok(t !== undefined && Number.isFinite(t.total_ms) && Number.isFinite(t.sheet_ms) && Array.isArray(t.phases), JSON.stringify(t));
  const names = t.phases.map(phase => phase.phase);
  for (const name of ['versions', 'cache_read', 'open', 'tab:transactions', 'tab:accounts', 'handler:view_home', 'cache_write', 'serialise']) assert.ok(names.includes(name), name + ' is timed: ' + names.join(' '));
  for (const phase of t.phases) assert.ok(Number.isFinite(phase.ms) && phase.ms >= 0 && phase.calls >= 1, phase.phase);
  assert.ok(t.tabs_read >= 8 && Number.isFinite(dev.bytes));
  // A second developer read is the cached one, and says so: no tab was read.
  const again = w.runtime.anon.get({ action: 'view_home', month: MONTH, dev_key: KEY });
  if (again.ok === true) assert.equal(again.timings.tabs_read, 0);
  // Nothing timed is a name, an amount or a key.
  assert.equal(/Corner|Grocer|\d{3}\.\d\d|kkkk/.test(JSON.stringify(t)), false);
});

// Google's cache holds 1,000 entries and then drops the ones that end first (0.78): met on the live app, which
// asked for the PIN 20 minutes into a run of changes.
test('a long run of changes, each followed by a look at every screen, does not sign anyone out', () => {
  const w = world();
  const session = [...w.runtime.cache.store.keys()].find(key => key.startsWith('lg:session:'));
  const asked = questions(w).filter(([action]) => KEPT.includes(action));
  let changes = 0, dropped = 0;
  for (let size = 0; dropped < 2; size = w.runtime.cache.store.size) {
    w.post({ action: 'create_project', name: `Work ${++changes}`, type_key: 'project' });
    for (const [action, params] of asked) assert.notEqual(w.get(action, params).error, 'auth', `signed out after ${changes} changes`);
    if (w.runtime.cache.store.size < size) dropped++;
    assert.ok(changes < 400, 'the cache is never full');
  }
  assert.ok(w.runtime.cache.store.has(session), 'the session outlived what was dropped');
  if (process.env.SHOW) console.log('changes', changes);
});
