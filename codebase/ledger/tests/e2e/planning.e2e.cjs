// What is still to come, end to end in a real browser against the stand-in:
// Forecast (0.83).
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, PHONE, DESKTOP } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

const amounts = () => app.page.eval(`Object.fromEntries([...document.querySelectorAll('#fcAccounts .row')].map(row => [row.querySelector('.t').textContent, row.querySelector('.amt').firstChild.textContent]))`);

for (const size of [DESKTOP, PHONE]) {
  test(`Forecast at ${size.width}px: a bill that empties an account warns here and in Alerts, and skipping it takes the warning away`, attempt(() => app, async () => {
    const page = app.page, runtime = app.standIn.runtime;
    await page.setViewport(size.width, size.height);
    const saver = runtime.ctx.readAccounts_().find(row => row.name === 'Rainy Day Saver').id;
    await app.open('forecast');
    await page.locate('#fcAccounts');
    await assertSound(page, 'Forecast');
    const usual = await amounts();
    assert.equal(usual['Rainy Day Saver'], '\u00a3700.00');
    assert.equal(await page.eval(`document.querySelectorAll('#fcRoot .msg.warn').length`), 0);
    // Another period asks once and leaves the keyboard on the control.
    const asked = app.calls('view_forecast').length;
    await page.eval(`document.getElementById('fcSpan').focus()`);
    await page.choose('#fcSpan', '90');
    await page.waitFor(`document.querySelector('#fcRoot .ph .sub')?.textContent.includes('Mar 2027')`, { message: '90 days' });
    await app.settled();
    assert.ok(app.calls('view_forecast').length <= asked + 1);
    assert.equal(await page.eval('document.activeElement.id'), 'fcSpan');
    await page.choose('#fcSpan', '60');
    await page.waitFor(`document.querySelector('#fcRoot .ph .sub')?.textContent.includes('Feb 2027')`, { message: '60 days' });

    const made = runtime.post({ action: 'create_recurring', name: 'New boiler', subcategory_key: 'repairs', from_account_id: saver, amount: '900', frequency: 'yearly', day_of_month: '22', month_of_year: '12', start_on: '2026-12-01' });
    assert.equal(made.ok, true, JSON.stringify(made));
    await page.reload();
    await app.settled();
    await app.open('forecast');
    await app.says('#fcRoot .msg.warn', 'Rainy Day Saver is expected to go below zero on 22 Dec 2026, and to be \u00a3200 short at its lowest.');
    await assertSound(page, 'Forecast with a warning');
    assert.equal((await amounts())['Rainy Day Saver'], '\u2212\u00a3200.00');
    await app.open('alerts');
    await page.click('#alertsRoot button', 'Rainy Day Saver is expected');
    await app.says('#view h1', 'Forecast');

    const skipped = runtime.post({ action: 'skip_recurring', id: made.data.id, date: '2026-12-22' });
    assert.equal(skipped.ok, true, JSON.stringify(skipped));
    await page.reload();
    await app.settled();
    await app.open('forecast');
    await page.locate('#fcAccounts');
    assert.deepEqual(await amounts(), usual);
    assert.equal(await page.eval(`document.querySelectorAll('#fcRoot .msg.warn').length`), 0);
  }));
}

test('Debts, the payoff planner (0.84): an amount and Enter; the figures, a refusal that keeps what was typed, and the keyboard stays there', attempt(() => app, async () => {
  const page = app.page;
  for (const size of [DESKTOP, PHONE]) {
    await page.setViewport(size.width, size.height);
    await app.open('debts');
    await page.locate('#planExtra');
    await page.fill('#planExtra', '1.234');
    await page.press('Enter');
    await app.says('#debtPlan', 'An amount has at most two decimal places');
    await app.settled();
    assert.deepEqual(await page.eval(`[document.activeElement.id, document.activeElement.value]`), ['planExtra', '1.234']);
    await page.fill('#planExtra', '50');
    await page.click('#planAsk');
    await app.says('#planAnswer', 'With \u00a350 more a month');
    await app.settled();
    await assertSound(page, `Debts with a plan at ${size.width}px`);
    assert.ok(await page.eval(`document.querySelectorAll('#planAnswer .row').length`) > 0);
    // A row opened, and the plan is still there.
    await page.click('#debtRoot .debts .row.tap');
    assert.equal(await page.eval(`document.getElementById('planExtra').value + (document.getElementById('planAnswer') !== null)`), '50true');
  }
}));

for (const size of [DESKTOP, PHONE]) {
  test(`Owed at ${size.width}px (0.85): a payment on Transactions is marked, some comes back, a slip is taken out and undone, and the rest settles it`, attempt(() => app, async () => {
    const page = app.page, who = size === PHONE ? 'Arun' : 'Mina';
    await page.setViewport(size.width, size.height);
    await app.open('transactions');
    const id = await page.eval(`[...document.querySelectorAll('#txList .row.tap')].filter(row => row.querySelector('.amt').textContent.includes('\u2212'))[${size === PHONE ? 1 : 0}].dataset.open`);
    await page.click(`#txList .row.tap[data-open="${id}"]`);
    await page.click('#txList [data-act="owed"]');
    await app.says('#view h1', 'New: owed to you');
    await app.settled();
    await assertSound(page, 'the form of what is owed');
    const amount = Number(await page.eval(`document.getElementById('owedAmount').value`));
    assert.ok(amount > 3, String(amount));
    // Nothing typed for who: the form says so and keeps the rest.
    await page.click('#owedSave');
    await app.says('#owedForm', 'Enter who owes you.');
    await page.fill('#owedPerson', who);
    await page.press('Escape');
    await page.click('#owedSave');
    await app.toast(`Saved: ${who} owes you`);
    await app.settled();
    const card = `[...document.querySelectorAll('.owed-p')].find(node => node.querySelector('h2').textContent === '${who}')`;
    const act = async (name, words) => { await page.eval(`(() => { const row = ${card}.querySelector('.row.tap'), own = '${name}' === 'unpay' ? row : ${card}.querySelector('.more-b') ?? row; if (own.getAttribute('aria-expanded') !== 'true') own.click(); })()`); await page.eval(`${card}.querySelector('[data-act="${name}"]').click()`); if (words) await app.says('#view h1', words); await app.settled(); };
    await act('repay', 'Money paid back');
    await assertSound(page, 'the form of a payback');
    await page.fill('#owedAmount', '3');
    await page.click('#owedSave');
    await app.toast(`${who} still owes`);
    await app.settled();
    const left = () => page.eval(`Number(${card}.querySelector('.row.tap .amt').firstChild.textContent.replace(/[^0-9.]/g, ''))`);
    assert.equal((await left()).toFixed(2), (amount - 3).toFixed(2));
    await act('unpay');
    await app.toast('Deleted.');
    await app.settled();
    assert.equal(await left(), amount);
    await page.click('#msgBanner button', 'Undo');
    await app.toast('It is back.');
    await app.settled();
    assert.equal((await left()).toFixed(2), (amount - 3).toFixed(2));
    await page.eval(`(() => { const row = ${card}.querySelector('.row.tap'); if (row.getAttribute('aria-expanded') !== 'true') row.click(); })()`);
    await assertSound(page, 'Owed with a row open');
    // The rest is filled in: one press settles it.
    await act('repay', 'Money paid back');
    await page.click('#owedSave');
    await app.toast(`${who} has paid it all back.`);
    await app.settled();
    assert.equal(await page.eval(`${card} === undefined`), true);
    assert.ok((await page.eval(`document.getElementById('owedRoot').textContent`)).includes('Paid back'));
  }));
}
