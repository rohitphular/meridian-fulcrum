// 0.60: a budget brought in from a CSV file, and copied from the month
// before, through the page on an empty book.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { start, attempt, assertSound, DESKTOP, PHONE } = require('./support/harness.cjs');

let app;
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-budget-'));
before(async () => { app = await start({ seed: 'empty', today: '2027-01-02' }); await app.signIn(); });
after(async () => { await app?.stop(); fs.rmSync(folder, { recursive: true, force: true }); });

async function bring(rows, done) {
  const page = app.page, file = path.join(folder, 'budget.csv');
  fs.writeFileSync(file, ['Month,Category group,Category,Amount', ...rows].join('\n') + '\n');
  await app.open('budget');
  await page.click('[data-go="import:budget"]');
  await page.locate('#impFile');
  assert.equal(await page.eval('document.getElementById("impType").value'), 'budget');
  await page.setFiles('#impFile', [file]);
  await page.waitFor('document.getElementById("impPreview").disabled === false', { message: 'the file to be read' });
  await page.click('#impPreview');
  await page.locate('#impTable');
  const seen = await app.text('#impRoot');
  await page.click('[data-act="commit-file"]');
  await app.says('#impRoot', done);
  return seen;
}

test('a budget file goes in from the Budget screen and its targets are on it; sent again with one amount changed, only that one changes', attempt(() => app, async () => {
  const page = app.page;
  await bring(['2027-01,Food,Groceries,138', '2027-01,Housing,Rent,1000', '2027-01,Income,Monthly pay,5'], 'Imported 2 budget targets.');
  await app.open('budget');
  const budget = await app.text('#view');
  for (const figure of ['\u00a3138.00', '\u00a31,000.00']) assert.ok(budget.includes(figure), figure);
  const seen = await bring(['2027-01,Food,Groceries,150', '2027-01,Housing,Rent,1000'], 'Updated 1 budget target.');
  assert.ok(seen.includes('\u00a3138.00 now, \u00a3150.00 from January 2027.'), seen);
  await app.open('budget');
  assert.ok((await app.text('#view')).includes('\u00a3150.00'));
  await assertSound(page, 'Budget');
}));

test('notes on a target are typed beside its amount, shown under its name, and stay when only the amount is changed', attempt(() => app, async () => {
  const page = app.page;
  await app.open('budget');
  await page.choose('#budSub', 'rent');
  await page.fill('#budNotes', 'Goes up <in> April');
  await page.click('#budSet');
  await app.says('body', 'Target for Rent is');
  await app.settled();
  await app.says('#view .bud-list', 'Goes up <in> April');
  for (const width of [320, 390, 768, 1024, 1100, 1280, 1800]) {
    await page.setViewport(width, 900);
    await app.settled();
    assert.equal(await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0, `${width}px`);
    await assertSound(page, `Budget with notes at ${width}px`);
    // The bar on a line is drawn at every width (0.62: a later rule had taken its width on a phone).
    assert.ok(await page.eval(`[...document.querySelectorAll('.bud-list .bud .bar')].every(bar => bar.getBoundingClientRect().width >= 80)`), `bars at ${width}px`);
    if (width >= 1100) assert.equal(await page.eval(`new Set([...document.querySelectorAll('.bud-set .tools-l > *')].map(node => Math.round(node.getBoundingClientRect().top))).size`), 1, `one row at ${width}px`);
  }
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await page.choose('#budSub', 'rent');
  assert.equal(await page.eval(`document.getElementById('budNotes').value`), 'Goes up <in> April');
  await page.choose('#budSub', 'groceries');
  assert.equal(await page.eval(`document.getElementById('budNotes').value`), '');
}));

test('Copy from the month before fills in the target that was ended, and says so when there is none to copy', attempt(() => app, async () => {
  const page = app.page;
  await app.open('budget');
  await page.click('#monthNext');
  await app.settled();
  // February: groceries ended, rent carries on.
  await page.choose('#budSub', 'groceries');
  await page.eval(`(() => { const box = document.getElementById('budAmount'); box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await page.click('#budSet');
  await app.says('body', 'Target removed for Groceries from February 2027.');
  await app.settled();
  assert.equal((await app.text('#view')).includes('\u00a3150.00'), false);
  assert.match(await app.text('#budCopy'), /Copy Jan 2027/);
  await page.click('#budCopy');
  await app.says('body', '1 target copied from January 2027 to February 2027.');
  await app.settled();
  assert.ok((await app.text('#view')).includes('\u00a3150.00'));
  assert.equal(await page.eval(`document.getElementById('budCopy')`), null, 'nothing is left to copy, so it is not offered (0.67)');
}));

test('both controls fit the screen at every width, and the amount keeps room to type in', attempt(() => app, async () => {
  const page = app.page;
  await app.open('budget');
  for (const size of [DESKTOP, { width: 1100, height: 800 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 720, height: 900 }, { width: 480, height: 800 }, PHONE, { width: 320, height: 640 }]) {
    await page.setViewport(size.width, size.height);
    await app.settled();
    if (await page.eval(`(() => { const b = document.getElementById('budOpen'); return b.getClientRects().length > 0 && b.getAttribute('aria-expanded') !== 'true'; })()`)) await page.click('#budOpen');
    await assertSound(page, `Budget at ${size.width}px`);
    assert.ok(await page.eval(`document.getElementById('budAmount').getBoundingClientRect().width`) >= 150, `the amount at ${size.width}px`);
    if (process.env.SHOTS) await page.screenshot(path.join(process.env.SHOTS, `budget-${size.width}.png`));
  }
}));
