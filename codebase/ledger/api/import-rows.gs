// =============================================================================
// LEDGER — Import: the rows. Each row of the file as what it says, which of
// them the account already has, the categories a row may take and the one
// suggested for it. Nothing here writes.
// =============================================================================

// ── The rows ──────────────────────────────────────────────────────────────────

// Each row of the file as what it says: { n, day, description, amount (above
// zero), direction ('out' or 'in'), problem ('' or why it cannot be imported),
// date_shown, amount_shown (the cells as written, for a row that cannot be
// read), ref }. The date must pass every rule a transaction's date passes.
function importRows_(input, mapping, context) {
  const cell = function(row, role) { return mapping[role] === '' ? '' : textOf_(row.cells[Number(mapping[role])]); };
  const words = importWords_().reasons;
  const seen = {};
  return input.rows.map(function(row, n) {
    const out = { n: n, day: '', description: cell(row, 'description').replace(/\s+/g, ' ').trim(), amount: 0, direction: 'out', problem: '', ref: '',
      date_shown: cell(row, 'date'), amount_shown: mapping.amount !== '' ? cell(row, 'amount') : cell(row, 'money_out') !== '' ? cell(row, 'money_out') : cell(row, 'money_in') };
    out.day = importDay_(out.date_shown, mapping.date_format);

    let signed = 0, failure = null, problem = '';
    if (mapping.amount !== '') {
      const amount = importAmount_(cell(row, 'amount'));
      if (amount.ok !== true) failure = amount;
      else signed = amount.value;
    } else {
      const sent = importAmount_(cell(row, 'money_out')), received = importAmount_(cell(row, 'money_in'));
      if (sent.ok !== true) failure = sent;
      else if (received.ok !== true) failure = received;
      else if (sent.value !== 0 && received.value !== 0) problem = words.amount_both;
      else signed = sent.value !== 0 ? -Math.abs(sent.value) : Math.abs(received.value);
    }
    if (mapping.flip) signed = -signed;
    out.direction = signed > 0 ? 'in' : 'out';
    out.amount = roundMoney_(Math.abs(signed));

    if (out.day === '') out.problem = words.date;
    else if (failure !== null) out.problem = importSentence_(failure);
    else if (problem !== '') out.problem = problem;
    else if (out.amount === 0) out.problem = words.amount_missing;
    else {
      const when = occurredAtFailure_(out.day + 'T00:00:00', context.homeTimezone, [input.account], context.now)
        || textTooLong_(out.description, TEXT_LIMITS.description, 'The description');
      if (when !== null) out.problem = importSentence_(when);
    }
    if (out.problem !== '') return out;

    // The same line of the same statement always gets the same reference; the
    // second of two identical lines gets another.
    out.ref = importLineRef_(seen, input.account.id, out);
    return out;
  });
}

// The reference of one line: its account, day, signed amount and description,
// and its place among identical lines (`seen` counts them over the file). A
// file of several accounts (import-table-rows.gs) makes it the same way, so a
// line is known again whichever kind of file it comes back in.
function importLineRef_(seen, accountId, row) {
  const line = [String(accountId), row.day, (row.direction === 'out' ? '-' : '') + amountText_(row.amount), row.description.toLowerCase()].join('|');
  seen[line] = (seen[line] || 0) + 1;
  return IMPORT_REF_PREFIX + importHex_(line + '|' + seen[line]).slice(0, 32);
}

// Marks the rows that are recorded already: `duplicate` is '' or
//   'imported'  a live transaction carries this row's reference
//   'recorded'  a live transaction on this account has the same day, direction
//               and amount, and no other row of the file accounts for it
//   'deleted'   the row was imported before and its transaction deleted
// Counted, not just looked up: with one coffee recorded by hand and two in
// the file, one row is a duplicate and the other is new.
// `claimed` (ids) are transactions that rows with a Ref are already known to
// be (import-refs.gs): no other row is one of those.
function importDuplicates_(rows, account, claimed) {
  const id = String(account.id);
  const own = {};
  rows.forEach(function(row) { if (row.ref !== '') own[row.ref] = true; });
  const live = {}, deleted = {}, free = {};
  // Deleted rows too: a line imported before and deleted since is told apart.
  const all = readTransactions_();
  all.forEach(function(row) {
    if (claimed !== undefined && claimed[String(row.id)] === true) return;
    const ref = textOf_(row.import_ref);
    if (isoText_(row.deleted_at) !== '') { if (ref !== '') deleted[ref] = true; return; }
    if (ref !== '') live[ref] = true;
    // A transaction one of the file's rows became is that row's, not another's.
    if (ref !== '' && own[ref] === true) return;
    const day = transactionDay_(row);
    [['from', 'out'], ['to', 'in']].forEach(function(side) {
      if (String(row[side[0] + '_account_id']) !== id) return;
      const key = day + '|' + side[1] + '|' + amountText_(Number(row[side[0] + '_amount']) || 0);
      free[key] = (free[key] || 0) + 1;
    });
  });
  rows.forEach(function(row) {
    row.duplicate = '';
    if (row.problem !== '') return;
    if (live[row.ref] === true) { row.duplicate = 'imported'; return; }
    const key = row.day + '|' + row.direction + '|' + amountText_(row.amount);
    if (free[key] > 0) { free[key]--; row.duplicate = 'recorded'; return; }
    if (deleted[row.ref] === true) row.duplicate = 'deleted';
  });
  return rows;
}

// The categories a row of this account can be given, by direction: money out
// is every category the account can pay for, money in every one it can
// receive. A category with two accounts (a transfer, a debt repayment) is
// offered with the accounts its other side may be: `other` is null or
// { side, label, accounts }, the same currency only, since a statement gives
// one amount. One with no such account is not offered.
function importCategories_(account, accounts) {
  const scopes = scopeMembers_();
  const payeeKinds = payeeFields_();
  const inScope = function(scopeKey, row) { return Object.prototype.hasOwnProperty.call(scopes, scopeKey) && scopes[scopeKey].indexOf(textOf_(row.subtype_key)) !== -1; };
  const lists = { out: [], in: [] };
  bySortOrder_(readLookup_('categories').filter(isActive_)).forEach(function(category) {
    const kind = textOf_(category.kind_key);
    [['out', 'from', 'to'], ['in', 'to', 'from']].forEach(function(way) {
      if (!inScope(textOf_(category[way[1] + '_scope_key']), account)) return;
      const otherScope = textOf_(category[way[2] + '_scope_key']);
      let other = null;
      if (otherScope !== '') {
        const eligible = accounts.filter(function(row) {
          return isActive_(row) && String(row.id) !== String(account.id) && inScope(otherScope, row) && textOf_(row.currency_code) === textOf_(account.currency_code);
        });
        if (eligible.length === 0) return;
        other = { side: way[2], label: sideLabels_(kind)[way[2]], accounts: eligible.map(function(row) { return { value: String(row.id), label: textOf_(row.name) }; }) };
      }
      lists[way[0]].push({
        value: textOf_(category.subcategory_key), label: textOf_(category.subcategory_value),
        group: textOf_(category.kind_value) + ' \u00b7 ' + textOf_(category.category_value),
        payee: Object.prototype.hasOwnProperty.call(payeeKinds, kind), other: other,
      });
    });
  });
  return lists;
}

function importCategory_(lists, row, key) {
  return lists[row.direction].find(function(entry) { return entry.value === key; });
}

// Returns suggest(row): { payee_name, subcategory_key }, each '' when nothing
// is known. In this order: what a transaction with the very same description
// was recorded as last time; else the payee named by the description (the
// payees' own name rule: the whole description, or failing that the longest
// payee name found inside it) with the category that payee was last used for.
// Only a payee in use and a category the row can have are ever suggested.
function importSuggester_(lists, payees) {
  const names = {};
  const active = payees.filter(isActive_).map(function(row) { names[String(row.id)] = textOf_(row.name); return { id: String(row.id), key: normalise_(row.name) }; })
    .filter(function(entry) { return entry.key !== ''; }).sort(function(a, b) { return b.key.length - a.key.length; });
  const categories = categoryIndex_();
  const lastUse = {}, before = {};
  liveRows_(readTransactions_()).forEach(function(row) {
    const at = wallTimeText_(row.occurred_at) + isoText_(row.created_at);
    const payeeId = textOf_(row.payee_id);
    if (payeeId !== '' && (lastUse[payeeId] === undefined || at > lastUse[payeeId].at)) lastUse[payeeId] = { at: at, subcategory_key: textOf_(row.subcategory_key) };
    const key = normalise_(row.description);
    if (key === '') return;
    const category = categories[textOf_(row.subcategory_key)];
    // Money out and money in are told apart: a refund is not the purchase.
    const way = textOf_(row.from_account_id) !== '' ? 'out' : 'in';
    const slot = key + '|' + (category !== undefined && textOf_(category.kind_key) === TRANSFER_KIND ? 'any' : way);
    if (before[slot] === undefined || at > before[slot].at) before[slot] = { at: at, subcategory_key: textOf_(row.subcategory_key), payee_id: payeeId };
  });
  const allowed = function(row, key) { return key !== '' && importCategory_(lists, row, key) !== undefined ? key : ''; };
  return function(row) {
    const key = normalise_(row.description);
    if (key === '') return { payee_name: '', subcategory_key: '' };
    const same = before[key + '|' + row.direction] || before[key + '|any'];
    if (same !== undefined && allowed(row, same.subcategory_key) !== '') {
      return { payee_name: Object.prototype.hasOwnProperty.call(names, same.payee_id) ? names[same.payee_id] : '', subcategory_key: same.subcategory_key };
    }
    const payee = active.find(function(entry) { return entry.key === key; })
      || active.find(function(entry) { return entry.key.length >= IMPORT_PAYEE_MATCH_MIN && key.indexOf(entry.key) !== -1; });
    if (payee === undefined) return { payee_name: '', subcategory_key: '' };
    return { payee_name: names[payee.id], subcategory_key: lastUse[payee.id] === undefined ? '' : allowed(row, lastUse[payee.id].subcategory_key) };
  };
}
