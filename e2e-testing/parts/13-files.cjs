// Files: every kind of import and its second time, and exports. A computer's work: a phone offers neither.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const BOOK = 'transactions: saving one and starting the next keeps the form open';
const LAST = 'payees: a used one is retired, and another takes the place of one with transactions';

module.exports = (steps, me) => {
  const { app, page } = me;

  // Previews a file of `kind` and answers what the preview says.
  const preview = async (kind, name, lines, account) => {
    const file = path.join(app.downloads, name);
    fs.writeFileSync(file, `${lines.join('\r\n')}\r\n`);
    await me.open('settings');
    await page.click('#setNav [data-go]');
    await me.quiet();
    if (!await me.has('#impFile')) await me.send('[data-act="reset"]');
    await me.pick('#impType', kind);
    await me.quiet();
    if (account !== undefined) await me.pick('#impAccount', account);
    await page.setFiles('#impFile', [file]);
    await page.waitFor('document.getElementById("impPreview").disabled === false', { message: 'the file to be read' });
    await me.send('#impPreview');
    return me.text('#impRoot');
  };
  const bring = async (kind, name, lines, count) => {
    const seen = await preview(kind, name, lines);
    assert.ok(seen.includes(`${count} row${count === 1 ? '' : 's'} in this file: ${count} OK`), `${name}: ${seen.slice(0, 700)}`);
    await me.look(`import ${name}`);
    await page.click('[data-act="commit-file"]');
    await me.says('#impRoot .msg.ok', `${count}`);
    const again = await preview(kind, name, lines);
    assert.match(again, new RegExp(`${count} already there`), `${name}, a second time: ${again.slice(0, 700)}`);
    assert.equal(await page.eval(`[...document.querySelectorAll('[data-act="commit-file"]')].every(b => b.disabled)`), true, `${name}: the second time there is nothing to import`);
  };

  steps.add('imports: each of the seven files goes in once, and a second time adds nothing', { needs: [BOOK, LAST], only: 'desktop' }, async () => {
    const day = d => me.day(1, d);
    await bring('1. Projects', 'projects.csv', ['Name,Type,Starts on,Ends on,Notes', `Test File Trip,Trip,${day(1)},,From a file`], 1);
    await bring('2. Beneficiaries', 'beneficiaries.csv', ['Name,Relationship', 'Test Cousin,Friend'], 1);
    await bring('3. Accounts', 'accounts.csv', ['Name,Institution,Type,Group,Currency,Tracking from,Opening balance', `Test File Account,Test Bank,Current,Cash & Bank,GBP,${me.day(2, 1)},100.00`], 1);
    await bring('4. Payees', 'payees.csv', ['Name,Type', 'Test File Shop,Merchant'], 1);
    await bring('5. Recurring', 'recurring.csv', ['Name,Type,Category group,Category,Account,Other account,Amount,Frequency,Day of month,Weekday,Month,Starts on,Ends on,Payee,Notes', `Test File Bill,Spending,Bills,Internet,Test File Account,,9.00,Every month,5,,,${day(1)},,Test File Shop,`], 1);
    await bring('6. Transactions', 'transactions.csv', ['Date,Account,Type,Category group,Category,Payee,Description,Amount,For,Other account,Other amount', `${day(8)},Test File Account,Spending,Food,Groceries,Test File Shop,Release test file one,-12.50,,,`, `${day(9)},Test File Account,Spending,Food,Groceries,Test File Shop,Release test file two,-7.50,,,`], 2);
    await bring('7. Budget', 'budget.csv', ['Month,Category group,Category,Amount', `${me.month(0)},Bills,Internet,9`], 1);
    // 100 - 12.50 - 7.50
    await me.open('accounts');
    await me.shows('#accRoot', ['Test File Account', '\u00a380.00']);
    await me.open('home');
    await me.showMonth(1);
    await me.shows('#view', ['Spending \u00a31,050']);
  });

  steps.add('imports: a bank statement, matched to what is there, and a file with mistakes', { needs: ['imports: each of the seven files goes in once, and a second time adds nothing'], only: 'desktop' }, async () => {
    const uk = d => me.day(1, d).split('-').reverse().join('/');
    const statement = ['Date,Description,Amount', `${uk(8)},TEST FILE SHOP,-12.50`, `${uk(10)},TEST BOOKSHOP,-5.00`];
    const seen = await preview('Bank statement', 'statement.csv', statement, 'Test File Account');
    assert.match(seen, /1 already recorded/, seen.slice(0, 700));
    await me.look('import statement');
    await page.click('#impRoot [data-open="1"]');
    await me.pick('#imp1Cat', 'Books');
    await me.send('#impRoot [data-act="commit"]');
    await me.says('#impRoot .msg.ok', '1');
    const wrong = await preview('6. Transactions', 'mistakes.csv', ['Date,Account,Type,Category group,Category,Payee,Description,Amount,For,Other account,Other amount', `${me.day(1, 8)},No Such Account,Spending,Food,Groceries,,Release test mistake,-1.00,,,`]);
    assert.match(wrong, /No Such Account/);
    assert.equal(await page.eval(`[...document.querySelectorAll('[data-act="commit-file"]')].every(b => b.disabled)`), true, 'a file with only mistakes cannot be imported');
    await me.look('import, a mistake');
    await me.send('[data-act="reset"]');
    // 80 - 5
    await me.open('accounts');
    await me.shows('#accRoot', ['\u00a375.00']);
    me.kept.file = 75;
  });

  steps.add('exports: a month\u2019s list, and everything', { needs: ['imports: a bank statement, matched to what is there, and a file with mistakes'], only: 'desktop' }, async () => {
    const save = async scope => {
      await me.open('home');
      await me.open('transactions');
      await me.showMonth(1);
      const before = app.browser.saved.size;
      await app.action('[data-export="export"]');
      await me.look(`export, ${scope}`);
      await page.click(`[data-scope="${scope}"]`);
      const name = await app.browser.download(before);
      const bytes = fs.readFileSync(path.join(app.downloads, name));
      assert.deepEqual([...bytes.subarray(0, 3)], [0xEF, 0xBB, 0xBF], 'Excel would not read it as it is meant');
      return bytes.subarray(3).toString('utf8').trim().split('\r\n').slice(1);
    };
    // Last month: nine of the book, one for each other person of a split... and three from the files.
    const month = await save('list');
    assert.equal(month.length, 12, month.join('\n'));
    assert.ok(month.some(line => line.includes('Test Lettings') && line.includes('800')));
    // One added in the app has a Ref (1.19): the file knows it by that, and a Ref of the file's own takes its place, with no second copy.
    const head = fs.readFileSync(path.join(app.downloads, [...app.browser.saved.values()].at(-1).name), 'utf8').replace(/^\ufeff/, '').split('\r\n')[0];
    const typed = month.find(line => line.includes('Test Lettings'));
    assert.match(typed, /^A\d{4}-\d{3},/);
    assert.match(await preview('6. Transactions', 'again.csv', [head, typed]), /1 already there/);
    const named = await preview('6. Transactions', 'named.csv', [head, typed.replace(/^[^,]+/, 'TEST-1')]);
    assert.ok(named.includes(`Already recorded as ${typed.split(',')[0]}, and gets this Ref.`), named.slice(0, 700));
    await me.look('import, a Ref of its own');
    await me.send('[data-act="reset"]');
    const all = await save('all');
    assert.ok(all.length > month.length, `${all.length} rows in everything, ${month.length} in the month`);
  });

  steps.add('a phone offers no import and no export, on any screen', { needs: [BOOK], only: 'phone' }, async () => {
    const found = [];
    for (const section of ['transactions', 'accounts', 'recurring', 'budget', 'payees', 'beneficiaries', 'projects']) {
      await me.open(section);
      await me.quiet();
      const said = await page.eval(`[...document.querySelectorAll('#view button, #view a')].filter(n => n.getClientRects().length > 0 && /\\b(import|export)\\b/i.test(n.textContent)).map(n => n.textContent.trim())`);
      if (said.length > 0) found.push(`${section}: ${said.join(', ')}`);
    }
    await me.open('settings');
    if (await page.eval(`document.querySelector('#setNav [data-go]')?.getClientRects().length > 0`)) found.push('settings: Import');
    assert.deepEqual(found, []);
  });
};
