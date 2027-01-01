// =============================================================================
// LEDGER — The debt plan (0.91): every debt in one plan, month by month. What
// each debt is paid now it goes on being paid; what is paid on top (the extra),
// and the repayment of each debt that is cleared, goes to the next one in the
// order. One calculation, read by Debts, Home and Safe to spend.
// An estimate: interest once a month on what is owed, and the repayment after
// it. New borrowing and fees are not in it. All of it is in the display
// currency at today's rate: one pot pays every debt. Nothing here is written;
// what the user chose is in plan-settings.gs, the words in plan-view.gs.
// =============================================================================

// No plan is followed further than this many months: 50 years.
const PLAN_MONTHS_CAP = 600;
// A debt whose interest has run away from what is paid is not followed further.
const PLAN_OWED_CAP = 1e12;
const PLAN_FAMILY_SUBTYPE = 'family-loan', PLAN_MORTGAGE_SUBTYPE = 'mortgage';
const PLAN_ORDERS = ['rate', 'cash', 'size', 'family', 'mine'];

function monthAfter_(month, count) {
  const at = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return Math.floor(at / 12) + '-' + twoDigits_(at % 12 + 1);
}

// '7 months', '2 years', '1 year 3 months'
function monthsText_(count) {
  const years = Math.floor(count / 12), months = count % 12;
  return [years === 0 ? '' : countText_(years, 'year', 'years'), months === 0 && years > 0 ? '' : countText_(months, 'month', 'months')]
    .filter(function(part) { return part !== ''; }).join(' ');
}

// ── What the plan is made from ────────────────────────────────────────────────

// Every open debt that owes something, with what its schedules pay:
//   { debts, lost, unrated, extraPaid }
// A debt is { row, id, name, currency, owed (its own currency), left (display
// currency), rate (null when none is entered), family, monthly (what
// its schedules come to in a month), startOn, pays(n) }; pays(n) is what they
// pay in the month n from now. `unrated` names the currencies with no rate:
// their debts are left out, and are `lost` (account rows). `extraPaid(ids)` is what was repaid this month to
// those debts beside the schedules.
function planBook_(accounts, recurring, display, today) {
  const month = today.slice(0, 7), accountOf = {}, termsOf = {}, schedulesOf = {}, unrated = {};
  const has = function(table, key) { return Object.prototype.hasOwnProperty.call(table, key); };
  accounts.forEach(function(row) { accountOf[String(row.id)] = row; });
  liveRows_(sheetToObjects(termsSheet_())).forEach(function(row) { termsOf[String(row.account_id)] = row; });
  const inDisplay = function(amount, currency) {
    try { return roundMoney_(convert_(amount, currency, display, today)); }
    catch (error) { if (error.message !== 'no_rate') throw error; unrated[currency] = true; return null; }
  };
  const book = occurrenceBook_(recurring), scheduled = {};
  recurring.forEach(function(row) {
    const id = textOf_(row.to_account_id);
    // (One that ends today is still to be paid today, 0.97.)
    if (!has(accountOf, id) || !isRunningRepayment_(row, attentionDayAfter_(today, -1))) return;
    const payer = has(accountOf, textOf_(row.from_account_id)) ? accountOf[textOf_(row.from_account_id)] : accountOf[id];
    const amount = inDisplay(roundMoney_(Number(row.amount) || 0), textOf_(payer.currency_code));
    // This month: only what has not been recorded yet. One that may have been is taken as recorded, unless it was paid well before the day.
    let open = 0;
    expectedDays_(row, month).forEach(function(day) {
      const found = book.of(row, day), maybe = found.possible !== null && !isExtraRepayment_(row, day, found.possible) ? found.possible : null;
      const done = found.transaction || maybe;
      if (done !== null) scheduled[String(done.id)] = true;
      if (found.state === 'open' && done === null) open++;
    });
    if (!has(schedulesOf, id)) schedulesOf[id] = [];
    schedulesOf[id].push({ row: row, amount: amount === null ? 0 : amount, open: open, startOn: dayText_(row.start_on), endOn: dayText_(row.end_on) });
  });
  const all = accounts.filter(function(row) { return isActive_(row) && accountTypeKey_(row) === LIABILITY_TYPE && balanceOf_(row) < 0; }).map(function(row) {
    const id = String(row.id), terms = has(termsOf, id) ? termsOf[id] : null, schedules = has(schedulesOf, id) ? schedulesOf[id] : [];
    const typed = terms === null ? '' : textOf_(terms.interest_rate), owed = roundMoney_(-balanceOf_(row));
    return {
      row: row, id: id, name: textOf_(row.name), currency: textOf_(row.currency_code), owed: owed, left: inDisplay(owed, textOf_(row.currency_code)),
      rate: typed === '' || !Number.isFinite(Number(typed)) ? null : Number(typed),
      family: textOf_(row.subtype_key) === PLAN_FAMILY_SUBTYPE,
      monthly: roundMoney_(schedules.reduce(function(sum, one) { return sum + one.amount * planTimesAMonth_(one.row); }, 0)),
      startOn: schedules.reduce(function(first, one) { return first === '' || one.startOn < first ? one.startOn : first; }, ''),
      pays: planPays_(schedules, month),
    };
  });
  return {
    debts: all.filter(function(debt) { return debt.left !== null; }), lost: all.filter(function(debt) { return debt.left === null; }).map(function(debt) { return debt.row; }), unrated: Object.keys(unrated).sort(),
    extraPaid: function(ids) {
      return roundMoney_(liveRows_(readTransactions_()).reduce(function(sum, row) {
        const to = textOf_(row.to_account_id);
        if (textOf_(row.subcategory_key) !== RECURRING_DEBT_REPAYMENT || ids.indexOf(to) === -1 || textOf_(row.recurring_id) !== '' || scheduled[String(row.id)] === true) return sum;
        const day = transactionDay_(row);
        if (day.slice(0, 7) !== month || day > today) return sum;
        return sum + (inDisplay(roundMoney_(Number(row.to_amount) || 0), textOf_(accountOf[to].currency_code)) || 0);
      }, 0));
    },
  };
}

// How often a month a schedule pays, for comparing one debt with another.
function planTimesAMonth_(row) {
  const frequency = textOf_(row.frequency);
  return frequency === RECURRING_WEEKLY ? 52 / 12 : frequency === RECURRING_QUARTERLY ? 1 / 3 : frequency === RECURRING_YEARLY ? 1 / 12 : 1;
}

// What a debt's schedules pay in the month n from now, each worked out once.
// From the month a schedule starts. Its end is where its lender expects the
// debt to be over: if something is still owed then, it is taken to go on, unless
// another schedule of that debt takes over from it.
function planPays_(schedules, month) {
  const known = [];
  const followed = schedules.map(function(one) {
    return Object.assign({}, one.row, schedules.some(function(other) { return one.endOn !== '' && other.startOn > one.endOn; }) ? {} : { end_on: '' });
  });
  return function(n) {
    if (known[n] === undefined) {
      const at = monthAfter_(month, n);
      known[n] = roundMoney_(schedules.reduce(function(sum, one, i) { return sum + one.amount * (n === 0 ? one.open : expectedDays_(followed[i], at).length); }, 0));
    }
    return known[n];
  };
}

// ── The order ─────────────────────────────────────────────────────────────────

// The debts in the order they are paid off. `mine` is the user's own, as ids.
//   rate    highest interest first: what costs least in the end
//   cash    the least owed for the size of its repayment: what frees a repayment soonest; none to free, last
//   size    the smallest first
//   family  what is owed to family and friends first, the smallest of them first, then as `rate`
//   mine    as the user put them; a debt that is new since goes last, as `rate`
function planOrder_(key, debts, mine) {
  const byRate = function(a, b) {
    return (b.rate === null ? -1 : b.rate) - (a.rate === null ? -1 : a.rate) || bySize(a, b);
  };
  const bySize = function(a, b) { return a.left - b.left || a.name.toLowerCase().localeCompare(b.name.toLowerCase()); };
  const months = function(debt) { return debt.monthly > 0 ? debt.left / debt.monthly : Infinity; };
  const place = function(debt) { const at = mine.indexOf(debt.id); return at === -1 ? mine.length : at; };
  return debts.slice().sort(
    key === 'size' ? bySize
      : key === 'cash' ? function(a, b) { const x = months(a), y = months(b); return x === y ? bySize(a, b) : x < y ? -1 : 1; }
      : key === 'family' ? function(a, b) { return a.family !== b.family ? (a.family ? -1 : 1) : a.family ? bySize(a, b) : byRate(a, b); }
      : key === 'mine' ? function(a, b) { return place(a) - place(b) || byRate(a, b); }
      : byRate);
}

// ── Month by month ────────────────────────────────────────────────────────────

// What has to be paid on top each month for `left` to be gone in `months`
// months, this one included: the same amount every month, after what the
// schedules will pay in the others.
function planShare_(left, rate, months, pays, n) {
  const grow = 1 + rate / 1200;
  let due = left, over = 1;
  for (let i = 1; i < months; i++) { due = due * grow - pays(n + i); over = over * grow + 1; }
  return due <= 0 ? 0 : Math.ceil(due / over * 100) / 100;
}

// The plan followed to its end. `options`: { extra, extraNow (what is left of
// it this month), by ({ id: month }), month, part (how much of this month is
// still to come, 0 to 1), rush (a debt with a date takes all it can at once) }.
//   { done, months, interest, ends: { id: n }, first: [{ debt, amount }] }
// `months` is the month from now the last debt is cleared in, and `first` is
// where this month's extra goes. done is false when they never all are.
function planRun_(ordered, options) {
  const penny = function(amount) { return Math.round(amount * 100) / 100; };
  const left = ordered.map(function(debt) { return debt.left; }), ends = {}, first = [];
  const dated = ordered.map(function(debt, i) { return i; }).filter(function(i) { return options.by[ordered[i].id] !== undefined; })
    .sort(function(a, b) { return options.by[ordered[a].id] < options.by[ordered[b].id] ? -1 : options.by[ordered[a].id] > options.by[ordered[b].id] ? 1 : a - b; });
  let interest = 0, open = ordered.length, n = 0;
  for (; open > 0 && n < PLAN_MONTHS_CAP; n++) {
    let pot = n === 0 ? options.extraNow : options.extra;
    const pay = function(i, amount) {
      const given = Math.min(pot, left[i], amount);
      if (!(given > 0)) return;
      left[i] = penny(left[i] - given); pot = penny(pot - given);
      if (n === 0) first.push({ debt: ordered[i], amount: given });
    };
    for (let i = 0; i < ordered.length; i++) {
      const due = ordered[i].pays(n);
      if (left[i] > 0) {
        const added = penny(left[i] * (ordered[i].rate || 0) / 1200 * (n === 0 ? options.part : 1)), paid = Math.min(due, left[i] + added);
        interest += added;
        left[i] = penny(left[i] + added - paid);
        pot = penny(pot + due - paid);
      } else pot = penny(pot + due);
    }
    dated.forEach(function(i) {
      if (!(left[i] > 0)) return;
      const months = monthsBetween_(monthAfter_(options.month, n), options.by[ordered[i].id]) + 1;
      pay(i, options.rush || months <= 1 ? left[i] : planShare_(left[i], ordered[i].rate || 0, months, ordered[i].pays, n));
    });
    for (let i = 0; i < ordered.length && pot > 0; i++) pay(i, left[i]);
    let total = 0;
    for (let i = 0; i < ordered.length; i++) {
      total += left[i];
      if (left[i] <= 0 && ends[ordered[i].id] === undefined) { ends[ordered[i].id] = n; open--; }
    }
    if (total > PLAN_OWED_CAP) break;
  }
  return { done: open === 0, months: Math.max(0, n - 1), interest: roundMoney_(interest), ends: ends, first: planMerge_(first) };
}

// One line a debt: a debt with a date may be given its share, and then more as the first in the order.
function planMerge_(first) {
  const found = [];
  first.forEach(function(one) {
    const same = found.filter(function(other) { return other.debt === one.debt; })[0];
    if (same === undefined) found.push({ debt: one.debt, amount: one.amount }); else same.amount = roundMoney_(same.amount + one.amount);
  });
  return found;
}

// How many months `to` is after `from`, both 'YYYY-MM'.
function monthsBetween_(from, to) {
  return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
}

// The dates that are not met by a run.
function planMissed_(ordered, run, by, month) {
  return ordered.filter(function(debt) {
    return by[debt.id] !== undefined && (run.ends[debt.id] === undefined || monthAfter_(month, run.ends[debt.id]) > by[debt.id]);
  });
}

// One order worked out. A date is met by setting the same aside each month, so
// the order is kept to; where that is not enough, the debts with a date are
// paid first, the earliest before the others. What is then still missed is
// what cannot be done with this much.
function planWorked_(ordered, options) {
  const even = planRun_(ordered, options);
  const late = planMissed_(ordered, even, options.by, options.month);
  if (late.length === 0) return Object.assign(even, { missed: [] });
  const rushed = planRun_(ordered, Object.assign({}, options, { rush: true }));
  const missed = planMissed_(ordered, rushed, options.by, options.month);
  return missed.length < late.length ? Object.assign(rushed, { missed: missed }) : Object.assign(even, { missed: late });
}

// ── The whole of it ───────────────────────────────────────────────────────────

// The plan as the user set it (`chosen`, planChosen_), worked out today:
//   { book, chosen, inside, outside, lost (in it, but with no rate), left (of
//     this month's extra), toPay (what of that a debt can take), paid,
//     runs: { order: run }, ordered: { order: debts }, run, without (the same
//     with no extra) }
// Whether an account is left out of the plan: as the user said, and a mortgage until they say otherwise.
function planIsOut_(chosen, row) {
  const said = chosen.out[String(row.id)];
  return said === undefined ? textOf_(row.subtype_key) === PLAN_MORTGAGE_SUBTYPE : said;
}

// `brief` works out the chosen order only: what Home and a change need.
function debtPlan_(accounts, recurring, chosen, display, today, brief) {
  const book = planBook_(accounts, recurring, display, today), month = today.slice(0, 7);
  const isOut = function(debt) { return planIsOut_(chosen, debt.row); };
  const inside = book.debts.filter(function(debt) { return !isOut(debt); }), outside = book.debts.filter(isOut);
  // To any debt that is in the plan, one it has just cleared included.
  const paid = chosen.extra > 0 ? book.extraPaid(accounts.filter(function(row) { return accountTypeKey_(row) === LIABILITY_TYPE && !planIsOut_(chosen, row); }).map(function(row) { return String(row.id); })) : 0;
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const options = { extra: chosen.extra, extraNow: Math.max(0, roundMoney_(chosen.extra - paid)), by: chosen.by, month: month, part: (days - Number(today.slice(8, 10)) + 1) / days, rush: false };
  const keys = PLAN_ORDERS.filter(function(key) { return key !== 'family' || inside.some(function(debt) { return debt.family; }); });
  const order = keys.indexOf(chosen.order) === -1 ? PLAN_ORDERS[0] : chosen.order;
  const runs = {}, ordered = {};
  (brief === true ? [order] : keys).forEach(function(key) {
    ordered[key] = planOrder_(key, inside, chosen.mine);
    runs[key] = planWorked_(ordered[key], options);
  });
  const takes = runs[order].first.reduce(function(sum, one) { return sum + one.amount; }, 0);
  return {
    book: book, chosen: chosen, order: order, keys: keys, inside: inside, outside: outside,
    lost: book.lost.filter(function(row) { return !planIsOut_(chosen, row); }), toPay: Math.min(options.extraNow, roundMoney_(takes)), month: month, paid: paid, left: options.extraNow,
    runs: runs, ordered: ordered, run: runs[order],
    without: chosen.extra > 0 ? planWorked_(ordered[order], Object.assign({}, options, { extra: 0, extraNow: 0 })) : null,
  };
}
