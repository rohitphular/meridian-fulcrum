// The sample files (tests/support/import/, 1 to 5) put into the book in front,
// through the Import screen, in the order the README gives. For a test that
// needs the sample book and is not about importing it: samples-money.e2e.cjs
// does the same steps itself and checks each of them.
'use strict';
const path = require('node:path');
const { sampleBook, SAMPLES } = require('./samples-book.cjs');

// The exchange rates the stand-in's book has, as sampleBook wants them.
function standInRates(app) {
  const [header, ...rows] = app.standIn.runtime.ctx.ratesSheet_().rows;
  const cell = (row, name) => String(row[header.indexOf(name)]);
  return rows.filter(row => cell(row, 'deleted_at') === '').map(row => ({ day: cell(row, 'rate_on').slice(0, 10), currency: cell(row, 'currency_code'), rate: Number(cell(row, 'rate')) }));
}

// Imports the five files into `app` (signed in, on an empty book) and answers
// the book as the files alone say it is (`today` is yyyy-MM-dd).
async function importSamples(app, today) {
  // What two people have to pay back (0.85): no file brings it, so it is typed in at the server, before the import's own reload.
  for (const [person, reason, amount] of [['Priya', 'Train tickets for the long weekend away', '64.20'], ['Tomas', 'Dinner', '31']]) {
    const answer = app.standIn.runtime.post({ action: 'create_owed', person, reason, amount, currency_code: 'GBP', owed_on: '2026-11-14' });
    if (answer.ok !== true) throw new Error('create_owed: ' + answer.error);
  }
  const page = app.page;
  const book = sampleBook({ rates: standInRates(app), today });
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
  const target = book.accounts.find(entry => entry.name === book.statementAccount);
  await choose('statement');
  await page.choose('#impAccount', `${target.name} \u00b7 ${target.type} \u00b7 ${target.currency}`);
  await send('5-bank-statement-current-account.csv');
  await page.locate('[data-act="commit"]');
  await page.click('[data-act="commit"]');
  await app.says('#impRoot', `Imported ${book.statement.filter(line => line.status === 'ready').length} transactions`);
  return book;
}

module.exports = { importSamples, standInRates };
