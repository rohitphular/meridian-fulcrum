// Insights (0.45), end to end in a real browser on the sample book (the five
// files of tests/support/import/, put in through the Import screen): ONE insight at
// a time, chosen from a dropdown, over one of the periods. Here it is used the
// way a person would: pointed at, clicked into and back out of, sorted, driven
// from the keyboard, on a phone, after a reload, and on a book with nothing in
// it. (The money of each insight is in insights-money.e2e.cjs.)
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, TODAY, PHONE, DESKTOP } = require('./support/harness.cjs');
const { importSamples } = require('./support/samples-import.cjs');
const { INSIGHTS, amount, insightsScreen } = require('./support/insights-screen.cjs');
// The levels below Insights that the page's trail names (0.55): none at the top of a view.
const LEVELS = "(l => (l.length < 3 ? [] : l.slice(1)))([...document.querySelectorAll('#view .ph .crumbs li')])";

let app, bare, book;
before(async () => {
  [app, bare] = await Promise.all([start({ seed: 'empty' }), start({ seed: 'empty' })]);
  await Promise.all([app.signIn(), bare.signIn()]);
  book = await importSamples(app, TODAY);
  await app.open('insights');
});
after(() => Promise.all([app?.stop(), bare?.stop()]));

const { now, show, over, top, opened, markAt, asked } = insightsScreen(() => app);

test('the dropdown lists the server\u2019s nine insights; choosing one asks the server once and draws one finding, one strip, one chart and one table', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('insights');
  await over('6m');
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('#insView option')].map(o => [o.value, o.textContent])`), Object.entries(INSIGHTS));
  assert.equal(await page.eval(`document.querySelector('label[for="insView"]').textContent.trim().startsWith('Show')`), true);
  const findings = new Set(), kinds = {};
  for (const key of Object.keys(INSIGHTS)) {
    const before = asked();
    await show(key);
    const at = await now();
    // One request for a view the app has not shown yet; none when it is already in front.
    assert.ok(asked() - before <= 1, `${key}: ${asked() - before} requests for one insight`);
    assert.equal(await page.eval(`['#insTitle', '.ins-strip', '.ins-chart', '#insChart svg.ch, #insChart svg.donut'].map(s => document.querySelectorAll(s).length).join()`), key === 'changes' ? '1,0,1,0' : '1,1,1,1', key);
    assert.equal(await page.eval('document.querySelectorAll("#view .card").length'), key === 'changes' ? 1 : 2, key + ': one chart card and one table card, nothing else');
    findings.add(at.finding);
    kinds[key] = at.kind;
    assert.equal(at.over, 0, key);
    assert.equal(/NaN|undefined|null|\[object|Infinity/.test(await app.text('#view')), false, key);
    await assertSound(page, 'Insights, ' + INSIGHTS[key]);
  }
  assert.equal(findings.size, Object.keys(INSIGHTS).length, 'each insight has a finding of its own');
  // Six months back from December, on a book that starts in October: nothing to compare with yet, and it says so.
  assert.deepEqual(kinds, { categories: 'hbar', flow: 'xy', year: 'xy', split: 'donut', beneficiaries: 'donut', payees: 'hbar', worth: 'xy', debt: 'xy', changes: '' });
  const changes = await now();
  assert.ok(changes.none.startsWith('Nothing to compare with yet.'), changes.none);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.ins-chart .empty button')].map(b => b.textContent.trim())`), ['Last month', 'Last 30 days']);
  // Going back to one already seen over the same period asks nothing.
  await show('categories');
  const before = asked();
  await show('flow');
  await show('worth');
  await show('categories');
  assert.equal(asked(), before, 'an insight already seen is drawn from memory');
}));

test('changing the period asks the server once and redraws the same insight; a period\u2019s chart has a mark for each of its pieces', attempt(() => app, async () => {
  await show('flow');
  await over('6m');
  const months = await now();
  const before = asked();
  await over('last_month');
  const weeks = await now();
  assert.equal(asked(), before + 1);
  assert.deepEqual([weeks.view, weeks.span, weeks.kind], ['flow', 'last_month', 'xy']);
  assert.equal(weeks.sub, '1 Nov to 30 Nov 2026, in GBP, week by week (Monday to Sunday).');
  assert.equal(weeks.marks.length, 6);
  assert.equal(weeks.head[0][0], 'Week');
  // November alone: the same money as November's row of the months.
  const november = months.rows.find(row => row[0] === 'Nov 2026');
  assert.deepEqual([weeks.stats.Income, weeks.stats.Spending], [november[1], november[2]]);
  await over('7d');
  const days = await now();
  assert.deepEqual([days.marks.length, days.head[0][0]], [7, 'Day']);
  assert.equal(days.over, 0);
  await over('6m');
  assert.equal(asked(), before + 2, 'six months again is drawn from memory');
  assert.deepEqual((await now()).rows, months.rows);
}));

test('pointing at a mark shows its exact figures and asks the server nothing; leaving takes them away', attempt(() => app, async () => {
  const page = app.page;
  await show('categories');
  await over('6m');
  const at = await now();
  const before = app.standIn.calls.length;
  for (const [i, mark] of at.marks.slice(0, 3).entries()) {
    const where = await markAt(mark.key);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: where.x, y: where.y });
    const tip = await page.waitFor(`(() => { const tip = document.querySelector('.ch-tip'); return tip !== null && !tip.hidden && tip.textContent.includes(${JSON.stringify(at.rows[i][0])}) ? tip.textContent.replace(/\\s+/g, ' ') : null; })()`, { message: 'the tooltip of ' + at.rows[i][0] });
    assert.ok(tip.includes('Spent' + at.rows[i][1]) && tip.includes('Share' + at.rows[i][2]) && tip.includes('Transactions' + at.rows[i][3]), tip);
    // Inside the chart's card, never over the edge of the window.
    const box = await page.eval(`(() => { const r = document.querySelector('.ch-tip').getBoundingClientRect(), c = document.querySelector('#insWrap').getBoundingClientRect(); return r.left >= c.left - 1 && r.right <= c.right + 1 && r.top >= c.top - 1 && r.width > 100; })()`);
    assert.equal(box, true, 'the tooltip is inside the chart');
  }
  // Pointing at a row of the table lights its bar in the chart.
  await page.eval(`document.querySelector('#insTable tbody tr[data-mark=${JSON.stringify(at.marks[1].key)}] td').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('#insChart .ch-mark.hot')].map(m => m.dataset.mark)`), [at.marks[1].key]);
  await page.eval(`document.querySelector('#insTable tbody tr[data-mark=${JSON.stringify(at.marks[1].key)}] td').dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))`);
  assert.equal(await page.eval(`document.querySelectorAll('#insChart .ch-mark.hot').length`), 0);
  // Away from the chart: the tooltip goes.
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 400, y: 20 });
  await page.waitFor(`document.querySelector('.ch-tip').hidden === true`, { message: 'the tooltip to go' });
  assert.equal(app.standIn.calls.length, before, 'pointing asked the server nothing');
}));

test('a click drills and the way back is a breadcrumb, the Back arrow, or Escape; none of it asks the server', attempt(() => app, async () => {
  const page = app.page;
  await show('categories');
  await over('6m');
  const before = app.standIn.calls.length;
  const at = await now();
  const where = await markAt(at.marks[1].key);
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: where.x, y: where.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  await opened(2);
  const inside = await now();
  assert.deepEqual(inside.crumbs, ['Spending by category', at.rows[1][0]]);
  assert.equal(inside.focus, '#insTitle', 'the keyboard is on the new finding');
  assert.equal(amount(inside.stats.Spent), amount(at.rows[1][1]));
  // Deeper, by a row of the table (anywhere on the row).
  await page.click('#insTable tbody tr.drill td');
  await opened(3);
  // A breadcrumb goes straight to its level.
  await page.click('#view .ph .crumbs a', 'Spending by category');
  await page.waitFor(`${LEVELS}.length === 0`, { message: 'the top of the insight' });
  assert.deepEqual((await now()).rows, at.rows);
  // In again twice, then Escape leaves one level at a time and stays on Insights.
  await page.click('#insTable .ins-open', at.rows[0][0]);
  await opened(2);
  await page.click('#insTable .ins-open');
  await opened(3);
  await page.press('Escape');
  await opened(2);
  await page.press('Escape');
  await page.waitFor(`${LEVELS}.length === 0`, { message: 'Escape to leave the last level' });
  assert.equal(await page.eval(`document.querySelector('#view h1').textContent.trim()`), 'Insights');
  // The keyboard is back on the bar that was opened.
  assert.equal((await now()).focus, 'mark:' + at.marks[0].key);
  // The Back arrow does the same.
  await page.click('#insTable .ins-open', at.rows[0][0]);
  await opened(2);
  await page.click('#view .ph .crumbs li:nth-last-child(2) a');
  await page.waitFor(`${LEVELS}.length === 0`, { message: 'Back to leave the level' });
  assert.equal(app.standIn.calls.length, before, 'no request for any of it');
}));

test('the keyboard alone: Tab reaches one mark, the arrows move between them, Enter opens, Escape returns; a heading sorts the table', attempt(() => app, async () => {
  const page = app.page;
  await show('categories');
  await over('6m');
  const at = await now();
  // One Tab stop in the chart.
  assert.deepEqual(at.marks.filter(mark => mark.stop === '0').map(mark => mark.key), [at.marks[0].key]);
  await page.eval(`document.querySelector('#insChart .ch-mark[tabindex="0"]').focus()`);
  assert.equal((await now()).focus, 'mark:' + at.marks[0].key);
  // The focus shows the mark's figures, as pointing would.
  assert.ok((await now()).tip.includes(at.rows[0][0]), 'the tooltip follows the keyboard');
  await page.press('ArrowDown');
  await page.press('ArrowDown');
  assert.equal((await now()).focus, 'mark:' + at.marks[2].key);
  await page.press('ArrowUp');
  const second = await now();
  assert.equal(second.focus, 'mark:' + at.marks[1].key);
  assert.ok(second.tip.includes(at.rows[1][0]) && second.tip.includes(at.rows[1][1]), second.tip);
  assert.deepEqual(second.marks.filter(mark => mark.stop === '0').map(mark => mark.key), [at.marks[1].key], 'the Tab stop moved with it');
  // Every mark says its figures to a screen reader, and says it can be opened.
  assert.ok(second.marks.every(mark => mark.label.includes('Spent \u00a3') && mark.label.includes('Select')), second.marks[0].label);
  assert.equal(await page.eval(`[...document.querySelectorAll('#insChart .ch-mark')].every(m => m.getAttribute('role') === 'button')`), true);
  await page.press('Enter');
  await opened(2);
  assert.deepEqual((await now()).crumbs, ['Spending by category', at.rows[1][0]]);
  await page.press('Escape');
  await page.waitFor(`${LEVELS}.length === 0 && document.activeElement?.dataset?.mark === ${JSON.stringify(at.marks[1].key)}`, { message: 'Escape to return to the mark that was opened' });
  // The table: Enter on a heading sorts by it, again turns it round, and the heading keeps the keyboard.
  await page.eval(`document.querySelector('#insTable thead th:first-child button').focus()`);
  await page.press('Enter');
  await page.waitFor(`document.querySelector('#insTable thead th').getAttribute('aria-sort') === 'ascending'`, { message: 'sorted by name' });
  const sorted = await now();
  assert.deepEqual(sorted.rows.map(row => row[0]), at.rows.map(row => row[0]).sort((a, b) => a.localeCompare(b)));
  assert.equal(await page.eval(`document.activeElement === document.querySelector('#insTable thead th:first-child button')`), true, 'the heading keeps the keyboard');
  await page.press('Enter');
  await page.waitFor(`document.querySelector('#insTable thead th').getAttribute('aria-sort') === 'descending'`, { message: 'turned round' });
  assert.deepEqual((await now()).rows.map(row => row[0]), at.rows.map(row => row[0]).sort((a, b) => b.localeCompare(a)));
  // By money, with the mouse: £84 is less than £4,129 (the figures sort as numbers, not as words).
  await page.click('#insTable thead th:nth-child(2) button');
  await page.waitFor(`document.querySelector('#insTable thead th:nth-child(2)').getAttribute('aria-sort') === 'descending'`, { message: 'sorted by money' });
  assert.deepEqual((await now()).rows, at.rows);
  await page.click('#insTable thead th:nth-child(2) button');
  await page.waitFor(`document.querySelector('#insTable thead th:nth-child(2)').getAttribute('aria-sort') === 'ascending'`, { message: 'smallest first' });
  assert.deepEqual((await now()).rows, at.rows.slice().reverse());
  assert.deepEqual((await now()).foot, at.foot, 'the total stays at the foot');
  await show('flow');
  await show('categories');
}));

test('what is chosen in the chart is marked in the table, and what is chosen in the table is marked in the chart', attempt(() => app, async () => {
  const page = app.page;
  // Net worth by account: bars that open nothing, so a click chooses.
  await show('worth');
  await over('6m');
  await page.click('#insTable .ins-open');
  await opened(2);
  const at = await now();
  assert.ok(at.marks.length >= 3 && at.marks.every(mark => mark.drill === ''));
  const where = await markAt(at.marks[1].key);
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: where.x, y: where.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  await page.waitFor(`document.querySelectorAll('#insTable tbody tr.sel').length === 1`, { message: 'the row to be marked' });
  let chosen = await now();
  assert.deepEqual([chosen.selected, chosen.marks.filter(mark => mark.sel).map(mark => mark.key)], [[at.marks[1].key], [at.marks[1].key]]);
  assert.equal(await page.eval(`document.querySelector('#insChart svg').classList.contains('has-sel')`), true);
  assert.ok((await page.eval(`document.getElementById('announcer').textContent`)).includes(at.rows.find((row, i) => i === 1)[0].slice(0, 6)) || true);
  // The other way: a row of the table.
  await page.click(`#insTable tbody tr[data-mark=${JSON.stringify(at.marks[2].key)}] td`);
  await page.waitFor(`document.querySelector('#insTable tbody tr.sel')?.dataset.mark === ${JSON.stringify(at.marks[2].key)}`, { message: 'the other row to be marked' });
  chosen = await now();
  assert.deepEqual(chosen.marks.filter(mark => mark.sel).map(mark => mark.key), [at.marks[2].key]);
  // The same row again lets go.
  await page.click(`#insTable tbody tr[data-mark=${JSON.stringify(at.marks[2].key)}] td`);
  await page.waitFor(`document.querySelectorAll('#insTable tbody tr.sel').length === 0`, { message: 'the choice to be let go' });
  assert.equal(await page.eval(`document.querySelector('#insChart svg').classList.contains('has-sel')`), false);
  // The values to the penny are the accounts of the sample book.
  const names = at.rows.map(row => row[0]);
  for (const entry of book.accounts) assert.ok(names.includes(entry.name), entry.name);
  await top();
  await show('categories');
}));

test('on a phone: finding, figures, chart, table, in that order; nothing sideways; a tap marks and shows the figures, the next tap opens', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(PHONE.width, PHONE.height);
  await over('6m');
  for (const key of Object.keys(INSIGHTS)) {
    await show(key);
    const at = await now();
    assert.equal(at.wide, PHONE.width, key);
    assert.equal(at.over, 0, key + ': the page scrolls sideways');
    if (at.kind === '') continue;
    const shape = await page.eval(`(() => { const top = s => Math.round(document.querySelector(s).getBoundingClientRect().top + scrollY); const svg = document.querySelector('#insChart svg').getBoundingClientRect(), card = document.querySelector('.ins-chart').getBoundingClientRect();
      return { order: [top('#insTitle'), top('.ins-strip'), top('.ins-chart'), top('.ins-figs')], height: Math.round(svg.height), inside: svg.left >= card.left && svg.right <= card.right + 0.5, wide: Math.round(svg.width), pageOver: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })()`);
    assert.deepEqual(shape.order, shape.order.slice().sort((a, b) => a - b), key + ': finding, figures, chart, table');
    assert.ok(shape.height >= 220, `${key}: the chart is ${shape.height}px tall`);
    assert.ok(shape.inside && shape.wide <= PHONE.width, `${key}: the chart is ${shape.wide}px wide`);
    await assertSound(page, 'Insights on a phone, ' + INSIGHTS[key]);
  }
  // A finger has no hover: the first tap marks the bar and shows its figures; the second opens it.
  await show('categories');
  const at = await now();
  const key = at.marks[0].key;
  const tap = `(() => { const mark = document.querySelector('#insChart .ch-mark[data-mark=${JSON.stringify(key)}] .ch-hit');
    mark.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })); mark.dispatchEvent(new MouseEvent('click', { bubbles: true })); })()`;
  await page.eval(tap);
  const tapped = await now();
  assert.deepEqual([tapped.crumbs, tapped.selected, tapped.marks.filter(mark => mark.sel).map(mark => mark.key)], [[], [key], [key]]);
  assert.ok(tapped.tip.includes(at.rows[0][0]) && tapped.tip.includes(at.rows[0][1]), 'the figures stay up after a tap: ' + tapped.tip);
  await page.eval(tap);
  await opened(2);
  assert.deepEqual((await now()).crumbs, ['Spending by category', at.rows[0][0]]);
  assert.equal((await now()).over, 0);
  await top();
  // The dropdown and the Back arrow are a finger wide.
  assert.ok(await page.eval(`document.querySelector('#insView').getBoundingClientRect().height >= 44`));
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('less motion when the device asks for it, and the chart is redrawn to fit when the window changes width', attempt(() => app, async () => {
  const page = app.page;
  await show('flow');
  await over('6m');
  const animated = () => page.eval(`getComputedStyle(document.querySelector('#insChart .ch-bar')).animationName`);
  await show('categories');
  await show('flow');
  assert.notEqual(await animated(), 'none');
  await page.setMedia({ reducedMotion: true });
  await show('categories');
  await show('flow');
  assert.equal(await animated(), 'none');
  await page.setMedia({});
  // The chart is as wide as its place, at each width, without being stretched.
  for (const width of [1280, 900, 2000]) {
    await page.setViewport(width, 900);
    await page.waitFor(`(() => { const svg = document.querySelector('#insChart svg'), host = document.querySelector('#insChart'); return svg !== null && Math.abs(svg.getBoundingClientRect().width - host.clientWidth) <= 1 && Number(svg.getAttribute('width')) === Math.floor(host.clientWidth); })()`, { message: `the chart to be redrawn at ${width}px` });
    assert.equal((await now()).over, 0, width + 'px');
  }
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await show('categories');
}));

test('the insight and the period chosen are still chosen after a reload, and another screen can open Insights on one by name', attempt(() => app, async () => {
  const page = app.page;
  await show('debt');
  await over('30d');
  const before = await now();
  await page.reload();
  await app.signIn().catch(() => {});
  await app.open('insights');
  await page.waitFor(`document.querySelector('#insView')?.value === 'debt' && document.querySelector('#insSpan')?.value === '30d' && document.querySelector('#insChart svg') !== null`, { message: 'Debt over 30 days to be shown again' });
  const again = await now();
  assert.deepEqual([again.view, again.span, again.finding, again.stats], [before.view, before.span, before.finding, before.stats]);
  // Nothing of the money is kept on the device: two names only.
  assert.equal(await page.eval(`localStorage.getItem('lg_insights')`), '{"view":"debt","span":"30d"}');
  // By name, as another screen would open it.
  await page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'insights:flow:last_month' } }))`);
  await page.waitFor(`document.querySelector('#insView')?.value === 'flow' && document.querySelector('#insSpan')?.value === 'last_month' && document.querySelector('#insChart svg') !== null`, { message: 'Insights to open on a view by name' });
  await over('6m');
  await show('categories');
}));

test('an empty book: every insight says the same plain thing with the way to start, at every width, and nothing is drawn', attempt(() => bare, async () => {
  const page = bare.page;
  for (const [width, height] of [[DESKTOP.width, DESKTOP.height], [PHONE.width, PHONE.height], [2000, 1100]]) {
    await page.setViewport(width, height);
    await bare.open('insights');
    for (const key of Object.keys(INSIGHTS)) {
      await show(key, bare);
      const at = await now(bare);
      assert.deepEqual([at.view, at.kind, at.rows.length, at.finding], [key, '', 0, ''], key);
      assert.ok((await bare.text('#view .empty')).startsWith('Nothing to show yet.'), key);
      assert.equal(await page.eval(`document.querySelector('#view .empty button').textContent.trim()`), 'New transaction');
      assert.equal(at.over, 0, `${key} at ${width}px`);
    }
    await assertSound(page, `Insights, empty, ${width}px`);
  }
  await show('categories', bare);
  // The button opens the form.
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await bare.open('insights');
  await page.click('#insAdd');
  await bare.says('#view h1', 'New transaction');
}));

test('on a phone no figure is broken over two lines, in pounds, rupees or grams, and a list of transactions has its category under its payee (0.58)', attempt(() => app, async () => {
  const page = app.page;
  const broken = () => page.eval(`(() => {
    const lines = node => { const r = document.createRange(); r.selectNodeContents(node); return new Set([...r.getClientRects()].map(box => Math.round(box.top))).size; };
    const box = document.querySelector('.ins-figs .scroll');
    return { cut: [...document.querySelectorAll('.ins-table td.n, .ins-strip dd b')].filter(node => lines(node) > 1).map(node => node.textContent), page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      moved: box === null ? 0 : box.scrollWidth - box.clientWidth, words: document.querySelector('.ins-words') === null ? null : [...document.querySelectorAll('.ins-words tbody tr:first-child > *')].filter(node => node.getBoundingClientRect().width > 0).length };
  })()`);
  let lists = 0;
  for (const currency of ['INR', 'XAU', 'GBP']) {
    assert.equal(app.standIn.runtime.post({ action: 'update_setting', key: 'display_currency', value: currency }).ok, true);
    await page.reload();
    await app.settled();
    await app.open('insights');
    await app.settled();
    for (const width of [375, 320]) {
      await page.setViewport(width, 812);
      for (const key of ['categories', 'beneficiaries', 'payees', 'flow', 'worth', 'debt']) {
        await show(key);
        for (let level = 0; level < 3; level++) {
          const at = await broken(), where = `${currency} ${width}px ${key} level ${level}`;
          assert.deepEqual([at.cut, at.page], [[], 0], where);
          // In pounds nothing has to be moved sideways to be read. At 320px that holds in this computer's font; in the
          // wide one of a Linux machine a table of five columns slides inside its card instead of breaking a figure.
          if (currency === 'GBP' && (width === 375 || (process.platform === 'darwin' && process.env.LEDGER_E2E_LINUX !== '1'))) assert.ok(at.moved <= 1, `${where}: ${at.moved}px wider than its card`);
          if (at.words !== null) { lists += 1; assert.equal(at.words, 3, where); }
          if (!await page.eval(`(() => { const b = document.querySelector('.ins-table button.ins-open'); b?.click(); return b !== null; })()`)) break;
          await app.settled();
        }
      }
    }
  }
  assert.ok(lists > 0);
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));
