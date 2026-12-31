// The database behind the app: a sync into it, and what it holds. The live one through the owner's own
// `make ledger-sync`; the copy's in a PostgreSQL made for the run and removed after it.
'use strict';
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const readline = require('node:readline');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../..');
const JOBS = path.join(ROOT, 'codebase/ledger/jobs');
const SCRIPT = path.join(__dirname, 'postgres_side.py');
const STEPS = ['Pull', 'Verify', 'Rates', 'Checkpoint', 'Prune', 'Reports'];

// Runs a command to its end; answers how it ended and what it said.
const run = (command, args, options) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
  let out = '';
  child.stdout.on('data', data => { out += data; });
  child.stderr.on('data', () => {});   // the job's log: not this report's
  child.on('error', reject);
  child.on('close', code => resolve({ code, out }));
});
const answerIn = out => JSON.parse(out.split('\n').find(line => line.startsWith('ANSWER ')).slice(7));

function liveDatabase() {
  const envs = JSON.parse(fs.readFileSync(path.join(ROOT, 'codebase/ledger/cicd/envs.json'), 'utf8')).prod;
  return {
    async sync() {
      const { code, out } = await run('bash', ['cicd/start-up.sh', 'sync'], { cwd: JOBS });
      const steps = STEPS.map(name => { const line = out.split('\n').find(one => one.startsWith(`${name}: `)); return { name, text: line === undefined ? 'it said nothing' : line.slice(name.length + 2), done: line !== undefined }; });
      if (code !== 0) throw new Error(`the sync did not finish:\n${steps.map(step => `${step.name}: ${step.text}`).join('\n')}\n${out.split('\n').filter(line => line.startsWith('ERROR')).join('\n')}`);
      return steps;
    },
    // The settings are read by the shell from the same file the jobs use, and never printed.
    async look() {
      const { code, out } = await run('bash', ['-c', `set -a; source "$0"; set +a; export MERIDIAN_LOG_ROOT="$MERIDIAN_LOG_ROOT/ledger-jobs"; exec uv run --locked python "$1" look`, path.join(ROOT, 'infrastructure/.env.prod'), SCRIPT],
        { cwd: JOBS, env: { ...process.env, LEDGER_SPREADSHEET_ID: envs.spreadsheet_id, LEDGER_SCRIPT_URL: envs.script_url } });
      if (code !== 0) throw new Error('the database cannot be read: is PostgreSQL running, and infrastructure/.env.prod in place? After a new version its tables may be behind: `make ledger-sync` brings them up to date.');
      return answerIn(out);
    },
    close: async () => {},
  };
}

// `standIn`: the copy's server. The door gives the sync what Google would: the sheet's cells and a session.
async function copyDatabase(standIn, now) {
  const secret = 'release-test-job-secret-0123456789abcdef';
  const { ctx } = standIn.runtime;
  ctx.PropertiesService.getScriptProperties().setProperty('LEDGER_JOB_SECRET', secret);
  const door = http.createServer((request, response) => {
    const answer = request.url === '/tabs' ? { timezone: 'Europe/London', tabs: Object.fromEntries(standIn.runtime.sheets.filter(sheet => sheet.name !== 'audit_access').map(sheet => [sheet.name, sheet.rows])) }
      : request.url === '/session' ? { token: ctx.createSession_().token, secret } : { now: new Date(now()).toISOString().replace('Z', '+00:00') };
    response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(answer));
  });
  await new Promise(done => door.listen(0, '127.0.0.1', done));
  const logs = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-release-'));
  const child = spawn(path.join(JOBS, '.venv/bin/python'), [SCRIPT, 'copy', `${standIn.url}/exec`, `http://127.0.0.1:${door.address().port}`], { cwd: JOBS, env: { PATH: process.env.PATH, HOME: process.env.HOME, MERIDIAN_LOG_ROOT: logs }, stdio: ['pipe', 'pipe', 'pipe'] });
  let said = '';
  child.stderr.on('data', data => { said = (said + data).slice(-1500); });
  const waiting = [];
  const ended = new Promise(done => child.on('close', () => { for (const one of waiting.splice(0)) one.reject(new Error(`the copy\u2019s database stopped: ${said}`)); done(); }));
  readline.createInterface({ input: child.stdout }).on('line', line => { if (line.startsWith('ANSWER ')) waiting.shift()?.resolve(JSON.parse(line.slice(7))); });
  const next = () => new Promise((resolve, reject) => waiting.push({ resolve, reject }));
  const ask = word => { const answer = next(); child.stdin.write(`${word}\n`); return answer; };
  await next();
  return { sync: () => ask('sync'), look: () => ask('look'), async close() { child.stdin.end(); await ended; door.close(); fs.rmSync(logs, { recursive: true, force: true }); } };
}

module.exports = { liveDatabase, copyDatabase };
