// The money, walked end to end and added up a second time (0.49).
//
// The sample files are imported through the Import screen, the rupee rate is
// made to differ from month to month, and transactions are added, changed,
// deleted and entered again through the page. After each step every figure the
// screens show (Accounts, Debts, Home, Transactions, Budget, Insights, Goals)
// is compared with the same figure worked out from the rows of the sheet by
// support/sheet-book.cjs, which is written from the rules and uses none of the
// backend's code. A page loaded again with the server's cache emptied has to
// say the same as the page that watched the changes happen.
//
// Nothing expected is written here as a number, and nothing waits on a clock.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, attempt, openGroups, TODAY } = require('./support/harness.cjs');
const { importSamples } = require('./support/samples-import.cjs');
const { readSheets, sheetBook } = require('./support/sheet-book.cjs');
const { insightsScreen } = require('./support/insights-screen.cjs');

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = key => `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
// A figure as a screen writes it, as a number.
const amount = text => Number(String(text).replace(/[^\d.\u2212-]/g, '').replace('\u2212', '-'));
const MONEY = '[+\u2212-]?[\u00a3\u20b9]?[\\d,]+(?:\\.\\d\\d)?';
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const day = (from, days) => new Date(Date.parse(`${from}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

let app;
const { now, show, over } = insightsScreen(() => app);
const model = (display = 'GBP') => sheetBook(readSheets(app.standIn.runtime), { today: TODAY, display });

before(async () => {
  app = await start({ seed: 'empty' });
  await app.signIn();
  await importSamples(app, TODAY);
  // A different rupee rate in each month, so that "the rate of the day" and
  // "today's rate" give different answers and a mix-up would show.
  const rates = app.standIn.runtime.ctx.ratesSheet_();
  const head = rates.rows[0];
  for (const row of rates.rows.slice(1)) {
    const on = String(row[head.indexOf('rate_on')]).slice(0, 10);
    if (row[head.indexOf('currency_code')] === 'INR' && on < TODAY) row[head.indexOf('rate')] = on < '2026-11-01' ? 10000 : on < '2026-12-01' ? 10500 : 11000;
  }
  await app.page.reload();
  await app.settled();
});
after(() => app?.stop());

// Moves the header's month to `key` (yyyy-MM) with its own arrows.
async function showMonth(key) {
  const page = app.page;
  for (let step = 0; step < 36; step++) {
    await app.idle();
    const shown = await page.eval('document.getElementById("monthPick").value');
    if (shown === key) break;
    await page.click(shown > key ? '#monthPrev' : '#monthNext');
    await page.waitFor(`document.getElementById("monthPick").value !== ${JSON.stringify(shown)}`, { message: 'the month to change' });
  }
  await app.settled();
}

async function pick(selector, name) {
  await app.page.locate(selector);
  await app.page.call((sel, wanted) => {
    const node = [...document.querySelectorAll(sel)].find(one => one.getBoundingClientRect().width > 0);
    const option = [...node.options].find(one => one.textContent.trim().startsWith(wanted));
    if (option === undefined) throw new Error(`${sel} does not offer ${wanted}`);
    node.value = option.value;
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }, selector, name);
}
const setValue = (id, value) => app.page.call((name, text) => {
  const node = document.getElementById(name);
  node.value = text;
  node.dispatchEvent(new Event('input', { bubbles: true }));
  node.dispatchEvent(new Event('change', { bubbles: true }));
}, id, value);

// One transaction through the form, as a person fills it in.
async function add({ kind, sub, find, from, to, sum, sum2, when, description }) {
  const page = app.page;
  await app.newTransaction();
  await page.click(`[data-kind="${kind}"]`);
  await app.idle();
  await page.click('#addPick');
  await page.locate('#addPickQ');
  await page.type(find);
  await page.click(`[data-pick="${sub}"]`);
  if (from !== undefined) await pick('#add_from', from);
  if (to !== undefined) await pick('#add_to', to);
  await page.fill('#addAmount', sum);
  if (sum2 !== undefined) await page.fill('#addAmount2', sum2);
  if (when !== undefined) await setValue('addWhen', when);
  await page.fill('#addDescription', description);
  await page.click('#addSave');
  await app.says('#view h1', 'Transactions');
  await app.idle();
}

// Every difference between the money screens and the sheet's rows added up.
async function differences({ months, display = 'GBP' }) {
  const book = model(display);
  const wrong = [];
  const near = (where, text, value, within) => {
    if (text === undefined || text === null) wrong.push(`${where}: not on the screen (the rows come to ${value.toFixed(2)})`);
    else if (Math.abs(amount(text) - value) > within + 1e-6) wrong.push(`${where}: the screen says ${text}, the rows come to ${value.toFixed(2)}`);
  };
  const after_ = (text, label) => (new RegExp(`${escaped(label)} (${MONEY})`).exec(text) ?? [])[1];
  await app.open('home');
  await app.page.waitFor('document.getElementById("monthPick").value !== ""', { message: 'the month to be known' });
  const current = await app.page.eval('document.getElementById("monthPick").value');

  await app.open('accounts');
  await openGroups(app.page);
  let text = await app.text('#view');
  near('Accounts: net worth', after_(text, 'Net worth today'), book.netWorth, 0.5);
  const lists = `${await app.text('#view .acc-strip')} ${await app.text('#view .acc-two > .cols')}`;
  for (const [group, value] of Object.entries(book.groups)) near(`Accounts: ${group}`, after_(lists, group), value, 0.5);
  for (const entry of book.open) {
    const found = new RegExp(`${escaped(entry.name)} (?:(?!\\.\\d\\d).)*?(\u2212?[\u00a3\u20b9][\\d,]+\\.\\d\\d)`).exec(lists);
    near(`Accounts: ${entry.name}`, found?.[1], book.value(entry), 0.005);
  }

  await app.open('debts');
  text = await app.text('#view');
  near('Debts: total owed', after_(text, 'Total owed'), book.owed, 0.5);
  // (To the penny when it is pressed; its row is in whole pounds since 0.99.)
  await openGroups(app.page);
  for (const debt of book.debts) {
    await app.page.click('#debtList .row.tap', debt.name);
    await app.page.waitFor(`document.querySelector('#debtList .row.tap.open')?.textContent.includes(${JSON.stringify(debt.name)}) === true`, { message: debt.name + ' to open' });
    near(`Debts: ${debt.name}`, (new RegExp(`Owed (${MONEY})`).exec(await app.text('#debtList .row-facts')) ?? [])[1], -book.balance(debt), 0.005);
  }
  // (Debts is about no month, so a debt that is open stays open: closed again, for what is compared after this.)
  if (book.debts.length > 0) { await app.page.click('#debtList .row.tap.open'); await app.page.waitFor(`document.querySelector('#debtList .row.tap.open') === null`); }
  near('Debts: cost of debt', after_(text, 'Cost of debt'), book.month(current).costOfDebt, 0.5);

  for (const key of months) {
    const sums = book.month(key);
    await app.open('home');
    await showMonth(key);
    text = (await app.text('#view')).replace(/(Spending|Debt repaid|Invested|Left over) \d+%/g, '');
    for (const [label, value] of [['Income', sums.income], ['Spending', sums.spending], ['Debt repaid', sums.debtRepaid], ['Invested', sums.invested], ['Left over', sums.leftOver], ['Net worth', book.netWorth]]) near(`Home ${key}: ${label}`, after_(text, label), value, 0.5);
    const went = text.slice(text.indexOf('Where it went'));
    for (const [category, value] of sums.byCategory) near(`Home ${key}: ${category}`, after_(went, category), value, 0.5);
    const split = /Of (\S+) spent, (\S+) was essential and (\S+) discretionary/.exec(text);
    if (sums.spending > 0) { near(`Home ${key}: essential`, split?.[2], sums.essential, 0.5); near(`Home ${key}: discretionary`, split?.[3], sums.discretionary, 0.5); }

    await app.open('transactions');
    text = await app.text('#view');
    const head = /(\d+) transactions? \u00b7 in (\S+) \u00b7 out (\S+)/.exec(text);
    if (head === null) wrong.push(`Transactions ${key}: no count and totals in: ${text.slice(0, 80)}`);
    else {
      if (Number(head[1]) !== sums.count) wrong.push(`Transactions ${key}: the screen counts ${head[1]}, the rows ${sums.count}`);
      near(`Transactions ${key}: in`, head[2], sums.income, 0.5);
      near(`Transactions ${key}: out`, head[3], sums.spending, 0.5);
    }

    await app.open('budget');
    await openGroups(app.page);
    text = await app.text('#view');
    // The sum at the top (1.20), and that the list adds up to it.
    const strip = Object.fromEntries(await app.page.eval(`[...document.querySelectorAll('.bud-figures .strip-i')].map(one => [one.querySelector('dt').firstChild.textContent.trim(), one.querySelector('dd b').textContent.trim()])`));
    const all = await app.page.eval(`[...document.querySelectorAll('.bud-list .row.bud.tap')].map(row => [row.querySelector('.t').textContent.trim(), row.querySelector('.rt-c').textContent.trim()])`);
    const added = rows => rows.reduce((total, row) => total + (row[1] === '\u2014' ? 0 : amount(row[1])), 0);
    near(`Budget ${key}: budget`, strip['\u2212 Budget'], added(all.filter(row => row[0] !== 'Debt repayments')), 0.5);
    if (strip['\u2212 Debt repayments'] !== undefined) near(`Budget ${key}: debt repayments`, strip['\u2212 Debt repayments'], added(all.filter(row => row[0] === 'Debt repayments')), 0.5);
    if (strip['= Planned surplus'] !== '\u2014') near(`Budget ${key}: planned surplus`, strip['= Planned surplus'], amount(strip.Income) - amount(strip['\u2212 Budget']) - amount(strip['\u2212 Debt repayments'] ?? '\u00a30'), 2);
    assert.ok(text.includes('Category Budget Spent Left Progress'), 'the columns of Budget');
    // Name, budget, spent, left: read cell by cell, for a bill is written beside the name (1.20).
    const lines = await app.page.eval(`[...document.querySelectorAll('.bud-list .row.bud-sub')].map(row => [row.querySelector('.t').firstChild.textContent.trim(), ...[...row.querySelectorAll('.rt-c.n')].map(cell => cell.textContent.trim())])`);
    for (const [name, value] of sums.bySubcategory) {
      const row = lines.find(one => one[0] === name);
      near(`Budget ${key}: ${name}`, row?.[2], value, 0.005);
      const sub = [...book.categories.values()].find(one => one.subcategory_value === name);
      const target = book.target(sub.subcategory_key, key);
      // Its bills count instead when they are more than the target, or there is none (1.20).
      const bills = book.bills(sub.subcategory_key, key);
      if (target !== null || bills > 0) near(`Budget ${key}: budget of ${name}`, row?.[1], Math.max(target ?? 0, bills), 0.005);
      else if (row !== null && row[1] !== '\u2014') wrong.push(`Budget ${key}: ${name} shows a budget of ${row[1]} and the sheet has no target and no bill`);
    }
    const side = text.slice(text.indexOf('Essential and discretionary'));
    if (sums.spending > 0) { near(`Budget ${key}: essential`, after_(side, 'Essential'), sums.essential, 0.005); near(`Budget ${key}: discretionary`, after_(side, 'Discretionary'), sums.discretionary, 0.005); }
  }
  await showMonth(current);
  return wrong;
}

// What the screens say now, and what they say on a page loaded afresh once the
// server has forgotten every answer and tab it kept.
async function keptAndFresh(sections) {
  const read = async () => { const said = {}; for (const section of sections) { await app.open(section); await openGroups(app.page); said[section] = await app.text('#view'); } return said; };
  const kept = await read();
  const store = app.standIn.runtime.cache.store;
  for (const key of [...store.keys()]) if (key.startsWith('lg:t:') || key.startsWith('lg:q:')) store.delete(key);
  await app.page.reload();
  await app.settled();
  return [kept, await read()];
}

const MONTHS = ['2026-10', '2026-11', '2026-12'];

test('the book as imported, with a rupee rate that changes by month: every money screen is the sheet\u2019s rows added up', attempt(() => app, async () => {
  const book = model();
  // The walk means something only if the day's rate matters: the same rupees are worth different pounds in different months.
  assert.notEqual(book.converted(1000, 'INR', '2026-10-15'), book.converted(1000, 'INR', '2026-12-10'));
  assert.deepEqual(await differences({ months: MONTHS }), []);
}));

test('Home says the sum to the penny when its whole-pound figures do not add up to Left over, and only then', attempt(() => app, async () => {
  const book = model();
  const whole = value => Math.sign(value) * Number(Math.abs(value).toFixed(0));
  let told = 0;
  for (const key of MONTHS) {
    const sums = book.month(key);
    const adds = whole(sums.income) - whole(sums.spending) - whole(sums.debtRepaid) - whole(sums.invested) === whole(sums.leftOver);
    await app.open('home');
    await showMonth(key);
    const text = await app.text('#view');
    const said = /To the penny: (\S+) \u2212 (\S+) \u2212 (\S+) \u2212 (\S+) = (\S+?)\.(?: |$)/.exec(text);
    assert.equal(said !== null, !adds, `${key}: ${text.slice(0, 300)}`);
    if (said === null) continue;
    told++;
    assert.deepEqual(said.slice(1).map(amount), [sums.income, sums.spending, sums.debtRepaid, sums.invested, sums.leftOver].map(value => Number(value.toFixed(2))), key);
  }
  await showMonth(TODAY.slice(0, 7));
  assert.ok(told > 0, 'the sample book has a month whose whole-pound figures are one apart: without it this test proves nothing');
}));

test('a rupee spend, rupee income, pounds moved to rupees, investing, an extra loan repayment, loan interest, a card repayment and an adjustment: every screen agrees again, with and without the cache', attempt(() => app, async () => {
  const before = model().month('2026-12');
  await add({ kind: 'spending', sub: 'groceries', find: 'groc', from: 'Rupee Savings', sum: '2500', when: '2026-12-10T10:00', description: 'Walk rupee shop' });
  await add({ kind: 'income', sub: 'interest-earned', find: 'interest', to: 'Rupee Savings', sum: '1200', when: '2026-11-20T10:00', description: 'Walk rupee interest' });
  await add({ kind: 'transfer', sub: 'move-money', find: 'move', from: 'Everyday Current', to: 'Rupee Savings', sum: '100', sum2: '11750', when: '2026-12-11T10:00', description: 'Walk to rupees' });
  await add({ kind: 'transfer', sub: 'invest', find: 'invest', from: 'Everyday Current', to: 'Index Fund ISA', sum: '75.25', when: '2026-12-11T11:00', description: 'Walk invest' });
  await add({ kind: 'transfer', sub: 'debt-repayment', find: 'repay', from: 'Everyday Current', to: 'Car Loan', sum: '60', when: '2026-12-12T10:00', description: 'Walk extra repayment' });
  await add({ kind: 'spending', sub: 'interest-charged', find: 'interest', from: 'Car Loan', sum: '12.34', when: '2026-12-13T10:00', description: 'Walk loan interest' });
  await add({ kind: 'transfer', sub: 'debt-repayment', find: 'repay', from: 'Everyday Current', to: 'Sample Rewards Card', sum: '90', when: '2026-12-09T10:00', description: 'Walk card repayment' });
  await add({ kind: 'adjustment', sub: 'balance-increase', find: 'increase', to: 'Everyday Current', sum: '3.21', when: '2026-12-14T10:00', description: 'Walk found money' });

  const book = model();
  const sums = book.month('2026-12');
  // The rules the walk is about, in the model's own figures: a card repayment and a transfer are neither spending nor
  // debt repaid; the loan repayment is debt repaid only above the interest added to the loan that month.
  assert.equal(Number((sums.invested - before.invested).toFixed(2)), 75.25);
  assert.equal(Number((sums.debtRepaid - before.debtRepaid).toFixed(2)), Number((60 - 12.34).toFixed(2)));
  assert.equal(Number((sums.spending - before.spending).toFixed(2)), Number((book.converted(2500, 'INR', '2026-12-10') + 12.34).toFixed(2)));
  assert.equal(sums.income, before.income, 'an adjustment and a transfer are not income');
  assert.deepEqual(await differences({ months: MONTHS }), []);

  const [kept, fresh] = await keptAndFresh(['home', 'transactions', 'accounts', 'budget', 'debts', 'owed', 'recurring', 'forecast', 'goals', 'payees']);
  assert.deepEqual(kept, fresh);
}));

test('Insights: every period\u2019s spending, income, left over, essential split, beneficiaries, payees, debt and net worth are the rows of that period added up', attempt(() => app, async () => {
  const book = model();
  const weekday = (new Date(`${TODAY}T00:00:00Z`).getUTCDay() + 6) % 7;   // Monday is 0
  const monthStart = `${TODAY.slice(0, 7)}-01`;
  const first = book.months[0] === undefined ? monthStart : `${[...book.months].sort()[0]}-01`;
  const spans = {
    '7d': [day(TODAY, -6), TODAY],
    last_week: [day(TODAY, -weekday - 7), day(TODAY, -weekday - 1)],
    '30d': [day(TODAY, -29), TODAY],
    last_month: [`${day(monthStart, -1).slice(0, 7)}-01`, day(monthStart, -1)],
    // The records start later than six or twelve months ago, so all three begin with the first month there is.
    '6m': [first, TODAY], '12m': [first, TODAY], year: [first, TODAY],
  };
  const worthOn = on => book.open.reduce((sum, entry) => sum + book.converted(book.balance(entry, on), entry.currency, on) * entry.share, 0);
  const owedOn = on => -book.debts.reduce((sum, entry) => sum + book.converted(book.balance(entry, on), entry.currency, on) * entry.share, 0);
  const wrong = [];
  const near = (where, text, value) => { if (text === undefined || Math.abs(amount(text) - value) > 0.5 + 1e-6) wrong.push(`${where}: the screen says ${text}, the rows come to ${value.toFixed(2)}`); };
  await app.open('insights');
  for (const [span, [from, to]] of Object.entries(spans)) {
    const sums = book.between(from, to);
    await over(span);
    await show('categories');
    let at = await now();
    near(`${span} spent`, at.stats.Spent, sums.spending);
    assert.equal(at.rows.length, sums.byCategory.size, `${span}: the categories listed`);
    for (const row of at.rows) near(`${span} category ${row[0]}`, row[1], sums.byCategory.get(row[0]) ?? 0);
    await show('flow');
    at = await now();
    near(`${span} income`, at.stats.Income, sums.income);
    near(`${span} spending`, at.stats.Spending, sums.spending);
    near(`${span} left over`, at.stats['Left over'], sums.leftOver);
    await show('split');
    at = await now();
    near(`${span} essential`, at.stats.Essential, sums.essential);
    near(`${span} discretionary`, at.stats.Discretionary, sums.discretionary);
    await show('payees');
    at = await now();
    near(`${span} spent with payees`, at.stats.Spent, sums.spending);
    for (const row of at.rows) near(`${span} payee ${row[0]}`, row[1], sums.byPayee.get(row[0] === 'No payee recorded' ? '' : row[0]) ?? 0);
    // By beneficiary (0.54): each person's part of every spending row, so a row split between people is counted once
    // and the people come to the spending; the rows counted for each are the ones they have a part of.
    await show('beneficiaries');
    at = await now();
    near(`${span} spent for beneficiaries`, at.stats.Spent, sums.spending);
    const keyOf = name => [...book.people].find(([, value]) => value === name)?.[0] ?? '';
    const forSomeone = [...sums.people].filter(([, value]) => value > 0.005);
    if (at.rows.length !== forSomeone.length) wrong.push(`${span}: ${at.rows.length} beneficiaries are listed, the rows are for ${forSomeone.length}`);
    for (const row of at.rows) {
      near(`${span} beneficiary ${row[0]}`, row[1], sums.people.get(keyOf(row[0])) ?? 0);
      if (Number(row[3]) !== (sums.peopleRows.get(keyOf(row[0])) ?? 0)) wrong.push(`${span} beneficiary ${row[0]}: the screen counts ${row[3]} transactions, the rows are ${sums.peopleRows.get(keyOf(row[0])) ?? 0}`);
    }
    if (at.rows.length > 0) near(`${span} the beneficiaries\u2019 total`, at.foot[1], sums.spending);
    await show('debt');
    at = await now();
    near(`${span} owed at its end`, at.stats.Owed, owedOn(to));
    near(`${span} debt repaid`, at.stats.Repaid, sums.debtRepaid);
    near(`${span} interest and fees`, at.stats['Interest and fees'], sums.costOfDebt);
    await show('worth');
    at = await now();
    near(`${span} net worth at its end`, at.stats['Net worth'], worthOn(to));
  }
  assert.deepEqual(wrong, []);
}));

test('a transaction changed to another amount and another month: the answer says where it went, and both months add up', attempt(() => app, async () => {
  const page = app.page;
  await app.open('transactions');
  const row = `(() => [...document.querySelectorAll('#txRoot .row.tap')].find(one => one.innerText.includes('Walk rupee shop')))()`;
  await page.waitFor(`${row} !== undefined`, { message: 'the rupee shop to be listed' });
  await page.eval(`${row}.click()`);
  await page.click('#txRoot [data-act="edit"]');
  await app.says('#view h1', 'Edit transaction');
  await app.settled();
  await page.fill('#addAmount', '3100.50');
  await setValue('addWhen', '2026-11-12T09:30');
  await page.click('#addSave');
  await app.toast(`It is now in ${monthName('2026-11')}, so it has left the list of ${monthName('2026-12')}.`);
  await app.says('#view h1', 'Transactions');
  await app.idle();
  assert.equal((await app.text('#txRoot')).includes('Walk rupee shop'), false, 'December no longer lists it');
  await showMonth('2026-11');
  await app.open('transactions');
  assert.ok((await app.text('#txRoot')).includes('Walk rupee shop'), 'November does');
  await showMonth('2026-12');
  // It is converted at November's rate now, not December's.
  const book = model();
  assert.ok(book.month('2026-11').bySubcategory.get('Groceries') > 0);
  assert.deepEqual(await differences({ months: MONTHS }), []);
}));

test('a transaction changed within its month says nothing about moving', attempt(() => app, async () => {
  const page = app.page;
  await app.open('transactions');
  const row = `(() => [...document.querySelectorAll('#txRoot .row.tap')].find(one => one.innerText.includes('Walk found money')))()`;
  await page.waitFor(`${row} !== undefined`, { message: 'the adjustment to be listed' });
  await page.eval(`${row}.click()`);
  await page.click('#txRoot [data-act="edit"]');
  await app.says('#view h1', 'Edit transaction');
  await app.settled();
  await page.fill('#addAmount', '4.56');
  await page.click('#addSave');
  // The answer names the account it changed: the one before this named the rupee account.
  await app.toast('Everyday Current is now');
  const said = await app.text('#msgBanner');
  assert.ok(said.startsWith('Changes saved.') && !said.includes('It is now in'), said);
  await app.says('#view h1', 'Transactions');
  await app.idle();
}));

test('deleted, a transaction is in no figure; entered again, it is in every one', attempt(() => app, async () => {
  const page = app.page;
  const before = model();
  await app.open('transactions');
  const row = `(() => [...document.querySelectorAll('#txRoot .row.tap')].find(one => one.innerText.includes('Walk loan interest')))()`;
  await page.waitFor(`${row} !== undefined`, { message: 'the loan interest to be listed' });
  await page.eval(`${row}.click()`);
  await page.click('#txRoot [data-act="delete"]');
  await page.click('#txRoot [data-act="yes"]');
  await app.toast('Deleted');
  await app.idle();
  const without = model();
  assert.equal(Number((before.month('2026-12').spending - without.month('2026-12').spending).toFixed(2)), 12.34);
  // The interest is no longer taken off what the repayments repaid.
  assert.equal(Number((without.month('2026-12').debtRepaid - before.month('2026-12').debtRepaid).toFixed(2)), 12.34);
  assert.deepEqual(await differences({ months: ['2026-12'] }), []);

  await add({ kind: 'spending', sub: 'interest-charged', find: 'interest', from: 'Car Loan', sum: '12.34', when: '2026-12-13T10:00', description: 'Walk loan interest' });
  await app.idle();
  assert.equal(model().month('2026-12').spending, before.month('2026-12').spending);
  assert.deepEqual(await differences({ months: ['2026-12'] }), []);
}));

test('a goal\u2019s progress is the balance of its account, and moves when money is moved into it', attempt(() => app, async () => {
  const page = app.page;
  const saver = () => { const book = model(); return book.value(book.named('Rainy Day Saver')); };
  const pounds = value => `\u00a3${value.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
  const target = Math.ceil(saver() / 1000) * 1000 + 1000;
  await app.open('goals');
  await page.click('#goalAdd');
  await page.locate('#goalForm');
  await page.fill('#goalName', 'Walk pot');
  await pick('#goalAccount', 'Rainy Day Saver');
  await page.fill('#goal-target_amount', String(target));
  await page.click('#goalSave');
  await app.toast('Saved Walk pot.');
  await app.says('#goalRoot', `${pounds(saver())} of ${pounds(target).replace('.00', '')} saved \u00b7 ${pounds(target - saver())} to go`);
  await add({ kind: 'transfer', sub: 'move-money', find: 'move', from: 'Everyday Current', to: 'Rainy Day Saver', sum: '123.45', description: 'Walk into the pot' });
  await app.open('goals');
  await app.says('#goalRoot', `${pounds(saver())} of ${pounds(target).replace('.00', '')} saved \u00b7 ${pounds(target - saver())} to go`);
  assert.deepEqual(await differences({ months: ['2026-12'] }), []);
}));

test('shown in rupees, every screen is converted the same way: each amount at the rate of its day, balances at today\u2019s', attempt(() => app, async () => {
  const page = app.page;
  const display = async code => {
    await app.openSettings('currency');
    await page.click(`#setPane [data-choose="${code}"]`);
    await app.toast('Saved.');
    await app.idle();
  };
  await display('INR');
  try { assert.deepEqual(await differences({ months: MONTHS, display: 'INR' }), []); }
  finally { await display('GBP'); }
  assert.deepEqual(await differences({ months: ['2026-12'] }), []);
}));

test('a file with nothing in it is said to be empty, and nothing is sent', attempt(() => app, async () => {
  const page = app.page;
  const file = path.join(app.downloads, 'empty.csv');
  fs.writeFileSync(file, '\r\n  \r\n');
  await app.open('settings');
  await page.click('#setNav [data-go]');
  await app.says('#view h1', 'Import');
  await page.choose('#impType', 'transactions');
  await page.locate('#impFile');
  const sent = app.calls('preview_import_file').length;
  await page.setFiles('#impFile', [file]);
  await app.says('#impRoot', 'That file is empty.');
  assert.equal(await page.eval('document.getElementById("impPreview").disabled'), true);
  assert.equal(app.calls('preview_import_file').length, sent);
}));

test('a transaction dated before any exchange rate: the screens say it is left out and send to Settings, and Settings has the button', attempt(() => app, async () => {
  const page = app.page;
  await app.openSettings('rates');
  // Today's rates are there and every date is covered: nothing to fetch, so no button.
  await app.says('#setRoot', 'Latest rates');
  assert.equal(await page.eval('document.getElementById("ratesFetch") === null'), true);

  await app.open('accounts');
  await page.click('#accAdd');
  await page.locate('#accForm');
  await page.fill('#aName', 'Old Rupee Pot');
  await pick('#aSub', 'Savings');
  await page.choose('#aCcy', 'INR');
  await setValue('aFrom', '2024-01-01');
  await page.fill('#aOpen', '1000');
  await page.click('#accSave');
  await app.toast('Account added.');
  await app.idle();
  await add({ kind: 'spending', sub: 'groceries', find: 'groc', from: 'Old Rupee Pot', sum: '500', when: '2024-02-10T10:00', description: 'Walk before any rate' });
  await app.says('#view', 'There is no exchange rate for INR on some of these dates, so those amounts are left out of the totals.');

  // Home says where to go, and its button lands on Settings → Rates (0.53).
  await app.open('home');
  await showMonth('2024-02');
  await app.says('#view .msg.warn', 'Fetch today\u2019s rates in Settings.');
  await page.click('#view .msg.warn button[data-jump="settings:rates"]');
  await page.waitFor(`document.querySelector('#setPane[data-section="rates"]') !== null`, { message: 'Settings to open on Rates' });
  await app.settled();
  await app.says('#setRoot', '1 date with a transaction has no exchange rate, so those amounts are left out of the totals.');
  await page.locate('#ratesFetch');
  await page.click('#ratesFetch');
  // The stand-in has no source of rates to ask: the answer says so, and the button stays for another try.
  await app.toast('The exchange rates for 1 earlier date could not be fetched');
  await app.idle();
  await page.locate('#ratesFetch');
  await app.open('home');
  await showMonth(TODAY.slice(0, 7));
}));
