// Every screen with a keyboard and nothing else (0.50), in a real browser on
// the sample book: Tab from the top reaches every control a screen shows, each
// with a ring that can be seen, and what has the keyboard is never under the
// bar at the top or the phone's dock. Then what closes and where the keyboard
// is afterwards: Export's choices, a message with Undo, the fold of everything
// that recurs, a recurring transaction edited and stopped, and a list put in
// order from its headings.
//
// keyboard.e2e.cjs adds a transaction and closes the layers with keys alone;
// this file is the sweep over all screens. Nothing here relies on timing.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, openGroups, TODAY, PHONE, DESKTOP } = require('./support/harness.cjs');
const { importSamples } = require('./support/samples-import.cjs');

const SECTIONS = ['home', 'alerts', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'insights', 'explore', 'payees', 'beneficiaries', 'projects', 'categories', 'settings'];

let app;
before(async () => {
  app = await start({ seed: 'empty' });
  await app.signIn();
  await importSamples(app, TODAY);
  // The sample files hold no goal: one is put in the sheet, so Goals has a row.
  const runtime = app.standIn.runtime, token = runtime.ctx.createSession_().token;
  const saver = runtime.get({ action: 'view_accounts', token }).data.groups.flatMap(group => group.accounts).find(account => account.name === 'Rainy Day Saver');
  assert.equal(runtime.post({ action: 'create_goal', token, name: 'Holiday', kind: 'save', account_id: saver.id, target_amount: '10000', target_on: '2027-06-30' }).ok, true);
});
after(() => app?.stop());

// What has the keyboard: its name, whether its ring shows, and whether a bar is over it. Marks it as reached. Runs in the page.
function stop() {
  const node = document.activeElement;
  if (node === null || node === document.body) return null;
  const style = getComputedStyle(node), box = node.getBoundingClientRect();
  const name = `${node.tagName.toLowerCase()}${node.id ? '#' + node.id : ''} "${(node.getAttribute('aria-label') || node.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30)}"`;
  node.dataset.reached = '1';
  const dock = document.getElementById('dock').getBoundingClientRect(), top = document.querySelector('.top').getBoundingClientRect();
  const fixed = node.closest('#dock, .top, .side, #msgBanner, dialog, .sheet') !== null;
  // A region about as tall as the room between the bars (a table that scrolls) cannot be clear of both.
  const room = (dock.height > 0 ? dock.top : innerHeight) - (getComputedStyle(document.querySelector('.top')).position === 'sticky' ? top.bottom : 0);
  let under = '';
  if (!fixed && box.height <= room - 40) {
    if (dock.height > 0 && box.bottom > dock.top + 1) under = 'the dock';
    else if (getComputedStyle(document.querySelector('.top')).position === 'sticky' && box.top < top.bottom - 1) under = 'the bar at the top';
    else if (box.bottom > innerHeight + 1 || box.top < -1) under = 'the edge of the window';
  }
  return { name, id: node.id, where: node.closest('#view') !== null ? 'view' : node.closest('.top') !== null ? 'top' : node.closest('.side, #dock') !== null ? 'nav' : 'other',
    ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2 && style.outlineColor !== 'rgba(0, 0, 0, 0)', under };
}

// The controls on screen that Tab did not reach (and clears the marks). Runs in the page.
function unreached() {
  const out = [];
  // (While a sheet is over the page, the page is out of reach, as it should be.)
  for (const node of (document.querySelector('dialog[open]') ?? document).querySelectorAll('button, a[href], select, input, textarea, summary, [role="button"], [tabindex]')) {
    const box = node.getBoundingClientRect();
    const shown = box.width > 0 && box.height > 0 && node.closest('[hidden], [inert]') === null && node.checkVisibility({ visibilityProperty: true });
    if (!shown || node.disabled || node.type === 'hidden' || node.id === 'skipLink' || node.getAttribute('tabindex') === '-1' || node.dataset.reached === '1') continue;
    // One radio button of a group is the group's Tab stop; the arrows reach the others.
    if (node.type === 'radio') continue;
    out.push(`${node.tagName.toLowerCase()}${node.id ? '#' + node.id : ''} "${(node.getAttribute('aria-label') || node.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30)}"`);
  }
  for (const node of document.querySelectorAll('[data-reached]')) delete node.dataset.reached;
  return out;
}

// Tab from the skip link until the keyboard leaves the page: every stop on the way.
async function walk({ shift = false, most = 300 } = {}) {
  const page = app.page;
  const stops = [];
  await page.eval(`window.scrollTo({ top: 0, behavior: 'instant' }); (document.querySelector('dialog[open] [tabindex="-1"]') ?? document.getElementById('skipLink')).focus()`);
  for (let presses = 0; presses < most; presses++) {
    await page.press('Tab', { shift });
    const at = await page.call(stop);
    if (at === null || (stops.length > 0 && at.name === stops[0].name && at.id === stops[0].id && at.id !== '') || at.id === 'skipLink') break;
    stops.push(at);
  }
  return stops;
}

const focused = () => app.page.eval(`(() => { const n = document.activeElement; return n === null || n === document.body ? 'the page' : n.id !== '' ? '#' + n.id : n.tagName.toLowerCase() + [...n.attributes].filter(a => a.name.startsWith('data-')).map(a => '[' + a.name + ']').join(''); })()`);

async function tabTo(selector, { text = null, most = 200 } = {}) {
  const page = app.page;
  for (let presses = 0; presses < most; presses++) {
    await page.press('Tab');
    if (await page.eval(`(() => { const n = document.activeElement; return n !== null && n.matches(${JSON.stringify(selector)}) && (${JSON.stringify(text)} === null || n.textContent.includes(${JSON.stringify(text)})); })()`)) return;
  }
  throw new Error(`Tab never reached ${selector}${text === null ? '' : ` with "${text}"`}: the keyboard is on ${await focused()}`);
}
const fromTop = () => app.page.eval(`document.getElementById('skipLink').focus()`);

test('on a wide window Tab reaches every control of every screen, navigation first, each with a ring, none behind the bar at the top', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.visit(SECTIONS, async (key, section) => {
    const stops = await walk();
    assert.deepEqual(await page.call(unreached), [], `${key}: controls Tab did not reach`);
    assert.deepEqual(stops.filter(at => !at.ring).map(at => at.name), [], `${key}: stops with no ring`);
    assert.deepEqual(stops.filter(at => at.under !== '').map(at => `${at.name} under ${at.under}`), [], `${key}: stops that cannot be seen`);
    // Reading order: the navigation, the bar at the top, then the screen. (A message at the foot of the page comes last.)
    const order = stops.map(at => at.where).filter(where => where !== 'other');
    assert.deepEqual(order, [...order].sort((a, b) => ['nav', 'top', 'view'].indexOf(a) - ['nav', 'top', 'view'].indexOf(b)), `${key}: the order Tab takes`);
    assert.ok(order.includes('view') || section === 'debts', `${key}: Tab goes into the screen`);
    assert.equal(await page.eval(`[...document.querySelectorAll('[tabindex]')].filter(n => Number(n.getAttribute('tabindex')) > 0).length`), 0, `${key}: nothing jumps the queue`);
  });
}));

test('on a phone what has the keyboard is never under the dock or the bar at the top, going down the page and coming back up', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(PHONE.width, 667);
  await app.visit(SECTIONS, async key => {
    const stops = await walk();
    assert.ok(stops.length > (key.startsWith('settings: ') ? 1 : 5), `${key}: Tab moves through the screen`);
    assert.deepEqual(await page.call(unreached), [], `${key}: controls Tab did not reach`);
    assert.deepEqual(stops.filter(at => at.under !== '').map(at => `${at.name} under ${at.under}`), [], `${key} at 375px`);
    assert.deepEqual(stops.filter(at => !at.ring).map(at => at.name), [], `${key}: stops with no ring`);
  });
  // The form of a transaction and of an account: long forms whose last fields and Save are at the foot of the page.
  await app.newTransaction();
  assert.deepEqual((await walk()).filter(at => at.under !== '').map(at => `${at.name} under ${at.under}`), [], 'the form of a transaction');
  await page.press('Escape');
  await app.says('#view h1', 'Transactions');
  await app.settled();
  // Back up the list with Shift+Tab: a row is never left behind the bar at the top.
  await page.eval(`window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }); [...document.querySelectorAll('#view .row.tap')].at(-1).focus()`);
  for (let presses = 0; presses < 20; presses++) {
    await page.press('Tab', { shift: true });
    const at = await page.call(stop);
    assert.equal(at.under, '', `${at.name}, reached with Shift+Tab`);
  }
  await page.eval(`for (const node of document.querySelectorAll('[data-reached]')) delete node.dataset.reached`);
  await app.open('accounts');
  await page.click('#accAdd');
  await page.locate('#aName');
  assert.deepEqual((await walk()).filter(at => at.under !== '').map(at => `${at.name} under ${at.under}`), [], 'the form of an account');
  await page.eval(`for (const node of document.querySelectorAll('[data-reached]')) delete node.dataset.reached`);
  await page.press('Escape');
  await app.idle();
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('Escape gives the keyboard back: from Export to its button on a wide window, from Select to More on a phone, where it is folded away', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('transactions');
  await fromTop();
  await tabTo('.tx-act [data-export]');
  await page.press('Enter');
  await page.locate('#txExport');
  await page.press('Escape');
  await page.waitFor('document.getElementById("txExport") === null', { message: 'Export to close' });
  assert.equal(await page.eval(`document.activeElement.matches('.tx-act [data-export]')`), true, `the keyboard is on ${await focused()}`);

  await page.setViewport(PHONE.width, PHONE.height);
  await app.open('transactions');
  await fromTop();
  await tabTo('.tx-act [data-mode="select"]');
  await page.press('Enter');
  await page.locate('#txSel');
  await page.press('Escape');
  await page.waitFor('document.getElementById("txSel") === null', { message: 'the selection to close' });
  assert.equal(await page.eval(`document.activeElement.matches('.tx-act [data-mode="select"]')`), true, `the keyboard is on ${await focused()}`);
  await page.setViewport(DESKTOP.width, DESKTOP.height);
}));

test('a transaction is deleted with keys alone, and the keyboard is never left on the page itself', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('transactions');
  await fromTop();
  await tabTo('#txRoot .row.tap');
  const title = await page.eval(`document.activeElement.querySelector('.t').textContent`);
  const before = (await app.text('#txRoot')).split(title).length - 1;
  await page.press('Enter');
  await tabTo('#txRoot [data-act="delete"]', { most: 8 });
  await page.press('Enter');
  // The question opens on the safe answer; the other one is a Tab back.
  await page.waitFor(`document.activeElement !== null && document.activeElement.textContent.trim() === 'Keep'`, { message: 'the question to take the keyboard' });
  await page.press('Tab', { shift: true });
  await page.press('Enter');
  await app.toast('Deleted');
  await app.idle();
  assert.notEqual(await focused(), 'the page');
  assert.equal((await app.text('#txRoot')).split(title).length - 1 < before, true, 'the row is gone');
  // Dismiss, with the keyboard on it: the message goes, the keyboard does not fall to the page.
  await page.eval(`document.getElementById('msgClose').focus()`);
  await page.press('Enter');
  await page.waitFor(`document.getElementById('msgBanner').classList.contains('hidden')`, { message: 'the message to go' });
  assert.equal(await focused(), '#view');
}));

test('Recurring with keys alone: the fold of everything stays open on a row, a recurring transaction is edited, and stopped', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('recurring');
  // Another month and back: the screen has been drawn again from a fresh answer.
  await page.click('#monthPrev');
  await app.settled();
  await page.click('#monthNext');
  await app.settled();
  await fromTop();
  await tabTo('#recAll summary');
  await page.press('Enter');
  await page.waitFor('document.getElementById("recAll").open', { message: 'the fold to open' });
  await tabTo('#recAll .row.tap', { text: 'Swimming lesson' });
  await page.press('Enter');
  await page.waitFor(`document.querySelector('#recAll .row.tap[aria-expanded="true"]') !== null`, { message: 'the row to open' });
  await app.idle();
  assert.equal(await page.eval('document.getElementById("recAll").open'), true, 'the fold is still open');
  assert.equal(await page.eval(`document.activeElement.matches('#recAll .row.tap[aria-expanded="true"]')`), true, `the keyboard is on ${await focused()}`);

  // Edit: the form takes the keyboard; Escape gives it back to the row whose menu it was in (0.89).
  if (await page.eval(`document.querySelector('#recAll .row-acts') === null`)) { await tabTo('#recAll .more-b', { most: 2 }); await page.press('Enter'); await page.waitFor(`document.querySelector('#recAll .row-acts') !== null`); }
  await tabTo('#recAll [data-act="edit"]', { most: 4 });
  await page.press('Enter');
  await page.waitFor('document.activeElement?.id === "recName"', { message: 'the form to take the keyboard' });
  assert.equal(await page.eval(`(() => { const r = document.activeElement.getBoundingClientRect(); return r.top >= document.querySelector('.top').getBoundingClientRect().bottom && r.bottom <= innerHeight; })()`), true, 'the field with the keyboard is in sight');
  await page.press('Escape');
  await page.waitFor('document.getElementById("recForm") === null', { message: 'the form to close' });
  assert.equal(await page.eval(`document.activeElement.matches('#recAll .more-b, #recAll .row.tap')`), true, `the keyboard is on ${await focused()}`);

  // A change, saved with Enter from its field.
  await tabTo('#recAll .row.tap', { text: 'Swimming lesson' });
  if (await page.eval(`document.querySelector('#recAll .row-acts') === null`)) { await tabTo('#recAll .more-b', { most: 2 }); await page.press('Enter'); await page.waitFor(`document.querySelector('#recAll .row-acts') !== null`); }
  await tabTo('#recAll [data-act="edit"]', { most: 4 });
  await page.press('Enter');
  await page.waitFor('document.activeElement?.id === "recName"');
  await tabTo('#recAmount', { most: 12 });
  await page.eval('document.activeElement.select()');
  await page.type('10.25');
  await page.press('Enter');
  await page.waitFor('document.getElementById("recForm") === null', { message: 'the save to close the form' });
  await app.idle();
  assert.equal(app.calls('update_recurring').at(-1).body.amount, '10.25');
  assert.notEqual(await focused(), 'the page', 'after the save');
  await app.says('#recAll', '10.25');

  // Stop: the question, Escape leaves the form open, then the answer.
  await fromTop();
  await tabTo('#recAll .row.tap', { text: 'Swimming lesson' });
  if (await page.eval(`document.activeElement.getAttribute('aria-expanded') !== 'true'`)) await page.press('Enter');
  if (await page.eval(`document.querySelector('#recAll .row-acts') === null`)) { await tabTo('#recAll .more-b', { most: 2 }); await page.press('Enter'); await page.waitFor(`document.querySelector('#recAll .row-acts') !== null`); }
  await tabTo('#recAll [data-act="edit"]', { most: 4 });
  await page.press('Enter');
  await page.waitFor('document.activeElement?.id === "recName"');
  await tabTo('#recStop', { most: 30 });
  await page.press('Enter');
  await page.locate('#recStopYes');
  assert.equal(await focused(), '#recStopNo', 'the question takes the keyboard, on the answer that changes nothing');
  await page.press('Escape');
  await page.waitFor('document.getElementById("recStopYes") === null && document.getElementById("recForm") !== null', { message: 'the question to go and the form to stay' });
  assert.equal(await focused(), '#recStop');
  await page.press('Enter');
  await page.locate('#recStopYes');
  await page.press('Tab', { shift: true });
  assert.equal(await focused(), '#recStopYes');
  await page.press('Enter');
  await page.waitFor('document.getElementById("recForm") === null', { message: 'the stop to close the form' });
  await app.idle();
  assert.equal(app.calls('stop_recurring').length, 1);
  assert.notEqual(await focused(), 'the page', 'after the stop');
}));

test('Payees is put in order from its headings with the keyboard, and the heading says which way in words', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('payees');
  await fromTop();
  await tabTo('.rt-sort[data-sort="total"]');
  const said = () => page.eval(`(() => { const b = document.querySelector('.rt-sort[data-sort="total"]'); return [b.getAttribute('aria-pressed'), b.querySelector('.vh')?.textContent ?? '', b.title].join('|'); })()`);
  const first = () => page.eval(`document.querySelector('#payList .row .t').textContent`);
  assert.equal(await said(), 'false||Sort by Spent');
  const before = await first();
  for (const key of ['Enter', ' ']) {
    await page.press(key);
    await app.idle();
    assert.equal(await page.eval(`document.activeElement.matches('.rt-sort[data-sort="total"]')`), true, 'the heading keeps the keyboard');
    assert.equal(await said(), key === 'Enter' ? 'true|, descending|Sort by Spent' : 'true|, ascending|Sort by Spent');
  }
  assert.notEqual(await first(), before, 'the list is in another order');
  // A table of Insights says it on the heading's cell.
  await app.open('insights');
  await fromTop();
  await tabTo('.ins-sort');
  await page.press('Enter');
  await app.idle();
  assert.match(await page.eval(`document.activeElement.closest('th').getAttribute('aria-sort')`), /^(ascending|descending)$/);
}));

test('a debt repayment that is due is confirmed with keys alone, through its form to the save, and the row says it is done', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  // A repayment of the car loan expected on the 10th, five days ago: it waits to be confirmed.
  const runtime = app.standIn.runtime, token = runtime.ctx.createSession_().token;
  const accounts = runtime.get({ action: 'view_accounts', token }).data.groups.flatMap(group => group.accounts);
  const id = name => accounts.find(account => account.name === name).id;
  const made = runtime.post({ action: 'create_recurring', token, name: 'Loan overpayment', subcategory_key: 'debt-repayment', amount: '60', frequency: 'monthly', day_of_month: '10',
    start_on: '2026-12-01', end_on: '', from_account_id: id('Everyday Current'), to_account_id: id('Car Loan') });
  assert.equal(made.ok, true, JSON.stringify(made));
  await app.open('home');
  await app.open('recurring');
  await app.says('#recRoot', 'Loan overpayment');
  await fromTop();
  await tabTo('.rec-item [data-confirm]', { text: null });
  // The first Confirm in the list is the oldest; go on to the one of this row.
  for (let presses = 0; presses < 40 && !(await page.eval(`document.activeElement.closest('.rec-item')?.textContent.includes('Loan overpayment') === true && document.activeElement.matches('[data-confirm]')`)); presses++) await page.press('Tab');
  assert.equal(await page.eval(`document.activeElement.matches('[data-confirm]') && document.activeElement.closest('.rec-item').textContent.includes('Loan overpayment')`), true, `the keyboard is on ${await focused()}`);
  await page.press('Enter');
  await app.says('#view h1', 'New transaction');
  await app.settled();
  // The form is filled in from what was expected, and opens on the amount.
  await page.waitFor('document.activeElement?.id === "addAmount"', { message: 'the amount to take the keyboard' });
  assert.deepEqual(JSON.parse(await page.eval(`JSON.stringify([document.getElementById('addAmount').value, document.getElementById('add_from').selectedOptions[0].textContent.split(' \u00b7 ')[0], document.getElementById('add_to').selectedOptions[0].textContent.split(' \u00b7 ')[0], document.getElementById('addWhen').value.slice(0, 10)])`)),
    ['60.00', 'Everyday Current', 'Car Loan', '2026-12-10']);
  await tabTo('#addSave', { most: 40 });
  await page.press('Enter');
  await app.says('#view h1', 'Recurring');
  await app.settled();
  const sent = app.calls('create_transaction').at(-1).body;
  assert.deepEqual([sent.subcategory_key, sent.from_amount, sent.to_account_id], ['debt-repayment', '60.00', id('Car Loan')]);
  assert.notEqual(await focused(), 'the page', 'after the save');
  await openGroups(page);
  const row = await page.eval(`[...document.querySelectorAll('.rec-item')].find(item => item.textContent.includes('Loan overpayment')).innerText.replace(/\\s+/g, ' ')`);
  assert.match(row, /\u00a360\.00/);
  assert.equal(await page.eval(`[...document.querySelectorAll('.rec-item')].find(item => item.textContent.includes('Loan overpayment')).querySelector('[data-confirm]')`), null, 'nothing is left to confirm on it');
}));

test('a question asked in a row or a form takes the keyboard on the answer that changes nothing: closing a goal, closing an account', attempt(() => app, async () => {
  const page = app.page;
  await page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('goals');
  await fromTop();
  await tabTo('#goalRoot .more-b');
  await page.press('Enter');
  await tabTo('#goalRoot [data-act="close"]', { most: 6 });
  await page.press('Enter');
  await page.waitFor(`document.activeElement?.dataset.act === 'close-no'`, { message: 'the question to take the keyboard' });
  await page.press('Enter');
  await page.waitFor(`document.activeElement?.dataset.act === 'close'`, { message: 'the keyboard to be back on the button that asked' });
  await page.press('Enter');
  await page.waitFor(`document.activeElement?.dataset.act === 'close-no'`);
  await page.press('Escape');
  await page.waitFor(`document.querySelector('#goalRoot [data-act="close-no"]') === null`, { message: 'the question to go' });
  assert.notEqual(await focused(), 'the page', 'after Escape on the question');

  await app.open('accounts');
  await fromTop();
  await tabTo('#view [data-menu]');   // what can be done with it is behind its dots (1.0)
  await page.press('Enter');
  await tabTo('#view [data-act="edit"]', { most: 8 });
  await page.press('Enter');
  await page.locate('#accClose');
  // An account that cannot be closed says why instead; the question is asked of one that can.
  if (await page.eval('document.getElementById("accClose").disabled')) return;
  await tabTo('#accClose', { most: 40 });
  await page.press('Enter');
  await page.waitFor('document.activeElement?.id === "accCloseNo"', { message: 'the question to take the keyboard' });
  await page.press('Escape');
  await page.waitFor('document.getElementById("accCloseNo") === null && document.getElementById("accClose") !== null', { message: 'the question to go and the form to stay' });
  assert.equal(await focused(), '#accClose');
}));
