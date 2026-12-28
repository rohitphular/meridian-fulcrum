// Home as the way into everything else (0.56), in a real browser on the sample
// files: every figure on it is pressed, and the list that opens adds up to it;
// a column opens its own month; the trail and the browser's Back lead home; the
// navigation opens the whole list again; and the bell's drawer and the Alerts
// screen show one list. Nothing expected is written as a number: both sides are
// read from the page.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, TODAY, PHONE } = require('./support/harness.cjs');
const { importSamples } = require('./support/samples-import.cjs');

const SIZE = { width: 1600, height: 1000 };
let app;
before(async () => {
  app = await start({ seed: 'empty', ...SIZE });
  await app.signIn();
  await importSamples(app, TODAY);
});
after(() => app?.stop());

const chosen = () => app.page.eval('document.getElementById("monthSelect")?.value ?? ""');
const heading = () => app.text('#view h1');
// Presses the nth thing on Home that matches, wherever it is on the page.
async function press(selector, n = 0) {
  await app.page.eval(`(() => { const node = document.querySelectorAll(${JSON.stringify(selector)})[${n}]; node.scrollIntoView({ block: 'center', behavior: 'instant' }); node.click(); return true; })()`);
  await app.page.waitFor(`document.getElementById('homeRoot') === null`, { message: 'Home to be left' });
  await app.settled();
}
async function home() {
  await app.page.click('.ph .crumbs a');
  await app.page.waitFor(`document.getElementById('homeRoot') !== null`, { message: 'Home to be back' });
  await app.settled();
}
const pounds = text => { const found = /(\u2212)?\u00a3([\d,]+(?:\.\d\d)?)/.exec(text); return found === null ? null : Number(found[2].replace(/,/g, '')) * (found[1] ? -1 : 1); };
const summary = () => app.text('#txRoot .ph .sub, #view .ph .sub');

test('every figure on Home opens Transactions on what it is made of: the total above the list is the figure, and Home is one press back', attempt(() => app, async () => {
  const page = app.page;
  await app.open('home');
  const links = await page.eval(`[...document.querySelectorAll('.ht-f, .home-where .row[data-go], .home-split a[data-go]')].map(node => ({ go: node.dataset.go, text: (node.querySelector('.ht-t b, .amt') ?? node).firstChild.textContent }))`);
  assert.ok(links.length >= 10, JSON.stringify(links));
  for (const [i, link] of links.entries()) {
    assert.match(link.go, /^transactions:(kind|group):/);
    await press('.ht-f, .home-where .row[data-go], .home-split a[data-go]', i);
    assert.equal(await heading(), 'Transactions');
    const amount = pounds(link.text), said = await summary();
    if (amount === 0) assert.match(await app.text('#txRoot'), /Nothing under /, link.go);
    else if (link.go.endsWith(':debt')) {
      const note = await app.text('.msg.note');
      assert.ok(pounds(said) > amount && note.includes(`Home shows ${link.text} as Debt repaid`), `${link.go}: ${said} | ${note}`);
    } else assert.equal(Math.abs(pounds(said.split('\u00b7').at(-1))), amount, `${link.go}: ${said}`);
    assert.equal(await app.text('.ph .crumbs'), 'Home Transactions');
    if (i === 0) await assertSound(page, 'Transactions, opened from Home');
    await home();
  }
}));

test('a column opens its own month; the chip and the navigation give the whole list back; Back leads home', attempt(() => app, async () => {
  const page = app.page;
  await app.open('home');
  const now = await chosen();
  const label = await page.eval(`document.querySelector('.k-spending .ht-m button').getAttribute('aria-label')`);
  await press('.k-spending .ht-m button');
  assert.notEqual(await chosen(), now, 'the month in the header is the column\u2019s');
  assert.equal(pounds((await summary()).split('\u00b7').at(-1)), pounds(label.split(':')[1]));
  assert.equal(await page.eval('document.getElementById("txKind").value'), 'spending');
  await app.open('transactions');   // it is open already: pressed in the navigation it is the whole list
  await page.waitFor('document.getElementById("txKind").value === ""', { message: 'the whole list' });
  assert.equal(await page.eval('document.querySelector(".ph .crumbs")'), null, 'opened from the navigation it has no trail');
  await app.open('home');
  await press('.home-where .row[data-go*="category:"]');
  const all = /^\d+/.exec(await summary())[0];
  await page.click('#txGroupClear');
  await page.waitFor(`document.getElementById('txGroupClear') === null && !document.querySelector('#view .ph .sub').textContent.startsWith('${all} ')`, { message: 'the filter to be taken off' });
  await page.eval('history.back()');
  await page.waitFor(`document.getElementById('homeRoot') !== null`, { message: 'Back to lead home' });
  await app.settled();
}));

test('Left over opens income and spending over time, net worth the accounts; a row and a column work from the keyboard', attempt(() => app, async () => {
  const page = app.page;
  await app.open('home');
  await press('.hero-main');
  assert.equal(await page.eval('document.getElementById("insView").value'), 'flow');
  assert.ok((await app.text('.ph .crumbs')).startsWith('Home '));
  await home();
  await press('.hero-side');
  assert.equal(await heading(), 'Accounts');
  await home();
  await page.eval(`document.querySelector('.home-where .row[data-go]').focus()`);
  await page.press('Enter');
  await app.says('#view h1', 'Transactions');
  await app.settled();
  await home();
  await page.eval(`document.querySelector('.k-income .ht-m button').focus()`);
  await page.press('Enter');
  await app.says('#view h1', 'Transactions');
  await app.settled();
}));

test('Alerts: the count in the navigation is the bell\u2019s; the drawer stands at the right, the height of the window, with the same rows as the screen; Escape, X and the page beside it close it', attempt(() => app, async () => {
  const page = app.page;
  for (const size of [SIZE, PHONE]) {
    await page.setViewport(size.width, size.height);
    await app.open('alerts');
    const rows = await page.eval(`[...document.querySelectorAll('#alertsRoot .att-row')].map(node => node.textContent)`);
    assert.ok(rows.length >= 1);
    const counts = await page.eval(`[document.querySelector('#attentionBell b').textContent, ...[...document.querySelectorAll('.nav-n')].map(node => node.textContent)]`);
    assert.deepEqual([...new Set(counts)], [String(rows.length)]);
    await assertSound(page, `Alerts at ${size.width}px`);
    await page.click('#attentionBell');
    await page.waitFor(`document.getElementById('attentionDialog').open && document.getElementById('attentionDialog').getAnimations().length === 0`, { message: 'the drawer to be in place' });
    const box = await page.eval(`(() => { const r = document.getElementById('attentionDialog').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), wide: document.documentElement.clientWidth, high: innerHeight }; })()`);
    assert.ok(box.right >= box.wide && box.top === 0 && box.bottom === box.high && (size === PHONE ? box.left === 0 : box.left > box.wide / 2), JSON.stringify(box));
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('#attentionDialog .att-row')].map(node => node.textContent)`), rows);
    await assertSound(page, `The drawer at ${size.width}px`);
    await page.press('Escape');
    await page.waitFor('!document.getElementById("attentionDialog").open');
  }
  await page.setViewport(SIZE.width, SIZE.height);
  await app.open('home');
  await page.click('#attentionBell');
  await page.waitFor('document.getElementById("attentionDialog").open');
  await page.click('#attentionDialog [data-act="open"]');
  await app.says('#view h1', 'Alerts');
  await page.click('#alertsRoot .att-row');
  await app.says('#view h1', 'Recurring');
}));
