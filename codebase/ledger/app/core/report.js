// What went wrong in the app, told to the server so the owner finds out
// (Settings → App problems). Three ways in: an error nothing caught (`error`
// on the window), a promise nobody handled (`unhandledrejection`), and
// `report(error, context)`, called where the app catches a failure itself (a
// screen that could not be drawn in core/paint.js, an answer that could not be
// read in core/api.js).
//
// A report says what broke in the code and where: a short message, a few
// lines of stack, the app's version, the section, the request in hand, the
// window's size, online or not, the kind of device, the time. It never
// carries an amount, a name, a description, an account, a token, a PIN, a
// request or an answer: `scrub` takes out everything that could be one, and
// the server scrubs it again.
//
// Reports wait in memory only (never on the device), at most QUEUE_MAX of
// them, until someone is signed in and online. The same error is reported
// once, and a session sends at most SESSION_MAX: a screen that fails on every
// draw cannot fill the sheet. Nothing here throws, shows anything or is waited for.
import { state } from './state.js';

export const MESSAGE_MAX = 200;
export const STACK_MAX = 1200;
const STACK_LINES = 6;
export const QUEUE_MAX = 20;
export const SESSION_MAX = 10;
const KINDS = ['error', 'rejection', 'render', 'api'];
// A name from the code, the only thing kept from inside quotes.
const NAME = /^[a-z_$][\w$.]{0,40}$/;

// Text with everything that could be somebody's data taken out: what is in
// quotes unless it is a name from the code, an address, an id, an address
// bar's query, a long run of letters and digits (a token), and any number of
// two digits or more, or with a decimal (an amount, an account number). A place in one of the
// app's files (home.js:120:14) is kept, and so is a name from the code in
// single quotes (reading 'rows').
export function scrub(value, max = MESSAGE_MAX) {
  let text = '';
  try { text = typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value); } catch (_) { text = ''; }
  return text
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, ' ')
    // Whatever is in double quotes or backticks goes: a browser quotes the text it could not read that way.
    .replace(/"[^"\n]*"|`[^`\n]*`|\u201C[^\u201D\n]*\u201D/g, whole => whole[0] + '[text]' + whole[whole.length - 1])
    // In single quotes a name from the code is kept (reading 'rows') and nothing else, from the first
    // quote on a line to the last: a name with an apostrophe in it cannot leave its second half behind.
    .replace(/['\u2018][^\n]*['\u2019]/g, span => {
      const pairs = span.match(/['\u2018][^'\u2018\u2019\n]*['\u2019]/g) ?? [];
      const rest = span.replace(/['\u2018][^'\u2018\u2019\n]*['\u2019]/g, '');
      const named = pairs.length > 0 && !rest.includes("'") && !rest.includes('\u2019') && pairs.every(pair => NAME.test(pair.slice(1, -1)));
      return named ? span : span[0] + '[text]' + span[span.length - 1];
    })
    .replace(/[^\s@<>()"']+@[^\s@<>()"']+/g, '[email]')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[id]')
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^/\s)]+/gi, '')
    .replace(/[?#][^\s):'"]*/g, '')
    .replace(/[A-Za-z0-9_-]{16,}/g, run => (run.length >= 24 || (/\d/.test(run) && /[A-Za-z]/.test(run)) ? '[long]' : run))
    .replace(/(\.m?js):(\d{1,6}):(\d{1,6})|\d+(?:[.,]\d+)*/g, (whole, file) => (file || whole.length === 1 ? whole : '[n]'))
    .trim()
    .slice(0, max);
}

// The first lines of a stack, without the site's address, scrubbed.
export function scrubStack(stack) {
  if (typeof stack !== 'string') return '';
  const lines = stack.split('\n').map(line => line.trim()).filter(line => line !== '').slice(0, STACK_LINES)
    .map(line => line.replace(/[a-z][a-z0-9+.-]*:\/\/[^/\s)]+/gi, ''));
  return scrub(lines.join('\n'), STACK_MAX);
}

// The kind of device and browser, in two words: never the whole user agent.
export function coarseAgent(ua) {
  const text = typeof ua === 'string' ? ua : '';
  const device = /iPhone/.test(text) ? 'iPhone' : /iPad/.test(text) ? 'iPad' : /Android/.test(text) ? 'Android'
    : /Macintosh|Mac OS X/.test(text) ? 'Mac' : /Windows/.test(text) ? 'Windows' : /Linux|CrOS/.test(text) ? 'Linux' : 'Other';
  const browser = /Edg(e|A|iOS)?\//.test(text) ? 'Edge' : /Firefox\/|FxiOS\//.test(text) ? 'Firefox' : /Chrome\/|CriOS\//.test(text) ? 'Chrome'
    : /Safari\//.test(text) ? 'Safari' : 'Other';
  return device + ' ' + browser;
}

const _name = (value, pattern) => (typeof value === 'string' && pattern.test(value) ? value : '');

// One report, from whatever was thrown. Pure: `env` is what the page knows.
export function buildReport(error, context = {}, env = {}) {
  const isError = error !== null && typeof error === 'object';
  let name = '', said = '', stack = '';
  try {
    name = isError && typeof error.name === 'string' ? error.name : '';
    said = isError ? (typeof error.message === 'string' ? error.message : '') : typeof error === 'string' ? error : '';
    stack = isError && typeof error.stack === 'string' ? error.stack : '';
  } catch (_) { /* a thrown thing that cannot be read says nothing */ }
  const message = scrub((name !== '' && !said.startsWith(name) ? name + ': ' : '') + said) || 'Unknown error';
  return {
    message,
    stack: scrubStack(stack),
    version: _name(env.version, /^[0-9]{1,3}(\.[0-9]{1,3}){0,2}$/),
    section: _name(context.section ?? env.section, /^[a-z][a-z_-]{0,29}$/),
    during: _name(context.during, /^[a-z][a-z_]{0,39}$/),
    kind: KINDS.includes(context.kind) ? context.kind : 'error',
    viewport: Number.isInteger(env.width) && Number.isInteger(env.height) ? `${env.width}x${env.height}` : '',
    online: env.online !== false,
    agent: coarseAgent(env.ua),
    occurred_at: new Date(Number.isFinite(env.now) ? env.now : Date.now()).toISOString(),
  };
}

// What makes two reports the same error.
export const signature = entry => [entry.kind, entry.section, entry.during, entry.message, entry.stack.split('\n')[1] ?? ''].join('|');

let _queue = [];
let _seen = new Set();
let _sent = 0;
let _send = null;
let _flushing = false;

function _env() {
  const g = globalThis;
  return { version: g.LEDGER_VERSION, section: state.section, width: g.innerWidth, height: g.innerHeight, online: g.navigator?.onLine, ua: g.navigator?.userAgent, now: Date.now() };
}

const _ready = () => _send !== null && state.locked !== true && globalThis.navigator?.onLine !== false;

// Notes an error. Never throws, shows nothing, and is not waited for.
export function report(error, context = {}) {
  try {
    const entry = buildReport(error, context === null || typeof context !== 'object' ? {} : context, _env());
    const mark = signature(entry);
    if (_seen.has(mark) || _sent >= SESSION_MAX || _queue.length >= QUEUE_MAX) return;
    _seen.add(mark);
    _queue.push(entry);
    flushReports();
  } catch (_) { /* reporting a failure never becomes one */ }
}

// Sends what is waiting, one at a time, while someone is signed in and
// online. A report the server could not be given stays for the next time.
export async function flushReports() {
  if (_flushing || !_ready()) return;
  _flushing = true;
  try {
    while (_queue.length > 0 && _ready()) {
      // This session has said enough: the rest is dropped.
      if (_sent >= SESSION_MAX) { _queue = []; break; }
      const entry = _queue[0];
      let response = null;
      try { response = await _send(entry); } catch (_) { response = null; }
      // Refused by the server as unreadable: it will be refused again, so it goes.
      const gone = response !== null && typeof response === 'object' && (response.ok === true || response.error === 'client_error_invalid' || response.error === 'unknown_action');
      if (!gone) break;
      _queue.shift();
      _sent++;
    }
  } catch (_) { /* never a failure of its own */ } finally {
    _flushing = false;
  }
}

// main.js: how a report is sent (core/api.js), and when to try again.
export function initReporting(send) {
  _send = typeof send === 'function' ? send : null;
  const g = globalThis;
  if (typeof g.addEventListener !== 'function') return;
  g.addEventListener('error', e => { if (e !== null && typeof e === 'object' && (e.error !== undefined && e.error !== null || (typeof e.message === 'string' && e.message !== ''))) report(e.error ?? e.message, { kind: 'error' }); });
  g.addEventListener('unhandledrejection', e => report(e?.reason, { kind: 'rejection' }));
  g.addEventListener('online', () => { flushReports(); });
  // Someone has just signed in (or a change was saved): once the app has unlocked itself, what waited goes.
  g.document?.addEventListener?.('lg:reload', () => { setTimeout(flushReports, 0); });
}

// For the tests: what is waiting, and a clean start.
export const waitingReports = () => _queue.slice();
export function resetReporting() { _queue = []; _seen = new Set(); _sent = 0; _send = null; _flushing = false; }
