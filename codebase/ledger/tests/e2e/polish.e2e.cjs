// Review round 5, the polish pass, in a real browser on the sample book (the
// files of tests/support/import/, put in through the Import screen, with one payee
// whose name is far too long for a phone): what the designer's review changed
// and must keep holding. A name on a list is read whole on a phone; an amount
// keeps one line in tabular figures; a button that cannot be pressed does not
// look like the main action; a refused row of an import is marked as an
// error; and the handful of layouts the review settled (Budget's badge,
// Recurring's account field, the facts of Settings, the strip and Insights'
// two dropdowns on a phone, Import and Reconcile in a column of their own).
//
// Widths are measured with clientWidth, scrollWidth and getBoundingClientRect,
// never with a font's own width, so the file holds as Chrome on Linux draws
// the page too (LEDGER_E2E_LINUX=1: a 15px scrollbar and a wider font).
// Nothing here relies on timing: every step waits for the app to be idle.
'use strict';
const path = require('node:path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, openGroups, openMenu, assertSound, TODAY, DESKTOP } = require('./support/harness.cjs');
const { importSamples } = require('./support/samples-import.cjs');

const SAMPLES = path.join(__dirname, '..', 'support', 'import');
const PHONES = [{ width: 320, height: 640 }, { width: 375, height: 812 }];
const LONG = 'Bartholomew & Featherstonehaugh Organic Wholefoods Emporium Ltd';

let app;
before(async () => {
  app = await start({ seed: 'empty' });
  await app.signIn();
  await importSamples(app, TODAY);
  const runtime = app.standIn.runtime, token = runtime.ctx.createSession_().token;
  const accounts = runtime.get({ action: 'view_accounts', token }).data.groups.flatMap(group => group.accounts);
  const saver = accounts.find(account => account.name === 'Rainy Day Saver');
  assert.equal(runtime.post({ action: 'create_goal', token, name: 'Holiday', kind: 'save', account_id: saver.id, target_amount: '10000', target_on: '2027-06-30' }).ok, true);
  assert.equal(runtime.post({ action: 'create_payee', token, name: LONG }).ok, true);
});
after(() => app?.stop());

async function at(size, key) {
  await app.page.setViewport(size.width, size.height);
  await app.open(key);
  await app.idle();
}

// Every row in sight: whether its name or the line under it is cut, and how its amount is set. Runs in the page.
function rowsOf() {
  const shown = node => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const out = { rows: 0, cut: [], amounts: [], over: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  for (const row of document.querySelectorAll('#view .row')) {
    if (!shown(row)) continue;
    out.rows += 1;
    const box = row.getBoundingClientRect();
    for (const part of row.querySelectorAll('.t, .m')) {
      if (!shown(part)) continue;
      const style = getComputedStyle(part);
      const words = part.textContent.trim().replace(/\s+/g, ' ').slice(0, 40);
      if (part.scrollWidth > part.clientWidth + 1) out.cut.push(`${words}: ${part.scrollWidth} in ${part.clientWidth}`);
      if (style.whiteSpace === 'nowrap' && style.textOverflow === 'ellipsis') out.cut.push(`${words}: one line with an ellipsis`);
      if (part.classList.contains('t') && part.scrollHeight > part.clientHeight + 1) out.cut.push(`${words}: its lines are clipped`);
    }
    const amount = row.querySelector(':scope > .amt');
    if (amount !== null && shown(amount) && amount.querySelector('.bar') === null) {
      const style = getComputedStyle(amount), r = amount.getBoundingClientRect();
      const figure = document.createRange();
      figure.selectNodeContents(amount.firstChild ?? amount);
      out.amounts.push({ words: amount.textContent.trim().slice(0, 24), nowrap: style.whiteSpace === 'nowrap', tabular: style.fontVariantNumeric.includes('tabular-nums'), right: style.textAlign === 'right',
        lines: amount.firstChild !== null && amount.firstChild.nodeType === 3 ? figure.getClientRects().length : 1, inside: r.right <= box.right + 1 && r.left >= box.left - 1 });
    }
  }
  return out;
}

test('on a phone no name on a list is cut, nor the line under it; every amount keeps one line, at the right, in tabular figures', attempt(() => app, async () => {
  const page = app.page;
  for (const size of PHONES) {
    for (const key of ['home', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'payees']) {
      await at(size, key);
      const now = await page.eval(`(${rowsOf})()`);
      const where = `${key} at ${size.width}px`;
      if (!['goals', 'debts'].includes(key)) assert.ok(now.rows >= 2, where + ': no rows to look at');
      assert.deepEqual(now.cut, [], where);
      assert.equal(now.over, 0, where + ': wider than the window');
      for (const amount of now.amounts) assert.deepEqual([amount.nowrap, amount.tabular, amount.right, amount.lines, amount.inside], [true, true, true, 1, true], `${where}: ${amount.words}`);
      await assertSound(page, where);
    }
  }
  // The longest name is on the page whole, on as many lines as it needs.
  await at(PHONES[0], 'payees');
  await openGroups(page);
  const long = await page.eval(`(() => { const t = [...document.querySelectorAll('#view .row .t')].find(n => n.textContent.includes(${JSON.stringify(LONG.slice(0, 20))})); if (!t) return null;
    const s = getComputedStyle(t); return { lines: Math.round(t.getBoundingClientRect().height / parseFloat(s.lineHeight)), fits: t.scrollWidth <= t.clientWidth + 1 && t.scrollHeight <= t.clientHeight + 1 }; })()`);
  assert.ok(long !== null && long.lines >= 2 && long.fits, JSON.stringify(long));
}));

test('a button that cannot be pressed is not the colour of the main action, in either theme, and says so to the pointer', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.openSettings('data');
  await page.click('#setImport [data-go]');
  await app.says('#view h1', 'Import');
  // The heading is there before the answer (0.52): wait for the form itself, or for the way back to it.
  await page.waitFor('document.getElementById("impFile") !== null || document.querySelector(\'[data-act="reset"]\') !== null', { message: 'Import to be drawn' });
  if (await page.eval('document.getElementById("impFile") === null')) await page.click('[data-act="reset"]');
  await page.locate('#impPreview');
  await app.idle();
  const look = `(() => { const off = document.getElementById('impPreview'), s = getComputedStyle(off);
    const probe = document.createElement('button'); probe.className = 'primary'; probe.textContent = 'x'; off.parentNode.appendChild(probe);
    const on = getComputedStyle(probe).backgroundColor; probe.remove();
    return { disabled: off.disabled, fill: s.backgroundColor, on, words: s.color, opacity: s.opacity, cursor: s.cursor, height: Math.round(off.getBoundingClientRect().height) }; })()`;
  const theme = async want => { if (await page.eval('document.documentElement.dataset.theme') !== want) await page.eval(`document.querySelector('[aria-label="Switch colour theme"]').click()`); await app.idle(); };
  for (const name of ['dark', 'light']) {
    await theme(name);
    const now = JSON.parse(JSON.stringify(await page.eval(look)));
    assert.equal(now.disabled, true, name);
    assert.notEqual(now.fill, now.on, `${name}: a disabled main button is filled as an enabled one (${now.fill})`);
    assert.deepEqual([now.opacity, now.cursor], ['1', 'not-allowed'], name);
    assert.notEqual(now.words, now.fill, name + ': its words cannot be read');
    assert.ok(now.height >= 44, name);
  }
  // The first step has the body's width, as every screen (0.55; it was a column in the middle until then).
  const column = await page.eval(`(() => { const view = document.getElementById('view').getBoundingClientRect(); const box = n => { const r = n.getBoundingClientRect(); return { left: Math.round(r.left - view.left), right: Math.round(view.right - r.right), width: Math.round(r.width) }; };
    return { card: box(document.querySelector('#view .card.narrow')), head: box(document.querySelector('#view .ph')), cards: [...document.querySelectorAll('#view > .card, #view .card')].map(box) }; })()`);
  assert.ok(column.card.left <= 2 && column.card.right <= 2, JSON.stringify(column.card));
  assert.ok(Math.abs(column.head.left - column.card.left) <= 2, 'the title starts where its card starts');
  for (const card of column.cards) assert.ok(Math.abs(card.left - column.card.left) <= 2 && card.width === column.card.width, 'every card of the step is the same column: ' + JSON.stringify(card));
}));

test('a refused row of an import is marked as an error, and a row that is fine as fine', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.openSettings('data');
  await page.click('#setImport [data-go]');
  await app.says('#view h1', 'Import');
  // The heading is there before the answer (0.52): wait for the form itself, or for the way back to it.
  await page.waitFor('document.getElementById("impFile") !== null || document.querySelector(\'[data-act="reset"]\') !== null', { message: 'Import to be drawn' });
  if (await page.eval('document.getElementById("impFile") === null')) await page.click('[data-act="reset"]');
  await page.choose('#impType', 'transactions');
  await page.locate('#impFile');
  await page.setFiles('#impFile', [path.join(SAMPLES, '6-with-mistakes.csv')]);
  await page.waitFor('document.getElementById("impPreview").disabled === false', { message: 'the file is read' });
  await page.click('#impPreview');
  await page.locate('#impTable');
  await app.idle();
  const rows = await page.eval(`[...document.querySelectorAll('#impTable tr.imp-refused .badge')].map(b => ({ danger: b.classList.contains('b-danger'), warning: b.classList.contains('b-warning'), ink: getComputedStyle(b).color, fill: getComputedStyle(b).backgroundColor }))`);
  assert.ok(rows.length >= 10, 'the file of mistakes has refused rows');
  const neg = await page.eval(`(() => { const p = document.createElement('span'); p.className = 'neg'; document.body.appendChild(p); const c = getComputedStyle(p).color; p.remove(); return c; })()`);
  for (const row of rows) assert.deepEqual([row.danger, row.warning, row.ink], [true, false, neg]);
  // Nothing can be imported from it: the button is out of use, and looks it.
  const commit = await page.eval(`(() => { const b = document.querySelector('[data-act="commit-file"], [data-act="commit"]'); return b === null ? null : { off: b.disabled, cursor: getComputedStyle(b).cursor }; })()`);
  assert.deepEqual(commit, { off: true, cursor: 'not-allowed' });
  await assertSound(page, 'import, a file of mistakes');
  await page.click('[data-act="reset"]');
  await app.idle();
}));

test('Budget in columns: a badge stands beside its name, never under it, at 1280, 1440 and 1800px', attempt(() => app, async () => {
  const page = app.page;
  for (const width of [1280, 1440, 1800]) {
    await at({ width, height: 900 }, 'budget');
    await openGroups(page);
    const rows = await page.eval(`[...document.querySelectorAll('#view .rt-budget .bud')].map(row => { const t = row.querySelector('.body > .t'), b = t.querySelector('.badge');
      const name = document.createRange(); name.selectNodeContents(t.firstChild); const first = name.getClientRects()[0];
      return { words: t.textContent.trim(), badge: b !== null, level: b === null ? true : Math.abs((b.getBoundingClientRect().top + b.getBoundingClientRect().bottom) / 2 - (t.getBoundingClientRect().top + t.getBoundingClientRect().bottom) / 2) <= 3,
        beside: b === null ? true : b.getBoundingClientRect().left >= first.left, inside: b === null ? true : b.getBoundingClientRect().right <= t.getBoundingClientRect().right + 1, height: Math.round(row.getBoundingClientRect().height), sub: row.classList.contains('bud-sub') }; })`);
    assert.ok(rows.filter(row => row.badge).length >= 3, `budget at ${width}px: the sample book has discretionary lines`);
    for (const row of rows) assert.deepEqual([row.level, row.beside, row.inside], [true, true, true], `budget at ${width}px: ${row.words}`);
    assert.equal(await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0);
  }
}));

test('Recurring’s form at 1280px reads an account’s name whole, and the form’s fields fill their rows', attempt(() => app, async () => {
  const page = app.page;
  await at(DESKTOP, 'recurring');
  if (await page.eval(`document.getElementById('recName') === null`)) await page.click('#recAdd');
  await page.locate('#recName');
  await app.idle();
  const selects = await page.eval(`[...document.querySelectorAll('#recForm select[data-field="from"], #recForm select[data-field="to"]')].map(select => {
    const style = getComputedStyle(select);
    const pen = document.createElement('canvas').getContext('2d');
    pen.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
    const longest = Math.max(...[...select.options].map(option => pen.measureText(option.textContent).width));
    return { room: Math.round(select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)), longest: Math.round(longest) };
  })`);
  assert.ok(selects.length >= 1, 'the form has an account field');
  for (const select of selects) assert.ok(select.room >= select.longest, `an account's name is cut in the form: ${JSON.stringify(select)}`);
  assert.equal(await page.eval(`document.querySelector('#view .ph h1').textContent`), 'New recurring transaction');   // the form is a place below Recurring (0.55)
  await assertSound(page, 'recurring, the form at 1280px');
  await page.click('#recCancel');
  await app.idle();
}));

test('Settings: on a phone no label of a facts table is broken over two lines; at 1280px a row with a button is as tall as its neighbours', attempt(() => app, async () => {
  const page = app.page;
  // Settings shows one section at a time (0.53): the facts of every section are read.
  const LABELS = `[...document.querySelectorAll('#view .kvt td:first-child')].filter(n => n.getBoundingClientRect().height > 0).map(n => ({ words: n.textContent.trim(), lines: Math.round(n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight)), fits: n.scrollWidth <= n.clientWidth + 1 }))`;
  for (const size of PHONES) {
    await at(size, 'settings');
    const labels = [];
    for (const part of await app.settingsKeys()) {
      await app.settingsSection(part);
      const here = await page.eval(LABELS);
      for (const label of here) assert.deepEqual([label.lines, label.fits], [1, true], `settings: ${part} at ${size.width}px: ${label.words}`);
      labels.push(...here);
      await assertSound(page, `settings: ${part} at ${size.width}px`);
    }
    assert.ok(labels.length >= 8, 'Settings has its facts');
  }
  await at(DESKTOP, 'settings');
  await app.settingsSection('general');
  const rows = await page.eval(`[...document.querySelectorAll('#view .kvt')].map(table => [...table.rows].map(row => ({ button: row.querySelector('button') !== null, height: Math.round(row.getBoundingClientRect().height), lines: Math.max(...[...row.cells].map(c => Math.round((c.getBoundingClientRect().height - 20) / parseFloat(getComputedStyle(c).lineHeight)))),
    target: row.querySelector('button') === null ? 44 : Math.round(row.querySelector('button').getBoundingClientRect().height) })))`);
  const withButton = rows.flat().filter(row => row.button);
  assert.ok(withButton.length >= 1, 'a value of Settings can be changed');
  for (const table of rows) {
    const plain = table.filter(row => !row.button && row.lines <= 1).map(row => row.height);
    for (const row of table.filter(one => one.button)) {
      assert.ok(plain.length === 0 || Math.abs(row.height - plain[0]) <= 2, `a row with a button is ${row.height}px beside rows of ${plain[0]}px`);
      assert.ok(row.target >= 44, 'the button is still a 44px target');
    }
  }
}));

test('the strip on a phone reads evenly: the figures of a row stand level whichever label takes two lines', attempt(() => app, async () => {
  const page = app.page;
  for (const size of PHONES) {
    for (const key of ['recurring', 'budget', 'accounts', 'debts']) {
      await at(size, key);
      const items = await page.eval(`[...document.querySelectorAll('#view .strip .strip-i')].map(item => { const b = item.querySelector('dd b').getBoundingClientRect(), t = item.querySelector('dt').getBoundingClientRect(), box = item.getBoundingClientRect();
        return { top: Math.round(box.top), figure: Math.round(b.top), label: Math.round(t.bottom), left: Math.round(box.left), inside: b.right <= document.documentElement.clientWidth }; })`);
      assert.ok(items.length >= 3, key);
      const byRow = {};
      for (const item of items) (byRow[item.top] ??= []).push(item);
      for (const row of Object.values(byRow)) {
        assert.ok(row.every(item => Math.abs(item.figure - row[0].figure) <= 1), `${key} at ${size.width}px: figures of one row at ${row.map(item => item.figure)}`);
        assert.ok(row.every(item => Math.abs(item.label - row[0].label) <= 1), `${key} at ${size.width}px: labels of one row end at ${row.map(item => item.label)}`);
        assert.ok(row.every(item => item.inside));
      }
      assert.equal(await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0, key);
    }
  }
}));

test('Insights on a phone: what Show and Period say is read whole at 320 and 375px, one over the other', attempt(() => app, async () => {
  const page = app.page;
  for (const size of PHONES) {
    await at(size, 'insights');
    const values = JSON.parse(await page.eval(`JSON.stringify([...document.querySelector('#insView').options].map(o => o.value))`));
    for (const value of values) {
      await page.choose('#insView', value);
      await app.idle();
      const now = await page.eval(`['#insView', '#insSpan'].map(id => { const select = document.querySelector(id), style = getComputedStyle(select);
        const pen = document.createElement('canvas').getContext('2d'); pen.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
        const r = select.getBoundingClientRect();
        return { words: select.selectedOptions[0].textContent, room: Math.round(select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)), needs: Math.round(pen.measureText(select.selectedOptions[0].textContent).width), top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), height: Math.round(r.height) }; })`);
      for (const select of now) assert.ok(select.room >= select.needs && select.height >= 44, `insights at ${size.width}px: “${select.words}” is cut (${select.needs} in ${select.room})`);
      assert.ok(now[1].top >= now[0].bottom, 'Period stands under Show');
      assert.deepEqual([now[0].left, now[0].right], [now[1].left, now[1].right], 'the two fields start and end together');
    }
    assert.equal(await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0);
  }
}));

test('Reconcile has the body\u2019s width on a wide window (0.55); an opened disclosure keeps clear of the card under it', attempt(() => app, async () => {
  const page = app.page;
  await at(DESKTOP, 'accounts');
  if (await page.eval(`document.querySelector('#view [data-act="reconcile"]') === null`)) await openMenu(page, '#view');
  await page.click('#view [data-act="reconcile"]');
  await page.locate('#recBalance');
  await app.idle();
  const column = await page.eval(`(() => { const view = document.getElementById('view').getBoundingClientRect(); const box = n => { const r = n.getBoundingClientRect(); return { left: Math.round(r.left - view.left), right: Math.round(view.right - r.right), width: Math.round(r.width) }; };
    return { card: box(document.querySelector('#view .card.narrow')), head: box(document.querySelector('#view .ph')) }; })()`);
  assert.ok(column.card.left <= 2 && column.card.right <= 2, JSON.stringify(column.card));
  assert.ok(Math.abs(column.head.left - column.card.left) <= 2, 'the title starts where its card starts');
  await assertSound(page, 'reconcile at 1280px');
  // On a phone it is the screen's width, as every card is.
  await page.setViewport(PHONES[1].width, PHONES[1].height);
  await app.idle();
  assert.equal(await page.eval(`(() => { const r = document.querySelector('#view .card.narrow').getBoundingClientRect(), v = document.getElementById('view').getBoundingClientRect(); return Math.round(r.width) === Math.round(v.width); })()`), true);
  // Home: the disclosure under the figures, opened, stands off the card that follows.
  for (const size of [DESKTOP, PHONES[1]]) {
    await at(size, 'home');
    const gap = await page.eval(`(() => { const how = document.querySelector('#view details.how'); if (how === null) return null; how.open = true;
      const end = how.getBoundingClientRect().bottom; const next = [...document.querySelectorAll('#view .card')].map(c => c.getBoundingClientRect()).filter(r => r.top >= end - 1 && r.height > 0).sort((a, b) => a.top - b.top)[0];
      const out = next === undefined ? 99 : Math.round(next.top - end); how.open = false; return out; })()`);
    assert.ok(gap === null || gap >= 8, `home at ${size.width}px: an opened disclosure is ${gap}px from the card under it`);
  }
}));

test('an empty list offers its one next action once; a tab of the browser says which screen it shows', attempt(() => app, async () => {
  const page = app.page;
  for (const key of ['transactions', 'accounts', 'budget', 'insights', 'settings']) {
    await at(DESKTOP, key);
    const title = await page.eval('document.title');
    const heading = await page.eval(`document.querySelector('#view h1').textContent.trim()`);
    assert.ok(title.includes(heading) && title.includes('Ledger') && title !== 'Ledger', `${key}: the tab says “${title}”`);
    assert.ok(await page.eval(`[...document.querySelectorAll('#view button.primary')].filter(b => b.getClientRects().length > 0).length`) <= 1, key + ': more than one main button');
  }
}));

test('a search in Categories keeps each group it finds in one piece, and one group alone has the whole width', attempt(() => app, async () => {
  const page = app.page;
  for (const width of [1100, 1440, 2000]) {
    await at({ width, height: 900 }, 'categories');
    await page.fill('#catQ', 'grocer');
    await page.waitFor(`document.querySelectorAll('#catList .cat-group').length === 1`, { message: 'one group found' });
    await app.idle();
    const found = await page.eval(`[...document.querySelectorAll('#catList .cat-group')].map(n => ({ pieces: n.getClientRects().length, left: Math.round(n.closest('#catList').getBoundingClientRect().width - n.getBoundingClientRect().width) }))`);
    assert.deepEqual(found, [{ pieces: 1, left: 0 }], `${width}px`);
    await page.fill('#catQ', '');
    await app.idle();
    assert.equal(await page.eval(`[...document.querySelectorAll('#catList .cat-group')].filter(n => n.getClientRects().length > 1).length`), 0, `${width}px, every group`);
  }
  await assertSound(page, 'categories, a search');
}));

test('Transactions on a phone: with nothing found, Select still stands clear of the search under it', attempt(() => app, async () => {
  const page = app.page;
  for (const phone of PHONES) {
    await at(phone, 'transactions');
    await page.fill('#txQ', 'zzzz');
    await page.waitFor(`/matches/.test(document.getElementById('txList').textContent) && document.querySelector('.tx-act>[data-mode]') !== null`, { message: 'nothing found, and Select' });
    await app.idle();
    const room = await page.eval(`document.getElementById('txQ').closest('.search').getBoundingClientRect().top - document.querySelector('.tx-act>[data-mode]').getBoundingClientRect().bottom`);
    assert.ok(room >= 6, `${phone.width}px: ${room}px`);
    await page.fill('#txQ', '');
    await page.waitFor(`document.querySelector('#txList .row') !== null`, { message: 'the list again' });
    await app.idle();
  }
  await assertSound(page, 'transactions, nothing found');
}));
