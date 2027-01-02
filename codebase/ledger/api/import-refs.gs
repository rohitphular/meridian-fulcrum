// =============================================================================
// LEDGER — Import: the Ref column of a transactions file (since 0.59). A Ref is
// a name the person gives a row, once. It is kept on the transaction, so the
// row is known again however much of it is corrected in the file: importing the
// file again changes that transaction instead of adding a second one.
// It is stored in import_ref, where a row without one keeps the reference made
// from its own contents (importLineRef_); the prefix says which of the two.
// =============================================================================

// What a Ref is compared and stored by: capitals and spaces do not matter.
function importRefKey_(typed) {
  return importNameKey_(typed);
}

// The Ref of a transaction as a file has it, or '' when it has none. It is kept in small letters, and read whatever its letters are.
function refText_(row) {
  const ref = textOf_(row.import_ref);
  const prefix = [IMPORT_TYPED_REF_PREFIX, IMPORT_APP_REF_PREFIX].find(function(one) { return ref.indexOf(one) === 0; });
  return prefix === undefined ? '' : ref.slice(prefix.length).toUpperCase();
}

// Returns next(day): the import_ref of a transaction added in the app, A2701-001
// for the first of January 2027. An A, so that it is never one a person numbers
// in the file (T2701-001). The numbers go on from the highest the month has,
// deleted rows included. Called under the write lock.
function appRefs_() {
  const last = {};
  return function(day) {
    const month = 'a' + day.slice(2, 4) + day.slice(5, 7) + '-';
    if (last[month] === undefined) {
      last[month] = readTransactions_().reduce(function(most, row) {
        const ref = refText_(row).toLowerCase();
        return ref.indexOf(month) === 0 && /^\d+$/.test(ref.slice(month.length)) ? Math.max(most, Number(ref.slice(month.length))) : most;
      }, 0);
    }
    last[month]++;
    return IMPORT_APP_REF_PREFIX + month + ('00' + last[month]).slice(-Math.max(3, String(last[month]).length));
  };
}

// A transaction as one line of a refusal: '1 Jan 2027, Rent January, −£1,000.00'.
function importHeldText_(row, accounts, money) {
  const side = textOf_(row.from_account_id) !== '' ? 'from' : 'to';
  const account = findAccount_(accounts, row[side + '_account_id']);
  return [shortDay_(transactionDay_(row)), textOf_(row.description),
    money((side === 'from' ? -1 : 1) * (Number(row[side + '_amount']) || 0), account === undefined ? '' : textOf_(account.currency_code))]
    .filter(function(part) { return part !== ''; }).join(', ');
}

// Everything the plan of a transactions file asks about its Refs:
//   failure(row)  why the row's Ref cannot be used, or ''
//   held(row)     the live transaction that carries the row's Ref, or null
//   plan(row, transaction, adopted)  checks the row as an edit of that
//                 transaction and says what it is: `status`, `reason`,
//                 `checked`, `update`. Returns why it is refused, or ''
//   settle(rows)  the rows whose Ref no transaction carries: is one of them a
//                 transaction recorded without a Ref, or deleted since?
//   claimed       ids of the transactions the file's rows with a Ref are
function importRefs_(input) {
  const cell = importCellReader_(input);
  const has = function(key) { return Object.prototype.hasOwnProperty.call(input.index, key); };
  const lines = {};
  input.rows.forEach(function(source) {
    const key = importRefKey_(cell(source, 'ref'));
    if (key === '') return;
    if (!Object.prototype.hasOwnProperty.call(lines, key)) lines[key] = [];
    lines[key].push(source.line);
  });
  const claimed = {};
  if (Object.keys(lines).length === 0) {
    return { failure: function() { return ''; }, held: function() { return null; }, plan: function() { return ''; }, settle: function() {}, claimed: claimed };
  }

  const context = editContext_();
  const money = moneyFormatter_();
  const live = {}, deleted = {}, untied = [];
  // Deleted rows too: a row imported before and deleted since is told apart.
  const all = readTransactions_();
  all.forEach(function(row) {
    const ref = textOf_(row.import_ref);
    if (isoText_(row.deleted_at) !== '') { if (ref !== '') deleted[ref] = true; return; }
    if (ref !== '') live[ref] = row;
    // One whose Ref is in the file is that row's, even when the row is refused.
    if (Object.prototype.hasOwnProperty.call(lines, refText_(row).toLowerCase())) claimed[String(row.id)] = true;
    if (ref.indexOf(IMPORT_TYPED_REF_PREFIX) !== 0) untied.push(row);
  });
  const find = function(index, ref) { return Object.prototype.hasOwnProperty.call(index, ref) ? index[ref] : null; };
  const byRef = function(index, key) { const typed = find(index, IMPORT_TYPED_REF_PREFIX + key); return typed !== null ? typed : find(index, IMPORT_APP_REF_PREFIX + key); };

  const failure = function(row) {
    if (row.refKey === '') return '';
    if (row.refKey.length > IMPORT_TYPED_REF_MAX) return 'Ref is longer than ' + IMPORT_TYPED_REF_MAX + ' characters. Use a short one: T2701-001.';
    const shared = lines[row.refKey];
    if (shared.length === 1) return '';
    return 'Rows ' + importList_(shared.slice(0, IMPORT_NAMES_SHOWN).map(String)) + ' have the same Ref, ' + importQuoted_(row.refText) + '. Each row needs its own.';
  };

  const plan = function(row, transaction, adopted) {
    const was = wallTimeText_(transaction.occurred_at);
    const amounts = ['from', 'to'].filter(function(side) { return textOf_(row.body[side + '_amount']) !== ''; })
      .some(function(side) { return textOf_(transaction[side + '_amount']) !== '' && amountText_(transaction[side + '_amount']) === row.body[side + '_amount']; });
    // A Ref used a second time, as when last month's file is copied: it would
    // turn that transaction into this one. A correction keeps its month and
    // at least one of day, amount and description.
    const strange = was.slice(0, 7) !== row.day.slice(0, 7)
      || (was.slice(0, 10) !== row.day && !amounts && importNameKey_(transaction.description) !== importNameKey_(row.description));
    if (strange) {
      return 'Ref ' + importQuoted_(row.refText) + ' already belongs to ' + importHeldText_(transaction, context.accounts, money)
        + '. If this is another transaction, give it a Ref of its own. If its date was wrong by a month, change that in the app first.';
    }

    // What the transaction holds, with what the file says laid over it. A
    // column the file does not have leaves its field as it is; an empty cell
    // empties it.
    const body = Object.assign(rowAsBody_(transaction, isoText_(transaction.updated_at)), { from_account_id: '', from_amount: '', to_account_id: '', to_amount: '' }, row.body);
    if (!has('description')) body.description = textOf_(transaction.description);
    if (was.slice(0, 10) === row.day) body.occurred_at = was;
    if (has('payee') && !Object.prototype.hasOwnProperty.call(body, 'payee_name')) body.payee_name = '';
    if (has('for') && row.kind === SPENDING_KIND && !Object.prototype.hasOwnProperty.call(body, 'beneficiaries') && context.self !== '') body.beneficiaries = [context.self];
    const edit = updatePlan_(transaction, body, context);
    if (edit.ok !== true) return importSentence_(edit);

    claimed[String(transaction.id)] = true;
    row.held = transaction;
    row.checked = edit.checked;
    const before = splitOf_(transaction, rowKind_(transaction, context.categories), context.self);
    const changes = importChanges_(transaction, before, edit.checked, context, money);
    if (changes.length === 0 && !adopted) { row.status = IMPORT_ROW_EXISTS; row.reason = importWords_().reasons.imported; return ''; }
    row.status = IMPORT_ROW_UPDATE;
    row.reason = (!adopted ? '' : refText_(transaction) === '' ? 'Already recorded without a Ref, and gets this one. ' : 'Already recorded as ' + refText_(transaction) + ', and gets this Ref. ')
      + (changes.length === 0 ? '' : changes.map(function(change) { return change.label + ': ' + change.was + ' \u2192 ' + change.now + '.'; }).join(' '));
    row.reason = row.reason.trim();
    row.update = { recurringId: edit.recurringId, split: changes.some(function(change) { return change.label === 'For'; }) };
    return '';
  };

  const settle = function(rows) {
    const waiting = rows.filter(function(row) { return row.refKey !== '' && row.held === null && row.status === IMPORT_ROW_OK; });
    const own = {};
    rows.forEach(function(row) { if (row.ref !== '') own[row.ref] = true; });
    const adopt = function(row, transaction) {
      const refused = plan(row, transaction, true);
      if (refused !== '') importRefused_(row, refused);
    };
    // Imported before its Ref was written in the file.
    waiting.forEach(function(row) {
      const same = find(live, row.ref);
      if (same !== null && claimed[String(same.id)] !== true) adopt(row, same);
    });
    // Recorded another way: by hand, or from a bank's statement.
    waiting.forEach(function(row) {
      if (row.held !== null || row.status !== IMPORT_ROW_OK) return;
      if (byRef(deleted, row.refKey) !== null) { row.duplicate = 'deleted'; return; }
      const side = row.direction === 'out' ? 'from' : 'to';
      const alike = untied.filter(function(transaction) {
        return claimed[String(transaction.id)] !== true && own[textOf_(transaction.import_ref)] !== true
          && String(transaction[side + '_account_id']) === row.accountId && transactionDay_(transaction) === row.day
          && amountText_(Number(transaction[side + '_amount']) || 0) === amountText_(row.amount);
      });
      const best = alike.find(function(transaction) { return textOf_(transaction.subcategory_key) === row.body.subcategory_key; });
      if (alike.length > 0) adopt(row, best === undefined ? alike[0] : best);
      else if (find(deleted, row.ref) !== null) row.duplicate = 'deleted';
    });
  };

  return { failure: failure, held: function(row) { return row.refKey === '' ? null : byRef(live, row.refKey); }, plan: plan, settle: settle, claimed: claimed };
}

// What an update would change, field by field: [{ label, was, now }] in words.
function importChanges_(row, split, checked, context, money) {
  const next = checked.transaction;
  const changes = [];
  const add = function(label, was, now) { if (was !== now) changes.push({ label: label, was: was === '' ? 'none' : was, now: now === '' ? 'none' : now }); };
  const account = function(id) { const found = findAccount_(context.accounts, id); return found === undefined ? '' : textOf_(found.name); };
  const category = function(key) { return Object.prototype.hasOwnProperty.call(context.categories, key) ? textOf_(context.categories[key].subcategory_value) : key; };
  const amount = function(from, side) {
    if (textOf_(from[side + '_amount']) === '') return '';
    const held = findAccount_(context.accounts, from[side + '_account_id']);
    return money((side === 'from' ? -1 : 1) * Number(from[side + '_amount']), held === undefined ? '' : textOf_(held.currency_code));
  };

  add('Date', shortDay_(transactionDay_(row)), shortDay_(next.occurred_at.slice(0, 10)));
  // Two categories may share a name, so the key decides.
  if (textOf_(row.subcategory_key) !== next.subcategory_key) changes.push({ label: 'Category', was: category(textOf_(row.subcategory_key)), now: category(next.subcategory_key) });
  add('From', account(row.from_account_id), account(next.from_account_id));
  add('To', account(row.to_account_id), account(next.to_account_id));
  // One currency has one amount: it is said once.
  const out = [amount(row, 'from'), amount(next, 'from')], into = [amount(row, 'to'), amount(next, 'to')];
  const bare = function(text) { return text.replace(/^\u2212/, ''); };
  if (out[0] === '' && out[1] === '') add('Amount', into[0], into[1]);
  else if (into[0] === '' && into[1] === '') add('Amount', out[0], out[1]);
  else if (out[0] !== '' && out[1] !== '' && into[0] !== '' && into[1] !== '') {
    add('Amount', out[0], out[1]);
    if (bare(out[0]) !== bare(into[0]) || bare(out[1]) !== bare(into[1])) add('Amount received', into[0], into[1]);
  } else add('Amount', out[0] === '' ? into[0] : out[0], out[1] === '' ? into[1] : out[1]);
  const payee = checked.payee;
  const wasPayee = textOf_(row.payee_id);
  if (payee.create !== null || payee.payeeId !== wasPayee) {
    const name = function(id) { const found = context.payees.find(function(entry) { return String(entry.id) === id; }); return found === undefined ? '' : textOf_(found.name); };
    changes.push({ label: 'Payee', was: name(wasPayee) || 'none', now: payee.create !== null ? payee.create.name : name(payee.payeeId) || 'none' });
  }
  add('Description', textOf_(row.description), next.description);
  if (textOf_(row.project_id) !== next.project_id) {
    const project = function(id) { const found = findProject_(context.projects, id); return found === undefined ? '' : textOf_(found.name); };
    add('Project', project(textOf_(row.project_id)), project(next.project_id));
  }
  const same = split.length === checked.split.length && split.every(function(part, i) {
    return part.beneficiary_key === checked.split[i].beneficiary_key && Number(part.share_percent) === Number(checked.split[i].share_percent);
  });
  if (!same) {
    const names = beneficiaryNames_(context.beneficiaries);
    const who = function(parts) { return parts.length === 0 ? 'none' : parts.length === 1 ? names[parts[0].beneficiary_key] || parts[0].beneficiary_key : splitText_(parts, names); };
    changes.push({ label: 'For', was: who(split), now: who(checked.split) });
  }
  return changes;
}

// Writes the transactions that change: one write per column, however many
// there are, then the people of the ones whose split changed. `named` is
// shared with importWrite_: a new payee on both is added once.
function importUpdate_(rows, named) {
  let payeesAdded = 0;
  if (rows.length === 0) return { payeesAdded: payeesAdded };
  const changed = rows.map(function(row) {
    payeesAdded += importPayeeId_(row, named);
    return stampUpdate_(Object.assign(row.held, row.checked.transaction, { recurring_id: row.update.recurringId, import_ref: IMPORT_TYPED_REF_PREFIX + row.refKey }));
  });
  writeColumns_(transactionsSheet_(), changed, ['occurred_at', 'subcategory_key', 'from_account_id', 'from_amount', 'to_account_id', 'to_amount',
    'payee_id', 'description', 'recurring_id', 'import_ref', 'project_id', 'updated_at']);
  rows.forEach(function(row) { if (row.update.split) saveSplit_(row.held.id, row.checked.split); });
  forgetTransactions_();
  forgetSplits_();
  return { payeesAdded: payeesAdded };
}
