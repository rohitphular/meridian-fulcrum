// What lies ahead and beside the books: Forecast, the debt plan, what others owe, and what subscriptions cost.
'use strict';
const assert = require('node:assert/strict');

const BOOK = 'transactions: saving one and starting the next keeps the form open';
const BUDGET = 'budget: a target, what is left of it, and the planned surplus';
const FORECAST = 'forecast: what each account will hold, and a warning before one runs short';

const PLAN = 'debts: the plan follows an extra, an order, a move and a debt left out';

module.exports = (steps, me) => {
  const { page, app } = me;
  const DAY = 86400000;
  const later = days => new Date(Date.parse(me.today) + days * DAY).toISOString().slice(0, 10);

  steps.add(FORECAST, { needs: [BUDGET] }, async () => {
    // The part before left pay (the 1st, 2,500) and rent (the 2nd, 800) from last month on, both recorded for it, and
    // the phone (the 3rd, 15) stopped today with last month's not paid. What has passed and is not here counts today.
    const expected = days => {
      let held = 3331 - 15 - (me.today >= me.day(0, 1).slice(0, 8) + '03' ? 15 : 0);
      // The groceries still in the budget (1.6): 170 of this month's 200 over the days left of it, then 200 over each month's.
      for (let i = 0; i <= days; i++) {
        const on = later(i), long = new Date(Date.UTC(Number(on.slice(0, 4)), Number(on.slice(5, 7)), 0)).getUTCDate(), now = on.slice(0, 7) === me.today.slice(0, 7);
        held -= Math.round((now ? 170 / (long - Number(me.today.slice(8)) + 1) : 200 / long) * 100) / 100;
      }
      for (let at = Date.parse(me.day(0, 1)); at <= Date.parse(later(days)); at += DAY) { const d = new Date(at).getUTCDate(); held += d === 1 ? 2500 : d === 2 ? -800 : 0; }
      return Math.round(held * 100) / 100;
    };
    const signed = amount => (amount < 0 ? '\u2212' : '') + me.pounds(Math.abs(amount));
    await me.open('forecast');
    for (const days of [30, 90, 60]) {
      await me.pick('#fcSpan', `Next ${days} days`);
      await me.quiet();
      await me.shows('#fcAccounts', ['Test Current', signed(expected(days)), 'Test Saver', '\u00a35,300.00', 'Test Wallet', '\u00a310.00', `on ${me.dayName(later(days))}`.replace(/^on /, '')]);
    }
    await me.silent('#fcRoot', 'is expected to go below zero');
    await me.look('forecast');
    // A bill of 25 in ten days, from an account that holds 10.
    const due = later(10);
    await me.fresh('recurring', '#recAdd', 'New recurring transaction');
    await me.fill({ '#recName': 'Test key', '#recSub': 'Repairs', '#rec_from': 'Test Wallet', '#recAmount': '25', '#recFreq': 'Every year' });
    await me.fill({ '#recDay': String(Number(due.slice(8))), '#recMonth': me.monthOf(due), '#recStart': me.today });
    await me.send('#recSave');
    const words = `Test Wallet is expected to go below zero on ${me.dayName(due)}, and to be \u00a315 short at its lowest.`;
    await me.open('forecast');
    await me.shows('#fcRoot', [words, '\u2212\u00a315.00']);
    await me.look('forecast, an account that runs short');
    await me.open('alerts');
    await me.shows('#view', [words]);
    await page.click('#view button', 'Test Wallet is expected');
    await me.says('#view h1', 'Forecast');
    // Stopped, it is not expected any more.
    await me.open('recurring');
    await page.click('#recRoot summary', 'Everything set up');   // (it is not in this month's list)
    await me.rowPress('#recRoot', 'Test key', 'Edit');
    await page.click('#recStop');
    await me.send('#recStopYes');
    await me.open('forecast');
    await me.silent('#fcRoot', 'is expected to go below zero');
  });

  // One plan for every debt: an extra, an order, a debt moved and left out (0.91).
  steps.add(PLAN, { needs: [BOOK] }, async () => {
    await me.open('debts');
    await page.fill('#planExtra', '0.001');
    await me.send('#planTry');
    await me.says('#debtPlan', 'at most two decimal places');
    await page.fill('#planExtra', '400');
    await me.send('#planTry');
    // Neither has a repayment: 5,870.40 at 400 a month is fifteen payments, this month's the first. The card (70.40) goes first.
    await me.shows('#debtPlan', [`Debt-free ${me.shortMonth(-14)}`, 'Without the extra No date', 'With \u00a3400 extra a month: this month, pay \u00a370.40 to Test Card and \u00a3329.60 to Test Loan']);
    await me.look('debts, the plan');
    const names = () => page.eval(`[...document.querySelectorAll('#debtPlan .row.tap .t')].map(node => node.firstChild.textContent)`);
    const before = await names();
    assert.ok(before.length > 1, 'the plan lists the debts');
    await me.rowPress('#debtPlan', before[1], 'Up');
    await me.quiet();
    assert.deepEqual((await names()).slice(0, 2), [before[1], before[0]], 'the debt moved up');
    await me.rowPress('#debtPlan', before[1], 'Exclude');
    await me.says('#debtPlan', 'Not in the plan');
    await me.rowPress('#debtPlan', before[1], 'Include');
    await me.quiet();
    await me.silent('#debtPlan', 'Not in the plan');
    await page.fill('#planExtra', '');
    await me.send('#planTry');
    await me.silent('#debtPlan', 'Without the extra');
  });

  // Test Current holds 3,331. On the 1st the pay (2,500) covers what is due after it, so all of it can be spent. From the
  // 2nd the pay is late and may never come, so the rent (800), the phone not paid last month (15) and, from the 3rd, this
  // month's (15) come off. Less, too, what the debt plan still puts aside this month.
  steps.add('Home: Safe to spend until the next pay, and how far the debts are', { needs: [FORECAST, PLAN] }, async () => {
    const pay = me.nextMonthDay(1), days = Math.round((Date.parse(pay) - Date.parse(me.today)) / DAY);
    const until = `until pay on ${me.dayName(pay).split(' ').slice(0, 2).join(' ')}`;
    const spend = amount => [`Safe to spend ${me.whole(amount)}`, until, ...(days > 1 ? [`\u00a3${Math.floor(amount / days).toLocaleString('en-GB')} a day`] : [])];
    await me.open('home'); await me.showMonth(0);
    const day = Number(me.today.slice(8)), out = day === 1 ? 0 : day === 2 ? 815 : 830;
    await me.shows('#view', [...spend(3331 - out), 'In Test Current \u00a33,331.00', out === 0 ? 'Going out today nothing' : `\u2212\u00a3${out}.00`]);
    // 6,050 was owed at the start and 5,870.40 is now.
    await me.shows('.home-debt', ['Debt-free No date yet', 'what is paid each month is not enough', '\u00a3180 of \u00a36,050 cleared']);
    await me.look('Home, safe to spend and debts');
    await me.open('debts');
    await page.fill('#planExtra', '400');
    await me.send('#planTry');
    await me.shows('#debtPlan', ['Without the extra']);
    // Taken from there to Budget, where it is set and taken off Planned surplus (1.5).
    await page.click('#planUse');
    await me.says('#view h1', 'Budget');
    await me.look('Budget, the extra for debts in hand');
    await me.send('#budExtraSave');
    await me.shows('#budRoot', ['Extra for debts', '\u00a3400.00', 'goes to Test Loan first', '\u2212 Debt repayments', '\u00a3400 extra included']);
    await me.look('Budget, the extra for debts');
    await me.open('home');
    // It goes on the 15th, or today when that has been: always before this pay (1.16).
    const extraOn = me.today.slice(0, 8) + '15' < me.today ? me.today : me.today.slice(0, 8) + '15';
    await me.shows('#view', [...spend(2931 - out), `Extra for debts ${me.dayName(extraOn).split(' ').slice(0, 2).join(' ')} \u2212\u00a3400.00`]);
    await me.shows('.home-debt', [`Debt-free ${me.shortMonth(-14)}`, 'on plan', 'This month, pay \u00a3400 extra to Test Loan.']);
    await page.click('.home-debt .hero-main');
    await me.says('#view h1', 'Debts');
    await me.says('#debtPlan', 'a month is in your budget');
    await me.open('budget');
    await page.click('#budExtraEdit'); await page.fill('#budExtra', ''); await me.send('#budExtraSave');
    await me.says('#budExtraCard', 'Nothing set');
    // Both accounts for every day: 3,331 and 5,300. The pay is chosen by name.
    await me.open('settings');
    await me.shows('#setNav', ['Everyday accounts Test Current', 'Payday Test pay']);
    await me.silent('#setNav', 'Email reminders');   // (built, and off until the owner allows it)
    await app.openSettings('everyday');
    const tick = name => page.click('#setMany label', name);
    if (!await page.eval(`[...document.querySelectorAll('#setMany label')].find(one => one.textContent.includes('Test Current')).querySelector('input').checked`)) await tick('Test Current');
    await tick('Test Saver');
    await me.look('settings, everyday accounts');
    await me.send('#setSave');
    await me.shows('#setNav', ['Everyday accounts Test Current, Test Saver']);
    await app.openSettings('payday');
    await me.send('#setPane [data-choose]', 'Test pay');
    await me.shows('#setNav', ['Payday Test pay']);
    await me.open('home');
    await me.shows('#view', [...spend(8631 - out), 'In 2 accounts \u00a38,631.00']);
    await page.click('.home-safe .hero-main');
    await me.says('#view h1', 'Forecast');
    await app.openSettings('everyday');
    await tick('Test Saver');
    await me.send('#setSave');
    await me.silent('#setNav', 'Test Saver');
    await me.open('home');
    await me.shows('#view', spend(3331 - out));
    await me.showMonth(1);
    await me.silent('#view', 'Safe to spend');   // (a month that is over has nothing to spend)
    await me.showMonth(0);
  });

  steps.add('New transaction: a suggestion fills the form, Undo takes it back, and nothing is saved', { needs: [BOOK] }, async () => {
    await me.open('transactions');
    await app.newTransaction();
    await page.waitFor(`document.querySelector('#addSuggest .sug') !== null`, { message: 'something to be suggested' });
    await me.look('new transaction, suggestions');
    const first = await page.eval(`document.querySelector('#addSuggest .sug .t').textContent`);
    await page.click('#addSuggest .sug');
    await me.shows('#addFrom', [`Filled from ${first}`]);
    await me.look('new transaction, filled');
    await page.click('#addFillBack');
    await page.waitFor(`document.getElementById('addFrom') === null`, { message: 'the form to be as it was' });
    assert.equal(await page.eval(`document.getElementById('addAmount').value`), '');
    await page.click('#addCancel');
    await me.says('#view h1', 'Transactions');
  });

  steps.add('owed to you: from a payment and by hand, paid back in parts, and no figure of the books moves', { needs: [BOOK] }, async () => {
    // (Tab puts away the names the field offers.)
    const who = async name => { await page.fill('#owedPerson', name); await page.press('Tab'); };
    // Friday's meal of 60: half of it is a friend's.
    await me.open('home'); await me.open('transactions'); await me.showMonth(1);
    await me.row('#txList', 'Test Bistro');
    await me.press('Owed', '#txList');
    await me.says('#view h1', 'New: owed to you');
    await me.quiet();
    assert.equal(await page.eval(`Number(document.getElementById('owedAmount').value)`), 60, 'the form starts from the payment');
    await me.send('#owedSave');
    await me.says('#owedForm', 'Enter who owes you.');
    await who('Test Friend');
    await me.fill({ '#owedAmount': '30' });
    await me.look('form owed');
    await me.send('#owedSave');
    await me.shows('#owedRoot', ['Still owed to you \u00a330', 'Test Friend', '\u00a330.00']);
    // By hand, then changed: 12 becomes 15.
    await me.fresh('owed', '#owedAdd', 'New');
    await who('Test Cousin');
    await me.fill({ '#owedReason': 'Test tickets', '#owedAmount': '12' });
    await me.send('#owedSave');
    await me.shows('#owedRoot', ['Still owed to you \u00a342']);
    await me.rowPress('#owedRoot', 'Test tickets', 'Edit');
    await me.fill({ '#owedAmount': '15' });
    await me.send('#owedSave');
    await me.shows('#owedRoot', ['Still owed to you \u00a345', '\u00a315.00']);
    // Ten of the thirty come back; taken out as a slip, and put back.
    const friend = 'A new payee, typed here';
    await me.rowPress('#owedRoot', friend, 'Repaid');
    await me.says('#view h1', 'Money paid back');
    await me.fill({ '#owedAmount': '10' });
    await me.look('form owed, paid back');
    await me.send('#owedSave');
    await me.shows('#owedRoot', ['Still owed to you \u00a335', '\u00a310.00 of \u00a330.00 paid back', '\u00a320.00']);
    await me.row('#owedRoot', friend);
    await me.look('owed, one opened');
    await me.send('#owedRoot [data-act="unpay"]');
    await me.shows('#owedRoot', ['Still owed to you \u00a345']);
    if (await me.has('#msgAction')) await me.send('#msgAction');
    else { // (The answer that offers Undo was lost: it is entered again.)
      me.excused.restore_owed = 'the answer that offers Undo was lost';
      await me.rowPress('#owedRoot', friend, 'Repaid'); await me.fill({ '#owedAmount': '10' }); await me.send('#owedSave');
    }
    await me.shows('#owedRoot', ['Still owed to you \u00a335']);
    // All of the fifteen, then deleted.
    await me.rowPress('#owedRoot', 'Test tickets', 'Repaid');
    await me.says('#view h1', 'Money paid back');
    await me.send('#owedSave');
    await me.shows('#owedRoot', ['Still owed to you \u00a320', 'Paid back 1', 'Test tickets']);
    await me.look('owed, one paid back');
    await me.menu('#owedRoot', 'Test Cousin');
    await page.click('#owedRoot [data-act="delete"]');
    await me.send('#owedRoot [data-act="delete-yes"]');
    await me.silent('#owedRoot', 'Test Cousin');
    me.kept.owed = [1, 2];   // rows not deleted: what the friend owes; the ten that came back, and the cousin's fifteen (kept with what was deleted, for Undo)
    await me.open('accounts');
    await me.shows('#accRoot', ['Net worth today \u00a3105,971']);
    await me.open('home'); await me.showMonth(1);
    await me.shows('#view', ['Spending \u00a31,030', 'Left over \u00a31,070']);
  });

  steps.add('subscriptions: a price that went up is in Alerts, and the year is counted at the new one', { needs: [FORECAST] }, async () => {
    await me.open('home'); await me.showMonth(0);
    await me.fresh('recurring', '#recAdd', 'New recurring transaction');
    await me.fill({ '#recName': 'Test films', '#recSub': 'Streaming', '#rec_from': 'Test Current', '#recAmount': '10', '#recFreq': 'Every month', '#recDay': '1', '#recStart': me.day(0, 1) });
    await me.send('#recSave');
    // Twelve months of films, and of the rent at 800.
    const year = async (films, all) => { if (!await page.eval(`document.getElementById('recYear').open`)) await page.click('#recYear summary'); await me.shows('#recYear', [`Subscriptions in a year \u00a3${films}`, `All recurring spending: \u00a3${all}.`]); };
    await year('120', '9,720');
    await me.rowPress('#recRoot', 'Test films', 'Confirm');
    await me.says('#view h1', 'New transaction');
    await page.fill('#addAmount', '12');
    await me.send('#addSave');
    await me.open('recurring');
    await year('144', '9,744');
    await me.shows('#recYear', ['12 \u00d7 \u00a312.00', 'up from \u00a310.00']);
    await me.look('recurring, subscriptions in a year');
    const words = `Test films went up from \u00a310.00 to \u00a312.00 on ${me.dayName(me.day(0, 1))}: \u00a324.00 more in a year.`;
    await me.open('alerts');
    await me.shows('#view', [words]);
    await me.look('alerts, a price that went up');
    // Deleted, skipped and stopped: the book is as it was.
    await me.open('transactions');
    await me.row('#txList', 'Streaming');
    await page.click('#txList [data-act="delete"]');
    await me.send('#txList [data-act="yes"]');
    await me.shows('#txRoot', [/3 transactions? \u00b7 in \u00a30 \u00b7 out \u00a334/]);
    await me.open('alerts');
    await me.silent('#view', 'went up');
    await me.open('recurring');
    await me.rowPress('#recRoot', 'Test films', 'Skip');
    await me.rowPress('#recRoot', 'Test films', 'Edit');
    await page.click('#recStop');
    await me.send('#recStopYes');
  });
  steps.add('recurring: two that wait are recorded in one press, after the question has been put away once', { needs: [FORECAST] }, async () => {
    await me.open('home'); await me.showMonth(0);
    const two = [['Test club', 'Sports', '3'], ['Test water', 'Water', '4']];
    for (const [name, what, amount] of two) {
      await me.fresh('recurring', '#recAdd', 'New recurring transaction');
      await me.fill({ '#recName': name, '#recSub': what, '#rec_from': 'Test Current', '#recAmount': amount, '#recFreq': 'Every month', '#recDay': '1', '#recStart': me.day(0, 1) });
      await me.send('#recSave');
    }
    await page.click('#recAllAsk');
    await me.shows('#recRoot .rec-all', ['as expected?', 'Test club', 'Test water', '\u2212\u00a33.00', '\u2212\u00a34.00']);
    // (The pay, and later in the month the rent, wait too: which ones depends on the day of the run.)
    const named = await page.eval(`[...document.querySelectorAll('#recRoot .rec-all li > span')].map(node => node.textContent.trim())`);
    await me.look('recurring, asked to confirm all');
    await page.click('#recAllNo');
    await me.open('transactions');
    await me.shows('#txRoot', [/3 transactions? \u00b7 in \u00a30 \u00b7 out \u00a334/]);
    await me.open('recurring');
    await page.click('#recAllAsk');
    await me.send('#recAllYes');
    await me.open('transactions');
    await me.shows('#txRoot', [`${3 + named.length} transactions`, ...named]);
    // Deleted, skipped and stopped: the book is as it was.
    for (const name of named) {
      await me.open('transactions');
      await me.row('#txList', name);
      await page.click('#txList [data-act="delete"]');
      await me.send('#txList [data-act="yes"]');
      await me.silent('#txList', name);
    }
    await me.shows('#txRoot', [/3 transactions? \u00b7 in \u00a30 \u00b7 out \u00a334/]);
    for (const [name] of two) {
      await me.open('recurring');
      await me.rowPress('#recRoot', name, 'Skip');
      await me.rowPress('#recRoot', name, 'Edit');
      await page.click('#recStop');
      await me.send('#recStopYes');
    }
  });
};
