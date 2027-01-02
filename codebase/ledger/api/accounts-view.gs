// =============================================================================
// LEDGER — Accounts: what get_options and view_categories need from accounts,
// the Accounts screen's payload (view_accounts) and check_balances. Reads only;
// the figures and the changes are in accounts-core.gs.
// =============================================================================

// ── get_options, view_categories: what they need from accounts ────────────────

// Active accounts for forms, in account-type order, then by name.
function accountOptions_() {
  const subtypes = subtypeIndex_();
  const order = function(row) {
    const subtype = subtypes[textOf_(row.subtype_key)];
    return subtype === undefined ? 9999 : Number(subtype.sort_order);
  };
  return readAccounts_().filter(isActive_).sort(function(a, b) {
    return order(a) - order(b) || textOf_(a.name).toLowerCase().localeCompare(textOf_(b.name).toLowerCase());
  }).map(function(row) {
    return { id: String(row.id), name: textOf_(row.name), subtype_key: textOf_(row.subtype_key), currency_code: textOf_(row.currency_code), project_id: textOf_(row.project_id) };
  });
}

// The open accounts a bank statement can be imported into: those of a type
// that has statements (statementTypes_), as accountOptions_ lists them.
function statementAccountOptions_() {
  const subtypes = subtypeIndex_();
  const types = statementTypes_();
  return accountOptions_().filter(function(account) {
    const subtype = subtypes[account.subtype_key];
    return subtype !== undefined && types.indexOf(textOf_(subtype.type_key)) !== -1;
  });
}

// Ids of the accounts a scope allows: active, with a subtype in the scope.
function eligibleAccountIds_(scope, accounts) {
  return accounts.filter(function(account) { return scope.subtype_keys.indexOf(account.subtype_key) !== -1; })
    .map(function(account) { return account.id; });
}

// Everything the account form draws: its lists, which terms each subtype
// shows, the hints and the values a new account starts with.
function accountFormOptions_(typeRows, currencyRows, accounts) {
  const guide = termGuide_();
  const types = [];
  typeRows.forEach(function(row) {
    const typeKey = textOf_(row.type_key);
    let type = types.find(function(t) { return t.type_key === typeKey; });
    if (type === undefined) {
      type = { type_key: typeKey, type_value: textOf_(row.type_value), opening_hint: openingHint_(typeKey), subtypes: [] };
      types.push(type);
    }
    const subtypeKey = textOf_(row.subtype_key);
    const fields = Object.prototype.hasOwnProperty.call(guide, subtypeKey) ? guide[subtypeKey] : [];
    type.subtypes.push({
      subtype_key: subtypeKey,
      subtype_value: textOf_(row.subtype_value),
      term_fields: fields,
      // The line under Terms: what it says depends on the kind of account.
      terms_hint: termsHint_(typeKey, fields),
    });
  });
  const currencies = currencyRows.filter(function(row) { return textOf_(row.currency_code) !== GOLD_CODE; }).map(function(row) {
    return { value: textOf_(row.currency_code), label: textOf_(row.currency_code) + ' \u00b7 ' + textOf_(row.currency_value) };
  });
  const display = settingValue_('display_currency');
  const unset = { value: '', label: 'Not set' };
  const termFields = termFieldDefs_().map(function(field) {
    const out = { key: field.key, label: field.label, input: field.input };
    if (field.key === 'rate_type') {
      out.options = [unset].concat(RATE_TYPE_VALUES.map(function(v) { return { value: v, label: v.charAt(0).toUpperCase() + v.slice(1) }; }));
    }
    if (field.key === 'linked_account_id') {
      out.options = [unset].concat(accounts.filter(function(a) { return a.subtype_key === PROPERTY_SUBTYPE; })
        .map(function(a) { return { value: a.id, label: a.name }; }));
    }
    return out;
  });
  const debts = types.filter(function(type) { return type.type_key === LIABILITY_TYPE; });
  return {
    types: types,
    // What the form offers when it is opened from Debts (0.77): the kinds of debt alone, on the first of them.
    debt: { type_key: LIABILITY_TYPE, subtype_key: debts.length > 0 && debts[0].subtypes.length > 0 ? debts[0].subtypes[0].subtype_key : '' },
    currencies: currencies,
    term_fields: termFields,
    tracking_hint: 'The day the opening balance was true.',
    project: projectChoice_(PROJECT_HINTS.account),
    ownership_hint: '100 unless jointly owned or owed. Above 0, up to 100.',
    defaults: {
      subtype_key: types.length > 0 && types[0].subtypes.length > 0 ? types[0].subtypes[0].subtype_key : '',
      currency_code: currencies.some(function(c) { return c.value === display; }) ? display : (currencies.length > 0 ? currencies[0].value : ''),
      ownership_percent: '100',
      opening_balance: '0',
      project_id: '',
    },
  };
}

// ── view_accounts ─────────────────────────────────────────────────────────────

// "1 Sep 2026"
function shortDay_(day) {
  return dayLabel_(day).split(' ').slice(1).join(' ');
}

// A stored number as the text a form field holds.
function fieldText_(value) {
  // A cell that is not a number (typed by hand in the sheet) fills the field with nothing, never with "NaN".
  return textOf_(value) === '' || !Number.isFinite(Number(value)) ? '' : String(Number(value));
}

// A group with more accounts than this starts closed.
const ACCOUNTS_SHOWN = 8;

// Not cached: it depends on today and on the latest rates.
function viewAccounts_() {
  const settings = readSettings_();
  const display = settings.display_currency;
  const today = Utilities.formatDate(new Date(), settings.home_timezone, 'yyyy-MM-dd');
  const money = moneyFormatter_();
  const subtypes = subtypeIndex_();
  const typeRows = bySortOrder_(readLookup_('account_types'));
  const actions = accountActions_();
  const words = accountWords_();
  const everyAccount = readAccounts_();

  const termsSets = termsHistory_(), termsOf = termsOn_(today, termsSets), nameOf = {};
  everyAccount.forEach(function(row) { nameOf[String(row.id)] = textOf_(row.name); });

  const groups = [];
  typeRows.forEach(function(row) {
    const key = textOf_(row.type_key);
    if (!groups.some(function(group) { return group.type_key === key; })) {
      groups.push({ type_key: key, type_value: textOf_(row.type_value), sum: 0, empty_text: 'None yet.', accounts: [] });
    }
  });

  const noRate = {};
  const heldIn = {};
  let count = 0;
  const order = function(row) { const s = subtypes[textOf_(row.subtype_key)]; return s === undefined ? 9999 : Number(s.sort_order); };
  everyAccount.filter(isActive_).sort(function(a, b) {
    return order(a) - order(b) || textOf_(a.name).toLowerCase().localeCompare(textOf_(b.name).toLowerCase());
  }).forEach(function(row) {
    const subtype = subtypes[textOf_(row.subtype_key)];
    const typeKey = accountTypeKey_(row);
    const group = groups.find(function(g) { return g.type_key === typeKey; });
    if (subtype === undefined || group === undefined) return;   // its subtype was removed from the sheet

    const currency = textOf_(row.currency_code);
    const share = ownershipOf_(row);
    const balance = balanceOf_(row);
    const valuation = latestValuation_(row, today);
    const value = valuation === null ? balance : valuedAt_(row, valuation);
    const terms = Object.prototype.hasOwnProperty.call(termsOf, String(row.id)) ? termsOf[String(row.id)] : null;
    const limit = terms === null || textOf_(terms.credit_limit) === '' ? null : Number(terms.credit_limit);

    let contribution = null;
    try { contribution = netWorthContribution_(row, today, display); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; }
    if (contribution !== null) group.sum += contribution;
    // What is owned, by the currency it is held in (0.48): your share, in the display currency.
    if (contribution !== null && typeKey !== LIABILITY_TYPE && contribution > 0) heldIn[currency] = roundMoney_((heldIn[currency] || 0) + contribution);

    const flags = [];
    if (typeKey === LIABILITY_TYPE && balance > 0) flags.push({ key: 'above_zero', label: 'Above zero', tone: 'warning' });
    if (typeKey === CASH_BANK_TYPE && balance < 0) flags.push({ key: 'negative', label: 'Negative', tone: 'warning' });
    if (limit !== null && -balance > limit) flags.push({ key: 'over_limit', label: 'Over limit', tone: 'danger' });

    const inDisplay = currency === display && share >= 100 ? ''
      : contribution === null ? 'no rate for ' + currency + ' yet'
      : money(contribution, display, 0) + (share < 100 ? ' yours' : ' in ' + display);
    const gain = valuation === null ? 0 : roundMoney_(value - balance);
    const line = [textOf_(row.institution), textOf_(subtype.subtype_value)];
    if (valuation !== null) {
      line.push('valued ' + shortDay_(valuation.valued_on));
      if (gain !== 0) line.push((gain > 0 ? 'gain ' : 'loss ') + money(Math.abs(gain), currency, 0));
      if (inDisplay !== '') line.push(inDisplay);
    }

    const reconcile = reconcileStatus_(row, money);
    const closeRefusal = closeRefusal_(row, today, money);
    const checkpointed = hasCheckpoint_(row);
    const moved = hasTransactions_(row) || checkpointed;
    const inUse = moved || isNamed_(row);
    const formTerms = {};
    termKeys_().forEach(function(key) {
      const stored = terms === null ? '' : terms[key];
      formTerms[key] = key === 'end_on' ? dayText_(stored) : (key === 'rate_type' || key === 'linked_account_id') ? textOf_(stored) : fieldText_(stored);
    });

    count++;
    group.accounts.push({
      id:            String(row.id),
      updated_at:    isoText_(row.updated_at),
      name:          textOf_(row.name),
      line:          line.filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      // What a row shows, and what it says when it is pressed (1.0).
      short:         textOf_(subtype.subtype_value),
      facts:         [['Institution', textOf_(row.institution)], ['Yours', share < 100 ? fieldText_(share) + '%' : ''],
        ['Valued', valuation === null ? '' : shortDay_(valuation.valued_on)], [gain > 0 ? 'Gain' : 'Loss', gain === 0 ? '' : money(Math.abs(gain), currency, 0)],
        ['Paid in', valuation === null ? '' : money(balance, currency, 0)], [currency === display ? 'Your share' : 'In ' + display, contribution === null || (currency === display && share >= 100) ? '' : money(contribution, display, 0)],
        ['Credit limit', limit === null || !Number.isFinite(limit) ? '' : money(limit, currency, 0)], ['Last reconciled', reconcile === null || reconcile.tone !== '' ? '' : shortDay_(reconcile.statement_date)]]
        .filter(function(fact) { return fact[1] !== ''; }).map(function(fact) { return { label: fact[0], text: fact[1] }; }),
      icon:          textOf_(subtype.icon),
      currency_code: currency,
      balance:       amountText_(balance),
      value:         amountText_(value),
      value_text:    money(value, currency),
      small_text:    valuation !== null ? 'paid in ' + money(balance, currency, 0) : inDisplay,
      gain:          valuation === null ? '' : amountText_(gain),
      contribution:  contribution === null ? '' : amountText_(contribution),
      flags:         flags,
      // Its latest reconciliation: null, or { tone, text } (reconcile-core.gs).
      reconcile:     reconcile === null ? null : { tone: reconcile.tone, text: reconcile.text },
      alert:         flags.some(function(flag) { return flag.key === 'negative' || flag.key === 'over_limit'; }),
      actions:       actions.filter(function(action) { return action.types.indexOf(typeKey) !== -1; }).map(function(action) { return action.key; }),
      locked_fields: checkpointed ? ['subtype_key', 'currency_code', 'tracking_from', 'opening_balance'] : inUse ? ['subtype_key', 'currency_code'] : [],
      locked_reason: checkpointed ? CHECKPOINTED_ACCOUNT_TEXT : moved ? 'Fixed: this account has transactions.' : inUse ? 'Fixed: a goal or a checked statement uses this account, or did before it was deleted.' : '',
      // Whether it can be closed now, and why not: said before anything is asked.
      close:         { allowed: closeRefusal === null, reason: closeRefusal === null ? '' : closeRefusal.message },
      // New terms from a day on, and what was in force before (accounts-terms.gs): null without terms.
      terms_change:  termsChange_(Object.prototype.hasOwnProperty.call(termsSets, String(row.id)) ? termsSets[String(row.id)] : [], nameOf, currency, money),
      form: {
        name:              textOf_(row.name),
        institution:       textOf_(row.institution),
        subtype_key:       textOf_(row.subtype_key),
        subtype_value:     textOf_(subtype.subtype_value),
        currency_code:     currency,
        ownership_percent: fieldText_(row.ownership_percent),
        tracking_from:     dayText_(row.tracking_from),
        opening_balance:   fieldText_(row.opening_balance),
        project_id:        textOf_(row.project_id),
        terms:             formTerms,
      },
    });
  });

  // The closed accounts: latest closed first, then by name. They are in no
  // total above; each says whether it can be opened again, and why not.
  const closed = everyAccount.filter(function(row) { return !isActive_(row); }).map(function(row) {
    const subtype = subtypes[textOf_(row.subtype_key)];
    const closedOn = dayText_(row.closed_on);
    const refusal = reopenRefusal_(row, everyAccount, subtypes);
    return {
      id:         String(row.id),
      updated_at: isoText_(row.updated_at),
      name:       textOf_(row.name),
      line:       [textOf_(row.institution), subtype === undefined ? '' : textOf_(subtype.subtype_value), closedOn === '' ? '' : 'closed ' + shortDay_(closedOn)]
        .filter(function(part) { return part !== ''; }).join(' \u00b7 '),
      icon:       subtype === undefined ? accountTypeIcon_('') : textOf_(subtype.icon),
      reopen:     { allowed: refusal === null, reason: refusal === null ? '' : refusal.message },
      _closedOn:  closedOn,
    };
  }).sort(function(a, b) {
    return a._closedOn > b._closedOn ? -1 : a._closedOn < b._closedOn ? 1 : a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  }).map(function(row) { delete row._closedOn; return row; });

  let netWorth = 0;
  groups.forEach(function(group) { netWorth += group.sum; });
  const missing = Object.keys(noRate);
  return {
    ok: true,
    data: {
      display_currency: display,
      today:            today,
      count:            count,
      // With nothing open: the words for a book with no account at all, or
      // for one whose accounts are all closed (they are listed under `closed`).
      empty_text:       closed.length > 0 ? words.none_open_text : words.empty_text,
      // Opens Import on a file of accounts (import-types.gs), since 0.40.
      import_action:    importEntry_('accounts'),
      // The screen's main button, beside its title (0.41).
      add_action:       { key: 'add', label: 'New account', icon: 'plus', primary: true },
      // The form's own words (the main button opens it as New account; a new one is saved with Add account), and the question asked before an account is closed.
      form:             { new_title: words.new_title, edit_title: words.edit_title, add_label: words.add_label, save_label: words.save_label, cancel_label: words.cancel_label, added_text: words.added_text },
      close_form:       { label: words.close_label, ask: words.close_ask, yes_label: words.close_yes, no_label: words.close_no },
      // The closed accounts, under a fold: none of them is in a
      // total or on a form. `action` is what each row offers.
      closed:           { title: words.closed_title, hint: words.closed_hint, count_text: String(closed.length), action: { key: 'reopen', label: words.reopen_label, icon: 'undo' },
        // Which of `actions` a closed account keeps: what was recorded in it can still be read (0.74).
        actions: ['transactions'], accounts: closed },
      // One line of facts (0.46): how many accounts, and how many are closed.
      sub:              count === 0 ? '' : screenFacts_([countText_(count, 'account', 'accounts'), closed.length === 0 ? '' : closed.length + ' closed']),
      net_worth:        explained_({ label: 'Net worth today', amount: amountText_(netWorth), text: money(netWorth, display, 0), icon: 'layers' }, netWorthInfo_(everyAccount)),
      note:             missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ' yet, so those accounts are left out of the totals. Fetch today\u2019s rates in Settings.',
      // Where that is done, drawn with the sentence when there is one (0.53): Settings, on its Rates section.
      note_link:        ratesLink_(),
      actions:          actions.map(function(action) {
        const out = { key: action.key, label: action.label, icon: action.icon };
        if (action.section !== undefined) out.section = action.section;
        return out;
      }),
      // The earliest day a new valuation takes: the cut-off once history has
      // left the sheet, else the app's first day. The date field starts there.
      valuation_form:   {
        date_label: 'Valued on', value_label: 'Worth today',
        earliest_on: currentCutoff_() === '' ? EARLIEST_DAY : currentCutoff_(),
        hint: currentCutoff_() === '' ? '' : 'On or after ' + cutoffLabel_(currentCutoff_()) + ': earlier history has left the sheet.',
      },
      // Small cards beside the groups (0.48): what is owned by group and by currency, and what is owed against it.
      side:             accountsSide_(groups, heldIn, money, display),
      groups:           groups.map(function(group) {
        return {
          type_key:    group.type_key,
          type_value:  group.type_value,
          type_icon:   accountTypeIcon_(group.type_key),
          total:       amountText_(group.sum),
          total_text:  money(group.sum, display, 0),
          // What the group's own heading says (0.43): how many accounts. Its total is in the strip above the groups, once.
          heading_text: group.accounts.length === 0 ? '' : countText_(group.accounts.length, 'account', 'accounts'),
          // A long group starts as one line (1.0): its total is in the strip.
          count_text:  String(group.accounts.length),
          open:        group.accounts.length <= ACCOUNTS_SHOWN,
          empty_text:  group.empty_text,
          accounts:    group.accounts,
        };
      }),
    },
  };
}

// The small cards beside the groups of accounts: each { title, rows: [{ label, bar, text, small }] }, drawn as
// Budget's are, with their pence as Budget's have; a share is of everything owned. A card with nothing to
// compare (one currency, nothing owed, nothing owned) is left out.
function accountsSide_(groups, heldIn, money, display) {
  const owned = groups.filter(function(group) { return group.type_key !== LIABILITY_TYPE && group.sum > 0; });
  let total = 0;
  owned.forEach(function(group) { total = roundMoney_(total + group.sum); });
  if (total <= 0) return [];
  const row = function(label, amount, small) {
    const share = amount / total * 100;
    return { label: label, bar: screenBar_(share, 'share', label + ': ' + wholePercentText_(share) + ' of what you own'), text: money(amount, display), small: small === undefined ? wholePercentText_(share) : small };
  };
  const cards = [{ key: 'owned', title: 'What you own', rows: owned.map(function(group) { return row(group.type_value, group.sum); }) }];
  const currencies = Object.keys(heldIn).sort(function(a, b) { return heldIn[b] - heldIn[a] || (a < b ? -1 : 1); });
  if (currencies.length > 1) cards.push({ key: 'currency', title: 'Held in', rows: currencies.map(function(code) { return row(code, heldIn[code]); }) });
  let owed = 0;
  groups.forEach(function(group) { if (group.type_key === LIABILITY_TYPE) owed = roundMoney_(owed - group.sum); });
  if (owed > 0) cards.push({ key: 'owed', title: 'What you owe', rows: [row('Against what you own', owed, wholePercentText_(owed / total * 100) + ' of it')] });
  return cards;
}

// "62%", "<1%": a share in whole per cent.
function wholePercentText_(share) {
  return share > 0 && share < 0.5 ? '<1%' : Math.round(share) + '%';
}

// ── check_balances ────────────────────────────────────────────────────────────

// Every account's balance as the sheet works it out, as exact decimal text.
// The local sync job compares these with the balances it computes in Postgres
// (Verify). Closed accounts are included; deleted ones are not.
function checkBalances_() {
  return {
    ok: true,
    data: {
      balances: readAccounts_().map(function(account) {
        return { account_id: textOf_(account.id), balance: amountText_(balanceOf_(account)) };
      }),
    },
  };
}
