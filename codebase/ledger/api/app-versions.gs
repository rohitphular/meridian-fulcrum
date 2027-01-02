// =============================================================================
// LEDGER — Versions: what tells a cached answer that it is out of date (0.47).
//
// Three Script Properties, read together once per execution:
//   DATA_VERSION         a counter every saved change moves on (ping shows it)
//   LEDGER_TAB_VERSIONS  { e: epoch, t: { tab name: counter } } as JSON. A tab's
//                        version is "epoch.counter". A change moves the counter
//                        of each tab it wrote to; the epoch moves when all of
//                        them must (a reset, a restore, a change cut short).
//                        s: true once a change has found the settings tab in
//                        the sheet (0.58), which is what tells a book that
//                        lost the tab from one that never had it
//                        (sheetMissingTabs_ in sheet-check.gs).
//   LEDGER_WRITING       when a change began writing (milliseconds), '' when
//                        none is. While it is set no read uses the cache.
//
// Every cached value is stored under the versions of the tabs it was made
// from (app-cache.gs), so moving a version is all it takes to drop it.
//
// The order that keeps a cached figure from ever being older than the sheet:
//   1. before its first write a change sets LEDGER_WRITING (markDirty_);
//   2. it writes; 3. the writes are flushed to the sheet;
//   4. the versions move and LEDGER_WRITING is cleared, in one write.
// A read that saw the versions of before step 4 stores what it read under
// those, which nobody asks for again. A read that sees the new ones reads the
// sheet after step 3. A change killed between 1 and 4 (the six-minute limit)
// leaves LEDGER_WRITING set: reads go to the sheet, and the next change, or a
// read that finds it older than any change can be, moves the epoch.
// =============================================================================

const TAB_VERSIONS_PROPERTY = 'LEDGER_TAB_VERSIONS';
const WRITING_PROPERTY      = 'LEDGER_WRITING';
// Longer than Apps Script lets any execution run.
const WRITING_STALE_MS      = 420000;

function readVersions_() {
  let all = {};
  timed_('versions', function() { all = PropertiesService.getScriptProperties().getProperties(); });
  const stored = all[DATA_VERSION_PROPERTY];
  const n = Number(stored);
  let tabs = null;
  try { tabs = JSON.parse(all[TAB_VERSIONS_PROPERTY]); } catch (_) { tabs = null; }
  const usable = tabs !== null && typeof tabs === 'object' && Number.isInteger(tabs.e) && tabs.t !== null && typeof tabs.t === 'object' && !Array.isArray(tabs.t);
  const writing = all[WRITING_PROPERTY];
  return {
    data: stored !== null && stored !== undefined && stored !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0,
    epoch: usable ? tabs.e : 0,
    tabs: usable ? tabs.t : {},
    settings: usable && tabs.s === true,
    writing: writing === null || writing === undefined ? '' : String(writing),
    // Read with the rest, so ping asks for nothing more.
    totp: all[TOTP_ENABLED_PROPERTY] === 'true',
    // The mark of a factory reset (reset-factory.gs), which Settings says.
    factory: textOf_(all[FACTORY_RESET_PROPERTY]),
    // Whether every tab has its columns in order (orderTabs_ in app-upgrade.gs).
    order: textOf_(all[COLUMN_ORDER_PROPERTY]),
    oldTabs: textOf_(all[OLD_TABS_PROPERTY]),
  };
}

function versions_() {
  if (EXECUTION_.versions === null) EXECUTION_.versions = readVersions_();
  return EXECUTION_.versions;
}

function dataVersion_() {
  return versions_().data;
}

// "epoch.counter" for one tab.
function tabVersion_(name) {
  const versions = versions_();
  const n = Number(versions.tabs[name]);
  return versions.epoch + '.' + (Number.isInteger(n) && n > 0 ? n : 0);
}

// Called before every write to a tab (trackedSheet_ in app-sheets.gs). The
// first one of an execution says a change is being written. audit_access is a
// log no cached answer is made from: it is not tracked.
function markDirty_(name) {
  // Outside a change (the editor) there is no end at which a version could move.
  if (name === AUDIT_SHEET || EXECUTION_.mode !== 'write') return;
  EXECUTION_.dirty[name] = true;
  if (EXECUTION_.flagged) return;
  EXECUTION_.flagged = true;
  timed_('versions', function() { PropertiesService.getScriptProperties().setProperty(WRITING_PROPERTY, String(Date.now())); });
}

// Moves the versions on, after the writes have reached the sheet, and clears
// LEDGER_WRITING. `bumpData` moves DATA_VERSION, `everything` the epoch. The
// stored values are read again, never taken from this execution's copy, and
// the copy then follows them. Answers the names of the tabs that moved
// (['*'] for all of them), or [] when there was nothing to do.
// (audit_access moves only through onEdit: its version says that the tab was
// edited by hand, which is what unlocks or locks an address: see checkLocked.)
function commitVersions_(bumpData, everything) {
  const dirty = Object.keys(EXECUTION_.dirty);
  if (!bumpData && !everything && dirty.length === 0 && !EXECUTION_.flagged) return [];
  if (dirty.length > 0) {
    try { timed_('flush', function() { SpreadsheetApp.flush(); }); }
    catch (_) { console.warn('commitVersions_: error=flush_failed'); }
  }
  const stored = readVersions_();
  const next = { data: bumpData ? stored.data + 1 : stored.data, epoch: everything ? stored.epoch + 1 : stored.epoch, tabs: everything ? {} : stored.tabs, writing: '', totp: stored.totp, factory: stored.factory, order: stored.order, oldTabs: stored.oldTabs,
    settings: stored.settings || EXECUTION_.settingsTab === true || dirty.indexOf(SETTINGS_SHEET) !== -1 };
  if (!everything) dirty.forEach(function(name) { const n = Number(next.tabs[name]); next.tabs[name] = (Number.isInteger(n) && n > 0 ? n : 0) + 1; });
  const values = {};
  if (bumpData) values[DATA_VERSION_PROPERTY] = String(next.data);
  if (everything || dirty.length > 0) values[TAB_VERSIONS_PROPERTY] = JSON.stringify({ e: next.epoch, t: next.tabs, s: next.settings });
  if (EXECUTION_.flagged || stored.writing !== '') values[WRITING_PROPERTY] = '';
  timed_('versions', function() { PropertiesService.getScriptProperties().setProperties(values); });
  EXECUTION_.versions = next;
  EXECUTION_.dirty = {};
  EXECUTION_.flagged = false;
  if (everything) EXECUTION_.all = true;
  return everything ? ['*'] : dirty;
}

// Moves DATA_VERSION and every tab's version. For a handler that removes rows
// and must drop every cached answer before it starts (reset_data,
// prune_before), for the daily fetch, and for whatever has no better way to
// say what it changed. Answers the new data version.
function bumpDataVersion_() {
  commitVersions_(true, true);
  return EXECUTION_.versions.data;
}

// Under the lock, before a change runs: LEDGER_WRITING still set means the
// change before this one never finished, so nothing cached can be trusted.
function recoverUnfinishedWrite_() {
  EXECUTION_.versions = null;
  if (versions_().writing === '') return;
  console.warn('recoverUnfinishedWrite_: unfinished_write=true');
  commitVersions_(false, true);
}

// A read found LEDGER_WRITING older than any change can be: the change was
// killed. The epoch moves, under the lock, so the reads after this one can use
// the cache again. This read itself goes to the sheet.
function recoverStaleWrite_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const stored = readVersions_();
    const since = Number(stored.writing);
    if (stored.writing === '' || (Number.isFinite(since) && Date.now() - since < WRITING_STALE_MS)) return;
    console.warn('recoverStaleWrite_: unfinished_write=true');
    commitVersions_(false, true);
  } catch (_) {
    console.error('recoverStaleWrite_: error=request_failed');
  } finally {
    lock.releaseLock();
  }
}

// True when this read may use the cache: no change is being written.
function cacheUsable_() {
  if (EXECUTION_.uncached) return false;
  const writing = versions_().writing;
  if (writing === '') return true;
  EXECUTION_.uncached = true;
  const since = Number(writing);
  if (!Number.isFinite(since) || Date.now() - since >= WRITING_STALE_MS) recoverStaleWrite_();
  return false;
}

// A cell changed by hand in the sheet: Google runs this (a simple trigger),
// and the tab's version moves, so no screen keeps showing what was there
// before. Changes the app itself makes do not come through here. An edit that
// does not say which tab it was in moves every version.
function onEdit(e) {
  let name = '';
  try { name = String(e.range.getSheet().getName()); } catch (_) { name = ''; }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) { console.error('onEdit: error=busy_retry'); return; }
  try {
    EXECUTION_ = freshExecution_('write');
    // A change that never finished is not hidden by this one.
    recoverUnfinishedWrite_();
    // DATA_VERSION counts the changes the app saved: an edit by hand is not one.
    if (name !== '') EXECUTION_.dirty[name] = true;
    commitVersions_(false, name === '');
  } catch (_) {
    console.error('onEdit: error=request_failed');
  } finally {
    lock.releaseLock();
  }
}

// For the owner, run from the Apps Script editor: everything kept in the cache
// is dropped, so every screen is worked out from the sheet again. For what
// onEdit is never told about: rows deleted or sorted by hand, a tab renamed or
// brought back from version history, the spreadsheet's timezone changed.
function forgetCache() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) { console.error('forgetCache: error=busy_retry'); return; }
  try {
    EXECUTION_ = freshExecution_('write');
    commitVersions_(false, true);
    console.log('forgetCache: done=true');
  } finally {
    lock.releaseLock();
  }
}
