// A second opinion on every figure. A month of random transactions of every
// kind (two currencies, two cards, buy now pay later, a loan, an investment; some deleted, some
// edited, some split between people), recurring items and targets, is written
// through the real actions. An independent model, in whole pence and exact
// integer arithmetic, with none of the server's code, works out what each
// screen must show. The server's balances, Home, Transactions, Budget
// (planned surplus included), Recurring, Accounts and Debts must agree with
// it to the penny, in both display currencies, for every seed.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const SEEDS = [12345, 1, 2, 3, 20261222];
const TODAY = '2026-12-21';

// A small seeded generator: the same run every time.
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// amount (pence) × rateTo / rateFrom, rates as whole 1e-8 units, to the nearest penny (halves away from zero).
function convert(pence, rateFrom, rateTo) {
  const sign = pence < 0 ? -1n : 1n;
  const n = BigInt(Math.abs(pence)) * BigInt(Math.round(rateTo * 1e8)), d = BigInt(Math.round(rateFrom * 1e8));
  return Number(sign * ((2n * n + d) / (2n * d)));
}
const text = pence => (pence / 100).toFixed(2);
const pence = amount => Math.round(Number(amount) * 100);

function world(seed) {
  const rnd = random(seed);
  const pick = list => list[Math.floor(rnd() * list.length)];

  // A rate set every third day of November, both currencies, to eight places.
  const rates = [], rateOf = { GBP: {}, INR: {} };
  for (let d = 1; d <= 30; d += 3) {
    const day = '2026-11-' + String(d).padStart(2, '0');
    rateOf.GBP[day] = Number((68 + rnd() * 4).toFixed(8));
    rateOf.INR[day] = Number((7800 + rnd() * 300).toFixed(8));
    rates.push([day, 'GBP', rateOf.GBP[day]], [day, 'INR', rateOf.INR[day]]);
  }
  const rateOn = (currency, day) => { const days = Object.keys(rateOf[currency]).filter(x => x <= day).sort(); return rateOf[currency][days[days.length - 1]]; };
  const inDisplay = (amount, currency, display, day) => currency === display ? amount : convert(amount, rateOn(currency, day), rateOn(display, day));

  const clock = { now: Date.parse(TODAY + 'T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const sheet = runtime.ctx.ratesSheet_();
  rates.forEach(([rate_on, currency_code, rate], index) => {
    const row = { rate_on, currency_code, rate, source: 'script', id: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'), created_at: '2026-11-01T00:00:00.000Z', updated_at: '2026-11-01T00:00:00.000Z', deleted_at: '' };
    sheet.rows.push(sheet.rows[0].map(h => row[h] ?? ''));
  });
  runtime.ctx.bumpDataVersion_();
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const ok = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  const get = params => ok(runtime.get(params));

  const opening = { bank: 5000000, sav: 0, inr: 90000000, card: 0, rcard: 0, later: 0, loan: -900000, sh: 0 };
  const currency = { bank: 'GBP', sav: 'GBP', inr: 'INR', card: 'GBP', rcard: 'INR', later: 'GBP', loan: 'GBP', sh: 'GBP' };
  const subtype = { bank: 'current', sav: 'savings', inr: 'savings', card: 'credit-card', rcard: 'credit-card', later: 'bnpl', loan: 'personal-loan', sh: 'stocks-shares' };
  // The debts things are bought on: paying one off is counted nowhere, because what was bought already is.
  const CARDS = ['card', 'rcard', 'later'];
  const id = {};
  for (const key of Object.keys(opening)) {
    id[key] = ok(post({ action: 'create_account', name: key, institution: '', subtype_key: subtype[key], currency_code: currency[key], ownership_percent: '100', tracking_from: '2026-01-01', opening_balance: text(opening[key]) })).id;
  }
  const people = get({ action: 'get_options' }).add_form.who_for.chips.map(chip => chip.beneficiary_key);

  // The model: balances in pence, and every transaction that still stands.
  const balance = { ...opening };
  const standing = new Map();
  const amount = code => code === 'INR' ? Math.floor(rnd() * 5000000) + 1 : Math.floor(rnd() * 50000) + 1;
  const apply = (entry, sign) => { if (entry.from) balance[entry.from] -= sign * entry.fromAmount; if (entry.to) balance[entry.to] += sign * entry.toAmount; };

  function draw() {
    const day = '2026-11-' + String(1 + Math.floor(rnd() * 30)).padStart(2, '0');
    const kind = pick(['income', 'income', 'spend', 'spend', 'spend', 'spend', 'repay', 'invest', 'withdraw', 'borrow', 'move', 'adjust']);
    const entry = { day, at: day + 'T' + String(Math.floor(rnd() * 24)).padStart(2, '0') + ':30', from: null, to: null, fromAmount: 0, toAmount: 0, bucket: null, people: [] };
    const other = (first, second) => currency[first] === currency[second] ? null : amount(currency[second]);
    if (kind === 'income') { entry.to = pick(['bank', 'inr']); entry.toAmount = amount(currency[entry.to]); entry.key = 'monthly-pay'; entry.bucket = 'income'; }
    if (kind === 'spend') {
      entry.from = pick(['bank', 'inr', 'card', 'rcard', 'later']); entry.fromAmount = amount(currency[entry.from]); entry.key = pick(['groceries', 'takeaway-delivery', 'rent', 'coffee-snacks']); entry.bucket = 'spending';
      if (rnd() < 0.5) entry.people = people.filter(() => rnd() < 0.6);
    }
    if (kind === 'repay') { entry.from = pick(['bank', 'inr']); entry.to = pick(['card', 'rcard', 'later', 'loan', 'loan']); entry.fromAmount = amount(currency[entry.from]); entry.toAmount = other(entry.from, entry.to) ?? entry.fromAmount; entry.key = 'debt-repayment'; entry.bucket = CARDS.includes(entry.to) ? 'cards' : 'repaid'; }
    if (kind === 'invest') { entry.from = pick(['bank', 'inr']); entry.to = 'sh'; entry.fromAmount = amount(currency[entry.from]); entry.toAmount = other(entry.from, entry.to) ?? entry.fromAmount; entry.key = 'invest'; entry.bucket = 'invested'; }
    if (kind === 'withdraw') { entry.from = 'sh'; entry.to = pick(['bank', 'inr']); entry.toAmount = amount(currency[entry.to]); entry.fromAmount = other(entry.to, entry.from) ?? entry.toAmount; entry.key = 'investment-withdrawal'; entry.bucket = 'withdrawn'; }
    if (kind === 'borrow') { entry.from = 'loan'; entry.to = 'bank'; entry.fromAmount = entry.toAmount = amount('GBP'); entry.key = 'borrowing'; entry.bucket = 'borrowed'; }
    if (kind === 'move') { entry.from = 'bank'; entry.to = pick(['sav', 'inr']); entry.fromAmount = amount('GBP'); entry.toAmount = other(entry.from, entry.to) ?? entry.fromAmount; entry.key = 'move-money'; }
    if (kind === 'adjust') { entry.to = pick(['bank', 'inr', 'card', 'rcard']); entry.toAmount = amount(currency[entry.to]); entry.key = 'balance-increase'; }
    return entry;
  }
  const body = entry => ({
    subcategory_key: entry.key, occurred_at: entry.at,
    ...(entry.from ? { from_account_id: id[entry.from], from_amount: text(entry.fromAmount) } : {}),
    ...(entry.to ? { to_account_id: id[entry.to], to_amount: text(entry.toAmount) } : {}),
    ...(entry.people.length > 0 ? { beneficiaries: entry.people } : {}),
  });

  let created = 0, deleted = 0, edited = 0;
  for (let n = 0; n < 320; n++) {
    const entry = draw();
    const made = ok(post({ action: 'create_transaction', ...body(entry) }));
    created++;
    let stamp = made.transaction.updated_at;
    const roll = rnd();
    if (roll < 0.1) { ok(post({ action: 'delete_transaction', id: made.id, expected_updated_at: stamp })); deleted++; continue; }
    if (roll < 0.2) {
      // The amount put right: a spend or an income changes its one amount, anything else its day.
      if (entry.bucket === 'spending') entry.fromAmount = amount(currency[entry.from]);
      else if (entry.bucket === 'income') entry.toAmount = amount(currency[entry.to]);
      else { entry.day = '2026-11-' + String(1 + Math.floor(rnd() * 30)).padStart(2, '0'); entry.at = entry.day + 'T08:15'; }
      stamp = ok(post({ action: 'update_transaction', id: made.id, expected_updated_at: stamp, ...body(entry) })).transaction.updated_at;
      edited++;
    }
    standing.set(made.id, entry);
    apply(entry, 1);
  }
  assert.ok(deleted > 10 && edited > 10 && created === 320);

  // Recurring items and targets for the plan of December (today's month), all monthly.
  const plan = [];
  const recurring = (name, key, side, account, amountPence, day, debt = 'loan') => {
    ok(post({ action: 'create_recurring', name, subcategory_key: key, [side + '_account_id']: id[account], ...(key === 'debt-repayment' ? { to_account_id: id[debt] } : {}), amount: text(amountPence), frequency: 'monthly', day_of_month: String(day), start_on: '2026-11-01' }));
    plan.push({ key, account, amount: amountPence, toCard: key === 'debt-repayment' && CARDS.includes(debt), debt });
  };
  recurring('Pay', 'monthly-pay', 'to', 'bank', 200000 + Math.floor(rnd() * 300000), 25);
  recurring('Rupee pay', 'monthly-pay', 'to', 'inr', 3000000 + Math.floor(rnd() * 9000000), 28);
  recurring('Rent', 'rent', 'from', 'bank', 50000 + Math.floor(rnd() * 90000), 1);
  recurring('Veg box', 'groceries', 'from', 'bank', 1000 + Math.floor(rnd() * 9000), 5);
  recurring('Tiffin', 'groceries', 'from', 'inr', 100000 + Math.floor(rnd() * 400000), 12);
  recurring('Loan', 'debt-repayment', 'from', 'bank', 10000 + Math.floor(rnd() * 30000), 15);
  recurring('Card', 'debt-repayment', 'from', 'bank', 10000 + Math.floor(rnd() * 30000), 16, 'card');
  recurring('Rupee card', 'debt-repayment', 'from', 'inr', 100000 + Math.floor(rnd() * 400000), 17, 'rcard');
  recurring('Pay later', 'debt-repayment', 'from', 'bank', 1000 + Math.floor(rnd() * 9000), 18, 'later');
  const targets = { groceries: 5000 + Math.floor(rnd() * 40000), rent: 40000 + Math.floor(rnd() * 120000), 'coffee-snacks': 500 + Math.floor(rnd() * 5000) };
  for (const [key, target] of Object.entries(targets)) ok(post({ action: 'set_budget', subcategory_key: key, amount: text(target), month: '2026-11' }));

  // Recurring spending on a card: it covers that much of the card's repayment, and no more.
  recurring('Box on card', 'takeaway-delivery', 'from', 'card', 500 + Math.floor(rnd() * 4000), 20);

  return { runtime, post, ok, get, id, currency, balance, standing, inDisplay, plan, targets, CARDS };
}

for (const seed of SEEDS) {
  test('seed ' + seed + ': every figure on every screen is what an exact, independent calculation says, in both display currencies', () => {
    const w = world(seed);
    const accounts = Object.keys(w.id);
    const same = (label, got, want) => assert.equal(pence(got), want, label + ': the server says ' + got + ', the exact figure is ' + text(want));

    const balances = w.get({ action: 'check_balances' }).balances;
    for (const key of accounts) same('balance of ' + key, balances.find(row => row.account_id === w.id[key]).balance, w.balance[key]);

    for (const display of ['GBP', 'INR']) {
      w.ok(w.post({ action: 'update_setting', key: 'display_currency', value: display }));
      // Each amount is converted at the rates of its own day and rounded to the penny, then added.
      const sum = { income: 0, spending: 0, repaid: 0, cards: 0, invested: 0, withdrawn: 0, borrowed: 0 };
      const byKey = {}, byDay = {};
      for (const entry of w.standing.values()) {
        if (entry.bucket === null) continue;
        const account = entry.bucket === 'income' || entry.bucket === 'withdrawn' || entry.bucket === 'borrowed' ? entry.to : entry.from;
        const value = w.inDisplay(account === entry.to ? entry.toAmount : entry.fromAmount, w.currency[account], display, entry.day);
        sum[entry.bucket] += value;
        if (entry.bucket === 'spending') { byKey[entry.key] = (byKey[entry.key] || 0) + value; byDay[entry.day] = (byDay[entry.day] || 0) + value; }
      }
      const invested = sum.invested - sum.withdrawn;

      const home = w.get({ action: 'view_home', month: '2026-11' });
      const tile = key => home.tiles.find(entry => entry.key === key).amount;
      same(display + ' Home income', tile('income'), sum.income);
      same(display + ' Home spending', tile('spending'), sum.spending);
      same(display + ' Home debt repaid', tile('debt'), sum.repaid);
      // Paid to cards: beside the figures, in none of them.
      same(display + ' Home paid to cards', home.cards_paid.amount, sum.cards);
      assert.equal(home.cards_paid.show, sum.cards > 0);
      assert.ok(sum.cards > 0 && sum.repaid > 0, 'the month has both kinds of repayment');
      same(display + ' Home where it went, debt', home.where.rows.find(row => row.key === 'debt-repayment').amount, sum.repaid);
      same(display + ' Home bar, debt', home.bar.parts.find(part => part.key === 'debt').amount, sum.repaid);
      same(display + ' Home invested', tile('invest'), invested);
      same(display + ' Home borrowed', home.borrowed.amount, sum.borrowed);
      same(display + ' Home left over', home.left_over.amount, sum.income - sum.spending - sum.repaid - invested);
      same(display + ' Home essential + discretionary', (Number(home.essential.amount) + Number(home.discretionary.amount)).toFixed(2), sum.spending);
      same(display + ' Home where the money went', home.where.rows.filter(row => row.tone === 'spending').reduce((total, row) => total + pence(row.amount), 0) / 100, sum.spending);
      assert.equal(home.count, w.standing.size);

      const list = w.get({ action: 'view_transactions', month: '2026-11' });
      same(display + ' Transactions income', list.totals.income.amount, sum.income);
      same(display + ' Transactions spending', list.totals.spending.amount, sum.spending);
      assert.equal(list.count, w.standing.size);
      // The list is cut at its cap; each day shown still says what the whole day spent.
      assert.equal(list.truncated, true);
      const money = w.runtime.ctx.moneyFormatter_();
      for (const day of list.days) assert.equal(day.spent_text, byDay[day.day] ? 'spent ' + money(byDay[day.day] / 100, display) : '', display + ' ' + day.day);

      const budget = w.get({ action: 'view_budget', month: '2026-11' });
      same(display + ' Budget spending', budget.spending.amount, sum.spending);
      // However a spend is split between people, the parts add up to it exactly.
      same(display + ' Budget by person', budget.beneficiaries.rows.reduce((total, row) => total + pence(row.amount), 0) / 100, sum.spending);
      // (The debts end the list and are no spending, 1.20.)
      same(display + ' Budget by category', budget.groups.filter(group => group.key !== 'debts').reduce((total, group) => total + pence(group.total), 0) / 100, sum.spending);   // `total`: a category's `spent` is what counts against its targets (0.42)
      const lines = Object.fromEntries(budget.groups.flatMap(group => group.rows).map(row => [row.key, row]));
      for (const [key, spent] of Object.entries(byKey)) same(display + ' Budget ' + key, lines[key].spent, spent);
      for (const [key, target] of Object.entries(w.targets)) {
        // A target is in pounds; shown in rupees it is converted at today's rate.
        // The bills in it count instead when they are more (1.20).
        const bills = w.plan.filter(item => item.key === key).reduce((total, item) => total + w.inDisplay(item.amount, w.currency[item.account], display, TODAY), 0);
        const shown = Math.max(bills, w.inDisplay(target, 'GBP', display, TODAY)), spent = byKey[key] || 0;
        same(display + ' target for ' + key, lines[key].target, shown);
        assert.equal(lines[key].over, spent > shown, display + ' over on ' + key);
        same(display + ' left on ' + key, lines[key].left, shown - spent);
      }

      // December's plan: each occurrence at today's rate, to the penny. The budget is each target, or the bills in its
      // subcategory when they are more or it has none; a repayment to a card is left out only as far as recurring
      // spending on that card covers it.
      const expected = { income: 0, commitments: 0, cards: 0, counted: 0, committed: {} };
      const repaidBy = {}, spentBy = {};
      for (const item of w.plan) {
        const value = w.inDisplay(item.amount, w.currency[item.account], display, TODAY);
        if (item.key === 'monthly-pay') expected.income += value;
        else if (item.toCard) repaidBy[item.debt] = (repaidBy[item.debt] || 0) + value;
        else {
          expected.commitments += value;
          if (item.key !== 'debt-repayment') expected.committed[item.key] = (expected.committed[item.key] || 0) + value;
          if (item.key !== 'debt-repayment' && w.CARDS.includes(item.account)) spentBy[item.account] = (spentBy[item.account] || 0) + value;
        }
      }
      for (const [debt, repaid] of Object.entries(repaidBy)) {
        const covered = Math.min(repaid, spentBy[debt] || 0);
        expected.cards += covered;
        expected.counted += repaid - covered;
      }
      expected.commitments += expected.counted;
      const keys = [...new Set([...Object.keys(w.targets), ...Object.keys(expected.committed)])];
      const inPounds = key => (w.targets[key] === undefined ? 0 : w.inDisplay(w.targets[key], 'GBP', display, TODAY)), billed = key => expected.committed[key] || 0;
      const every = keys.reduce((total, key) => total + (billed(key) > inPounds(key) ? billed(key) : inPounds(key)), 0);
      const repaid = expected.commitments - Object.values(expected.committed).reduce((total, one) => total + one, 0);
      const plan = w.get({ action: 'view_budget', month: '2026-12' }), planned = plan.planned;
      same(display + ' planned income', planned.income, expected.income);
      same(display + ' planned commitments', planned.commitments, expected.commitments);
      same(display + ' planned budget', planned.budget, every);
      same(display + ' planned repayments', planned.debts, repaid);
      same(display + ' planned surplus', planned.amount, expected.income - every - repaid);
      const listed = groups => groups.reduce((total, group) => total + group.rows.reduce((sum, row) => sum + (row.target === '' ? 0 : pence(row.target)), 0), 0) / 100;
      same(display + ' the list adds up to the budget', listed(plan.groups.filter(group => group.key !== 'debts')), every);
      same(display + ' and its debts to the repayments', listed(plan.groups.filter(group => group.key === 'debts')), repaid);
      assert.ok(expected.cards > 0 && expected.counted > 0, 'the plan has both parts of a card repayment');
      assert.ok(planned.note.includes(' of repayments pays for spending'), display + ' planned note: ' + planned.note);
      const recurring = w.get({ action: 'view_recurring', month: '2026-12' });
      const figure = key => recurring.figures.find(entry => entry.key === key).amount;
      same(display + ' Recurring income', figure('income'), expected.income);
      same(display + ' Recurring commitments', figure('commitments'), expected.commitments);
      same(display + ' Recurring left', figure('left'), expected.income - expected.commitments);
      assert.ok(recurring.figures.find(entry => entry.key === 'commitments').detail.endsWith('; ' + money(expected.cards / 100, display, 0) + ' to credit card accounts is already counted as bills'));
      assert.equal(recurring.rows.length, w.plan.length);

      // Net worth today: each account at the latest rates, to the penny, then added.
      const worth = accounts.reduce((total, key) => total + w.inDisplay(w.balance[key], w.currency[key], display, TODAY), 0);
      same(display + ' Home net worth', home.net_worth.amount, worth);
      const screen = w.get({ action: 'view_accounts' });
      same(display + ' Accounts net worth', screen.net_worth.amount, worth);
      same(display + ' Accounts groups', screen.groups.reduce((total, group) => total + pence(group.total), 0) / 100, worth);
      for (const row of screen.groups.flatMap(group => group.accounts)) {
        const key = accounts.find(name => w.id[name] === row.id);
        same(display + ' Accounts ' + key, row.balance, w.balance[key]);
      }
      const debts = w.get({ action: 'view_debts' });
      const owed = ['card', 'rcard', 'later', 'loan'].reduce((total, key) => total - w.inDisplay(w.balance[key], w.currency[key], display, TODAY), 0);
      same(display + ' Debts total owed', debts.figures[0].amount, owed);
      same(display + ' Debts monthly repayments', debts.figures.find(entry => entry.key === 'monthly').amount, w.plan.filter(item => item.key === 'debt-repayment' && !item.toCard).reduce((total, item) => total + w.inDisplay(item.amount, w.currency[item.account], display, TODAY), 0));
    }
  });
}
