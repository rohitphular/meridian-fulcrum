// 0.83, the page: Forecast is drawn from what the server sent and works nothing
// out. Every name is invented.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const load = file => import(pathToFileURL(path.join(__dirname, '..', file)).href);
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replaceAll('&amp;', '&');

test('the period, the warning, the figures, each account and each day are what the server sent, with names escaped', async () => {
  const runtime = gasRuntime({ clock: { now: Date.parse('2026-12-15T10:00:00Z') } });
  seedEmpty(runtime);
  const ok = (action, fields) => { const answer = runtime.post({ action, ...fields }); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const get = (params = {}) => JSON.parse(JSON.stringify(runtime.get({ action: 'view_forecast', ...params }))).data;
  const { forecastPage, forecastReadable } = await load('app/sections/forecast.js');
  const drawn = data => forecastPage({ status: 'ok', data, message: '', span: '' });

  assert.match(text(drawn(get())), /There is no open bank or cash account/);
  const bank = ok('create_account', { name: 'Every <b>day</b>', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '100' }).id;
  assert.match(text(drawn(get())), /Nothing is expected in these days/);
  ok('create_recurring', { name: 'Rent & rates', subcategory_key: 'rent', from_account_id: bank, amount: '130', frequency: 'monthly', day_of_month: '20', start_on: '2026-12-01' });
  const data = get({ span: '30' });
  assert.equal(forecastReadable(data), true);
  const html = drawn(data);
  assert.ok(html.includes('Every &lt;b&gt;day') && !html.includes('<b>day'));
  assert.match(html, /<select id="fcSpan"[^>]*>.*<option value="30" selected>Next 30 days<\/option>/s);
  assert.match(html, /<div class="msg warn" role="status">/);
  assert.ok(text(html).includes('is expected to go below zero on 20 Dec 2026, and to be £30 short at its lowest.'));
  assert.match(html, /<div class="amt neg">/);
  assert.match(html, /<div class="m neg">Every/);
  assert.ok(text(html).includes('Sun 20 Dec 2026') && text(html).includes('Rent & rates'));
  assert.ok(forecastPage({ status: 'failed', message: 'No answer.' }).includes('id="fcRetry"'));
  for (const bad of [null, {}, { ...data, span: null }, { ...data, list: {} }, { ...data, days: [1] }, { ...data, warnings: '' }]) assert.equal(forecastReadable(bad), false);
});
