// Recurring after a first import (0.42), end to end in a real browser against
// the stand-in on an empty book. The sample files are loaded as a person
// loading their data for the first time would; then Recurring must show what
// was already paid as recorded, with no Confirm that would save it a second
// time; "Needs attention" must list only what is really waiting; an occurrence
// can be skipped and expected again; and a transaction that may already be the
// one can be tied to its occurrence without saving another.
//
//   LEDGER_E2E_SHOTS=/some/folder   also saves a picture of each step, on a
//                                   desktop and on a phone
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, attempt, openGroups, assertSound, PHONE, DESKTOP } = require('./support/harness.cjs');

const SAMPLES = path.resolve(__dirname, '../support/import');
const SHOTS = process.env.LEDGER_E2E_SHOTS ?? '';
const MONTH = '2026-12';   // the harness's today is 15 December 2026

let app;
before(async () => { app = await start({ seed: 'empty' }); await app.signIn(); });
after(() => app?.stop());

// The page is never wider than the room the window gives it (without the scrollbar).
const fits = page => page.eval('document.documentElement.scrollWidth <= document.documentElement.clientWidth');

// Looks the screen over on a desktop and on a phone, and saves a picture of each when asked to.
async function look(page, label, name) {
  for (const [size, tag] of [[DESKTOP, '1280'], [PHONE, '375']]) {
    await page.setViewport(size.width, size.height);
    await app.idle(page);
    await assertSound(page, `${label}, ${tag}`);
    assert.equal(await fits(page), true, `${label}, ${tag}: the page is wider than the window`);
    if (SHOTS !== '') { fs.mkdirSync(SHOTS, { recursive: true }); await page.eval('window.scrollTo(0, 0)'); await page.screenshot(path.join(SHOTS, `${name}-${tag}.png`)); }
  }
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.idle(page);
}

// A file of named columns, through the Import screen: preview, then import.
async function bring(page, type, name) {
  // The heading is there before the answer (0.52): wait for the form itself, or for the way back to it.
  await page.waitFor('document.getElementById("impFile") !== null || document.querySelector(\'[data-act="reset"]\') !== null', { message: 'Import to be drawn' });
  if (await page.eval('document.getElementById("impFile") === null')) await page.click('[data-act="reset"]');
  await page.choose('#impType', type);
  await page.locate('#impFile');
  await page.setFiles('#impFile', [path.join(SAMPLES, name)]);
  await page.waitFor('document.getElementById("impPreview").disabled === false', { message: 'the file to be read' });
  await page.click('#impPreview');
  await page.locate('#impTable');
  await app.idle(page);
  await page.click('[data-act="commit-file"]');
  await app.says('#impRoot .msg.ok', 'Imported');
}

// The server's own answers, asked directly: what the page has to agree with.
const ctx = () => app.standIn.runtime.ctx;
// (Copied through JSON: they are made in the backend's own realm.)
const served = (month = MONTH) => JSON.parse(JSON.stringify(ctx().viewRecurring_({ month }).data));
const waiting = () => JSON.parse(JSON.stringify(ctx().viewAttention_().data));
const transactions = () => ctx().liveRows_(ctx().readTransactions_());

// What the Recurring list shows, row by row: its key, its group (0.99) and badge, whether Confirm and Skip are offered.
const shown = page => page.eval(`[...document.querySelectorAll('#recRoot .row.tap[data-open]')].filter(row => !row.dataset.open.startsWith('all:')).map(row => {
  const item = row.closest('.rec-item'); let head = item; while (head !== null && !head.matches('.grp')) head = head.previousElementSibling;
  return { key: row.dataset.open, group: head?.querySelector('.grp-t').textContent ?? '', badge: row.querySelector('.t .badge')?.textContent ?? '', small: row.querySelector('.amt small')?.textContent ?? '',
    confirm: item.querySelector('[data-confirm]') !== null };
})`);
const rowOf = (rows, key) => rows.find(row => row.key === key);
const figure = (page, label) => page.eval(`[...document.querySelectorAll('#recRoot .rec-figures dt')].find(dt => dt.firstChild.textContent === ${JSON.stringify(label)})?.parentElement.querySelector('dd b')?.textContent ?? ''`);
const bell = page => page.eval(`(() => { const b = document.getElementById('attentionBell'); return b.hidden ? '' : (b.querySelector('b')?.textContent ?? ''); })()`);
const press = (page, selector) => page.click(selector);
const badgeIs = (page, key, label) => page.waitFor(`(document.querySelector('#recRoot [data-open="${key}"] .t .badge')?.textContent ?? '') === ${JSON.stringify(label)}`, { message: `the row to be marked "${label}"` });
const groupIs = (page, key, title) => page.waitFor(`(() => { let head = document.querySelector('#recRoot [data-open="${key}"]')?.closest('.rec-item') ?? null; while (head !== null && !head.matches('.grp')) head = head.previousElementSibling; return head?.querySelector('.grp-t').textContent === ${JSON.stringify(title)}; })()`, { message: `the row to be under "${title}"` });
// Opens a row's menu, in whichever group it is.
const openActs = async (page, key) => { await openGroups(page); if (await page.eval(`document.querySelector('#recRoot [data-open="${key}"]').closest('.rec-item').querySelector('.row-acts:not(.due)') === null`)) await page.click(`#recRoot .row-w:has([data-open="${key}"]) .more-b`); };
// Opens a row unless it is open already.
const openRow = async (page, key) => { if (await page.eval(`document.querySelector('#recRoot [data-open="${key}"]').getAttribute('aria-expanded') !== 'true'`)) await page.click(`#recRoot [data-open="${key}"]`); };

test('after a first import, what was already paid is recorded: no Confirm that would save it twice, and only what really waits needs attention', attempt(() => app, async () => {
  const page = app.page;
  await app.open('accounts');
  await page.click('#accRoot [data-go="import:accounts"]');
  await app.says('#view h1', 'Import accounts');
  await bring(page, 'accounts', '1-accounts.csv');
  await bring(page, 'payees', '2-payees.csv');
  await bring(page, 'recurring', '3-recurring.csv');
  await bring(page, 'transactions', '4-transactions-all-accounts.csv');
  const count = transactions().length;
  assert.ok(count > 50, 'the sample transactions were imported');

  await app.open('recurring');
  await openGroups(page);
  await app.says('#recRoot', 'Rent');
  const server = served();
  const rows = await shown(page);
  // The page shows each occurrence as the server describes it.
  const at = key => server.rows.find(row => row.key === key);
  assert.deepEqual(rows.map(row => row.key), server.groups.flatMap(group => group.rows));
  assert.deepEqual(rows.map(row => [row.key, row.group, row.badge, row.confirm]), server.groups.flatMap(group => group.rows.map(key => [key, group.title, at(key).flag === null ? '' : at(key).flag.label, at(key).confirm !== null])));
  // The rent, the loan, the council tax and the broadband were in the imported transactions: recorded, and nothing to press.
  const recorded = server.rows.filter(row => row.badge !== null && row.badge.label === 'recorded');
  assert.deepEqual(recorded.map(row => row.name), ['Rent', 'Car loan instalment', 'Council tax', 'Broadband']);
  for (const row of recorded) {
    const on = rowOf(rows, row.key);
    assert.deepEqual([on.group, on.badge, on.confirm], ['Done', '', false], row.name);
  }
  // Confirm is offered exactly where nothing was recorded: the two swimming lessons that have passed.
  assert.deepEqual(rows.filter(row => row.confirm).map(row => row.key), server.rows.filter(row => row.confirm !== null).map(row => row.key));
  assert.deepEqual(server.rows.filter(row => row.confirm !== null).map(row => [row.name, row.date]), [['Swimming lesson', '2026-12-05'], ['Swimming lesson', '2026-12-12']]);
  assert.equal(await page.eval(`document.querySelectorAll('#recRoot [data-confirm]').length`), 2);
  // A recorded row, tapped, says how it came to be done and still offers no Confirm.
  const rent = recorded[0];
  await press(page, `#recRoot [data-open="${rent.key}"]`);
  await app.says('#recRoot', 'Recorded on 1 Dec 2026 without Confirm');
  assert.equal((await shown(page)).find(row => row.key === rent.key).confirm, false);
  await look(page, 'Recurring after the import, a recorded row open', 'recurring-1-recorded');
  await press(page, `#recRoot [data-open="${rent.key}"]`);
  // Looking changed nothing.
  assert.equal(transactions().length, count);

  // The bell counts things, not days: the lessons are one item that says how many, and nothing that was paid is in it.
  const list = waiting();
  assert.equal(await bell(page), String(list.count));
  assert.equal(list.count, 2);
  await page.click('#attentionBell');
  await app.says('#attentionBody', 'Swimming lesson \u00a39.50 is not confirmed 6 times');
  const said = await app.text('#attentionBody');
  for (const item of list.items) assert.ok(said.includes(item.text), item.text);
  for (const name of ['Rent', 'Council tax', 'Broadband', 'Car loan', 'Salary', 'TV licence']) assert.equal(said.includes(name), false, `${name} is paid and must not be listed`);
  assert.equal(await page.eval(`document.querySelectorAll('#attentionBody .att-row').length`), list.count);
  await look(page, 'Needs attention after the import', 'recurring-2-attention');
  await page.click('#attentionBody [data-act="close"]');
  // Every item about a recurring transaction leads to a row that Recurring shows with Confirm, or that is still to come.
  for (const item of list.items.filter(entry => entry.section === 'recurring')) {
    const row = served(item.month).rows.find(entry => entry.key === item.open);
    assert.ok(row !== undefined && row.badge?.label !== 'recorded' && row.status !== 'skipped', item.text);
  }
  // Alerts holds the same list.
  await app.open('alerts');
  await app.says('#alertsRoot', 'Swimming lesson');
  await app.says('#view', 'Swimming lesson \u00a39.50 is not confirmed 6 times');
}));

test('Skip leaves one occurrence out of the list, the figures and the bell; Undo and Expect again bring it back', attempt(() => app, async () => {
  const page = app.page;
  await app.open('recurring');
  await app.says('#recRoot', 'Swimming lesson');
  const lesson = served().rows.find(row => row.name === 'Swimming lesson' && row.date === '2026-12-12');
  const skip = `#recRoot [data-act="skip"][data-id="${lesson.id}"][data-date="2026-12-12"]`;
  // Only Confirm stands beside a row without a tap (0.46): Skip is with the rest of what can be done, on the opened row.
  assert.equal(await page.eval(`document.querySelector(${JSON.stringify(skip)}) === null`), true);
  await openActs(page, lesson.key);
  await press(page, skip);
  await app.toast('Skipped Swimming lesson for 12 Dec 2026');
  await page.waitFor(`document.querySelectorAll('#recRoot [data-confirm]').length === 1`, { message: 'the skipped row to lose Confirm' });
  await openGroups(page);
  let on = rowOf(await shown(page), lesson.key);
  assert.deepEqual([on.group, on.badge, on.confirm], ['Done', 'skipped', false]);
  // The sentence about it is with the rest of how the figures are worked out (0.46), and the subtitle counts it.
  await page.waitFor(`(document.querySelector('#recRoot details.how')?.textContent ?? '').includes('1 skipped in December 2026 is left out of the figures.')`, { message: 'the disclosure to say one is skipped' });
  assert.match(await app.text('#view .ph .sub'), /1 skipped/);
  assert.equal(served().rows.find(row => row.key === lesson.key).status, 'skipped');
  // One fewer is waiting, and the sentence says so.
  assert.ok(waiting().items.some(item => item.text.startsWith('Swimming lesson \u00a39.50 is not confirmed 5 times')));
  await look(page, 'Recurring with a skipped occurrence', 'recurring-3-skipped');
  // The toast has gone by now or not: either way the row itself can undo it.
  await openRow(page, lesson.key);
  await app.says('#recRoot', 'Skipped: it is not expected this time');
  await openActs(page, lesson.key);
  await press(page, `#recRoot [data-act="unskip"][data-id="${lesson.id}"]`);
  await app.toast('Swimming lesson is expected again for 12 Dec 2026.');
  await page.waitFor(`document.querySelectorAll('#recRoot [data-confirm]').length === 2`, { message: 'Confirm to come back' });
  assert.equal(served().rows.find(row => row.key === lesson.key).status, 'due');

  // Undo in the toast does the same.
  await openActs(page, lesson.key);
  await press(page, skip);
  await app.toast('Skipped Swimming lesson for 12 Dec 2026');
  await page.waitFor(`document.querySelectorAll('#recRoot [data-confirm]').length === 1`, { message: 'the skipped row to lose Confirm' });
  await page.waitFor(`(() => { const b = document.getElementById('msgAction'); return b !== null && !b.hidden; })()`, { message: 'Undo in the toast' });
  await page.click('#msgAction');
  await app.toast('Swimming lesson is expected again for 12 Dec 2026.');
  await page.waitFor(`document.querySelectorAll('#recRoot [data-confirm]').length === 2`, { message: 'Confirm to come back after Undo' });

  // A commitment that is skipped is taken out of Commitments, and put back when it is expected again.
  const card = served().rows.find(row => row.name === 'Card payment');
  assert.equal(await figure(page, 'Commitments'), '\u00a31,695');
  await openActs(page, card.key);
  await press(page, `#recRoot [data-act="skip"][data-id="${card.id}"]`);
  await app.toast('Skipped Card payment for 20 Dec 2026');
  await badgeIs(page, card.key, 'skipped');
  // (Not simply \u00a3150 less: with no payment to the card expected, what is expected to be spent on the card counts itself.)
  const without = served().figures.find(entry => entry.key === 'commitments');
  assert.equal(await figure(page, 'Commitments'), without.text);
  assert.ok(Number(without.amount) < 1695, 'the skipped payment is out of Commitments');
  assert.equal(waiting().items.some(item => item.text.includes('Card payment')), false, 'a skipped payment is not due');
  assert.equal(await bell(page), String(waiting().count));
  await openActs(page, card.key);
  await press(page, `#recRoot [data-act="unskip"][data-id="${card.id}"]`);
  await app.toast('Card payment is expected again for 20 Dec 2026.');
  await groupIs(page, card.key, 'Later this month');
  assert.equal(await figure(page, 'Commitments'), '\u00a31,695');
  assert.equal(await bell(page), '2');
}));

test('a transaction that may already be the one: Confirm warns in the server\u2019s words, and "It is this one" ties it without saving another', attempt(() => app, async () => {
  const page = app.page;
  const lesson = served().rows.find(row => row.name === 'Swimming lesson' && row.date === '2026-12-12');
  // The lesson was paid, at a different price, and typed in the ordinary way (here: straight to the backend, as another device would).
  const token = ctx().createSession_().token;
  const made = app.standIn.runtime.post({ action: 'create_transaction', token, subcategory_key: lesson.confirm.prefill.subcategory_key, from_account_id: lesson.confirm.prefill.from_account_id,
    from_amount: '12.00', occurred_at: '2026-12-12T10:30', description: 'Swimming, holiday price' });
  assert.equal(made.ok, true, JSON.stringify(made));
  const count = transactions().length;
  // The app is opened again, as on the next visit.
  await page.goto(app.standIn.pageUrl);
  await page.waitFor(`(() => { const lock = document.getElementById('pinOverlay'), view = document.getElementById('view'); return (lock !== null && !lock.classList.contains('hidden')) || (view !== null && !view.classList.contains('hidden') && view.querySelector('h1') !== null); })()`, { message: 'the app to open' });
  if (await page.eval(`!document.getElementById('pinOverlay').classList.contains('hidden')`)) await app.unlock(page);
  await app.open('recurring');
  await app.says('#recRoot', 'Swimming lesson');

  // Still due (the amount differs), and the row says what to look at first.
  await openRow(page, lesson.key);
  await app.says('#recRoot', 'A transaction of \u00a312.00 on 12 Dec 2026 may already be this one. Confirm shows it.');
  await press(page, `#recRoot [data-confirm="${lesson.key}"]`);
  await app.says('#view h1', 'New transaction');
  await app.says('#addPossible', 'A transaction of \u00a312.00 on Sat 12 Dec 2026 is already recorded for Sports on the same account.');
  await app.says('#addIsThis', 'It is this one');
  await look(page, 'Confirm with a transaction that may already be it', 'recurring-4-possible');
  await page.click('#addIsThis');
  await app.toast('Swimming lesson is confirmed for 12 Dec 2026 by the transaction of 12 Dec 2026. Nothing new was saved.');
  // Back on Recurring, the occurrence is done with the amount that was really paid, and nothing was added.
  await page.waitFor(`document.querySelector('[data-section="recurring"][aria-current="page"]') !== null`, { message: 'Recurring to be shown again' });
  await app.settled(page);
  await page.waitFor(`document.querySelector('#recRoot [data-confirm="${lesson.key}"]') === null`, { message: 'the confirmed row to lose Confirm' });
  await openGroups(page);
  const on = rowOf(await shown(page), lesson.key);
  assert.deepEqual([on.group, on.confirm], ['Done', false]);
  assert.equal(transactions().length, count, 'no second transaction was saved');
  assert.equal(String(transactions().find(row => String(row.id) === made.data.id).recurring_id), lesson.id);
  // One fewer lesson is waiting.
  assert.ok(waiting().items.some(item => item.text.startsWith('Swimming lesson \u00a39.50 is not confirmed 5 times')));
  await look(page, 'Recurring after tying the transaction', 'recurring-5-tied');
}));

// Two more that wait, set up on another device; the app is opened again, as on the next visit.
async function waitingToo(page, two) {
  const token = ctx().createSession_().token, lesson = served().rows.find(row => row.name === 'Swimming lesson');
  for (const [name, day] of two) {
    const made = app.standIn.runtime.post({ action: 'create_recurring', token, name, subcategory_key: 'groceries', from_account_id: lesson.confirm?.prefill.from_account_id ?? served().rows.find(row => row.confirm !== null).confirm.prefill.from_account_id, amount: '14', frequency: 'monthly', day_of_month: day, start_on: '2026-12-01', end_on: '' });
    assert.equal(made.ok, true, JSON.stringify(made));
  }
  await page.goto(app.standIn.pageUrl);
  await page.waitFor(`document.getElementById('pinOverlay')?.classList.contains('hidden') === false || document.querySelector('#view h1') !== null`, { message: 'the app to open' });
  if (await page.eval(`!document.getElementById('pinOverlay').classList.contains('hidden')`)) await app.unlock(page);
  await app.open('recurring');
  await app.settled(page);
}

test('Confirm all lists what it would record, records nothing before its yes, and then every one of them once', attempt(() => app, async () => {
  const page = app.page;
  await waitingToo(page, [['Garden club', '3'], ['Window cleaner', '9']]);
  const all = served().confirm_all, count = transactions().length;
  assert.ok(all.items.length >= 2, all.label);
  await app.says('#recAllAsk', all.label);
  // Opened, it is on No; Escape and No both put it away, with the keyboard back on the button that asked.
  for (const away of [() => page.press('Escape'), () => page.click('#recAllNo')]) {
    await page.click('#recAllAsk');
    await page.waitFor(`document.activeElement?.id === 'recAllNo'`, { message: 'the question to take the keyboard' });
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('.rec-all li')].map(li => [li.children[0].textContent, li.children[1].textContent, li.children[2].textContent])`),
      all.items.map(item => [item.name, item.day_text, item.amount_text]));
    await away();
    await page.waitFor(`document.activeElement?.id === 'recAllAsk'`, { message: 'the button to have the keyboard again' });
  }
  assert.equal(transactions().length, count, 'nothing is recorded by asking');
  await page.click('#recAllAsk');
  await page.locate('#recAllYes');
  await look(page, 'the question of Confirm all', 'recurring-6-all');
  // Two presses at once are one.
  await page.eval(`(() => { const yes = document.getElementById('recAllYes'); yes.click(); yes.click(); })()`);
  await app.toast(`Recorded ${all.items.length} transactions.`);
  await page.waitFor(`document.getElementById('recAllYes') === null && document.getElementById('recAllAsk') === null`, { message: 'Confirm all to be gone' });
  await app.settled(page);
  assert.equal(transactions().length, count + all.items.length);
  const now = served();
  for (const item of all.items) assert.equal(now.rows.find(row => row.id === item.id && row.date === item.date).status, 'done', item.name);
  await look(page, 'Recurring after Confirm all', 'recurring-7-all-done');
}));

test('Confirm all: an answer that was lost is said and nothing is recorded twice; a list that changed is said and nothing is recorded', attempt(() => app, async () => {
  const page = app.page;
  const recorded = () => transactions().filter(row => String(row.recurring_id) !== '').map(row => row.recurring_id + String(row.occurred_at).slice(0, 10));
  await waitingToo(page, [['Bin store', '4'], ['Milk round', '10'], ['Plant feed', '5']]);
  // One of them was skipped on another device while the question was open.
  await page.click('#recAllAsk');
  await page.locate('#recAllYes');
  let all = served().confirm_all, count = transactions().length;
  const rule = served().all.items.find(item => item.id === all.items[0].id);
  ctx().skipRecurring_({ id: rule.id, date: all.items[0].date });
  await page.click('#recAllYes');
  await app.says('.rec-all', 'Something changed since this list was shown, so nothing was recorded.');
  assert.equal(transactions().length, count);
  // The list is the new one now. Its answer is lost on the way, though it was recorded.
  await app.settled(page);
  let lose = true;
  app.standIn.serve.chaos = (method, action) => (action === 'confirm_recurring_all' && lose ? (lose = false, 'lost') : null);
  assert.equal(served().confirm_all.items.length, all.items.length - 1);
  all = served().confirm_all;
  await page.click('#recAllYes');
  await page.waitFor(`/check|saved|recorded/i.test(document.getElementById('msgText')?.textContent ?? '') && !document.getElementById('msgBanner').classList.contains('hidden')`, { message: 'the lost answer to be said' });
  await page.waitFor(`document.getElementById('recAllYes') === null`, { message: 'the question to go: nothing is left to ask' });
  app.standIn.serve.chaos = null;
  assert.equal(transactions().length, count + all.items.length);
  assert.equal(new Set(recorded()).size, recorded().length, 'none twice');
}));
