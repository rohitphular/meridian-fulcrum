// Insights (0.45), the money: on the sample book (the five files of
// tests/support/import/, put in through the Import screen) every figure of every
// insight is compared with the same figure worked out from the CSV files alone
// (support/samples-book.cjs, none of the backend's code).
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, attempt, TODAY, DESKTOP } = require('./support/harness.cjs');
const { importSamples } = require('./support/samples-import.cjs');
const { short, amount, assertMoney, sum, by, insightsScreen } = require('./support/insights-screen.cjs');

let app, book;
before(async () => {
  app = await start({ seed: 'empty' });
  await app.signIn();
  book = await importSamples(app, TODAY);
  await app.page.setViewport(DESKTOP.width, DESKTOP.height);
  await app.open('insights');
});
after(() => app?.stop());
const { now, show, over, top, opened, markAt } = insightsScreen(() => app);

test('Spending by category: every category, subcategory and transaction is the sample files\u2019 own money', attempt(() => app, async () => {
  const page = app.page;
  await show('categories');
  await over('6m');
  const spent = book.spent();
  const groups = [...by(spent, 'group')].sort((a, b) => b[1] - a[1]);
  const at = await now();
  assertMoney(at.stats.Spent, sum(spent.map(row => row.amount)), 'Spent');
  assert.equal(at.stats.Categories, String(groups.length));
  assert.deepEqual(at.rows.map(row => row[0]), groups.map(group => group[0]), 'the categories, largest first');
  for (const [i, [name, total]] of groups.entries()) {
    assertMoney(at.rows[i][1], total, name);
    assert.equal(at.rows[i][3], String(spent.filter(row => row.group === name).length), name + ': how many transactions');
  }
  assertMoney(at.foot[1], sum(spent.map(row => row.amount)), 'Total');
  assert.equal(at.foot[3], String(spent.length));
  assert.ok(at.finding.includes(`most of it on ${groups[0][0]}`) && at.finding.startsWith(at.stats.Spent + ' spent over 3 months'), at.finding);
  assert.deepEqual(at.marks.map(mark => mark.key.length > 0 && mark.drill.startsWith('categories/')), groups.map(() => true));
  // Into Food: its subcategories; into the largest of them: its transactions, the newest first.
  await page.click('#insTable .ins-open', 'Food');
  await opened(2);
  const food = await now();
  const subs = [...by(spent.filter(row => row.group === 'Food'), 'category')].sort((a, b) => b[1] - a[1]);
  assert.deepEqual(food.crumbs, ['Spending by category', 'Food']);
  assert.deepEqual(food.rows.map(row => row[0]), subs.map(sub => sub[0]));
  for (const [i, [name, total]] of subs.entries()) assertMoney(food.rows[i][1], total, 'Food, ' + name);
  assertMoney(food.stats.Spent, sum(subs.map(sub => sub[1])), 'Food');
  await page.click('#insTable .ins-open', subs[0][0]);
  await opened(3);
  const leaf = await now();
  const listed = spent.filter(row => row.group === 'Food' && row.category === subs[0][0]).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  assert.deepEqual(leaf.crumbs, ['Spending by category', 'Food', subs[0][0]]);
  assert.equal(leaf.rows.length, listed.length);
  assert.equal(leaf.stats.Transactions, String(listed.length));
  assertMoney(leaf.stats.Spent, sum(listed.map(row => row.amount)), subs[0][0]);
  // To the penny, each on its own row.
  assert.deepEqual(leaf.rows.map(row => amount(row[3])).sort((a, b) => a - b), listed.map(row => Math.round(row.amount * 100) / 100).sort((a, b) => a - b));
  assert.deepEqual(leaf.rows.map(row => row[1].split(' \u00b7 ')[0]).sort(), listed.map(row => row.payee).sort());
  // One column per month, adding up to the same.
  assert.equal(leaf.kind, 'xy');
  assert.equal(leaf.marks.length, book.months.length);
  await top();
  assert.deepEqual((await now()).crumbs, []);
}));

test('Income and spending over time: each month\u2019s income, spending and what was left; a month opens what was spent in it', attempt(() => app, async () => {
  const page = app.page;
  await show('flow');
  await over('6m');
  const at = await now();
  const sums = book.months.map(key => book.month(key));
  const total = name => sum(sums.map(month => month[name]));
  assert.deepEqual(at.rows.map(row => row[0]), book.months.map(short));
  for (const [i, month] of sums.entries()) {
    assertMoney(at.rows[i][1], month.income, short(book.months[i]) + ' income');
    assertMoney(at.rows[i][2], month.spending, short(book.months[i]) + ' spending');
    assertMoney(at.rows[i][3], month.leftOver, short(book.months[i]) + ' left over');
  }
  assertMoney(at.stats.Income, total('income'), 'Income');
  assertMoney(at.stats.Spending, total('spending'), 'Spending');
  assertMoney(at.stats['Left over'], total('leftOver'), 'Left over');
  assert.equal(at.stats['Savings rate'], Math.round((total('income') - total('spending')) / total('income') * 100) + '%');
  assert.deepEqual(at.foot.slice(1, 4).map(amount), [at.stats.Income, at.stats.Spending, at.stats['Left over']].map(amount));
  assert.ok(at.notes.some(note => note.includes('paid to credit card accounts is not taken off Left over')) && amount(at.notes.find(note => note.includes('paid to credit card')).split(' ')[0]) === Math.round(total('cardPaid')), at.notes.join(' / '));
  // The chart says the same in words, mark by mark, and names its three series.
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.ch-series li')].map(li => li.textContent.trim())`), ['Income', 'Spending', 'Left over']);
  for (const [i, mark] of at.marks.entries()) assert.ok(mark.label.includes(`Income ${at.rows[i][1]}, Spending ${at.rows[i][2]}, Left over ${at.rows[i][3]}`), mark.label);
  // A click on November's column: what was spent that month, by category.
  const november = book.months.find(key => key.endsWith('-11'));
  const where = await markAt(november);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: where.x, y: where.y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
  await opened(2);
  const month = await now();
  const inMonth = book.spent(november + '-01', november + '-31');
  const groups = [...by(inMonth, 'group')].sort((a, b) => b[1] - a[1]);
  assert.deepEqual(month.crumbs, ['Income and spending over time', short(november)]);
  assert.deepEqual(month.rows.map(row => row[0]), groups.map(group => group[0]));
  for (const [i, [name, value]] of groups.entries()) assertMoney(month.rows[i][1], value, `${short(november)}, ${name}`);
  assertMoney(month.stats.Spent, book.month(november).spending, short(november));
  await top();
}));

test('Where the money went, Top payees, Net worth and Debt say the sample files\u2019 own money', attempt(() => app, async () => {
  const page = app.page;
  await over('6m');
  const spent = book.spent(), all = sum(spent.map(row => row.amount));
  // Essential and discretionary are two parts of the same spending, and so is who it was for.
  await show('split');
  const split = await now();
  assert.deepEqual(split.tabs, [['Essential or not', 'true'], ['Who it was for', 'false']]);
  assertMoney(split.stats.Spent, all, 'Spent');
  assert.ok(Math.abs(amount(split.stats.Essential) + amount(split.stats.Discretionary) - amount(split.stats.Spent)) <= 1, JSON.stringify(split.stats));
  assert.deepEqual(split.rows.map(row => row[0]), ['Essential', 'Discretionary']);
  assert.equal(await page.eval(`document.querySelector('.ch-mid-t').textContent`), split.stats.Spent);
  await page.click('.ins-tabs button', 'Who it was for');
  await page.waitFor(`document.querySelector('.ins-tabs [aria-pressed="true"]').textContent.trim() === 'Who it was for' && document.querySelector('#insChart svg') !== null`, { message: 'who it was for' });
  const who = await now();
  assertMoney(who.stats.Spent, all, 'Spent, by person');
  assert.ok(Math.abs(sum(who.rows.map(row => amount(row[1]))) - all) <= who.rows.length, 'the people add up to the spending');
  assert.ok(who.rows.length >= 1 && who.kind === 'donut');
  await page.click('.ins-tabs button', 'Essential or not');
  await page.waitFor(`document.querySelector('.ins-tabs [aria-pressed="true"]').textContent.trim() === 'Essential or not'`, { message: 'the first tab again' });

  // Payees: largest first; what had no payee is one row that says so.
  await show('payees');
  const payees = await now();
  const perPayee = [...by(spent.map(row => ({ ...row, payee: row.payee === '' ? 'No payee recorded' : row.payee })), 'payee')].sort((a, b) => b[1] - a[1]);
  assertMoney(payees.stats.Spent, all, 'Payees, spent');
  assert.equal(payees.rows.length, perPayee.length);
  const said = new Map(payees.rows.map(row => [row[0], row[1]]));
  for (const [name, value] of perPayee) assertMoney(said.get(name), value, 'Payee ' + name);
  assert.equal(payees.rows[0][0], perPayee[0][0]);
  assert.deepEqual(payees.rows.map(row => amount(row[1])), payees.rows.map(row => amount(row[1])).sort((a, b) => b - a), 'largest first');
  await page.click('#insTable .ins-open', perPayee[0][0]);
  await opened(2);
  const one = await now();
  assert.equal(one.rows.length, spent.filter(row => row.payee === perPayee[0][0]).length);
  assertMoney(one.stats.Spent, perPayee[0][1], perPayee[0][0]);
  await top();

  // Net worth today, what is owned and what is owed.
  await show('worth');
  const worth = await now();
  assertMoney(worth.stats['Net worth'], book.netWorth, 'Net worth');
  assertMoney(worth.stats.Owed, book.owed, 'Owed');
  assertMoney(worth.stats.Owned, book.netWorth + book.owed, 'Owned');
  assertMoney(worth.rows.at(-1)[1], book.netWorth, 'Net worth, the last month');
  assert.deepEqual(worth.rows.map(row => row[0]), book.months.map(short));
  assert.ok(worth.finding.endsWith(`to ${worth.stats['Net worth']}.`), worth.finding);
  await page.click('.ins-tabs button', 'By kind of account');
  await page.waitFor(`document.querySelector('.ins-tabs [aria-pressed="true"]').textContent.trim() === 'By kind of account' && document.querySelectorAll('.ch-series li').length > 1`, { message: 'by kind of account' });
  const kinds = await now();
  const groupsNow = Object.entries(book.groups);
  assert.deepEqual(kinds.head.slice(1, -1).map(cell => cell[0]).sort(), groupsNow.map(group => group[0]).sort());
  for (const [name, value] of groupsNow) assertMoney(kinds.rows.at(-1)[kinds.head.findIndex(cell => cell[0] === name)], value, name + ' today');
  await page.click('.ins-tabs button', 'Net worth');
  await page.waitFor(`document.querySelector('.ins-tabs [aria-pressed="true"]').textContent.trim() === 'Net worth'`, { message: 'the first tab again' });

  // Debt: what is owed today, what was paid off it, and what it cost (which is in Spending, once).
  await show('debt');
  const debt = await now();
  const sums = book.months.map(key => book.month(key));
  assertMoney(debt.stats.Owed, book.owed, 'Debt owed');
  assertMoney(debt.stats.Repaid, sum(sums.map(month => month.debtRepaid)), 'Debt repaid');
  assertMoney(debt.stats['Interest and fees'], sum(spent.filter(row => row.group === 'Cost of debt').map(row => row.amount)), 'Interest and fees');
  assert.ok(debt.finding.startsWith(`You owe ${debt.stats.Owed}`), debt.finding);
  for (const [i, month] of sums.entries()) assertMoney(debt.rows[i][2], month.debtRepaid, short(book.months[i]) + ' repaid');
  assert.ok(debt.notes.some(note => note.startsWith('Each pound is counted once.')));
  await show('categories');
}));

test('What changed: last month against the month before, category by category', attempt(() => app, async () => {
  await show('changes');
  await over('last_month');
  const at = await now();
  const month = TODAY.slice(0, 5) + String(Number(TODAY.slice(5, 7)) - 1).padStart(2, '0'), before = month.slice(0, 5) + String(Number(month.slice(5, 7)) - 1).padStart(2, '0');
  const nowSpent = by(book.spent(month + '-01', month + '-31'), 'group'), thenSpent = by(book.spent(before + '-01', before + '-31'), 'group');
  assertMoney(at.stats['This period'], sum([...nowSpent.values()]), 'This period');
  assertMoney(at.stats.Before, sum([...thenSpent.values()]), 'Before');
  assert.ok(Math.abs(amount(at.stats.Difference) - (sum([...nowSpent.values()]) - sum([...thenSpent.values()]))) <= 1, at.stats.Difference);
  assert.equal(at.kind, 'hbar');
  for (const row of at.rows) {
    assertMoney(row[1], nowSpent.get(row[0]) ?? 0, row[0] + ', this period');
    assertMoney(row[2], thenSpent.get(row[0]) ?? 0, row[0] + ', before');
  }
  assert.equal(at.rows.length, new Set([...nowSpent.keys(), ...thenSpent.keys()]).size);
  // The chart has only what moved; what rose is first and what fell is last.
  const moved = at.rows.filter(row => row[3] !== 'No change');
  assert.equal(at.marks.length, moved.length);
  assert.ok(amount(at.rows[0][3]) > 0 && amount(at.rows.at(-1)[3]) < 0, 'what rose first, what fell last');
  assert.ok(at.finding.startsWith('You spent ') && at.finding.includes(at.stats['This period']) && at.finding.includes(at.stats.Before), at.finding);
  await over('6m');
  await show('categories');
}));
