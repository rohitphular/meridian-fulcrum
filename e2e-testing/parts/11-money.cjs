// Rupees, what an account is worth now, reconciling, and what the app refuses.
'use strict';
const assert = require('node:assert/strict');

const BOOK = 'transactions: saving one and starting the next keeps the form open';
const RUPEES = 'rupees: an account, spending from it and money moved into it, each at the rate shown';
const LEFT = 'sync: the two oldest months have left the sheet, and every figure is still what it was';
const VALUED = 'accounts: what the shares are worth today changes net worth, not what was paid in';

module.exports = (steps, me) => {
  const { app, page } = me;
  // A figure in pounds that depends on a rate: within a pound of what the rate shown gives.
  const near = (said, wanted, what) => assert.ok(Math.abs(me.number(said) - wanted) <= 1, `${what}: the screen says ${said}, the rate shown gives ${wanted.toFixed(2)}`);
  // Pounds the shares were worth more than was paid in, and rupees held, as the steps leave them.
  me.netWorth = () => 105971 + (me.kept.rupees ?? 0) / (me.kept.rate ?? 1) - (me.kept.sent ?? 0) + (me.kept.gain ?? 0);

  steps.add('rates: the latest are shown, with today\u2019s fetched when they are not in', { needs: [BOOK] }, async () => {
    await app.openSettings('rates');
    await me.quiet();
    if (await me.has('#ratesFetch')) { await me.send('#ratesFetch'); await me.told('rates'); }
    else me.excused.fetch_rates_today = 'today\u2019s rates were already in';
    const said = await me.shows('#setPane', ['Indian Rupee \u00b7 INR']);
    me.kept.rate = Number(/INR \u20b9([\d.]+)/.exec(said)[1]);
    assert.ok(me.kept.rate > 50 && me.kept.rate < 300, `a pound buys ${me.kept.rate} rupees`);
    await me.look('settings, rates');
  });

  steps.add(RUPEES, { needs: [BOOK, 'rates: the latest are shown, with today\u2019s fetched when they are not in'] }, async () => {
    await me.fresh('accounts', '#accAdd', 'New account');
    await me.fill({ '#aName': 'Test Rupees', '#aInst': 'Test Bank', '#aSub': 'Savings', '#aCcy': 'INR', '#aFrom': me.day(6, 1), '#aOpen': '100000' });
    await me.look('form account, rupees');
    await me.send('#accSave');
    me.kept.rupees = 100000;
    await me.shows('#accRoot', ['\u20b91,00,000.00']);
    near(await me.figure('#accRoot', '\u20b91,00,000.00'), 100000 / me.kept.rate, 'the rupee account in pounds');
    near(await me.figure('#accRoot', 'Net worth today'), me.netWorth(), 'net worth');
    await me.enter({ what: 'Groceries', amount: '1500', from: 'Test Rupees', payee: 'Test Grocer', description: 'Release test rupees' });
    me.kept.rupees = 98500;
    await me.shows('#txRoot', ['\u2212\u20b91,500.00']);
    await me.open('home');
    await me.showMonth(0);
    near(/Spending (\u00a3[\d,]+)/.exec(await me.text('#view'))[1], 34 + 1500 / me.kept.rate, 'spending this month');
    // Money moved between currencies: both amounts as they really were.
    await app.newTransaction();
    await page.click('[data-kind="transfer"]');
    await page.click('#addPick');
    await page.fill('#addPickQ', 'Move money');
    await me.choose('#addPicks button', 'Move money');
    await me.pick('#add_from', 'Test Current');
    await me.pick('#add_to', 'Test Rupees');
    await page.fill('#addAmount', '100');
    await page.fill('#addAmount2', '11700');
    await me.look('form transfer, two currencies');
    await me.send('#addSave');
    me.kept.rupees = 110200; me.kept.sent = 100;
    await me.open('accounts');
    await me.shows('#accRoot', ['\u20b91,10,200.00', '\u00a33,231.00']);
    near(await me.figure('#accRoot', 'Net worth today'), me.netWorth(), 'net worth after the move');
    await me.look('accounts, with rupees');
  });

  steps.add('all time: what is entered after a sync counts at once, for a payee, a beneficiary and a debt', { needs: [RUPEES, LEFT] }, async () => {
    const rupees = 1500 / me.kept.rate;
    await me.open('payees');
    await me.row('#payList', 'Test Grocer');
    near(await me.figure('[data-pack-row]', 'all time \u00a3'), 405.4 + rupees, 'spent with Test Grocer, all time');
    await me.open('beneficiaries');
    await me.row('#benList', 'Rohit');
    near(await me.figure('[data-pack-row]', 'all time \u00a3'), 5529.2 + rupees, 'spent for Rohit, all time');
    await me.enter({ what: 'Interest charged', amount: '7', from: 'Test Loan', description: 'Release test interest' });
    await me.open('debts');
    await me.row('#debtRoot', 'Test Loan');
    await me.shows('#debtRoot', ['Interest and fees so far \u00a357 (all time)']);
    // Deleted again, the book is as it was.
    await me.open('transactions');
    await me.row('#txList', 'Release test interest');
    await page.click('#txList [data-act="delete"]');
    await me.send('#txList [data-act="yes"]');
    await me.open('debts');
    await me.row('#debtRoot', 'Test Loan');
    await me.shows('#debtRoot', ['Interest and fees so far \u00a350 (all time)']);
  });

  steps.add('settings: figures in rupees, and back in pounds', { needs: [RUPEES] }, async () => {
    const display = async (words, sign) => {
      await app.openSettings('general');
      await page.click('#setPane [data-edit="display_currency"]');
      await me.pick('#setValue', words);
      await me.look(`settings, ${words}`);
      await me.send('#setSave');
      await me.open('accounts');
      await me.quiet();
      const said = await me.figure('#accRoot', 'Net worth today');
      assert.ok(said.startsWith(sign), `net worth is ${said}`);
      return me.number(said);
    };
    // Whatever goes wrong in rupees, the rest of the run is in pounds: a reset does not put this setting back.
    try {
      const rupees = await display('INR', '\u20b9');
      const wanted = me.netWorth() * me.kept.rate;
      assert.ok(Math.abs(rupees - wanted) < wanted * 0.0005, `net worth in rupees is ${rupees}, the rate shown gives ${wanted.toFixed(0)}`);
      await me.look('accounts, in rupees');
    } catch (error) { await page.reload(); await app.settled(); await me.inPounds(); throw error; }
    near(String(await display('GBP', '\u00a3')), me.netWorth(), 'net worth in pounds again');
  });

  steps.add(VALUED, { needs: [RUPEES] }, async () => {
    await me.open('accounts');
    await me.rowPress('#accRoot', 'Test Shares', 'Value');
    await me.fill({ '#valOn': me.today, '#valValue': '3500' });
    await me.look('form valuation');
    await me.send('#valSave');
    me.kept.gain = 300;
    await me.shows('#accRoot', ['Investments \u00a3103,500', '\u00a33,500.00', 'paid in \u00a33,200']);
    await me.row('#accRoot', 'Test Shares');
    await me.shows('#accRoot', ['Gain \u00a3300']);
    near(await me.figure('#accRoot', 'Net worth today'), me.netWorth(), 'net worth with the valuation');
    await me.open('home');
    near(await me.figure('#view', 'Net worth'), me.netWorth(), 'net worth on Home');
  });

  steps.add('reconcile: a statement that differs is said to, one that agrees is recorded', { needs: [BOOK] }, async () => {
    await me.open('accounts');
    await me.rowPress('#accRoot', 'Test Saver', 'Reconcile');
    await page.fill('#recBalance', '5310');
    await me.send('#recCheck');
    await me.shows('#recRoot', ['\u00a310.00 lower than the statement', 'Difference \u2212\u00a310.00']);
    assert.equal(await me.has('#recSave'), false, 'nothing to record while they differ');
    await me.look('reconcile, a difference');
    await page.fill('#recBalance', '5300');
    await me.send('#recCheck');
    await me.shows('#recRoot', ['Ledger matches the statement: \u00a35,300.00']);
    await me.look('reconcile, no difference');
    await me.send('#recSave');
    await me.shows('#recRoot', ['is reconciled to']);
  });

  steps.add('refused: what is missing or wrong is said beside it, and nothing is saved', { needs: [BOOK] }, async () => {
    await app.newTransaction();
    await page.click('[data-kind="spending"]');
    await app.idle();
    await me.send('#addSave');
    assert.equal(await me.text('#view h1'), 'New transaction', 'the form stays');
    assert.ok(await page.eval(`document.querySelectorAll('#addRoot .err, #addRoot [aria-invalid="true"], #addRoot [role="alert"]').length`) > 0, 'nothing is said about what is missing');
    await me.look('refused, an empty transaction');
    await page.click('#addCancel');
    const refused = async (section, button, words, fields, save, form) => {
      await me.fresh(section, button, words);
      if (Object.keys(fields).length > 0) await me.fill(fields);
      await me.send(save);
      assert.ok(await me.has(save), `${section}: the form went away`);
      assert.ok(await page.eval(`[...document.querySelectorAll('#view .err, #view [aria-invalid="true"], #view [role="alert"]')].filter(n => n.getClientRects().length > 0).length`) > 0, `${section}: nothing is said (${form})`);
      await me.look(`refused, ${section}`);
      await me.press('Cancel');
    };
    await refused('accounts', '#accAdd', 'New account', { '#aSub': 'Current', '#aCcy': 'GBP' }, '#accSave', 'no name');
    await refused('goals', '#goalAdd', 'New goal', {}, '#goalSave', 'no name');
    await refused('recurring', '#recAdd', 'New recurring transaction', {}, '#recSave', 'no name');
    // The same name twice.
    await refused('projects', '#proNew', 'New project', { '#proName': 'Test Flat' }, '#proSave', 'the same name');
    await me.open('home');
  });
};
