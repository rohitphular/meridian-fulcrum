// What is still to come, end to end in a real browser against the stand-in:
// Forecast (0.83).
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, PHONE, DESKTOP, openMenu, openGroups } = require('./support/harness.cjs');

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

for (const width of [1280, 320]) {
  test(`Forecast at ${width}px looks 30 to 365 days ahead, and each choice fits (1.4)`, attempt(() => app, async () => {
    const page = app.page;
    await page.setViewport(width, 800);
    await app.open('forecast');
    const days = await page.eval(`[...document.querySelectorAll('#fcSpan option')].map(one => one.value)`);
    assert.deepEqual(days, ['30', '60', '90', '120', '150', '180', '270', '365']);
    const was = await page.eval(`document.getElementById('fcSpan').value`);
    for (const one of ['180', '270', '365', was]) {
      await page.choose('#fcSpan', one);
      await app.settled();
      await page.waitFor(`document.getElementById('fcSpan').value === '${one}' && document.getElementById('fcAccounts') !== null`);
      await assertSound(page, `Forecast, ${one} days at ${width}px`);
    }
  }));
}

test('Debts, the debt plan (0.91): an extra tried with Enter and taken to Budget (1.5), a refusal beside it, another order, a debt moved, given a date and left out, each from the keyboard\u2019s place', attempt(() => app, async () => {
  const page = app.page;
  const names = () => page.eval(`[...document.querySelectorAll('#debtList .row.tap')].map(row => row.querySelector('.t').firstChild.textContent)`);
  const act = async (name, key) => { await openMenu(page, '#debtList', name); await page.click(`#debtList .row-acts [data-act="${key}"]`); await app.settled(); };
  for (const size of [DESKTOP, PHONE]) {
    await page.setViewport(size.width, size.height);
    await app.open('debts');
    await page.locate('#planExtra');
    await page.fill('#planExtra', '1.234');
    await page.click('#planTry');   // (the button here, Enter below: both try it)
    await app.says('#debtPlan', 'An amount has at most two decimal places');
    await app.settled();
    assert.deepEqual(await page.eval(`[document.activeElement.id, document.activeElement.value, document.activeElement.getAttribute('aria-invalid')]`), ['planExtra', '1.234', 'true']);
    await page.fill('#planExtra', '50');
    await page.press('Enter');
    await app.says('#debtPlan', 'The extra saves');
    await app.says('#debtPlan', 'Nothing extra is in your budget yet.');
    await app.settled();
    assert.equal(await page.eval(`document.activeElement.id + Number(document.activeElement.value)`), 'planExtra50');
    await assertSound(page, `Debts with a plan at ${size.width}px`);
    // What is typed and not saved stays through another change (0.97).
    await page.fill('#planExtra', '75');
    await page.choose('#planOrder', 'size');
    // (On the second round the order was already the user’s own: what follows has to see this one drawn first.)
    await page.waitFor(`document.getElementById('planOrder').value === 'size' && document.querySelector('#debtPlan[aria-busy]') === null`, { message: 'the smallest debt first' });
    await app.settled();
    assert.equal(await page.eval(`document.getElementById('planExtra').value`), '75');
    await page.fill('#planExtra', '50');
    const before = await names();
    assert.ok(before.length > 1);
    await act(before[1], 'plan-up');
    await page.waitFor(`document.getElementById('planOrder').value === 'mine'`, { message: 'the order to be the user\u2019s own' });
    assert.deepEqual((await names()).slice(0, 2), [before[1], before[0]]);
    assert.equal(await page.eval(`document.activeElement.querySelector('.t')?.firstChild.textContent`), before[1], 'the keyboard is on the debt that moved');
    // A date, in the same box.
    await act(before[1], 'plan-by');
    await assertSound(page, `a date being chosen at ${size.width}px`);
    // The month chosen stays when the screen is drawn again before it is saved (0.97).
    await page.eval(`(() => { const s = document.getElementById('planBy'); s.selectedIndex = s.options.length - 1; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.eval(`import('./core/nav.js').then(nav => nav.redrawSection())`);
    assert.equal(await page.eval(`(() => { const s = document.getElementById('planBy'); return s.selectedIndex === s.options.length - 1; })()`), true);
    await page.click('#debtList [data-act="plan-by-yes"]');
    await page.waitFor(`document.getElementById('planBy') === null && document.querySelector('#debtPlan[aria-busy]') === null`, { message: 'the month to be saved' });
    await app.settled();
    // Kept or missed, the month is said when the debt is opened (0.99).
    await page.click('#debtList .row.tap', before[1]);
    await page.waitFor(`/Pay by|^By /m.test(document.getElementById('debtList').innerText)`, { message: 'the month it is to be clear by' });
    // Left out, and back in. The box of the same debt below has no menu open.
    await act(before[1], 'plan-out');
    await openGroups(page);
    await app.says('#debtList', 'Not in the plan');
    await act(before[1], 'plan-in');
    await page.waitFor(`!document.getElementById('debtList').innerText.includes('Not in the plan')`);
    await act(before[1], 'plan-by');
    await page.choose('#planBy', ''); await page.click('#debtList [data-act="plan-by-yes"]');
    await page.waitFor(`document.getElementById('planBy') === null && document.querySelector('#debtPlan[aria-busy]') === null`, { message: 'the month to be taken off' }); await app.settled();
    await openMenu(page, '#debtList');
    assert.equal(await page.eval(`document.querySelectorAll('#view .row-acts').length`), 1);
    await page.press('Escape');
    // What is being tried is taken to Budget, and kept only there; Debts then opens on it (1.5).
    await page.fill('#planExtra', '50'); await page.press('Enter');
    await page.locate('#planUse'); await app.settled();
    await page.click('#planUse');
    await app.says('#view h1', 'Budget');
    await page.waitFor(`document.activeElement?.id === 'budExtra' && Number(document.activeElement.value) === 50`, { message: 'the amount in hand on Budget' });
    await assertSound(page, `Budget with the extra in hand at ${size.width}px`);
    await page.fill('#budExtra', '1.234'); await page.press('Enter');
    await app.says('#budExtraCard', 'An amount has at most two decimal places');
    // The day it is paid on stands beside it (1.16).
    // 15 until one is chosen; the second round finds the 3rd that the first one saved.
    assert.equal(await page.eval(`document.getElementById('budExtraDay').value`), size === DESKTOP ? '15' : '3');
    await page.fill('#budExtra', '50'); await page.fill('#budExtraDay', '40'); await page.click('#budExtraSave');
    await app.says('#budExtraCard', 'Enter a day of the month, from 1 to 31.'); await app.settled();
    assert.equal(await page.eval('document.activeElement.id'), 'budExtraDay', 'the keyboard is on what is wrong');
    await assertSound(page, `Budget with a day that is refused at ${size.width}px`);
    await page.fill('#budExtraDay', '3'); await page.press('Enter');
    await app.says('#budExtraCard', 'on the 3rd');
    await app.says('#budExtraCard', '\u00a350.00'); await app.settled();
    assert.equal(await page.eval('document.activeElement.id'), 'budExtraEdit', 'the keyboard is on Change');
    await app.open('debts');
    await app.says('#debtPlan', '\u00a350 a month is in your budget.');
    assert.equal(await page.eval(`document.getElementById('planUse') === null && Number(document.getElementById('planExtra').value)`), 50);
    // Another amount is tried and left: Debts opens on the one in the budget again.
    await page.fill('#planExtra', '90'); await page.press('Enter'); await page.locate('#planReset'); await app.settled();
    await app.open('budget');
    await page.click('#budExtraEdit'); await page.fill('#budExtra', ''); await page.press('Enter');
    await app.says('#budExtraCard', 'Nothing set'); await app.settled();
    await app.open('debts');
    await app.says('#debtPlan', 'Nothing extra is in your budget yet.');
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
