// =============================================================================
// LEDGER — Transactions: the tab; create, update, soft delete and one row in
// editable form. What the add form needs from get_options is in
// transactions-form.gs; the month list and the Transactions screen's payload
// are in transactions-view.gs.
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
  const limits = {}, terms = termsOn_(todayText_());
  Object.keys(terms).forEach(function(id) {
    const row = terms[id];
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

  // Confirming an expected item: the recurring transaction it belongs to must be there (said below, after
  // the entry's own checks), and says first which project it is for.
  const recurringId = textOf_(body.recurring_id);
  const recurring = recurringId === '' ? undefined : findRecurring_(readRecurring_(), recurringId);

  const accounts = readAccounts_();
  const checked = validateTransaction_(body, {
    categories: categoryIndex_(), scopes: scopeMembers_(), accounts: accounts,
    homeTimezone: settingValue_('home_timezone'), now: new Date(),
    payees: readPayees_(), currentPayeeId: '',
    beneficiaries: readLookup_('beneficiaries'), currentSplit: [], recurring: recurring,
  });
  if (checked.ok !== true) return checked;
  if (recurringId !== '' && recurring === undefined) return { ok: false, error: 'recurring_not_found' };
  if (recurring !== undefined) {
    const refused = confirmationFailure_(recurring, checked.transaction, '');
    if (refused !== null) return refused;
  }

  // Every check has passed: a payee typed for the first time is added now,
  // with the transaction, never without it.
  const payee = savePayeeFor_(checked);
  const row = transactionRow_(checked, { recurring_id: recurringId, request_id: requestId, import_ref: appRefs_()(textOf_(checked.transaction.occurred_at)) });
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
        payee_id: textOf_(row.payee_id), project_id: textOf_(row.project_id), description: row.description,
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
    homeTimezone: settingValue_('home_timezone'), now: new Date(), recurring: null, projects: readProjects_(),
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
    currentProjectId: textOf_(row.project_id), projects: context.projects,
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
  // A date changed into another month takes the transaction out of the list
  // the user came from: the answer says where it went (0.49).
  const monthBefore = wallTimeText_(row.occurred_at).slice(0, 7);
  const monthAfter = checked.transaction.occurred_at.slice(0, 7);
  const moved = monthAfter === monthBefore ? '' : ' It is now in ' + monthOption_(monthAfter).label + ', so it has left the list of ' + monthOption_(monthBefore).label + '.';
  // The split rows are replaced as a set, and the transaction's own
  // updated_at moves with them, so sync sees one change.
  writeObject_(transactionsSheet_(), stampUpdate_(Object.assign(row, checked.transaction, { recurring_id: plan.recurringId })));
  saveSplit_(row.id, checked.split);
  forgetTransactions_();
  console.log('updateTransaction_: id=' + row.id);
  // The accounts it touches now, then any it no longer touches: all have moved.
  return transactionResult_(row, [['from', checked.from], ['to', checked.to], ['before', before[0]], ['before', before[1]]], 'Changes saved.' + moved + payeeSentence_(payee), payee, checked.split);
}

// Why a transaction may not be the confirmation of a recurring transaction,
// or null. It has to be in the item's own subcategory, and its occurrence (the
// month it falls in, or the week for a weekly one) may not be confirmed
// already: a second confirmation would be paid and never shown. Nor may it be
// recorded already without Confirm. `ownId` is the transaction's own id when
// it is an edit, or when it is the one being tied (link_recurring).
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
  // Nor may it be recorded already by a transaction saved without Confirm
  // (occurrenceBook_): that one stands for it, and this would be a second.
  const day = transaction.occurred_at.slice(0, 10);
  const period = occurrencePeriod_(recurring, day);
  const dates = occurrencesIn_(recurring, period.from.slice(0, 7)).concat(period.to.slice(0, 7) === period.from.slice(0, 7) ? [] : occurrencesIn_(recurring, period.to.slice(0, 7)))
    .filter(function(date) { return date >= period.from && date <= period.to; });
  if (dates.length > 0) {
    const book = occurrenceBook_(readRecurring_());
    const taken = dates.map(function(date) { return book.of(recurring, date); })
      .filter(function(state) { return state.state === 'recorded' && String(state.transaction.id) !== ownId; });
    if (taken.length === dates.length) {
      return { ok: false, error: 'recurring_already_confirmed',
        message: name + ' is already recorded for that ' + (textOf_(recurring.frequency) === RECURRING_WEEKLY ? 'week' : 'month') + ': the transaction of '
          + shortDay_(wallTimeText_(taken[0].transaction.occurred_at).slice(0, 10)) + ' matches it. If this is another payment, add it as a transaction of its own.' };
    }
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
// are left as they are: they are ignored because the transaction is. Nothing
// brings it back; the marked row is how the sync learns of the delete.
function deleteTransaction_(body) {
  const row = findTransaction_(body.id);
  if (row === undefined) return { ok: false, error: 'transaction_not_found' };
  const accounts = readAccounts_();
  const refused = deleteFailure_(row, body.expected_updated_at, accounts);
  if (refused !== null) return refused;
  writeObject_(transactionsSheet_(), softDelete_(row));
  forgetTransactions_();
  console.log('deleteTransaction_: id=' + row.id);
  return transactionResult_(row, [['before', findAccount_(accounts, row.from_account_id)], ['before', findAccount_(accounts, row.to_account_id)]], 'Deleted.');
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
      project_id:      textOf_(row.project_id),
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
      // What a file of transactions knows it by (1.19); '' for a line of a bank statement.
      ref_text:        refText_(row) === '' ? '' : 'Ref ' + refText_(row),
      month:           occurredAt.slice(0, 7),
      note:            notes.join(' '),
    },
  };
}

// "It is this one": ties a transaction that is already there to the
// occurrence it paid, instead of saving a second one from Confirm. The
// transaction keeps everything it has and gains the recurring_id, so the
// occurrence is confirmed as if it had been saved from Confirm. It has to be
// one that confirms nothing yet, in the item's own subcategory and in the
// occurrence's own month (week), and the occurrence must still be expected.
function linkRecurring_(body) {
  const request = occurrenceRequest_(body);
  if (request.ok !== true) return request;
  const recurring = request.row, date = request.date;
  const transaction = findTransaction_(body.transaction_id);
  if (transaction === undefined) return { ok: false, error: 'transaction_not_found' };
  const at = wallTimeText_(transaction.occurred_at), day = at.slice(0, 10);
  const frozen = frozenFailure_(at);
  if (frozen !== null) return frozen;
  if (textOf_(transaction.recurring_id) !== '') return { ok: false, error: 'recurring_link_taken' };
  const period = occurrencePeriod_(recurring, date);
  if (day < period.from || day > period.to) return { ok: false, error: 'recurring_link_period' };
  const state = occurrenceBook_(readRecurring_()).of(recurring, date);
  if (state.state === 'skipped') return { ok: false, error: 'recurring_already_skipped' };
  if (state.state === 'recorded' && String(state.transaction.id) !== String(transaction.id)) return { ok: false, error: 'recurring_occurrence_done' };
  const refused = confirmationFailure_(recurring, { subcategory_key: textOf_(transaction.subcategory_key), occurred_at: at }, String(transaction.id));
  if (refused !== null) return refused;

  transaction.recurring_id = String(recurring.id);
  writeObject_(transactionsSheet_(), stampUpdate_(transaction));
  forgetTransactions_();
  console.log('linkRecurring_: id=' + recurring.id + ' date=' + date);
  return { ok: true, data: { id: String(recurring.id), date: date, transaction_id: String(transaction.id),
    message: textOf_(recurring.name) + ' is confirmed for ' + shortDay_(date) + ' by the transaction of ' + shortDay_(day) + '. Nothing new was saved.' } };
}
