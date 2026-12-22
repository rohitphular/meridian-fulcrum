// Runs every test file in its own process, several at a time, and adds up
// the results. A file whose process is killed by a signal (Node itself
// crashing, about once in several thousand runs) is run once more; a file
// whose tests fail is never run again.
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = path.join(__dirname, '..');
const files = fs.readdirSync(dir).filter(name => name.endsWith('.cjs')).sort();
const totals = { tests: 0, pass: 0, fail: 0 };
const failed = [];
let crashes = 0;

function runFile(name) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--test-reporter=spec', path.join(dir, name)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('close', (code, signal) => resolve({ code, signal, output }));
  });
}

async function runOne(name) {
  let result = await runFile(name);
  if (result.signal !== null || result.code >= 128) {
    crashes += 1;
    console.log(`↻ ${name}: Node stopped (${result.signal ?? result.code}); running it once more`);
    result = await runFile(name);
  }
  for (const key of Object.keys(totals)) totals[key] += Number((result.output.match(new RegExp(`^ℹ ${key} (\\d+)`, 'm')) ?? [0, 0])[1]);
  if (result.code !== 0) {
    failed.push(name);
    console.log(`✖ ${name}\n${result.output}`);
  }
}

async function main() {
  const started = Date.now();
  const queue = [...files];
  const workers = Array.from({ length: Math.max(2, os.availableParallelism() - 1) }, async () => {
    while (queue.length > 0) await runOne(queue.shift());
  });
  await Promise.all(workers);
  console.log(`ℹ files ${files.length}\nℹ tests ${totals.tests}\nℹ pass ${totals.pass}\nℹ fail ${totals.fail}\nℹ crashes rerun ${crashes}\nℹ duration_ms ${Date.now() - started}`);
  if (failed.length > 0) console.log(`✖ failing files: ${failed.join(', ')}`);
  process.exit(failed.length === 0 && totals.fail === 0 ? 0 : 1);
}

main();
