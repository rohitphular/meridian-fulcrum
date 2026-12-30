// =============================================================================
// LEDGER — Import: transactions of several accounts in one file. What each row
// is (OK, an update of the transaction that carries its Ref, already there, or
// refused and why), and the write. How a Ref is matched is in import-refs.gs.
// Nothing here writes until the plan's `write` is called.
// =============================================================================

// Who a row was for, as create_transaction takes it: { ok: true, value } with
// keys alone (shared evenly) or keys with shares, or the refusal. 'Asha',
// 'Asha, Ben' and 'Asha 60%, Ben 40%' (what an export writes) are all read.
function importWhoFor_(typed, people) {
  const parts = typed.split(',').map(function(part) { return part.trim(); }).filter(function(part) { return part !== ''; });
  const items = [];
  for (const part of parts) {
    const found = /^(.*?)(?:\s+(\d+(?:\.\d+)?)\s*%)?$/.exec(part);
    const picked = importPick_(people, found[1], 'For', 'person in use', people.length === 0 ? '' : importOneOf_(people.map(function(entry) { return entry.names[0]; })));
    if (picked.ok !== true) return picked;
    items.push({ beneficiary_key: picked.entry.value, share_percent: found[2] === undefined ? '' : found[2] });
  }
  const bare = items.every(function(item) { return item.share_percent === ''; });
  return { ok: true, value: bare ? items.map(function(item) { return item.beneficiary_key; }) : items };
}

// A transaction is the same one by the rule a statement's line is: it carries
// a reference made from its account, day, amount, description and its place
// among identical rows (importLineRef_), worked out for the row's own Account,
// and a row whose reference a transaction already carries is already there. So
// is a row that matches a transaction recorded another way (same account, day
// and amount: importDuplicates_), and the second side of a transfer the file
// has already given from its other account.
// A row with a Ref is known by that instead (import-refs.gs), so it can be
// corrected in the file and imported again: the transaction is updated.
function importTransactionsPlan_(input) {
  const cell = importCellReader_(input);
  const dayOf = importDayReader_(input);
  const words = importWords_().reasons;
  const everyPayee = sheetToObjects(payeesSheet_());
  const accounts = readAccounts_();
  const beneficiaries = readLookup_('beneficiaries');
  const people = bySortOrder_(beneficiaries.filter(isActive_)).map(function(entry) { return { names: [textOf_(entry.beneficiary_value)], value: textOf_(entry.beneficiary_key) }; });
  const categories = bySortOrder_(readLookup_('categories').filter(isActive_));
  const payeeKinds = payeeFields_();
  const context = {
    categories: categoryIndex_(), scopes: scopeMembers_(), accounts: accounts,
    homeTimezone: settingValue_('home_timezone'), now: new Date(),
    payees: liveRows_(everyPayee), everyPayee: everyPayee, currentPayeeId: '',
    beneficiaries: beneficiaries, currentSplit: [],
  };
  const signed = Object.prototype.hasOwnProperty.call(input.index, 'amount');
  const seen = {}, moved = {}, byAccount = {};
  const refs = importRefs_(input);

  const rows = input.rows.map(function(source, n) {
    const row = { n: n, line: source.line, status: IMPORT_ROW_OK, reason: '', checked: null, payeeKey: '', ref: '', problem: '', duplicate: '',
      day: '', direction: 'out', amount: 0, description: cell(source, 'description'), accountId: '',
      refKey: importRefKey_(cell(source, 'ref')), refText: cell(source, 'ref'), held: null, update: null };

    const twice = refs.failure(row);
    if (twice !== '') return importRefused_(row, twice);
    const blank = importBlank_(input, cell, source);
    if (blank !== null) return importRefused_(row, blank);
    const date = dayOf(source, 'date');
    if (date.ok !== true) return importRefused_(row, date.message);
    row.day = date.day;
    const account = importAccountPick_(accounts, cell(source, 'account'), 'Account');
    if (account.ok !== true) return importRefused_(row, account.message);
    const picked = importCategoryPick_(categories, cell(source, 'category'), cell(source, 'group'), cell(source, 'type'));
    if (picked.ok !== true) return importRefused_(row, picked.message);
    const category = picked.category;
    const name = textOf_(category.subcategory_value);

    // The amount, signed: money out of Account is negative.
    let value = 0;
    if (signed) {
      const amount = importAmount_(cell(source, 'amount'));
      if (amount.ok !== true) return importRefused_(row, 'Amount: ' + importSentence_(amount));
      value = amount.value;
    } else {
      const sent = importAmount_(cell(source, 'money_out')), received = importAmount_(cell(source, 'money_in'));
      if (sent.ok !== true) return importRefused_(row, 'Money out: ' + importSentence_(sent));
      if (received.ok !== true) return importRefused_(row, 'Money in: ' + importSentence_(received));
      if (sent.value !== 0 && received.value !== 0) return importRefused_(row, words.amount_both);
      value = sent.value !== 0 ? -Math.abs(sent.value) : Math.abs(received.value);
    }
    if (value === 0) return importRefused_(row, words.amount_missing);
    row.direction = value > 0 ? 'in' : 'out';
    row.amount = roundMoney_(Math.abs(value));
    const currency = textOf_(account.account.currency_code);
    if (cell(source, 'currency') !== '' && importNameKey_(cell(source, 'currency')) !== importNameKey_(currency)) {
      return importRefused_(row, 'Currency says ' + importQuoted_(cell(source, 'currency')) + ', but ' + textOf_(account.account.name) + ' holds ' + currency + '. An amount is always in its account\u2019s own currency.');
    }

    // Which side Account is: a category with one account says so itself, and
    // the sign must agree; one with two goes by the sign.
    const hasFrom = textOf_(category.from_scope_key) !== '', hasTo = textOf_(category.to_scope_key) !== '';
    if (hasFrom && !hasTo && value > 0) return importRefused_(row, name + ' is money out of the account, so its amount is negative: write ' + amountText_(-row.amount) + '.');
    if (hasTo && !hasFrom && value < 0) return importRefused_(row, name + ' is money into the account, so its amount is positive: write ' + amountText_(row.amount) + '.');
    let other = null;
    if (cell(source, 'other') !== '') {
      const chosen = importAccountPick_(accounts, cell(source, 'other'), 'Other account');
      if (chosen.ok !== true) return importRefused_(row, chosen.message);
      other = chosen.account;
    }
    const sides = importSides_(category, value < 0 ? account.account : other, value < 0 ? other : account.account, cell(source, 'other'));
    if (sides.ok !== true) return importRefused_(row, sides.message);

    const body = { subcategory_key: textOf_(category.subcategory_key), occurred_at: row.day + 'T00:00:00', description: row.description };
    const mine = value < 0 ? 'from' : 'to', theirs = value < 0 ? 'to' : 'from';
    body[mine + '_account_id'] = String(account.account.id);
    body[mine + '_amount'] = amountText_(row.amount);
    if (other !== null) {
      // What reached, or left, the other account: the same amount in one
      // currency; in two, the row has to say.
      const typed = importAmount_(cell(source, 'other_amount'));
      if (typed.ok !== true) return importRefused_(row, 'Other amount: ' + importSentence_(typed));
      if (typed.empty && textOf_(other.currency_code) !== currency) {
        return importRefused_(row, textOf_(account.account.name) + ' holds ' + currency + ' and ' + textOf_(other.name) + ' holds ' + textOf_(other.currency_code)
          + '. Say in Other amount what ' + (value < 0 ? 'arrived in ' : 'left ') + textOf_(other.name) + ', in ' + textOf_(other.currency_code) + '.');
      }
      body[theirs + '_account_id'] = String(other.id);
      body[theirs + '_amount'] = amountText_(typed.empty ? row.amount : Math.abs(typed.value));
    } else if (cell(source, 'other_amount') !== '') {
      return importRefused_(row, name + ' has one account. Leave Other amount empty.');
    }
    if (cell(source, 'payee') !== '') body.payee_name = cell(source, 'payee');
    if (cell(source, 'for') !== '') {
      const who = importWhoFor_(cell(source, 'for'), people);
      if (who.ok !== true) return importRefused_(row, who.message);
      body.beneficiaries = who.value;
    }

    const project = importProjectPick_(context, cell(source, 'project'), body);
    if (project !== '') {
      // A closed project stays on the transaction that has it: the file an export wrote says so.
      const own = refs.held(row);
      if (own === null || importNameKey_(projectNames_()[textOf_(own.project_id)]) !== importNameKey_(cell(source, 'project'))) return importRefused_(row, project);
    }

    row.accountId = String(account.account.id);
    row.body = body;
    row.kind = textOf_(category.kind_key);
    // A Ref a transaction carries already: the row is that transaction, and is
    // checked as an edit of it.
    const held = refs.held(row);
    if (held !== null) {
      const refused = refs.plan(row, held, false);
      if (refused !== '') return importRefused_(row, refused);
    } else {
      const checked = validateTransaction_(body, context);
      if (checked.ok !== true) return importRefused_(row, importSentence_(checked));
      row.checked = checked;
    }
    row.payeeKey = Object.prototype.hasOwnProperty.call(payeeKinds, textOf_(category.kind_key)) ? normalise_(body.payee_name) : '';

    // A transfer is one row. The same movement written again from its other
    // account is not a second transfer.
    if (other !== null) {
      const t = row.checked.transaction;
      const movement = [row.day, t.subcategory_key, t.from_account_id, amountText_(t.from_amount), t.to_account_id, amountText_(t.to_amount)].join('|');
      const first = held === null && Object.prototype.hasOwnProperty.call(moved, movement) ? moved[movement].find(function(entry) { return entry.accountId !== row.accountId && !entry.matched; }) : undefined;
      if (first !== undefined) {
        first.matched = true;
        row.status = IMPORT_ROW_EXISTS;
        row.reason = 'This is the other side of row ' + first.line + ': the same money moving between the same two accounts. It is recorded once, from that row.';
        return row;
      }
      if (!Object.prototype.hasOwnProperty.call(moved, movement)) moved[movement] = [];
      moved[movement].push({ accountId: row.accountId, line: source.line, matched: false });
    }
    row.ref = importLineRef_(seen, row.accountId, row);
    if (row.refKey !== '') return row;
    if (!Object.prototype.hasOwnProperty.call(byAccount, row.accountId)) byAccount[row.accountId] = { account: account.account, rows: [] };
    byAccount[row.accountId].rows.push(row);
    return row;
  });

  // What each account already has (importDuplicates_, the statement's rule).
  // Rows with a Ref first: a transaction one of them is, is no other row's.
  refs.settle(rows);
  Object.keys(byAccount).forEach(function(id) { importDuplicates_(byAccount[id].rows, byAccount[id].account, refs.claimed); });
  const already = { imported: words.imported, recorded: words.recorded, deleted: 'This row was imported before and deleted since. To bring it back, restore it from Recently deleted on Transactions.' };
  const named = {};
  rows.forEach(function(row) {
    if (row.status !== IMPORT_ROW_OK && row.status !== IMPORT_ROW_UPDATE) return;
    if (row.duplicate !== '') { row.status = IMPORT_ROW_EXISTS; row.reason = already[row.duplicate]; return; }
    // The first row to name a payee decides what that name is (see commit_import).
    if (row.payeeKey !== '' && !Object.prototype.hasOwnProperty.call(named, row.payeeKey)) named[row.payeeKey] = { checked: row.checked, saved: null };
  });

  // Written exactly as the statement import writes: payees first, then every
  // transaction in one write, then every split in one write.
  // The transactions that change are written before them.
  const write = function(accepted, requestId) {
    const updated = importUpdate_(accepted.filter(function(row) { return row.status === IMPORT_ROW_UPDATE; }), named);
    const fresh = accepted.filter(function(row) { return row.status === IMPORT_ROW_OK; })
      .map(function(row) { return { row: { ref: row.refKey === '' ? row.ref : IMPORT_TYPED_REF_PREFIX + row.refKey }, checked: row.checked, payeeKey: row.payeeKey }; });
    const written = importWrite_(fresh, named, requestId);
    return { transactions: written.transactions, payeesAdded: written.payeesAdded + updated.payeesAdded };
  };
  const note = importNewPayeesNote_(named);
  const notes = note === '' ? [] : [note];
  if (rows.some(function(row) { return row.status === IMPORT_ROW_UPDATE; })) notes.push(importTableWords_().update_note);
  return { rows: rows, notes: notes, write: write };
}
