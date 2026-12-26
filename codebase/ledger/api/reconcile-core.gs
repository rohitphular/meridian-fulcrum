// =============================================================================
// LEDGER — Reconcile: prove that an account agrees with the bank's statement
// on a date, and remember that it did.
//   view_reconcile       what the form draws for one account
//   preview_reconcile    Ledger's balance at the end of the statement date
//                        beside the statement's, and the transactions to
//                        compare line by line; writes nothing
//   save_reconciliation  records it, and only when the two are equal
// Everything is in the account's own currency: nothing is converted. Nothing
// is ever adjusted to make the two agree: the transactions are corrected by
// the user. An account that is valued (an investment) is not reconciled, and
// neither is a closed one. No balance is ever logged.
// =============================================================================

function reconciliationsSheet_() {
  return getOrCreateSheet(RECONCILIATIONS_SHEET, RECONCILIATION_COLUMNS, { keyColumns: RECONCILIATION_KEY_COLUMNS });
}

// Every reconciliation that is not deleted, as { row, account_id, day,
// balance }, oldest statement first. Read once per data version. Reading never
// makes the tab: it first appears with the first reconciliation.
function readReconciliations_() {
  return accountMemo_('reconciliations', function() {
    if (existingSheet_(RECONCILIATIONS_SHEET) === null) return [];
    return liveRows_(sheetToObjects(reconciliationsSheet_())).map(function(row) {
      return { row: row, account_id: textOf_(row.account_id), day: dayText_(row.statement_date), balance: Number(row.statement_balance) };
    }).filter(function(entry) {
      return entry.account_id !== '' && entry.day !== '' && textOf_(entry.row.statement_balance) !== '' && Number.isFinite(entry.balance);
    }).sort(function(a, b) {
      if (a.day !== b.day) return a.day < b.day ? -1 : 1;
      const x = isoText_(a.row.created_at), y = isoText_(b.row.created_at);
      return x < y ? -1 : x > y ? 1 : 0;
    });
  });
}

function forgetReconciliations_() {
  delete ACCOUNT_MEMO_.reconciliations;
}

// One account's reconciliations, oldest statement first.
function reconciliationsOf_(account) {
  const id = String(account.id);
  return readReconciliations_().filter(function(entry) { return entry.account_id === id; });
}

// The account's balance at the end of `day`: where it starts (its checkpoint,
// or its opening balance) + everything received − everything sent up to and
// including that day. Null for a day the sheet can no longer answer for: one
// before the account's checkpoint, whose transactions have left the sheet.
function balanceAt_(account, day) {
  const id = String(account.id);
  const byAccount = readCheckpoints_().byAccount;
  const checkpoint = Object.prototype.hasOwnProperty.call(byAccount, id) ? byAccount[id] : null;
  const from = checkpoint === null ? '' : checkpoint.checkpoint_on;
  if (from !== '' && day < from) return null;
  let balance = checkpoint === null ? (Number(account.opening_balance) || 0) : checkpoint.balance;
  liveRows_(readTransactions_()).forEach(function(row) {
    const to = String(row.to_account_id) === id, sent = String(row.from_account_id) === id;
    if (!to && !sent) return;
    const on = transactionDay_(row);
    if (on > day || (from !== '' && on < from)) return;
    if (to) balance += Number(row.to_amount) || 0;
    if (sent) balance -= Number(row.from_amount) || 0;
  });
  return roundMoney_(balance);
}

// A sentence with its {name} places filled in. A function does the replacing,
// so a `$` in an account's name is only ever a `$`.
function reconcileFill_(text, values) {
  return String(text).replace(/\{(\w+)\}/g, function(whole, name) {
    return Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : whole;
  });
}

// "30 Nov"
function reconcileShortDay_(day) {
  return dayLabel_(day).split(' ').slice(1, 3).join(' ');
}

// ── The Accounts screen ───────────────────────────────────────────────────────

// Whether an account is one that is reconciled: a bank or cash account or a
// debt. An investment is known by its valuations instead.
function isReconcilable_(account) {
  const type = accountTypeKey_(account);
  return type === CASH_BANK_TYPE || type === LIABILITY_TYPE;
}

// What an Accounts row says about its latest reconciliation: null when it has
// none, else { tone, text, statement_date, difference }. Worked out when it is
// asked for: if what Ledger now holds for that date is not what the statement
// said (a transaction on or before it was changed, deleted or added since),
// the row says by how much. A date the sheet can no longer answer for is
// frozen history: nothing there can have changed.
function reconcileStatus_(account, money) {
  if (!isReconcilable_(account)) return null;
  const list = reconciliationsOf_(account);
  if (list.length === 0) return null;
  const words = reconcileWords_();
  const latest = list[list.length - 1];
  const now = balanceAt_(account, latest.day);
  const difference = now === null ? 0 : roundMoney_(now - latest.balance);
  if (difference === 0) {
    return { tone: '', statement_date: latest.day, difference: '0.00', text: reconcileFill_(words.row_reconciled, { date: shortDay_(latest.day) }) };
  }
  return {
    tone: 'warn', statement_date: latest.day, difference: amountText_(difference),
    text: reconcileFill_(words.row_broken, { date: reconcileShortDay_(latest.day), difference: money(Math.abs(difference), textOf_(account.currency_code)) }),
  };
}

// ── What a request holds ──────────────────────────────────────────────────────

// The account a request names, or the refusal: it must be there, open, and of
// a type that is reconciled.
function reconcileAccount_(accountId) {
  const account = findAccount_(readAccounts_(), accountId);
  if (account === undefined) return { ok: false, error: 'account_not_found' };
  const name = textOf_(account.name);
  if (!isActive_(account)) return { ok: false, error: 'account_closed', message: name + ' is closed, so it can no longer be reconciled.' };
  if (!isReconcilable_(account)) {
    return { ok: false, error: 'reconcile_account_valued', message: name + ' is known by its valuations, not by a statement balance. Add a valuation on Accounts instead.' };
  }
  return { ok: true, account: account };
}

// The first day a statement of this account can close on: not before the
// account was tracked, and not in history that has left the sheet.
function reconcileEarliest_(account) {
  const tracking = wallTimeText_(account.tracking_from).slice(0, 10);
  const cutoff = currentCutoff_();
  let earliest = EARLIEST_DAY;
  if (tracking !== '' && tracking > earliest) earliest = tracking;
  if (cutoff !== '' && cutoff > earliest) earliest = cutoff;
  return earliest;
}

// The account, the date and the balance of a request, checked, with how the
// date stands to the reconciliations the account has:
//   { ok: true, account, day, balance, list, latest (or null), prior (the one
//     the list of transactions starts after, or null), mode }
// `mode` is 'new' (later than every one: a new row), 'correct' (the same date
// as the latest: that row is corrected) or 'replace' (earlier than the latest
// and later than the one before it: the latest is replaced, and only when the
// request says so). Each refusal has its own sentence.
function reconcileInput_(body) {
  const found = reconcileAccount_(body.account_id);
  if (found.ok !== true) return found;
  const account = found.account;
  const name = textOf_(account.name);

  const day = cleanDay_(body.statement_date);
  if (day === '') return { ok: false, error: 'reconcile_date_invalid' };
  const range = dayOutOfRange_(day);
  if (range !== null) return range;
  if (day > todayText_()) return { ok: false, error: 'reconcile_date_future' };
  const tracking = wallTimeText_(account.tracking_from).slice(0, 10);
  if (tracking !== '' && day < tracking) {
    return { ok: false, error: 'reconcile_before_tracking',
      message: name + ' is tracked from ' + shortDay_(tracking) + '. Enter a statement date on or after that day, or move Tracking from back on Accounts.' };
  }
  const cutoff = currentCutoff_();
  if (cutoff !== '' && day < cutoff) {
    return { ok: false, error: 'reconcile_frozen',
      message: 'History before ' + cutoffLabel_(cutoff) + ' is frozen: it has left the sheet, so a statement that closes before then cannot be compared. Enter a date on or after ' + cutoffLabel_(cutoff) + '.' };
  }

  if (textOf_(body.statement_balance) === '') return { ok: false, error: 'reconcile_balance_invalid' };
  const typed = moneyField_(body.statement_balance, 'reconcile_balance_invalid');
  if (typed.ok !== true) return typed;

  const list = reconciliationsOf_(account);
  const latest = list.length === 0 ? null : list[list.length - 1];
  const before = list.length < 2 ? null : list[list.length - 2];
  let mode = 'new', prior = latest;
  if (latest !== null && day === latest.day) { mode = 'correct'; prior = before; }
  if (latest !== null && day < latest.day) {
    // Only the latest can be replaced: the new date has to stay after the one before it.
    if (before !== null && day <= before.day) {
      return { ok: false, error: 'reconcile_before_previous',
        message: name + ' is already reconciled to ' + shortDay_(before.day) + ' and to ' + shortDay_(latest.day) + '. Only the latest can be replaced: enter a date after ' + shortDay_(before.day) + '.' };
    }
    mode = 'replace';
    prior = before;
  }
  return { ok: true, account: account, day: day, balance: typed.value, list: list, latest: latest, prior: prior, mode: mode };
}

// The comparison both actions make: Ledger's balance at the end of the day
// beside the statement's, and the sentence that says how they stand.
function reconcileCompare_(input, money) {
  const words = reconcileWords_();
  const currency = textOf_(input.account.currency_code);
  const ledger = balanceAt_(input.account, input.day);
  const difference = roundMoney_(ledger - input.balance);
  const date = shortDay_(input.day);
  const values = { date: date, balance: money(ledger, currency), difference: money(Math.abs(difference), currency) };
  return {
    ledger: ledger, difference: difference, matches: difference === 0,
    text: reconcileFill_(difference === 0 ? words.matches_text : difference > 0 ? words.higher_text : words.lower_text, values),
  };
}

// The refusal for a date earlier than the latest reconciliation when the
// request does not say to replace it.
function reconcileReplaceRefusal_(input) {
  return {
    ok: false, error: 'reconcile_before_previous',
    message: textOf_(input.account.name) + ' is already reconciled to ' + shortDay_(input.latest.day) + ', which is later. Tick \u201c'
      + reconcileFill_(reconcileWords_().replace_label, { date: shortDay_(input.latest.day) }) + '\u201d to put this one in its place, or enter a later date.',
  };
}

// ── view_reconcile ────────────────────────────────────────────────────────────

// The last day of the month before `day`'s.
function previousMonthEnd_(day) {
  const first = new Date(day.slice(0, 7) + '-01T00:00:00Z');
  return new Date(first.getTime() - 86400000).toISOString().slice(0, 10);
}

// What the form draws for one account: its words, the date it starts on and
// the days it takes. Not cached: it depends on today.
function viewReconcile_(params) {
  const found = reconcileAccount_(params.account_id);
  if (found.ok !== true) return found;
  const account = found.account;
  const words = reconcileWords_();
  const money = moneyFormatter_();
  const currency = textOf_(account.currency_code);
  const today = todayText_();
  const earliest = reconcileEarliest_(account);
  const list = reconciliationsOf_(account);
  const latest = list.length === 0 ? null : list[list.length - 1];
  // Statements usually close at the end of a month: the last one that has
  // ended, unless the account cannot be, or already is, reconciled to it.
  let suggested = previousMonthEnd_(today);
  if (suggested < earliest || (latest !== null && suggested <= latest.day)) suggested = today;
  const status = reconcileStatus_(account, money);
  return {
    ok: true,
    data: {
      title: words.title,
      intro: reconcileFill_(words.intro, { account: textOf_(account.name) }),
      // The line under the title is facts (0.48): which account, and in what. (Where it stands is the first line
      // of the card.) What the screen is for is behind its disclosure, as on every screen.
      summary: screenFacts_([textOf_(account.name), currency]),
      how: { label: words.about_label, lines: [reconcileFill_(words.intro, { account: textOf_(account.name) })] },
      account: { id: String(account.id), name: textOf_(account.name), currency_code: currency },
      // The date the form starts on, and the days it takes.
      date: { label: words.date_label, value: suggested, earliest_on: earliest, latest_on: today },
      balance: {
        label: reconcileFill_(words.balance_label, { currency: currency }),
        hint: reconcileFill_(accountTypeKey_(account) === LIABILITY_TYPE ? words.debt_hint : words.balance_hint, { currency: currency }),
      },
      // Where the account stands; said as a warning when its latest
      // reconciliation no longer holds.
      notes: [{ tone: '', text: latest === null ? 'Not reconciled yet.' : 'Last reconciled to ' + shortDay_(latest.day) + ' at ' + money(latest.balance, currency) + '.' }]
        .concat(status !== null && status.tone === 'warn' ? [{ tone: 'warn', text: status.text + '.' }] : []),
      check_label: words.check_label, again_label: words.again_label,
      back: { label: words.back_label, section: 'accounts' },
    },
  };
}

// ── preview_reconcile ─────────────────────────────────────────────────────────

// The account's transactions after the reconciliation before this one (or
// from where the sheet's history of the account starts) up to the statement
// date, oldest first as a statement lists them, each with the balance after
// it. { start: { label, balance }, rows, count }.
function reconcileLines_(input, money) {
  const account = input.account, id = String(account.id);
  const currency = textOf_(account.currency_code);
  const byAccount = readCheckpoints_().byAccount;
  const checkpoint = Object.prototype.hasOwnProperty.call(byAccount, id) ? byAccount[id] : null;
  const priorBalance = input.prior === null ? null : balanceAt_(account, input.prior.day);
  let after = '', from = '', running, label;
  if (priorBalance !== null) {
    after = input.prior.day;
    running = priorBalance;
    label = 'Balance on ' + shortDay_(input.prior.day) + ', the last reconciliation before this one';
  } else if (checkpoint !== null) {
    from = checkpoint.checkpoint_on;
    running = checkpoint.balance;
    label = 'Balance brought forward to ' + shortDay_(checkpoint.checkpoint_on);
  } else {
    running = Number(account.opening_balance) || 0;
    const tracking = wallTimeText_(account.tracking_from).slice(0, 10);
    label = 'Opening balance' + (tracking === '' ? '' : ' on ' + shortDay_(tracking));
  }
  const start = { label: label, balance_text: money(running, currency) };

  const categories = categoryIndex_();
  const payeeNames = payeeNames_();
  const entries = liveRows_(readTransactions_()).filter(function(row) {
    if (String(row.to_account_id) !== id && String(row.from_account_id) !== id) return false;
    const on = transactionDay_(row);
    return on <= input.day && (after === '' || on > after) && (from === '' || on >= from);
  }).map(function(row) { return { row: row, at: wallTimeText_(row.occurred_at) }; }).sort(function(a, b) {
    if (a.at !== b.at) return a.at < b.at ? -1 : 1;
    const x = isoText_(a.row.created_at), y = isoText_(b.row.created_at);
    if (x !== y) return x < y ? -1 : 1;
    const i = textOf_(a.row.id), j = textOf_(b.row.id);
    return i < j ? -1 : i > j ? 1 : 0;
  });

  const rows = entries.map(function(entry) {
    const row = entry.row;
    const signed = (String(row.to_account_id) === id ? Number(row.to_amount) || 0 : 0) - (String(row.from_account_id) === id ? Number(row.from_amount) || 0 : 0);
    running = roundMoney_(running + signed);
    const key = textOf_(row.subcategory_key);
    const subcategory = Object.prototype.hasOwnProperty.call(categories, key) ? textOf_(categories[key].subcategory_value) : key;
    const payeeId = textOf_(row.payee_id);
    const payee = payeeId !== '' && Object.prototype.hasOwnProperty.call(payeeNames, payeeId) ? payeeNames[payeeId] : '';
    const description = textOf_(row.description);
    const day = entry.at.slice(0, 10);
    return {
      id: String(row.id),
      date: day,
      date_text: reconcileShortDay_(day),
      // Who it was with leads; without a payee, the description; else the subcategory.
      title: payee !== '' ? payee : description !== '' ? description : subcategory,
      line: [reconcileShortDay_(day), payee === '' && description === '' ? '' : subcategory, payee === '' ? '' : description]
        .filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      amount_text: (signed < 0 ? '\u2212' : '+') + money(Math.abs(signed), currency),
      tone: signed > 0 ? 'pos' : '',
      balance_text: money(running, currency),
    };
  });
  return { start: start, rows: rows.slice(-RECONCILE_LIST_CAP), count: rows.length };
}

// Says how the account stands against the statement. Writes nothing: no tab,
// no cache entry and no data version.
function previewReconcile_(body) {
  const input = reconcileInput_(body);
  if (input.ok !== true) return input;
  const words = reconcileWords_();
  const money = moneyFormatter_();
  const account = input.account;
  const currency = textOf_(account.currency_code);
  const compared = reconcileCompare_(input, money);
  const lines = reconcileLines_(input, money);
  const date = shortDay_(input.day);
  const hints = [];
  if (!compared.matches) {
    hints.push(words.cause_hint);
    if (accountTypeKey_(account) === LIABILITY_TYPE && input.balance > 0) hints.push(words.sign_hint);
  }
  console.log('previewReconcile_: matches=' + compared.matches + ' mode=' + input.mode + ' rows=' + lines.count);
  return {
    ok: true,
    data: {
      account: { id: String(account.id), name: textOf_(account.name), currency_code: currency },
      statement_date: input.day,
      statement_balance: amountText_(input.balance),
      ledger_balance: amountText_(compared.ledger),
      difference: amountText_(compared.difference),
      matches: compared.matches,
      // Green when they agree; a warning, never an alarm, when they do not.
      tone: compared.matches ? 'ok' : 'warn',
      status_text: compared.text,
      hint: hints.join(' '),
      facts: [
        { label: reconcileFill_(words.ledger_label, { date: date }), text: money(compared.ledger, currency), tone: '' },
        { label: words.statement_label, text: money(input.balance, currency), tone: '' },
        { label: words.difference_label, text: (compared.difference > 0 ? '+' : compared.difference < 0 ? '\u2212' : '') + money(Math.abs(compared.difference), currency), tone: compared.matches ? '' : 'warn' },
      ],
      previous_text: input.latest === null ? '' : 'Last reconciled to ' + shortDay_(input.latest.day) + ' at ' + money(input.latest.balance, currency) + '.',
      // Offered only for a date earlier than the latest reconciliation: the
      // screen sends back whether it was ticked.
      replace: input.mode !== 'replace' ? null : {
        label: reconcileFill_(words.replace_label, { date: shortDay_(input.latest.day) }),
        hint: 'This date is earlier than the latest reconciliation. Recording it takes that one\u2019s place.',
      },
      can_save: compared.matches,
      save_label: words.save_label,
      // What to do about a difference: the transactions are corrected, never the balance.
      links: compared.matches ? [] : [
        { label: words.add_label, icon: 'plus', section: 'add' },
        { label: words.import_label, icon: 'upload', section: 'import' },
      ],
      list_title: words.list_title,
      start: lines.start,
      rows: lines.rows,
      count: lines.count,
      empty_text: words.list_empty,
      truncated_text: lines.count > lines.rows.length ? 'Showing the last ' + lines.rows.length + ' of ' + lines.count + ', the ones nearest ' + date + '.' : '',
      end: { label: reconcileFill_(words.ledger_label, { date: date }), balance_text: money(compared.ledger, currency) },
    },
  };
}

// ── save_reconciliation ───────────────────────────────────────────────────────

// Records that the account agreed with its statement. Everything is worked
// out again here: nothing is taken from the preview. In this order, with
// nothing written until the last step:
//   1. the same save sent again (its answer was lost) is answered with the
//      row the first one made;
//   2. the account, the date and the balance, as the preview checks them;
//   3. a date earlier than the latest reconciliation needs `replace`;
//   4. Ledger's balance at the end of the date must equal the statement's.
function saveReconciliation_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  const money = moneyFormatter_();
  // Read again, under the lock: never from what an earlier request saw.
  forgetReconciliations_();
  if (request.id !== '') {
    const saved = readReconciliations_().find(function(entry) { return textOf_(entry.row.request_id).toLowerCase() === request.id; });
    if (saved !== undefined) {
      const account = findAccount_(readAccounts_(), saved.account_id);
      console.log('saveReconciliation_: already_saved=' + saved.row.id);
      return { ok: true, data: {
        id: String(saved.row.id), account_id: saved.account_id, statement_date: saved.day, already_saved: true,
        message: 'Already recorded' + (account === undefined ? '.' : ': ' + textOf_(account.name) + ' is reconciled to ' + shortDay_(saved.day) + ' at ' + money(saved.balance, textOf_(account.currency_code)) + '.'),
      } };
    }
  }

  const input = reconcileInput_(body);
  if (input.ok !== true) return input;
  if (input.mode === 'replace' && body.replace !== true) return reconcileReplaceRefusal_(input);
  const compared = reconcileCompare_(input, money);
  if (!compared.matches) {
    console.warn('saveReconciliation_: error=reconcile_not_matching');
    return { ok: false, error: 'reconcile_not_matching', message: compared.text + ' Nothing was recorded: correct the transactions, then compare again.' };
  }

  const account = input.account;
  const currency = textOf_(account.currency_code);
  const fields = { account_id: String(account.id), statement_date: input.day, statement_balance: input.balance, currency_code: currency, request_id: request.id };
  const sheet = reconciliationsSheet_();
  let row;
  if (input.mode === 'new') row = appendObject_(sheet, stampCreate_(fields));
  // The latest one is corrected in place: same id, a new updated_at.
  else row = writeObject_(sheet, stampUpdate_(Object.assign(input.latest.row, fields)));
  forgetReconciliations_();
  console.log('saveReconciliation_: id=' + row.id + ' mode=' + input.mode);
  return { ok: true, data: {
    id: String(row.id), account_id: String(account.id), statement_date: input.day,
    message: textOf_(account.name) + ' is reconciled to ' + shortDay_(input.day) + ' at ' + money(input.balance, currency) + '.',
  } };
}
