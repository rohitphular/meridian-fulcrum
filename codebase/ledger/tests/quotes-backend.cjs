// Version 1.8, server side: the quotes at the top of Home (quotes-core.gs): the list, its settings, and the lines about progress.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
const plain = value => JSON.parse(JSON.stringify(value));

function world(now = '2027-03-10T12:00:00Z') {
  const clock = { now: Date.parse(now) };
  const runtime = gasRuntime({ clock, signedIn: false });
  // (Days go by in these tests: each request is signed in anew.)
  const token = () => runtime.ctx.createSession_().token;
  const get = asked => runtime.get({ ...asked, token: token() });
  const post = body => { clock.now += 1000; return runtime.post({ ...body, token: token() }); };
  saved(post({ action: 'seed_lookups' }));
  const set = (key, value) => post({ action: 'update_setting', key, value });
  const home = (month = '') => plain(saved(get({ action: 'view_home', month })).quotes);
  const card = () => plain(saved(get({ action: 'view_settings' })).quotes);
  const row = () => saved(get({ action: 'view_settings' })).groups.flatMap(group => group.rows).find(one => one.key === 'quotes').value;
  const account = fields => saved(post({ action: 'create_account', name: 'Harbour Bank', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2027-01-01', opening_balance: '5000', ...fields })).id;
  return { clock, runtime, post, set, home, card, row, account };
}
const texts = panel => panel.lines.map(line => line.text);

test('there are quotes to start with, until the list is changed; an emptied list stays empty and Home then has no panel', () => {
  const w = world();
  assert.equal(w.card().rows.length, 6);
  assert.equal(w.home().lines.length, 6);
  assert.ok(w.card().rows.every(one => one.who === ''), 'nobody is said to have said them');
  saved(w.post({ action: 'save_quote', words: '  Keep   going ', who: ' Me ' }));
  assert.deepEqual(w.card().rows.slice(-1).map(({ words, who }) => [words, who]), [['Keep going', 'Me']]);
  assert.equal(w.row(), '7');
  for (const one of w.card().rows) saved(w.post({ action: 'delete_quote', id: one.id }));
  assert.deepEqual([w.card().rows, w.home(), w.row()], [[], null, '0']);
});

test('a quote is changed where it stands; the same one twice is one, and what cannot be saved says why', () => {
  const w = world();
  const first = saved(w.post({ action: 'save_quote', words: 'One.' })).id;
  assert.equal(saved(w.post({ action: 'save_quote', words: 'one.' })).id, first);   // its first answer was lost
  saved(w.post({ action: 'save_quote', words: 'Two.' }));
  saved(w.post({ action: 'save_quote', id: first, words: 'One again.', who: 'Me' }));
  assert.deepEqual(w.card().rows.slice(6).map(one => [one.words, one.who]), [['One again.', 'Me'], ['Two.', '']]);
  const why = body => w.post({ action: 'save_quote', ...body }).error;
  assert.equal(why({ words: '  ' }), 'quote_words_required');
  assert.equal(why({ words: 'x'.repeat(201) }), 'quote_words_long');
  assert.equal(why({ words: 'x', who: 'y'.repeat(61) }), 'quote_who_long');
  assert.equal(why({ words: 'x', id: 'gone' }), 'quote_not_found');
  assert.equal(why({ words: 'Two.', id: first }), 'quote_exists');
  assert.equal(why({ words: 'Two.', who: 'Another' }), 'quote_exists');
  assert.equal(why({ words: { a: 1 } }), 'quote_words_required');
  assert.equal(saved(w.post({ action: 'delete_quote', id: 'gone' })).message, 'Deleted.');
  assert.equal(w.card().rows.length, 8);
  // A hundred of the longest fit in the one cell, and there is no hundred-and-first.
  for (let n = 9; n <= 100; n++) saved(w.post({ action: 'save_quote', words: String(n).padEnd(200, '"'), who: 'w'.repeat(60) }));
  assert.equal(why({ words: 'One more' }), 'quotes_full');
  assert.ok(w.runtime.ctx.settingValue_('quotes').length < 50000);
  // The list is not update_setting's to write.
  assert.equal(w.set('quotes', '[]').error, 'setting_unknown');
});

test('the settings: shown or not, how often, and a line too long for its seconds stays longer', () => {
  const w = world();
  assert.deepEqual(w.card().switches.map(one => [one.key, one.on]), [['quotes_show', true], ['quotes_progress', true]]);
  assert.deepEqual([w.card().every.value, w.card().every.options.map(one => one.value)], ['3', ['3', '5', '10', '15', 'day']]);
  const long = Array(40).fill('word').join(' ');
  saved(w.post({ action: 'save_quote', words: long }));
  const of = text => w.home().lines.find(line => line.text === text).seconds;
  assert.deepEqual([of('Small steps, every day.'), of(long)], [3, 11]);
  saved(w.set('quotes_every', '15'));
  assert.deepEqual([of('Small steps, every day.'), of(long)], [15, 15]);
  saved(w.set('quotes_every', 'day'));
  assert.ok(w.home().lines.every(line => line.seconds === 0));
  // Another one leads each day, and they come round.
  const today = texts(w.home());
  w.clock.now += 86400000;
  assert.deepEqual(texts(w.home()), today.slice(1).concat(today[0]));
  assert.equal(w.set('quotes_every', '4').error, 'setting_invalid');
  assert.equal(w.set('quotes_show', 'perhaps').error, 'setting_invalid');
  saved(w.set('quotes_show', 'off'));
  assert.deepEqual([w.home(), w.row()], [null, 'Off']);
});

test('progress is said when it is true, and only then: debt cleared, debts gone, money saved; not on another month', () => {
  const w = world();
  const bank = w.account({});
  const card = w.account({ name: 'Store Card', subtype_key: 'credit-card', opening_balance: '-300' });
  const loan = w.account({ name: 'Car Loan', subtype_key: 'personal-loan', opening_balance: '-2000' });
  const pot = w.account({ name: 'Rainy Day', subtype_key: 'savings', opening_balance: '100' });
  saved(w.post({ action: 'create_goal', name: 'Holiday', kind: 'save', account_id: pot, target_amount: '1000', start_amount: '100', target_on: '' }));
  const mine = () => w.home().lines.filter(line => line.icon === 'flag').map(line => line.text).sort();
  assert.deepEqual(mine(), [], 'nothing is cleared or saved yet');
  const pay = (key, to, amount) => saved(w.post({ action: 'create_transaction', occurred_at: '2027-02-05T10:00', subcategory_key: key, from_account_id: bank, to_account_id: to, from_amount: amount, to_amount: amount }));
  pay('debt-repayment', loan, '900');
  assert.deepEqual(mine(), ['You have cleared \u00a3900 of debt since January.']);
  pay('debt-repayment', card, '300');
  pay('move-money', pot, '250');
  assert.deepEqual(mine(), ['1 of your 2 debts is gone.', 'You have cleared \u00a31,200 of debt since January.', 'You have saved \u00a3250 towards Holiday.']);
  assert.equal(w.home('2027-02'), null);
  // The next year the month is said with its own.
  w.clock.now = Date.parse('2028-02-01T12:00:00Z');
  assert.ok(mine().includes('You have cleared \u00a31,200 of debt since January 2027.'));
  saved(w.set('quotes_progress', 'off'));
  assert.deepEqual(mine(), []);
  // Progress alone is a panel too.
  saved(w.set('quotes_progress', 'on'));
  for (const one of w.card().rows) saved(w.post({ action: 'delete_quote', id: one.id }));
  assert.equal(w.home().lines.length, 3);
});

test('a debt that has grown is not called progress, and one that cannot be converted leaves the amount unsaid', () => {
  const w = world();
  w.account({});
  const card = w.account({ name: 'Store Card', subtype_key: 'credit-card', opening_balance: '-300' });
  saved(w.post({ action: 'create_transaction', occurred_at: '2027-02-05T10:00', subcategory_key: 'groceries', payee_name: 'Shop', from_account_id: card, from_amount: '50' }));
  assert.ok(w.home().lines.every(line => line.icon === ''));
  w.account({ name: 'Home Loan', subtype_key: 'personal-loan', currency_code: 'INR', opening_balance: '-90000' });
  assert.ok(w.home().lines.every(line => line.icon === ''));
});

test('a cell that cannot be read is an empty list, and the next quote starts a new one', () => {
  const w = world();
  w.runtime.ctx.writeSetting_('quotes', '{broken');
  w.runtime.ctx.bumpDataVersion_();
  assert.deepEqual([w.card().rows, w.home()], [[], null]);
  saved(w.post({ action: 'save_quote', words: 'Again.' }));
  assert.deepEqual(texts(w.home()), ['Again.']);
});
