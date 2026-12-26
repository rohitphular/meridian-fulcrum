// Review round 5, speed, server side (0.52): a change, and a sign-in, may carry
// `then`, the questions the page would ask the moment it is answered. They are
// answered in the same request, after the change has been written, each
// exactly as a GET sent next would have been.
// Everything here is invented.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { world, MONTH } = require('./support/sample-world.cjs');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const source = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const META = { ip: '203.0.113.9', ua: 'Test' };
const THEN = [{ action: 'view_settings' }, { action: 'view_attention' }, { action: 'view_months' }, { action: 'get_options' }, { action: 'view_budget', month: MONTH }, { action: 'view_home', month: MONTH }];
// A change sent with what to answer after it, as the page sends it: the questions in the address.
const change = (w, body, then) => { w.clock.now += 1000; return w.runtime.post(body, { then: typeof then === 'string' ? then : JSON.stringify(then) }); };
const plain = value => JSON.parse(JSON.stringify(value));

test('a change answers the questions sent with it, after it has written: each is what a GET sent next is told, with the tabs it was made from', () => {
  const w = world();
  const before = plain(w.runtime.get({ action: 'view_budget', month: MONTH }));
  const answer = plain(change(w, { action: 'set_budget', subcategory_key: 'rent', amount: '950', month: MONTH }, THEN));
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.changed, ['budgets']);
  assert.equal(answer.then.length, THEN.length);
  // Answered from what the POST left in the cache: the same questions, asked now, open no tab.
  w.runtime.services.reset();
  const asked = THEN.map(question => plain(w.runtime.get(question)));
  assert.equal(w.runtime.services.read().sheet, 0, 'the answers were kept by the change');
  THEN.forEach((question, at) => {
    assert.equal(answer.then[at].ok, true, question.action);
    assert.deepEqual(answer.then[at].data, asked[at].data, question.action);
    assert.ok(Array.isArray(answer.then[at].tabs) && answer.then[at].tabs.length > 0, question.action + ' says what it was made from');
  });
  // And it is the book after the change, not before it.
  assert.notDeepEqual(answer.then[4].data, before.data);
  assert.ok(JSON.stringify(answer.then[4].data).includes('950'));
  // With the cache emptied, the sheet says the same.
  w.wipe();
  assert.deepEqual(plain(w.runtime.get(THEN[4])).data, answer.then[4].data);
});

test('only a change that was saved is followed; a list that cannot be read, is too long or asks for more than a screen leaves the change as it was', () => {
  const w = world();
  // Refused: nothing written, nothing answered besides.
  const refused = plain(change(w, { action: 'set_budget', subcategory_key: 'rent', amount: 'lots', month: MONTH }, THEN));
  assert.deepEqual([refused.ok, refused.error, 'then' in refused], [false, 'budget_amount_invalid', false]);
  const cases = {
    'not JSON': '{nope',
    'not a list': { action: 'view_home' },
    'empty': [],
    'thirteen questions': Array.from({ length: 13 }, () => ({ action: 'view_months' })),
    'a file': [{ action: 'export_transactions', scope: 'all' }],
    'a check': [{ action: 'check_balances' }],
    'a batch': [{ action: 'view_batch', q: '[]' }],
    'a session field': [{ action: 'view_home', token: 'x' }],
    'a value that is not text': [{ action: 'view_home', month: 202612 }],
  };
  let amount = 100;
  for (const [label, then] of Object.entries(cases)) {
    const answer = plain(change(w, { action: 'set_budget', subcategory_key: 'rent', amount: String(++amount), month: MONTH }, then));
    assert.deepEqual([answer.ok, 'then' in answer, answer.changed], [true, false, ['budgets']], label);
  }
  // An action the server does not know is answered for itself alone; the others are still answered.
  const mixed = plain(change(w, { action: 'set_budget', subcategory_key: 'rent', amount: '300', month: MONTH }, [{ action: 'view_nothing' }, { action: 'view_months' }]));
  assert.deepEqual(mixed.then.map(one => [one.ok, one.error ?? '']), [[false, 'unknown_action'], [true, '']]);
  assert.equal(typeof mixed.then[0].message, 'string');
  // A change sent with no list is answered as it always was.
  w.clock.now += 1000;
  assert.equal('then' in plain(w.runtime.post({ action: 'set_budget', subcategory_key: 'rent', amount: '301', month: MONTH })), false);
});

test('a preview and a problem report are not followed; a read that follows writes nothing and never holds the lock', () => {
  const w = world();
  const preview = plain(change(w, { action: 'preview_bulk', rows: [], change: 'category' }, THEN));
  assert.equal('then' in preview, false);
  const logged = plain(change(w, { action: 'log_client_error', message: 'x', kind: 'error' }, THEN));
  assert.equal('then' in logged, false);
  // The router: the lock is released before the questions are answered, and they run as a read of their own.
  const router = source('api/app-router.gs');
  assert.match(router, /return json\(withMessage_\(thenAnswered_\(lockedResult_\(fn, changesData\), then\)\)\);/);
  assert.match(router, /if \(body\.action === 'verify'\) return underLock_\(function\(\) \{ return verify_\(body, meta\); \}, false, then\);/);
  assert.match(router, /if \(logger !== null\) return underLock_\(function\(\) \{ return logger\(body\); \}, false\);/);
  const read = source('api/app-read.gs');
  assert.match(read, /function thenAnswered_\(result, then\) \{\n  if \(result === null \|\| typeof result !== 'object' \|\| result\.ok !== true \|\| !batchReadable_\(then\)\) return result;/);
  assert.match(read, /newExecution_\('read'\);\n    result\.then = batchAnswers_\(then\);/);
  // (The test runtime itself fails any request in which a read writes a tab, or a change leaves a version where it was.)
});

test('a sign-in answers the first screen\u2019s questions with the session; one that failed answers nothing more', () => {
  const w = world();
  const first = [{ action: 'view_settings' }, { action: 'view_attention' }, { action: 'view_months' }, { action: 'view_home' }, { action: 'get_options' }];
  const signedIn = plain(w.runtime.ctx.thenAnswered_({ ok: true, data: { token: 't' } }, first));
  assert.deepEqual(signedIn.then.map(one => one.ok), [true, true, true, true, true]);
  assert.deepEqual(signedIn.then[3].data, plain(w.runtime.get({ action: 'view_home' })).data);
  const failed = w.runtime.ctx.thenAnswered_({ ok: false, error: 'auth' }, first);
  assert.equal('then' in failed, false);
  // The real sign-in, refused (no PIN is set up in this book): the list is not looked at.
  const answer = plain(w.runtime.anon.post({ action: 'verify', pin: '0000', totp: '000000', ...META }, { then: JSON.stringify(first) }));
  assert.deepEqual([answer.ok, 'then' in answer], [false, false]);
});

test('Home of a book with no account offers the one thing that can be done: a new account, not a transaction that no account could take', () => {
  const runtime = gasRuntime({ clock: { now: Date.parse('2026-12-15T12:00:00Z') } });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const empty = plain(runtime.get({ action: 'view_home' })).data.bar;
  assert.deepEqual([empty.show, empty.add_label, empty.add_section], [false, 'New account', 'accounts']);
  assert.equal(empty.empty_text, 'There is no account yet. Add your first account, then record what comes in and goes out.');
  // With an account, the month's own sentence and the form of a transaction, as before.
  const w = world();
  const bar = plain(w.runtime.get({ action: 'view_home', month: '2026-01' })).data.bar;
  assert.deepEqual([bar.add_label, bar.add_section], ['New transaction', 'add']);
  assert.match(bar.empty_text, /^Nothing recorded in January 2026 yet\./);
  // The page opens what the server names.
  const home = source('app/sections/home.js');
  assert.ok(home.includes("data: typeof bar.add_section === 'string' ? { go: bar.add_section } : {}"));
  assert.ok(home.includes("detail: { section: b.dataset.go || 'add' }"));
});
