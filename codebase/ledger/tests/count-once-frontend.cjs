// Version 0.24, browser side: Home shows the server's sentence about what was
// paid to cards, under the tiles, in quiet text. Nothing is worked out here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));

function server({ card = '100' } = {}) {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  runtime.post({ action: 'seed_lookups' });
  const add = fields => runtime.post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '0', ...fields }).data.id;
  const ids = { bank: add({ name: 'Example Bank', subtype_key: 'current', opening_balance: '1000' }), card: add({ name: 'Barclaycard', subtype_key: 'credit-card' }), loan: add({ name: 'Lendable', subtype_key: 'personal-loan', opening_balance: '-1594' }) };
  const post = body => { clock.now += 1000; const response = runtime.post({ action: 'create_transaction', occurred_at: '2026-12-10T12:00', ...body }); assert.equal(response.ok, true, JSON.stringify(response)); };
  post({ subcategory_key: 'monthly-pay', to_account_id: ids.bank, to_amount: '2000' });
  post({ subcategory_key: 'groceries', from_account_id: ids.card, from_amount: '100' });
  post({ subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: '50', to_account_id: ids.loan, to_amount: '50' });
  if (card !== '') post({ subcategory_key: 'debt-repayment', from_account_id: ids.bank, from_amount: card, to_account_id: ids.card, to_amount: card });
  return runtime.get({ action: 'view_home', month: '2026-12' }).data;
}
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('the sentence about cards is drawn once, straight after the tiles, in quiet text, and the figures beside it are the server\'s', async () => {
  const { homePage, homeReadable } = await load('app/sections/home.js');
  const data = server();
  assert.equal(homeReadable(data), true);
  const html = homePage({ status: 'ok', data, message: '' });
  const note = '<p class="sub home-cards">£100 paid to credit card accounts is not counted here: what was bought on them is already in Spending.</p>';
  assert.equal(html.split(note).length, 2);
  assert.ok(/<div class="card home-tiles">[\s\S]*?<\/div><p class="sub home-cards">/.test(html) && html.indexOf('home-tiles') < html.indexOf(note) && html.indexOf(note) < html.indexOf('home-low'));
  assert.ok(text(html).includes('Spending 5% Debt repaid 3% Invested 0% Left over 93%'));
  assert.ok(html.includes('<b class="big pos">£1,850</b>'));
  // Quiet: not a warning, not red.
  const tag = html.slice(html.indexOf('<p class="sub home-cards"'), html.indexOf(note) + note.length);
  assert.equal(/neg|warn|err|msg/.test(tag), false);
});

test('nothing paid to a card, or a server that does not send the field: no sentence and no empty paragraph', async () => {
  const { homePage, homeReadable, cardsNote } = await load('app/sections/home.js');
  const data = server({ card: '' });
  assert.deepEqual([data.cards_paid.show, data.cards_paid.note], [false, '']);
  assert.equal(homePage({ status: 'ok', data, message: '' }).includes('home-cards'), false);
  const older = { ...data };
  delete older.cards_paid;
  assert.equal(homeReadable(older), true);
  const html = homePage({ status: 'ok', data: older, message: '' });
  assert.equal(/home-cards|undefined/.test(html), false);
  for (const value of [undefined, null, 'x', {}, { show: true }, { show: true, note: '' }, { show: 'true', note: 'x' }]) assert.equal(cardsNote(value), '', JSON.stringify(value));
});

test('the sentence is escaped, and the section works no figure out for it', async () => {
  const { cardsNote } = await load('app/sections/home.js');
  assert.equal(cardsNote({ show: true, note: '<img src=x onerror=1> & "x"' }), '<p class="sub home-cards">&lt;img src=x onerror=1&gt; &amp; &quot;x&quot;</p>');
  const source = read('app/sections/home.js');
  const body = source.slice(source.indexOf('export function cardsNote'), source.indexOf('// Net worth at each month end'));
  assert.equal(/Number\(|parseFloat|toFixed|[-+*/]\s*paid|paid\.amount/.test(body), false);
  assert.equal(/credit-card|bnpl/.test(source), false);
});

test('the sentence fits a 320px phone: it wraps, takes the full width and has no fixed width', () => {
  const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css'));
  const rule = /\.home-cards\{([^}]*)\}/.exec(css);
  assert.ok(rule !== null);
  assert.ok(rule[1].includes('overflow-wrap:anywhere') && rule[1].includes('max-width:none'));
  assert.equal(/white-space:nowrap|(^|;)width:|min-width/.test(rule[1]), false);
  // Muted text, as every .sub is.
  assert.match(css, /\.sub\{color:var\(--muted\)/);
});
