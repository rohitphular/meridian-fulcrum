// What a run is pointed at: the live app, or a made-up copy of it on this computer. The steps never know which.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { liveDatabase, copyDatabase } = require('./database.cjs');

const ROOT = path.resolve(__dirname, '../..');
const LEDGER = path.join(ROOT, 'codebase/ledger');
const LIVE_PAGE = 'https://rohitphular.github.io/meridian-fulcrum/codebase/ledger/app/';
// The hosts the live app is made of: its page, its backend, and where Google sends the backend's answers from.
const LIVE_HOSTS = ['rohitphular.github.io', 'script.google.com', 'script.googleusercontent.com'];

// The live app, unlocked with the PIN the owner has just typed. It is held in memory and nowhere else.
// (The form always asks for a code of six digits; while codes are switched off the server takes any.)
function live(pin) {
  return { name: 'the live app', live: true, pageUrl: LIVE_PAGE, pin, code: '000000', online: true, own: LIVE_HOSTS, clockOffset: 0, patience: 90000, database: liveDatabase(), close: async () => {} };
}

// The same app served from this folder on a sheet of its own, in memory. `today` (yyyy-MM-dd) is the day it is there.
// `slow`: each answer takes two seconds, about what Google’s take.
// `rough`: the first reset and every seventh change get no answer; by turns it was made all the same, or it was not.
async function copy(today = null, slow = false, rough = false) {
  const { startStandIn, PIN, CODE, SEEDS } = require(path.join(LEDGER, 'tests/support/stand-in-server.cjs'));
  const day = new Date().toISOString().slice(0, 10);
  const offset = today === null ? 0 : Date.parse(today) - Date.parse(day);
  const standIn = await startStandIn({ clock: { get now() { return Date.now() + offset; } }, seed: SEEDS.empty });
  if (slow) standIn.serve.delay = 2000;
  let asked = 0;
  const changes = (method, action) => method === 'POST' && /^(create|update|delete|bulk|merge|retire|remove|close|reopen|set|stop|skip|unskip|link|unlink)_/.test(action ?? '');
  let resets = 0;
  if (rough) standIn.serve.chaos = (method, action) => { if (action === 'factory_reset') return ++resets === 1 ? 'lost' : null; if (!changes(method, action) || ++asked % 7 !== 0) return null; return asked % 2 === 0 ? 'lost' : 'drop'; };
  const database = await copyDatabase(standIn, () => Date.now() + offset);
  return { name: 'the made-up copy', live: false, rough, standIn, pageUrl: standIn.pageUrl, pin: PIN, code: CODE, online: false, fonts: true, own: [], clockOffset: offset, patience: slow ? 60000 : 15000, database, close: async () => { await database.close(); await standIn.close(); } };
}

// Before anything is cleared: the live app is the version in this folder, and the database answers.
async function ready() {
  const versionIn = text => /LEDGER_VERSION = '([^']+)'/.exec(text)?.[1] ?? 'none';
  const served = versionIn(await fetch(`${LIVE_PAGE}?release=${Date.now()}`, { cache: 'no-store' }).then(answer => answer.text()));
  const here = versionIn(fs.readFileSync(path.join(LEDGER, 'app/index.html'), 'utf8'));
  if (served !== here) throw new Error(`the live app is version ${served} and this folder is ${here}: deploy, or wait until GitHub Pages has it. Nothing was cleared.`);
  await liveDatabase().look().catch(error => { throw new Error(`${error.message} Nothing was cleared.`); });
  return here;
}

module.exports = { ready, ROOT, LEDGER, LIVE_PAGE, live, copy };
