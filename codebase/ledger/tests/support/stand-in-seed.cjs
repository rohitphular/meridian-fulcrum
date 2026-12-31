// The sheet the stand-in starts with (stand-in-server.cjs). Every name, place
// and amount here is made up: no bank, employer, person or balance is real.
// It goes in through the backend's own actions, as a person would enter it,
// and is dated from the backend's "today", so it reads the same on any day.
//
// Answers the ids of the accounts: { current, saver, rupee, card, loan, flat }.
'use strict';
const crypto = require('node:crypto');

module.exports = function seedSample(runtime) {
  const post = body => {
    const answer = runtime.post(body);
    if (answer.ok !== true) throw new Error(`stand-in seed: ${body.action} was refused: ${answer.error}`);
    return answer.data ?? {};
  };
  post({ action: 'seed_lookups' });

  const today = runtime.ctx.todayText_();
  const month = today.slice(0, 7);
  const dayNow = Number(today.slice(8));
  // A day of this month that is not after today.
  const on = (day, time) => `${month}-${String(Math.min(day, dayNow)).padStart(2, '0')}T${time}`;
  // The month `n` months before this one, as yyyy-MM.
  const back = n => { const d = new Date(`${month}-15T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 7); };
  const trackingFrom = `${back(5)}-01`;

  // Rates for every month the sample has anything in (the backend fetches them from outside; here they are written in).
  const rates = runtime.ctx.ratesSheet_();
  const header = rates.rows[0];
  const stamp = `${today}T08:00:00.000Z`;
  for (const day of [trackingFrom, ...[4, 3, 2, 1].map(n => `${back(n)}-01`), `${month}-01`, today]) {
    for (const [currency, rate] of [['GBP', 91.4978], ['INR', 10792.6]]) {
      const row = { id: crypto.randomUUID(), rate_on: day, currency_code: currency, rate, source: 'script', created_at: stamp, updated_at: stamp, deleted_at: '' };
      if (!rates.rows.some(existing => existing[header.indexOf('rate_on')] === day && existing[header.indexOf('currency_code')] === currency)) rates.rows.push(header.map(name => row[name] ?? ''));
    }
  }
  runtime.ctx.bumpDataVersion_();

  const account = fields => post({ action: 'create_account', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: trackingFrom, opening_balance: '0', ...fields }).id;
  const ids = {
    current: account({ name: 'Everyday Current', institution: 'Example Bank', opening_balance: '1200.00' }),
    saver: account({ name: 'Rainy Day Saver', institution: 'Example Bank', subtype_key: 'savings', opening_balance: '500.00' }),
    rupee: account({ name: 'Rupee Savings', institution: 'Sample Bank', subtype_key: 'savings', currency_code: 'INR', opening_balance: '35000' }),
    card: account({ name: 'Sample Card', institution: 'Sample Cards', subtype_key: 'credit-card', opening_balance: '-300.00', terms: { interest_rate: '24.9', credit_limit: '2000', statement_day: '12' } }),
    loan: account({ name: 'Car Loan', institution: 'Example Lending', subtype_key: 'personal-loan', opening_balance: '-4000', terms: { interest_rate: '7.9', end_on: `${Number(month.slice(0, 4)) + 2}-06-01` } }),
    flat: account({ name: 'Flat on Example Street', institution: '', subtype_key: 'property', ownership_percent: '50', opening_balance: '200000' }),
  };

  const tx = fields => post({ action: 'create_transaction', ...fields });
  const spend = (key, amount, at, fields = {}) => tx({ subcategory_key: key, from_account_id: ids.current, from_amount: amount, occurred_at: at, ...fields });
  const move = (key, from, to, amount, at) => tx({ subcategory_key: key, from_account_id: from, from_amount: amount, to_account_id: to, to_amount: amount, occurred_at: at });

  // Earlier months: pay in, a shop, a card repayment.
  for (const n of [4, 3, 2, 1]) {
    tx({ subcategory_key: 'monthly-pay', to_account_id: ids.current, to_amount: '2500', occurred_at: `${back(n)}-01T09:00`, payee_name: 'Example Works', description: 'Salary' });
    spend('rent', '900', `${back(n)}-02T09:00`, { payee_name: 'Example Lettings' });
    spend('groceries', String(60 + n), `${back(n)}-06T18:30`, { payee_name: 'Corner Grocer' });
    move('debt-repayment', ids.current, ids.card, '50', `${back(n)}-10T10:00`);
  }
  move('move-money', ids.current, ids.saver, '200', `${back(2)}-12T10:00`);

  // This month.
  tx({ subcategory_key: 'monthly-pay', to_account_id: ids.current, to_amount: '2500', occurred_at: on(1, '09:00'), payee_name: 'Example Works', description: 'Salary' });
  spend('rent', '900', on(2, '09:00'), { payee_name: 'Example Lettings' });
  spend('groceries', '54.20', on(3, '18:30'), { payee_name: 'Corner Grocer', description: 'Weekly shop' });
  spend('groceries', '23.10', on(5, '19:10'), { payee_name: 'Market Hall', from_account_id: ids.card });
  spend('eating-out', '31.00', on(6, '20:00'), { payee_name: 'The Example Kitchen & Coffee House on the Long Named Corner', description: 'Dinner', from_account_id: ids.card });
  spend('coffee-snacks', '3.40', on(7, '08:15'), { from_account_id: ids.card });
  spend('groceries', '1250', on(8, '12:00'), { payee_name: 'Bazaar Stores', from_account_id: ids.rupee });
  move('debt-repayment', ids.current, ids.card, '100', on(9, '10:00'));

  // Targets for this month, and things that come round.
  for (const [key, amount] of [['groceries', '250'], ['eating-out', '80']]) post({ action: 'set_budget', subcategory_key: key, amount, month });
  const recurring = fields => post({ action: 'create_recurring', frequency: 'monthly', day_of_month: '1', start_on: `${back(3)}-01`, end_on: '', ...fields });
  recurring({ name: 'Salary', subcategory_key: 'monthly-pay', to_account_id: ids.current, amount: '2500', payee_name: 'Example Works' });
  recurring({ name: 'Rent', subcategory_key: 'rent', from_account_id: ids.current, amount: '900', day_of_month: '2', payee_name: 'Example Lettings' });
  recurring({ name: 'Car loan repayment', subcategory_key: 'debt-repayment', from_account_id: ids.current, to_account_id: ids.loan, amount: '120', day_of_month: String(Math.min(28, dayNow + 2)) });

  // What two people have to pay back (0.85), one of them in part.
  const owed = fields => post({ action: 'create_owed', currency_code: 'GBP', owed_on: `${back(1)}-14`, reason: '', ...fields });
  owed({ person: 'Priya', reason: 'Train tickets for the long weekend away', amount: '64.20' });
  post({ action: 'repay_owed', id: owed({ person: 'Tomas', reason: 'Dinner', amount: '31' }).id, amount: '11', paid_on: `${back(1)}-20` });

  // One project (0.61); nothing recorded above belongs to it.
  post({ action: 'create_project', name: 'Example Street', type_key: 'property', starts_on: `${back(5)}-01`, notes: 'The flat and what it costs' });

  return ids;
};
