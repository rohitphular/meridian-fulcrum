// =============================================================================
// LEDGER — Timing: where one request's time went (0.47).
// Apps Script's cost is the calls it makes to Google's services, not the
// JavaScript between them, so every such call is made through timed_ under the
// name of its phase. The result is returned only to a developer-key read
// (devRead_ in app-router.gs) and never to the page.
//
// Phases: lock, auth (the session and the address, one cache read), versions
// (Script Properties), cache_read, cache_write, open (the spreadsheet), zone,
// tab:<name> (finding a tab and reading its values), handler:<action> (the
// JavaScript of an answer, without the calls made inside it), flush, serialise.
// =============================================================================

// Runs fn and adds its time to `phase`. The time of a phase run inside another
// is taken out of the outer one, so the phases add up to the whole.
function timed_(phase, fn) {
  const timings = EXECUTION_.timings;
  const frame = { inner: 0 };
  const started = Date.now();
  timings.stack.push(frame);
  try {
    return fn();
  } finally {
    const spent = Date.now() - started;
    timings.stack.pop();
    if (timings.stack.length > 0) timings.stack[timings.stack.length - 1].inner += spent;
    if (!Object.prototype.hasOwnProperty.call(timings.phases, phase)) timings.phases[phase] = { ms: 0, calls: 0 };
    timings.phases[phase].ms += spent - frame.inner;
    timings.phases[phase].calls += 1;
  }
}

// What a developer read is told: the whole, each phase slowest first, and how
// many calls went to the sheet. Names and numbers only, never a value.
function timingsReport_() {
  const timings = EXECUTION_.timings;
  const phases = Object.keys(timings.phases).map(function(phase) {
    return { phase: phase, ms: timings.phases[phase].ms, calls: timings.phases[phase].calls };
  }).sort(function(a, b) { return b.ms - a.ms; });
  let measured = 0, sheet = 0, tabs = 0;
  phases.forEach(function(entry) {
    measured += entry.ms;
    if (entry.phase === 'open' || entry.phase === 'zone' || entry.phase === 'flush' || entry.phase.indexOf('tab:') === 0) sheet += entry.ms;
    if (entry.phase.indexOf('tab:') === 0) tabs += 1;
  });
  const total = Date.now() - timings.started;
  return { total_ms: total, sheet_ms: sheet, other_ms: total - measured, tabs_read: tabs, phases: phases };
}
