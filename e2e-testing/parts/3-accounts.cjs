// Accounts of every kind, against figures worked out by hand.
'use strict';

const START = 'factory reset: the wrong words leave the button off, then everything goes';
const ADDED = 'accounts: seven added, of five kinds, one of them shared';

module.exports = (steps, me) => {
  const { page } = me;

  steps.add(ADDED, { needs: [START, 'projects: add three, change one, remove one never used'] }, async () => {
    const from = me.day(6, 1);
    const add = async (name, type, opening, more = {}) => {
      await me.fresh('accounts', '#accAdd', 'New account');
      await me.fill({ '#aName': name, '#aInst': 'Test Bank', '#aSub': type, '#aCcy': 'GBP', '#aFrom': from, '#aOpen': opening, ...more });
      await me.look(`form account ${name}`);
      await me.send('#accSave');
      await me.says('#accRoot', name);
    };
    await add('Test Current', 'Current', '1000');
    await add('Test Saver', 'Savings', '5000');
    await add('Test Shares', 'Stocks & Shares', '3000');
    await add('Test House', 'Property', '200000', { '#aOwn': '50', '#aProject': 'Test Flat' });
    await add('Test Card', 'Credit Card', '-50');
    await add('Test Loan', 'Personal Loan', '-6000');
    await add('Test Purse', 'Cash', '0');
    // 1,000 + 5,000 + 3,000 + half of 200,000 - 50 - 6,000
    await me.expect('#accRoot', { 'Net worth today': '\u00a3102,950', 'Cash & Bank': '\u00a36,000', Investments: '\u00a3103,000', Liabilities: '\u2212\u00a36,050' });
    await me.says('#accRoot', '\u00a3200,000.00 \u00a3100,000 yours');
    await me.look('accounts');
  });

  steps.add('accounts: rename one, close it and reopen it; one that holds money cannot be closed', { needs: [ADDED] }, async () => {
    await me.open('accounts');
    await me.row('#accRoot', 'Test Purse');
    await me.press('Edit', '#accRoot');
    await me.fill({ '#aName': 'Test Wallet' });
    await me.send('#accSave');
    await me.says('#accRoot', 'Test Wallet');
    await me.row('#accRoot', 'Test Wallet');
    await me.press('Edit', '#accRoot');
    await page.click('#accClose');
    await me.says('#accForm .acc-ask', 'Close this account?');
    await me.look('account, asked to close');
    await me.send('#accCloseYes');
    await me.says('#accClosed summary', 'Closed accounts 1');
    await page.click('#accClosed summary');
    await me.row('#accClosed', 'Test Wallet');
    await me.says('#accRoot', 'Show Transactions');
    await me.look('accounts, a closed one');
    await me.send('#accClosed [data-act="reopen"]');
    await me.silent('#accRoot', 'Closed accounts');
    await me.row('#accRoot', 'Test Current');
    await me.press('Edit', '#accRoot');
    await me.says('#accCloseWhy', 'Bring it to zero before closing.');
    await page.click('#accCancel');
  });
};
