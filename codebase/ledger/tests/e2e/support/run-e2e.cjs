// Runs the end-to-end tests (tests/e2e/*.e2e.cjs): each file in its own
// process, with its own stand-in backend and its own Chrome, a few at a time.
//
// Without a Chrome or Chromium on this computer there is nothing to drive: it
// says so and ends well, so `make ledger-e2e` never fails for that on a
// laptop. Where the tests must run (CI sets LEDGER_E2E_REQUIRED=1), a missing
// browser is a failure.
//
//   CHROME_BIN=/path/to/chrome   the browser to use (otherwise the usual places)
//   LEDGER_E2E_TRACE=1           print every step in the page and how long it took
//   node run-e2e.cjs smoke       only the files whose name contains "smoke"
//   LEDGER_E2E_LINUX=1           draw every page as Chrome on Linux does (see harness.cjs)
//
// The files that measure layout (AS_LINUX) run twice: as this computer draws
// the page, and as Linux does (a 15px scrollbar and a wide font), which is
// where CI runs them. The second run is named "<file> [linux]".
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findChrome, CANDIDATES } = require('./browser.cjs');

const dir = path.join(__dirname, '..');
const only = process.argv.slice(2);
const AS_LINUX = ['beneficiaries.e2e.cjs', 'budget-plan.e2e.cjs', 'budget.e2e.cjs', 'combo.e2e.cjs', 'consistency.e2e.cjs', 'explore.e2e.cjs', 'home.e2e.cjs', 'keys.e2e.cjs', 'layout.e2e.cjs', 'pages.e2e.cjs', 'phone.e2e.cjs', 'planning.e2e.cjs', 'polish.e2e.cjs', 'projects.e2e.cjs', 'review.e2e.cjs', 'settings.e2e.cjs', 'system.e2e.cjs', 'topbar.e2e.cjs'];
const names = fs.readdirSync(dir).filter(name => name.endsWith('.e2e.cjs') && (only.length === 0 || only.some(word => name.includes(word)))).sort();
const files = names.map(name => ({ name, linux: false })).concat(process.env.LEDGER_E2E_LINUX === '1' ? [] : names.filter(name => AS_LINUX.includes(name)).map(name => ({ name, linux: true })));
const totals = { tests: 0, pass: 0, fail: 0, skipped: 0 };
const failed = [];
// Stopped from outside (Ctrl-C): every test process goes, and each takes its browser with it.
const running = new Set();
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { for (const child of running) child.kill('SIGTERM'); process.exit(1); });

function runFile({ name, linux }) {
  return new Promise(resolve => {
    // No test may take a minute: one that hangs is stopped, and its browser with it.
    const child = spawn(process.execPath, ['--test-reporter=spec', '--test-timeout=60000', path.join(dir, name)], { stdio: ['ignore', 'pipe', 'pipe'], env: linux ? { ...process.env, LEDGER_E2E_LINUX: '1' } : process.env });
    running.add(child);
    child.on('close', () => running.delete(child));
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('close', code => resolve({ code, output }));
  });
}

async function runOne(file) {
  const began = Date.now();
  const name = file.name + (file.linux ? ' [linux]' : '');
  const result = await runFile(file);
  for (const key of Object.keys(totals)) totals[key] += Number((result.output.match(new RegExp(`^ℹ ${key} (\\d+)`, 'm')) ?? [0, 0])[1]);
  if (result.code !== 0) failed.push(name);
  console.log(result.code === 0 ? `✔ ${name} (${Date.now() - began} ms)` : `✖ ${name}\n${result.output}`);
}

async function main() {
  const chrome = findChrome();
  if (chrome === null) {
    const required = process.env.LEDGER_E2E_REQUIRED === '1';
    console.log(`${required ? '✖' : '⚠'} End-to-end tests ${required ? 'could not run' : 'skipped'}: no Chrome or Chromium was found.`);
    console.log(process.env.CHROME_BIN ? `  CHROME_BIN is set to ${process.env.CHROME_BIN}, and there is nothing there.` : `  Looked in: ${CANDIDATES.join(', ')}.\n  Install one, or set CHROME_BIN to its path.`);
    process.exit(required ? 1 : 0);
  }
  if (files.length === 0) { console.log('✖ No end-to-end test file matches.'); process.exit(1); }
  const started = Date.now();
  const queue = [...files];
  // Each file runs a browser: a few at a time, however many cores there are.
  const workers = Array.from({ length: Math.min(3, Math.max(1, os.availableParallelism() - 1)) }, async () => {
    while (queue.length > 0) await runOne(queue.shift());
  });
  await Promise.all(workers);
  console.log(`ℹ browser ${chrome}\nℹ files ${files.length}\nℹ tests ${totals.tests}\nℹ pass ${totals.pass}\nℹ fail ${totals.fail}\nℹ skipped ${totals.skipped}\nℹ duration_ms ${Date.now() - started}`);
  if (failed.length > 0) console.log(`✖ failing files: ${failed.join(', ')}\n  Screenshots and console logs of the failed tests: ${path.join(dir, 'artifacts')}`);
  // A test that was skipped proves nothing: where the suite is required, it fails.
  const skippedFails = process.env.LEDGER_E2E_REQUIRED === '1' && totals.skipped > 0;
  if (skippedFails) console.log('✖ Some tests were skipped, and LEDGER_E2E_REQUIRED=1 does not allow it.');
  process.exit(failed.length === 0 && totals.fail === 0 && totals.tests > 0 && !skippedFails ? 0 : 1);
}

main();
