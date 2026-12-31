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
