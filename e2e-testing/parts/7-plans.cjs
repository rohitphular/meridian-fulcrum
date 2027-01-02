// Budget, recurring transactions and goals.
'use strict';
const assert = require('node:assert/strict');

const BOOK = 'transactions: saving one and starting the next keeps the form open';
const RECURRING = 'recurring: three set up; what is recorded already is recognised';
const CHANGED = 'recurring: one skipped and undone, one not this one and undone, one confirmed, one changed and stopped';
const BUDGET = 'budget: a target, what is left of it, and the planned surplus';

module.exports = (steps, me) => {
  const { page } = me;
  // A target, what was spent of it and what is left: columns at a desk, a line on a phone.
  const left = (target, spent, rest) => (me.phone ? [`\u00a3${spent} of \u00a3${target}`, `${me.whole(rest)} left`] : [`\u00a3${target} \u00a3${spent} \u00a3${rest}`]);

  steps.add(RECURRING, { needs: [BOOK] }, async () => {
    const add = async fields => {
      await me.fresh('recurring', '#recAdd', 'New recurring transaction');
      await me.fill(fields);
      await me.look(`form recurring ${fields['#recName']}`);
      await me.send('#recSave');
      await me.says('#recRoot', fields['#recName']);
    };
    await me.open('home');
    await me.showMonth(1);
    await add({ '#recName': 'Test pay', '#recSub': 'Monthly pay', '#rec_to': 'Test Current', '#recAmount': '2500', '#recFreq': 'Every month', '#recDay': '1', '#recStart': me.day(1, 1) });
    await add({ '#recName': 'Test rent', '#recSub': 'Rent', '#rec_from': 'Test Current', '#recAmount': '800', '#recFreq': 'Every month', '#recDay': '2', '#recStart': me.day(1, 1) });
    await add({ '#recName': 'Test phone', '#recSub': 'Mobile phone', '#rec_from': 'Test Current', '#recAmount': '12', '#recFreq': 'Every month', '#recDay': '3', '#recStart': me.day(1, 1) });
    await me.shows('#recRoot', ['3 expected \u00b7 2 recorded', 'Expected income \u00a32,500', 'Commitments \u00a3812', 'Left after commitments \u00a31,688']);
    await me.look('recurring');
  });

  steps.add(CHANGED, { needs: [RECURRING] }, async () => {
    const press = (name, words) => me.rowPress('#recRoot', name, words);
    // Undo, in the message. When the answer was lost there is no such message, and the row itself takes it back.
    const undo = async other => { if (me.held.length > 0 && !await me.has('#msgAction')) await other(); else await me.send('#msgAction'); };
    await me.open('recurring');
    await me.showMonth(1);
    await press('Test phone', 'Skip');
    await me.shows('#recRoot', ['Skipped', 'Commitments \u00a3800']);
    await undo(() => press('Test phone', 'Unskip'));
    await me.shows('#recRoot', ['Commitments \u00a3812']);
    await press('Test rent', 'Unlink');
    await me.shows('#recRoot', ['3 expected \u00b7 1 recorded']);
    let tied = false;   // "It is this one" was pressed already, in place of Undo
    const thisOne = async () => {
      await press('Test rent', 'Confirm');
      await me.says('#view h1', 'New transaction');
      await me.says('#addPossible', 'is already recorded');
      await me.look('recurring, is it this one');
      await me.send('#addIsThis');
      await me.open('recurring');
    };
    await undo(async () => { await thisOne(); tied = true; me.excused.rematch_recurring = 'the answer that offers Undo was lost'; });
    await me.shows('#recRoot', ['3 expected \u00b7 2 recorded']);
    // "Not this one" and then "It is this one", from the form Confirm opens.
    if (!tied) { await press('Test rent', 'Unlink'); await thisOne(); }
    await me.shows('#recRoot', ['3 expected \u00b7 2 recorded']);
    // Confirmed: it is a transaction like any other. Deleted again, the book is as it was.
    await press('Test phone', 'Confirm');
    await me.says('#view h1', 'New transaction');
    assert.equal(await page.eval(`document.getElementById('addAmount').value`).then(Number), 12);
    await me.look('recurring, confirmed');
    await me.send('#addSave');
    await me.open('recurring');
    await me.shows('#recRoot', ['3 expected \u00b7 3 recorded']);
    await me.open('home');
    await me.shows('#view', ['Spending \u00a31,042']);
    await me.open('transactions');
    await me.row('#txList', 'Mobile phone');
    await page.click('#txList [data-act="delete"]');
    await me.send('#txList [data-act="yes"]');
    await me.shows('#txRoot', [/9 transactions? \u00b7 in \u00a32,500 \u00b7 out \u00a31,030/]);
    // Changed, then stopped.
    await me.open('recurring');
    await press('Test phone', 'Edit');
    await me.fill({ '#recAmount': '15' });
    await me.send('#recSave');
    await me.shows('#recRoot', ['Commitments \u00a3815']);
    await press('Test phone', 'Edit');
    await page.click('#recStop');
    await me.look('recurring, asked to stop');
    await me.send('#recStopYes');
    await me.open('recurring');
    await me.row('#recRoot', 'Test phone');
    await me.shows('#recRoot', [new RegExp(`ends ${me.dayName(me.today)}`, 'i')]);
  });

  steps.add(BUDGET, { needs: [BOOK, CHANGED] }, async () => {
    const target = async (what, amount, notes = '') => {
      if (await me.has('#budOpen') && await page.eval(`document.getElementById('budOpen').getAttribute('aria-expanded') !== 'true'`)) await page.click('#budOpen');
      await me.pick('#budSub', what);
      await page.fill('#budAmount', amount);
      if (notes !== '') await page.fill('#budNotes', notes);
      await me.look(`form budget ${what} ${amount}`);
      await me.send('#budSet');
    };
    // This month's bills, as Recurring has them: what the budget is beside its targets.
    await me.open('recurring'); await me.showMonth(0); await me.quiet();
    const bills = await page.eval(`Number([...document.querySelectorAll('#recRoot .strip-i')].find(one => one.querySelector('dt').textContent.startsWith('Commitments')).querySelector('dd b').textContent.replace(/[^\\d.]/g, ''))`);
    const budget = amount => `Budget \u00a3${amount.toLocaleString('en-GB')}`;
    await me.open('budget');
    await me.showMonth(1);
    await target('Groceries', '200', 'Made up');
    await me.told('Target for Groceries is \u00a3200 a month');
    // 2,500 of pay, less a budget of rent 800, phone 15 and the target of 200; nothing is repaid.
    await me.shows('#budRoot', ['Income \u00a32,500', 'Budget \u00a31,015', 'bills included', '= Planned surplus', 'Planned surplus \u00a31,485', ...left('200.00', '120.40', '79.60'), 'Essential \u00a3970.40 94%', 'Discretionary \u00a360.00 6%', '\u00a3970.20 94%', '\u00a360.20 6%']);
    await me.look('budget');
    await target('Eating out', '50');
    await me.shows('#budRoot', ['Budget \u00a31,065', me.phone ? '\u00a310 over' : '\u00a310.00 over']);
    await target('Eating out', '');
    await me.told('Target removed');
    await me.shows('#budRoot', ['Budget \u00a31,015']);
    await me.showMonth(0);
    await me.shows('#budRoot', [budget(bills + 200), ...left('200.00', '30.00', '170.00')]);
    // Taken away this month, and copied again from the last.
    await target('Groceries', '');
    await me.told('Target removed');
    if (bills > 0) await me.shows('#budRoot', [budget(bills)]);
    await me.send('#budCopy');
    await me.shows('#budRoot', [budget(bills + 200), ...left('200.00', '30.00', '170.00')]);
  });

  steps.add('goals: one to save up, one to pay off; changed, closed, deleted and brought back', { needs: [BOOK] }, async () => {
    const add = async fields => {
      await me.fresh('goals', '#goalAdd', 'New goal');
      // (What a goal asks for depends on its kind, so that is chosen first.)
      await me.fill(fields);
      await me.look(`form goal ${fields['#goalName']}`);
      await me.send('#goalSave');
      await me.says('#goalRoot', fields['#goalName']);
    };
    const act = async (name, words) => { await me.menu('#goalRoot', name); await me.press(words, '#goalRoot'); await me.quiet(); };
    await add({ '#goalName': 'Test pot', '#goalKind': 'Save up', '#goalAccount': 'Test Saver', '#goal-target_amount': '10600' });
    await me.shows('#goalRoot', ['\u00a35,300 of \u00a310,600 saved', '50%', '\u00a35,300 to go', 'At about \u00a3100 a month']);
    await add({ '#goalName': 'Test payoff', '#goalKind': 'Pay off', '#goalAccount': 'Test Loan' });
    await me.shows('#goalRoot', ['\u00a30 of \u00a35,800 repaid', 'At about \u00a367 a month']);
    await me.look('goals');
    await act('Test pot', 'Edit');
    await me.fill({ '#goal-target_amount': '21200' });
    await me.send('#goalSave');
    await me.shows('#goalRoot', ['\u00a35,300 of \u00a321,200 saved', '25%']);
    await me.menu('#goalRoot', 'Test payoff');
    await page.click('#goalRoot [data-act="close"]');
    await me.look('goal, asked to close');
    await me.send('#goalRoot [data-act="close-yes"]');
    await me.menu('#goalRoot', 'Test pot');
    await page.click('#goalRoot [data-act="delete"]');
    await me.send('#goalRoot [data-act="delete-yes"]');
    await me.silent('#goalRoot', 'Test pot');
    await me.send('#msgAction');
    await me.says('#goalRoot', 'Test pot');
    await me.look('goals, one closed');
  });
};
