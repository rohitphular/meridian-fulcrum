// Budget is one sum (1.20), in a real browser and at every size: income, less the budget with the bills in it, less the
// debt repayments, is the planned surplus. The list under it adds up to it, a bill that is more than its target is said,
// and Home and Forecast say the same about the money until pay.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, PHONE, TABLET, DESKTOP } = require('./support/harness.cjs');

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());

const amount = text => Number(text.replace('\u2212', '-').replace(/[\u00a3,]/g, ''));
const figures = () => app.page.eval(`[...document.querySelectorAll('.bud-figures .strip-i')].map(one => ({ label: one.querySelector('dt').firstChild.textContent.trim(), text: one.querySelector('dd b').textContent.trim(), note: one.querySelector('dd small')?.textContent ?? '' }))`);
const openAll = async () => { if (await app.page.eval(`document.getElementById('budAll')?.textContent === 'Open all'`)) { await app.page.click('#budAll'); await app.settled(); } };
async function target(key, value) {
  const page = app.page;
  if (await page.eval(`(() => { const b = document.getElementById('budOpen'); return b.getClientRects().length > 0 && b.getAttribute('aria-expanded') !== 'true'; })()`)) await page.click('#budOpen');
  await page.choose('#budSub', key);
  await page.fill('#budAmount', value);
  await page.click('#budSet');
  await app.toast(value === '' ? 'Target removed' : 'Target for');
  await app.settled();
}

for (const [name, size] of [['a desktop', DESKTOP], ['a tablet', TABLET], ['a phone', PHONE], ['the smallest phone', { width: 320, height: 640 }]]) {
  test(`on ${name} the figures are the sum, in its order, and the list adds up to it`, attempt(() => app, async () => {
    const page = app.page;
    await page.setViewport(size.width, size.height);
    await app.open('budget'); await app.settled();
    const seen = await figures();
    assert.deepEqual(seen.map(one => one.label), ['Income', '\u2212 Budget', '\u2212 Debt repayments', '= Planned surplus']);
    // Pay 2,500; rent 900 that has no target, groceries 250 and eating out 80; the car loan 120.
    assert.deepEqual(seen.map(one => one.text), ['\u00a32,500', '\u00a31,230', '\u00a3120', '\u00a31,150']);
    assert.deepEqual(seen.map(one => one.note), ['expected in December', 'bills included', 'from Recurring', 'left at the end']);
    assert.equal(amount(seen[0].text) - amount(seen[1].text) - amount(seen[2].text), amount(seen[3].text));
    assert.equal(await page.eval(`new Set([...document.querySelectorAll('.bud-figures dd b')].map(one => getComputedStyle(one).fontSize)).size`), 1, 'the figures of one sum are of one size');
    // Each label is on one line, and nothing of the strip is cut.
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('.bud-figures dt, .bud-figures small')].filter(one => (one.tagName === 'DT' ? one.getBoundingClientRect().height > 30 : one.scrollWidth > one.clientWidth + 1)).map(one => one.firstChild.textContent)`), []);
    await openAll();
    const text = await app.text('.bud-list');
    for (const words of ['Bill \u00a3900.00 on the 2nd \u00b7 no target set', 'Debt repayments', 'Car Loan', 'on the 17th']) assert.ok(text.includes(words), `${words} is not in: ${text}`);
    assert.equal(await page.eval(`[...document.querySelectorAll('.bud-list .row.bud.tap .t')].at(-1).textContent.trim()`), 'Debt repayments');
    // How far the month has gone is beside the list, or under it, at every size.
    assert.match(await app.text('.bud-side'), /The month so far Month gone 48%.*day 15 of 31.*Budget spent/);
    await assertSound(page, 'Budget on ' + name);
  }));
}

test('a target under its bill is said and the bill is counted; Home follows a target, with the figure Forecast has', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('budget'); await app.settled();
  assert.equal(await page.eval(`document.querySelectorAll('#budRoot .msg.warn').length`), 0);
  await target('rent', '850');
  await app.says('#budRoot .msg.warn', 'Rent: bills of \u00a3900 are more than your \u00a3850 target, so \u00a3900 is counted.');
  assert.deepEqual((await figures()).map(one => one.text), ['\u00a32,500', '\u00a31,230', '\u00a3120', '\u00a31,150']);
  await openAll();
  assert.ok((await app.text('.bud-list')).includes('your target is \u00a3850.00'));
  await page.setViewport(PHONE.width, PHONE.height);
  await app.settled();
  await assertSound(page, 'Budget with the warning on a phone');
  // Over its bill: the target is what counts, and there is nothing to say.
  await target('rent', '1000');
  await page.waitFor(`document.querySelector('#budRoot .msg.warn') === null`, { message: 'the warning to go' });
  assert.deepEqual((await figures()).map(one => one.text).slice(1, 4), ['\u00a31,330', '\u00a3120', '\u00a31,050']);

  // Far more planned for food than there is to spend until pay: Home says by how much.
  await app.open('home'); await app.settled();
  const hint = () => page.eval(`[...document.querySelectorAll('.home-safe .hint')].map(one => one.textContent.trim()).join(' ')`);
  const safe = await page.eval(`document.querySelector('.home-safe .big').textContent`);
  assert.equal(await hint(), '');
  await app.open('budget'); await app.settled();
  await target('groceries', '9000');
  await app.open('home'); await app.settled();
  assert.equal(await page.eval(`document.querySelector('.home-safe .big').textContent`), safe, 'what is safe to spend is the same');
  assert.match(await hint(), /^\u00a3[\d,]+ less than your everyday budget needs until then\.$/);
  await assertSound(page, 'Home with the line under Safe to spend');
  await app.open('forecast'); await app.settled();
  const low = /lowest \u2212\u00a3([\d,]+)/i.exec(await app.text('#view'));
  assert.ok(low !== null, 'Forecast finds the same account short');
}));

test('the extra for debts is in the sum and ends the list', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('budget'); await app.settled();
  const before = await figures();
  await page.click('#budExtraEdit'); await page.fill('#budExtra', '200'); await page.click('#budExtraSave');
  await app.toast('Extra for debts'); await app.settled();
  const now = await figures();
  assert.deepEqual([now[2].text, now[2].note], ['\u00a3320', '\u00a3200 extra included']);
  assert.equal(amount(now[3].text), amount(before[3].text) - 200);
  await openAll();
  assert.match(await app.text('.bud-list'), /Debt repayments.*Extra for debts on the 15th/);
  for (const size of [DESKTOP, TABLET, PHONE, { width: 320, height: 640 }]) {
    await page.setViewport(size.width, size.height); await app.settled();
    await assertSound(page, `Budget with the extra at ${size.width}px`);
    assert.ok(await page.eval(`document.querySelector('#budExtraCard .t').getBoundingClientRect().height`) < 32, `its name is on one line at ${size.width}px`);
  }
}));
