// =============================================================================
// LEDGER — Recurring transactions: the Recurring screen's payload
// (view_recurring): what is expected in a month and whether each has happened,
// the three figures, everything that is set up, and what the form draws. Reads
// only: nothing here writes a row of any kind.
// =============================================================================

// One month: what is expected, by date, and whether each has happened; the
// three figures; everything that is set up; and what the form draws.
// A row is *done* when a transaction carries its recurring_id in the same
// month (same week for a weekly one), or when one saved without Confirm
// stands for it (its badge then says *recorded*: occurrenceBook_); *skipped*
// when the user left it out; else *due* when its day is today or earlier,
// else *upcoming*. The figures are of what is expected, in the display
// currency at the latest rate: they are a plan, not a record. A skipped row
// is in none of them.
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
      currency: currency, amount: amount, endOn: endOn, usable: usable, from: from, to: to,
      subcategory: category === null ? key : textOf_(category.subcategory_value),
      accountsText: [from, to].filter(function(a) { return a !== null; }).map(function(a) { return textOf_(a.name); }).join(' \u2192 '),
      endText: endOn === '' ? '' : 'ends ' + shortDay_(endOn),
      amountText: sign + money(amount, currency),
      tone: kind === INCOME_KIND ? 'pos' : '',
      payeeName: payeeId !== '' && Object.prototype.hasOwnProperty.call(payeeNames, payeeId) ? payeeNames[payeeId] : '',
    };
  };

  let income = 0, commitments = 0, skippedCount = 0, doneCount = 0, dueCount = 0;
  const frequencyLabel = {};
  frequencies.forEach(function(entry) { frequencyLabel[entry.value] = entry.label; });
  const repaidBy = {}, spentBy = {}, loanRepaidBy = {}, costBy = {};
  const rows = [];
  const recurring = readRecurring_();
  const book = occurrenceBook_(recurring);
  const acts = occurrenceActions_();
  const retired = {};
  readPayees_().forEach(function(payee) { if (!isActive_(payee)) retired[String(payee.id)] = true; });
  // What a transaction was for, as money in its own account's currency.
  const paidText = function(transaction, fallback) {
    const side = textOf_(transaction.from_account_id) !== '' ? 'from' : 'to';
    const account = Object.prototype.hasOwnProperty.call(accountOf, String(transaction[side + '_account_id'])) ? accountOf[String(transaction[side + '_account_id'])] : null;
    return money(Number(transaction[side + '_amount']) || 0, account === null ? fallback : textOf_(account.currency_code));
  };
  // A day before the cut-off is frozen history: nothing about it can be changed.
  const cutoff = currentCutoff_();
  const frozen = function(date) { return cutoff !== '' && date < cutoff; };
  const all = recurring.map(describe);
  all.forEach(function(item) {
    const row = item.row;
    occurrencesIn_(row, month).forEach(function(date) {
      const found = book.of(row, date);
      const match = found.transaction;
      // One that was switched off in the sheet keeps what happened and expects nothing new.
      if (match === null && !isActive_(row)) return;
      const skipped = found.state === 'skipped';
      const status = match !== null ? 'done' : skipped ? 'skipped' : date <= today ? 'due' : 'upcoming';
      // One that was skipped is not expected: it is in none of the figures.
      if (status === 'done') doneCount++;
      if (status === 'due') dueCount++;
      if (skipped) skippedCount++;
      else {
        if (item.kind === INCOME_KIND) income += inDisplay(item.amount, item.currency);
        if (item.toCard !== '') repaidBy[item.toCard] = (repaidBy[item.toCard] || 0) + inDisplay(item.amount, item.currency);
        else if (item.kind === SPENDING_KIND || item.key === RECURRING_DEBT_REPAYMENT) commitments += inDisplay(item.amount, item.currency);
        if (item.onCard !== '') spentBy[item.onCard] = (spentBy[item.onCard] || 0) + inDisplay(item.amount, item.currency);
        if (item.toLoan !== '') loanRepaidBy[item.toLoan] = (loanRepaidBy[item.toLoan] || 0) + inDisplay(item.amount, item.currency);
        if (item.onLoan !== '') costBy[item.onLoan] = (costBy[item.onLoan] || 0) + inDisplay(item.amount, item.currency);
      }

      const actualText = match === null ? '' : paidText(match, item.currency);
      const matchDay = match === null ? '' : wallTimeText_(match.occurred_at).slice(0, 10);
      const possible = status === 'due' && item.usable ? found.possible : null;
      const possibleDay = possible === null ? '' : wallTimeText_(possible.occurred_at).slice(0, 10);
      const weekly = textOf_(row.frequency) === RECURRING_WEEKLY;
      const payeeRetired = item.payeeName !== '' && retired[textOf_(row.payee_id)] === true;
      rows.push({
        key:         item.id + ':' + date,
        id:          item.id,
        date:        date,
        day:         String(Number(date.slice(8, 10))),
        month_short: monthShort,
        day_label:   dayLabel_(date),
        name:        item.name,
        line:        [item.subcategory, item.accountsText, weekly ? 'every week' : '', item.endText].filter(function(part) { return part !== ''; }).join(' \u00b7 '),
        // What a row shows and what it says when opened (recurring-groups.gs, 0.99).
        short:       item.accountsText,
        flag:        recurringFlag_(status, item.usable, possible !== null),
        end_small:   status === 'done' && actualText !== item.amountText.replace(/^[+\u2212]/, '') ? 'actual ' + actualText : '',
        facts:       recurringFacts_([['Category', item.subcategory], ['Account', item.accountsText], ['How often', scheduleText_(row)], ['Ends', item.endOn === '' ? '' : shortDay_(item.endOn)],
          ['Recorded', actualText], ['Payee', item.payeeName]]),
        kind_key:    item.kind,
        status:      status,
        // A due row has no badge: it shows Confirm instead. `recorded` is one a
        // transaction saved without Confirm stands for (occurrenceBook_).
        badge:       found.state === 'confirmed' ? screenBadge_('done', 'positive') : found.state === 'recorded' ? screenBadge_('recorded', 'positive')
          : skipped ? screenBadge_('skipped', 'neutral') : status === 'upcoming' ? screenBadge_('upcoming', 'neutral')
          : item.usable ? null : screenBadge_('needs editing', 'warning'),
        // The row in the columns of a wide window (0.46). Its status is always
        // said there, a due one included.
        cells: {
          detail:    item.endText,
          category:  item.subcategory,
          account:   item.accountsText,
          frequency: Object.prototype.hasOwnProperty.call(frequencyLabel, textOf_(row.frequency)) ? frequencyLabel[textOf_(row.frequency)] : '',
          status:    found.state === 'confirmed' ? screenBadgeCell_('Done', 'positive') : found.state === 'recorded' ? screenBadgeCell_('Recorded', 'positive')
            : skipped ? screenBadgeCell_('Skipped', 'neutral') : status === 'upcoming' ? screenBadgeCell_('Upcoming', 'neutral')
            : item.usable ? screenBadgeCell_('Due', 'warning') : screenBadgeCell_('Needs editing', 'warning'),
        },
        amount_text: item.amountText,
        small_text:  status === 'done' ? 'actual ' + actualText : skipped ? 'not expected' : 'expected',
        tone:        item.tone,
        // The transaction that stands for it, when there is one.
        transaction_id: match === null ? '' : String(match.id),
        // Said when the row is opened: how it came to be done, or what to look at first.
        note:        found.state === 'recorded' ? 'Recorded on ' + shortDay_(matchDay) + ' without Confirm: a transaction on the same account for the same amount.' + (frozen(date) ? '' : ' If that was something else, press Unlink.')
          : found.state === 'confirmed' ? 'Confirmed by the transaction of ' + shortDay_(matchDay) + '.'
          : skipped ? 'Skipped: it is not expected this time and is left out of the figures above.'
          : possible !== null ? 'A transaction of ' + paidText(possible, item.currency) + ' on ' + shortDay_(possibleDay) + ' may already be this one. Confirm shows it.' : '',
        // What can be done with this one occurrence beside Confirm.
        // One a transaction stands for by matching alone has its way out: "Unlink" (0.43).
        acts:        skipped ? [acts.unskip] : found.state === 'recorded' && !frozen(date) ? [acts.unlink] : status === 'due' || status === 'upcoming' ? [acts.skip] : [],
        // Where its transaction is (0.43): Transactions, on its month, with the row open.
        show:        match === null ? null : { label: SHOW_TRANSACTIONS_LABEL, icon: 'list', section: 'transactions', month: matchDay.slice(0, 7), open: String(match.id) },
        // What the add form starts from. Nothing is saved until the user saves it there.
        confirm:     status !== 'due' || !item.usable ? null : {
          label: 'Confirm', icon: 'check',
          // Why it is not one of Confirm all, or '' (recurring-confirm.gs, 1.2).
          alone: confirmAlone_(item.amount, item.from, item.to, possible, payeeRetired),
          updated_at: isoText_(row.updated_at),
          prefill: {
            recurring_id:    item.id,
            date:            date,
            name:            item.name,
            subcategory_key: item.key,
            from_account_id: textOf_(row.from_account_id),
            to_account_id:   textOf_(row.to_account_id),
            amount:          amountText_(item.amount),
            payee_name:      item.payeeName,
            // Its own project, or '': the form then goes by the account and the payee, as a save does.
            project_id:      openProjectId_(row.project_id),
            // The transaction it becomes says what it was for (0.43): the
            // recurring transaction's own name, there to be changed.
            description:     item.name,
            // The line under a payee that is retired, as match_payee words it for a typed name.
            payee_hint:      payeeRetired ? matchPayee_({ name: item.payeeName }).data.hint : '',
            // Empty means now.
            occurred_at:     date === today ? '' : date + RECURRING_CONFIRM_TIME,
            note:            'Confirming ' + item.name + ', expected ' + shortDay_(date) + '. Change anything that was different, then save.',
            back_label:      'Back to Recurring',
            // A transaction that may already be this one (occurrenceBook_): the
            // form warns before a second is saved, and offers to tie that one.
            possible:        possible === null ? null : {
              transaction_id: String(possible.id),
              text:  'A transaction of ' + paidText(possible, item.currency) + ' on ' + dayLabel_(possibleDay) + ' is already recorded for ' + item.subcategory
                + ' on the same account. If that was ' + item.name + ', do not save a second one: press \u201cIt is this one\u201d.',
              label: 'It is this one',
            },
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
    const lock = recurringLock_(row, book);
    const locked = lock.locked;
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
      short:       scheduleText_(row),
      facts:       recurringFacts_([['Category', item.subcategory], ['Account', item.accountsText], ['Ends', item.endOn === '' ? '' : shortDay_(item.endOn)], ['Payee', item.payeeName]]),
      flags:       ended(item) ? [screenBadge_('ended', 'neutral')] : !isActive_(row) ? [screenBadge_('off', 'neutral')] : [],
      amount_text: item.amountText,
      tone:        item.tone,
      actions:     recurringActions_().map(function(action) { return action.key; }),
      form: {
        name: item.name, subcategory_key: item.key,
        from_account_id: textOf_(row.from_account_id), to_account_id: textOf_(row.to_account_id),
        amount: fieldText_(row.amount), frequency: textOf_(row.frequency),
        day_of_month: textOf_(row.day_of_month), day_of_week: textOf_(row.day_of_week), month_of_year: textOf_(row.month_of_year),
        start_on: dayText_(row.start_on), end_on: item.endOn, payee_name: item.payeeName, project_id: textOf_(row.project_id),
      },
      note:          notes.join(' '),
      // Confirmed at least once: past months keep this amount.
      amount_locked: locked,
      locked_reason: locked ? 'It has been confirmed' + (lock.by === 'recorded' ? ' by a transaction recorded for it' : '') + ', so the amount stays. For a new amount, stop this one and add another.' : '',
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
  const termsNow = termsOn_(today);
  Object.keys(termsNow).forEach(function(id) {
    const terms = termsNow[id];
    const account = Object.prototype.hasOwnProperty.call(accountOf, String(terms.account_id)) ? accountOf[String(terms.account_id)] : null;
    const endOn = dayText_(terms.end_on);
    if (account !== null && endOn !== '' && accountTypeKey_(account) === LIABILITY_TYPE) endsByAccount[String(account.id)] = endOn;
  });

  // What the next twelve months take (recurring-costs.gs, 0.86), whatever month is looked at.
  const yearly = yearlyCost_(recurring, book, categories, today, money, inDisplay, function(row) {
    const id = textOf_(row.from_account_id);
    return Object.prototype.hasOwnProperty.call(accountOf, id) ? textOf_(accountOf[id].currency_code) : display;
  });

  const missing = Object.keys(noRate);
  // What Commitments is made of, and what is left out of it so that it is counted once.
  const commitmentsDetail = 'bills and debt repayments' + (split.cards > 0 ? '; ' + money(split.cards, display, 0) + ' to ' + split.words + ' is already counted as bills' : '')
    + (costRepaid > 0 ? '; ' + money(costRepaid, display, 0) + ' of the repayments pays interest and fees already counted as bills' : '');
  const whole = function(amount) { return (Number(amount) < 0 ? -1 : 1) * Number(Math.abs(Number(amount)).toFixed(0)); };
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
      // One line of facts (0.46): how many are expected, and where they stand.
      sub:              rows.length === 0 ? '' : screenFacts_([rows.length - skippedCount + ' expected', doneCount === 0 ? '' : doneCount + ' recorded',
        dueCount === 0 ? '' : dueCount + ' to confirm', skippedCount === 0 ? '' : skippedCount + ' skipped']),
      // The rules and how the figures are reached, behind the disclosure.
      how:              screenHow_(all.length === 0 ? [] : ['Nothing is posted until you confirm it.',
        'The figures are a plan: what is expected in ' + monthOption.label + ', in ' + display + ' at the latest rate.',
        skippedCount === 0 ? '' : skippedCount + ' skipped in ' + monthOption.label + (skippedCount === 1 ? ' is' : ' are') + ' left out of the figures.',
        // Shown to the whole unit, each rounded on its own: when they do not add up on screen, the sum is said to the penny (0.49).
        display === GOLD_CODE || whole(income) - whole(commitments) === whole(left) ? ''
          : 'Each figure is rounded on its own. To the penny: ' + money(income, display) + ' \u2212 ' + money(commitments, display) + ' = ' + money(left, display) + '.',
        yearly === null ? '' : yearly.how]),
      columns: [
        screenColumn_('date', 'Date', { kind: 'lead' }), screenColumn_('name', 'Name'), screenColumn_('category', 'Category'), screenColumn_('account', 'Account'),
        screenColumn_('frequency', 'Frequency'), screenColumn_('status', 'Status'), screenColumn_('amount', 'Amount', { numeric: true }), screenColumn_('actions', 'Actions', { kind: 'actions' }),
      ],
      note:             missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ', so those amounts are left out of the figures. Fetch today\u2019s rates in Settings.',
      // Where that is done, drawn with the sentence when there is one (0.53): Settings, on its Rates section.
      note_link:        ratesLink_(),
      figures: explainedIf_(all.length > 0, [
        figure('income', 'Expected income', income, 'pos', ''),
        // Under the figure, its few words; the whole sentence (`detail`) is said behind its "i" (1.17).
        explained_(Object.assign(figure('commitments', 'Commitments', commitments, '', 'bills and debt repayments'), { detail: commitmentsDetail }), commitmentsInfo_(commitmentsDetail)),
        // Red only when what is expected does not cover what is committed.
        explained_(figure('left', 'Left after commitments', left, left < 0 ? 'neg' : '', ''), leftAfterInfo_()),
      ]),
      count:      rows.length,
      empty_text: all.length === 0 ? 'Nothing is set up yet. Add your salary, rent, bills and repayments to see what each month expects.'
                                   : 'Nothing expected in ' + monthOption.label + '.',
      empty_icon: RECURRING_ICON,
      add_label:  'New recurring transaction',
      // Opens Import on a file of recurring transactions (import-types.gs), since 0.40.
      import_action: importEntry_('recurring'),
      actions:    recurringActions_(),
      rows:       rows,
      groups:     recurringGroups_(rows, month, today),
      confirm_all: recurringConfirmAll_(rows),
      subscriptions: yearly === null ? null : { title: yearly.title, count_text: yearly.count_text, text: yearly.text, rows: yearly.rows },
      all:        { title: 'Everything set up', count_text: String(items.length), items: items },
      form: {
        subcategory_keys: usable.map(function(row) { return textOf_(row.subcategory_key); }),
        kinds:            kinds,
        frequencies:      frequencies,
        weekdays:         WEEKDAY_NAMES.map(function(name, i) { return { value: String(i + 1), label: name }; }),
        months:           MONTH_NAMES.map(function(name, i) { return { value: String(i + 1), label: name }; }),
        defaults:         { frequency: RECURRING_MONTHLY, day_of_month: '1', day_of_week: '1', month_of_year: String(Number(today.slice(5, 7))), start_on: today, end_on: '' },
        ends_by_account:  endsByAccount,
        name_placeholder: 'Rent - Example Street',
        save_new_label: 'Add recurring transaction', save_label: 'Save changes',
        amount_label:     'Expected amount',
        amount_label_in:  'Expected amount ({currency})',
        day_hint:         'A shorter month uses its last day.',
        end_hint:         'Empty means until stopped. For a loan: the final payment.',
        end_from_account: 'Taken from the account\u2019s end date. Change it if the last payment is another day.',
        project:          projectChoice_(PROJECT_HINTS.recurring),
        payee_hint:       'Copied onto each transaction when you confirm.',
        empty_text:       'The category lists have not been set up yet. Set them up on Categories first.',
      },
    },
  };
}
