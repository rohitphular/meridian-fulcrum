// =============================================================================
// LEDGER — Cache: values kept in CacheService between requests (0.47).
//
// Two kinds of value, both stored under the versions of the tabs they were
// made from (app-versions.gs), so a change drops them by moving a version:
//   lg:t:<tab>:<version>   a tab's values, as the sheet gave them
//   lg:q:<action>:<hash>   a whole answer; the hash covers the app's version,
//                          what was asked, and the version of every tab the
//                          answer may be made from
// CacheService takes 100 KB per value, so a value is cut into pieces:
//   <key>:0   "<pieces> <mark>\n<text>"
//   <key>:1…  "<mark>\n<text>"
// The mark is new with every write; pieces that do not carry the same one are
// from different writes and are not put together. The text is JSON with every
// character outside ASCII escaped, so a character is a byte.
// A cache that fails never fails a request: the sheet is read instead.
// =============================================================================

const CACHE_PIECE_CHARS  = 90000;
const CACHE_MAX_PIECES   = 12;
// One putAll never carries more than this.
const CACHE_BATCH_CHARS  = 450000;

function cacheText_(value) {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, function(character) {
    return '\\u' + ('0000' + character.charCodeAt(0).toString(16)).slice(-4);
  });
}

// { '<key>:0': text, … } for one value, or null when it is too large to keep.
function cachePieces_(key, value) {
  const text = cacheText_(value);
  const count = Math.max(1, Math.ceil(text.length / CACHE_PIECE_CHARS));
  if (count > CACHE_MAX_PIECES) return null;
  const mark = Utilities.getUuid().slice(0, 8);
  const pieces = {};
  for (let i = 0; i < count; i++) {
    pieces[key + ':' + i] = (i === 0 ? count + ' ' + mark : mark) + '\n' + text.slice(i * CACHE_PIECE_CHARS, (i + 1) * CACHE_PIECE_CHARS);
  }
  return pieces;
}

// Stores every value of { key: value }, in as few calls as their size allows.
function cachePutMany_(values) {
  const keys = Object.keys(values);
  if (keys.length === 0) return;
  let cache = null;
  try { cache = CacheService.getScriptCache(); } catch (_) { console.warn('cachePutMany_: cache_write_failed'); return; }
  let batch = {}, size = 0;
  const send = function() {
    if (size === 0) return;
    const sending = batch;
    batch = {}; size = 0;
    try { timed_('cache_write', function() { cache.putAll(sending, VIEW_CACHE_TTL_SECONDS); }); }
    catch (_) { console.warn('cachePutMany_: cache_write_failed'); }
  };
  keys.forEach(function(key) {
    let pieces = null;
    try { pieces = cachePieces_(key, values[key]); } catch (_) { pieces = null; }
    if (pieces === null) { console.warn('cachePutMany_: too_large key=' + key.split(':').slice(0, 3).join(':')); return; }
    Object.keys(pieces).forEach(function(piece) {
      if (size > 0 && size + pieces[piece].length > CACHE_BATCH_CHARS) send();
      batch[piece] = pieces[piece];
      size += pieces[piece].length;
    });
  });
  send();
}

// { key: value } for every key the cache holds whole. One call for the first
// piece of each, and one more only when some value has further pieces.
function cacheGetMany_(keys) {
  const found = {};
  if (keys.length === 0) return found;
  let cache = null, first = null;
  try {
    cache = CacheService.getScriptCache();
    timed_('cache_read', function() { first = cache.getAll(keys.map(function(key) { return key + ':0'; })); });
  } catch (_) {
    console.warn('cacheGetMany_: cache_read_failed');
    return found;
  }
  if (first === null || typeof first !== 'object') return found;
  const heads = {};
  const more = [];
  keys.forEach(function(key) {
    const text = first[key + ':0'];
    if (typeof text !== 'string') return;
    const cut = text.indexOf('\n');
    const head = cut === -1 ? [] : text.slice(0, cut).split(' ');
    const count = Number(head[0]);
    if (head.length !== 2 || head[1] === '' || !Number.isInteger(count) || count < 1 || count > CACHE_MAX_PIECES) return;
    heads[key] = { count: count, mark: head[1], parts: [text.slice(cut + 1)] };
    for (let i = 1; i < count; i++) more.push(key + ':' + i);
  });
  let rest = {};
  if (more.length > 0) {
    try { timed_('cache_read', function() { rest = cache.getAll(more); }); }
    catch (_) { console.warn('cacheGetMany_: cache_read_failed'); rest = {}; }
    if (rest === null || typeof rest !== 'object') rest = {};
  }
  Object.keys(heads).forEach(function(key) {
    const head = heads[key];
    for (let i = 1; i < head.count; i++) {
      const text = rest[key + ':' + i];
      if (typeof text !== 'string' || text.indexOf(head.mark + '\n') !== 0) return;
      head.parts.push(text.slice(head.mark.length + 1));
    }
    try { found[key] = JSON.parse(head.parts.join('')); }
    catch (_) { console.warn('cacheGetMany_: cache_value_unreadable'); }
  });
  return found;
}

// ── A tab's values ────────────────────────────────────────────────────────────

function tabCacheKey_(name) {
  return 'lg:t:' + name + ':' + tabVersion_(name);
}

// A date cell is a Date: it is kept as its instant, and a text cell that
// could be mistaken for one is marked as text.
const CACHE_DATE_MARK = '\u0001d';
const CACHE_TEXT_MARK = '\u0001s';

// { z: the spreadsheet's timezone ('' when the tab holds no date), v: values or null }
function tabCacheValue_(values) {
  if (values === null) return { z: '', v: null };
  let dated = false;
  const cells = values.map(function(row) {
    return row.map(function(cell) {
      if (Object.prototype.toString.call(cell) === '[object Date]') { dated = true; return CACHE_DATE_MARK + (isNaN(cell.getTime()) ? '' : cell.getTime()); }
      if (typeof cell === 'string' && cell.charAt(0) === '\u0001') return CACHE_TEXT_MARK + cell;
      return cell;
    });
  });
  return { z: dated ? sheetZone_() : '', v: cells };
}

function tabFromCache_(entry) {
  if (entry === null || typeof entry !== 'object' || typeof entry.z !== 'string' || (entry.v !== null && !Array.isArray(entry.v))) return undefined;
  if (entry.v === null) return null;
  if (entry.z !== '' && EXECUTION_.zone === null) EXECUTION_.zone = entry.z;
  return entry.v.map(function(row) {
    return row.map(function(cell) {
      if (typeof cell !== 'string' || cell.charAt(0) !== '\u0001') return cell;
      if (cell.indexOf(CACHE_DATE_MARK) === 0) return new Date(cell.length === CACHE_DATE_MARK.length ? NaN : Number(cell.slice(CACHE_DATE_MARK.length)));
      return cell.slice(CACHE_TEXT_MARK.length);
    });
  });
}

// Takes what the cache answered for the tab keys among `hits` into this execution.
function takeCachedTabs_(names, hits) {
  names.forEach(function(name) {
    if (Object.prototype.hasOwnProperty.call(EXECUTION_.tabs, name)) return;
    const key = tabCacheKey_(name);
    if (!Object.prototype.hasOwnProperty.call(hits, key)) return;
    const values = tabFromCache_(hits[key]);
    if (values !== undefined) EXECUTION_.tabs[name] = values;
  });
}

// Asks the cache for the tabs named that are not in hand yet, in one call.
function loadCachedTabs_(names) {
  if (!cacheUsable_()) return;
  const wanted = names.filter(function(name) { return !Object.prototype.hasOwnProperty.call(EXECUTION_.tabs, name) && EXECUTION_.asked[name] !== true; });
  if (wanted.length === 0) return;
  wanted.forEach(function(name) { EXECUTION_.asked[name] = true; });
  takeCachedTabs_(wanted, cacheGetMany_(wanted.map(tabCacheKey_)));
}

// The tabs this execution read from the sheet, ready to be stored.
function freshTabsToCache_() {
  const values = {};
  Object.keys(EXECUTION_.fresh).forEach(function(name) {
    try { values[tabCacheKey_(name)] = tabCacheValue_(EXECUTION_.tabs[name]); }
    catch (_) { console.warn('freshTabsToCache_: error=tab_not_cached tab=' + name); }
  });
  EXECUTION_.fresh = {};
  return values;
}

// ── Returns fn()'s result, cached until the next change ───────────────────────

// Kept for a value that is not a whole answer. A cache failure never fails
// the request: the value is simply computed.
function cachedView_(key, fn) {
  const cacheKey = 'lg:v' + dataVersion_() + ':' + key;
  let cache = null;
  try {
    cache = CacheService.getScriptCache();
    const hit = cache.get(cacheKey);
    if (hit !== null && hit !== undefined) return JSON.parse(hit);
  } catch (_) {
    console.warn('cachedView_: cache_read_failed key=' + key);
  }
  const value = fn();
  try {
    const text = JSON.stringify(value);
    if (cache !== null && text !== undefined && text.length <= VIEW_CACHE_MAX_BYTES) cache.put(cacheKey, text, VIEW_CACHE_TTL_SECONDS);
  } catch (_) {
    console.warn('cachedView_: cache_write_failed key=' + key);
  }
  return value;
}
