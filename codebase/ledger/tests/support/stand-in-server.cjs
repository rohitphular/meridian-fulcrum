// A stand-in for the whole of Ledger on this computer: the page from this
// repository and, behind it, the real api/*.gs files running on the test
// runtime (gas-runtime.cjs) over an invented sheet (stand-in-seed.cjs). Nothing
// real is involved: no Apps Script, no Google Sheet, no credential.
//
//   make ledger-stand-in            → http://127.0.0.1:8002/codebase/ledger/app/
//   node stand-in-server.cjs 9000   → the same on another port
//   make ledger-stand-in SEED=empty → an empty book: the lists and rates, no account
//                                     (stand-in-seed-empty.cjs), to try a first import on
//
// It listens on 127.0.0.1 only. It answers three things:
//   /exec                          the backend (GET and POST, as Apps Script's /exec)
//   /codebase/ledger/app/config.js a config for this page, in place of the real file
//   /codebase/ledger/app/**        the page's own files, as they are in the repository
//   /codebase/ledger/_shared/**    (and nothing else of the repository)
//
// The page only talks to a backend whose address starts with https://. So the
// config served here names one that does not exist (STAND_IN_URL) and sends
// every request for it to /exec on this server instead. That is the only thing
// that differs from the page as it is published; app/config.js is not touched.
//
// Sign-in is this file's own: PIN and CODE below open it and nothing else
// does. They are not secrets and work nowhere but here.
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { gasRuntime } = require('./gas-runtime.cjs');
const seedSample = require('./stand-in-seed.cjs');
const seedEmpty = require('./stand-in-seed-empty.cjs');

// The sheets the stand-in can start with, by the name SEED= gives.
const SEEDS = { sample: seedSample, empty: seedEmpty };

const LEDGER = path.resolve(__dirname, '../..');
const PAGE_PATH = '/codebase/ledger/app/';
const SERVED = ['app', '_shared'];
const STAND_IN_URL = 'https://ledger-stand-in.invalid/exec';
const { JOB_SECRET } = require('./older.cjs');
const PIN = '1234';
const CODE = '123456';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

// What the page is given as config.js. Not local: the job behind Sync now
// (127.0.0.1:8003) is never called from here.
const configFile = () => `// Served by tests/support/stand-in-server.cjs in place of app/config.js.
window.CONFIG = { SCRIPT_URL: ${JSON.stringify(STAND_IN_URL)}, IS_LOCAL: false, LOCAL_API_URL: '' };
(() => {
  const real = window.fetch.bind(window);
  const base = window.CONFIG.SCRIPT_URL;
  window.fetch = (input, init) => (typeof input === 'string' && input.startsWith(base) ? real(location.origin + '/exec' + input.slice(base.length), init) : real(input, init));
})();
`;

// Starts the stand-in. `port` 0 takes any free port. `clock` ({ now }) fixes
// the backend's "today". Answers { url, pageUrl, runtime, ids, calls, serve, close }:
//   calls — every question the backend was asked, in order: { method, action, body, services } (a sign-in's
//           body is not kept). The questions of one view_batch request are each listed, with `batch`: the
//           number of that request in `requests`. `services` is what the request cost (gas-runtime.cjs).
//   requests — every request as it arrived: { method, action, services }
//   serve — what the next answers are changed by, for a test:
//           serve.version: the LEDGER_VERSION a request that asks for the page
//           afresh (cache: 'no-store') is told, so the page finds "a newer version"
//           serve.down: true drops every connection unanswered, as a network that has gone does
//           serve.delay: how long (ms) the backend takes to answer, as the real one takes seconds
//           serve.chaos: (method, action) => what goes wrong with that request to the backend, or null for an
//           honest answer (0.51). 'drop': the connection is cut before the backend sees it. 'lost': the
//           backend does what was asked and its answer breaks off as it starts. 'cut': it does it and half the answer
//           arrives. 'html': Google's own page comes back instead (a 200, nothing done). 'error': a 500, nothing done.
function startStandIn({ port = 0, clock = null, seed = seedSample, quiet = true } = {}) {
  // (A factory reset asks for the PIN again, and the backend itself checks it.)
  const runtime = gasRuntime({ clock, properties: { MERIDIAN_FULCRUM_PIN: PIN, LEDGER_JOB_SECRET: JOB_SECRET } });
  const ids = seed(runtime);
  const calls = [];
  const requests = [];
  const serve = { version: null, down: false, delay: 0, chaos: null };
  // A sign-in here is a real session of the backend, so Lock now really ends it.
  const signedIn = () => ({ ok: true, data: runtime.ctx.createSession_() });

  // Runs one request against the backend and notes what it cost.
  function counted(entries, request, run) {
    runtime.services.reset();
    const answer = run();
    request.services = runtime.services.read();
    entries.forEach(entry => { entry.services = request.services; });
    return answer;
  }

  function backend(method, url, text) {
    if (method === 'POST') {
      const body = JSON.parse(text);
      let then = null;
      try { then = JSON.parse(url.searchParams.get('then')); } catch (_) { then = null; }
      // `then`: the questions the change was asked to answer besides itself (0.52), or null.
      const entry = { method, action: body.action, body: body.action === 'verify' ? null : body, then };
      const request = { method, action: body.action };
      calls.push(entry);
      requests.push(request);
      // As the backend's own sign-in does (0.52), the first screen's questions are answered with the session.
      if (body.action === 'verify') return body.pin === PIN && body.totp === CODE ? counted([entry], request, () => runtime.ctx.thenAnswered_(signedIn(), then)) : { ok: false, error: 'auth', message: 'That PIN or code is not right.' };
      return counted([entry], request, () => runtime.anon.post(body, { then: url.searchParams.get('then') ?? undefined }));
    }
    const params = Object.fromEntries(url.searchParams);
    const request = { method, action: params.action };
    requests.push(request);
    let questions = null;
    if (params.action === 'view_batch') { try { questions = JSON.parse(params.q); } catch (_) { questions = null; } }
    const entries = Array.isArray(questions)
      ? questions.map(question => ({ method, action: question?.action, body: question, batch: requests.length - 1 }))
      : [{ method, action: params.action, body: params }];
    calls.push(...entries);
    return counted(entries, request, () => runtime.anon.get(params));
  }

  function file(url, request) {
    if (url.pathname === PAGE_PATH + 'config.js') return { type: TYPES['.js'], body: configFile() };
    const relative = decodeURIComponent(url.pathname).slice('/codebase/ledger/'.length);
    const target = path.resolve(LEDGER, relative.endsWith('/') || relative === '' ? relative + 'index.html' : relative);
    // Only the two folders the page is made of: nothing else of the repository is handed out.
    if (!SERVED.some(folder => target.startsWith(path.join(LEDGER, folder) + path.sep)) || !fs.existsSync(target) || !fs.statSync(target).isFile()) return null;
    let body = fs.readFileSync(target);
    if (serve.version !== null && target === path.join(LEDGER, 'app/index.html') && request.headers.pragma === 'no-cache') {
      body = body.toString('utf8').replace(/var LEDGER_VERSION = '[^']+'/, `var LEDGER_VERSION = '${serve.version}'`);
    }
    return { type: TYPES[path.extname(target)] ?? 'application/octet-stream', body };
  }

  const server = http.createServer((request, response) => {
    if (serve.down) { request.socket.destroy(); return; }
    const url = new URL(request.url, 'http://127.0.0.1');
    let text = '';
    request.on('data', chunk => { text += chunk; });
    request.on('end', () => {
      const send = (status, type, body, extra = {}) => { response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache', ...extra }); response.end(body); };
      if (url.pathname === '/exec') {
        let wrong = null;
        if (typeof serve.chaos === 'function') {
          let action = url.searchParams.get('action');
          if (request.method === 'POST') { try { action = JSON.parse(text).action; } catch (_) { action = null; } }
          wrong = serve.chaos(request.method, action) ?? null;
        }
        if (wrong === 'drop') { request.socket.destroy(); return; }
        if (wrong === 'html') { send(200, 'text/html; charset=utf-8', '<!DOCTYPE html><html><head><title>Error</title></head><body><p>Sorry, unable to open the file at this time.</p></body></html>'); return; }
        if (wrong === 'error') { send(500, 'text/html; charset=utf-8', '<html><body>Internal error</body></html>'); return; }
        let answer;
        try { answer = backend(request.method, url, text); }
        catch (error) { answer = { ok: false, error: 'stand_in_crash', message: String(error) }; }
        if (!quiet) console.log(`${request.method} ${calls.at(-1)?.action ?? '?'} → ${answer.ok ? 'ok' : answer.error}`);
        // The answer starts and never ends. (A connection cut before any answer is one a browser may quietly
        // send again by itself, so the backend would be asked more than once; this way it is asked exactly once.)
        if (wrong === 'lost') { response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': 4096 }); response.write('{"ok":'); setTimeout(() => request.socket.destroy(), 50); return; }
        const reply = () => send(200, 'application/json', wrong === 'cut' ? JSON.stringify(answer).slice(0, Math.ceil(JSON.stringify(answer).length / 2)) : JSON.stringify(answer));
        if (serve.delay > 0) setTimeout(reply, serve.delay); else reply();
        return;
      }
      if (url.pathname === '/') { send(302, 'text/plain', '', { Location: PAGE_PATH }); return; }
      if (request.method !== 'GET' || !url.pathname.startsWith('/codebase/ledger/')) { send(404, 'text/plain', 'Not found'); return; }
      const found = file(url, request);
      if (found === null) send(404, 'text/plain', 'Not found'); else send(200, found.type, found.body);
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${server.address().port}`;
      const close = () => new Promise(done => { server.closeAllConnections(); server.close(() => done()); });
      resolve({ url, pageUrl: url + PAGE_PATH, runtime, ids, calls, requests, serve, close });
    });
  });
}

module.exports = { startStandIn, PIN, CODE, STAND_IN_URL, PAGE_PATH, SEEDS };

if (require.main === module) {
  // Its arguments, in any order: a port (a number) and the sheet to start with (sample, empty).
  const args = process.argv.slice(2).filter(arg => arg !== '');
  const port = Number(args.find(arg => /^\d+$/.test(arg)) ?? process.env.LEDGER_STAND_IN_PORT ?? 8002);
  const seedName = args.find(arg => !/^\d+$/.test(arg)) ?? process.env.LEDGER_STAND_IN_SEED ?? 'sample';
  if (!Object.prototype.hasOwnProperty.call(SEEDS, seedName)) { console.error(`No sheet is called "${seedName}". SEED is one of: ${Object.keys(SEEDS).join(', ')}.`); process.exit(1); }
  startStandIn({ port, seed: SEEDS[seedName], quiet: false }).then(standIn => {
    console.log(`Ledger stand-in (${seedName === 'empty' ? 'an empty book' : 'invented data'}, nothing real) → ${standIn.pageUrl}`);
    console.log(`Unlock with PIN ${PIN} and code ${CODE}. Ctrl-C stops it; every start is a fresh sheet.`);
  }, error => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Stop what is on it, or give another: make ledger-stand-in PORT=9000` : String(error));
    process.exit(1);
  });
}
