// Version 0.47, server side: an import of older transactions fetches the
// exchange rates of their days itself (api/rates-backfill.gs). The rule stays
// "the rate of the day, else the latest earlier one"; nothing depends on a sync.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const NOON = Date.parse('2026-12-21T12:00:00Z');   // a Monday; London is on GMT
const WARNING = /There is no exchange rate for INR/;
const DAY = 86400;

// The source: daily closes per symbol, as Yahoo's chart answers a range. `gaps` are days it has no bar for.
function source({ gaps = {}, down = [], status = 200 } = {}) {
  const s = { calls: [], gaps, down, status, throws: false };
  s.fetch = (url, options) => {
    s.calls.push({ url, options });
    if (s.throws) throw new Error('network');
    const symbol = decodeURIComponent(url.split('/chart/')[1].split('?')[0]);
    const query = new URL(url).searchParams;
    if (s.down.includes(symbol)) return { getResponseCode: () => 404, getContentText: () => '{"chart":{"result":null,"error":{}}}' };
    // A request for today's price alone (the daily fetch) has no range.
    if (!query.has('period1')) return { getResponseCode: () => s.status, getContentText: () => JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: { 'GC=F': 2650, 'GBP=X': 0.79, 'INR=X': 84.1 }[symbol] } }] } }) };
    const from = Number(query.get('period1')), to = Number(query.get('period2'));
    const stamps = [], closes = [];
    for (let t = Math.ceil(from / DAY) * DAY; t < to; t += DAY) {
      const day = new Date(t * 1000).toISOString().slice(0, 10);
      const weekday = new Date(t * 1000).getUTCDay();
      if (weekday === 0 || weekday === 6 || (s.gaps[symbol] ?? []).includes(day)) continue;
      // Noon UTC is the same day in London and in New York.
      stamps.push(t + DAY / 2);
      closes.push({ 'GC=F': 2600, 'GBP=X': 0.8, 'INR=X': 84 }[symbol] + Number(day.slice(8)) / 100);
    }
    const zone = symbol === 'GC=F' ? 'America/New_York' : 'Europe/London';
    return { getResponseCode: () => s.status, getContentText: () => JSON.stringify({ chart: { result: [{ meta: { exchangeTimezoneName: zone }, timestamp: stamps, indicators: { quote: [{ close: closes }] } }] } }) };
  };
  return s;
}

// A book with a pound account and a rupee account, shown in pounds, and rates from 1 December 2026 only.
function book(options = {}) {
  const clock = { now: NOON };
  const src = source(options);
  const runtime = gasRuntime({ clock, globals: { UrlFetchApp: { fetch: src.fetch } } });
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const ok = answer => { assert.equal(answer.ok, true, JSON.stringify(answer).slice(0, 300)); return answer.data; };
  ok(post({ action: 'seed_lookups' }));
  const rates = runtime.ctx.ratesSheet_();
  for (const [rate_on, currency_code, rate] of [['2026-12-01', 'GBP', 68.42], ['2026-12-01', 'INR', 7868.3]]) runtime.ctx.appendObject_(rates, runtime.ctx.stampCreate_({ rate_on, currency_code, rate, source: 'script' }));
  runtime.ctx.bumpDataVersion_();
  const account = fields => ok(post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2024-01-01', opening_balance: '0', ...fields })).id;
  const ids = { bank: account({ name: 'Bank' }), rupees: account({ name: 'Rupees', subtype_key: 'savings', currency_code: 'INR', opening_balance: '50000' }) };
  const tab = name => runtime.sheets.find(sheet => sheet.name === name);
  const stored = () => { const [head, ...rows] = tab('exchange_rates').rows; return rows.map(row => Object.fromEntries(head.map((h, i) => [h, row[i]]))); };
  const days = () => [...new Set(stored().map(row => runtime.ctx.dayText_(row.rate_on)))].sort();
  const file = text => {
    const seen = ok(post({ action: 'preview_import_file', type: 'transactions', text }));
    return post({ action: 'commit_import_file', type: 'transactions', text, preview_id: seen.preview_id, request_id: crypto.randomUUID() });
  };
  const insight = () => ok(runtime.get({ action: 'view_insight', view: 'spending', span: '12m' }));
  return { runtime, clock, src, post, ok, ids, tab, stored, days, file, insight };
}
const SEPTEMBER = 'Date,Account,Category,Amount\n2026-09-08,Rupees,Groceries,-1250\n2026-09-12,Rupees,Groceries,-640\n2026-09-15,Bank,Groceries,-20\n';

test('rupee transactions imported for dates before the first rate: the server fetches those days itself, and Insights has no warning left', () => {
  const b = book();
  const answer = b.file(SEPTEMBER);
  const data = b.ok(answer);
  assert.equal(data.imported, 3);
  // One request per symbol for the whole span, a week before the first date to the last: never one per day.
  assert.deepEqual(b.src.calls.map(call => decodeURIComponent(call.url.split('/chart/')[1].split('?')[0])), ['GC=F', 'GBP=X', 'INR=X']);
  for (const call of b.src.calls) {
    const query = new URL(call.url).searchParams;
    assert.equal(query.get('interval'), '1d');
    assert.deepEqual([new Date(query.get('period1') * 1000).toISOString().slice(0, 10), new Date(query.get('period2') * 1000).toISOString().slice(0, 10)], ['2026-08-31', '2026-09-14']);
    assert.equal(call.options.muteHttpExceptions, true);
  }
  // Every trading day of the span has a whole set now (1 to 12 September, weekdays), and the day there already was is untouched.
  assert.deepEqual(b.days(), ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11', '2026-12-01']);
  const added = b.stored().filter(row => b.runtime.ctx.dayText_(row.rate_on) < '2026-12-01');
  assert.equal(added.length, 18);
  for (const row of added) assert.deepEqual([row.source, typeof row.rate === 'number' && row.rate > 0, String(row.id).length > 10, row.deleted_at], ['script', true, true, '']);
  // The same arithmetic as the daily fetch: gold per gram times the currency per dollar, to 8 places.
  const on = (day, code) => added.find(row => b.runtime.ctx.dayText_(row.rate_on) === day && row.currency_code === code).rate;
  assert.equal(on('2026-09-08', 'INR'), Number(((2600.08 / 31.1034768) * 84.08).toFixed(8)));
  assert.equal(on('2026-09-08', 'GBP'), Number(((2600.08 / 31.1034768) * 0.88).toFixed(8)));
  // Saturday the 12th has no set of its own: it is converted at Friday's, the latest earlier one.
  assert.equal(JSON.stringify(b.runtime.ctx.ratePair_('INR', 'GBP', '2026-09-12')), JSON.stringify(b.runtime.ctx.ratePair_('INR', 'GBP', '2026-09-11')));
  // What the answer says, and what the screens say.
  assert.deepEqual(data.rates, { added: 9, remaining: 0 });
  assert.match(data.message, /^Imported 3 transactions\..* Exchange rates were added for 9 earlier days\.$/);
  assert.deepEqual(answer.changed.slice().sort(), ['exchange_rates', 'transaction_beneficiaries', 'transactions'].filter(name => answer.changed.includes(name)));
  assert.ok(answer.changed.includes('exchange_rates'));
  assert.equal(b.insight().notes.some(note => WARNING.test(note.text)), false);
  assert.equal(WARNING.test(JSON.stringify(b.ok(b.runtime.get({ action: 'view_transactions', month: '2026-09' })))), false);
  // No rate, amount or key is logged.
  // (The whole prices, on their own: a row's random id may hold the digits 2600, which failed this test once.)
  assert.equal(b.runtime.logs.some(line => /(?<![\w-])(7868\.3|84\.08|2600\.08|2600)(?![\w-])/.test(line)), false);
  assert.ok(b.runtime.logs.some(line => /^backfillRates_: wanted=2 added_days=9 rows=18 remaining=0$/.test(line)));
});

test('without the fetch those amounts would be left out: the warning is the server\u2019s, and it is gone only because the rates are there', () => {
  const b = book();
  b.src.throws = true;
  const data = b.ok(b.file(SEPTEMBER));
  assert.equal(data.imported, 3, 'the import itself is never refused for it');
  assert.deepEqual(data.rates, { added: 0, remaining: 2 });
  assert.match(data.message, /The exchange rates for 2 earlier dates could not be fetched, so those amounts are left out of the totals for now\. They are tried again with the daily fetch, or when you fetch today\u2019s rates in Settings\.$/);
  assert.deepEqual(b.days(), ['2026-12-01']);
  assert.equal(b.insight().notes.some(note => WARNING.test(note.text)), true);
  // The daily fetch tries again, and this time the source answers.
  b.src.throws = false;
  b.runtime.ctx.dailyRates();
  assert.ok(b.days().includes('2026-09-08') && b.days().includes('2026-12-21'));
  assert.equal(b.insight().notes.some(note => WARNING.test(note.text)), false);
});

test('Fetch today\u2019s rates in Settings fills the earlier dates too, and says so', () => {
  const b = book();
  b.src.throws = true;
  b.ok(b.file(SEPTEMBER));
  b.src.throws = false;
  const data = b.ok(b.post({ action: 'fetch_rates_today' }));
  assert.deepEqual([data.rate_on, data.added, data.rates], ['2026-12-21', 2, { added: 9, remaining: 0 }]);
  assert.equal(data.message, 'Exchange rates were added for 9 earlier days.');
  // Nothing more to fetch: the next press asks the source for nothing.
  const calls = b.src.calls.length;
  const again = b.ok(b.post({ action: 'fetch_rates_today' }));
  assert.deepEqual([again.added, 'rates' in again, b.src.calls.length], [0, false, calls]);
});

test('an import that needs no rate asks the source for nothing', () => {
  const b = book();
  // Pounds shown in pounds, and rupees on a day that has a rate on or before it.
  const data = b.ok(b.file('Date,Account,Category,Amount\n2026-09-15,Bank,Groceries,-20\n2026-12-05,Rupees,Groceries,-640\n'));
  assert.deepEqual([data.imported, 'rates' in data, b.src.calls.length], [2, false, 0]);
  assert.equal(/rate/i.test(data.message), false);
});

test('a day is whole or it is nothing, and a rate that is there is never changed', () => {
  // The source has no rupee price for the 8th: that day gets no set, and the 7th's is used for it.
  const b = book({ gaps: { 'INR=X': ['2026-09-08'] } });
  const before = JSON.stringify(b.stored());
  // A set someone already wrote for the 9th, with figures the source does not have.
  for (const [code, rate] of [['GBP', 70], ['INR', 7000]]) b.runtime.ctx.appendObject_(b.runtime.ctx.ratesSheet_(), b.runtime.ctx.stampCreate_({ rate_on: '2026-09-09', currency_code: code, rate, source: 'local' }));
  b.runtime.ctx.bumpDataVersion_();
  const data = b.ok(b.file(SEPTEMBER));
  assert.equal(b.days().includes('2026-09-08'), false);
  assert.deepEqual(b.stored().filter(row => b.runtime.ctx.dayText_(row.rate_on) === '2026-09-09').map(row => [row.currency_code, row.rate, row.source]), [['GBP', 70, 'local'], ['INR', 7000, 'local']]);
  // The 12th now has the 9th before it, so only the 8th needed a rate: the week before it is fetched, less the day with no set.
  assert.deepEqual(data.rates, { added: 5, remaining: 0 });
  assert.equal(JSON.stringify(b.stored().slice(0, 2)), before, 'December\u2019s rows are as they were');
  assert.equal(b.insight().notes.some(note => WARNING.test(note.text)), false);
});

test('a source that answers for gold and not for a currency, or with something that is no chart, writes nothing and never fails the import', () => {
  for (const options of [{ down: ['INR=X'] }, { status: 500 }]) {
    const b = book(options);
    const data = b.ok(b.file(SEPTEMBER));
    assert.deepEqual([data.imported, data.rates, b.days()], [3, { added: 0, remaining: 2 }, ['2026-12-01']]);
  }
  const b = book();
  b.src.fetch = () => ({ getResponseCode: () => 200, getContentText: () => 'not json' });
  b.runtime.ctx.UrlFetchApp.fetch = b.src.fetch;
  assert.deepEqual(b.ok(b.file(SEPTEMBER)).rates, { added: 0, remaining: 2 });
});

test('one run reaches back 800 days from the last date and no further: what is older is counted and waits for the next run', () => {
  const b = book();
  const data = b.ok(b.file('Date,Account,Category,Amount\n2024-02-05,Rupees,Groceries,-100\n2026-09-08,Rupees,Groceries,-1250\n'));
  const query = new URL(b.src.calls[0].url).searchParams;
  assert.equal(new Date(query.get('period1') * 1000).toISOString().slice(0, 10), '2024-06-29');   // 800 days before 8 September 2026 is 30 June 2024; the source is asked from the day before
  assert.equal(b.src.calls.length, 3);
  assert.equal(data.rates.remaining, 1);
  assert.match(data.message, /1 date still has no rate, so those amounts are left out of the totals\. It is tried again with the daily fetch, or when you fetch today\u2019s rates in Settings\.$/);
  // The next run starts from what is left: the old date alone, and now it is reached.
  const next = b.ok(b.post({ action: 'fetch_rates_today' }));
  assert.equal(next.rates.remaining, 0);
  assert.ok(b.days()[0] <= '2024-02-05');
});

test('a bank statement imported into a rupee account fetches its days the same way', () => {
  const b = book();
  const text = 'Date,Description,Amount\n08/09/2026,BAZAAR,-1250.00\n';
  const seen = b.ok(b.post({ action: 'preview_import', account_id: b.ids.rupees, text }));
  const data = b.ok(b.post({ action: 'commit_import', account_id: b.ids.rupees, text, mapping: seen.mapping, preview_id: seen.preview_id, request_id: crypto.randomUUID(),
    rows: seen.rows.map(row => ({ n: row.n, selected: row.can_select, subcategory_key: 'groceries', payee_name: '', other_account_id: '' })) }));
  assert.deepEqual([data.imported, data.rates.remaining, b.days().includes('2026-09-08')], [1, 0, true]);
  assert.match(data.message, /Exchange rates were added for \d earlier days\.$/);
});
