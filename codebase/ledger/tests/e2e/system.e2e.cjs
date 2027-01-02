// One system on every screen (0.46), end to end in a real browser against the
// stand-in: every screen's figures are the one strip, a column never mixes whole
// units with two decimals, Payees, Recurring and Budget are read under a row of
// headings from 1280px and as stacked rows on a phone, what explains a screen
// is behind the one disclosure, cards that share a row share its height, and
// the bar at the top is the same on every screen.
//
// Widths are measured against document.documentElement.clientWidth: the
// width the page can use, without a scrollbar.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, openGroups, assertSound, PHONE, DESKTOP } = require('./support/harness.cjs');

const SCREENS = ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings'];
const TONES = ['b-neutral', 'b-positive', 'b-warning', 'b-danger', 'b-info'];

let app, bare;
before(async () => {
  [app, bare] = await Promise.all([start(), start({ seed: 'empty' })]);
  await Promise.all([app.signIn(), bare.signIn()]);
});
after(() => Promise.all([app?.stop(), bare?.stop()]));

async function at(one, size, key) {
  await one.page.setViewport(size.width, size.height);
  await one.open(key);
  await one.idle();
}

// What the screen in front is made of. Runs in the page.
function parts() {
  const view = document.getElementById('view');
  const seen = node => { const r = node.getBoundingClientRect(); const s = getComputedStyle(node); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden'; };
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const top = document.querySelector('.top').getBoundingClientRect();
  const theme = document.getElementById('themeToggle')?.getBoundingClientRect() ?? null;
  return {
    wide: document.documentElement.clientWidth,
    over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    strips: [...view.querySelectorAll('.strip')].filter(seen).map(strip => [...strip.querySelectorAll('.strip-i')].map(item => ({
      label: text(item.querySelector('dt').firstChild), value: text(item.querySelector('dd b')), notes: [...item.querySelectorAll('dd small')].map(text), parts: item.querySelector('dd').children.length }))),
    old: view.querySelectorAll('.stat, .hg-head, .report-note, .tl-note, .pay-cover, .bud-invite, .ins-spans, .ins-keys').length,
    badges: [...view.querySelectorAll('.badge')].map(node => [...node.classList].filter(name => name !== 'badge').join(' ')),
    badgeBoxes: [...new Set([...view.querySelectorAll('.badge')].filter(seen).map(node => { const s = getComputedStyle(node); return [s.fontSize, s.borderRadius, s.paddingLeft, Math.round(node.getBoundingClientRect().height)].join(' '); }))],
    // (The "i" of one figure is its own, in figure-info.e2e.cjs: 1.17.)
    hows: [...view.querySelectorAll('details.how')].filter(seen).filter(node => node.closest('.strip') === null).map(node => ({ label: text(node.querySelector('summary')), open: node.open, lines: node.querySelectorAll('.how-b p').length, inCard: node.closest('.card') !== null })),
    // A paragraph of explanation standing on the page: not in a disclosure, a form, a message, an empty state or a dialog.
    // (An Insights note says what the chart could not include: a fact about the answer, kept from 0.45.)
    // (Under Transactions, the key to the small print under an amount in another currency is a footnote of the list, kept from 0.43.)
    prose: [...view.querySelectorAll('p, .hint, .note')].filter(seen).filter(node => node.closest('details, form, .msg, .empty, dialog, .ph, .ins-head, .tools') === null && !node.matches('.tx-conv, .vh, .ins-note')).map(text).filter(words => words.length > 48),
    heads: [...view.querySelectorAll('.card-h')].filter(seen).map(node => ({ title: text(node.querySelector('h2, h3')), right: [...node.children].filter(child => !/^(H2|H3|svg)$/i.test(child.tagName)).length })),
    top: { height: Math.round(top.height), theme: theme === null ? null : Math.round(top.right - theme.right), picker: seen(document.querySelector('.top .monthbox')) },
  };
}

test('every screen draws its figures with the one strip: a label, a value and at most one short note', attempt(() => app, async () => {
  const page = app.page;
  const withStrip = [];
  for (const size of [DESKTOP, PHONE]) {
    for (const key of SCREENS) {
      await at(app, size, key);
      await openGroups(page);
      const now = await page.call(parts);
      const where = `${key} at ${size.width}px`;
      assert.equal(now.old, 0, where + ': a summary of its own, or something 0.46 removed');
      assert.ok(now.strips.length <= 1, `${where}: ${now.strips.length} strips`);
      for (const item of now.strips.flat()) {
        assert.ok(item.label !== '' && item.value !== '', `${where}: a figure without its label or value (${JSON.stringify(item)})`);
        assert.ok(item.notes.length <= 1 && item.parts <= 2, `${where}: ${item.label} has more than one note`);
        assert.ok((item.notes[0] ?? '').length <= 40, `${where}: the note under ${item.label} is ${(item.notes[0] ?? '').length} characters: ${item.notes[0]}`);
        // A headline figure is in whole units.
        if (/[\u00a3\u20b9]/.test(item.value)) assert.match(item.value, /^[+\u2212-]?[\u00a3\u20b9][\d,]+$/, `${where}: ${item.label} is not in whole units`);
      }
      if (now.strips.length === 1 && size === DESKTOP) withStrip.push(key);
      assert.equal(now.over, 0, where);
    }
  }
  // (Goals has the strip too, once there is a goal; the invented book has none.)
  assert.deepEqual(withStrip, ['accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'insights', 'explore', 'beneficiaries']);
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

// The money of one column, down the list. Runs in the page.
function columnsOfMoney(listSelector) {
  const seen = node => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rows = [...document.querySelectorAll(listSelector + ' .row')].filter(seen);
  // The amount that ends a row (without its small print), and each numeric cell by its place in the row.
  const out = { amount: [] };
  for (const row of rows) {
    const amt = row.querySelector(':scope > .amt');
    if (amt !== null) { const copy = amt.cloneNode(true); copy.querySelectorAll('small, .bar').forEach(node => node.remove()); if (text(copy) !== '') out.amount.push(text(copy)); }
    [...row.querySelectorAll(':scope > .body > .rt-c.n')].forEach((cell, n) => { (out['cell' + n] ??= []).push(text(cell)); });
  }
  return out;
}

test('no column mixes whole units with two decimals: every amount down a list has its pence', attempt(() => app, async () => {
  const page = app.page;
  const money = /[\u00a3\u20b9$\u20ac]/;
  let checked = 0;
  // (Debts and a phone's Budget are in whole pounds all the way down since 0.99: the pence are in what a row says when it is pressed.)
  for (const [key, list] of [['transactions', '#txList'], ['accounts', '#accRoot'], ['budget', '#view .rt-budget'], ['recurring', '#recRoot .rec-list'], ['payees', '#payList'], ['beneficiaries', '#benList'], ['goals', '#view']]) {
    await at(app, DESKTOP, key);
    const columns = await page.eval(`(${columnsOfMoney})(${JSON.stringify(list)})`);
    for (const [name, values] of Object.entries(columns)) {
      const amounts = values.filter(value => money.test(value));
      if (amounts.length === 0) continue;
      const whole = amounts.filter(value => !/[\d]\.\d\d(?!\d)/.test(value));
      assert.deepEqual(whole, [], `${key}, ${name}: amounts without their pence in a column of ${amounts.length}`);
      checked += amounts.length;
    }
  }
  assert.ok(checked >= 30, `only ${checked} amounts were looked at`);
}));

// How a list of records is laid out. Runs in the page.
function tableOf(selector) {
  const seen = node => { const r = node.getBoundingClientRect(); const s = getComputedStyle(node); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden'; };
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const left = node => Math.round(node.getBoundingClientRect().left), right = node => Math.round(node.getBoundingClientRect().right);
  const root = document.querySelector(selector);
  const head = root.querySelector('.rt-head');
  const words = head === null ? [] : [...head.querySelectorAll('.rt-head-l, .rt-head-b > span, .rt-head-a > span')];
  const rows = [...root.querySelectorAll('.row')].filter(seen).filter(row => row.querySelector(':scope > .body > .rt-c') !== null);
  return {
    wide: document.documentElement.clientWidth,
    head: head !== null && seen(head),
    words: words.map(text),
    headLefts: head === null ? [] : [...head.querySelectorAll('.rt-head-b > span')].map(left),
    headRight: head === null || head.querySelector('.rt-head-a') === null ? 0 : right(head.querySelector('.rt-head-a')),
    rows: rows.map(row => ({
      lefts: [left(row.querySelector('.body > .t')), ...[...row.querySelectorAll('.body > .rt-c')].map(left)],
      cells: [...row.querySelectorAll('.body > .rt-c')].filter(seen).length,
      line: [...row.querySelectorAll('.body > .m:not(.rt-d)')].filter(seen).length,
      right: right(row.querySelector(':scope > .amt')),
      height: Math.round(row.getBoundingClientRect().height),
      detail: text(row.querySelector('.body > .rt-d')).length,
      title: text(row.querySelector('.body > .t')), cut: row.querySelector('.body > .t').scrollWidth > row.querySelector('.body > .t').clientWidth + 1,
    })),
  };
}

const TABLES = {
  payees: { root: '#payList', words: ['Payee', 'Type', 'Last used', 'Spent'], cells: 2 },   // the essentials since 0.55: the rest is in the opened row
  beneficiaries: { root: '#benList', words: ['Beneficiary', 'Relationship', 'This month', 'This year', 'Share', 'Status', 'Total'], cells: 5 },
  recurring: { root: '#recRoot .rec-list', words: ['Date', 'Name', 'Category', 'Account', 'Frequency', 'Status', 'Amount'], cells: 4 },
  budget: { root: '#view .rt-budget', words: ['Category', 'Budget', 'Spent', 'Left', 'Progress'], cells: 3 },
};

test('Payees, Beneficiaries, Recurring and Budget are read under a row of headings from 1280px, each cell under its word, and as stacked rows on a phone', attempt(() => app, async () => {
  const page = app.page;
  for (const [key, table] of Object.entries(TABLES)) {
    for (const size of [DESKTOP, { width: 1440, height: 900 }, { width: 2000, height: 1100 }]) {
      await at(app, size, key);
      await openGroups(page);
      const now = await page.eval(`(${tableOf})(${JSON.stringify(table.root)})`);
      const where = `${key} at ${size.width}px`;
      assert.equal(now.head, true, where + ': no row of headings');
      assert.deepEqual(now.words, table.words, where);
      assert.ok(now.rows.length >= 3, where + ': the list has rows');
      for (const row of now.rows) {
        assert.equal(row.cells, table.cells, `${where}: ${row.title} does not have a cell for each column`);
        assert.equal(row.line, 0, `${where}: the one-line summary is drawn as well`);
        // Each cell starts where its word starts (a numeric cell ends where its word ends, so it is measured by its box, which is the column).
        assert.deepEqual(row.lefts.map((x, n) => Math.abs(x - now.headLefts[n]) <= (n === 0 ? 16 : 1)), row.lefts.map(() => true), `${where}: ${row.title} is not under the headings (${row.lefts} against ${now.headLefts})`);
        assert.ok(Math.abs(row.right - now.headRight) <= 1, `${where}: ${row.title} does not end under the last heading (${row.right}, ${now.headRight})`);
        // (A Budget category that says what its untargeted lines spent has that sentence under its name.)
        assert.ok(row.height <= (row.detail > 60 ? 124 : 84), `${where}: ${row.title} is ${row.height}px tall`);
      }
      // A name is not cut to a few letters to make room for the columns.
      const cut = now.rows.filter(row => row.cut).map(row => row.title);
      assert.ok(cut.length <= now.rows.length / 4, `${where}: names cut short: ${cut.join(', ')}`);
      assert.equal(await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0, where);
      await assertSound(page, where);
    }
    // On a phone: no headings and no cells; a row is its title, its line and what ends it.
    await at(app, PHONE, key);
    const phone = await page.eval(`(() => { const seen = n => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; const root = document.querySelector(${JSON.stringify(table.root)});
      const rows = [...root.querySelectorAll('.row')].filter(seen);
      return { head: [...root.querySelectorAll('.rt-head')].filter(seen).length, cells: [...root.querySelectorAll('.rt-c')].filter(seen).length, rows: rows.length,
        lines: rows.filter(row => [...row.querySelectorAll('.body > .m')].some(m => seen(m) && m.textContent.trim() !== '')).length,
        wide: rows.every(row => row.getBoundingClientRect().right <= document.documentElement.clientWidth), over: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })()`);
    assert.deepEqual([phone.head, phone.cells, phone.over, phone.wide], [0, 0, 0, true], key + ' on a phone');
    assert.ok(phone.rows >= 3 && phone.lines >= phone.rows / 2, `${key} on a phone: ${phone.lines} of ${phone.rows} rows have their line`);
    await assertSound(page, key + ' on a phone');
  }
  // A heading of Payees sorts by its column, and a second press turns it round; the server is not asked.
  await at(app, DESKTOP, 'payees');
  const totals = () => page.eval(`[...document.querySelectorAll('#payList .row > .amt')].map(node => { const copy = node.cloneNode(true); copy.querySelectorAll('small').forEach(s => s.remove()); return Number(copy.textContent.replace(/[^\\d.]/g, '')); })`);
  const asked = app.standIn.calls.length;
  await page.click('#payList .rt-sort[data-sort="total"]');
  await page.waitFor(`document.querySelector('#payList .rt-sort[data-sort="total"]').getAttribute('aria-pressed') === 'true'`, { message: 'Total to be the sort' });
  const first = await totals();
  await page.click('#payList .rt-sort[data-sort="total"]');
  await page.waitFor(`document.querySelector('#payList .rt-sort[data-sort="total"] .rt-arrow.up, #payList .rt-sort[data-sort="total"] .rt-arrow.down') !== null`, { message: 'the arrow' });
  const second = await totals();
  assert.ok(first.length >= 3 && first.join() !== second.join(), 'a second press turns the order round');
  assert.deepEqual([...first].sort((a, b) => a - b).join(), [...second].sort((a, b) => a - b).join());
  assert.ok([first, second].some(list => list.every((value, n) => n === 0 || list[n - 1] >= value)) && [first, second].some(list => list.every((value, n) => n === 0 || list[n - 1] <= value)), 'one press is largest first, the other smallest first');
  assert.equal(app.standIn.calls.length, asked, 'sorting asks the server nothing');
}));

test('what explains a screen is behind the one disclosure, shut until asked for; no paragraph of explanation stands on the page', attempt(() => app, async () => {
  const page = app.page;
  const withHow = [];
  for (const size of [DESKTOP, PHONE]) {
    // (Home's two sentences of money and Accounts' small print are figures, said in words; they stay on the page.)
    for (const key of ['transactions', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories']) {
      await at(app, size, key);
      await openGroups(page);
      const now = await page.call(parts);
      const where = `${key} at ${size.width}px`;
      assert.deepEqual(now.prose, [], where + ': explanation on the page');
      const main = now.hows.filter(how => !how.inCard);
      assert.ok(main.length <= 1, `${where}: ${main.length} disclosures`);
      for (const how of now.hows) {
        assert.equal(how.open, false, where + ': the disclosure is open before it is asked for');
        assert.ok(how.lines >= 1, where + ': a disclosure with nothing in it');
      }
      for (const how of main) assert.equal(how.label, 'How this is worked out', where);
      if (main.length === 1 && size === DESKTOP) withHow.push(key);
    }
  }
  // (Transactions since 0.48: the sample book has a row in rupees, and what its small print is stands here.)
  assert.deepEqual(withHow, ['transactions', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories']);   // Insights since 1.1
  // Asked for, it says its sentences; it is reached and opened with the keyboard alone.
  await at(app, DESKTOP, 'recurring');
  await page.eval(`document.querySelector('#view details.how > summary').focus()`);
  await page.press('Enter');
  await page.waitFor(`document.querySelector('#view details.how').open === true`, { message: 'the disclosure to open' });
  assert.ok((await page.eval(`document.querySelector('#view details.how .how-b').innerText`)).includes('Nothing is posted until you confirm it.'));
  await assertSound(page, 'Recurring with the disclosure open');
  // A book with nothing in it has nothing to explain.
  for (const key of ['recurring', 'forecast', 'goals', 'payees', 'debts']) {
    await at(bare, DESKTOP, key);
    assert.equal(await bare.page.eval(`document.querySelectorAll('#view details.how').length`), 0, key + ', empty');
  }
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('one badge and one card header: every badge is one of five tones and one size, and a header has at most one thing at its right', attempt(() => app, async () => {
  const page = app.page;
  const boxes = new Set();
  let badges = 0, heads = 0;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.visit(SCREENS, async key => {
    await app.idle();
    const now = await page.call(parts);
    for (const tone of now.badges) assert.ok(TONES.includes(tone), `${key}: a badge of class "${tone}"`);
    now.badgeBoxes.forEach(box => boxes.add(box));
    for (const head of now.heads) assert.ok(head.title !== '' && head.right <= 1, `${key}: the header of ${head.title} has ${head.right} things at its right`);
    badges += now.badges.length; heads += now.heads.length;
  });
  assert.ok(badges >= 10 && heads >= 10, `${badges} badges and ${heads} card headers were looked at`);
  assert.equal(boxes.size, 1, 'badges of more than one size or radius: ' + [...boxes].join(' | '));
}));

test('cards that share a row share its height, and a row of cards is filled: Accounts and a view of Payees', attempt(() => app, async () => {
  const page = app.page;
  for (const size of [DESKTOP, { width: 2000, height: 1100 }]) {
    for (const [key, selector] of [['accounts', '#accRoot .cols > .card'], ['payees', '#payList .pay-view > .card']]) {
      await at(app, size, key);
      // (The sums of Payees are views of their own since 0.55: the bars and the table of one stand side by side.)
      if (key === 'payees') { await page.choose('#payShow', 'type'); await app.settled(); }
      const cards = await page.eval(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(card => { const r = card.getBoundingClientRect(); return { top: Math.round(r.top), height: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right) }; })`);
      const where = `${key} at ${size.width}px`;
      assert.ok(cards.length >= 2, `${where}: ${cards.length} cards`);
      const rows = new Map();
      for (const card of cards) rows.set(card.top, [...(rows.get(card.top) ?? []), card]);
      const body = await page.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).parentElement.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; })()`);
      for (const [top, row] of rows) {
        assert.ok(Math.max(...row.map(card => card.height)) - Math.min(...row.map(card => card.height)) <= 1, `${where}: the cards at ${top}px are ${row.map(card => card.height).join(', ')}px tall`);
        // A row with more than one card runs from edge to edge: no card-sized hole at its end.
        if (row.length > 1) assert.ok(Math.min(...row.map(card => card.left)) - body[0] <= 1 && body[1] - Math.max(...row.map(card => card.right)) <= 1, `${where}: the row at ${top}px does not fill the body`);
      }
    }
  }
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('the bar at the top is the same height on every screen, and what stands at its right keeps its place with the month picker or without it', attempt(() => app, async () => {
  const page = app.page;
  for (const size of [DESKTOP, { width: 2000, height: 1100 }, PHONE]) {
    const seen = [];
    for (const key of SCREENS) {
      await at(app, size, key);
      await openGroups(page);
      const now = await page.call(parts);
      seen.push([key, now.top.height, now.top.theme, now.top.picker]);
    }
    const heights = [...new Set(seen.map(entry => entry[1]))], places = [...new Set(seen.map(entry => entry[2]))];
    assert.equal(heights.length, 1, `${size.width}px: the bar is ${seen.map(entry => `${entry[0]} ${entry[1]}`).join(', ')}`);
    assert.equal(places.length, 1, `${size.width}px: the theme button moves: ${seen.map(entry => `${entry[0]} ${entry[2]}`).join(', ')}`);
    assert.ok(seen.some(entry => entry[3]) && seen.some(entry => !entry[3]), `${size.width}px: screens with the month picker and without it were both looked at`);
  }
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('Settings says the authenticator code is off in plain ink, and offers nothing to turn it on', attempt(() => app, async () => {
  const page = app.page;
  await at(app, DESKTOP, 'settings');
  await app.settingsSection('about');
  await page.click('#setTech summary');
  const row = await page.eval(`(() => { const node = [...document.querySelectorAll('#view tr')].find(row => row.textContent.includes('Authenticator code')); if (node === undefined) return null;
    const value = node.lastElementChild;
        const other = [...document.querySelectorAll('#view tr')].find(row => row.textContent.includes('Home timezone')).lastElementChild;
    return { words: [...node.children].map(cell => cell.textContent.trim()).join(' '), color: getComputedStyle(value).color === getComputedStyle(other).color && getComputedStyle(value).fontWeight === getComputedStyle(other).fontWeight, controls: node.querySelectorAll('button, a, .badge, .neg, .warn, .hint').length }; })()`);
  assert.ok(row !== null, 'Settings names the authenticator code');
  assert.match(row.words, /^Authenticator code ?(Off|Required at sign-in)$/);
  assert.deepEqual([row.color, row.controls], [true, 0]);
}));
