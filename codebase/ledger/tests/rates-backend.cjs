// Task 04, server side: rates, conversion, the daily fetch and settings.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday
const QUOTES = { 'GC=F': 3634.6, 'GBP=X': 0.783, 'INR=X': 92.36 };

// A runtime with the lookups seeded and a fake rates source.
function setup({ quotes = QUOTES, now = NOON } = {}) {
  const clock = { now };
  const source = { quotes: { ...quotes }, calls: [], throws: false, status: 200 };
  const triggers = [];
  const scriptApp = { allowed: true };
  const runtime = gasRuntime({
    clock,
    globals: {
      UrlFetchApp: { fetch: (url, options) => {
        source.calls.push({ url, options });
        if (source.throws) throw new Error('network');
        const symbol = decodeURIComponent(url.split('/chart/')[1].split('?')[0]);
        const price = source.quotes[symbol];
        return {
          getResponseCode: () => source.status,
          getContentText: () => (price === undefined ? '{"chart":{"result":null,"error":{}}}' : JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: price } }] } })),
        };
      } },
      ScriptApp: {
        getProjectTriggers: () => { if (!scriptApp.allowed) throw new Error('scope'); return triggers.map(handler => ({ getHandlerFunction: () => handler })); },
        newTrigger: handler => { const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, create: () => { triggers.push(handler); } }; return b; },
      },
    },
  });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  return { runtime, clock, source, triggers, scriptApp };
}
const tab = (runtime, name) => runtime.sheets.find(sheet => sheet.name === name);
const objects = (runtime, name) => {
  const sheet = tab(runtime, name);
  if (!sheet) return [];
  const [headers, ...rows] = sheet.rows;
  return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
};
// Puts rate rows straight into the tab, as the sheet would hold them.
function store(runtime, rows) {
  const sheet = runtime.ctx.ratesSheet_();
  const headers = sheet.rows[0];
  rows.forEach(([rate_on, currency_code, rate, source = 'script']) => {
    const row = { rate_on, currency_code, rate, source, id: 'x', created_at: 'x', updated_at: 'x', deleted_at: '' };
    sheet.rows.push(headers.map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
}
const throwsCode = (fn, code) => assert.throws(fn, error => error.message === code);

test('convert_ turns £100 into ₹11,500.00 at 68.42 and 7868.30 per gram', () => {
  const { runtime } = setup();
  store(runtime, [['2026-12-18', 'GBP', 68.42], ['2026-12-18', 'INR', 7868.30]]);
  assert.equal(runtime.ctx.convert_(100, 'GBP', 'INR', '2026-12-18').toFixed(2), '11500.00');
});

test('convert_ in the same currency returns the amount and reads nothing', () => {
  const { runtime } = setup();
  const before = runtime.sheets.reduce((n, sheet) => n + sheet.reads, 0);
  assert.equal(runtime.ctx.convert_(42.5, 'GBP', 'GBP', '2026-12-18'), 42.5);
  assert.equal(runtime.sheets.reduce((n, sheet) => n + sheet.reads, 0), before);
});

test('convert_ to gold divides by the rate, and from gold multiplies', () => {
  const { runtime } = setup();
  store(runtime, [['2026-12-18', 'GBP', 68.42]]);
  assert.equal(runtime.ctx.convert_(684.2, 'GBP', 'XAU', '2026-12-18').toFixed(6), '10.000000');
  assert.equal(runtime.ctx.convert_(2, 'XAU', 'GBP', '2026-12-18').toFixed(2), '136.84');
  assert.equal(runtime.ctx.rateOn_('XAU', '1990-01-01'), 1);
});

test('rateOn_ uses the latest rate on or before the date', () => {
  const { runtime } = setup();
  store(runtime, [['2026-12-17', 'GBP', 68.10], ['2026-12-18', 'GBP', 68.42], ['2026-12-21', 'GBP', 69.00]]);
  assert.equal(runtime.ctx.rateOn_('GBP', '2026-12-20'), 68.42);   // Sunday → Friday
  assert.equal(runtime.ctx.rateOn_('GBP', '2026-12-18'), 68.42);
  assert.equal(runtime.ctx.rateOn_('GBP', '2027-06-01'), 69.00);
  // A date cell read back from the sheet as a Date.
  assert.equal(runtime.ctx.rateOn_('GBP', new Date('2026-12-19T00:00:00Z')), 68.42);
});

test('rateOn_ before the first stored date, or for an unknown currency, is no_rate', () => {
  const { runtime } = setup();
  store(runtime, [['2026-12-18', 'GBP', 68.42]]);
  throwsCode(() => runtime.ctx.rateOn_('GBP', '2026-12-17'), 'no_rate');
  throwsCode(() => runtime.ctx.rateOn_('INR', '2026-12-18'), 'no_rate');
  throwsCode(() => runtime.ctx.convert_(1, 'GBP', 'INR', '2026-12-18'), 'no_rate');
});

test('rateOn_ ignores deleted rows and unusable rates', () => {
  const { runtime } = setup();
  store(runtime, [['2026-12-17', 'GBP', 68.10], ['2026-12-18', 'GBP', 0], ['2026-12-18', 'GBP', 'abc']]);
  const sheet = tab(runtime, 'exchange_rates');
  const headers = sheet.rows[0];
  const dead = headers.map(h => ({ rate_on: '2026-12-18', currency_code: 'GBP', rate: 99, source: 'script', deleted_at: '2026-12-18T00:00:00.000Z' })[h] ?? '');
  sheet.rows.push(dead);
  runtime.ctx.bumpDataVersion_();
  assert.equal(runtime.ctx.rateOn_('GBP', '2026-12-18'), 68.10);
});

test('fetch_rates_today writes one row per active currency except gold', () => {
  const { runtime, source } = setup();
  const response = runtime.post({ action: 'fetch_rates_today' });
  assert.deepEqual(response, { ok: true, data: { rate_on: '2026-12-21', added: 2 } });
  const rows = objects(runtime, 'exchange_rates');
  assert.deepEqual(rows.map(r => [r.rate_on, r.currency_code, r.source]), [['2026-12-21', 'GBP', 'script'], ['2026-12-21', 'INR', 'script']]);
  const perGram = 3634.6 / 31.1034768;
  assert.equal(rows[0].rate, Number((perGram * 0.783).toFixed(8)));
  assert.equal(rows[1].rate, Number((perGram * 92.36).toFixed(8)));
  // INR per gram ÷ GBP per gram is the GBP/INR rate.
  assert.equal((rows[1].rate / rows[0].rate).toFixed(3), (92.36 / 0.783).toFixed(3));
  for (const row of rows) { assert.match(row.id, /^[0-9a-f-]{36}$/); assert.equal(row.deleted_at, ''); assert.ok(row.created_at); }
  for (const call of source.calls) assert.equal(call.options.muteHttpExceptions, true);
  assert.deepEqual(source.calls.map(c => decodeURIComponent(c.url.split('/chart/')[1].split('?')[0])), ['GC=F', 'GBP=X', 'INR=X']);
});

test('fetch_rates_today uses today in the home timezone', () => {
  // 23:30 UTC on 30 June is already 1 July in London (BST).
  const { runtime } = setup({ now: Date.parse('2026-06-30T23:30:00Z') });
  assert.equal(runtime.post({ action: 'fetch_rates_today' }).data.rate_on, '2026-07-01');
});

test('fetch_rates_today writes nothing when one currency is missing', () => {
  const { runtime } = setup({ quotes: { 'GC=F': 3634.6, 'GBP=X': 0.783 } });
  const response = runtime.post({ action: 'fetch_rates_today' });
  assert.equal(response.ok, false);
  assert.equal(response.error, 'rates_fetch_failed');
  assert.ok(response.message.length > 0);
  assert.equal(objects(runtime, 'exchange_rates').length, 0);
  assert.ok(runtime.logs.some(line => line.includes('missing_currency=INR')));
});

test('fetch_rates_today twice in a day adds nothing the second time', () => {
  const { runtime, source } = setup();
  runtime.post({ action: 'fetch_rates_today' });
  const first = JSON.stringify(tab(runtime, 'exchange_rates').rows);
  const calls = source.calls.length;
  source.quotes['GC=F'] = 9999;
  assert.deepEqual(runtime.post({ action: 'fetch_rates_today' }).data, { rate_on: '2026-12-21', added: 0 });
  assert.equal(JSON.stringify(tab(runtime, 'exchange_rates').rows), first);
  assert.equal(source.calls.length, calls);
});

test('fetch_rates_today leaves the sheet alone when the source fails', () => {
  for (const breakIt of [s => { s.throws = true; }, s => { s.status = 500; }, s => { s.quotes['GC=F'] = 0; }, s => { delete s.quotes['GC=F']; }]) {
    const { runtime, source } = setup();
    breakIt(source);
    const response = runtime.post({ action: 'fetch_rates_today' });
    assert.equal(response.error, 'rates_fetch_failed');
    assert.equal(objects(runtime, 'exchange_rates').length, 0);
  }
});

test('the daily trigger function adds the set and drops cached views', () => {
  const { runtime } = setup();
  const version = runtime.ctx.dataVersion_();
  runtime.ctx.dailyRates();
  assert.equal(objects(runtime, 'exchange_rates').length, 2);
  assert.equal(runtime.ctx.dataVersion_(), version + 1);
  runtime.ctx.dailyRates();
  assert.equal(objects(runtime, 'exchange_rates').length, 2);
  assert.equal(runtime.ctx.dataVersion_(), version + 1);
  assert.equal(runtime.lock.releases >= 2, true);
});

test('install_triggers twice leaves one trigger', () => {
  const { runtime, triggers } = setup();
  assert.deepEqual(runtime.post({ action: 'install_triggers' }).data, { installed: 1 });
  assert.deepEqual(runtime.post({ action: 'install_triggers' }).data, { installed: 0 });
  assert.deepEqual(triggers, ['dailyRates']);
  assert.equal(runtime.get({ action: 'view_settings' }).data.daily_fetch, true);
});

test('install_triggers without the permission fails cleanly', () => {
  const { runtime, triggers, scriptApp } = setup();
  scriptApp.allowed = false;
  const response = runtime.post({ action: 'install_triggers' });
  assert.equal(response.error, 'triggers_not_authorized');
  assert.equal(triggers.length, 0);
  assert.equal(runtime.get({ action: 'view_settings' }).data.daily_fetch, false);
});

test('stale is false at two days old and true at three', () => {
  let { runtime } = setup();
  store(runtime, [['2026-12-19', 'GBP', 68.42], ['2026-12-19', 'INR', 7868.30]]);
  let data = runtime.get({ action: 'view_settings' }).data;
  assert.equal(data.rates.stale, false);
  assert.equal(data.header.note, '');
  ({ runtime } = setup());
  store(runtime, [['2026-12-18', 'GBP', 68.42], ['2026-12-18', 'INR', 7868.30]]);
  data = runtime.get({ action: 'view_settings' }).data;
  assert.equal(data.rates.stale, true);
  assert.equal(data.header.note, 'rates as of 18 Dec');
  assert.ok(data.rates.stale_text.length > 0);
  assert.equal(data.rates.as_of_text, 'Fri 18 Dec 2026');
});

test('view_settings before anything is stored gives defaults and no rates', () => {
  const { runtime } = setup();
  const data = runtime.get({ action: 'view_settings' }).data;
  assert.deepEqual(data.settings.map(s => [s.key, s.value, s.text, s.input]), [
    ['display_currency', 'GBP', 'GBP', 'choice'],
    ['home_timezone', 'Europe/London', 'Europe/London', ''],
    ['planning_rate_GBP_INR', '', 'Not set', 'number'],
  ]);
  assert.deepEqual(data.settings[0].options.map(o => o.value), ['GBP', 'INR', 'XAU']);
  assert.deepEqual(data.header, { display_currency: 'GBP', note: '' });
  assert.equal(data.rates.as_of, '');
  assert.equal(data.rates.stale, false);
  assert.equal(data.rates.has_today, false);
  assert.deepEqual(data.rates.rows, []);
  assert.equal(data.daily_fetch, false);
});

test('view_settings shows the newest set per gram and per pound', () => {
  const { runtime } = setup();
  store(runtime, [['2026-12-18', 'GBP', 60], ['2026-12-18', 'INR', 6000], ['2026-12-21', 'GBP', 68.42], ['2026-12-21', 'INR', 7868.30]]);
  const rates = runtime.get({ action: 'view_settings' }).data.rates;
  assert.equal(rates.as_of, '2026-12-21');
  assert.equal(rates.has_today, true);
  assert.equal(rates.source, 'script');
  assert.equal(rates.base_label, 'Per £1');
  assert.deepEqual(JSON.parse(JSON.stringify(rates.rows)), [
    { currency_code: 'GBP', per_gram_text: '68.42', per_base_text: '1.0000' },
    { currency_code: 'INR', per_gram_text: '7,868.30', per_base_text: '115.0000' },
  ]);
});

test('update_setting saves, updates in place and reaches the header', () => {
  const { runtime } = setup();
  assert.deepEqual(runtime.post({ action: 'update_setting', key: 'display_currency', value: 'INR' }).data, { key: 'display_currency', value: 'INR' });
  assert.equal(runtime.get({ action: 'view_settings' }).data.header.display_currency, 'INR');
  const first = objects(runtime, 'settings')[0];
  runtime.post({ action: 'update_setting', key: 'display_currency', value: 'GBP' });
  const rows = objects(runtime, 'settings');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].value, 'GBP');
  assert.equal(rows[0].id, first.id);
  assert.ok(rows[0].updated_at > first.updated_at);
  runtime.post({ action: 'update_setting', key: 'planning_rate_GBP_INR', value: ' 115 ' });
  assert.equal(runtime.get({ action: 'view_settings' }).data.settings[2].text, '₹115 = £1');
  runtime.post({ action: 'update_setting', key: 'planning_rate_GBP_INR', value: '' });
  assert.equal(runtime.get({ action: 'view_settings' }).data.settings[2].text, 'Not set');
  assert.equal(runtime.post({ action: 'update_setting', key: 'home_timezone', value: 'Asia/Kolkata' }).ok, true);
});

test('update_setting refuses a bad key or value and saves nothing', () => {
  const { runtime } = setup();
  const sheet = tab(runtime, 'currencies');
  const headers = sheet.rows[0];
  sheet.rows.find(r => r[headers.indexOf('currency_code')] === 'INR')[headers.indexOf('is_active')] = false;
  runtime.ctx.bumpDataVersion_();
  const bad = [
    ['display_currency', 'INR', 'setting_invalid'],        // inactive
    ['display_currency', 'USD', 'setting_invalid'],
    ['display_currency', '', 'setting_invalid'],
    ['home_timezone', 'Mars/Olympus', 'setting_invalid'],
    ['home_timezone', '', 'setting_invalid'],
    ['planning_rate_GBP_INR', '-5', 'setting_invalid'],
    ['planning_rate_GBP_INR', '0', 'setting_invalid'],
    ['planning_rate_GBP_INR', '=1+1', 'setting_invalid'],
    ['planning_rate_GBP_INR', 'abc', 'setting_invalid'],
    ['nope', '1', 'setting_unknown'],
    ['constructor', '1', 'setting_unknown'],
    [undefined, '1', 'setting_unknown'],
  ];
  for (const [key, value, code] of bad) {
    const response = runtime.post({ action: 'update_setting', key, value });
    assert.equal(response.error, code, `${key}=${value}`);
    assert.ok(response.message.length > 0);
  }
  assert.equal(objects(runtime, 'settings').length, 0);
});

test('the new actions need a session', () => {
  const { runtime } = setup();
  assert.equal(runtime.anon.get({ action: 'view_settings' }).error, 'auth');
  for (const action of ['fetch_rates_today', 'update_setting', 'install_triggers']) assert.equal(runtime.anon.post({ action }).error, 'auth');
  assert.equal(objects(runtime, 'exchange_rates').length, 0);
});

test('conversion happens in one place', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.resolve(__dirname, '../api');
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.gs') && f !== 'rates-utils.gs')) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.equal(/rateIndex_\(|readRates_\(\)\s*\[/.test(source), false, file);
  }
});
