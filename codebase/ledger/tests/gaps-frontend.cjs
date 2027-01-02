// Production-readiness fixes (version 0.18), browser side: a draft carries one
// request id until it is saved, no form sends a second change while one is on
// its way, Sync now has no time limit and follows a run whose answer was lost,
// sign-in has one failure, and every file is asked for by version.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test, mock } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionSource } = require('./support/section-source.cjs');
const load = file => import(path.join(ROOT, file));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// ── A draft is saved once ─────────────────────────────────────────────────────

test('a draft gets its request id the first time it is saved and keeps it until it is saved or becomes another entry', async () => {
  const { newRequestId, draftRequestId, endEdit, startConfirm, endConfirm } = await load('app/sections/add.js');
  assert.match(newRequestId(), UUID);
  assert.notEqual(newRequestId(), newRequestId());
  // Where crypto.randomUUID is missing (an older browser, a page not served securely) the id has the same shape.
  const real = globalThis.crypto.randomUUID;
  try {
    Object.defineProperty(globalThis.crypto, 'randomUUID', { value: undefined, configurable: true, writable: true });
    assert.match(newRequestId(), UUID);
  } finally {
    Object.defineProperty(globalThis.crypto, 'randomUUID', { value: real, configurable: true, writable: true });
  }

  const draft = () => ({ amount: '', amount2: '', from: '', to: '', when: '', description: '', payee: '', who: null });
  const add = { sub: 'groceries', kind: 'spending', draft: draft(), touched: { sub: false, from: false, to: false }, requestId: null, editing: null, confirming: null };
  const first = draftRequestId(add);
  assert.match(first, UUID);
  // Save pressed again after a lost answer: the same id goes again.
  assert.equal(draftRequestId(add), first);
  assert.equal(add.requestId, first);
  // Confirming an expected item, and going back from it, are other entries.
  startConfirm(add, { recurring_id: 'r1', subcategory_key: 'rent', amount: '5', from_account_id: 'a', to_account_id: '', occurred_at: '' });
  assert.equal(add.requestId, null);
  const confirming = draftRequestId(add);
  assert.notEqual(confirming, first);
  endConfirm(add);
  assert.equal(add.requestId, null);
  add.editing = { keep: { sub: 'groceries', kind: 'spending', draft: draft() } };
  add.requestId = 'x';
  endEdit(add);
  assert.equal(add.requestId, null);

  const source = sectionSource('add');
  // Sent with the create, cleared only by a success, and dropped when another subcategory is chosen.
  assert.match(source, /const requestId = draftRequestId\(a\);\n  const response = await LedgerAPI\.createTransaction\(\{ \.\.\.body, request_id: requestId \}\);/);
  assert.match(source, /if \(response\.ok === true && a\.requestId === requestId\) a\.requestId = null;/);
  assert.match(source, /if \(a\.sub !== key \|\| a\.kind !== kind\) \{ a\.requestId = null; a\.from = null; \}/);
  assert.equal(source.includes('request_id') && !/updateTransaction\([^)]*request_id/.test(source), true, 'an edit carries no request id');
  assert.match(read('app/core/state.js'), /requestId: null/);
});

test('no form sends a second change while one is on its way, whichever way it is submitted', () => {
  // Every function that sends a change returns at once while another of its screen is unanswered.
  const guarded = {
    'app/sections/add.js': [['async function _save(more = false)', 'if (a.saving) return;']],
    'app/sections/accounts.js': [['async function _save()', 'if (_sending || f === null) return;'], ['async function _close()', 'if (_sending || f === null) return;'], ['async function _saveValuation()', 'if (_sending || v === null) return;'], ['async function _reopen(id)', '_sending']],
    'app/sections/recurring.js': [['async function _save()', '_sending'], ['async function _stop()', '_sending']],
    'app/sections/goals.js': [['async function _save()', '_sending'], ['async function _close(id)', '_sending'], ['async function _delete(id)', '_sending'], ['async function _restore(id)', '_sending']],
    'app/sections/payees.js': [['async function _send(', '_sending'], ['async function _create()', '_sending']],
    'app/sections/transactions.js': [['async function _delete(', '_sending']],
    'app/sections/budget.js': [['async function _set()', 'if (_sending || el(\'budSub\') === null) return;']],
    'app/sections/categories.js': [['async function _seed()', 'if (_sending) return;']],
    'app/sections/settings.js': [['async function _save(key, value)', 'if (_sending) return;'], ['async function _run(call, done)', 'if (_sending) return;']],
    'app/sections/settings-quotes.js': [['async function _send(call, done, failed = null)', 'if (_sending) return;']],
    'app/sections/beneficiaries.js': [['async function _send(', '_sending'], ['async function _create()', '_sending']],
  };
  for (const [file, functions] of Object.entries(guarded)) {
    const source = read(file);
    for (const [name, guard] of functions) {
      const at = source.indexOf(name);
      assert.notEqual(at, -1, `${file}: ${name}`);
      const body = source.slice(at, source.indexOf('\n}\n', at));
      const sends = body.search(/await (LedgerAPI\.|call\()/);
      assert.notEqual(sends, -1, `${file}: ${name} sends nothing`);
      assert.ok(body.indexOf(guard) !== -1 && body.indexOf(guard) < sends, `${file}: ${name} can send while another change is on its way`);
    }
  }
  assert.equal(sectionSource('add').match(/_saveEdit\(/g).length, 2, '_saveEdit is called from _save alone');
  // And no other function in a screen sends a change: each LedgerAPI call that writes is inside one of the above.
  const writes = /LedgerAPI\.(create|update|delete|close|merge|retire|stop|set|seed|install|fetchRatesToday)\w*\(/g;
  for (const file of fs.readdirSync(path.join(ROOT, 'app/sections'))) {
    const source = read('app/sections/' + file);
    for (const match of source.matchAll(writes)) {
      const before = source.slice(0, match.index);
      const owner = before.slice(before.lastIndexOf('\nasync function ')).split('\n')[1] ?? '';
      const inHandler = before.lastIndexOf('\nfunction ') > before.lastIndexOf('\nasync function ');
      // An edit is saved by _saveEdit, which only the guarded _save calls.
      const known = (guarded['app/sections/' + file] ?? []).some(([name]) => owner.startsWith(name)) || (file === 'add.js' && owner.startsWith('async function _saveEdit(body)'));
      // A call written inside the event wiring is passed to a guarded sender (_send, _benSend, _run).
      assert.ok(known || inHandler, `app/sections/${file}: ${match[0]} is sent from ${owner || 'the event wiring'} with no guard`);
    }
  }
});

// ── Sync now ──────────────────────────────────────────────────────────────────

test('Sync now is the one request with no time limit; every other request still gives up', async () => {
  const { LedgerAPI } = await load('app/core/api.js');
  const realFetch = globalThis.fetch;
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const seen = [];
    globalThis.fetch = (url, options) => new Promise((resolve, reject) => {
      seen.push({ url, options });
      options.signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
    globalThis.CONFIG = { SCRIPT_URL: 'https://script.example/exec', IS_LOCAL: true, LOCAL_API_URL: 'http://127.0.0.1:8003' };
    LedgerAPI.onBusy(() => {}, () => {});
    LedgerAPI.setSession({ token: 'tok', expires_at: new Date(Date.now() + 86400000).toISOString() });

    let syncAnswer = null, saveAnswer = null, statusAnswer = null;
    LedgerAPI.localSync().then(answer => { syncAnswer = answer; });
    LedgerAPI.createTransaction({ from_amount: '5' }).then(answer => { saveAnswer = answer; });
    LedgerAPI.localStatus().then(answer => { statusAnswer = answer; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(seen.length, 3);
    assert.equal(seen[0].url, 'http://127.0.0.1:8003/sync');
    assert.equal('noTimeout' in seen[0].options, false, 'the app\u2019s own option is not passed to fetch');
    // An hour goes by.
    mock.timers.tick(60 * 60 * 1000);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(saveAnswer.error, 'request_timeout');
    assert.equal(statusAnswer.error, 'request_timeout');
    assert.equal(syncAnswer, null, 'the sync was given up on');
    assert.equal(seen[0].options.signal.aborted, false);
  } finally {
    mock.timers.reset();
    globalThis.fetch = realFetch;
    delete globalThis.CONFIG;
    LedgerAPI.setSession(null);
  }
});

test('a sync whose answer was lost is followed to its end: what counts as lost, and what the run\u2019s result is', async () => {
  const { syncOutcome, syncAnswerLost, syncRanSince } = await load('app/sections/settings.js');
  // A run that was over before anyone saw it running is known by the job's count of runs.
  assert.deepEqual([syncRanSince(3, 4), syncRanSince(3, 3), syncRanSince(undefined, 4), syncRanSince(3, undefined), syncRanSince(0, 1)], [true, false, false, false, true]);
  assert.match(read('jobs/api/service.py'), /"runs": self\._runs/);
  for (const error of ['connection_error', 'request_timeout', 'offline', 'invalid_response', 'sync_running']) assert.equal(syncAnswerLost({ ok: false, error }), true, error);
  for (const error of ['auth', 'local_unavailable', 'database_unavailable']) assert.equal(syncAnswerLost({ ok: false, error }), false, error);
  assert.equal(syncAnswerLost({ ok: true, data: {} }), false);

  const step = (key, status, text = 'x') => ({ key, name: key, status, text });
  const passed = { running: false, steps: [step('pull', 'done'), step('verify', 'done')], message: 'Sync finished. Every step succeeded.' };
  assert.deepEqual(syncOutcome(passed), { steps: passed.steps, passed: true, message: 'Sync finished. Every step succeeded.' });
  const stopped = { running: false, steps: [step('pull', 'done'), step('verify', 'failed'), step('rates', 'not_run')], message: 'Sync stopped at Verify. Nothing after it was run.' };
  assert.deepEqual([syncOutcome(stopped).passed, syncOutcome(stopped).message], [false, 'Sync stopped at Verify. Nothing after it was run.']);
  // Nothing readable is never reported as a success.
  assert.deepEqual(syncOutcome({}), { steps: [], passed: false, message: 'The sync has stopped. Its steps are below.' });
  assert.equal(syncOutcome(null).passed, false);

  const source = sectionSource('settings');
  // Followed while the job says it is running, with no limit of its own; the page opened mid-run follows too.
  assert.match(source, /if \(readable && status\.data\.sync\.running === true\) \{ _syncFollow\(\); return; \}/);
  assert.match(source, /if \(response\.data\.sync\.running === true && !now\.running\) \{ _syncPaint\(\); _syncFollow\(\); return; \}/);
  assert.match(source, /if \(progress\.data\.sync\.running === true\) \{[\s\S]*?continue;\n        \}\n        _syncEnd\(syncOutcome\(progress\.data\.sync\)\);/);
  assert.equal(/POST_TIMEOUT_MS|120000/.test(source), false);
});

// ── Sign-in ───────────────────────────────────────────────────────────────────

test('the sign-in screen knows one failure: the old code for a wrong authenticator code is gone everywhere', () => {
  const files = ['_shared/auth.js', 'app/core/auth.js', 'app/core/api.js', 'api/app-auth.gs', 'api/app-router.gs', 'jobs/sheets/backend.py'];
  for (const file of files) assert.equal(read(file).includes('totp_invalid'), false, file);
  const auth = read('_shared/auth.js');
  assert.match(auth, /if \(res\.error === 'auth'\) \{ el\('pinInput'\)\.value = ''; el\('pinInput'\)\.focus\(\); \}/);
  assert.match(auth, /el\('totpInput'\)\.value = '';\s+\/\/ a code is used once/);
  assert.match(auth, /pinError\(res\.message \?\? 'Sign-in failed\. Try again\.'\);/, 'the sentence shown is the server\u2019s');
});

// ── Every file by version ─────────────────────────────────────────────────────

function page() {
  const html = read('app/index.html');
  const script = html.slice(html.indexOf('var LEDGER_VERSION'), html.indexOf('</script>', html.indexOf('var LEDGER_VERSION')));
  const written = [];
  const context = { document: { baseURI: 'https://example.github.io/meridian-fulcrum/codebase/ledger/app/', write: text => written.push(text) }, URL, encodeURIComponent, JSON };
  vm.runInNewContext(script, context);
  return { html, context, written: written.join('') };
}

test('one version in index.html names every stylesheet, config.js and every module, and it is the backend\u2019s version', () => {
  const { html, context, written } = page();
  const backend = /const APP_VERSION\s*=\s*'([^']+)'/.exec(read('api/app-config.gs'))[1];
  assert.equal(context.LEDGER_VERSION, backend);
  assert.equal(html.match(/LEDGER_VERSION = '\d/g).length, 1, 'the version is written once');
  // The page asks for itself afresh and loads again when a newer version is out, at most once per version.
  assert.match(html, /fetch\(location\.pathname, \{ cache: 'no-store' \}\)/);
  assert.match(html, /if \(found === null \|\| found\[1\] === LEDGER_VERSION\) return;\n\s+if \(sessionStorage\.getItem\('lg_page_version'\) === found\[1\]\) return;\n\s+var reload = function \(\) \{\n\s+sessionStorage\.setItem\('lg_page_version', found\[1\]\);\n\s+location\.reload\(\);\n\s+\};/);
  // By itself only while nobody is signed in and nothing is typed; otherwise the banner's Reload button does it (version 0.23).
  assert.match(html, /if \(sessionStorage\.getItem\('lg_session'\) === null && !typed\) \{ reload\(\); return; \}\n\s+document\.getElementById\('versionReload'\)\.addEventListener\('click', reload\);\n\s+document\.getElementById\('versionBanner'\)\.classList\.remove\('hidden'\);/);

  // Every module file is listed, and nothing else: a new file cannot be forgotten.
  const files = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? files(dir + '/' + entry.name) : entry.name.endsWith('.js') ? [dir + '/' + entry.name] : []));
  const expected = files('app').filter(file => file !== 'app/config.js' && file !== 'app/sw.js').map(file => file.slice(4)).concat(files('_shared').map(file => '../' + file));
  assert.deepEqual(Array.from(context.LEDGER_MODULES).sort(), expected.sort());

  // The import map sends each module, wherever it is imported from, to its versioned address.
  const map = JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(written)[1]).imports;
  const base = 'https://example.github.io/meridian-fulcrum/codebase/ledger/';
  assert.equal(Object.keys(map).length, expected.length);
  assert.equal(map[base + 'app/main.js'], base + 'app/main.js?v=' + backend);
  assert.equal(map[base + 'app/sections/add.js'], base + 'app/sections/add.js?v=' + backend);
  assert.equal(map[base + '_shared/auth.js'], base + '_shared/auth.js?v=' + backend);
  for (const [from, to] of Object.entries(map)) assert.equal(to, from + '?v=' + backend);
  // Every import in the app is a relative path to one of those files, so the map covers it.
  for (const file of expected) {
    const at = path.join(ROOT, 'app', file);
    const source = fs.readFileSync(at, 'utf8');
    assert.equal(/\bimport\s*\(/.test(source), false, `${file} imports at run time, which the list cannot check`);
    for (const match of source.matchAll(/^(?:import|export)\b[^'\n]*\bfrom\s+'([^']+)'/gm)) {
      assert.match(match[1], /^\.\.?\//, `${file} imports ${match[1]}`);
      const target = path.relative(path.join(ROOT, 'app'), path.resolve(path.dirname(at), match[1])).split(path.sep).join('/');
      assert.ok(context.LEDGER_MODULES.includes(target), `${file} imports ${match[1]}, which the page does not list`);
    }
  }

  // The stylesheets and config.js carry the version; main.js is imported, so the map applies to it.
  assert.ok(written.includes(`<link rel="stylesheet" href="../_shared/style-tokens.css?v=${backend}">`));
  assert.ok(written.includes(`<link rel="stylesheet" href="style/ledger.css?v=${backend}">`));
  assert.match(html, /document\.write\('<script src="config\.js\?v=' \+ encodeURIComponent\(LEDGER_VERSION\) \+ '" onerror="window\.__configMissing=true"><\\\/script>'\);/);
  assert.match(html, /<script type="module">import '\.\/main\.js';<\/script>/);
  // Nothing of the app is asked for without it.
  assert.equal(/<link rel="stylesheet" href="(\.\.\/_shared|style)\/[^"']*\.css"/.test(html), false);
  assert.equal(/<script[^>]*\ssrc="(main|config)\.js"/.test(html), false);
  // The import map is written before the first module, in the head.
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('<script type="module">') && html.indexOf('type="importmap"') < html.indexOf('</head>'));
});
