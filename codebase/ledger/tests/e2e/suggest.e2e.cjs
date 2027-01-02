// New transaction: the suggestions, in a real browser (1.6). What is due, a weekly habit and what is usual with a
// payee; a press fills the form and saves nothing, Undo takes it back, and saving one that is due confirms it.
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { start, attempt, assertSound, PHONE, WIDE } = require('./support/harness.cjs');

const TODAY = '2026-12-24';   // a Thursday
let app;
before(async () => {
  app = await start({ seed: 'empty', today: TODAY, name: 'suggest' });
  const post = body => { const r = app.standIn.runtime.post(body); assert.equal(r.ok, true, JSON.stringify(r)); return r.data; };
  const bank = post({ action: 'create_account', name: 'Harbour Bank', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-08-01', opening_balance: '5000' }).id;
  const spend = (day, subcategory_key, payee_name, from_amount) => post({ action: 'create_transaction', occurred_at: day + 'T10:00', subcategory_key, payee_name, from_account_id: bank, from_amount });
  [['2026-12-17', '58.20'], ['2026-12-10', '61.90'], ['2026-12-03', '70']].forEach(([day, amount]) => spend(day, 'groceries', 'Corner Shop', amount));
  ['2026-11-24', '2026-10-23', '2026-09-25'].forEach(day => spend(day, 'gym', 'Peak Gym', '30'));
  spend('2026-12-15', 'eating-out', 'Blue Cafe', '12.50');
  for (let i = 1; i <= 5; i++) post({ action: 'create_recurring', name: 'Bill ' + i, subcategory_key: 'electricity', from_account_id: bank, amount: String(20 + i), frequency: 'monthly', day_of_month: String(18 + i), start_on: '2026-12-01', end_on: '', payee_name: 'Bright Power' });
  await app.signIn();
});
after(async () => { await app.stop(); });

const shown = () => app.page.eval(`[...document.querySelectorAll('#addSuggest .sug')].filter(n => n.offsetParent !== null).map(n => n.querySelector('.t').textContent + '|' + n.querySelector('.sug-w').textContent)`);
const value = id => app.page.eval(`document.getElementById('${id}').value`);
const press = async title => { await app.page.click(`#addSuggest .sug[data-suggest="${await app.page.eval(`[...document.querySelectorAll('#addSuggest .sug')].find(n => n.querySelector('.t').textContent === ${JSON.stringify(title)}).dataset.suggest.replace(/"/g, '\\\\"')`)}"]`); };
const count = () => app.standIn.runtime.sheets.find(sheet => sheet.name === 'transactions').rows.length;

test('the panel stands under the form on a wide window, over it on a phone, and is sound at every size', attempt(() => app, async () => {
  const page = app.page;
  for (const size of [WIDE, { width: 820, height: 1180 }, PHONE]) {
    await page.setViewport(size.width, size.height);
    await app.newTransaction();
    await page.locate('#addSuggest .sug');
    const under = await page.eval(`document.getElementById('addSuggest').getBoundingClientRect().top > document.getElementById('addForm').getBoundingClientRect().top`);
    assert.equal(under, size.width >= 720, size.width + 'px');
    await assertSound(page, 'suggestions at ' + size.width);
  }
}));

test('five are shown, due first and habits beside them; Show all opens the rest', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(WIDE.width, WIDE.height);
  await app.newTransaction();
  await page.locate('#addSuggest .sug');
  assert.deepEqual(await shown(), ['Bill 1|Due 19 Dec', 'Bill 2|Due 20 Dec', 'Bill 3|Due 21 Dec', 'Gym|Around this day each month', 'Groceries|Most Thursdays']);
  await page.click('#addSugAll');
  assert.equal((await shown()).length, 7);
  await page.click('#addSugAll');
  assert.equal((await shown()).length, 5);
}));

test('a press fills the form and saves nothing; an amount that varies is asked for; Undo puts back what was typed', attempt(() => app, async () => {
  const page = app.page, was = count();
  await app.newTransaction();
  await page.locate('#addSuggest .sug');
  await page.fill('#addAmount', '9.99');
  await press('Groceries');
  await app.says('#addFrom', 'Filled from Groceries at Corner Shop.');
  assert.deepEqual([await value('addAmount'), await value('addPayee'), await page.eval(`document.getElementById('addAmount').placeholder`), await page.eval('document.activeElement.id')], ['', 'Corner Shop', 'about \u00a362', 'addAmount']);
  await page.click('#addFillBack');
  assert.deepEqual([await value('addAmount'), await value('addPayee'), await page.eval(`document.getElementById('addFrom') === null`)], ['9.99', '', true]);
  assert.equal(count(), was);
  await page.fill('#addAmount', '');
}));

test('saving one that is due confirms it, and it is suggested no more; on a phone the row goes once the form is filled', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(PHONE.width, PHONE.height);
  await app.newTransaction();
  await page.locate('#addSuggest .sug');
  await press('Bill 1');
  await app.says('#addFrom', 'Filled from Bill 1, due 19 Dec.');
  assert.deepEqual(await shown(), []);
  assert.equal(await value('addAmount'), '21.00');
  await page.click('#addSave');
  await app.toast('Saved');
  await app.idle();
  const row = app.standIn.runtime.get({ action: 'view_recurring', month: '2026-12' }).data.rows.find(one => one.name === 'Bill 1');
  assert.deepEqual([row.status, row.badge.text ?? row.badge.label], ['done', 'done']);
  await app.newTransaction();
  await page.waitFor(`document.querySelector('#addSuggest .sug') !== null && !document.getElementById('addSuggest').textContent.includes('Bill 1')`, { message: 'Bill 1 to be gone' });
  await page.setViewport(WIDE.width, WIDE.height);
}));

test('a payee that is chosen narrows the list to what is usual there; three months in a row can be made recurring', attempt(() => app, async () => {
  const page = app.page;
  await app.newTransaction();
  await page.locate('#addSuggest .sug');
  await page.click('#addPayee');
  await page.type('Blue Cafe');
  await page.waitFor(`document.querySelectorAll('#addSuggest .sug').length === 1`, { message: 'only what is usual there' });
  assert.deepEqual(await shown(), ['Eating out|Usual here']);
  await page.fill('#addPayee', '');
  await page.waitFor(`document.querySelectorAll('#addSuggest .sug').length > 1`, { message: 'all of them again' });
  await press('Gym');
  await page.click('#addMakeRec');
  await app.says('#view', 'Recurring');
  await page.locate('#recName');
  assert.deepEqual([await value('recName'), await value('recAmount')], ['Peak Gym', '30.00']);
}));
