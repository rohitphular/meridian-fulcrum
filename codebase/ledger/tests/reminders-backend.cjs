// Reminders by email (0.95, api/reminders-core.gs): switched off in the code until the owner gives the permission.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ME = 'owner@example.com';

// A book on 10 December with one bank account of 1,000. `allowed` is the switch in the code; `mail` what Google says to sending.
function world({ allowed = true, mail = 'yes' } = {}) {
  const clock = { now: Date.parse('2026-12-10T06:30:00Z') };
  const sent = [], triggers = [];
  const refuse = () => { throw new Error('You do not have permission to call MailApp.sendEmail'); };
  const state = { mail };
  const runtime = gasRuntime({ clock, globals: {
    MailApp: { getRemainingDailyQuota: () => (state.mail === 'no' ? refuse() : 100), sendEmail: (to, subject, body) => { if (state.mail !== 'yes') refuse(); sent.push({ to, subject, body }); } },
    Session: { getEffectiveUser: () => ({ getEmail: () => ME }) },
    ScriptApp: { getProjectTriggers: () => triggers, newTrigger: name => { const made = { getHandlerFunction: () => name, timeBased: () => made, everyDays: () => made, atHour: () => made, create: () => { triggers.push(made); } }; return made; } },
    UrlFetchApp: { fetch: () => { throw new Error('offline'); } },
  } });
  if (allowed) runtime.ctx.remindersAllowed_ = () => true;
  let token = null;
  const say = body => { clock.now += 1000; return runtime.post(token === null ? body : { ...body, token }); };
  const post = body => { const answer = say(body); assert.equal(answer.ok, true, JSON.stringify([body, answer])); return answer.data; };
  post({ action: 'seed_lookups' });
  const account = (name, more = {}) => post({ action: 'create_account', name, institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...more }).id;
  const bank = account('Everyday', { opening_balance: '1000' });
  const bill = (name, amount, on, more = {}) => post({ action: 'create_recurring', name, frequency: 'monthly', start_on: '2026-12-01', end_on: '', subcategory_key: 'rent', from_account_id: bank, amount, day_of_month: on, ...more }).id;
  const set = value => say({ action: 'update_setting', key: 'email_reminders', value });
  const row = () => runtime.get({ action: 'view_settings' }).data.settings.find(one => one.key === 'email_reminders');
  const run = () => { sent.length = 0; runtime.ctx.dailyRates(); return [...sent]; };
  return { runtime, clock, state, sent, triggers, post, account, bank, bill, set, row, run, day: on => { clock.now = Date.parse(on + 'T06:30:00Z'); token = runtime.ctx.createSession_().token; } };
}

test('as it is released: no row in Settings, the setting is refused, the daily run sends nothing, and the manifest asks for nothing new', () => {
  const w = world({ allowed: false });
  w.bill('Rent', '900', '11');
  assert.equal(w.row(), undefined);
  assert.deepEqual([w.set('on').error, w.run()], ['setting_unknown', []]);
  const api = path.join(__dirname, '../api');
  assert.match(fs.readFileSync(path.join(api, 'reminders-core.gs'), 'utf8'), /const REMINDERS_ALLOWED = false;/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(api, 'appsscript.json'), 'utf8')).oauthScopes, ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/script.external_request']);
});

test('off until it is turned on; turned on, it has its daily trigger, once; only On and Off are taken', () => {
  const w = world();
  w.bill('Rent', '900', '11');
  assert.deepEqual([w.row().value, w.row().text, w.row().options.map(one => one.label)], ['off', 'Off', ['Off', 'On']]);
  assert.deepEqual(w.run(), []);
  assert.equal(w.set('perhaps').error, 'setting_invalid');
  assert.equal(w.set('on').ok, true); w.set('off'); w.set('on');
  assert.deepEqual([w.row().text, w.triggers.length], ['On', 1]);
  assert.equal(w.run().length, 1);
  w.set('off'); w.day('2027-01-10');
  assert.deepEqual(w.run(), []);
});

test('without the permission it cannot be turned on, and says what to do', () => {
  const w = world({ mail: 'no' });
  const answer = w.set('on');
  assert.deepEqual([answer.ok, answer.error, /run the function authorize/.test(answer.message)], [false, 'reminders_not_authorized', true]);
  assert.equal(w.row().text, 'Off');
});

test('a payment due tomorrow, to the owner alone; not one due today or later, not pay, not one already recorded or skipped', () => {
  const w = world();
  w.set('on');
  const rent = w.bill('Rent', '300', '11'); w.bill('Today', '10', '10'); w.bill('Later', '10', '12');
  const gym = w.bill('Gym', '20', '11');
  w.bill('Pay', '100', '11', { subcategory_key: 'monthly-pay', from_account_id: '', to_account_id: w.bank });
  w.post({ action: 'skip_recurring', id: gym, date: '2026-12-11' });
  const [mail, ...more] = w.run();
  assert.deepEqual([mail.to, mail.subject, mail.body.split('\n')[0], more], [ME, 'Ledger: Rent \u00a3300 is due tomorrow', 'Rent \u00a3300 is due tomorrow.', []]);
  assert.notEqual(rent, '');
  // Once a day, however often the trigger runs.
  assert.deepEqual(w.run(), []);
});

test('a repayment is named by its debt, one missed last month does not hide it, and several go in one email', () => {
  const w = world();
  w.set('on');
  const loan = w.account('Car loan', { subtype_key: 'personal-loan', opening_balance: '-5000' });
  w.bill('Repay', '150', '11', { subcategory_key: 'debt-repayment', to_account_id: loan, start_on: '2026-11-01' });
  w.bill('Water', '30', '11');
  const [mail] = w.run();
  assert.equal(mail.subject, 'Ledger: 2 reminders');
  assert.deepEqual(mail.body.split('\n').slice(0, 2), ['Car loan payment \u00a3150 is due tomorrow.', 'Water \u00a330 is due tomorrow.']);
});

test('an account about to run short is said once, and again only after it has been put right; nothing to say, no email', () => {
  const w = world();
  w.set('on');
  const big = w.bill('Big one', '1200', '16');
  assert.match(w.run()[0].body, /^Everyday is expected to go below zero on 16 Dec/);
  w.day('2026-12-11');
  assert.deepEqual(w.run(), []);
  const add = (from, to, amount, key) => w.post({ action: 'create_transaction', subcategory_key: key, ...(from ? { from_account_id: w.bank, from_amount: amount } : { to_account_id: w.bank, to_amount: amount }), occurred_at: '2026-12-11T06:00' });
  add(false, true, '500', 'monthly-pay');
  w.day('2026-12-12');
  assert.deepEqual(w.run(), []);
  add(true, false, '500', 'groceries');
  w.day('2026-12-13');
  assert.equal(w.run().length, 1);
  assert.notEqual(big, '');
  // Kept: ids and a day, no name and no amount. And none of it is in the log.
  const kept = w.runtime.ctx.PropertiesService.getScriptProperties().getProperty('LEDGER_REMINDERS');
  assert.deepEqual(JSON.parse(kept), { on: '2026-12-13', short: [w.bank] });
});

test('an email that cannot be sent breaks nothing and is tried again the next time', () => {
  const w = world();
  w.set('on'); w.bill('Rent', '300', '11');
  w.state.mail = 'later';
  assert.deepEqual(w.run(), []);
  w.state.mail = 'yes';
  assert.equal(w.run().length, 1);
});
