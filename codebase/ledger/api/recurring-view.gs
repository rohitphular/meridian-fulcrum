// =============================================================================
// LEDGER — Recurring transactions: the Recurring screen's payload
// (view_recurring): what is expected in a month and whether each has happened,
// the three figures, everything that is set up, and what the form draws. Reads
// only: nothing here writes a row of any kind.
// =============================================================================

// One month: what is expected, by date, and whether each has happened; the
// three figures; everything that is set up; and what the form draws.
// A row is *done* when a transaction carries its recurring_id in the same
// month (same week for a weekly one), else *due* when its day is today or
// earlier, else *upcoming*. The figures are of what is expected, in the
// display currency at the latest rate: they are a plan, not a record.
// Commitments leave out a repayment to a card as far as recurring spending on
// that card covers it (cardRepayments_), and say so.
// Not cached: it depends on today and on the rates.
function viewRecurring_(params) {
  const display = settingValue_('display_currency');
  const month = isMonth_(params.month) ? textOf_(params.month) : currentMonth_();
  const today = todayText_();
  const money = moneyFormatter_();
  const categories = categoryIndex_();
  const accounts = readAccounts_();
  const accountOf = {};
  accounts.forEach(function(row) { accountOf[String(row.id)] = row; });
  const payeeNames = payeeNames_();
  const frequencies = recurringFrequencies_();
  const monthOption = monthOption_(month);
  const monthShort = monthOption.short_label.slice(0, 3);

  const cardLike = spendableDebtSubtypes_();

  const noRate = {};
  // An amount in the display currency at the latest rate, to the penny; 0
  // (and the currency remembered for the note) when there is no rate.
  const inDisplay = function(amount, currency) {
    try { return roundMoney_(convert_(amount, currency, display, today)); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; return 0; }
  };

  // What every row of one recurring transaction shares.
  const describe = function(row) {
    const key = textOf_(row.subcategory_key);
    const category = Object.prototype.hasOwnProperty.call(categories, key) ? categories[key] : null;
    const kind = category === null ? '' : textOf_(category.kind_key);
    const hasFrom = textOf_(row.from_account_id) !== '', hasTo = textOf_(row.to_account_id) !== '';
    const from = hasFrom && Object.prototype.hasOwnProperty.call(accountOf, String(row.from_account_id)) ? accountOf[String(row.from_account_id)] : null;
    const to = hasTo && Object.prototype.hasOwnProperty.call(accountOf, String(row.to_account_id)) ? accountOf[String(row.to_account_id)] : null;
    // The amount is in the From account's currency; in the To account's when there is no From.
    const holder = from !== null ? from : to;
    const currency = holder === null ? display : textOf_(holder.currency_code);
    const amount = roundMoney_(Number(row.amount) || 0);
    const endOn = dayText_(row.end_on);
    const payeeId = textOf_(row.payee_id);
    const usable = category !== null && isActive_(category) && kind !== ADJUSTMENT_KIND
      && (!hasFrom || (from !== null && isActive_(from))) && (!hasTo || (to !== null && isActive_(to)));
    const sign = hasFrom && hasTo ? '' : hasFrom ? '\u2212' : '+';
    return {
      // A repayment to a card is expected like any other; how much of it is a
      // commitment depends on the recurring spending on that card.
      toCard: key === RECURRING_DEBT_REPAYMENT && isSpendableDebt_(to, cardLike) ? String(to.id) : '',
      onCard: kind === SPENDING_KIND && isSpendableDebt_(from, cardLike) ? String(from.id) : '',
      // A repayment to any other debt, and interest or a fee added to one:
      // the repayment pays that interest, so it is a commitment once (costRepayments_).
      toLoan: key === RECURRING_DEBT_REPAYMENT && to !== null && !isSpendableDebt_(to, cardLike) ? String(to.id) : '',
      onLoan: addsDebtCost_(category, from, cardLike) ? String(from.id) : '',
      row: row, id: String(row.id), name: textOf_(row.name), key: key, kind: kind, category: category,
      currency: currency, amount: amount, endOn: endOn, usable: usable,
      subcategory: category === null ? key : textOf_(category.subcategory_value),
      accountsText: [from, to].filter(function(a) { return a !== null; }).map(function(a) { return textOf_(a.name); }).join(' \u2192 '),
      endText: endOn === '' ? '' : 'ends ' + shortDay_(endOn),
      amountText: sign + money(amount, currency),
      tone: kind === INCOME_KIND ? 'pos' : '',
      payeeName: payeeId !== '' && Object.prototype.hasOwnProperty.call(payeeNames, payeeId) ? payeeNames[payeeId] : '',
    };
  };

  let income = 0, commitments = 0;
  const repaidBy = {}, spentBy = {}, loanRepaidBy = {}, costBy = {};
  const rows = [];
  const all = readRecurring_().map(describe);
  all.forEach(function(item) {
    const row = item.row;
    occurrencesIn_(row, month).forEach(function(date) {
      const match = matchOccurrence_(row, date);
      // One that was switched off in the sheet keeps what happened and expects nothing new.
      if (match === null && !isActive_(row)) return;
      const status = match !== null ? 'done' : date <= today ? 'due' : 'upcoming';
      if (item.kind === INCOME_KIND) income += inDisplay(item.amount, item.currency);
      if (item.toCard !== '') repaidBy[item.toCard] = (repaidBy[item.toCard] || 0) + inDisplay(item.amount, item.currency);
      else if (item.kind === SPENDING_KIND || item.key === RECURRING_DEBT_REPAYMENT) commitments += inDisplay(item.amount, item.currency);
      if (item.onCard !== '') spentBy[item.onCard] = (spentBy[item.onCard] || 0) + inDisplay(item.amount, item.currency);
      if (item.toLoan !== '') loanRepaidBy[item.toLoan] = (loanRepaidBy[item.toLoan] || 0) + inDisplay(item.amount, item.currency);
      if (item.onLoan !== '') costBy[item.onLoan] = (costBy[item.onLoan] || 0) + inDisplay(item.amount, item.currency);

      let actualText = '';
      if (match !== null) {
        const side = textOf_(match.from_account_id) !== '' ? 'from' : 'to';
        const account = Object.prototype.hasOwnProperty.call(accountOf, String(match[side + '_account_id'])) ? accountOf[String(match[side + '_account_id'])] : null;
        actualText = money(Number(match[side + '_amount']) || 0, account === null ? item.currency : textOf_(account.currency_code));
      }
      const weekly = textOf_(row.frequency) === RECURRING_WEEKLY;
      rows.push({
        key:         item.id + ':' + date,
        id:          item.id,
        date:        date,
        day:         String(Number(date.slice(8, 10))),
        month_short: monthShort,
        day_label:   dayLabel_(date),
        name:        item.name,
        line:        [item.subcategory, item.accountsText, weekly ? 'every week' : '', item.endText].filter(function(part) { return part !== ''; }).join(' \u00b7 '),
        kind_key:    item.kind,
        status:      status,
        // A due row has no badge: it shows Confirm instead.
        badge:       status === 'done' ? { label: 'done', tone: 'done' } : status === 'upcoming' ? { label: 'upcoming', tone: '' }
          : item.usable ? null : { label: 'needs editing', tone: 'warn' },
        amount_text: item.amountText,
        small_text:  status === 'done' ? 'actual ' + actualText : 'expected',
        tone:        item.tone,
        // What the add form starts from. Nothing is saved until the user saves it there.
        confirm:     status !== 'due' || !item.usable ? null : {
          label: 'Confirm', icon: 'check',
          prefill: {
            recurring_id:    item.id,
            name:            item.name,
            subcategory_key: item.key,
            from_account_id: textOf_(row.from_account_id),
            to_account_id:   textOf_(row.to_account_id),
            amount:          amountText_(item.amount),
            payee_name:      item.payeeName,
            // Empty means now.
            occurred_at:     date === today ? '' : date + RECURRING_CONFIRM_TIME,
            note:            'Confirming ' + item.name + ', expected ' + shortDay_(date) + '. Change anything that was different, then save.',
            back_label:      'Back to Recurring',
          },
        },
      });
    });
  });
  rows.sort(function(a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.toLowerCase().localeCompare(b.name.toLowerCase()); });
  const split = cardRepayments_(repaidBy, spentBy, accountOf);
  const costRepaid = costRepayments_(loanRepaidBy, costBy);
  income = roundMoney_(income); commitments = roundMoney_(commitments + split.counted - costRepaid);
  const left = roundMoney_(income - commitments);

  // Everything that is set up, running ones first, so one that does not fall
  // in this month can still be edited or stopped.
  const ended = function(item) { return item.endOn !== '' && item.endOn < today; };
  const items = all.slice().sort(function(a, b) {
    return (ended(a) ? 1 : 0) - (ended(b) ? 1 : 0) || a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  }).map(function(item) {
    const row = item.row;
    const locked = recurringLocked_(row);
    const notes = [];
    if (item.category === null || !isActive_(item.category)) notes.push('Its category is no longer in use. Choose another before saving.');
    else if (!item.usable) notes.push('One of its accounts is closed. Choose another before saving.');
    return {
      id:          item.id,
      updated_at:  isoText_(row.updated_at),
      name:        item.name,
      icon:        item.category === null || textOf_(item.category.icon) === '' ? RECURRING_ICON : textOf_(item.category.icon),
      kind_key:    item.kind,
      kind_value:  kindMark_(item.category).kind_value,
      kind_icon:   kindMark_(item.category).kind_icon,
      line:        [item.subcategory, item.accountsText, scheduleText_(row), item.endText].filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      flags:       ended(item) ? [{ label: 'ended', tone: '' }] : !isActive_(row) ? [{ label: 'off', tone: '' }] : [],
      amount_text: item.amountText,
      tone:        item.tone,
      actions:     recurringActions_().map(function(action) { return action.key; }),
      form: {
        name: item.name, subcategory_key: item.key,
        from_account_id: textOf_(row.from_account_id), to_account_id: textOf_(row.to_account_id),
        amount: fieldText_(row.amount), frequency: textOf_(row.frequency),
        day_of_month: textOf_(row.day_of_month), day_of_week: textOf_(row.day_of_week), month_of_year: textOf_(row.month_of_year),
        start_on: dayText_(row.start_on), end_on: item.endOn, payee_name: item.payeeName,
      },
      note:          notes.join(' '),
      // Confirmed at least once: past months keep this amount.
      amount_locked: locked,
      locked_reason: locked ? 'It has been confirmed, so the amount stays. For a new amount, stop this one and add another.' : '',
      can_stop:      item.endOn === '' || item.endOn > today,
      stop:          { label: 'Stop from today', ask: 'Stop ' + item.name + ' from today? Past months still show it.', yes: 'Yes, stop' },
    };
  });

  // The subcategories a recurring transaction may use, and their kinds in form order.
  const usable = bySortOrder_(Object.keys(categories).map(function(key) { return categories[key]; })
    .filter(function(row) { return isActive_(row) && textOf_(row.kind_key) !== ADJUSTMENT_KIND; }));
  const kinds = [];
  ADD_FORM_KINDS.forEach(function(kindKey) {
    const first = usable.find(function(row) { return textOf_(row.kind_key) === kindKey; });
    if (first !== undefined) kinds.push({ kind_key: kindKey, kind_value: textOf_(first.kind_value) });
  });
  // The end date of each debt that has one: where Ends starts on a new repayment.
  const endsByAccount = {};
  liveRows_(sheetToObjects(termsSheet_())).forEach(function(terms) {
    const account = Object.prototype.hasOwnProperty.call(accountOf, String(terms.account_id)) ? accountOf[String(terms.account_id)] : null;
    const endOn = dayText_(terms.end_on);
    if (account !== null && endOn !== '' && accountTypeKey_(account) === LIABILITY_TYPE) endsByAccount[String(account.id)] = endOn;
  });

  const missing = Object.keys(noRate);
  const figure = function(key, label, amount, tone, note) {
    return { key: key, label: label, amount: amountText_(amount), text: money(amount, display, 0), tone: tone, note: note };
  };
  return {
    ok: true,
    data: {
      month:            month,
      month_label:      monthOption.label,
      today:            today,
      display_currency: display,
      sub:              'Nothing is posted until you confirm it.',
      note:             missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ', so those amounts are left out of the figures. Fetch today\u2019s rates in Settings.',
      figures: [
        figure('income', 'Expected income', income, 'pos', ''),
        figure('commitments', 'Commitments', commitments, '', 'bills and debt repayments' + (split.cards > 0 ? '; ' + money(split.cards, display, 0) + ' to ' + split.words + ' is already counted as bills' : '')
          + (costRepaid > 0 ? '; ' + money(costRepaid, display, 0) + ' of the repayments pays interest and fees already counted as bills' : '')),
        // Red only when what is expected does not cover what is committed.
        figure('left', 'Left after commitments', left, left < 0 ? 'neg' : '', ''),
      ],
      count:      rows.length,
      empty_text: all.length === 0 ? 'Nothing is set up yet. Add your salary, rent, bills and repayments to see what each month expects.'
                                   : 'Nothing expected in ' + monthOption.label + '.',
      empty_icon: RECURRING_ICON,
      add_label:  'Add recurring transaction',
      // Opens Import on a file of recurring transactions (import-types.gs), since 0.40.
      import_action: importEntry_('recurring'),
      actions:    recurringActions_(),
      rows:       rows,
      all:        { title: 'Everything set up', count_text: String(items.length), items: items },
      form: {
        subcategory_keys: usable.map(function(row) { return textOf_(row.subcategory_key); }),
        kinds:            kinds,
        frequencies:      frequencies,
        weekdays:         WEEKDAY_NAMES.map(function(name, i) { return { value: String(i + 1), label: name }; }),
        months:           MONTH_NAMES.map(function(name, i) { return { value: String(i + 1), label: name }; }),
        defaults:         { frequency: RECURRING_MONTHLY, day_of_month: '1', day_of_week: '1', month_of_year: String(Number(today.slice(5, 7))), start_on: today, end_on: '' },
        ends_by_account:  endsByAccount,
        name_placeholder: 'Rent - OakHill',
        amount_label:     'Expected amount',
        amount_label_in:  'Expected amount ({currency})',
        day_hint:         'A shorter month uses its last day.',
        end_hint:         'Empty means until stopped. For a loan: the final payment.',
        end_from_account: 'Taken from the account\u2019s end date. Change it if the last payment is another day.',
        payee_hint:       'Copied onto each transaction when you confirm.',
        empty_text:       'The category lists have not been set up yet. Set them up on Categories first.',
      },
    },
  };
}
