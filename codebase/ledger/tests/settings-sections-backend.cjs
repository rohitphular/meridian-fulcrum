// 0.53, server side: Settings is a list of sections. Every section is named by
// ONE word, every card of the screen belongs to exactly one section, and the
// other screens send the user to the section that has what they need.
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

test('view_settings lists the sections: five of them (People left in 0.54), each named by a single word, in the order of the list', () => {
  const s = setup();
  const data = s.view('view_settings');
  assert.deepEqual(data.sections.map(section => [section.key, section.label]), [['general', 'General'], ['rates', 'Rates'], ['data', 'Data'], ['security', 'Security'], ['about', 'About']]);
  // Who spending is for is a screen of its own since 0.54: a link to the section it was opens that screen.
  assert.deepEqual(data.moved, { people: 'beneficiaries' });
  // The rule the owner asked for, held for every section there is or ever will be: one word, no space in it.
  for (const section of data.sections) assert.match(section.label, /^\S+$/, `"${section.label}" is one word`);
  for (const section of s.runtime.ctx.settingsSectionDefs_()) assert.match(section.label, /^\S+$/, `"${section.label}" is one word`);
  // The way back to the list on a phone is one word too, and the list has a name for a screen reader.
  assert.match(data.back_label, /^\S+$/);
  assert.equal(data.nav_label, 'Settings sections');
  for (const section of data.sections) {
    assert.deepEqual(Object.keys(section).sort(), ['cards', 'icon', 'key', 'label', 'summary']);
    assert.match(section.key, /^[a-z]+$/);
    assert.ok(typeof section.summary === 'string' && section.summary !== '', section.key + ' has a line under its name');
  }
  assert.equal(new Set(data.sections.map(section => section.key)).size, data.sections.length);
});

test('every card of Settings is in exactly one section, and every section draws an icon the page has', () => {
  const s = setup();
  const data = s.view('view_settings');
  const placed = data.sections.flatMap(section => section.cards);
  const cards = Array.from(s.runtime.ctx.settingsCards_());
  assert.deepEqual(placed.slice().sort(), cards.slice().sort());
  assert.equal(new Set(placed).size, placed.length, 'no card is in two sections');
  assert.deepEqual(Object.fromEntries(data.sections.map(section => [section.key, section.cards])), {
    general: ['preferences', 'appearance'], rates: ['rates'], data: ['sync', 'import', 'reset'], security: ['security'], about: ['connection', 'problems'],
  });
  // The page draws exactly these cards: its list and the server's are the same.
  const page = /const CARDS = \{([\s\S]*?)\n\};/.exec(read('app/sections/settings.js'))[1];
  assert.deepEqual([...page.matchAll(/^ {2}([a-z]+):/gm)].map(match => match[1]).sort(), cards.slice().sort());
  const icons = read('_shared/icons.js');
  for (const section of data.sections) assert.match(icons, new RegExp(`\\n  ${section.icon}: '`), section.icon);
});

test('a section left with no card is not sent', () => {
  const s = setup();
  const some = plain(s.runtime.ctx.settingsSections_({}, ['sync']));
  assert.deepEqual(some.map(section => [section.key, section.cards]), [['general', ['preferences', 'appearance']], ['rates', ['rates']], ['data', ['import', 'reset']], ['security', ['security']], ['about', ['connection', 'problems']]]);
  assert.deepEqual(plain(s.runtime.ctx.settingsSections_({}, Array.from(s.runtime.ctx.settingsCards_()))), []);
  // A line that was not given is empty, never the word undefined.
  assert.deepEqual(some.map(section => section.summary), ['', '', '', '', '']);
});

test('the line under each section says what is in it now', () => {
  const s = setup();
  const lines = () => Object.fromEntries(s.view('view_settings').sections.map(section => [section.key, section.summary]));
  assert.deepEqual(lines(), { general: 'GBP \u00b7 Europe/London', rates: 'No rates yet', data: '0 transactions in the sheet', security: 'Lock, session and sign-in', about: 'Version 0.97 \u00b7 no problems' });
  withRates(s);
  s.post({ action: 'create_beneficiary', beneficiary_value: 'Asha' });
  const bank = s.post({ action: 'create_account', name: 'Bank', subtype_key: 'current', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-12-01', opening_balance: '100' }).id;
  s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: bank, from_amount: '4', occurred_at: '2026-12-10T12:00' });
  s.post({ action: 'log_client_error', message: 'TypeError: x', stack: '', version: '0.54', section: 'home', kind: 'render', viewport: '375x812', online: true, agent: 'test', occurred_at: '2026-12-21T11:00:00.000Z' });
  assert.deepEqual(lines(), { general: 'GBP \u00b7 Europe/London', rates: 'As of Mon 21 Dec 2026', data: '1 transaction in the sheet', security: 'Lock, session and sign-in', about: 'Version 0.97 \u00b7 1 problem' });
});

test('the cards the page used to name are named by the server, and Security says what sign-in takes', () => {
  const s = setup();
  const words = s.view('view_settings').card_words;
  assert.deepEqual(Object.keys(words).sort(), ['appearance', 'connection', 'preferences', 'rates', 'security']);
  assert.deepEqual([words.preferences.title, words.rates.title, words.security.title, words.connection.title], ['Preferences', 'Exchange rates', 'Lock and sign-in', 'Connection']);
  assert.deepEqual(words.security.rows, [{ label: 'Authenticator code', text: 'Off' }]);
  assert.deepEqual([words.security.session_label, words.security.lock_label], ['Session', 'Lock now']);
  // With the code required, the answer says so at once: it is never the one kept from before.
  const on = setup({ properties: { TOTP_ENABLED: 'true' } });
  assert.deepEqual(on.view('view_settings').card_words.security.rows, [{ label: 'Authenticator code', text: 'Required at sign-in' }]);
  assert.match(read('api/app-read.gs'), /JSON\.stringify\(\[APP_VERSION, action, asked, tabs, versions_\(\)\.totp === true, versions_\(\)\.factory\]\)/);
});

test('a sentence about a missing exchange rate carries the way to Settings \u2192 Rates, on every screen that says it', () => {
  const s = setup();
  const link = { label: 'Open Rates', icon: 'coins', section: 'settings:rates' };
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
  assert.ok(read('jobs/views/screens.py').includes('"note_link": {"label": "Open Rates", "icon": "coins", "section": "settings:rates"},'));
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
  assert.deepEqual(warn[0].link, { label: 'Open Rates', icon: 'coins', section: 'settings:rates' });
  assert.match(s.view('view_home', { month: '2026-12' }).note, /Fetch today\u2019s rates in Settings\.$/);
});

test('Import is in Data, and Back from an import opened in Settings goes to that section', () => {
  const s = setup();
  const data = s.view('view_settings');
  assert.ok(data.sections.find(section => section.key === 'data').cards.includes('import'));
  const back = s.view('view_import').backs.find(entry => entry.section === 'settings');
  assert.deepEqual(back, { section: 'settings', label: 'Back to Settings', target: 'settings:data' });
  assert.match(read('api/settings-sections.gs'), /const SETTINGS_DATA_TARGET {2}= 'settings:data';/);
});

test('the version is 0.54, in the backend, the page and the worker', () => {
  assert.match(read('api/app-config.gs'), /const APP_VERSION {5}= '0\.97';/);
  assert.match(read('app/index.html'), /var LEDGER_VERSION = '0\.97';/);
  assert.match(read('app/sw.js'), /const VERSION = '0\.97';/);
  assert.equal(gasRuntime().get({ action: 'ping' }).data.version, '0.97');
});
