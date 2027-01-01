// What lies ahead and beside the books: Forecast, the debt plan, what others owe, and what subscriptions cost.
'use strict';
const assert = require('node:assert/strict');

const BOOK = 'transactions: saving one and starting the next keeps the form open';
const BUDGET = 'budget: a target, what is left of it, and the planned surplus';
const FORECAST = 'forecast: what each account will hold, and a warning before one runs short';

module.exports = (steps, me) => {
  const { page } = me;
  const DAY = 86400000;
  const later = days => new Date(Date.parse(me.today) + days * DAY).toISOString().slice(0, 10);

  steps.add(FORECAST, { needs: [BUDGET] }, async () => {
    // The part before left pay (the 1st, 2,500) and rent (the 2nd, 800) from last month on, both recorded for it, and
    // the phone (the 3rd, 15) stopped today with last month's not paid. What has passed and is not here counts today.
    const expected = days => {
      let held = 3331 - 15 - (me.today >= me.day(0, 1).slice(0, 8) + '03' ? 15 : 0);
      for (let at = Date.parse(me.day(0, 1)); at <= Date.parse(later(days)); at += DAY) { const d = new Date(at).getUTCDate(); held += d === 1 ? 2500 : d === 2 ? -800 : 0; }
      return held;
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
  steps.add('debts: the plan follows an extra, an order, a move and a debt left out', { needs: [BOOK] }, async () => {
    await me.open('debts');
    await page.fill('#planExtra', '0.001');
    await me.send('#planSave');
    await me.says('#debtPlan', 'at most two decimal places');
    await page.fill('#planExtra', '400');
    await me.send('#planSave');
    await me.shows('#debtPlan', ['Debt-free', 'The extra saves', '\u00a3400']);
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
    await me.send('#planSave');
    await me.silent('#debtPlan', 'The extra saves');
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
    await me.shows('#owedRoot', ['Still owed to you \u00a320', 'Repaid']);
    await me.look('owed, one paid back');
    await me.menu('#owedRoot', 'Test Cousin');
    await page.click('#owedRoot [data-act="delete"]');
    await me.send('#owedRoot [data-act="delete-yes"]');
    await me.silent('#owedRoot', 'Test Cousin');
    me.kept.owed = 3;   // rows: what the friend owes, the ten that came back, and the cousin's fifteen (hidden with what was deleted, for Undo)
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
};
