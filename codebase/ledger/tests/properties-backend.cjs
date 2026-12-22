// Rules that must hold for every input, each tried on a few thousand random
// ones from a fixed seed: reading a typed amount, rounding and writing money,
// the days a recurring transaction falls on, splitting a spend between
// people, the rate for a day, and when two payee names are the same payee.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const whole = (rnd, below) => Math.floor(rnd() * below);
const pick = (rnd, list) => list[whole(rnd, list.length)];

function runtimeWith(rates = []) {
  const runtime = gasRuntime({ clock: { now: Date.parse('2026-12-21T12:00:00Z') } });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  rates.forEach(([rate_on, currency_code, rate], index) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'), created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', deleted_at: '' };
    sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  return runtime;
}

// 1234567 → '1,234,567' and, the Indian way, '12,34,567', written here without the server's code.
function grouped(digits, indian) {
  if (digits.length <= 3) return digits;
  const out = [digits.slice(-3)];
  let rest = digits.slice(0, -3);
  const size = indian ? 2 : 3;
  while (rest.length > size) { out.unshift(rest.slice(-size)); rest = rest.slice(0, -size); }
  out.unshift(rest);
  return out.join(',');
}

test('every amount to the penny is read exactly, however it is grouped, and written back as the same amount', () => {
  const { ctx } = runtimeWith();
  const rnd = random(1);
  const money = ctx.moneyFormatter_();
  for (let n = 0; n < 4000; n++) {
    const digits = 1 + whole(rnd, 12);
    const pence = whole(rnd, 10 ** Math.min(digits, 9)) * (digits > 9 ? 10 ** (digits - 9) : 1) + whole(rnd, 100);
    const pounds = Math.floor(pence / 100), pennies = String(pence % 100).padStart(2, '0');
    const negative = rnd() < 0.3;
    const sign = negative ? pick(rnd, ['-', '\u2212']) : '';
    const exact = (negative ? -1 : 1) * Number(pounds + '.' + pennies);
    const forms = [String(pounds) + '.' + pennies, grouped(String(pounds), false) + '.' + pennies, grouped(String(pounds), true) + '.' + pennies];
    if (pence % 100 === 0) forms.push(String(pounds), grouped(String(pounds), true));
    if (pence % 10 === 0) forms.push(String(pounds) + '.' + pennies[0]);
    for (const form of forms) {
      const typed = pick(rnd, ['', ' ']) + sign + form + pick(rnd, ['', '  ']);
      assert.equal(ctx.parseNumber_(typed), exact, typed);
      const field = ctx.moneyField_(typed, 'amount_invalid');
      assert.deepEqual([field.ok, field.value], [true, exact === 0 ? 0 : exact], typed);
    }
    // Rounding an amount that is already to the penny changes nothing, and its text is its digits.
    assert.equal(ctx.roundMoney_(exact), exact === 0 ? 0 : exact);
    assert.equal(ctx.amountText_(exact), (negative && pence !== 0 ? '-' : '') + pounds + '.' + pennies);
    assert.equal(ctx.roundMoney_(ctx.roundMoney_(exact * 1.37)), ctx.roundMoney_(exact * 1.37));
    // Written for a person, and read back by taking the symbol away.
    for (const [code, symbol, indian] of [['GBP', '£', false], ['INR', '₹', true]]) {
      const shown = money(exact, code);
      assert.equal(shown, (negative && pence !== 0 ? '\u2212' : '') + symbol + grouped(String(pounds), indian) + '.' + pennies);
      assert.equal(ctx.parseNumber_(shown.replace(symbol, '')), exact === 0 ? 0 : exact, shown);
    }
  }
});

test('anything that is not a well-formed number is refused, whatever was done to a good one', () => {
  const { ctx } = runtimeWith();
  const rnd = random(2);
  const spoil = [
    text => text.replace('.', ','),                  // a comma for the decimal point
    text => text + '..',                             // two points at the end
    text => '.' + text,                              // a second point in front
    text => text.replace(/^(\d)(\d)/, '$1,$2,'),     // commas one digit apart
    text => text.replace(/(\d)$/, '$1,'),            // a comma at the end
    text => text.replace(/(\d)(\d)/, '$1 $2'),       // a space inside
    text => text + 'e2',
    text => '+' + text,
    text => '--' + text,
    text => text + '-',
    text => text + '£',                              // the currency sign behind
    text => '££' + text,
    text => text + ' GBP',
    text => '=' + text,
    text => '(' + text + ')',
    text => text.replace(/\d/, digit => String.fromCharCode(0xFF10 + Number(digit))),   // a full-width digit
    text => text.replace(/\d/, digit => String.fromCharCode(0x0660 + Number(digit))),   // an Arabic-Indic digit
    text => text.replace('.', '..'),
    text => text.replace('.', '.1.'),
  ];
  for (let n = 0; n < 3000; n++) {
    const good = String(10 + whole(rnd, 99990)) + '.' + String(whole(rnd, 100)).padStart(2, '0');
    assert.notEqual(ctx.parseNumber_(good), null);
    const bad = pick(rnd, spoil)(good);
    if (bad === good) continue;
    assert.equal(ctx.parseNumber_(bad), null, bad);
    assert.deepEqual({ ...ctx.moneyField_(bad, 'amount_invalid') }, { ok: false, error: 'amount_invalid', message: 'Enter a number like 12.50: a full stop for the pennies, and commas only between thousands.' }, bad);
    // What version 0.23 reads as the amount it plainly is: one currency sign in front, and a point with nothing after it.
    for (const kind of ['\u00a3' + good, '\u00a3 ' + good, '\u20b9' + good, good.slice(0, good.indexOf('.') + 1)]) {
      const field = ctx.moneyField_(kind, 'amount_invalid');
      assert.deepEqual([field.ok, field.value], [true, kind.endsWith('.') ? Math.floor(Number(good)) : Number(good)], kind);
    }
    assert.equal(ctx.moneyField_('.' + good.slice(-2), 'x').value, Number('0.' + good.slice(-2)));
    // More places than a penny, and more than money goes to: refused by name, never rounded.
    assert.equal(ctx.moneyField_(good + String(1 + whole(rnd, 9)), 'x').error, 'amount_decimals');
    assert.equal(ctx.moneyField_('1' + '0'.repeat(12 + whole(rnd, 8)) + '.00', 'x').error, 'amount_too_large');
  }
  for (const value of [null, undefined, '', '   ', true, false, [], {}, NaN, Infinity, -Infinity, 'abc', '1,2,3', '12,50', '1,00']) assert.equal(ctx.parseNumber_(value), null, String(value));
});

test('pennies add up: any list of amounts, each rounded, sums to the penny whatever order they are added in', () => {
  const { ctx } = runtimeWith();
  const rnd = random(3);
  for (let n = 0; n < 500; n++) {
    const pence = Array.from({ length: 2 + whole(rnd, 200) }, () => whole(rnd, 5000000) - 1000000);
    const exact = pence.reduce((sum, value) => sum + value, 0);
    const forwards = pence.reduce((sum, value) => sum + value / 100, 0);
    const backwards = pence.slice().reverse().reduce((sum, value) => sum + value / 100, 0);
    const sorted = pence.slice().sort((a, b) => a - b).reduce((sum, value) => sum + value / 100, 0);
    for (const total of [forwards, backwards, sorted]) assert.equal(Math.round(ctx.roundMoney_(total) * 100), exact);
  }
});

test('a recurring transaction falls on exactly the days its rule says, in every month, never outside its dates', () => {
  const { ctx } = runtimeWith();
  const rnd = random(4);
  const iso = date => date.toISOString().slice(0, 10);
  for (let n = 0; n < 3000; n++) {
    const year = 2024 + whole(rnd, 6), monthNumber = 1 + whole(rnd, 12);
    const month = year + '-' + String(monthNumber).padStart(2, '0');
    const start = iso(new Date(Date.UTC(2024 + whole(rnd, 5), whole(rnd, 12), 1 + whole(rnd, 28))));
    const end = rnd() < 0.4 ? iso(new Date(Date.parse(start) + whole(rnd, 900) * 86400000)) : '';
    const item = { frequency: pick(rnd, ['monthly', 'weekly', 'quarterly', 'yearly']), day_of_month: 1 + whole(rnd, 31), day_of_week: 1 + whole(rnd, 7), month_of_year: 1 + whole(rnd, 12), start_on: start, end_on: end };
    const got = ctx.occurrencesIn_(item, month);

    // Worked out day by day, from the calendar.
    const expected = [];
    const last = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    for (let day = 1; day <= last; day++) {
      const date = new Date(Date.UTC(year, monthNumber - 1, day));
      const text = iso(date);
      if (text < start || (end !== '' && text > end)) continue;
      const onItsDay = day === Math.min(item.day_of_month, last);
      const monthsApart = ((monthNumber - item.month_of_year) % 12 + 12) % 12;
      if (item.frequency === 'weekly' ? (date.getUTCDay() || 7) === item.day_of_week
        : item.frequency === 'monthly' ? onItsDay
        : item.frequency === 'quarterly' ? onItsDay && monthsApart % 3 === 0
        : onItsDay && monthsApart === 0) expected.push(text);
    }
    assert.deepEqual([...got], expected, JSON.stringify(item) + ' in ' + month);
    // And each is confirmed within its own period: its week, Monday to Sunday, or its month.
    for (const day of got) {
      const period = ctx.occurrencePeriod_(item, day);
      assert.ok(period.from <= day && day <= period.to);
      if (item.frequency === 'weekly') {
        assert.equal(new Date(period.from + 'T00:00:00Z').getUTCDay(), 1);
        assert.equal(Date.parse(period.to) - Date.parse(period.from), 6 * 86400000);
      } else assert.equal(period.from.slice(0, 7), day.slice(0, 7));
    }
  }
  // Over a whole year a monthly item is twelve days, a quarterly four, a yearly one, a weekly 52 or 53.
  const count = item => Array.from({ length: 12 }, (_, m) => ctx.occurrencesIn_({ start_on: '2020-01-01', end_on: '', day_of_month: 31, day_of_week: 3, month_of_year: 2, ...item }, '2027-' + String(m + 1).padStart(2, '0')).length).reduce((a, b) => a + b, 0);
  assert.deepEqual([count({ frequency: 'monthly' }), count({ frequency: 'quarterly' }), count({ frequency: 'yearly' }), count({ frequency: 'weekly' })], [12, 4, 1, 52]);
});

test('however a spend is split between people the parts are whole pennies, none less than nothing, and add up to it exactly', () => {
  const { ctx } = runtimeWith();
  const rnd = random(5);
  for (let n = 0; n < 6000; n++) {
    const people = 1 + whole(rnd, 8);
    // Shares in hundredths of a percent that total exactly 100, each above zero; or the even split.
    let shares;
    if (rnd() < 0.4) shares = [...ctx.evenShares_(people)];
    else {
      const cuts = Array.from({ length: people - 1 }, () => 1 + whole(rnd, 9999 - people)).sort((a, b) => a - b);
      shares = cuts.concat(10000).map((cut, i) => (cut - (i === 0 ? 0 : cuts[i - 1])) / 100).filter(share => share > 0);
      if (Math.round(shares.reduce((a, b) => a + b, 0) * 100) !== 10000) continue;
    }
    const pence = rnd() < 0.3 ? whole(rnd, 12) : whole(rnd, 10000000);
    const parts = ctx.beneficiaryAmounts_(pence / 100, shares.map((share, i) => ({ beneficiary_key: 'p' + i, share_percent: share }))).map(part => Math.round(part * 100));
    const label = pence + 'p at ' + shares.join(', ');
    assert.equal(parts.length, shares.length, label);
    assert.equal(parts.reduce((a, b) => a + b, 0), pence, label);
    assert.ok(parts.every(part => Number.isInteger(part) && part >= 0 && part <= pence), label + ' gave ' + parts.join(', '));
    // Everyone after the first has their share to the nearest penny, unless the pennies rounding gave
    // out had to come back; no one is ever further from their exact share than a penny each.
    parts.forEach((part, i) => assert.ok(Math.abs(part - pence * shares[i] / 100) <= shares.length, label + ' gave ' + parts.join(', ')));
    if (parts[0] > 0) parts.forEach((part, i) => { if (i > 0) assert.equal(part, Math.round(pence * shares[i] / 100), label + ' gave ' + parts.join(', ')); });
  }
  // The cases the rule is stated with, and the one that used to give the first person minus a penny.
  const split = (amount, shares) => [...ctx.beneficiaryAmounts_(amount, shares.map(share => ({ share_percent: share })))];
  assert.deepEqual(split(10, [34, 33, 33]), [3.4, 3.3, 3.3]);
  assert.deepEqual(split(10, [33.34, 33.33, 33.33]), [3.34, 3.33, 3.33]);
  assert.deepEqual(split(0.01, [34, 33, 33]), [0.01, 0, 0]);
  assert.deepEqual(split(0.02, [25, 25, 25, 25]), [0, 0, 0.01, 0.01]);
  assert.deepEqual(split(0.03, [50, 50]), [0.01, 0.02]);
  assert.deepEqual(split(0, [50, 50]), [0, 0]);
  assert.deepEqual(split(5, []), []);
});

test('the rate for a day is the latest on or before it, and a conversion uses one day for both currencies, over random rate tables', () => {
  const rnd = random(6);
  const day = offset => new Date(Date.UTC(2026, 5, 1) + offset * 86400000).toISOString().slice(0, 10);
  for (let round = 0; round < 40; round++) {
    const table = {};
    const rates = [];
    for (const code of ['GBP', 'INR', 'USD']) {
      table[code] = {};
      const days = new Set(Array.from({ length: whole(rnd, 25) }, () => whole(rnd, 120)));
      for (const offset of days) { table[code][day(offset)] = Number((1 + rnd() * 9000).toFixed(8)); rates.push([day(offset), code, table[code][day(offset)]]); }
    }
    // The tab in no particular order.
    rates.sort(() => rnd() - 0.5);
    const { ctx } = runtimeWith(rates);
    const latest = (code, on) => Object.keys(table[code]).filter(d => d <= on).sort().pop();
    const shared = (a, b, on) => Object.keys(table[a]).filter(d => d <= on && table[b][d] !== undefined).sort().pop();
    const thrown = work => { try { work(); return null; } catch (error) { return error.message; } };
    for (let n = 0; n < 60; n++) {
      const on = day(whole(rnd, 140) - 10);
      for (const code of ['GBP', 'INR', 'USD']) {
        const found = latest(code, on);
        if (found === undefined) assert.equal(thrown(() => ctx.rateOn_(code, on)), 'no_rate');
        else assert.equal(ctx.rateOn_(code, on), table[code][found]);
      }
      assert.equal(ctx.rateOn_('XAU', on), 1);
      const [from, to] = [pick(rnd, ['GBP', 'INR', 'USD']), pick(rnd, ['GBP', 'INR', 'USD'])];
      const amount = (1 + whole(rnd, 1000000)) / 100;
      if (from === to) { assert.equal(ctx.convert_(amount, from, to, on), amount); continue; }
      const both = shared(from, to, on);
      if (both === undefined) { assert.equal(thrown(() => ctx.convert_(amount, from, to, on)), 'no_rate'); continue; }
      const there = ctx.convert_(amount, from, to, on);
      assert.equal(there, amount * table[to][both] / table[from][both]);
      // There and back is the amount again, and through gold is the same as straight across.
      assert.ok(Math.abs(ctx.convert_(there, to, from, on) - amount) < 1e-6 * amount);
      assert.ok(there > 0 && Number.isFinite(there));
      // A day's rate set is whole, as the app and the job write it: then gold in the middle changes nothing.
      if (latest(from, on) === both && latest(to, on) === both) {
        const viaGold = ctx.convert_(ctx.convert_(amount, from, 'XAU', on), 'XAU', to, on);
        assert.ok(Math.abs(viaGold - there) < 1e-9 * there);
      }
    }
  }
});

test('two spellings are one payee exactly when they differ only in capitals, accents, spacing and punctuation', () => {
  const { ctx } = runtimeWith();
  const rnd = random(7);
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const accents = { a: ['á', 'à', 'â', 'ä', 'ã', 'å', 'a\u0301'], e: ['é', 'è', 'ê', 'ë', 'e\u0301'], i: ['í', 'ï', 'î'], o: ['ó', 'ö', 'ô', 'õ'], u: ['ú', 'ü', 'û'], c: ['ç'], n: ['ñ'], s: ['ś', 'š'], z: ['ž'], y: ['ý'] };
  const noise = [' ', '  ', '-', '.', ',', "'", '\u2019', '&', '/', '(', ')', ' \u2615', '!', '\u00a0', '\t'];
  for (let n = 0; n < 3000; n++) {
    const base = Array.from({ length: 1 + whole(rnd, 14) }, () => pick(rnd, letters)).join('');
    // The same name, dressed up.
    let dressed = '';
    for (const letter of base) {
      let shown = letter;
      if (accents[letter] !== undefined && rnd() < 0.4) shown = pick(rnd, accents[letter]);
      if (rnd() < 0.5) shown = shown.toUpperCase();
      if (rnd() < 0.1 && /[a-z0-9]/i.test(shown)) shown = String.fromCharCode(shown.charCodeAt(0) + 0xFEE0);   // full width
      dressed += shown + (rnd() < 0.2 ? pick(rnd, noise) : '');
    }
    assert.equal(ctx.normalise_(dressed), base, JSON.stringify(dressed));
    assert.equal(ctx.normalise_(ctx.normalise_(dressed)), ctx.normalise_(dressed));
    // One letter more, fewer or other is another payee.
    const at = whole(rnd, base.length);
    const other = pick(rnd, letters.replace(base[at], ''));
    assert.notEqual(ctx.normalise_(base.slice(0, at) + other + base.slice(at + 1)), base);
    assert.notEqual(ctx.normalise_(base + other), base);
    if (base.length > 1) assert.notEqual(ctx.normalise_(base.slice(0, at) + base.slice(at + 1)), base);
  }
  // Whatever is typed, the key has no capitals, no spaces and no marks of its own, and nothing throws.
  for (let n = 0; n < 3000; n++) {
    const typed = String.fromCodePoint(...Array.from({ length: whole(rnd, 12) }, () => pick(rnd, [whole(rnd, 0x250), 0x900 + whole(rnd, 0x80), 0x4E00 + whole(rnd, 0x200), 0x1F600 + whole(rnd, 0x40), 0x300 + whole(rnd, 0x45), 0x20, 0xFF21 + whole(rnd, 26)])));
    const key = ctx.normalise_(typed);
    assert.equal(typeof key, 'string');
    assert.equal(ctx.normalise_(key), key, JSON.stringify(typed));
    assert.equal(key, key.toLowerCase());
    assert.ok(!/[\s\u0300-\u036f]/.test(key), JSON.stringify(typed));
    assert.equal(ctx.normalise_(typed.toUpperCase()), ctx.normalise_(typed.toLowerCase()), JSON.stringify(typed));
  }
});
