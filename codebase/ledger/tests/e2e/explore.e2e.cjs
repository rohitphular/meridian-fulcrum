// 0.64 in a real browser: Explore, on a book of a few months. Grouped by one
// thing and narrowed by others, from a row, from the controls and from a
// project's page; the way back by Escape, by Back and by a chip; at six widths.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, DESKTOP, PHONE } = require('./support/harness.cjs');

let app, flat;
const size = to => app.page.setViewport(to.width, to.height);
const rows = () => app.page.eval(`[...document.querySelectorAll('#expList .row')].map(row => [row.querySelector('.t').textContent.trim(), row.querySelector('.amt').textContent.trim()])`);
const chips = () => app.page.eval(`[...document.querySelectorAll('.exp-chips button')].map(chip => chip.textContent.trim())`);
const by = () => app.page.eval(`document.getElementById('expBy').value`);
const ready = async want => { await app.page.waitFor(`document.getElementById('expBy')?.value === ${JSON.stringify(want)} && document.getElementById('view').getAttribute('aria-busy') !== 'true'`, { message: `the rows by ${want}` }); await app.settled(); };
const press = async name => { const at = await app.page.eval(`[...document.querySelectorAll('#expList .row.tap')].find(row => row.querySelector('.t').textContent.trim() === ${JSON.stringify(name)}).dataset.row`); await app.page.click(`#expList .row.tap[data-row="${at}"]`); };

before(async () => {
  app = await start({ seed: 'empty', today: '2026-12-20' });
  const make = (action, fields) => { const answer = app.standIn.runtime.post({ action, ...fields }); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data.id; };
  const account = (name, subtype_key, opening_balance) => make('create_account', { name, institution: '', subtype_key, currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance });
  flat = make('create_project', { name: 'Harbour Flat', type_key: 'property' });
  const trip = make('create_project', { name: 'Lakes Trip', type_key: 'trip' });
  const bank = account('Everyday', 'current', '9000'), loan = account('Flat loan', 'mortgage', '-90000');
  const add = (subcategory_key, from, to, amount, day, more = {}) => make('create_transaction', { subcategory_key, ...(from ? { from_account_id: from, from_amount: amount } : {}), ...(to ? { to_account_id: to, to_amount: amount } : {}), occurred_at: day + 'T10:00', ...more });
  for (const month of ['08', '09', '10', '11', '12']) {
    add('rent-received', null, bank, '900', `2026-${month}-03`, { project_id: flat });
    add('interest-charged', loan, null, '310.25', `2026-${month}-05`, { project_id: flat });
    add('groceries', bank, null, '120.40', `2026-${month}-08`, { payee_name: 'Corner Shop' });
    add('groceries', bank, null, '40', `2026-${month}-09`, { payee_name: 'Market' });
  }
  add('repairs', bank, null, '240', '2026-11-10', { project_id: flat, payee_name: 'Fixer' });
  add('flights', bank, null, '420', '2026-12-01', { project_id: trip });
  await app.signIn();
});
after(async () => { await app?.stop(); });

test('a row opens into the next thing, and Escape, Back and a chip each lead back', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await app.open('explore');
  await ready('group');
  assert.equal((await rows())[0][0], 'Cost of debt', JSON.stringify(await rows()));
  await press('Food');
  await ready('sub');
  await page.eval('history.back()');
  await ready('group');
  assert.deepEqual(await chips(), [], 'Back to how it first opened');
  await press('Food');
  await ready('sub');
  assert.deepEqual([await chips(), await rows()], [['Category group: Food'], [['Groceries', '\u00a3802.00']]]);
  await press('Groceries');
  await ready('payee');
  assert.deepEqual(await rows(), [['Corner Shop', '\u00a3602.00'], ['Market', '\u00a3200.00']]);
  await app.says('#expRoot', '10 transactions');
  await page.press('Escape');
  await ready('sub');
  assert.deepEqual(await chips(), ['Category group: Food']);
  await page.eval('history.back()');
  await ready('payee');
  assert.equal((await chips()).length, 2, 'Back is where it was before Escape');
  await page.click('.exp-chips [data-drop="group"]');
  await page.waitFor(`document.querySelectorAll('.exp-chips button').length === 1`, { message: 'the chip to go' });
  await app.settled();
  await page.click('.exp-chips [data-drop="sub"]');
  await page.waitFor(`document.querySelectorAll('.exp-chips button').length === 0`, { message: 'the last chip to go' });
  await app.settled();
  assert.equal(await by(), 'payee');
}));

test('the controls: another measure, grouping and period, and only one project; the keyboard opens a row', attempt(() => app, async () => {
  const page = app.page;
  await page.choose('#expBy', 'project');
  await ready('project');
  await page.choose('#expMeasure', 'cost');
  await page.waitFor(`document.getElementById('view').textContent.includes('Real cost by project')`, { message: 'the real cost' });
  await app.settled();
  assert.deepEqual((await rows()).find(row => row[0] === 'Harbour Flat'), ['Harbour Flat', '\u2212\u00a32,708.75']);
  await page.choose('#expSpan', 'month');
  await page.waitFor(`document.getElementById('expList').textContent.includes('Change')`, { message: 'the period before' });
  await app.settled();
  await page.choose('#expOnly', 'project=' + flat);
  await ready('group');
  assert.deepEqual(await chips(), ['Project: Harbour Flat']);
  await page.eval(`document.querySelector('#expList .row.tap').focus()`);
  await page.press('Enter');
  await ready('sub');
  assert.equal((await chips()).length, 2);
}));

test('custom dates (0.70): a box at Period, over the page; Apply asks once and shuts it; Escape and a press elsewhere change nothing', attempt(() => app, async () => {
  const page = app.page;
  const at = () => page.eval(`JSON.stringify([...document.querySelectorAll('.exp-tools .pick-l, .stats, #expList')].map(n => { const r = n.getBoundingClientRect(); return [r.left, r.top + scrollY, r.width].map(Math.round); }))`);
  const box = () => page.eval(`(() => { const n = document.getElementById('expDates'); if (n === null) return null; const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, whole: n.scrollHeight <= n.clientHeight + 1 }; })()`);
  const day = (id, value) => page.eval(`document.getElementById('${id}').value = '${value}'`);
  const period = () => page.eval(`document.getElementById('expSpan').selectedOptions[0].textContent`);
  const asked = () => app.calls('view_explore').length;
  for (const one of [DESKTOP, { width: 768, height: 900 }, PHONE]) {
    await size(one);
    await page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'explore', exact: true } }))`);
    await ready('group'); await app.settled();
    const still = await at(), before = asked();
    await page.choose('#expSpan', 'custom');
    const shown = await box();
    assert.ok(shown.left >= 0 && shown.right <= one.width && shown.bottom <= one.height && shown.whole, JSON.stringify(shown));
    assert.deepEqual([await at(), await period(), asked(), await page.eval('document.activeElement.id')], [still, 'Last 6 months', before, 'expFrom']);
    await assertSound(page, `Explore with its dates at ${one.width}px`);
    await page.press('Escape');
    assert.deepEqual([await box(), await period(), asked()], [null, 'Last 6 months', before]);
    // The same choice again opens it again; a press elsewhere shuts it.
    await page.choose('#expSpan', 'custom');
    assert.notEqual(await box(), null);
    await page.click('#view h1');
    assert.deepEqual([await box(), await period()], [null, 'Last 6 months']);
    await page.choose('#expSpan', 'custom');
    await day('expFrom', '2026-12-25'); await day('expTo', '2026-12-20'); await page.click('#expApply');
    assert.equal(await app.text('#expDatesError'), 'From is after To.');
    await day('expFrom', ''); await page.click('#expApply');
    assert.deepEqual([await app.text('#expDatesError'), asked()], ['Choose both dates.', before]);
    await day('expFrom', '2026-12-05'); await page.click('#expApply');
    await page.waitFor(`document.getElementById('expSpan')?.value === '2026-12-05_2026-12-20'`, { message: 'the figures of the range' });
    await app.settled();
    assert.deepEqual([await box(), await period()], [null, '5 Dec to 20 Dec 2026']);
    assert.equal(JSON.stringify(JSON.parse(await at()).slice(0, 4)), JSON.stringify(JSON.parse(still).slice(0, 4)), 'the filters stand where they stood');
    assert.deepEqual((await rows()).find(row => row[0] === 'Food'), ['Food', '\u00a3160.40']);
    // Opened again it has those dates, and a row opened keeps the range.
    await page.choose('#expSpan', 'custom');
    assert.deepEqual(await page.eval(`[document.getElementById('expFrom').value, document.getElementById('expTo').value]`), ['2026-12-05', '2026-12-20']);
    await page.press('Escape');
    await page.click('#expList .row.tap'); await ready('sub');
    assert.equal(await period(), '5 Dec to 20 Dec 2026');
  }
  await size(DESKTOP);
}));

test('sound at every width, plain and narrowed; and a project\u2019s page opens it on that project', attempt(() => app, async () => {
  const page = app.page;
  for (const place of ['explore:spending/payee/month', 'explore:cost/sub/all/project=' + flat]) {
    await page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: ${JSON.stringify(place)} } }))`);
    await ready(place.split('/')[1]);
    for (const width of [320, 390, 768, 1024, 1280, 1800]) {
      await size({ width, height: 900 });
      await app.settled();
      assert.equal(await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0, `${place} at ${width}px`);
      await assertSound(page, `Explore at ${width}px`);
    }
  }
  await size(DESKTOP);
  await page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: ${JSON.stringify('projects:see:' + flat)} } }))`);
  await app.says('#prpRoot', 'Explore it');
  await page.click('#prpRoot [data-go^="explore:"]');
  await app.says('#view h1', 'Explore');
  await ready('group');
  assert.deepEqual(await chips(), ['Project: Harbour Flat']);
}));
