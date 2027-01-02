// A real Chrome, driven over the Chrome DevTools Protocol with nothing but
// Node's own modules (the global WebSocket and child_process): no Playwright,
// no Puppeteer, nothing to install.
//
// launch() starts a headless Chrome on a temporary profile and answers a
// browser; browser.newPage() opens a tab and answers a page with the few
// things the tests need (go to an address, run script, click, type, press
// keys, change the screen's size and colours, say it is offline, choose a file).
//
// Chrome is told that no host name exists (--host-resolver-rules), so nothing
// but an address written as 127.0.0.1 can be reached, whatever the page asks
// for. Every request to any other host is also written down (page.outside),
// so a test can say which hosts the page tried.
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
];

// The Chrome to drive: CHROME_BIN when it is set (and nothing else then), or
// the first of the usual places that has one. null when there is none.
function findChrome(env = process.env, exists = fs.existsSync) {
  if (typeof env.CHROME_BIN === 'string' && env.CHROME_BIN !== '') return exists(env.CHROME_BIN) ? env.CHROME_BIN : null;
  return CANDIDATES.find(file => exists(file)) ?? null;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Waits until `check` answers something other than false, null or undefined,
// looking every few milliseconds, and answers it. Throws `message` after `timeout`.
async function until(check, { timeout = 15000, message = 'condition' } = {}) {
  const end = Date.now() + timeout;
  let last;
  for (;;) {
    try { const value = await check(); if (value !== false && value !== null && value !== undefined) return value; last = undefined; }
    catch (error) { last = error; }
    if (Date.now() >= end) throw new Error(`Timed out after ${timeout} ms waiting for ${message}${last ? ` (${last.message})` : ''}`);
    await sleep(25);
  }
}

// One connection to the browser; every tab is a session on it.
class Connection {
  constructor(socket) {
    this.socket = socket;
    this.next = 1;
    this.waiting = new Map();
    this.listeners = new Set();
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id !== undefined) {
        const entry = this.waiting.get(message.id);
        if (entry === undefined) return;
        this.waiting.delete(message.id);
        if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`)); else entry.resolve(message.result);
        return;
      }
      for (const listener of this.listeners) listener(message);
    });
    socket.addEventListener('close', () => {
      for (const entry of this.waiting.values()) entry.reject(new Error(`${entry.method}: the browser has gone`));
      this.waiting.clear();
    });
  }
  send(method, params = {}, sessionId = undefined) {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, method });
      try { this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }
      catch (error) { this.waiting.delete(id); reject(error); }
    });
  }
}

// The keys the tests press. `text` is what the key types, when it types anything.
const KEYS = {
  Tab: { code: 'Tab', keyCode: 9 }, Enter: { code: 'Enter', keyCode: 13, text: '\r' }, Escape: { code: 'Escape', keyCode: 27 },
  ' ': { code: 'Space', keyCode: 32, text: ' ' }, ArrowDown: { code: 'ArrowDown', keyCode: 40 }, ArrowUp: { code: 'ArrowUp', keyCode: 38 }, ArrowLeft: { code: 'ArrowLeft', keyCode: 37 }, ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Backspace: { code: 'Backspace', keyCode: 8 }, Home: { code: 'Home', keyCode: 36 }, End: { code: 'End', keyCode: 35 },
};
// A character's own code is not its key's (46 is Delete, not the full stop).
const PUNCTUATION = { '.': { code: 'Period', keyCode: 190 }, ',': { code: 'Comma', keyCode: 188 }, '-': { code: 'Minus', keyCode: 189 }, '/': { code: 'Slash', keyCode: 191 } };

class Page {
  constructor(browser, targetId, sessionId) {
    this.browser = browser;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.console = [];     // every console line and uncaught error: { type, text }
    this.errors = [];      // console errors and uncaught exceptions, as text
    this.outside = [];     // hosts other than 127.0.0.1 the page asked for
    this.offline = false;
    this.finger = false;   // a press is a tap (asPhone)
    this.patience = 15000; // how long a wait lasts before it fails
    this.own = [];         // hosts beside 127.0.0.1 that are the app's own (the release test on the live app)
    browser.connection.listeners.add(this.listener = message => { if (message.sessionId === sessionId) this.onEvent(message.method, message.params); });
  }

  send(method, params = {}) { return this.browser.connection.send(method, params, this.sessionId); }

  onEvent(method, params) {
    if (method === 'Runtime.consoleAPICalled') {
      const text = params.args.map(arg => (arg.value !== undefined ? String(arg.value) : arg.description ?? arg.type)).join(' ');
      this.console.push({ type: params.type, text });
      if (params.type === 'error' || params.type === 'assert') this.errors.push(`console.${params.type}: ${text}`);
    } else if (method === 'Runtime.exceptionThrown') {
      const details = params.exceptionDetails;
      const text = details.exception?.description ?? details.text;
      this.console.push({ type: 'exception', text });
      this.errors.push(`uncaught: ${text}`);
    } else if (method === 'Log.entryAdded') {
      // What the browser itself says (a file that could not be fetched). A
      // refused request to an outside host is expected, and is in `outside`.
      const entry = params.entry;
      this.console.push({ type: `browser-${entry.level}`, text: `${entry.text} ${entry.url ?? ''}`.trim() });
      if (entry.level === 'error' && !this.offline && this.isOwn(entry.url)) this.errors.push(`browser: ${entry.text} ${entry.url ?? ''}`.trim());
    } else if (method === 'Network.requestWillBeSent') {
      if (!isLocal(params.request.url)) this.outside.push(new URL(params.request.url).host);
    }
  }

  // An address of the app's own: a failure there is the app's.
  isOwn(url) {
    if (isLocal(url)) return true;
    try { return this.own.includes(new URL(url).host); } catch (_) { return false; }
  }

  async goto(url) {
    await this.send('Page.navigate', { url });
    await this.ready();
  }

  async reload() {
    await this.send('Page.reload');
    await this.ready();
  }

  // The document has loaded and its scripts have run.
  ready() {
    return until(() => this.eval('document.readyState === "complete"').catch(() => false), { message: 'the page to load' });
  }

  // Runs an expression in the page and answers its value (a promise is waited for).
  async eval(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(`In the page: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
    return result.result.value;
  }

  // Calls a function written here inside the page, with JSON arguments.
  call(fn, ...args) {
    return this.eval(`(${fn.toString()})(...${JSON.stringify(args)})`);
  }

  // Waits until the expression is true in the page, and answers its value.
  waitFor(expression, { timeout = this.patience, message = expression } = {}) {
    return until(() => this.eval(expression), { timeout, message });
  }

  // Waits for the one visible element the selector finds (and, with `text`,
  // whose words include it), scrolls it into view and answers its middle.
  async locate(selector, text = null, timeout = this.patience) {
    return this.waitFor(`(${(sel, words) => {
      // What is behind "More details" on the transaction form is a press away (1.1): a test that wants one of its fields presses it.
      const more = document.querySelector('#addMore:not([open])');
      if (more !== null && [...more.querySelectorAll(sel)].some(n => n.closest('summary') === null)) more.open = true;
      const seen = n => { const r = n.getBoundingClientRect(); const s = getComputedStyle(n); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden'; };
      const node = [...document.querySelectorAll(sel)].find(n => seen(n) && (words === null || n.textContent.replace(/\s+/g, ' ').includes(words)));
      if (node === undefined) return null;
      // A sheet that is still sliding in would be somewhere else by the time the press is let go.
      if (node.closest('dialog')?.getAnimations().some(one => one.playState === 'running')) return null;
      node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const r = node.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, disabled: node.disabled === true };
    }})(${JSON.stringify(selector)}, ${JSON.stringify(text)})`, { timeout, message: `${selector}${text === null ? '' : ` with "${text}"`} to be on screen` });
  }

  // A real press of the mouse in the middle of the element.
  async click(selector, text = null) {
    const at = await this.locate(selector, text);
    if (at.disabled) throw new Error(`${selector} is disabled`);
    if (this.finger) {
      await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] });
      await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return;
    }
    // Press and release only. A separate "moved" event is not sent: after the
    // element under the pointer has gone (a pill that hid itself), Chrome
    // leaves that event unanswered for five seconds.
    for (const type of ['mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
    }
  }

  // One key, down and up, as a keyboard sends it. `shift` holds Shift.
  async press(key, { shift = false } = {}) {
    const known = KEYS[key];
    const base = known !== undefined
      ? { key, code: known.code, windowsVirtualKeyCode: known.keyCode, nativeVirtualKeyCode: known.keyCode, ...(known.text ? { text: known.text } : {}) }
      : /^[0-9a-z]$/i.test(key)
        ? { key, code: /^[0-9]$/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), text: key }
        : { key, code: PUNCTUATION[key]?.code ?? '', windowsVirtualKeyCode: PUNCTUATION[key]?.keyCode ?? 0, text: key };
    const modifiers = shift ? 8 : 0;
    await this.send('Input.dispatchKeyEvent', { type: base.text ? 'keyDown' : 'rawKeyDown', modifiers, ...base });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers, ...base, text: undefined });
  }

  // Types into whatever has the focus, one key at a time.
  async type(text) {
    for (const char of String(text)) await this.press(char);
  }

  // Clicks a field, clears it and types into it with the keyboard.
  async fill(selector, text) {
    await this.click(selector);
    // The page may move between finding the field and the press (a note over it goes): the press is made again.
    for (let again = 0; again < 3 && !(await this.eval(`document.activeElement?.matches(${JSON.stringify(selector)}) === true`)); again++) await this.click(selector);
    await this.eval(`(() => { const n = document.activeElement; if (n && typeof n.select === 'function') n.select(); })()`);
    if (await this.eval('document.activeElement.value !== ""')) await this.press('Backspace');
    await this.type(text);
  }

  // Chooses an option of a <select> as a person does: the field says it changed.
  async choose(selector, value) {
    await this.locate(selector);
    await this.call((sel, val) => {
      const node = [...document.querySelectorAll(sel)].find(n => n.getBoundingClientRect().width > 0);
      const option = [...node.options].find(o => o.value === val || o.textContent.trim() === val);
      if (option === undefined) throw new Error(`no option ${val} in ${sel}: ${[...node.options].map(o => o.value).join(', ')}`);
      node.value = option.value;
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    }, selector, value);
  }

  // Puts real files on a file field.
  async setFiles(selector, files) {
    const { root } = await this.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await this.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    if (!nodeId) throw new Error(`no file field ${selector}`);
    await this.send('DOM.setFileInputFiles', { nodeId, files });
  }

  // `mobile` makes it a phone: a touch screen, and the width the page is laid out at.
  async setViewport(width, height, mobile = width < 700) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
    // (A blank tab has no viewport of its own to take the phone's width.)
    await this.waitFor(`innerWidth === ${width} || location.href === 'about:blank'`, { message: `the window to be ${width} wide` });
    // The page hears of its new size with the next frame it draws, and lays its rows out again then.
    await this.eval('new Promise(done => { setTimeout(done, 300, true); requestAnimationFrame(() => requestAnimationFrame(() => done(true))); })');
  }

  // Chrome's own phone emulation (the release test): a press is a tap of a finger, and the page is told it is a phone.
  async asPhone() {
    this.finger = true;
    const { userAgent } = await this.browser.connection.send('Browser.getVersion');
    await this.send('Emulation.setUserAgentOverride', { userAgent: userAgent.replace(/\([^)]*\)/, '(Linux; Android 14; Pixel 8)').replace(/HeadlessChrome/, 'Chrome').replace(/ Safari/, ' Mobile Safari') });
  }

  // What the device prefers: dark colours, less motion.
  setMedia({ dark = false, reducedMotion = false } = {}) {
    return this.send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' },
      { name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' },
    ] });
  }

  // Tells the tab it is offline, or online again: navigator.onLine and the
  // `offline` / `online` events (Network.overrideNetworkState). This changes
  // only what the browser believes; the connection itself is taken away by
  // the stand-in, which drops every request (harness.cjs, setOffline), for the
  // page and its service worker alike.
  // Network.emulateNetworkConditions, which does both at once inside Chrome, is
  // not used where the other exists: when the network comes back it says
  // "online" to the page a moment before it lets requests through, and the
  // request the app sends on that very event is refused. It is the fallback
  // for a Chrome without overrideNetworkState, on the tab and on every worker.
  async setOffline(offline) {
    this.offline = offline;
    const conditions = { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
    try { await this.send('Network.overrideNetworkState', conditions); }
    catch (_) {
      await this.browser.eachWorker(session => this.browser.connection.send('Network.emulateNetworkConditions', conditions, session));
      await this.send('Network.emulateNetworkConditions', conditions);
    }
    await this.waitFor(`navigator.onLine === ${!offline}`, { message: `the page to be ${offline ? 'offline' : 'online'}` });
  }

  async screenshot(file) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
  }

  async close() {
    this.browser.connection.listeners.delete(this.listener);
    await this.browser.connection.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {});
  }
}

function isLocal(url) {
  if (typeof url !== 'string' || url === '') return true;
  try { const parsed = new URL(url); return !/^https?:|^wss?:/.test(parsed.protocol) || parsed.hostname === '127.0.0.1'; } catch (_) { return true; }
}

class Browser {
  constructor(child, connection, profile, options) {
    this.child = child;
    this.connection = connection;
    this.profile = profile;
    this.options = options;
    this.pages = [];
    this.workers = new Map();   // targetId → sessionId, for every service worker attached
    // Every file a page has saved: { name, done } (done once Chrome has written all of it).
    this.saved = new Map();
    connection.listeners.add(message => {
      if (message.method === 'Browser.downloadWillBegin') this.saved.set(message.params.guid, { name: message.params.suggestedFilename, done: false });
      if (message.method === 'Browser.downloadProgress' && message.params.state === 'completed' && this.saved.has(message.params.guid)) this.saved.get(message.params.guid).done = true;
    });
  }

  // Waits for the next file to be saved whole, and answers its name. `after`
  // is how many had been saved before the page was asked for this one.
  async download(after = 0) {
    return until(() => { const file = [...this.saved.values()][after]; return file !== undefined && file.done ? file.name : null; }, { message: 'the file to be saved' });
  }

  // A new tab. `downloads` is the folder a file the page saves goes to.
  async newPage({ width = 1280, height = 800, downloads = null } = {}) {
    // Each tab is a window of its own, so every one of them stays in front (a tab behind another is "hidden").
    const { targetId } = await this.connection.send('Target.createTarget', { url: 'about:blank', newWindow: true });
    const { sessionId } = await this.connection.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page(this, targetId, sessionId);
    this.pages.push(page);
    for (const domain of ['Page', 'Runtime', 'Network', 'Log', 'DOM']) await page.send(`${domain}.enable`);
    await page.send('Emulation.setTimezoneOverride', { timezoneId: this.options.timezone });
    if (this.options.clockOffset !== 0) {
      // Only what the clock says changes; timers run as they do.
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
        const Real = Date, offset = ${Number(this.options.clockOffset)};
        globalThis.Date = class Date extends Real {
          constructor(...args) { if (args.length === 0) super(Real.now() + offset); else super(...args); }
          static now() { return Real.now() + offset; }
        };
      })();` });
    }
    if (downloads !== null) await this.connection.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true });
    await page.setViewport(width, height);
    await page.setMedia({});
    return page;
  }

  // Runs `work` on every service worker there is, attaching to the new ones.
  async eachWorker(work) {
    const { targetInfos } = await this.connection.send('Target.getTargets');
    for (const info of targetInfos.filter(target => target.type === 'service_worker')) {
      if (!this.workers.has(info.targetId)) {
        const { sessionId } = await this.connection.send('Target.attachToTarget', { targetId: info.targetId, flatten: true });
        this.workers.set(info.targetId, sessionId);
        await this.connection.send('Network.enable', {}, sessionId).catch(() => {});
      }
      await work(this.workers.get(info.targetId)).catch(() => {});   // a worker that has just stopped has no network to change
    }
  }

  // Stops Chrome and removes its profile. Safe to call twice.
  async close() {
    if (this.closed) return;
    this.closed = true;
    const gone = new Promise(resolve => { if (this.child.exitCode !== null || this.child.signalCode !== null) resolve(); else this.child.once('exit', resolve); });
    await Promise.race([this.connection.send('Browser.close').catch(() => {}), sleep(2000)]);
    try { this.connection.socket.close(); } catch (_) { /* already closed */ }
    const timer = setTimeout(() => { try { this.child.kill('SIGKILL'); } catch (_) { /* already gone */ } }, 3000);
    await gone;
    clearTimeout(timer);
    // A helper of Chrome's can outlive it and hold this pipe: left open, it keeps the test process from ending.
    this.child.stderr?.destroy();
    fs.rmSync(this.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

// Starts Chrome. `clockOffset` and `timezone` apply to every tab opened.
// `online` lets it reach the internet: only the release test on the live app asks for that.
// `fonts` lets it reach the app's two font hosts and nothing else: the release test on a copy asks for that, because a
// layout that holds in this computer's font can break in the app's own, which is wider (0.88).
async function launch({ chrome = findChrome(), clockOffset = 0, timezone = 'Europe/London', online = false, fonts = false } = {}) {
  if (chrome === null) throw new Error('No Chrome or Chromium was found. Set CHROME_BIN to its path.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-e2e-'));
  const flags = [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0',
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--disable-extensions', '--disable-default-apps', '--mute-audio', '--disable-dev-shm-usage',
    '--disable-features=Translate,MediaRouter,OptimizationHints,DialMediaRouteProvider', '--lang=en-GB',
    // No host name resolves: only an address written as 127.0.0.1 can be reached.
    ...(online ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1' + (fonts ? ', EXCLUDE fonts.googleapis.com, EXCLUDE fonts.gstatic.com' : '')]),
    // A GitHub runner's Chrome cannot start its sandbox; nowhere else is it switched off.
    ...(process.env.LEDGER_E2E_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
    'about:blank',
  ];
  const child = spawn(chrome, flags, { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
  // If this process goes for any reason, Chrome goes with it.
  const reap = () => { try { child.kill('SIGKILL'); } catch (_) { /* already gone */ } };
  const stop = () => { reap(); try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) { /* still being written: the system clears its temporary folder */ } process.exit(1); };
  process.once('exit', reap);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, stop);
  child.once('exit', () => { process.removeListener('exit', reap); for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.removeListener(signal, stop); });
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    const [port, wsPath] = await until(() => {
      if (child.exitCode !== null) throw new Error(`Chrome stopped (${child.exitCode}): ${stderr.trim().split('\n').pop() ?? ''}`);
      if (!fs.existsSync(portFile)) return null;
      const lines = fs.readFileSync(portFile, 'utf8').trim().split('\n');
      return lines.length >= 2 ? lines : null;
    }, { timeout: 30000, message: 'Chrome to open its DevTools port' });
    const socket = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', () => reject(new Error('Could not connect to Chrome')), { once: true }); });
    return new Browser(child, new Connection(socket), profile, { clockOffset, timezone });
  } catch (error) {
    reap();
    fs.rmSync(profile, { recursive: true, force: true });
    throw error;
  }
}

module.exports = { CANDIDATES, findChrome, launch, until, sleep };
