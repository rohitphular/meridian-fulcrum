// The money of the sample import files, end to end in a real browser against
// the stand-in on an empty book. Files 1 to 5 of tests/support/import/ are imported
// through the Import screen, as import.e2e.cjs does; then every figure the
// screens show (balances, net worth, each month's Income, Spending, Debt
// repaid, Invested and Left over, the totals above Transactions, Insights and
// Debts) is compared with the same figure worked out from the CSV files alone
// (support/samples-book.cjs), which uses none of the backend's code.
//
// Nothing expected is written here as a number: change a sample file and both
// sides move. The screens are read by their words, not by how they are styled.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { start, attempt, openGroups, TODAY } = require('./support/harness.cjs');
const { sampleBook, money, dayWords, SAMPLES } = require('./support/samples-book.cjs');

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = key => `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MONEY = '\u2212?[\u00a3\u20b9]\\d(?:[\\d,]*\\d)?(?:\\.\\d\\d)?';

let app, book, imported = false, statementPreview = '';
before(async () => {
  app = await start({ seed: 'empty' });
  await app.signIn();
  // The exchange rates the book has are an input of the sum: read as they stand in the sheet.
  const [header, ...rows] = app.standIn.runtime.ctx.ratesSheet_().rows;
  const cell = (row, name) => String(row[header.indexOf(name)]);
  const rates = rows.filter(row => cell(row, 'deleted_at') === '').map(row => ({ day: cell(row, 'rate_on').slice(0, 10), currency: cell(row, 'currency_code'), rate: Number(cell(row, 'rate')) }));
  book = sampleBook({ rates, today: TODAY });
});
after(() => app?.stop());

// A total as the screens write one, in whole pounds. A figure half way between
// two pounds could be written either way: none of these may be.
function whole(amount) {
  const pennies = Math.abs(amount * 100) % 100;
  assert.ok(Math.abs(pennies - 50) > 0.001, `${amount} is half way between two pounds, so its rounding proves nothing`);
  return money(amount, 'GBP', 0);
}

// What a part of the page says once it says `words`; what it says after five
// seconds when it never does, for the comparison to fail on with both in view.
async function reads(selector, words) {
  await app.idle();
  try { return await app.page.waitFor(`(() => { const t = (document.querySelector(${JSON.stringify(selector)})?.innerText ?? '').replace(/\\s+/g, ' ').trim(); return t.includes(${JSON.stringify(words)}) ? t : null; })()`, { timeout: 5000, message: `${selector} to say "${words}"` }); }
  catch { return app.text(selector); }
}

// Every amount written straight after `label`, as the screen writes it.
const after_ = (text, label) => [...text.matchAll(new RegExp(`${escaped(label)} (${MONEY})`, 'g'))].map(found => found[1]);

// `label` is followed by `amount` wherever the screen writes a figure after it, and it does so at least once.
function assertFigure(text, label, amount, where) {
  const found = after_(text, label);
  assert.ok(found.length > 0, `${where}: no figure after "${label}" in: ${text}`);
  assert.deepEqual([...new Set(found)], [amount], `${where}: ${label}`);
}

// Moves the header's month to `key` (yyyy-MM) with its own arrows.
async function showMonth(key) {
  const page = app.page;
  const shown = () => page.eval('document.getElementById("monthPick").value');
  for (let step = 0; step < 24; step++) {
    const now = await shown();
    if (now === key) break;
    await app.idle();
    await page.click(now > key ? '#monthPrev' : '#monthNext');
    await page.waitFor(`document.getElementById("monthPick").value !== ${JSON.stringify(now)}`, { message: 'the month to change' });
  }
  assert.equal(await shown(), key);
  await app.settled();
}

function needImport() { assert.equal(imported, true, 'the sample files were not imported (see the first test)'); }

test('the sample files are imported in order, and the statement offers the rows the files say are new and known', attempt(() => app, async () => {
  const page = app.page;
  await app.openSettings('data');
  await page.click('#setImport [data-go]');
  await app.says('#view h1', 'Import');
  const choose = async type => {
    // The heading is there before the answer (0.52): wait for the form itself, or for the way back to it.
    await page.waitFor('document.getElementById("impFile") !== null || document.querySelector(\'[data-act="reset"]\') !== null', { message: 'Import to be drawn' });
    if (await page.eval('document.getElementById("impFile") === null')) await page.click('[data-act="reset"]');
    await page.choose('#impType', type);
    await page.locate('#impFile');
  };
  const send = async name => {
    await page.setFiles('#impFile', [path.join(SAMPLES, name)]);
    await page.waitFor('document.getElementById("impPreview").disabled === false', { message: 'the file to be read' });
    await page.click('#impPreview');
  };
  for (const [type, name, done] of [['accounts', '1-accounts.csv', `Imported ${book.counts.accounts} accounts.`], ['payees', '2-payees.csv', `Imported ${book.counts.payees} payees.`],
    ['recurring', '3-recurring.csv', `Imported ${book.counts.recurring} recurring transactions.`], ['transactions', '4-transactions-all-accounts.csv', `Imported ${book.counts.transactions} transactions.`]]) {
    await choose(type);
    await send(name);
    await page.locate('#impTable');
    await page.click('[data-act="commit-file"]');
    await app.says('#impRoot', done);
  }

  // The bank's statement of one account: which rows are new, and which of those need nothing from a person.
  const target = book.accounts.find(entry => entry.name === book.statementAccount);
  await choose('statement');
  await page.choose('#impAccount', `${target.name} \u00b7 ${target.type} \u00b7 ${target.currency}`);
  await send('5-bank-statement-current-account.csv');
  const count = status => book.statement.filter(line => line.status === status).length;
  const summary = `${book.statement.length} rows in this file for ${target.name}: ${count('ready')} ready to import, ${count('uncategorised')} need a category, ${count('recorded')} already recorded.`;
  statementPreview = await reads('#impRoot', summary);
  assert.ok(statementPreview.includes(summary), `"${summary}" in: ${statementPreview}`);
  // Row by row: a ready row carries its category, a row without one asks for it, a recorded row is marked.
  const occurrences = words => statementPreview.split(words).length - 1;
  for (const line of book.statement) {
    const lead = `${line.description} ${dayWords(line.day)} \u00b7 `;
    const amount = money(line.amount / 100).replace(/^(?!\u2212)/, line.amount > 0 ? '+' : '');
    const same = book.statement.filter(other => other.description === line.description && other.day === line.day && other.amount === line.amount && other.status === line.status).length;
    if (line.status === 'ready') assert.equal(occurrences(`${lead}${line.category} ${amount}`), same, `${lead}${line.category} ${amount} in: ${statementPreview}`);
    else if (line.status === 'uncategorised') assert.equal(occurrences(`${lead}Choose a category to import this row. ${amount}`), same, `${lead}… ${amount} needs a category in: ${statementPreview}`);
    else assert.match(statementPreview, new RegExp(`${escaped(lead)}[^\u00b7]*? ${escaped(amount)} Duplicate`), `${lead}… ${amount} is already recorded`);
  }
  await page.click('[data-act="commit"]');
  await app.says('#impRoot', `Imported ${count('ready')} transactions`);
  imported = true;
}));

test('Accounts: every balance, each group\u2019s total and net worth are what the files add up to', attempt(() => app, async () => {
  needImport();
  await app.open('accounts');
  const text = await reads('#view', `Net worth today ${whole(book.netWorth)}`);
  assertFigure(text, 'Net worth today', whole(book.netWorth), 'Accounts');
  // The strip and the groups' cards: all of the screen but the small cards beside the groups (0.48).
  const main = (await app.text('#view .acc-strip')) + ' ' + (await app.text('#view .acc-two > .cols'));
  for (const [group, total] of Object.entries(book.groups)) assertFigure(main, group, whole(total), 'Accounts');
  // The small cards say the same totals to the penny: what is owned by group, and what is owed against it.
  const side = await app.text('#view .acc-side');
  for (const [group, total] of Object.entries(book.groups)) {
    if (total > 0) assertFigure(side, group, money(total, 'GBP'), 'Accounts, beside the groups');
    else assertFigure(side, 'Against what you own', money(-total, 'GBP'), 'Accounts, beside the groups');
  }
  for (const entry of book.accounts) {
    // The first amount after the account's name is its balance, in its own currency.
    const found = new RegExp(`${escaped(entry.name)} [^\u00a3\u20b9\u2212]*?(${MONEY})(?: (${MONEY}) (in GBP|yours))?`).exec(text);
    assert.ok(found !== null, `${entry.name} in: ${text}`);
    assert.equal(found[1], money(entry.pence / 100, entry.currency), `${entry.name}, balance`);
    // Another currency, or a share: what it comes to for its owner, in pounds.
    if (entry.currency !== 'GBP' || entry.share !== 1) {
      assert.equal(found[2], whole(book.worthOf(entry)), `${entry.name}, in pounds for its owner`);
      assert.equal(found[3], entry.currency !== 'GBP' ? 'in GBP' : 'yours');
    } else assert.equal(found[2], undefined, `${entry.name} has a second figure`);
  }
}));

test('Home: each month\u2019s Income, Spending, Debt repaid, Invested and Left over, with repayments and interest counted once', attempt(() => app, async () => {
  needImport();
  await app.open('home');
  try {
    for (const key of book.months) {
      const sum = book.month(key);
      await showMonth(key);
      const where = `Home, ${monthName(key)}`;
      const text = await reads('#view', `${monthName(key)} `);
      assert.ok(text.includes(monthName(key)), `${where} is not on screen: ${text}`);
      assertFigure(text, 'Income', whole(sum.income), where);
      assertFigure(text, 'Spending', whole(sum.spending), where);
      assertFigure(text, 'Debt repaid', whole(sum.debtRepaid), where);
      assertFigure(text, 'Invested', whole(sum.invested), where);
      assertFigure(text, 'Left over', whole(sum.leftOver), where);
      assertFigure(text, 'Net worth', whole(book.netWorth), where);
      // The two sentences that say what was counted once.
      if (sum.cardPaid > 0) assert.ok(text.includes(`${whole(sum.cardPaid)} paid to credit card accounts is not counted here`), `${where}, card repayments: ${text}`);
      else assert.ok(!text.includes('is not counted here'), `${where}: no card was repaid, and it says one was: ${text}`);
      // (Since review round 5 the second is behind "How this is worked out" under the tiles: it is opened, then read.)
      const how = await app.page.eval(`(() => { const d = document.querySelector('#homeRoot details.home-how'); if (d === null) return ''; d.open = true; return d.innerText.replace(/\\s+/g, ' ').trim(); })()`);
      if (sum.costRepaid > 0) assert.ok(how.includes(`${whole(sum.costRepaid)} of the repayments paid interest and fees that were added to the debt`), `${where}, interest repaid: ${how} | ${text}`);
      else assert.ok(!how.includes('of the repayments paid interest') && !text.includes('of the repayments paid interest'), `${where}: no interest was repaid, and it says some was: ${how} | ${text}`);
    }
  } finally { await showMonth(TODAY.slice(0, 7)).catch(() => {}); }
}));

test('Transactions: each month\u2019s count, money in and money out above the list', attempt(() => app, async () => {
  needImport();
  await app.open('transactions');
  try {
    for (const key of book.months) {
      const sum = book.month(key);
      await showMonth(key);
      const expected = `${sum.count} transactions \u00b7 in ${whole(sum.income)} \u00b7 out ${whole(sum.spending)}`;
      const text = await reads('#view', expected);
      assert.equal((/\d+ transactions? \u00b7 in \S+ \u00b7 out \S+/.exec(text) ?? [text])[0], expected, `Transactions, ${monthName(key)}`);
    }
  } finally { await showMonth(TODAY.slice(0, 7)).catch(() => {}); }
}));

test('Insights and Debts: the months together, net worth and what is owed', attempt(() => app, async () => {
  needImport();
  const sums = book.months.map(key => book.month(key));
  const total = name => sums.reduce((sum, month) => sum + month[name], 0);
  // Insights shows one insight at a time (0.45): each is chosen in the dropdown and read by its words.
  // (tests/e2e/insights.e2e.cjs goes through every one of them, row by row.)
  await app.open('insights');
  const insight = async (label, words) => {
    if (await app.page.eval(`document.querySelector('#insView').selectedOptions[0].textContent.trim() !== ${JSON.stringify(label)}`)) await app.page.choose('#insView', label);
    await app.page.waitFor(`document.querySelector('#insView')?.selectedOptions[0].textContent.trim() === ${JSON.stringify(label)} && document.querySelector('#insChart svg') !== null`, { message: label + ' to be drawn' });
    return reads('#view', words);
  };
  const flow = await insight('Income and spending over time', `${whole(total('income'))} came in and ${whole(total('spending'))} was spent.`);
  assert.ok(flow.includes(`over ${book.months.length} months: ${whole(total('income'))} came in and ${whole(total('spending'))} was spent.`), `Insights, the months together: ${flow}`);
  // (The strip alone: in the chart's own words "Left over" is a name in the legend, with the axis after it.)
  assertFigure(await app.text('.ins-strip'), 'Left over', whole(total('leftOver')), 'Insights');
  const notes = await app.page.eval(`document.querySelector('#view .ph .how').textContent`);   // behind the "i" (1.1)
  assert.ok(notes.includes(`${whole(total('cardPaid'))} paid to credit card accounts is not taken off Left over`), `Insights, card repayments: ${notes}`);
  for (const [index, key] of book.months.entries()) {
    const name = `${monthName(key).slice(0, 3)} ${key.slice(0, 4)}`;
    const line = `${name} ${whole(sums[index].income)} ${whole(sums[index].spending)} ${whole(sums[index].leftOver)}`;
    assert.equal((new RegExp(`${name} ${MONEY} ${MONEY} ${MONEY}`).exec(flow) ?? [flow])[0], line, `Insights, ${monthName(key)}`);
  }
  const worth = await insight('Net worth over time', 'Net worth');
  assertFigure(await app.text('.ins-strip'), 'Net worth', whole(book.netWorth), 'Insights');
  assertFigure(await app.text('.ins-strip'), 'Owed', whole(book.owed), 'Insights');
  assert.ok(worth.includes(`to ${whole(book.netWorth)}.`), `Insights, net worth: ${worth}`);
  const debt = await insight('Debt', 'You owe');
  assertFigure(debt, 'You owe', whole(book.owed), 'Insights');
  assertFigure(await app.text('.ins-strip'), 'Owed', whole(book.owed), 'Insights');
  await insight('Spending by category', 'spent over');

  await app.open('debts');
  await openGroups(app.page);
  const debts = await reads('#view', `Total owed ${whole(book.owed)}`);
  assertFigure(debts, 'Total owed', whole(book.owed), 'Debts');
  for (const entry of book.accounts.filter(account => account.group === 'Liabilities')) {
    await app.page.click('#debtList .row.tap', entry.name);
    await reads('#debtList', `Owed ${money(-entry.pence / 100, entry.currency)}`);
  }
}));
