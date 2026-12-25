// The offline shell: Ledger's own files, kept on the device so the page opens
// with no connection. Registered by index.html; its scope is this folder.
//
// What it handles: a GET, on this origin, for a file of the app (this folder
// and ../_shared/). Nothing else is touched or kept: not the Apps Script
// endpoint, not the local job on 127.0.0.1:8003, not the fonts, not any other
// origin. Nothing a person entered and nothing the server answered is ever
// written to Cache Storage: only the files anyone can read in the repository.
//
// How: the network first. An answer from the network is given to the page and
// replaces the kept copy. Only when the network fails, or has not answered in
// WAIT_MS, is the kept copy given instead. So every file comes from one
// release whenever the network is there: an older kept file is never mixed in
// while a newer one can be fetched.
//
// The page's own check for a new version (index.html) asks for itself with
// cache: 'no-store'. Such a request is left alone, so that check sees exactly
// what the network says, as it did before there was a worker.
//
// VERSION is LEDGER_VERSION in index.html (a test keeps them equal). A release
// changes this file, so the browser installs the new worker; it takes over at
// once and deletes the caches of earlier versions.
const VERSION = '0.44';
const CACHE_PREFIX = 'ledger-shell-';
const CACHE = CACHE_PREFIX + VERSION;
const WAIT_MS = 3000;

const APP = new URL('./', self.location.href);
const SHARED = new URL('../_shared/', self.location.href);

// True for a request this worker answers.
function handles(request) {
  if (request.method !== 'GET' || request.cache === 'no-store') return false;
  let url;
  try { url = new URL(request.url); } catch (_) { return false; }
  if (url.origin !== APP.origin) return false;
  return url.pathname.startsWith(APP.pathname) || url.pathname.startsWith(SHARED.pathname);
}

// The kept copy of a request. The page is kept once, under the folder's own
// address, however it was asked for (./ or index.html, with or without a query).
async function kept(cache, request) {
  const found = await cache.match(request);
  if (found !== undefined) return found;
  return request.mode === 'navigate' ? cache.match(APP.href) : undefined;
}

async function keep(cache, request, response) {
  if (!response.ok) return;
  try { await cache.put(request.mode === 'navigate' ? APP.href : request, response.clone()); } catch (_) { /* no room: the file is fetched again next time */ }
}

// The network's answer; the kept copy when the network fails or is slow.
// `settled` is told the request to the network, so the worker stays alive
// until a slow answer has been kept.
async function answer(request, settled = () => {}) {
  const cache = await caches.open(CACHE);
  const copy = await kept(cache, request);
  const fresh = fetch(request).then(async response => { await keep(cache, request, response); return response; });
  settled(fresh.catch(() => undefined));
  if (copy === undefined) return fresh;
  let timer;
  const slow = new Promise(resolve => { timer = setTimeout(() => resolve(copy), WAIT_MS); });
  const first = await Promise.race([fresh.then(response => (response.ok ? response : copy), () => copy), slow]);
  clearTimeout(timer);
  return first;
}

// Deletes this app's caches of other versions, and no one else's.
async function cleanUp() {
  const names = await caches.keys();
  await Promise.all(names.filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE).map(name => caches.delete(name)));
}

// The page says which files make up this version; the ones not kept yet are
// fetched, so the app opens offline after its first visit and not its second.
async function fill(files) {
  const cache = await caches.open(CACHE);
  for (const file of files) {
    const request = { url: String(file), method: 'GET', cache: 'default', mode: 'same-origin' };
    if (!handles(request) || await cache.match(request.url) !== undefined) continue;
    try {
      const response = await fetch(request.url);
      if (response.ok) await cache.put(request.url, response);
    } catch (_) { /* offline: it is kept the next time it is fetched */ }
  }
}

self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', event => { event.waitUntil(cleanUp().then(() => self.clients.claim())); });
self.addEventListener('fetch', event => {
  if (!handles(event.request)) return;   // not the app's own file: the browser deals with it as if there were no worker
  event.respondWith(answer(event.request, work => { try { event.waitUntil(work); } catch (_) { /* the answer has already gone out */ } }));
});
self.addEventListener('message', event => {
  const data = event.data;
  if (data === null || typeof data !== 'object' || data.type !== 'lg-shell' || !Array.isArray(data.files)) return;
  event.waitUntil(fill(data.files));
});
