// Links between what was recorded and what it was recorded for (0.93): out of the menu of a payee, a beneficiary, a
// project and a category, back from a transaction, and the browser's Back to the row each was pressed in.
'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { start, attempt, openGroups, assertSound, openMenu, PHONE, DESKTOP } = require('./support/harness.cjs');

let app, all;
before(async () => {
  app = await start();
  // One transaction that names all four, two months back.
  const send = (action, fields) => { const answer = app.standIn.runtime.post({ action, ...fields }); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const get = action => app.standIn.runtime.get({ action }).data;
  const project = send('create_project', { name: 'Harbour Flat', type_key: 'property' }).id;
  const bank = app.standIn.runtime.sheets.find(one => one.name === 'accounts'), head = bank.rows[0], own = bank.rows.slice(1).find(row => row[head.indexOf('subtype_key')] === 'current')[head.indexOf('id')];
  const friend = get('view_beneficiaries').rows.find(row => row.is_active && !row.is_self).beneficiary_key;
  const month = new Date(Date.parse(get('view_home').today ?? new Date().toISOString().slice(0, 10)) - 50 * 864e5).toISOString().slice(0, 10);
  all = send('create_transaction', { subcategory_key: 'eating-out', from_account_id: own, from_amount: '12', occurred_at: month + 'T12:00', payee_name: 'Harbour Cafe', project_id: project, beneficiaries: [friend] }).id;
  await app.signIn();
});
after(async () => { if (app) await app.stop(); });

const SCREENS = [['payees', '#payList'], ['beneficiaries', '#benList'], ['projects', '#proList'], ['categories', '#catList']];
const heading = () => app.page.eval(`document.querySelector('#view h1').textContent.trim()`);
const press = async (list, name, label) => {
  await openMenu(app.page, list, name);
  await app.page.eval(`[...document.querySelectorAll('#view .row-acts button')].find(node => node.textContent.trim() === ${JSON.stringify(label)}).click()`);
  await app.settled();
};
// The row that is marked: its id, whether it can be seen, and whether it has the keyboard.
const marked = list => app.page.eval(`(() => { const row = document.querySelector(${JSON.stringify(list + ' .row.tap.open')}); if (row === null) return null;
  const at = row.getBoundingClientRect(); return { id: row.dataset.open, seen: at.top >= 0 && at.bottom <= innerHeight, here: document.activeElement === row, menus: document.querySelectorAll('#view .row-acts').length }; })()`);

for (const size of [DESKTOP, PHONE]) {
  test(`out of each menu and Back to its row, at ${size.width}px`, attempt(() => app, async () => {
    const page = app.page;
    await page.setViewport(size.width, size.height);
    for (const [key, list] of SCREENS) {
      await app.open(key);
      await app.settled(); await openGroups(page); await app.settled();
      // The last row on the screen, which is out of sight on most of them.
      const row = await page.eval(`(() => { const rows = [...document.querySelectorAll(${JSON.stringify(list + ' .row.tap')})], row = rows[rows.length - 1]; return { id: row.dataset.open, name: row.querySelector('.t').firstChild.textContent.trim() }; })()`);
      for (const [label, title] of [['Transactions', 'Transactions'], ['Explore', 'Explore']]) {
        await openMenu(page, list, row.name);
        const offered = await page.eval(`[...document.querySelectorAll('#view .row-acts button')].map(node => node.textContent.trim())`);
        if (!offered.includes(label)) { assert.ok(key === 'categories' && label === 'Explore', `${key}: ${offered}`); await page.press('Escape'); continue; }
        await page.press('Escape');
        const id = await page.eval(`(() => { const name = ${JSON.stringify(row.name)}; return [...document.querySelectorAll(${JSON.stringify(list + ' .row.tap')})].find(node => node.textContent.includes(name)).dataset.open; })()`);
        await press(list, row.name, label);
        assert.equal(await heading(), title, `${key}, ${label}`);
        if (label === 'Transactions') assert.deepEqual(await page.eval(`[document.getElementById('txSpan').value, document.querySelectorAll('.tx-sub button').length]`), ['all', 1], key);
        await assertSound(page, `${key}, ${label} at ${size.width}px`);
        await page.eval('history.back()');
        await page.waitFor(`document.querySelector(${JSON.stringify(list + ' .row.tap.open')}) !== null`, { message: `${key}: the row ${row.name}, after Back` });
        await app.settled();
        assert.deepEqual(await marked(list), { id, seen: true, here: true, menus: 0 }, `${key}, Back from ${label}`);
      }
    }
    // Opened from the navigation, Transactions is the whole month again.
    await app.open('transactions'); await app.settled();
    assert.deepEqual(await page.eval(`[document.getElementById('txSpan').value, document.querySelectorAll('.tx-sub button').length]`), ['', 0]);
  }));

  test(`a narrowed list is still narrowed after a form, and Back twice is the month it started from, at ${size.width}px`, attempt(() => app, async () => {
    const page = app.page, shown = () => page.eval(`[document.getElementById('txSpan').value, document.querySelectorAll('.tx-sub button').length]`);
    await page.setViewport(size.width, size.height);
    const back = async title => { await page.eval('history.back()'); await page.waitFor(`document.querySelector('#view h1')?.textContent.trim() === ${JSON.stringify(title)}`, { message: title + ', after Back' }); await app.settled(); };
    await app.open('transactions'); await app.settled();
    await app.open('payees'); await app.settled();
    await press('#payList', 'Harbour Cafe', 'Transactions');
    await page.waitFor(`document.querySelector('#txList .row.tap[data-open="${all}"]') !== null`, { message: 'the payments of the payee' });
    const edit = async () => { await openMenu(page, '#txList', 'Harbour Cafe'); await page.click('#view .row-acts button[data-act="edit"]'); await page.waitFor(`document.querySelector('#view h1').textContent.trim() === 'Edit transaction'`, { message: 'the form' }); await app.settled(); };
    // By the link above the form, and by the browser's Back.
    await edit();
    await page.eval(`[...document.querySelectorAll('#view a[data-crumb="transactions"]')].pop().click()`); await app.settled();
    assert.deepEqual([await heading(), ...await shown()], ['Transactions', 'all', 1], 'the link above the form');
    await back('New transaction'); await back('Transactions');
    assert.deepEqual(await shown(), ['all', 1], 'Back from the form');
    await back('Payees');
    // (On a wide window Payees is opened by way of Accounts, the first tab of Manage.)
    if (size === DESKTOP) await back('Accounts');
    await back('Transactions');
    assert.deepEqual(await shown(), ['', 0], 'Back to the month');
  }));

  test(`from a transaction to each of the four it names and Back to it, at ${size.width}px`, attempt(() => app, async () => {
    const page = app.page;
    await page.setViewport(size.width, size.height);
    // What those screens were narrowed to does not hide the row.
    await app.open('payees'); await app.settled();
    await page.fill('#payQ', 'zzzz'); await app.settled();
    const seen = new Set();
    await app.open('transactions'); await app.settled();
    await page.choose('#txSpan', 'all');
    await page.waitFor(`document.querySelector('#txList .row.tap[data-open="${all}"]') !== null`, { message: 'the list of every month' });
    await app.settled();
    const open = () => page.eval(`document.querySelector('#txList .row.tap[data-open="${all}"]').click()`), id = all;
    await open();
    const links = await page.eval(`[...document.querySelectorAll('#view .row-acts [data-jump]')].map(node => [node.textContent.trim(), node.dataset.jump])`);
    await assertSound(page, `the menu of a transaction at ${size.width}px`);
    await page.press('Escape');
    for (const [label, go] of links) {
      const key = go.split(':')[0], list = SCREENS.find(one => one[0] === key)[1];
      seen.add(key);
      await open();
      await page.click(`#view .row-acts [data-jump="${go}"]`);
      await page.waitFor(`document.querySelector(${JSON.stringify(list + ' .row.tap.open')}) !== null`, { message: `${label}: its row` });
      await app.settled();
      assert.deepEqual(await marked(list), { id: go.split(':').pop(), seen: true, here: true, menus: 0 }, `${label} at ${size.width}px`);
      await assertSound(page, `${label} from a transaction at ${size.width}px`);
      await page.eval('history.back()');
      await page.waitFor(`document.querySelector('#txList .row.tap.open') !== null`, { message: 'the transaction, after Back' });
      await app.settled();
      assert.deepEqual(await marked('#txList'), { id, seen: true, here: true, menus: 0 }, `Back from ${label}`);
    }
    assert.deepEqual([...seen].sort(), ['beneficiaries', 'categories', 'payees', 'projects']);
  }));
}
