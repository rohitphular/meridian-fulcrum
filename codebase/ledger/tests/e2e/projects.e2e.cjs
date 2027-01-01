// 0.61 in a real browser: projects on an empty book. A file of projects and
// one of beneficiaries go in; a project is added, changed, closed, opened again
// and removed on its screen; an account and a payee are given one, and the form
// of a transaction fills it in, lets it be changed, and keeps it.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { start, attempt, assertSound, DESKTOP, PHONE } = require('./support/harness.cjs');

let app;
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-projects-'));
before(async () => { app = await start({ seed: 'empty', today: '2027-01-12' }); await app.signIn(); });
after(async () => { await app?.stop(); fs.rmSync(folder, { recursive: true, force: true }); });

const rows = name => { const sheet = app.standIn.runtime.sheets.find(one => one.name === name); if (!sheet) return []; const [head, ...cells] = sheet.rows; return cells.map(row => Object.fromEntries(head.map((key, i) => [key, row[i] ?? '']))); };
const project = name => rows('projects').find(row => row.name === name && row.deleted_at === '');
const fill = (selector, value) => app.page.eval(`(() => { const box = document.querySelector(${JSON.stringify(selector)}); box.focus(); box.value = ${JSON.stringify(value)}; box.dispatchEvent(new Event('input', { bubbles: true })); box.dispatchEvent(new Event('change', { bubbles: true })); })()`);
const chosen = id => app.page.eval(`(s => s === null ? null : s.selectedOptions[0].textContent)(document.getElementById(${JSON.stringify(id)}))`);
// What another device did meanwhile: sent to the backend itself.
const make = (action, fields) => { const answer = app.standIn.runtime.post({ action, ...fields }); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data.id; };
const ACCOUNT = { institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '1000' };
const size = to => app.page.setViewport(to.width, to.height);
const openRow = async (list, name) => {
  await app.page.waitFor(`[...document.querySelectorAll(${JSON.stringify(list + ' .row.tap')})].some(row => row.querySelector('.t').textContent.trim().startsWith(${JSON.stringify(name)}))`, { message: `the row ${name}` });
  const id = await app.page.eval(`[...document.querySelectorAll(${JSON.stringify(list + ' .row.tap')})].find(row => row.querySelector('.t').textContent.trim().startsWith(${JSON.stringify(name)})).dataset.open`);
  // (0.89) Its menu: the three dots, or the row itself where there is nothing else to open.
  const own = await app.page.eval(`document.querySelector(${JSON.stringify(`${list} [data-menu="${id}"]`)}) !== null`) ? `${list} [data-menu="${id}"]` : `${list} .row.tap[data-open="${id}"]`;
  if (await app.page.eval(`document.querySelector(${JSON.stringify(own)}).getAttribute('aria-expanded') !== 'true'`)) await app.page.click(own);
  await app.page.waitFor(`document.querySelector('#view .row-acts[data-floating]') !== null`, { message: `the menu of ${name} to open` });
};
async function bring(kind, screen, lines, done) {
  const page = app.page, file = path.join(folder, kind + '.csv');
  fs.writeFileSync(file, lines.join('\n') + '\n');
  await app.open(screen);
  await page.click(`[data-go="import:${kind}"]`);
  await page.locate('#impFile');
  assert.equal(await page.eval('document.getElementById("impType").value'), kind);
  await page.setFiles('#impFile', [file]);
  await page.waitFor('document.getElementById("impPreview").disabled === false', { message: 'the file to be read' });
  await page.click('#impPreview');
  await page.locate('#impTable');
  await page.click('[data-act="commit-file"]');
  await app.says('#impRoot', done);
}

test('files of projects and of beneficiaries go in from their own screens', attempt(() => app, async () => {
  await size(DESKTOP);
  await bring('projects', 'projects', ['Name,Type,Starts on,Ends on,Notes', 'Harbour Flat,Property,2026-01-01,,Let to a tenant', 'Lakes Trip,Trip,2027-05-01,2027-05-08,'], 'Imported 2 projects.');
  await bring('beneficiaries', 'beneficiaries', ['Name,Relationship,Lives with me', 'Asha,Friend,No'], 'Imported 1 beneficiary.');
  await app.open('beneficiaries');
  await app.says('#benList', 'Asha');
  await app.open('projects');
  const list = await app.text('#proList');
  for (const piece of ['Harbour Flat', 'Lakes Trip', 'Trip', 'Open 0']) assert.ok(list.includes(piece), `${piece} in ${list}`);
}));

test('a project is added, changed, closed, opened again and removed, and the list is sound at every width', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  await app.open('projects');
  await page.click('#proNew');
  await page.locate('#proName');
  await page.click('#proSave');
  await app.says('#proForm', 'name');
  await fill('#proName', 'Loft');
  await page.choose('#proType', 'project');
  await assertSound(page, 'the form of a project');
  await page.click('#proSave');
  await app.says('body', 'Added Loft.');
  await app.settled();
  await openRow('#proList', 'Loft');
  await page.click('#proList button[data-act="edit"]');
  await page.locate('#proName');
  await fill('#proName', 'Loft room');
  await page.click('#proSave');
  await app.says('body', 'Saved Loft room.');
  await app.settled();
  assert.equal(project('Loft room').type_key, 'project');
  // Nothing uses it: it can be removed, not closed. An account that belongs to it makes that Close.
  await openRow('#proList', 'Loft room');
  await page.locate('#proList button[data-act="remove"]');
  assert.equal(await page.eval(`document.querySelector('#proList button[data-act="close"]') === null`), true);
  make('create_account', { ...ACCOUNT, name: 'Loft savings', project_id: project('Loft room').id });
  await page.reload();
  await app.settled();
  await app.open('projects');
  await openRow('#proList', 'Loft room');
  await page.click('#proList button[data-act="close"]');
  await page.click('#proList button[data-act="yes"]');
  await page.waitFor(`document.getElementById('msgText').textContent.includes('Loft room')`, { message: 'the message of the close' });
  await app.settled();
  assert.equal(project('Loft room').closed_on, '2027-01-12');
  await openRow('#proList', 'Loft room');
  await page.click('#proList button[data-act="reopen"]');
  await page.waitFor(`document.querySelector('#proList button[data-act="reopen"]') === null`, { message: 'the project to be open again' });
  await app.settled();
  assert.equal(project('Loft room').closed_on, '');
  for (const width of [320, 390, 768, 1024, 1280, 1800]) {
    await size({ width, height: 900 });
    await app.settled();
    await openRow('#proList', 'Harbour Flat');
    assert.equal(await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0, `${width}px`);
    await assertSound(page, `Projects at ${width}px`);
  }
  await size(DESKTOP);
  await page.click('#proNew');
  await fill('#proName', 'Mistake');
  await page.click('#proSave');
  await app.says('body', 'Added Mistake.');
  await app.settled();
  await openRow('#proList', 'Mistake');
  await page.click('#proList button[data-act="remove"]');
  await page.click('#proList button[data-act="yes"]');
  await page.waitFor(`!document.getElementById('proList').textContent.includes('Mistake')`, { message: 'the project to go' });
  assert.equal(project('Mistake'), undefined);
}));

test('an account and a payee take a project; a transaction fills it in, lets it be changed, and keeps it; the list finds it', attempt(() => app, async () => {
  const page = app.page;
  await size(DESKTOP);
  const account = name => make('create_account', { ...ACCOUNT, name });
  const bank = account('Everyday'), flat = account('Flat costs');
  make('create_payee', { name: 'Builder' });
  await page.reload();
  await app.settled();
  const [house, trip] = [project('Harbour Flat').id, project('Lakes Trip').id];

  await app.open('accounts');
  await openRow('#accRoot', 'Flat costs');
  await page.click('#accRoot button[data-act="edit"]');
  await page.choose('#aProject', house);
  await page.click('#accSave');
  await app.settled();
  await page.waitFor(`document.getElementById('aProject') === null`, { message: 'the account to be saved' });
  assert.equal(rows('accounts').find(row => row.id === flat).project_id, house);

  await app.open('payees');
  await openRow('#payList', 'Builder');
  await page.click('#payList button[data-act="edit"]');
  await page.choose('#payProject', trip);
  await page.click('#payForm button[type="submit"]');
  await page.waitFor(`document.getElementById('payProject') === null`, { message: 'the payee to be saved' });
  await app.settled();
  assert.equal(rows('payees').find(row => row.name === 'Builder').project_id, trip);

  await app.open('recurring');
  await page.click('#recAdd');
  await page.locate('#recProject');
  assert.equal(await chosen('recProject'), 'None');
  await page.press('Escape');

  const compose = async more => {
    await app.newTransaction();
    await page.click('#addPick');
    await page.locate('#addPickQ');
    await page.type('groceries');
    await page.click('[data-pick="groceries"]');
    await page.choose('#add_from', more.from);
    await fill('#addAmount', '12');
    if (more.payee) await fill('#addPayee', more.payee);
  };
  const save = async () => { const had = rows('transactions').length; await page.click('#addSave'); await app.says('#view h1', 'Transactions'); await app.settled(); const now = rows('transactions'); assert.equal(now.length, had + 1); return now.at(-1).project_id; };
  await compose({ from: flat, payee: 'Builder' });
  await page.waitFor(`document.getElementById('addProject').selectedOptions[0].textContent === 'Harbour Flat'`, { message: 'the account\u2019s project to be shown' });
  assert.equal(await save(), house);
  await compose({ from: bank, payee: 'Builder' });
  await page.waitFor(`document.getElementById('addProject').selectedOptions[0].textContent === 'Lakes Trip'`, { message: 'the payee\u2019s project to be shown' });
  assert.equal(await save(), trip);
  await compose({ from: flat });
  await page.choose('#addProject', '');
  assert.equal(await save(), '');
  await size(PHONE);
  await compose({ from: flat });
  await assertSound(page, 'Add with a project on a phone');
  await size(DESKTOP);
  await app.open('transactions');
  await fill('#txQ', 'harbour');
  await page.waitFor(`document.querySelectorAll('#txList .row.tap').length === 1`, { message: 'the one transaction of the project' });
  assert.ok((await app.text('#txList')).includes('Harbour Flat'));
}));

test('the page of a project: opened from its row, what it cost, sound at every width, with Escape and Back, and its transactions', attempt(() => app, async () => {
  const page = app.page, house = project('Harbour Flat').id, bank = rows('accounts').find(row => row.name === 'Everyday').id;
  const loan = make('create_account', { ...ACCOUNT, name: 'Flat loan', subtype_key: 'mortgage', opening_balance: '-90000' });
  const add = (subcategory_key, from, to, amount, day, project_id = house) => make('create_transaction', { subcategory_key, ...(from ? { from_account_id: from, from_amount: amount } : {}), ...(to ? { to_account_id: to, to_amount: amount } : {}), occurred_at: day + 'T10:00', project_id });
  for (const month of ['2026-11', '2026-12']) { add('rent-received', null, bank, '900', month + '-03'); add('service-charge', bank, null, '120.50', month + '-04'); add('interest-charged', loan, null, '310.25', month + '-05'); add('debt-repayment', bank, loan, '520', month + '-06'); }
  add('flights', bank, null, '950', '2027-01-04', project('Lakes Trip').id);
  await size(DESKTOP);
  await page.reload();
  await app.settled();
  await app.open('projects');
  await openRow('#proList', 'Harbour Flat');
  await page.click('#proList button[data-act="page"]');
  await app.says('#view h1', 'Harbour Flat');
  await app.settled();
  await app.says('#prpRoot', 'By category');
  const shown = await app.text('#prpRoot');
  for (const piece of ['Real cost', 'Money in', '\u00a31,800', 'By category', 'Rent received', 'Service charge', 'By month', 'Latest transactions']) assert.ok(shown.includes(piece), `${piece} in ${shown}`);
  for (const width of [320, 390, 768, 1024, 1280, 1800]) {
    await size({ width, height: 900 });
    await app.settled();
    assert.equal(await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0, `${width}px`);
    await assertSound(page, `the page of a project at ${width}px`);
  }
  await size(DESKTOP);
  // Escape goes back to the list, and so does the browser's Back.
  await page.press('Escape');
  await app.says('#view h1', 'Projects');
  await app.settled();
  await openRow('#proList', 'Lakes Trip');
  await page.click('#proList button[data-act="page"]');
  await app.says('#prpRoot', '\u00a3950');
  await page.eval('history.back()');
  await app.says('#view h1', 'Projects');
  await app.settled();
  await openRow('#proList', 'Harbour Flat');
  await page.click('#proList button[data-act="page"]');
  await app.says('#prpRoot', 'See in Transactions');
  await page.click('#prpRoot [data-go^="transactions:all:group:project:"]');
  await app.says('#view h1', 'Transactions');
  await app.settled();
  await app.says('#txRoot', 'Harbour Flat');
  // A project whose money is all in an earlier month opens with its rows: every month is listed (0.93).
  const shed = make('create_project', { name: 'Garden shed', type_key: 'project' });
  add('repairs', bank, null, '44', '2026-11-20', shed);
  await page.reload();
  await app.settled();
  await app.open('projects');
  await openRow('#proList', 'Garden shed');
  await page.click('#proList button[data-act="page"]');
  await app.says('#prpRoot', 'See in Transactions');
  await page.click('#prpRoot [data-go^="transactions:all:group:project:"]');
  await app.says('#view h1', 'Transactions');
  await app.settled();
  await page.waitFor(`document.querySelectorAll('#txList .row.tap').length === 1`, { message: 'the one transaction of November' });
  assert.ok((await app.text('#txList')).includes('Repairs'));
}));

test('a repair with no project is reminded of one, and what has none is listed under No project', attempt(() => app, async () => {
  const page = app.page;
  await size(PHONE);
  await app.newTransaction();
  await page.click('#addPick');
  await page.locate('#addPickQ');
  await page.type('repairs');
  await page.click('[data-pick="repairs"]');
  await page.choose('#add_from', rows('accounts').find(row => row.name === 'Everyday').id);
  await fill('#addAmount', '15');
  await app.says('#addRoot .pro-remind', 'usually belongs to a project');
  await assertSound(page, 'Add with the reminder on a phone');
  await page.choose('#addProject', project('Lakes Trip').id);
  await page.waitFor(`document.querySelector('.pro-remind') === null`, { message: 'the reminder to go' });
  await page.choose('#addProject', '');
  assert.equal(await page.eval(`document.querySelector('.pro-remind') === null`), true, 'None is an answer');
  await page.click('#addSave');
  await app.says('#view h1', 'Transactions');
  await app.settled();
  assert.equal(rows('transactions').at(-1).project_id, '');
  await size(DESKTOP);
  await app.open('transactions');
  await page.choose('#txKind', 'no-project');
  await app.settled();
  await page.waitFor(`document.getElementById('txList').textContent.includes('Repairs') && !document.getElementById('txList').textContent.includes('Lakes Trip')`, { message: 'only what has no project' });
}));
