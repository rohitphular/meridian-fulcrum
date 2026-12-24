// =============================================================================
// LEDGER — Transactions: the tab; create, update, soft delete and one row in
// editable form; the month list and the Transactions screen's payload
// (filtered and searched here); what the add form needs from get_options.
// =============================================================================

function transactionsSheet_() {
  return getOrCreateSheet(TRANSACTIONS_SHEET, TRANSACTION_COLUMNS, { keyColumns: TRANSACTION_KEY_COLUMNS });
}

// Live category rows by subcategory_key, retired ones included.
function categoryIndex_() {
  const index = {};
  readLookup_('categories').forEach(function(row) { index[textOf_(row.subcategory_key)] = row; });
  return index;
}

// Subtype keys by scope_key.
function scopeMembers_() {
  const members = {};
  readLookup_('account_scopes').forEach(function(row) {
    const key = textOf_(row.scope_key);
    if (!Object.prototype.hasOwnProperty.call(members, key)) members[key] = [];
    members[key].push(textOf_(row.subtype_key));
  });
  return members;
}

// credit_limit by account id, for the accounts that have one.
function creditLimits_() {
  const limits = {};
  liveRows_(sheetToObjects(termsSheet_())).forEach(function(row) {
    if (textOf_(row.credit_limit) !== '' && Number.isFinite(Number(row.credit_limit))) limits[String(row.account_id)] = Number(row.credit_limit);
  });
  return limits;
}

// ── create_transaction ────────────────────────────────────────────────────────

function createTransaction_(body) {
  // A draft that was already saved is answered with the row it became, and
  // nothing is written: Save pressed again after its answer was lost.
  const requestId = textOf_(body.request_id).toLowerCase();
  if (requestId !== '' && !REQUEST_ID_PATTERN.test(requestId)) return { ok: false, error: 'request_id_invalid' };
  if (requestId !== '') {
    forgetTransactions_();
    const saved = liveRows_(readTransactions_()).find(function(row) { return textOf_(row.request_id).toLowerCase() === requestId; });
    if (saved !== undefined) return alreadySaved_(saved);
  }

  const accounts = readAccounts_();
  const checked = validateTransaction_(body, {
    categories: categoryIndex_(), scopes: scopeMembers_(), accounts: accounts,
    homeTimezone: settingValue_('home_timezone'), now: new Date(),
    payees: readPayees_(), currentPayeeId: '',
    beneficiaries: readLookup_('beneficiaries'), currentSplit: [],
  });
  if (checked.ok !== true) return checked;
  // Confirming an expected item: the recurring transaction it belongs to must be there.
  const recurringId = textOf_(body.recurring_id);
  const recurring = recurringId === '' ? undefined : findRecurring_(readRecurring_(), recurringId);
  if (recurringId !== '' && recurring === undefined) return { ok: false, error: 'recurring_not_found' };
  if (recurring !== undefined) {
    const refused = confirmationFailure_(recurring, checked.transaction, '');
    if (refused !== null) return refused;
  }

  // Every check has passed: a payee typed for the first time is added now,
  // with the transaction, never without it.
  const payee = savePayeeFor_(checked);
  const row = transactionRow_(checked, { recurring_id: recurringId, request_id: requestId });
  appendObject_(transactionsSheet_(), row);
  saveSplit_(row.id, checked.split);
  forgetTransactions_();
  console.log('createTransaction_: id=' + row.id);
  return transactionResult_(row, [['from', checked.from], ['to', checked.to]], 'Saved.' + payeeSentence_(payee), payee, checked.split);
}

// The row a checked transaction is stored as, stamped and not yet written.
// `checked` is what validateTransaction_ returned, after savePayeeFor_ has put
// the payee on it; `extra` is what the row carries besides (recurring_id,
// request_id, import_ref). Shared with the statement import (import-core.gs).
function transactionRow_(checked, extra) {
  return stampCreate_(Object.assign({ payee_id: '' }, checked.transaction, extra));
}

// The answer to a save whose draft is already a row: the same shape as the
// first answer, from the row as it is now, with `already_saved` set.
function alreadySaved_(row) {
  const accounts = readAccounts_();
  const categories = categoryIndex_();
  const key = textOf_(row.subcategory_key);
  const kind = Object.prototype.hasOwnProperty.call(categories, key) ? textOf_(categories[key].kind_key) : '';
  const payeeId = textOf_(row.payee_id);
  const names = payeeId === '' ? {} : payeeNames_();
  const payee = payeeId === '' ? null : { id: payeeId, name: Object.prototype.hasOwnProperty.call(names, payeeId) ? names[payeeId] : '', created: false, revived: false };
  const from = findAccount_(accounts, row.from_account_id), to = findAccount_(accounts, row.to_account_id);
  console.log('createTransaction_: already_saved=' + row.id);
  const result = transactionResult_(row, [['from', from === undefined ? null : from], ['to', to === undefined ? null : to]],
    'Already saved.', payee, splitOf_(row, kind, selfKey_(readLookup_('beneficiaries'))));
  result.data.already_saved = true;
  return result;
}

// What a saved change answers with: the new balance of each account touched,
// in a sentence, and what is worth a second look: a debt that money went into
// and is now above zero; an account that money left and is now past its credit
// limit. `touched` is [side, account row or null] pairs; only the sides 'from'
// and 'to' can warn. An account named twice is reported once.
// `payee` is what savePayeeFor_ returned: null, or the payee now on the row.
// `split` is who it is for as it was stored ([] or left out when nobody).
function transactionResult_(row, touched, lead, payee, split) {
  const money = moneyFormatter_();
  const limits = creditLimits_();
  const texts = transactionWarnings_();
  const balances = [];
  const warnings = [];
  const sentences = [];
  const seen = {};
  touched.forEach(function(pair) {
    const side = pair[0], account = pair[1];
    if (account === null || account === undefined) return;
    const id = String(account.id);
    if (Object.prototype.hasOwnProperty.call(seen, id)) return;
    seen[id] = true;
    const balance = balanceOf_(account);
    const text = money(balance, textOf_(account.currency_code));
    balances.push({ account_id: id, name: textOf_(account.name), balance: amountText_(balance), balance_text: text });
    sentences.push(textOf_(account.name) + ' is now ' + text + '.');
    if (side === 'to' && accountTypeKey_(account) === LIABILITY_TYPE && balance > 0) warnings.push('liability_above_zero');
    if (side === 'from' && Object.prototype.hasOwnProperty.call(limits, id) && -balance > limits[id]) warnings.push('over_credit_limit');
  });

  // The split as it was stored, said back when it is not just for yourself.
  const stored = Array.isArray(split) ? split : [];
  const beneficiaries = stored.length === 0 ? [] : readLookup_('beneficiaries');
  const whoFor = stored.length === 0 ? '' : whoForText_(stored, beneficiaryNames_(beneficiaries), selfKey_(beneficiaries));

  const occurredAt = wallTimeText_(row.occurred_at);
  return {
    ok: true,
    data: {
      id: row.id,
      transaction: {
        id: row.id, created_at: isoText_(row.created_at), updated_at: isoText_(row.updated_at), deleted_at: isoText_(row.deleted_at),
        occurred_at: occurredAt, timezone: row.timezone, subcategory_key: row.subcategory_key,
        from_account_id: row.from_account_id, from_amount: textOf_(row.from_amount) === '' ? '' : amountText_(row.from_amount),
        to_account_id: row.to_account_id, to_amount: textOf_(row.to_amount) === '' ? '' : amountText_(row.to_amount),
        payee_id: textOf_(row.payee_id), description: row.description,
      },
      payee: payee === undefined ? null : payee,
      beneficiaries: stored,
      who_for: whoFor,
      month: occurredAt.slice(0, 7),
      balances: balances,
      warnings: warnings,
      message: [lead].concat(sentences, whoFor === '' ? [] : ['For ' + whoFor + '.']).join(' '),
      warning_text: warnings.map(function(code) { return texts[code]; }).join(' '),
    },
  };
}

// ── update_transaction, delete_transaction, get_transaction ───────────────────

// The live row with this id, read fresh from the tab, or undefined.
function findTransaction_(id) {
  const wanted = textOf_(id);
  if (wanted === '') return undefined;
  forgetTransactions_();
  return liveRows_(readTransactions_()).find(function(row) { return String(row.id) === wanted; });
}

const STALE_TRANSACTION_TEXT = 'This transaction was changed somewhere else. The latest version is shown now; check it and try again.';

function staleTransaction_(row, expectedUpdatedAt) {
  const stale = checkFresh_(row, expectedUpdatedAt);
  if (stale !== null) stale.message = STALE_TRANSACTION_TEXT;
  return stale;
}

// What every check of a change to a transaction reads, read once however many
// transactions are checked (one for update_transaction, many for a selection:
// transactions-bulk.gs).
function editContext_() {
  const beneficiaries = readLookup_('beneficiaries');
  forgetSplits_();
  return {
    accounts: readAccounts_(), categories: categoryIndex_(), scopes: scopeMembers_(),
    beneficiaries: beneficiaries, self: selfKey_(beneficiaries), payees: readPayees_(),
    homeTimezone: settingValue_('home_timezone'), now: new Date(), recurring: null,
  };
}

// Everything update_transaction checks, in its order. Nothing is written and
// `row` is left as it is. Returns the refusal, or { ok: true, checked (what
// validateTransaction_ returned), recurringId (what the row carries after) }.
function updatePlan_(row, body, context) {
  const stale = staleTransaction_(row, body.expected_updated_at);
  if (stale !== null) return stale;
  // A transaction that is already in frozen history cannot be changed at all.
  const frozen = frozenFailure_(wallTimeText_(row.occurred_at));
  if (frozen !== null) return frozen;

  const closed = closedAccountFailure_(context.accounts, [row.from_account_id, row.to_account_id, body.from_account_id, body.to_account_id]);
  if (closed !== null) return closed;
  // The split it has now, as spending: kept when the edit names none.
  const categories = context.categories;
  const was = textOf_(row.subcategory_key);
  const currentSplit = splitOf_(row, Object.prototype.hasOwnProperty.call(categories, was) ? textOf_(categories[was].kind_key) : '', context.self);
  // A transaction keeps the timezone it was written in unless a new one is sent.
  const input = textOf_(body.timezone) === '' ? Object.assign({}, body, { timezone: textOf_(row.timezone) }) : body;
  const checked = validateTransaction_(input, {
    categories: categories, scopes: context.scopes, accounts: context.accounts,
    homeTimezone: context.homeTimezone, now: context.now,
    payees: context.payees, currentPayeeId: textOf_(row.payee_id),
    beneficiaries: context.beneficiaries, currentSplit: currentSplit,
  });
  if (checked.ok !== true) return checked;

  // It stays the confirmation of a recurring transaction only while it is
  // still that item's subcategory: moved to another, it is an ordinary
  // transaction and the item is expected again.
  const recurringId = textOf_(row.recurring_id) !== '' && checked.transaction.subcategory_key !== was ? '' : textOf_(row.recurring_id);
  // Moved to another month (or week), it may not land on an occurrence that
  // is confirmed already.
  if (recurringId !== '' && context.recurring === null) context.recurring = readRecurring_();
  const item = recurringId === '' ? undefined : findRecurring_(context.recurring, recurringId);
  if (item !== undefined && textOf_(item.subcategory_key) === checked.transaction.subcategory_key
      && checked.transaction.occurred_at.slice(0, 10) !== wallTimeText_(row.occurred_at).slice(0, 10)) {
    const refused = confirmationFailure_(item, checked.transaction, String(row.id));
    if (refused !== null) return refused;
  }
  return { ok: true, checked: checked, recurringId: recurringId };
}

// The whole row is replaced in place: same id, same created_at, a new
// updated_at. The same validation as a new transaction; a refused update
// leaves the row as it was.
function updateTransaction_(body) {
  const row = findTransaction_(body.id);
  if (row === undefined) return { ok: false, error: 'transaction_not_found' };
  const context = editContext_();
  const plan = updatePlan_(row, body, context);
  if (plan.ok !== true) return plan;
  const checked = plan.checked;
  const accounts = context.accounts;

  const payee = savePayeeFor_(checked);
  const before = [row.from_account_id, row.to_account_id].map(function(id) { return findAccount_(accounts, id); });
  // The split rows are replaced as a set, and the transaction's own
  // updated_at moves with them, so sync sees one change.
  writeObject_(transactionsSheet_(), stampUpdate_(Object.assign(row, checked.transaction, { recurring_id: plan.recurringId })));
  saveSplit_(row.id, checked.split);
  forgetTransactions_();
  console.log('updateTransaction_: id=' + row.id);
  // The accounts it touches now, then any it no longer touches: all have moved.
  return transactionResult_(row, [['from', checked.from], ['to', checked.to], ['before', before[0]], ['before', before[1]]], 'Changes saved.' + payeeSentence_(payee), payee, checked.split);
}

// Why a transaction may not be the confirmation of a recurring transaction,
// or null. It has to be in the item's own subcategory, and its occurrence (the
// month it falls in, or the week for a weekly one) may not be confirmed
// already: a second confirmation would be paid and never shown. `ownId` is
// the transaction's own id when it is an edit.
function confirmationFailure_(recurring, transaction, ownId) {
  const name = textOf_(recurring.name);
  if (transaction.subcategory_key !== textOf_(recurring.subcategory_key)) {
    return { ok: false, error: 'recurring_subcategory_mismatch',
      message: 'This confirms ' + name + ', so it keeps that category. To record something else, add it as a transaction of its own.' };
  }
  const match = matchOccurrence_(recurring, transaction.occurred_at.slice(0, 10));
  if (match !== null && String(match.id) !== ownId) {
    return { ok: false, error: 'recurring_already_confirmed',
      message: name + ' is already confirmed for that ' + (textOf_(recurring.frequency) === RECURRING_WEEKLY ? 'week' : 'month')
        + '. Edit the transaction that confirmed it, or add this one as a transaction of its own.' };
  }
  return null;
}

// The refusal when any of these accounts is closed, or null. A closed account
// was closed at zero and stays there: nothing that would move its balance is
// taken, whether that is a change, a removal or a new row. `ids` may hold
// empty and unknown ids; those are for the other checks.
function closedAccountFailure_(accounts, ids) {
  for (const id of ids) {
    if (textOf_(id) === '') continue;
    const account = findAccount_(accounts, id);
    if (account === undefined || isActive_(account)) continue;
    return {
      ok: false, error: 'account_closed',
      message: textOf_(account.name) + ' is closed, so its transactions can no longer be changed or deleted. A closed account cannot be opened again.',
    };
  }
  return null;
}

// The sentence a list row carries when one of its accounts is closed, or ''.
function closedAccountText_(accounts) {
  for (const account of accounts) {
    if (account === null || account === undefined || isActive_(account)) continue;
    return textOf_(account.name) + ' is closed, so this transaction can no longer be changed or deleted.';
  }
  return '';
}

// Why a transaction may not be deleted, or null: the copy the screen holds is
// out of date, it is in frozen history, or one of its accounts is closed.
// Shared by delete_transaction and the delete of a selection.
function deleteFailure_(row, expectedUpdatedAt, accounts) {
  const stale = staleTransaction_(row, expectedUpdatedAt);
  if (stale !== null) return stale;
  const frozen = frozenFailure_(wallTimeText_(row.occurred_at));
  if (frozen !== null) return frozen;
  return closedAccountFailure_(accounts, [row.from_account_id, row.to_account_id]);
}

// A soft delete: deleted_at is set and the row stays in the sheet. From then
// on liveRows_ keeps it out of every balance, total and list. Its split rows
// are left as they are: they are ignored because the transaction is, and
// count again when it is restored (restore_transactions). The answer carries
// `undo`: what the toast offers for a few seconds.
function deleteTransaction_(body) {
  const row = findTransaction_(body.id);
  if (row === undefined) return { ok: false, error: 'transaction_not_found' };
  const accounts = readAccounts_();
  const refused = deleteFailure_(row, body.expected_updated_at, accounts);
  if (refused !== null) return refused;
  writeObject_(transactionsSheet_(), softDelete_(row));
  forgetTransactions_();
  console.log('deleteTransaction_: id=' + row.id);
  const result = transactionResult_(row, [['before', findAccount_(accounts, row.from_account_id)], ['before', findAccount_(accounts, row.to_account_id)]], 'Deleted.');
  result.data.undo = undoOffer_([String(row.id)]);
  return result;
}

// One transaction as the form takes it: `amount` is the one the form asks for
// first, `amount2` the amount received when the two accounts hold different
// currencies (else ''). `note` says what must be chosen again before it can
// be saved: a category or an account that is no longer in use.
function getTransaction_(params) {
  const row = findTransaction_(params.id);
  if (row === undefined) return { ok: false, error: 'transaction_not_found' };
  const accounts = readAccounts_();
  const categories = categoryIndex_();
  const key = textOf_(row.subcategory_key);
  const category = Object.prototype.hasOwnProperty.call(categories, key) ? categories[key] : null;
  const hasFrom = textOf_(row.from_account_id) !== '', hasTo = textOf_(row.to_account_id) !== '';
  const from = hasFrom ? findAccount_(accounts, row.from_account_id) : undefined;
  const to = hasTo ? findAccount_(accounts, row.to_account_id) : undefined;
  const fromAmount = hasFrom ? amountText_(row.from_amount) : '', toAmount = hasTo ? amountText_(row.to_amount) : '';
  const twoCurrencies = from !== undefined && to !== undefined && textOf_(from.currency_code) !== textOf_(to.currency_code);
  const notes = [];
  if (category === null || !isActive_(category)) notes.push('Its category is no longer in use. Choose another before saving.');
  if ((hasFrom && (from === undefined || !isActive_(from))) || (hasTo && (to === undefined || !isActive_(to)))) notes.push('One of its accounts is closed. Choose another before saving.');
  const occurredAt = wallTimeText_(row.occurred_at);
  const payeeId = textOf_(row.payee_id);
  const payeeNames = payeeId === '' ? {} : payeeNames_();
  // Who it was for: each beneficiary with their share and their part of the
  // amount. A retired one is still listed, so the form can keep it.
  const beneficiaries = readLookup_('beneficiaries');
  const names = beneficiaryNames_(beneficiaries);
  const split = splitOf_(row, category === null ? '' : textOf_(category.kind_key), selfKey_(beneficiaries));
  const parts = beneficiaryAmounts_(Number(row.from_amount) || 0, split);
  const money = moneyFormatter_();
  const currency = from === undefined ? '' : textOf_(from.currency_code);
  return {
    ok: true,
    data: {
      id:              String(row.id),
      updated_at:      isoText_(row.updated_at),
      payee_id:        payeeId,
      payee_name:      Object.prototype.hasOwnProperty.call(payeeNames, payeeId) ? payeeNames[payeeId] : '',
      beneficiaries:   split.map(function(part, i) {
        const known = beneficiaries.find(function(entry) { return textOf_(entry.beneficiary_key) === part.beneficiary_key; });
        return {
          beneficiary_key:   part.beneficiary_key,
          beneficiary_value: Object.prototype.hasOwnProperty.call(names, part.beneficiary_key) ? names[part.beneficiary_key] : part.beneficiary_key,
          share_percent:     part.share_percent,
          amount:            amountText_(parts[i]),
          amount_text:       money(parts[i], currency),
          is_active:         known !== undefined && isActive_(known),
        };
      }),
      // The split as it is stored, in words, for the line under the chips.
      split_text:      split.length === 0 ? '' : WHO_FOR_SPLIT_TEXT.replace('{split}', splitText_(split, names)),
      subcategory_key: key,
      kind_key:        category === null ? '' : textOf_(category.kind_key),
      from_account_id: textOf_(row.from_account_id),
      from_amount:     fromAmount,
      to_account_id:   textOf_(row.to_account_id),
      to_amount:       toAmount,
      amount:          hasFrom ? fromAmount : toAmount,
      amount2:         twoCurrencies ? toAmount : '',
      occurred_at:     occurredAt.slice(0, 16),
      timezone:        textOf_(row.timezone),
      description:     textOf_(row.description),
      month:           occurredAt.slice(0, 7),
      note:            notes.join(' '),
    },
  };
}

// ── get_options: the add form ─────────────────────────────────────────────────

// Everything the add form draws. `categories` are the active rows in list
// order, `scopes` the resolved scopes with their eligible account ids,
// `accounts` the active accounts. Each subcategory carries the accounts its
// two sides may use, so the form never decides eligibility.
// `payees` is payeeOptions_(): the active payees, and per subcategory the ones
// used with it, most used first.
function addFormOptions_(categories, scopes, accounts, payees) {
  const payeeFields = payeeFields_();
  const payeeLists = payees === undefined ? { list: [], bySub: {} } : payees;
  const scopeOf = {};
  scopes.forEach(function(scope) { scopeOf[scope.scope_key] = scope; });
  const subtypes = subtypeIndex_();
  const subtypeName = function(key) { return Object.prototype.hasOwnProperty.call(subtypes, key) ? textOf_(subtypes[key].subtype_value) : key; };
  const icons = kindIcons_();
  const rules = kindRules_();

  // When each subcategory was last recorded.
  const lastUsed = {};
  liveRows_(readTransactions_()).forEach(function(row) {
    const key = textOf_(row.subcategory_key), at = isoText_(row.created_at);
    if (!Object.prototype.hasOwnProperty.call(lastUsed, key) || at > lastUsed[key]) lastUsed[key] = at;
  });

  const side = function(label, scopeKey) {
    if (scopeKey === '' || !Object.prototype.hasOwnProperty.call(scopeOf, scopeKey)) return null;
    const scope = scopeOf[scopeKey];
    return {
      label: label,
      account_ids: scope.account_ids,
      hint: scope.scope_value + ': ' + scope.subtype_keys.map(subtypeName).join(', ') + '.',
      empty_text: 'You have no account of this kind yet.',
    };
  };

  const kinds = [];
  let rows = [];
  ADD_FORM_KINDS.forEach(function(kindKey) {
    const ofKind = categories.filter(function(row) { return textOf_(row.kind_key) === kindKey; });
    if (ofKind.length === 0) return;
    kinds.push({ kind_key: kindKey, kind_value: textOf_(ofKind[0].kind_value), icon: icons[kindKey] });
    // Recently used first, then the rest in list order.
    const recent = ofKind.filter(function(row) { return Object.prototype.hasOwnProperty.call(lastUsed, textOf_(row.subcategory_key)); })
      .sort(function(a, b) { const x = lastUsed[textOf_(a.subcategory_key)], y = lastUsed[textOf_(b.subcategory_key)]; return x < y ? 1 : x > y ? -1 : 0; })
      .slice(0, RECENT_SUBCATEGORIES);
    rows = rows.concat(recent, ofKind.filter(function(row) { return recent.indexOf(row) === -1; }));
  });

  return {
    kinds: kinds,
    default_kind: kinds.some(function(kind) { return kind.kind_key === ADD_FORM_DEFAULT_KIND; }) ? ADD_FORM_DEFAULT_KIND : (kinds.length > 0 ? kinds[0].kind_key : ''),
    categories: rows.map(function(row) {
      const labels = sideLabels_(textOf_(row.kind_key));
      return {
        subcategory_key:   textOf_(row.subcategory_key),
        subcategory_value: textOf_(row.subcategory_value),
        category_key:      textOf_(row.category_key),
        category_value:    textOf_(row.category_value),
        kind_key:          textOf_(row.kind_key),
        kind_value:        textOf_(row.kind_value),
        necessity:         textOf_(row.necessity),
        description:       textOf_(row.description),
        icon:              textOf_(row.icon),
        from:              side(labels.from, textOf_(row.from_scope_key)),
        to:                side(labels.to, textOf_(row.to_scope_key)),
        rule_text:         Object.prototype.hasOwnProperty.call(rules, textOf_(row.kind_key)) ? rules[textOf_(row.kind_key)] : '',
        // Only spending says who it was for.
        who_for:           textOf_(row.kind_key) === SPENDING_KIND,
        // Null on the kinds that take no payee. `ids` lead the suggestions.
        payee:             !Object.prototype.hasOwnProperty.call(payeeFields, textOf_(row.kind_key)) ? null : {
          label:       payeeFields[textOf_(row.kind_key)].label,
          placeholder: payeeFields[textOf_(row.kind_key)].placeholder,
          ids:         Object.prototype.hasOwnProperty.call(payeeLists.bySub, textOf_(row.subcategory_key)) ? payeeLists.bySub[textOf_(row.subcategory_key)] : [],
        },
      };
    }),
    accounts: accounts.map(function(account) {
      return {
        id: account.id,
        label: account.name + ' \u00b7 ' + subtypeName(account.subtype_key) + ' \u00b7 ' + account.currency_code,
        amount_label: 'Amount (' + account.currency_code + ')',
        // A transfer between two currencies asks for both amounts.
        currency_code:  account.currency_code,
        sent_label:     'Amount sent (' + account.currency_code + ')',
        received_label: 'Amount received (' + account.currency_code + ')',
      };
    }),
    payees: payeeLists.list,
    payee_hint: PAYEE_HINT,
    who_for: whoForOptions_(),
    amount_label: 'Amount',
    // Shown under the second amount: a hint about what was typed, never stored.
    rate_text: 'Implied rate: 1 {from} = {rate} {to}',
    rate_hint: 'Enter both amounts as they really were. No rate is stored.',
    other_empty_text: 'You have no second account of this kind yet.',
    timezone: settingValue_('home_timezone'),
    // The earliest moment the When field takes: the cut-off, or '' while nothing is frozen.
    earliest_at: currentCutoff_() === '' ? '' : currentCutoff_() + 'T00:00',
    empty_text: 'The category lists have not been set up yet. Set them up on Categories first.',
    accounts_link: 'Add an account',
  };
}

// ── view_months ───────────────────────────────────────────────────────────────

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// 'yyyy-MM' as { month, label: 'December 2026', short_label: 'Dec 2026' }.
function monthOption_(month) {
  const name = MONTH_NAMES[Number(month.slice(5, 7)) - 1];
  return { month: month, label: name + ' ' + month.slice(0, 4), short_label: name.slice(0, 3) + ' ' + month.slice(0, 4) };
}

function isMonth_(value) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(textOf_(value));
}

function currentMonth_() {
  return todayText_().slice(0, 7);
}

// The months that have transactions, newest first, for the month picker. The
// current month is always there, so the picker has somewhere to stand, and
// the month after it once a recurring transaction or a budget target exists.
// Nothing before the cut-off: those months have left the sheet.
// Not cached: it depends on today.
function viewMonths_() {
  const current = currentMonth_();
  const seen = {};
  seen[current] = true;
  // With anything recurring set up, next month is there to look ahead to.
  if (readRecurring_().length > 0 || readBudgets_(budgetsSheet_()).length > 0) seen[nextMonth_(current)] = true;
  liveRows_(readTransactions_()).forEach(function(row) {
    const month = wallTimeText_(row.occurred_at).slice(0, 7);
    if (isMonth_(month)) seen[month] = true;
  });
  // Months before the cut-off are no longer whole in the sheet: they are not offered.
  const first = currentCutoff_().slice(0, 7);
  const months = Object.keys(seen).filter(function(month) { return month >= first; });
  return { ok: true, data: { current: current, months: months.sort().reverse().map(monthOption_) } };
}

// ── view_transactions ─────────────────────────────────────────────────────────

// What the list and the export (export-core.gs) both read: the lookups a row
// is named by. Each tab is read once.
function transactionListContext_() {
  const categories = categoryIndex_();
  const accountOf = {};
  readAccounts_().forEach(function(row) { accountOf[String(row.id)] = row; });
  const payeeNames = payeeNames_();
  const beneficiaries = readLookup_('beneficiaries');
  // The kinds, named as the lookups name them.
  const kindNames = {};
  Object.keys(categories).forEach(function(key) { kindNames[textOf_(categories[key].kind_key)] = textOf_(categories[key].kind_value); });
  return {
    display: settingValue_('display_currency'),
    categories: categories, accountOf: accountOf, kindNames: kindNames,
    beneficiaryNames: beneficiaryNames_(beneficiaries), self: selfKey_(beneficiaries),
    payeeOf: function(row) {
      const id = textOf_(row.payee_id);
      return id !== '' && Object.prototype.hasOwnProperty.call(payeeNames, id) ? payeeNames[id] : '';
    },
    categoryOf: function(row) {
      const key = textOf_(row.subcategory_key);
      return Object.prototype.hasOwnProperty.call(categories, key) ? categories[key] : null;
    },
    accountFor: function(id) { return Object.prototype.hasOwnProperty.call(accountOf, String(id)) ? accountOf[String(id)] : null; },
  };
}

// What a request narrows the list by, as the server understands it. A filter
// the server does not know is ignored.
function transactionFilter_(params, context) {
  const has = function(object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  const filter = {
    kind: has(context.kindNames, textOf_(params.kind)) ? textOf_(params.kind) : '',
    sub: has(context.categories, textOf_(params.subcategory_key)) ? textOf_(params.subcategory_key) : '',
    who: textOf_(params.beneficiary) !== '' && has(context.beneficiaryNames, textOf_(params.beneficiary)) ? textOf_(params.beneficiary) : '',
    search: textOf_(params.q),
  };
  filter.needle = filter.search.toLowerCase();
  filter.filtered = filter.kind !== '' || filter.sub !== '' || filter.who !== '' || filter.needle !== '';
  return filter;
}

// The transactions that are not deleted and match, newest first, each as
// { row, at (its wall time), category (its row, or null), split }. `month` is
// yyyy-MM, or '' for every month the sheet holds. The Transactions list and
// the export both take their rows from here, so they are the same rows.
function matchingTransactions_(context, filter, month) {
  return liveRows_(readTransactions_()).map(function(row) {
    return { row: row, at: wallTimeText_(row.occurred_at), category: context.categoryOf(row) };
  }).filter(function(entry) {
    if (month !== '' && entry.at.slice(0, 7) !== month) return false;
    const category = entry.category;
    entry.split = splitOf_(entry.row, category === null ? '' : textOf_(category.kind_key), context.self);
    if (filter.who !== '' && !entry.split.some(function(part) { return part.beneficiary_key === filter.who; })) return false;
    if (filter.kind !== '' && (category === null || textOf_(category.kind_key) !== filter.kind)) return false;
    if (filter.sub !== '' && textOf_(entry.row.subcategory_key) !== filter.sub) return false;
    if (filter.needle === '') return true;
    const name = category === null ? textOf_(entry.row.subcategory_key) : textOf_(category.subcategory_value);
    return [context.payeeOf(entry.row), textOf_(entry.row.description), name].some(function(text) { return text.toLowerCase().indexOf(filter.needle) !== -1; });
  }).sort(function(a, b) {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    const x = isoText_(a.row.created_at), y = isoText_(b.row.created_at);
    if (x !== y) return x < y ? 1 : -1;
    // Entered in the same instant: by id, so the copy in Postgres lists them in the same order.
    const i = textOf_(a.row.id), j = textOf_(b.row.id);
    return i < j ? -1 : i > j ? 1 : 0;
  });
}

// One transaction as a list row draws it. `entry` is { row, at, category,
// split } (matchingTransactions_). Shared by the month's list and Recently
// deleted, so a transaction reads the same in both.
function listRow_(context, entry, money) {
  const row = entry.row;
  const category = entry.category;
  const kind = category === null ? '' : textOf_(category.kind_key);
  const from = context.accountFor(row.from_account_id), to = context.accountFor(row.to_account_id);
  const fromCurrency = from === null ? '' : textOf_(from.currency_code);
  const toCurrency = to === null ? '' : textOf_(to.currency_code);
  const fromAmount = Number(row.from_amount) || 0, toAmount = Number(row.to_amount) || 0;
  const hasFrom = textOf_(row.from_account_id) !== '', hasTo = textOf_(row.to_account_id) !== '';
  // One account: money in is +, money out is −. Two accounts: no sign.
  const sign = hasFrom && hasTo ? '' : hasFrom ? '\u2212' : '+';
  const subcategory = category === null ? textOf_(row.subcategory_key) : textOf_(category.subcategory_value);
  const description = textOf_(row.description);
  const payeeName = context.payeeOf(row);
  const accountsText = [from, to].filter(function(a) { return a !== null; }).map(function(a) { return textOf_(a.name); }).join(' \u2192 ');
  // Empty when the spend was just for you.
  const whoFor = whoForText_(entry.split, context.beneficiaryNames, context.self);
  return {
    id:          String(row.id),
    updated_at:  isoText_(row.updated_at),
    kind_key:    kind,
    icon:        category === null ? 'dot' : textOf_(category.icon),
    // Who it was with leads; without a payee, the description; else the subcategory.
    payee_name:  payeeName,
    title:       payeeName !== '' ? payeeName : description === '' ? subcategory : description,
    who_for:     whoFor,
    line:        [payeeName === '' && description === '' ? '' : subcategory, accountsText, payeeName === '' ? '' : description, whoFor === '' ? '' : 'for ' + whoFor]
      .filter(function(part) { return part !== ''; }).join(' \u00b7 '),
    amount_text: sign + (hasFrom ? money(fromAmount, fromCurrency) : money(toAmount, toCurrency)),
    small_text:  hasFrom && hasTo && fromCurrency !== toCurrency ? '\u2192 ' + money(toAmount, toCurrency) : '',
    tone:        kind === INCOME_KIND ? 'pos' : '',
    // Why this row can be neither edited nor deleted, or '' when it can:
    // the screen offers Edit and Delete, and a tick in a selection, only
    // where this is empty.
    locked_text: closedAccountText_([from, to]),
  };
}

// What a list row offers besides Edit and Delete. Repeat opens the add form
// filled in from this transaction, dated now: only where the form can take it
// (its category is in use, its accounts are open).
function rowActions_(entry, from, to) {
  const category = entry.category;
  if (category === null || !isActive_(category) || ADD_FORM_KINDS.indexOf(textOf_(category.kind_key)) === -1) return [];
  if ([from, to].some(function(account) { return account !== null && !isActive_(account); })) return [];
  return [{ key: 'repeat', label: 'Repeat', icon: 'repeat' }];
}

// One month, newest first, grouped by day, every row ready to render. A month
// is decided by occurred_at as it was written, in its own timezone: 23:30 on
// the 31st belongs to that month wherever the server is.
// `kind`, `subcategory_key` and `beneficiary` (a beneficiary_key: spending
// that was at least partly for them) are exact filters, `q` is text looked for in
// the payee, the description and the subcategory name, any case. A filter the server does
// not know is ignored. The count and the totals are of the rows that match;
// at most TRANSACTION_LIST_CAP of them are sent, newest first.
// Not cached: totals depend on the rates and the display currency.
function viewTransactions_(params) {
  const context = transactionListContext_();
  const display = context.display;
  const month = isMonth_(params.month) ? textOf_(params.month) : currentMonth_();
  const money = moneyFormatter_();
  const categories = context.categories;
  const accountOf = context.accountOf;
  const beneficiaryNames = context.beneficiaryNames;

  // The kinds the filter offers, in form order.
  const kindNames = context.kindNames;
  const kinds = [{ kind_key: '', kind_value: 'All kinds' }].concat(ADD_FORM_KINDS.filter(function(key) {
    return Object.prototype.hasOwnProperty.call(kindNames, key);
  }).map(function(key) { return { kind_key: key, kind_value: kindNames[key] }; }));

  const filter = transactionFilter_(params, context);
  const kindFilter = filter.kind, subFilter = filter.sub, whoFilter = filter.who, search = filter.search, filtered = filter.filtered;
  const rows = matchingTransactions_(context, filter, month);

  const noRate = {};
  // An amount in the display currency at the rate on its own date, rounded to
  // the penny before it is added to anything (as Home and Budget do, so the
  // three screens show the same totals), or null.
  const inDisplay = function(amount, currency, day) {
    try { return roundMoney_(convert_(amount, currency, display, day)); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; return null; }
  };

  let income = 0, spending = 0;
  const days = [];
  rows.forEach(function(entry, index) {
    const row = entry.row;
    const day = entry.at.slice(0, 10);
    const category = entry.category;
    const kind = category === null ? '' : textOf_(category.kind_key);
    const from = Object.prototype.hasOwnProperty.call(accountOf, String(row.from_account_id)) ? accountOf[String(row.from_account_id)] : null;
    const to = Object.prototype.hasOwnProperty.call(accountOf, String(row.to_account_id)) ? accountOf[String(row.to_account_id)] : null;
    const fromCurrency = from === null ? '' : textOf_(from.currency_code);
    const toCurrency = to === null ? '' : textOf_(to.currency_code);
    const fromAmount = Number(row.from_amount) || 0, toAmount = Number(row.to_amount) || 0;

    // Totals are of every row that matches, shown or not.
    let spent = 0;
    if (kind === INCOME_KIND && to !== null) {
      const amount = inDisplay(toAmount, toCurrency, day);
      if (amount !== null) income += amount;
    }
    if (kind === SPENDING_KIND && from !== null) {
      const amount = inDisplay(fromAmount, fromCurrency, day);
      if (amount !== null) { spending += amount; spent = amount; }
    }
    let group = days.length > 0 ? days[days.length - 1] : null;
    // Past the cap a row is not listed, but the last day that is listed still
    // says what the whole day spent, not what the rows above it add up to.
    if (index >= TRANSACTION_LIST_CAP) {
      if (group !== null && group.day === day) group.spent += spent;
      return;
    }

    if (group === null || group.day !== day) {
      group = { day: day, label: dayLabel_(day).split(' ').slice(0, 3).join(' '), spent: 0, rows: [] };
      days.push(group);
    }
    group.spent += spent;

    group.rows.push(Object.assign(listRow_(context, entry, money), {
      // What the row offers besides Edit and Delete; none on a row that cannot be changed.
      actions: rowActions_(entry, from, to),
    }));
  });

  const missing = Object.keys(noRate);
  const count = rows.length;
  const truncated = count > TRANSACTION_LIST_CAP;
  const monthLabel = monthOption_(month).label;
  return {
    ok: true,
    data: {
      month:            month,
      month_label:      monthLabel,
      display_currency: display,
      count:            count,
      summary:          count === 0 ? '' : count + (count === 1 ? ' transaction' : ' transactions') + ' \u00b7 in ' + money(income, display, 0) + ' \u00b7 out ' + money(spending, display, 0),
      note:             missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ' on some of these dates, so those amounts are left out of the totals.',
      empty_text:       filtered ? 'Nothing in ' + monthLabel + ' matches.' : 'Nothing recorded in ' + monthLabel + '.',
      // What the list was narrowed by, as the server understood it, and the
      // words the controls show.
      filtered:         filtered,
      filter: {
        kind:              kindFilter,
        q:                 search,
        subcategory_key:   subFilter,
        subcategory_value: subFilter === '' ? '' : textOf_(categories[subFilter].subcategory_value),
        beneficiary:       whoFilter,
        beneficiary_value: whoFilter === '' ? '' : 'For ' + beneficiaryNames[whoFilter],
      },
      kinds:            kinds,
      search_label:     'Search payee, description, subcategory',
      // What can be started from this screen: each opens a section of the app.
      // `export` instead of a section: the choices of what to export, each
      // sent back as export_transactions' `scope` (export-core.gs). `mode`
      // 'select' turns the list into a selection (`bulk` says what a selection
      // can do); `view` 'deleted' opens Recently deleted. Neither is offered
      // on an empty list: there is nothing to tick, and the way to what was
      // deleted stays.
      actions:          [{ key: 'import', label: IMPORT_TITLE, icon: 'doc', section: 'import' }, exportAction_()]
        .concat(count === 0 ? [] : [{ key: 'select', label: 'Select', icon: 'check', mode: 'select' }])
        .concat([{ key: 'deleted', label: DELETED_TITLE, icon: 'trash', view: 'deleted' }]),
      bulk:             bulkOffer_(),
      truncated:        truncated,
      truncated_text:   truncated ? 'Showing the newest ' + TRANSACTION_LIST_CAP + ' of ' + count + '. Narrow the list to see the rest.' : '',
      totals: {
        income:   { amount: amountText_(income), text: money(income, display, 0) },
        spending: { amount: amountText_(spending), text: money(spending, display, 0) },
      },
      days: days.map(function(group) {
        const spent = roundMoney_(group.spent);
        return { day: group.day, label: group.label, spent_text: spent === 0 ? '' : 'spent ' + money(spent, display), rows: group.rows };
      }),
    },
  };
}
