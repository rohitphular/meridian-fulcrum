// =============================================================================
// LEDGER — Payoff planner, on Debts (0.84): what paying more each month does to
// each debt, and which debt to pay first. An estimate: interest is worked out
// once a month on what is owed, and the repayment comes after it. Nothing is
// written. Every amount of a debt is in the debt's own currency.
// =============================================================================

const PAYOFF_TITLE = 'What if you paid more?';

// What the card on Debts asks with; null when nothing is owed.
function payoffWords_(owing, display) {
  if (!owing) return null;
  return { title: PAYOFF_TITLE, label: 'Extra each month (' + display + ')', button: 'Work it out',
    hint: 'See when each debt would be cleared and the interest it would save.' };
}

// A debt followed month by month until it is cleared, starting next month:
// { months, interest }, or null when it never is (the repayment does not cover
// the interest, or DEBT_MONTHS_CAP months are not enough). The one simulation:
// as things are and with the extra are both worked out here.
function payoffRun_(owed, rate, monthly) {
  let left = owed, interest = 0;
  for (let months = 1; months <= DEBT_MONTHS_CAP; months++) {
    const added = roundMoney_(left * rate / 1200);
    if (monthly <= added) return null;
    interest = roundMoney_(interest + added);
    left = roundMoney_(left + added - monthly);
    if (left <= 0) return { months: months, interest: interest };
  }
  return null;
}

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

// What each open debt owes, its rate (null when none is entered), what its
// running monthly schedules pay, and when the last of them ends ('' when one has
// no end). In the order of the screen: costliest first, those with no rate last.
function payoffDebts_(today, noRate) {
  const accounts = readAccounts_(), accountOf = {}, termsOf = {}, paid = {};
  accounts.forEach(function(row) { accountOf[String(row.id)] = row; });
  liveRows_(sheetToObjects(termsSheet_())).forEach(function(row) { termsOf[String(row.account_id)] = row; });
  const has = function(table, key) { return Object.prototype.hasOwnProperty.call(table, key); };
  readRecurring_().forEach(function(row) {
    const id = textOf_(row.to_account_id);
    if (!has(accountOf, id) || !isRunningRepayment_(row, today) || textOf_(row.frequency) !== RECURRING_MONTHLY || dayText_(row.start_on) > today) return;
    const payer = has(accountOf, textOf_(row.from_account_id)) ? accountOf[textOf_(row.from_account_id)] : accountOf[id];
    const from = textOf_(payer.currency_code), to = textOf_(accountOf[id].currency_code);
    if (!has(paid, id)) paid[id] = { monthly: 0, endOn: '', open: false };
    try { paid[id].monthly += convert_(roundMoney_(Number(row.amount) || 0), from, to, today); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[from] = true; }
    const endOn = dayText_(row.end_on);
    if (endOn === '') paid[id].open = true;
    if (endOn > paid[id].endOn) paid[id].endOn = endOn;
  });
  return accounts.filter(function(row) { return isActive_(row) && accountTypeKey_(row) === LIABILITY_TYPE && balanceOf_(row) < 0; }).map(function(row) {
    const id = String(row.id), terms = has(termsOf, id) ? termsOf[id] : null;
    const schedule = has(paid, id) ? paid[id] : { monthly: 0, endOn: '', open: true };
    return { row: row, id: id, name: textOf_(row.name), currency: textOf_(row.currency_code), owed: roundMoney_(-balanceOf_(row)),
      rate: terms === null || textOf_(terms.interest_rate) === '' || !Number.isFinite(Number(terms.interest_rate)) ? null : Number(terms.interest_rate),
      monthly: roundMoney_(schedule.monthly), endOn: schedule.open ? '' : schedule.endOn };
  }).sort(function(a, b) {
    if ((a.rate === null) !== (b.rate === null)) return a.rate === null ? 1 : -1;
    return (a.rate === null ? 0 : b.rate - a.rate) || a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
}

// What one debt does as it is, and with `extra` (in its currency; null when
// there is no exchange rate) on top of its repayment.
function payoffLine_(debt, extra, month, money) {
  const tidy = function(amount) { return money(amount, debt.currency, Number.isInteger(amount) ? 0 : MONEY_DECIMALS); };
  const about = function(amount) { return money(Math.round(amount), debt.currency, 0); };
  const when = function(run) { return monthOption_(monthAfter_(month, run.months)).short_label; };
  const rate = debt.rate === null ? 0 : debt.rate;
  const cost = function(run) { return rate > 0 ? ', about ' + about(run.interest) + ' in interest' : ''; };
  const now = debt.monthly > 0 ? payoffRun_(debt.owed, rate, debt.monthly) : null;
  const more = extra === null ? null : payoffRun_(debt.owed, rate, roundMoney_(debt.monthly + extra));
  const nowText = debt.monthly <= 0 ? 'Now: no monthly repayment'
    : now === null ? 'Now: ' + tidy(debt.monthly) + ' a month does not cover the interest, so it is never cleared'
    : 'Now: ' + tidy(debt.monthly) + ' a month clears it in ' + when(now) + cost(now);
  const moreText = extra === null ? 'There is no exchange rate for ' + debt.currency + ', so the extra is not worked out'
    : more === null ? 'With the extra: ' + tidy(roundMoney_(debt.monthly + extra)) + ' a month still does not cover the interest'
    : 'With the extra: ' + tidy(roundMoney_(debt.monthly + extra)) + ' a month clears it in ' + when(more) + cost(more);
  const saved = now === null || more === null ? 0 : roundMoney_(now.interest - more.interest);
  const sooner = now === null || more === null ? 0 : now.months - more.months;
  // The schedule's own end and the date worked out here are two different
  // things: said when they are more than a month apart, never compared as one.
  const cleared = now === null ? '' : monthAfter_(month, now.months);
  const ends = debt.endOn.slice(0, 7);
  const note = debt.rate === null ? 'No interest rate is entered for it, so no interest is counted.'
    : ends !== '' && (cleared === '' || cleared > monthAfter_(ends, 1)) ? 'Its schedule ends in ' + monthOption_(ends).short_label + ', before it is cleared at ' + rateText_(rate) + '%.'
    : ends !== '' && monthAfter_(cleared, 1) < ends ? 'Its schedule runs to ' + monthOption_(ends).short_label + ', longer than ' + rateText_(rate) + '% needs. A fee, or a different rate, may be in it.' : '';
  return {
    id: debt.id, name: debt.name, first: false,
    rate_text: debt.rate === null ? '' : rateText_(debt.rate) + '%',
    amount: amountText_(saved), months_sooner: String(sooner),
    amount_text: saved > 0 ? about(saved) : sooner > 0 ? monthsText_(sooner) : more === null ? '\u2013' : now === null ? when(more) : '\u2013',
    amount_note: saved > 0 ? 'saved' + (sooner > 0 ? ' \u00b7 ' + monthsText_(sooner) + ' sooner' : '') : sooner > 0 ? 'sooner' : more === null ? 'never cleared' : now === null ? 'cleared' : 'no change',
    lines: [nowText + '.', moreText + '.', note].filter(function(line) { return line !== ''; }),
  };
}

// ── preview_payoff ────────────────────────────────────────────────────────────

// body: { extra } in the display currency. A POST read (an amount never goes in
// an address). Each debt is answered as if the whole extra went to it alone.
function previewPayoff_(body) {
  const amount = moneyField_(body.extra, 'amount_invalid');
  if (amount.ok !== true) return amount;
  if (!(amount.value > 0)) return { ok: false, error: 'amount_invalid' };
  const display = settingValue_('display_currency'), today = todayText_(), month = today.slice(0, 7), money = moneyFormatter_(), noRate = {};
  const debts = payoffDebts_(today, noRate), subtypes = subtypeIndex_();
  const rows = debts.map(function(debt) {
    let extra = null;
    try { extra = roundMoney_(convert_(amount.value, display, debt.currency, today)); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[debt.currency] = true; }
    const subtype = subtypes[textOf_(debt.row.subtype_key)];
    return Object.assign({ icon: subtype === undefined || textOf_(subtype.icon) === '' ? 'card' : textOf_(subtype.icon) }, payoffLine_(debt, extra, month, money));
  });
  // Highest rate first: a pound there saves the most interest each month.
  const first = debts.length > 0 && debts[0].rate !== null && debts[0].rate > 0 ? debts[0] : null;
  if (first !== null) rows[0].first = true;
  const missing = Object.keys(noRate);
  return {
    ok: true,
    data: {
      extra: amountText_(amount.value),
      title: 'With ' + money(amount.value, display, Number.isInteger(amount.value) ? 0 : MONEY_DECIMALS) + ' more a month',
      advice: first === null ? 'No debt has an interest rate, so none costs more than another. Paying off the smallest first ends one repayment soonest.'
        : 'Pay ' + first.name + ' first: at ' + rateText_(first.rate) + '% every pound there saves the most each month.'
          + (debts.length > 1 ? ' When it is cleared, put its repayment on the next one down.' : ''),
      first_label: 'Pay first',
      note: missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + '. Fetch today\u2019s rates in Settings.',
      note_link: ratesLink_(),
      how: ['Each line is worked out as if the whole extra went to that debt alone.',
        'An estimate: interest once a month on what is owed, at the rate on the account, with the repayment after it. New borrowing and fees are not in it.',
        'A long debt can show the larger saving, because the extra is paid for longer.'],
      rows: rows,
    },
  };
}
