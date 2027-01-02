// Settings, server side (1.7): one page of rows in groups. Every card of the
// screen is behind exactly one row, and the other screens send the user to the
// row that has what they need.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function setup(options = {}) {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock, ...options });
  const post = body => { clock.now += 1000; const response = runtime.post(body); assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  post({ action: 'seed_lookups' });
  return { runtime, post, clock, view: (action, params = {}) => plain(runtime.get({ action, ...params }).data) };
}

function withRates(s, day = '2026-12-21') {
  const sheet = s.runtime.ctx.ratesSheet_();
  [['GBP', 68.42], ['INR', 7868.30]].forEach(([currency_code, rate], index) => {
    const row = { rate_on: day, currency_code, rate, source: 'script', id: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'), created_at: day + 'T00:00:00.000Z', updated_at: day + 'T00:00:00.000Z', deleted_at: '' };
    sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  });
  s.runtime.ctx.bumpDataVersion_();
}

test('view_settings gives one page: groups of rows, each a name, its value and one control', () => {
  const s = setup();
  const data = s.view('view_settings');
  assert.deepEqual(data.groups.map(group => [group.label, group.rows.map(row => [row.key, row.control])]), [
    ['Your money', [['currency', 'open'], ['everyday', 'open'], ['payday', 'open'], ['rates', 'open'], ['daily', 'switch']]],
    ['Look', [['quotes', 'open'], ['mode', 'mode'], ['colour', 'colour']]],
    ['Your data', [['import', 'go'], ['copy', 'open']]],
    ['Sign-in', [['lock', 'lock']]],
    ['About', [['about', 'open']]],
  ]);
  for (const row of data.groups.flatMap(group => group.rows)) {
    assert.deepEqual(Object.keys(row).sort(), ['control', 'icon', 'key', 'label', 'note', 'on', 'section', 'setting', 'tone', 'value'], row.key);
    assert.match(read('_shared/icons.js'), new RegExp(`\\n  ${row.icon}: '`), row.icon);
  }
  // A link to a section there was goes where its things are now.
  const places = new Set(['beneficiaries', 'settings'].concat(data.sections.map(section => 'settings:' + section.key)));
  assert.deepEqual(Object.keys(data.moved).sort(), ['data', 'general', 'people', 'preferences', 'security']);
  for (const [old, now] of Object.entries(data.moved)) assert.ok(places.has(now), `${old} goes to ${now}`);
});

test('every card of Settings is behind exactly one row that opens, and the page draws exactly those', () => {
  const s = setup();
  const data = s.view('view_settings');
  assert.deepEqual(data.sections.map(section => section.key), data.groups.flatMap(group => group.rows).filter(row => row.control === 'open').map(row => row.key));
  const placed = data.sections.flatMap(section => section.cards), cards = Array.from(s.runtime.ctx.settingsCards_());
  assert.deepEqual(placed.slice().sort(), cards.slice().sort());
  const page = /const CARDS = \{([\s\S]*?)\n\};/.exec(read('app/sections/settings.js'))[1];
  assert.deepEqual([...page.matchAll(/^ {2}([a-z_]+):/gm)].map(match => match[1]).sort(), cards.slice().sort());
});

const rowsOf = s => Object.fromEntries(s.view('view_settings').groups.flatMap(group => group.rows).map(row => [row.key, row]));
const book = s => {
  const bank = s.post({ action: 'create_account', name: 'Bank', subtype_key: 'current', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-12-01', opening_balance: '100' }).id;
  s.post({ action: 'create_recurring', name: 'Pay', subcategory_key: 'monthly-pay', from_account_id: '', to_account_id: bank, amount: '2500', amount_kind: 'fixed', frequency: 'monthly', day_of_month: '25', month_of_year: '', start_on: '2026-12-01' });
  return bank;
};

test('a row says what it stands on now', () => {
  const s = setup();
  const says = () => Object.fromEntries(Object.entries(rowsOf(s)).filter(([, row]) => row.value !== '').map(([key, row]) => [key, row.value]));
  assert.deepEqual(says(), { currency: '\u00a3 GBP', everyday: 'None yet', payday: 'Not set', rates: 'None yet', quotes: '6', copy: 'Not yet', about: 'Working normally' });
  withRates(s);
  book(s);
  s.post({ action: 'log_client_error', message: 'TypeError: x', stack: '', version: '0.54', section: 'home', kind: 'render', viewport: '375x812', online: true, agent: 'test', occurred_at: '2026-12-21T11:00:00.000Z' });
  assert.deepEqual(says(), { currency: '\u00a3 GBP', everyday: 'Bank', payday: 'Pay, 25th', rates: '\u00a31 = \u20b9115.00', quotes: '6', copy: 'Not yet', about: '1 problem' });
  assert.deepEqual([rowsOf(s).about.tone, rowsOf(s).rates.tone, rowsOf(s).import.section], ['warn', '', 'import:projects']);
  s.post({ action: 'update_setting', key: 'display_currency', value: 'INR' });
  assert.equal(rowsOf(s).currency.value, '\u20b9 INR');
});

test('the daily rates are switched on and off: the trigger goes, unless the email reminders still need it, and then it fetches nothing', () => {
  const triggers = [];
  const made = name => { const b = { getHandlerFunction: () => name, timeBased: () => b, everyDays: () => b, atHour: () => b, create: () => { triggers.push(b); return b; } }; return b; };
  const s = setup({ globals: { ScriptApp: { getProjectTriggers: () => triggers.slice(), newTrigger: made, deleteTrigger: one => { triggers.splice(triggers.indexOf(one), 1); } } } });
  const ctx = s.runtime.ctx;
  assert.equal(rowsOf(s).daily.on, false);
  s.post({ action: 'install_triggers' });
  assert.deepEqual([rowsOf(s).daily.on, ctx.ScriptApp.getProjectTriggers().length], [true, 1]);
  s.post({ action: 'remove_triggers' });
  assert.deepEqual([rowsOf(s).daily.on, ctx.ScriptApp.getProjectTriggers().length, ctx.dailyRatesOn_()], [false, 0, false]);
  // The trigger there for the emails alone: the run comes, and no rate is asked for.
  let asked = 0;
  ctx.fetchRatesToday_ = () => { asked += 1; return { ok: true, data: { added: 0 } }; };
  ctx.dailyRates();
  assert.equal(asked, 0);
  s.post({ action: 'install_triggers' });
  ctx.dailyRates();
  assert.equal(asked, 1);
  // With the reminders on, switching the rates off leaves the trigger the emails come from.
  ctx.remindersAllowed_ = () => true;
  ctx.settingValue_ = (real => key => (key === 'email_reminders' ? 'on' : real(key)))(ctx.settingValue_);
  s.post({ action: 'remove_triggers' });
  assert.deepEqual([rowsOf(s).daily.on, triggers.length], [false, 1]);
});

test('the email reminders are a switch once the owner has allowed them, and not there before', () => {
  assert.equal(rowsOf(setup()).emails, undefined);
  const s = setup();
  s.runtime.ctx.remindersAllowed_ = () => true;
  s.runtime.ctx.bumpDataVersion_();
  const row = rowsOf(s).emails;
  assert.deepEqual([row.control, row.setting, row.on], ['switch', 'email_reminders', false]);
});

test('the words of the cards are the server\u2019s, and About says what sign-in takes among the technical details', () => {
  const words = setup().view('view_settings').card_words;
  assert.deepEqual(Object.keys(words).sort(), ['about', 'rates']);
  assert.deepEqual(words.about.rows, [{ label: 'Home timezone', text: 'Europe/London' }, { label: 'Authenticator code', text: 'Off' }]);
  // With the code required, the answer says so at once: it is never the one kept from before.
  const on = setup({ properties: { TOTP_ENABLED: 'true' } });
  assert.equal(on.view('view_settings').card_words.about.rows[1].text, 'Required at sign-in');
  assert.match(read('api/app-read.gs'), /JSON\.stringify\(\[APP_VERSION, action, asked, tabs, versions_\(\)\.totp === true, versions_\(\)\.factory\]\)/);
});

test('a sentence about a missing exchange rate carries the way to Settings \u2192 Rates, on every screen that says it', () => {
  const s = setup();
  const link = { label: 'Open exchange rates', icon: 'coins', section: 'settings:rates' };
  assert.deepEqual(plain(s.runtime.ctx.ratesLink_()), link);
  // The section it names is one the list has.
  assert.ok(s.view('view_settings').sections.some(section => 'settings:' + section.key === link.section));
  for (const [action, params] of [['view_home', { month: '2026-12' }], ['view_accounts', {}], ['view_budget', { month: '2026-12' }], ['view_debts', { month: '2026-12' }], ['view_recurring', { month: '2026-12' }]]) {
    assert.deepEqual(s.view(action, params).note_link, link, action);
  }
  for (const file of ['api/home-core.gs', 'api/accounts-view.gs', 'api/budgets-core.gs', 'api/debts-core.gs', 'api/recurring-view.gs']) {
    const source = read(file);
    assert.match(source, /Fetch today\\u2019s rates in Settings\.',\n[^\n]*\n\s+note_link:\s+ratesLink_\(\),/, file);
  }
  assert.ok(read('api/insights-core.gs').includes("Fetch today\\u2019s rates in Settings.', link: ratesLink_() });"));
  // The local job's Home says the same (jobs/views/screens.py).
  assert.ok(read('jobs/views/screens.py').includes('"note_link": {"label": "Open exchange rates", "icon": "coins", "section": "settings:rates"},'));
  // Nowhere does a sentence send the user to Settings for rates without the way there.
  for (const file of fs.readdirSync(path.join(ROOT, 'api')).filter(name => name.endsWith('.gs'))) {
    for (const line of read('api/' + file).split('\n')) {
      if (!/^\s*note:.*rates in Settings\./.test(line) && !/notes\.push\(.*rates in Settings\./.test(line)) continue;
      assert.ok(/ratesLink_\(\)/.test(line) || /note_link:\s+ratesLink_\(\)/.test(read('api/' + file)), file);
    }
  }
});

test('an Insights view with an amount no rate reaches sends its warning with the way to Rates', () => {
  const s = setup();
  // Pounds have a rate; rupees have none.
  const sheet = s.runtime.ctx.ratesSheet_();
  const row = { rate_on: '2026-12-01', currency_code: 'GBP', rate: 68.42, source: 'script', id: '00000000-0000-4000-8000-000000000000', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', deleted_at: '' };
  sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  s.runtime.ctx.bumpDataVersion_();
  const account = (name, currency_code) => s.post({ action: 'create_account', name, subtype_key: 'current', institution: '', currency_code, ownership_percent: '100', tracking_from: '2026-07-01', opening_balance: '100' }).id;
  const bank = account('Bank', 'GBP'), rupees = account('Rupees', 'INR');
  s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: rupees, from_amount: '400', occurred_at: '2026-12-10T12:00' });
  s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '4', occurred_at: '2026-12-10T12:00' });
  const warn = s.view('view_insights').notes.filter(note => note.tone === 'warn' && /exchange rate/.test(note.text));
  assert.equal(warn.length, 1);
  assert.deepEqual(warn[0].link, { label: 'Open exchange rates', icon: 'coins', section: 'settings:rates' });
  assert.match(s.view('view_home', { month: '2026-12' }).note, /Fetch today\u2019s rates in Settings\.$/);
});

test('Import is a row of Settings, and Back from an import opened there goes to Settings', () => {
  const back = setup().view('view_import').backs.find(entry => entry.section === 'settings');
  assert.deepEqual(back, { section: 'settings', label: 'Back to Settings', target: 'settings' });
});

test('the version is 0.54, in the backend, the page and the worker', () => {
  assert.match(read('api/app-config.gs'), /const APP_VERSION {5}= '1\.16';/);
  assert.match(read('app/index.html'), /var LEDGER_VERSION = '1\.16';/);
  assert.match(read('app/sw.js'), /const VERSION = '1\.16';/);
  assert.equal(gasRuntime().get({ action: 'ping' }).data.version, '1.16');
});
