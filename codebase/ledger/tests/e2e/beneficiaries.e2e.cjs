// 0.54 in a real browser, as its owner asked for it:
//   1. Beneficiaries is a screen of its own in the main menu (it was Settings
//      → People): the list in columns, a row that opens, and adding, editing,
//      retiring, restoring and removing a person, each seen on the page and in
//      the sheet.
//   2. Insights has By beneficiary: a ring, its legend and the same figures in
//      a table, worked by the keyboard, opened from a link, and agreeing with
//      Budget's By beneficiary for the same month.
//   3. Settings → Rates reads as sentences, in pounds and in gold.
//
// Nothing here relies on timing: every step waits for what it expects to be on
// the page, and for the app to be idle. Positions are read with
// getBoundingClientRect, so the file holds as Chrome on Linux draws the page
// too (LEDGER_E2E_LINUX=1).
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, assertSound, openMenu, PHONE, DESKTOP } = require('./support/harness.cjs');
const { amount, insightsScreen } = require('./support/insights-screen.cjs');
// The levels below Insights that the page's trail names (0.55): none at the top of a view.
const LEVELS = "(l => (l.length < 3 ? [] : l.slice(1)))([...document.querySelectorAll('#view .ph .crumbs li')])";

const WIDE = { width: 1800, height: 1000 };

let app;
before(async () => { app = await start(); await app.signIn(); });
after(() => app?.stop());
const { now: insight } = insightsScreen(() => app);

// The backend itself, asked directly (not through the page).
const asked = (action, more = {}) => { const answer = app.standIn.runtime.get({ action, ...more }); assert.equal(answer.ok, true, JSON.stringify(answer).slice(0, 200)); return JSON.parse(JSON.stringify(answer.data)); };
const people = () => asked('view_beneficiaries');
const stored = name => { const sheet = app.standIn.runtime.sheets.find(one => one.name === 'beneficiaries'); const [headers, ...rows] = sheet.rows; return rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]]))).find(row => row.beneficiary_value === name); };
const size = to => app.page.setViewport(to.width, to.height);
// The page as it is when it has just been opened: no sort, search or open row remembered (the session is the tab's, and stays).
const fresh = async () => { await app.page.reload(); await app.settled(); };
const go = section => app.page.eval(`document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: ${JSON.stringify(section)} } }))`);
const toast = words => app.page.waitFor(`document.getElementById('msgText').textContent.includes(${JSON.stringify(words)})`, { message: `the message "${words}"` });
const NAMES = { 'daya-ben': 'Daya', 'passing-guest': 'Passing Guest' };
const rowOf = name => `#benList .row.tap[data-open="${name}"]`;
const openRow = async key => {
  if (await app.page.eval(`document.querySelector(${JSON.stringify(rowOf(key))}).getAttribute('aria-expanded') !== 'true'`)) await app.page.click(rowOf(key));
  await app.page.waitFor(`document.querySelector(${JSON.stringify(rowOf(key))})?.getAttribute('aria-expanded') === 'true'`, { message: `the row of ${key} to open` });
};

// What the Beneficiaries screen shows. Runs in the page.
function drawn() {
  const seen = node => { if (node === null) return false; const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(node).visibility !== 'hidden'; };
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const box = node => { const r = node.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; };
  const wrap = document.querySelector('.wrap'), style = getComputedStyle(wrap);
  const list = document.querySelector('#benList > .card');
  const button = document.getElementById('benNew');
  return {
    h1: [...document.querySelectorAll('#view h1')].filter(seen).map(text),
    sub: text(document.querySelector('#view .ph .sub')),
    button: button === null || !seen(button) ? null : { words: text(button), box: box(button), primary: button.classList.contains('primary'), end: box(button.parentElement.lastElementChild).right },
    title: seen(document.querySelector('#view h1')) ? box(document.querySelector('#view h1')) : null,
    strip: [...document.querySelectorAll('#benTop .strip-i')].filter(seen).map(item => [text(item.querySelector('dt')), text(item.querySelector('dd b'))]),
    stripBox: document.querySelector('#benTop .strip') === null ? null : box(document.querySelector('#benTop .strip')),
    search: seen(document.getElementById('benQ')),
    head: [...document.querySelectorAll('#benList .rt-head .rt-sort')].filter(seen).map(text),
    rows: [...document.querySelectorAll('#benList .row.tap')].filter(seen).map(row => ({ key: row.dataset.open, name: text(row.querySelector('.t')).replace(/ (You|Retired)$/, ''), cells: [...row.querySelectorAll('.rt-c')].filter(seen).map(text),
      line: [...row.querySelectorAll('.body > .m:not(.rt-d)')].filter(seen).map(text).join(''), total: text(row.querySelector('.amt b, .amt')), height: box(row).height, open: row.getAttribute('aria-expanded') })),
    listBox: list === null ? null : box(list),
    body: { left: Math.round(wrap.getBoundingClientRect().left + parseFloat(style.paddingLeft)), right: Math.round(wrap.getBoundingClientRect().right - parseFloat(style.paddingRight)) },
    form: seen(document.getElementById('benForm')) ? box(document.getElementById('benForm').closest('.card, .row-acts, form')) : null,
    fields: [...document.querySelectorAll('#benForm label')].filter(seen).map(text),
    empty: text(document.querySelector('#view .empty p')),
    over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
}

test('Beneficiaries is in the menu after Payees, one word like every name there, and Settings no longer has People', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await app.open('accounts');
  const menu = await page.eval(`[...document.querySelectorAll('#tabNav [data-section]')].map(item => [item.dataset.section, item.textContent.replace(/\\s+/g, ' ').trim()])`);
  const at = menu.findIndex(item => item[0] === 'beneficiaries');
  assert.deepEqual([menu[at - 1], menu[at]], [['payees', 'Payees'], ['beneficiaries', 'Beneficiaries']]);
  for (const [key, label] of menu) assert.match(label, /^\S+$/, `${key} is named "${label}"`);
  await page.click('#tabNav [data-section="beneficiaries"]');
  await page.locate('#benRoot');
  await app.settled();
  assert.deepEqual((await page.call(drawn)).h1, ['Beneficiaries']);
  assert.equal(await page.eval(`document.querySelector('#tabNav [data-section="beneficiaries"]').getAttribute('aria-current')`), 'page');
  // Settings: none of its rows is People.
  await app.open('settings');
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('#setNav [data-set]')].map(item => item.querySelector('.set-l').textContent.trim())`), ['Show amounts in', 'Everyday accounts', 'Payday', 'Exchange rates', 'My quotes', 'Copy to my database', 'Ledger 1.20']);
  // A link to the section Settings used to have opens the screen it is now.
  await go('settings:people');
  await page.locate('#benRoot');
  await app.settled();
  assert.deepEqual([(await page.call(drawn)).h1, await page.eval('document.getElementById("setRoot") === null')], [['Beneficiaries'], true]);
  // On a phone it is under More, with the other lists.
  await size(PHONE);
  await app.open('home');
  await page.click('#moreToggle');
  await page.waitFor('!document.getElementById("moreSheet").hidden');
  assert.equal(await page.eval(`document.querySelector('#moreGrid [data-section="beneficiaries"]').textContent.replace(/\\s+/g, ' ').trim()`), 'Beneficiaries');
  await page.click('#moreGrid [data-section="beneficiaries"]');
  await page.locate('#benRoot');
  await app.settled();
  await assertSound(page, 'Beneficiaries on a phone');
  await size(DESKTOP);
}));

for (const to of [DESKTOP, WIDE]) {
  test(`at ${to.width}px the screen is the server\u2019s: its line, four figures, the search, and every person under a row of headings across the whole body`, attempt(() => app, async () => {
    const page = app.page;
    await size(to);
    await fresh();
    await app.open('beneficiaries');
    await app.settled();
    const data = people();
    const now = await page.call(drawn);
    assert.deepEqual([now.h1, now.sub, now.search, now.over], [['Beneficiaries'], data.summary, true, 0]);
    assert.deepEqual(now.strip, data.figures.map(figure => [figure.label, figure.text]));
    assert.deepEqual(now.head, data.columns.filter(column => column.sort === true).map(column => column.label));
    assert.deepEqual(now.rows.map(row => [row.key, row.name, row.cells, row.total, row.line]),
      data.rows.map(row => [row.beneficiary_key, row.name, [row.cells.relationship, row.cells.month, row.cells.year, row.cells.share, row.cells.status.text], row.amount_text, '']));
    // Nothing is shrunk into a corner: the strip and the list are as wide as the body, and the buttons (New, then Import) end the title's row.
    for (const [name, box] of [['the strip', now.stripBox], ['the list', now.listBox]]) assert.deepEqual([Math.abs(box.left - now.body.left) <= 1, Math.abs(box.right - now.body.right) <= 1], [true, true], `${name} at ${to.width}px: ${box.left} to ${box.right} in a body of ${now.body.left} to ${now.body.right}`);
    assert.deepEqual([now.button.words, now.button.primary, Math.abs(now.button.end - now.body.right) <= 1, now.button.box.top < now.title.bottom && now.button.box.bottom > now.title.top], ['New beneficiary', true, true, true]);
    for (const row of now.rows) assert.ok(row.height >= 44 && row.height <= 84, `${row.name} is ${row.height}px high`);
    await assertSound(page, `Beneficiaries at ${to.width}px`);
    // A heading sorts by its column, and turns round on a second press; the server is not asked.
    const before = app.standIn.requests.length;
    await page.click('#benList .rt-sort[data-sort="beneficiary"]');
    await page.waitFor(`document.querySelector('#benList .rt-sort[data-sort="beneficiary"]').getAttribute('aria-pressed') === 'true'`);
    const names = (await page.call(drawn)).rows.map(row => row.name);
    assert.deepEqual(names, names.slice().sort((a, b) => a.localeCompare(b)));
    await page.click('#benList .rt-sort[data-sort="beneficiary"]');
    await page.waitFor(`document.querySelector('#benList .row.tap').dataset.open === ${JSON.stringify(data.rows.map(row => row.name).sort((a, b) => b.localeCompare(a))[0].toLowerCase())}`, { message: 'the list to turn round' });
    assert.equal(app.standIn.requests.length, before, 'sorting asked the server');
    await app.open('home');
  }));
}

test('on a phone a person is a row of two lines with the total at its end; the list, the form and an open row stay inside the screen', attempt(() => app, async () => {
  const page = app.page;
  await size(PHONE);
  await fresh();
  await app.open('beneficiaries');
  await app.settled();
  const data = people();
  let now = await page.call(drawn);
  assert.deepEqual([now.head, now.over, now.rows.map(row => row.cells.length)], [[], 0, data.rows.map(() => 0)]);
  assert.deepEqual(now.rows.map(row => [row.name, row.line]), data.rows.map(row => [row.name, row.short]));
  assert.ok(now.button.box.width === 44 && now.button.box.height >= 44, 'the button is an icon beside the title on a phone (0.71)');
  await page.click('#benNew');
  await page.locate('#benName');
  now = await page.call(drawn);
  assert.deepEqual([now.over, now.fields], [0, Object.values(data.labels)]);
  assert.ok(now.form.left >= 0 && now.form.right <= PHONE.width);
  await assertSound(page, 'the new beneficiary form on a phone');
  await page.press('Escape');
  await page.waitFor(`document.getElementById('benForm') === null`);
  await openRow(data.rows[0].beneficiary_key);
  assert.equal((await page.call(drawn)).over, 0);
  assert.equal(await page.eval(`[...document.querySelectorAll('#benList .ben-tx tr')].every(tr => tr.getBoundingClientRect().right <= document.documentElement.clientWidth)`), true);
  await assertSound(page, 'an open beneficiary on a phone');
  await page.press('Escape');
  await size(DESKTOP);
}));

test('an open row lists the latest spending for that person; See in Transactions opens the list narrowed to them', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await app.open('beneficiaries');
  await app.settled();
  const person = people().rows.find(row => row.recent.link !== null);
  await openRow(person.beneficiary_key);
  const shown = await page.eval(`(() => { const text = n => (n?.textContent ?? '').replace(/\\s+/g, ' ').trim(); const root = document.querySelector('#benList .ben-recent');
    return { title: text(root.querySelector('h2')), rows: [...root.querySelectorAll('.ben-tx tr')].map(tr => [...tr.children].map(text)), link: text(root.querySelector('button[data-go]')) }; })()`);
  assert.deepEqual([shown.title, shown.link], [person.recent.title, person.recent.link.label]);
  assert.deepEqual(shown.rows, person.recent.rows.map(row => [row.day_text, row.what, row.category, row.amount_text]));
  await assertSound(page, 'an open beneficiary');
  await page.click('#benList .ben-recent button[data-go]');
  await page.locate('#txRoot');
  await app.settled();
  // Transactions says who it is narrowed to, as a chip that takes the filter off.
  const filter = asked('view_transactions', { beneficiary: person.beneficiary_key }).filter;
  assert.equal(filter.beneficiary, person.beneficiary_key);
  assert.deepEqual([await page.eval(`(document.getElementById('txWhoClear')?.textContent ?? '').replace(/\\s+/g, ' ').trim()`), filter.beneficiary_value.includes(person.name)], [filter.beneficiary_value, true]);
  await assertSound(page, 'Transactions for one beneficiary');
  await app.open('home');
}));

test('a person is added with the form, changed on their row, retired once something is recorded for them, restored, and removed when nothing is', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await app.open('beneficiaries');
  await app.settled();
  const count = people().count;

  // Added: only the name is needed; a second field is set while here.
  await page.click('#benNew');
  await page.locate('#benName');
  assert.equal(await page.eval('document.activeElement.id'), 'benName');
  let now = await page.call(drawn);
  assert.ok(now.form.width >= 480, `the form is ${now.form.width}px wide at ${DESKTOP.width}px`);
  // Saved with nothing typed: the server's sentence, in the form, and nothing written.
  await page.click('#benSave');
  await page.waitFor(`document.querySelector('#benAdd .msg.err, #benAdd [role="alert"]') !== null`, { message: 'the refusal to be said in the form' });
  assert.equal(people().count, count);
  await page.fill('#benName', 'Daya Ben');
  await page.choose('#benRelationship', 'Parent');
  await page.fill('#benBirth', '1958');
  await page.fill('#benNotes', 'Allergic to <nuts>');
  await page.click('#benSave');
  await toast('Added Daya Ben.');
  await app.settled();
  assert.deepEqual([stored('Daya Ben').relationship_key, String(stored('Daya Ben').birth_year), stored('Daya Ben').beneficiary_key], ['parent', '1958', 'daya-ben']);
  now = await page.call(drawn);
  assert.deepEqual([now.form, now.rows.length, now.sub], [null, count + 1, people().summary]);
  assert.deepEqual(now.rows.find(row => row.key === 'daya-ben').cells.slice(0, 1), ['Parent']);
  // She is offered on the add form at once.
  assert.ok(asked('get_options').add_form.who_for.chips.some(chip => chip.beneficiary_key === 'daya-ben'));

  // Changed on the row: the same form, with what is stored in it.
  await openMenu(page, '#benList', NAMES['daya-ben']);
  await page.click('#benList .row-acts button[data-act="edit"]');
  await page.locate('#benName');
  assert.deepEqual(await page.eval(`[document.getElementById('benName').value, document.getElementById('benRelationship').value, document.getElementById('benBirth').value, document.getElementById('benNotes').value]`), ['Daya Ben', 'parent', '1958', 'Allergic to <nuts>']);
  await page.choose('#benHousehold', 'Yes');
  await page.fill('#benName', 'Daya');
  await page.click('#benSave');
  await toast('Saved.');
  await app.settled();
  assert.deepEqual([stored('Daya').beneficiary_key, String(stored('Daya').is_household).toLowerCase(), stored('Daya').notes], ['daya-ben', 'true', 'Allergic to <nuts>']);
  // Its notes are said in the opened row (1.18).
  await page.click('#benList .row.tap[data-open="daya-ben"] .t');
  await page.waitFor(`document.querySelector('#benList').textContent.includes('Allergic to <nuts>')`, { message: 'the notes in the opened row' });
  for (const [width, height] of [[1280, 800], [375, 812], [320, 640]]) {
    await page.setViewport(width, height); await app.settled(); await assertSound(page, `the notes at ${width}px`);
    if (process.env.SHOTS) await page.screenshot(`${process.env.SHOTS}/n19-${width}.png`);
  }
  await size(DESKTOP); await app.settled();
  await page.click('#benList .row.tap[data-open="daya-ben"] .t');

  // Nothing is recorded for her: the row offers Remove, asks first, and Keep changes nothing.
  await openMenu(page, '#benList', NAMES['daya-ben']);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('#benList .row-acts button')].map(b => b.textContent.trim())`), ['Edit', 'Transactions', 'Explore', 'Remove']);
  await page.click('#benList .row-acts button[data-act="retire"]');
  await page.locate('#benList .row-acts button[data-act="retire-yes"]');
  assert.equal(await page.eval(`document.querySelector('#benList .row-acts .tx-ask').textContent.trim()`), 'Remove Daya? Nothing was recorded for them.');
  await page.click('#benList .row-acts button[data-act="cancel"]');
  await page.waitFor(`document.querySelector('#benList .row-acts button[data-act="retire-yes"]') === null`);
  assert.equal(people().count, count + 1);

  // Something is recorded for her (a share of a transaction, written by the backend): now she can only be retired.
  const account = asked('get_options').add_form.accounts.find(one => one.currency_code === 'GBP');
  const made = app.standIn.runtime.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: account.id, from_amount: '30', occurred_at: '2026-12-14T12:00', beneficiaries: ['daya-ben', people().rows.find(row => row.is_self).beneficiary_key] });
  assert.equal(made.ok, true, JSON.stringify(made));
  await page.reload();
  await app.settled();
  await app.open('beneficiaries');
  await app.settled();
  now = await page.call(drawn);
  assert.deepEqual([now.rows.find(row => row.key === 'daya-ben').total, now.rows.find(row => row.key === 'daya-ben').cells[1]], ['\u00a315.00', '\u00a315.00']);
  await openMenu(page, '#benList', NAMES['daya-ben']);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('#benList .row-acts button')].map(b => b.textContent.trim())`), ['Edit', 'Transactions', 'Explore', 'Retire']);
  await page.click('#benList .row-acts button[data-act="retire"]');
  await page.locate('#benList .row-acts button[data-act="retire-yes"]');
  await page.click('#benList .row-acts button[data-act="retire-yes"]');
  await toast('Retired Daya. What was recorded for them stays.');
  await app.settled();
  now = await page.call(drawn);
  const retired = now.rows.find(row => row.key === 'daya-ben');
  assert.deepEqual([retired.cells[4], retired.total, now.rows.at(-1).key], ['Retired', '\u00a315.00', 'daya-ben'], 'retired, kept with what was recorded, and last in the list');
  assert.equal(asked('get_options').add_form.who_for.chips.some(chip => chip.beneficiary_key === 'daya-ben'), false);

  // Restored from her row.
  await openMenu(page, '#benList', NAMES['daya-ben']);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('#benList .row-acts button')].map(b => b.textContent.trim())`), ['Restore', 'Transactions', 'Explore']);
  await page.click('#benList .row-acts button[data-act="restore"]');
  await toast('Daya is back');
  await app.settled();
  assert.equal((await page.call(drawn)).rows.find(row => row.key === 'daya-ben').cells[4], 'In use');
  assert.ok(asked('get_options').add_form.who_for.chips.some(chip => chip.beneficiary_key === 'daya-ben'));

  // Someone nothing is recorded for is removed: gone from the list, marked deleted in the sheet, never erased.
  await page.click('#benNew');
  await page.locate('#benName');
  await page.fill('#benName', 'Passing Guest');
  await page.press('Enter');
  await toast('Added Passing Guest.');
  await app.settled();
  await openMenu(page, '#benList', NAMES['passing-guest']);
  await page.click('#benList .row-acts button[data-act="retire"]');
  await page.locate('#benList .row-acts button[data-act="retire-yes"]');
  await page.click('#benList .row-acts button[data-act="retire-yes"]');
  await toast('Removed Passing Guest.');
  await app.settled();
  assert.equal((await page.call(drawn)).rows.some(row => row.key === 'passing-guest'), false);
  assert.notEqual(stored('Passing Guest').deleted_at, '');
  await assertSound(page, 'Beneficiaries after its changes');
}));

test('the search asks the server and says when no one matches; cleared, everyone is back', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await app.open('beneficiaries');
  await app.settled();
  const all = people().rows.length;
  const name = people().rows[1].name;
  await page.fill('#benQ', name.slice(0, 3).toUpperCase());
  await page.waitFor(`document.querySelectorAll('#benList .row.tap').length < ${all} && document.querySelectorAll('#benList .row.tap').length > 0`, { message: 'the list to narrow' });
  await app.idle();
  assert.ok((await page.call(drawn)).rows.every(row => row.name.toLowerCase().includes(name.slice(0, 3).toLowerCase())));
  assert.equal(await page.eval('document.activeElement.id'), 'benQ', 'the field keeps the cursor while the list changes');
  await page.fill('#benQ', 'zzzz');
  await page.waitFor(`document.querySelector('#benList .empty p')?.textContent.trim() === 'No beneficiary matches.'`, { message: 'the sentence for no match' });
  await page.fill('#benQ', '');
  await page.waitFor(`document.querySelectorAll('#benList .row.tap').length === ${all}`, { message: 'everyone to be listed again' });
  await app.idle();
}));

// ── Insights: By beneficiary ──────────────────────────────────────────────────

test('insights:beneficiaries opens By beneficiary: a ring, its legend and a table that agree with each other and with Budget\u2019s By beneficiary', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await app.open('home');
  await go('insights:beneficiaries:last_month');
  await page.waitFor(`document.getElementById('insView')?.value === 'beneficiaries' && document.getElementById('insSpan')?.value === 'last_month' && document.querySelector('#insChart svg, #view .empty') !== null`, { message: 'By beneficiary for last month' });
  await app.settled();
  let now = await insight();
  assert.deepEqual([now.view, now.span, now.kind, now.over], ['beneficiaries', 'last_month', 'donut', 0]);
  assert.deepEqual(now.head.map(cell => cell[0]), ['Beneficiary', 'Spent', 'Share', 'Count', 'Change']);
  // Last month is a whole month, so it is Budget's By beneficiary for that month, person by person.
  const month = asked('view_months').months.find(one => one.key < '2026-12')?.key ?? '2026-11';
  const budget = asked('view_budget', { month: '2026-11' }).beneficiaries.rows;
  assert.ok(budget.length >= 1, 'the sample book has spending in ' + month);
  assert.deepEqual(now.rows.map(row => [row[0], amount(row[1])]), budget.map(person => [person.name, Math.round(Number(person.amount))]));
  // Counted once: the people come to the spending, and the shares to the whole.
  assert.ok(Math.abs(now.rows.reduce((sum, row) => sum + amount(row[1]), 0) - amount(now.stats.Spent)) <= now.rows.length, 'the people add up to the spending');
  assert.deepEqual([now.foot[0], now.foot[1], now.foot[2]], ['Total', now.stats.Spent, '100%']);
  // Colour is not the only signal: every slice is named and figured in the legend and in its own label.
  assert.deepEqual(now.marks.map(mark => mark.key), budget.slice(0, now.marks.length).map(person => person.key));
  for (const mark of now.marks) assert.match(mark.label, /\u00a3[\d,]+/, 'a slice says its figure: ' + mark.label);
  const legend = await page.eval(`[...document.querySelectorAll('#view .ins-chart .ch-keys li')].map(item => item.textContent.replace(/\\s+/g, ' ').trim())`);
  for (const row of now.rows.slice(0, now.marks.length)) assert.ok(legend.some(words => words.includes(row[0]) && words.includes(row[1])), `the legend names ${row[0]} with ${row[1]}: ${legend.join(' | ')}`);
  assert.equal(await page.eval(`document.querySelector('#insChart svg').getAttribute('role') !== null && (document.querySelector('#insChart svg').getAttribute('aria-label') ?? '').length > 0`), true, 'the chart has a text alternative');
  await assertSound(page, 'Insights, By beneficiary');

  // The keyboard alone: the first slice is the stop, Enter opens that person's categories, and the crumb leads back.
  await page.eval(`document.querySelector('#insChart .ch-mark[tabindex="0"]').focus()`);
  const first = now.marks[0];
  await page.press('Enter');
  await page.waitFor(`${LEVELS}.length === 2`, { message: 'the categories of ' + first.key });
  await app.settled();
  now = await insight();
  assert.deepEqual([now.crumbs[1], now.head.map(cell => cell[0]).slice(0, 2)], [budget[0].name, ['Category', 'Spent']]);
  assert.ok(Math.abs(now.rows.reduce((sum, row) => sum + amount(row[1]), 0) - Number(budget[0].amount)) <= now.rows.length + 0.5, 'their categories come to what was spent for them');
  await assertSound(page, 'Insights, one beneficiary');
  // A category opens its transactions.
  await page.click('#insTable tbody tr button[data-drill]');
  await page.waitFor(`${LEVELS}.length === 3`, { message: 'the transactions of a category' });
  await app.settled();
  now = await insight();
  assert.deepEqual(now.head.map(cell => cell[0]), ['Date', 'Payee', 'Category', 'Amount']);
  assert.ok(now.rows.length >= 1);
  await page.click('#view .ph .crumbs li:nth-child(2) a');
  await page.waitFor(`${LEVELS}.length === 0 && document.querySelector('#insChart svg.ch-donut') !== null`, { message: 'By beneficiary again' });
  await app.settled();

  // The other periods, and a phone: the people still come to the spending, inside the screen.
  for (const span of ['30d', '6m']) {
    await page.choose('#insSpan', span === '30d' ? 'Last 30 days' : 'Last 6 months');
    await page.waitFor(`document.getElementById('insSpan').value === '${span}'`);
    await app.settled();
    now = await insight();
    assert.ok(Math.abs(now.rows.reduce((sum, row) => sum + amount(row[1]), 0) - amount(now.stats.Spent)) <= now.rows.length, span + ': the people add up to the spending');
  }
  await size(PHONE);
  await app.settled();
  now = await insight();
  assert.deepEqual([now.view, now.over], ['beneficiaries', 0]);
  await assertSound(page, 'Insights, By beneficiary on a phone');
  await size(DESKTOP);
  await app.open('home');
}));

// ── Settings → Rates ──────────────────────────────────────────────────────────

// What the Rates card says. Runs in the page.
function rates() {
  const seen = node => { if (node === null) return false; const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const pane = document.getElementById('setPane');
  const table = pane.querySelector('table.rate-t');
  return {
    words: text(pane),
    intro: text(pane.querySelector('.rate-intro')),
    facts: [...pane.querySelectorAll('table.kvt tr')].filter(seen).map(row => text(row.firstElementChild)),
    head: table === null ? [] : [...table.querySelectorAll('thead th')].map(text),
    headSeen: table === null ? false : seen(table.querySelector('thead th')),
    rows: table === null ? [] : [...table.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(text)),
    labels: table === null ? [] : [...table.querySelectorAll('tbody tr:first-child td')].map(td => td.dataset.label),
    inside: table === null ? true : [...table.querySelectorAll('tbody tr > *')].every(cell => { const r = cell.getBoundingClientRect(); return r.left >= 0 && r.right <= document.documentElement.clientWidth + 0.5; }),
    buttons: [...pane.querySelectorAll('button')].filter(seen).map(text),
    over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
}

test('Settings \u2192 Rates says what a rate is and reads as sentences, in pounds and in gold, on a desk and on a phone; no "Per \u00a31" anywhere', attempt(() => app, async () => {
  const page = app.page;
  const set = async value => { const done = app.standIn.runtime.post({ action: 'update_setting', key: 'display_currency', value }); assert.equal(done.ok, true, JSON.stringify(done)); await page.reload(); await app.settled(); };
  try {
    for (const [display, intro, head] of [['GBP', 'Rates turn other currencies into GBP (British Pound).', ['Currency', '1 GBP buys', 'Worth in GBP', 'As of']], ['XAU', 'Rates turn other currencies into gold, by the gram.', ['Currency', '1 g of gold buys', 'Worth in gold', 'As of']]]) {
      await set(display);
      const data = asked('view_settings').rates;
      for (const to of [DESKTOP, WIDE, PHONE]) {
        await size(to);
        await app.open('settings');
        await app.settingsSection('rates');
        await app.settled();
        const now = await page.call(rates);
        const where = `Rates in ${display} at ${to.width}px`;
        assert.ok(now.intro.startsWith(intro), where + ': ' + now.intro);
        assert.deepEqual([now.head, now.over, now.inside], [head, 0, true], where);
        assert.deepEqual(now.rows, data.rows.map(row => [row.currency_text, row.buys_text, row.worth_text, row.as_of_text].map(words => words.replace(/\s+/g, ' '))), where);
        assert.ok(now.rows.length >= 2, where + ': the table has rows');
        assert.equal(/Per \u00a31|Per gram of gold|undefined|NaN/.test(now.words), false, where);
        if (display === 'XAU') assert.equal(now.words.includes('XAU'), false, where + ': gold is said in words');
        // On a phone each figure carries its heading beside it, since the row of headings is not drawn.
        if (to === PHONE) assert.deepEqual(now.labels, head.slice(1), where);
        else assert.equal(now.headSeen, true, where);
        assert.ok(now.facts.includes('Latest rates'), where + ': ' + now.facts.join(', '));
        await assertSound(page, where);
      }
    }
  } finally {
    await set('GBP');
    await size(DESKTOP);
  }
}));

test('a date with no rate is its own row: the sentence, the dates, and the Fetch button beside them', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  // A rupee transaction dated before any rate the sheet holds.
  const rupees = app.standIn.runtime.post({ action: 'create_account', name: 'Old rupees', institution: '', subtype_key: 'current', currency_code: 'INR', ownership_percent: '100', tracking_from: '2020-01-01', opening_balance: '0' });
  assert.equal(rupees.ok, true, JSON.stringify(rupees));
  const spent = app.standIn.runtime.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: rupees.data.id, from_amount: '500', occurred_at: '2020-03-02T12:00' });
  assert.equal(spent.ok, true, JSON.stringify(spent));
  await page.reload();
  await app.settled();
  await app.open('settings');
  await app.settingsSection('rates');
  await app.settled();
  const data = asked('view_settings').rates;
  assert.notEqual(data.missing_text, '');
  const row = await page.eval(`(() => { const text = n => (n?.textContent ?? '').replace(/\\s+/g, ' ').trim(); const rows = [...document.querySelectorAll('#setPane table.kvt tr')];
    const row = rows.find(one => text(one.firstElementChild) === 'Dates with no rate'); return row === undefined ? null : { words: text(row), fetch: row.querySelector('#ratesFetch') !== null, all: document.querySelectorAll('#ratesFetch').length }; })()`);
  assert.notEqual(row, null, 'no row is called Dates with no rate');
  assert.ok(row.words.includes(data.missing_text) && row.words.includes(data.missing_days_text) && row.words.includes('2 Mar 2020'), row.words);
  assert.deepEqual([row.fetch, row.all], [true, 1], 'the Fetch button is beside the dates, once');
  await assertSound(page, 'Rates with a date that has no rate');
}));
