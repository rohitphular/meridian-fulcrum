// =============================================================================
// LEDGER — Forecast: what each bank and cash account is expected to hold over
// the coming days (0.83).
//   view_forecast   { span: '30' | '60' | '90' } (60 when left out)
// It starts from today's balance and adds what is known to be coming: every
// day of a recurring transaction that is still expected (occurrenceBook_, so
// one that is confirmed, recorded or skipped is never counted twice), and any
// transaction already entered with a later date. An expected day that has
// passed counts today. A transfer moves both of its accounts. Everyday
// spending is not in it, and the screen says so. Nothing is stored.
//
// An account runs short on the first day it ENDS below zero: money in and out
// on one day are taken together, because the order within a day is not known.
// =============================================================================

const FORECAST_SPANS = [30, 60, 90];
const FORECAST_SPAN = 60;
// How far ahead Alerts looks for an account that runs short.
const FORECAST_ALERT_DAYS = 30;
const FORECAST_ICON = 'ahead';

// { accounts: [{ row, now, end, received, sent, low, low_on, short_on }], moves,
// unsure, unrated } over today and the `days` after it. `moves` are the money
// moves in day order, each { on, due, name, icon, account, amount, after,
// kind }, `after` what its account then holds. `unsure` are the names of
// recurring transactions left out because one already saved may be them;
// `unrated` the currencies there is no rate for.
function forecast_(accounts, recurring, today, days) {
  const until = attentionDayAfter_(today, days);
  const held = {}, order = [];
  accounts.forEach(function(row) {
    if (!isActive_(row) || accountTypeKey_(row) !== CASH_BANK_TYPE) return;
    const balance = balanceOf_(row);
    const one = { row: row, now: balance, end: balance, received: 0, sent: 0, low: balance, low_on: '', short_on: '' };
    held[String(row.id)] = one;
    order.push(one);
  });
  const accountOf = {};
  accounts.forEach(function(row) { accountOf[String(row.id)] = row; });
  const categories = categoryIndex_();
  const iconOf = function(key) { return subcategoryIcon_(categories, key); };
  const moves = [], unsure = [], unrated = {};
  const move = function(id, amount, on, entry) {
    if (!Object.prototype.hasOwnProperty.call(held, id) || amount === 0) return;
    moves.push(Object.assign({ on: on, account: held[id], amount: roundMoney_(amount) }, entry));
  };

  // Entered with a later date: the balance has it already, so it is taken out of today's and put on its day.
  const payees = payeeNames_();
  liveRows_(readTransactions_()).forEach(function(row) {
    const day = transactionDay_(row);
    if (day <= today) return;
    const from = textOf_(row.from_account_id), to = textOf_(row.to_account_id), key = textOf_(row.subcategory_key);
    const name = textOf_(payees[textOf_(row.payee_id)]) || textOf_(row.description) || (categories[key] === undefined ? key : textOf_(categories[key].subcategory_value));
    [[from, -(Number(row.from_amount) || 0)], [to, Number(row.to_amount) || 0]].forEach(function(side) {
      if (!Object.prototype.hasOwnProperty.call(held, side[0])) return;
      held[side[0]].now = roundMoney_(held[side[0]].now - side[1]);
      if (day <= until) move(side[0], side[1], day, { due: day, name: name, icon: iconOf(key), kind: 'entered' });
    });
  });

  // Expected and not here yet. How far back one that was missed still counts is what Alerts lists.
  const book = occurrenceBook_(recurring);
  const cutoff = currentCutoff_(), first = previousMonth_(today.slice(0, 7)) + '-01';
  const floor = cutoff > first ? cutoff : first;
  const months = [];
  for (let month = floor.slice(0, 7); month <= until.slice(0, 7); month = nextMonth_(month)) months.push(month);
  recurring.forEach(function(row) {
    if (!isActive_(row)) return;
    const from = textOf_(row.from_account_id), to = textOf_(row.to_account_id), amount = roundMoney_(Number(row.amount) || 0);
    months.forEach(function(month) {
      occurrencesIn_(row, month).forEach(function(day) {
        if (day < floor || day > until) return;
        const found = book.of(row, day);
        if (found.state !== 'open') return;
        if (found.possible !== null && !isExtraRepayment_(row, day, found.possible)) { if (unsure.indexOf(textOf_(row.name)) === -1) unsure.push(textOf_(row.name)); return; }
        const entry = { due: day, from: from, name: textOf_(row.name), icon: iconOf(textOf_(row.subcategory_key)), kind: day < today ? 'overdue' : 'expected' };
        const on = day < today ? today : day;
        if (from !== '') move(from, -amount, on, entry);
        if (to === '' || !Object.prototype.hasOwnProperty.call(held, to)) return;
        // The amount is in the From account's currency; what arrives is at the latest rate.
        const source = from !== '' && accountOf[from] !== undefined ? textOf_(accountOf[from].currency_code) : '', target = textOf_(held[to].row.currency_code);
        try { move(to, source === '' ? amount : convert_(amount, source, target, today), on, entry); }
        catch (error) { if (error.message !== 'no_rate') throw error; unrated[source === target ? source : source + ' to ' + target] = true; }
      });
    });
  });

  // Day by day: on one day what arrives is counted before what leaves, so the figures read as the day ends.
  moves.sort(function(a, b) {
    return a.on !== b.on ? (a.on < b.on ? -1 : 1) : (a.amount > 0) !== (b.amount > 0) ? (a.amount > 0 ? -1 : 1) : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  order.forEach(function(one) {
    one.end = one.now;
    one.low = one.now;
    one.low_on = today;
    if (one.now < 0) one.short_on = today;
  });
  moves.forEach(function(entry, i) {
    const one = entry.account;
    one.end = roundMoney_(one.end + entry.amount);
    if (entry.amount > 0) one.received = roundMoney_(one.received + entry.amount);
    else one.sent = roundMoney_(one.sent - entry.amount);
    entry.after = one.end;
    // Judged on the last move of its day.
    const last = !moves.slice(i + 1).some(function(later) { return later.on === entry.on && later.account === one; });
    if (!last) return;
    // Today's figure is what is left once today's have gone, not what was there this morning.
    if (one.end < one.low || (entry.on === today && one.low_on === today)) { one.low = one.end; one.low_on = entry.on; }
    if (one.end < 0 && one.short_on === '') one.short_on = entry.on;
    if (entry.on === today && one.end >= 0 && one.short_on === today) one.short_on = '';
  });
  return { accounts: order, moves: moves, unsure: unsure, unrated: Object.keys(unrated).sort(), until: until };
}

// "Everyday goes below zero on 12 Jan 2027, and is short by £34 at its lowest." — or that it already is.
function forecastShortText_(one, today, money) {
  const name = textOf_(one.row.name), short = budgetMoney_(money, -one.low, textOf_(one.row.currency_code));
  return one.now < 0 && one.short_on === today ? name + ' is below zero, and ' + short + ' short at its lowest.'
    : name + ' is expected to go below zero ' + (one.short_on === today ? 'today' : 'on ' + shortDay_(one.short_on)) + ', and to be ' + short + ' short at its lowest.';
}

// Accounts that are going to run short in the next days, for Alerts. One that
// is below zero already, with nothing coming that makes it so, is no news.
function attentionShort_(accounts, recurring, today, money) {
  return forecast_(accounts, recurring, today, FORECAST_ALERT_DAYS).accounts.filter(function(one) { return one.short_on !== '' && one.now >= 0; }).map(function(one) {
    return {
      key: 'short:' + one.row.id + ':' + one.short_on, kind: 'short', tone: 'warn', icon: FORECAST_ICON,
      text: forecastShortText_(one, today, money), section: 'forecast', open: '', month: '',
      _rank: 0.5, _date: one.short_on, _name: textOf_(one.row.name).toLowerCase(),
    };
  });
}

// ── view_forecast ─────────────────────────────────────────────────────────────

function viewForecast_(params) {
  const asked = Number(textOf_(params.span)), days = FORECAST_SPANS.indexOf(asked) === -1 ? FORECAST_SPAN : asked;
  const today = todayText_();
  const money = moneyFormatter_();
  const display = settingValue_('display_currency');
  const started = existingSheet_(ACCOUNTS_SHEET) !== null;
  const accounts = started ? readAccounts_() : [];
  const recurring = !started || existingSheet_(RECURRING_SHEET) === null ? [] : readRecurring_();
  const found = forecast_(accounts, recurring, today, days);
  const last = shortDay_(found.until);

  // The figures of the strip, in the display currency at today's rate. One that cannot be converted leaves them out, and says so.
  const unrated = found.unrated.slice();
  const sum = function(field) {
    return roundMoney_(found.accounts.reduce(function(total, one) {
      const currency = textOf_(one.row.currency_code);
      try { return total + roundMoney_(convert_(one[field], currency, display, today)); }
      catch (error) { if (error.message !== 'no_rate') throw error; if (unrated.indexOf(currency) === -1) unrated.push(currency); return total; }
    }, 0));
  };
  const total = { now: sum('now'), end: sum('end') };
  const whole = function(amount) { return money(amount, display, 0); };
  const short = found.accounts.filter(function(one) { return one.short_on !== ''; });
  const bare = found.accounts.length === 0, quiet = !bare && found.moves.length === 0;

  const icons = accountIcons_();
  const rows = found.accounts.map(function(one) {
    const currency = textOf_(one.row.currency_code), exact = function(amount) { return money(amount, currency); };
    const low = one.low_on === today ? exact(one.low) + ' today' : exact(one.low) + ' on ' + shortDay_(one.low_on).split(' ').slice(0, 2).join(' ');
    return {
      id: String(one.row.id), name: textOf_(one.row.name), icon: icons[textOf_(one.row.subtype_key)] || ACCOUNT_ICON, tone: one.short_on === '' ? '' : 'neg',
      line: exact(one.now) + ' now \u00b7 lowest ' + low, short: 'Lowest ' + money(one.low, currency, 0) + low.slice(exact(one.low).length), end_small: exact(one.now) + ' now', amount: amountText_(one.end), amount_text: exact(one.end), small_text: 'on ' + last,
      cells: { now: exact(one.now), received: one.received === 0 ? '\u2013' : '+' + exact(one.received), sent: one.sent === 0 ? '\u2013' : exact(-one.sent),
        low: one.short_on === '' ? low : { text: low, tone: 'danger' } },
    };
  });
  const groups = [];
  found.moves.forEach(function(entry) {
    const currency = textOf_(entry.account.row.currency_code);
    if (groups.length === 0 || groups[groups.length - 1].day !== entry.on) groups.push({ day: entry.on, label: entry.on === today ? 'Today' : dayLabel_(entry.on), rows: [] });
    groups[groups.length - 1].rows.push({
      icon: entry.icon, title: entry.name, amount_text: (entry.amount > 0 ? '+' : '') + money(entry.amount, currency), tone: entry.amount > 0 ? 'pos' : '', small_text: '',
      line: [textOf_(entry.account.row.name), entry.kind === 'overdue' ? 'was due ' + shortDay_(entry.due) : entry.kind === 'entered' ? 'already entered' : '', 'then ' + money(entry.after, currency)]
        .filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      brief: screenFacts_([textOf_(entry.account.row.name), entry.kind === 'overdue' ? 'was due ' + shortDay_(entry.due).split(' ').slice(0, 2).join(' ') : entry.kind === 'entered' ? 'already entered' : '', 'then ' + money(entry.after, currency, 0)]),
      short: entry.after < 0,
    });
  });
  const parts = forecastParts_(groups, today);
  console.log('viewForecast_: days=' + days + ' accounts=' + rows.length + ' moves=' + found.moves.length + ' short=' + short.length);
  return {
    ok: true,
    data: {
      title: 'Forecast',
      sub: bare ? '' : 'Bank and cash until ' + last,
      span: { label: 'Period', value: String(days), options: FORECAST_SPANS.map(function(one) { return { value: String(one), label: 'Next ' + one + ' days', selected: one === days }; }) },
      warnings: short.map(function(one) { return forecastShortText_(one, today, money); }),
      notes: [
        found.unsure.length === 0 ? null : { text: found.unsure.join(', ') + (found.unsure.length === 1 ? ' may be recorded already, so it is' : ' may be recorded already, so they are') + ' not counted on that day. Confirm or skip in Recurring.',
          link: { label: 'Open Recurring', icon: RECURRING_ICON, section: 'recurring' } },
        unrated.length === 0 ? null : { text: 'There is no exchange rate for ' + unrated.join(', ') + ', so those amounts are left out.', link: null },
      ].filter(function(note) { return note !== null; }),
      figures: bare ? [] : [
        screenStat_('end', 'Expected on ' + last, whole(total.end), { amount: amountText_(total.end), tone: total.end < 0 ? 'neg' : '' }),
        screenStat_('now', 'Now', whole(total.now), { amount: amountText_(total.now) }),
        screenStat_('change', 'Change', total.end === total.now ? 'none' : (total.end > total.now ? '+' : '') + whole(roundMoney_(total.end - total.now)), { amount: amountText_(roundMoney_(total.end - total.now)) }),
      ],
      how: screenHow_(bare ? [] : [
        'It starts from what each account holds now and adds every recurring transaction still to come, and anything already entered with a later date.',
        'Everyday spending, such as food, is not in it: expect to have less than this.',
        'What is bought on a card counts when the card is paid. One that is overdue counts today.',
        'An account is short when a day ends below zero.',
      ]),
      list: { title: 'Accounts', meta: 'on ' + last, rows: rows, columns: [
        { key: 'name', label: 'Account' }, { key: 'now', label: 'Now', numeric: true }, { key: 'received', label: 'In', numeric: true }, { key: 'sent', label: 'Out', numeric: true },
        { key: 'low', label: 'Lowest', numeric: true }, { key: 'end', label: 'On ' + last, numeric: true }] },
      // All of it together as a line, and the days in two parts (forecast-line.gs, 1.0).
      line: bare ? null : forecastLine_(found, display, today, days, money),
      parts: groups.length === 0 ? null : parts,
      days: groups,
      days_title: 'What is coming',
      quiet_text: quiet ? 'Nothing is expected in these days. Add rent, pay and bills to Recurring and they are counted here.' : '',
      empty_icon: 'wallet',
      empty_text: bare ? 'There is no open bank or cash account to look ahead for. Add one on Accounts first.' : '',
    },
  };
}
