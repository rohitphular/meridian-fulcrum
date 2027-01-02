// =============================================================================
// LEDGER — Import: a bank's CSV statement into one account.
//   view_import     what the screen draws before a file is chosen
//   preview_import  reads the file and says what each row would become;
//                   writes nothing
//   commit_import   reads the same file again and writes the rows chosen, in
//                   one write, after every one of them has passed the checks
//                   a transaction added by hand passes
// The browser sends the file as text and never reads it itself. Nothing of
// the file (no description, no amount) is ever logged: counts only.
// Reading the file and the request is in import-parse.gs; what each row says
// and would become is in import-rows.gs. This file holds the three actions.
// =============================================================================

// ── view_import ───────────────────────────────────────────────────────────────

// What the screen draws before a file is chosen: the open accounts, the
// limits and every word. Not cached: it is small, and the accounts change.
function viewImport_() {
  const words = importWords_();
  const table = importTableWords_();
  const subtypes = subtypeIndex_();
  return {
    ok: true,
    data: {
      title: words.title, intro: words.intro, summary: importSummary_(), how: importHow_(words.intro),
      account_label: words.account_label, account_empty_text: words.account_empty_text, accounts_link: words.accounts_link,
      // Only accounts of a type that has statements (statementAccountOptions_, accounts-view.gs).
      accounts: statementAccountOptions_().map(function(account) {
        const subtype = subtypes[account.subtype_key];
        return { value: account.id, label: account.name + ' \u00b7 ' + (subtype === undefined ? account.subtype_key : textOf_(subtype.subtype_value)) + ' \u00b7 ' + account.currency_code };
      }),
      file_label: words.file_label, file_hint: words.file_hint, file_chosen_text: words.file_chosen_text, file_failed_text: words.file_failed_text, accept: words.accept,
      // The file is refused by the screen before it is read when it is larger
      // than this, in the server's words; the server refuses it again.
      limits: { max_chars: IMPORT_MAX_CHARS, max_rows: IMPORT_MAX_ROWS },
      too_large_text: errorMessage_('import_too_large'),
      // Said when the file chosen holds nothing (0.49).
      file_empty_text: 'That file is empty. Choose a CSV file with the column names in its first row and at least one row under it.',
      preview_label: words.preview_label, back_label: words.back_label, reset_label: words.reset_label, again_label: words.again_label,
      back_section: 'transactions', accounts_section: 'accounts',
      // Opened from another screen, Back goes there: what the button says for each.
      backs: ['transactions', 'accounts', 'payees', 'recurring', 'settings', 'reconcile'].map(function(section) {
        // `target` (0.53): where the button goes when that is one part of the screen (Settings, on the section Import is in).
        return { section: section, label: 'Back to ' + section.charAt(0).toUpperCase() + section.slice(1), target: section };
      }),
      // Since 0.40: what can be imported. The statement of one account is one
      // kind among five; the other four are files of named columns
      // (import-types.gs), each with its columns and a template to download.
      types: importTypeOptions_(),
      default_type: IMPORT_TYPE_STATEMENT,
      type_label: table.type_label, order_text: table.order_text,
      columns_title: table.columns_title, columns_hint: table.columns_hint, column_headings: table.column_headings,
      template_label: table.template_label, table_file_label: table.file_label, table_file_hint: table.file_hint,
    },
  };
}

// ── preview_import ────────────────────────────────────────────────────────────

// Everything both actions work out from the request, or the refusal.
function importPlan_(body) {
  const input = importInput_(body);
  if (input.ok !== true) return input;
  const mapping = importMapping_(body.mapping, input);
  const complete = importMappingComplete_(mapping);
  const context = { homeTimezone: settingValue_('home_timezone'), now: new Date() };
  const lists = importCategories_(input.account, input.accounts);
  const rows = complete ? importDuplicates_(importRows_(input, mapping, context), input.account) : [];
  return { ok: true, input: input, mapping: mapping, complete: complete, context: context, lists: lists, rows: rows, preview_id: importPreviewId_(input, mapping) };
}

// Reads the file and answers with what each row would become. Writes nothing:
// no tab, no cache entry and no data version. `mapping` is sent back when the
// user has corrected the columns.
function previewImport_(body) {
  const plan = importPlan_(body);
  if (plan.ok !== true) return plan;
  const words = importWords_();
  const input = plan.input, mapping = plan.mapping;
  const currency = textOf_(input.account.currency_code);
  const money = moneyFormatter_();
  const payees = readPayees_();
  const suggest = importSuggester_(plan.lists, payees);
  const groups = {};
  // `unpaired`: its category moves money between two accounts (a transfer, a
  // debt repayment) and the other one is not chosen yet. Such a row is not
  // ready: importing it would be refused, and the whole import with it.
  const counts = { ready: 0, uncategorised: 0, unpaired: 0, duplicate: 0, invalid: 0 };

  const rows = plan.rows.map(function(row) {
    const invalid = row.problem !== '';
    const status = invalid ? 'invalid' : row.duplicate !== '' ? 'duplicate' : 'new';
    const canSelect = !invalid && row.duplicate !== 'imported';
    const suggestion = canSelect ? suggest(row) : { payee_name: '', subcategory_key: '' };
    const group = canSelect ? normalise_(row.description) + '|' + row.direction : '';
    if (group !== '') groups[group] = (groups[group] || 0) + 1;
    const suggested = suggestion.subcategory_key === '' ? undefined : importCategory_(plan.lists, row, suggestion.subcategory_key);
    // The other account is never suggested, so a suggested category that needs one leaves the row waiting for it.
    const unpaired = suggested !== undefined && suggested.other !== null;
    if (invalid) counts.invalid++;
    else if (status === 'duplicate') counts.duplicate++;
    else if (suggestion.subcategory_key === '') counts.uncategorised++;
    else if (unpaired) counts.unpaired++;
    else counts.ready++;
    return {
      n: row.n,
      date: row.day,
      date_text: row.day === '' ? row.date_shown.slice(0, IMPORT_CELL_MAX) : dayLabel_(row.day),
      // A description too long to import is shown cut short; it is never stored so.
      description: row.description.length > TEXT_LIMITS.description ? row.description.slice(0, TEXT_LIMITS.description) + '\u2026' : row.description,
      amount_text: invalid && row.amount === 0 ? row.amount_shown.slice(0, IMPORT_CELL_MAX) : (row.direction === 'out' ? '\u2212' : '+') + money(row.amount, currency),
      direction: row.direction,
      tone: row.direction === 'in' ? 'pos' : '',
      status: status,
      status_text: status === 'new' ? '' : words.status[status],
      reason: invalid ? row.problem : row.duplicate === '' ? '' : words.reasons[row.duplicate],
      can_select: canSelect,
      // New and with a category: ticked. A new row with none is ticked by
      // the screen once it is given one (`tick_with_category`).
      // One whose category needs another account is ticked once that is chosen too.
      selected: status === 'new' && suggestion.subcategory_key !== '' && !unpaired,
      tick_with_category: status === 'new' && (suggestion.subcategory_key === '' || unpaired),
      payee_name: suggestion.payee_name,
      subcategory_key: suggestion.subcategory_key,
      other_account_id: '',
      group: group,
    };
  });
  rows.forEach(function(row) { row.group_count = row.group === '' ? 0 : groups[row.group]; });

  const columns = [{ value: '', label: words.column_none }].concat(input.names.map(function(name, i) { return { value: String(i), label: name }; }));
  const parts = [[counts.ready, 'ready to import'], [counts.uncategorised, counts.uncategorised === 1 ? 'needs a category' : 'need a category'],
    [counts.unpaired, counts.unpaired === 1 ? 'needs its other account' : 'need their other account'],
    [counts.duplicate, 'already recorded'], [counts.invalid, 'cannot be imported']].filter(function(part) { return part[0] > 0; })
    .map(function(part) { return part[0] + ' ' + part[1]; });
  console.log('previewImport_: rows=' + input.rows.length + ' ready=' + counts.ready + ' uncategorised=' + counts.uncategorised + ' duplicate=' + counts.duplicate
    + ' invalid=' + counts.invalid + ' mapped=' + plan.complete);
  return {
    ok: true,
    data: {
      preview_id: plan.preview_id,
      account: { id: String(input.account.id), name: textOf_(input.account.name) },
      summary: countText_(input.rows.length, 'row', 'rows') + ' in this file for ' + textOf_(input.account.name) + (parts.length === 0 ? '.' : ': ' + parts.join(', ') + '.'),
      counts: counts,
      needs_mapping: !plan.complete,
      mapping_text: plan.complete ? '' : words.mapping_needed_text,
      mapping: mapping,
      mapping_form: {
        title: words.mapping_title, hint: words.mapping_hint,
        fields: IMPORT_ROLES.map(function(role) { return { key: role, label: words.roles[role] }; }),
        columns: columns,
        date_format_label: words.date_format_label,
        date_formats: IMPORT_DATE_FORMATS.map(function(format) { return { value: format, label: words.date_formats[format] }; }),
        flip_label: words.flip_label, flip_hint: words.flip_hint,
      },
      categories: plan.lists,
      category_label: words.category_label, category_placeholder: words.category_placeholder, category_required_text: words.category_required_text,
      transfer_hint: plan.lists.out.concat(plan.lists.in).some(function(entry) { return entry.other !== null; }) ? words.transfer_hint : '',
      other_placeholder: words.other_placeholder,
      // Under the other account while it is empty: why the row is not ticked.
      other_required_text: words.other_required_text,
      payee_label: words.payee_label, payee_placeholder: words.payee_placeholder, payee_hint: words.payee_hint,
      payees: payees.filter(isActive_).map(function(row) { return textOf_(row.name); }).sort(function(a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); }),
      limits: textLimits_(),
      apply_all_label: words.apply_all_label, select_label: words.select_label,
      commit_label: words.commit_label, reset_label: words.reset_label,
      rows: rows,
    },
  };
}

// ── commit_import ─────────────────────────────────────────────────────────────

// Puts the payee's id on one checked row, adding the payee (or bringing it
// back) the first time any row of the import needs it. Returns how many were
// added: 0 or 1.
function importPayeeId_(entry, named) {
  if (entry.payeeKey === '') return 0;
  const shared = named[entry.payeeKey];
  const first = shared.saved === null;
  if (first) shared.saved = savePayeeFor_(shared.checked);
  if (shared.saved === null) return 0;
  entry.checked.transaction.payee_id = shared.saved.id;
  return first && shared.saved.created ? 1 : 0;
}

// Writes rows that have all passed validateTransaction_: the payees typed for
// the first time, then every transaction in one write, then every split in
// one write. `accepted` is [{ row (with its `ref`), checked, payeeKey }] in the
// file's order; `named` is { payeeKey: { checked, saved: null } }, the first
// row to name each payee. Shared by the statement import and the import of a
// transactions file, and by Confirm all (recurring-confirm.gs), whose entries carry
// the recurring transaction each one confirms. Answers { transactions (the rows written), payeesAdded }.
function importWrite_(accepted, named, requestId) {
  // Payees first, so each transaction carries its id.
  let payeesAdded = 0;
  const transactions = [], splits = [];
  let base = null;
  const nextRef = appRefs_();
  accepted.forEach(function(entry, i) {
    payeesAdded += importPayeeId_(entry, named);
    const made = transactionRow_(entry.checked, { recurring_id: textOf_(entry.recurringId), request_id: requestId, import_ref: textOf_(entry.row.ref) !== '' ? entry.row.ref : nextRef(textOf_(entry.checked.transaction.occurred_at)) });
    // In the file's order, a millisecond apart: rows of one day are listed in
    // the order the statement has them, here and in the copy in Postgres.
    if (base === null) base = new Date(made.created_at).getTime();
    made.created_at = new Date(base + i).toISOString();
    made.updated_at = made.created_at;
    transactions.push(made);
    splitRows_(made.id, entry.checked.split).forEach(function(part) { splits.push(part); });
  });
  appendObjects_(transactionsSheet_(), transactions);
  appendObjects_(splitsSheet_(), splits);
  forgetTransactions_();
  forgetSplits_();
  return { transactions: transactions, payeesAdded: payeesAdded };
}

// The rows the screen chose, checked: { ok: true, byRow: { n: choice } } or
// the refusal. A choice is { n, selected (ticked), subcategory_key,
// payee_name, other_account_id }; a row with none sent is not ticked.
function importChoices_(sent, count) {
  const bad = { ok: false, error: 'import_choices_invalid' };
  if (!Array.isArray(sent) || sent.length > count) return bad;
  const byRow = {};
  for (const choice of sent) {
    if (!isPlainObject_(choice) || !Number.isInteger(choice.n) || choice.n < 0 || choice.n >= count || Object.prototype.hasOwnProperty.call(byRow, choice.n)) return bad;
    if (choice.selected !== undefined && typeof choice.selected !== 'boolean') return bad;
    for (const key of ['subcategory_key', 'payee_name', 'other_account_id']) {
      if (choice[key] !== undefined && choice[key] !== null && typeof choice[key] !== 'string') return bad;
    }
    byRow[choice.n] = choice;
  }
  return { ok: true, byRow: byRow };
}

// What a commit answers with. `left` counts the rows that were not imported.
function importResult_(account, imported, left, payeesAdded, lead) {
  const parts = [[left.duplicate, 'duplicate', 'duplicates'], [left.uncategorised, 'without a category', 'without a category'],
    [left.invalid, 'that could not be imported', 'that could not be imported'], [left.unticked, 'you unticked', 'you unticked']]
    .filter(function(part) { return part[0] > 0; }).map(function(part) { return countText_(part[0], part[1], part[2]); });
  const total = left.duplicate + left.uncategorised + left.invalid + left.unticked;
  const list = parts.length <= 1 ? parts.join('') : parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
  const name = textOf_(account.name);
  const summary = lead + countText_(imported, 'transaction', 'transactions') + ' into ' + name + '.'
    + (total === 0 ? '' : ' ' + list + (total === 1 ? ' was' : ' were') + ' left out.')
    + (payeesAdded === 0 ? '' : ' ' + countText_(payeesAdded, 'new payee', 'new payees') + ' added.')
    + (imported === 0 ? '' : ' ' + name + ' is now ' + moneyFormatter_()(balanceOf_(account), textOf_(account.currency_code)) + '.');
  return { account_id: String(account.id), imported: imported, left_out: left, payees_added: payeesAdded, message: summary, summary: summary };
}

// Writes the rows chosen. The file is read again here: nothing about a row is
// taken from the browser but which rows, and each one's category, payee and
// other account. In this order, with nothing written until the last step:
//   1. the same request sent again (its answer was lost) is answered with
//      what the first one did;
//   2. the file, its columns and the preview they were chosen from;
//   3. every row chosen is checked as a transaction added by hand is
//      (validateTransaction_). One that fails refuses the whole import. A row
//      with no category, and one that has been imported in the meantime, is
//      left out and counted;
//   4. the payees typed for the first time, then every transaction in one
//      write, then every split in one write.
function commitImport_(body) {
  const request = requestIdOf_(body);
  if (request.ok !== true) return request;
  const recalled = recalledRequest_('commit_import', request.id);
  if (recalled !== null) {
    recalled.data.message = 'Already imported, so nothing was added again. ' + textOf_(recalled.data.summary);
    return recalled;
  }

  const plan = importPlan_(body);
  if (plan.ok !== true) return plan;
  const input = plan.input, account = input.account;
  // The cache forgot the first answer, but the rows are there: they carry the request's id.
  if (request.id !== '') {
    const saved = liveRows_(readTransactions_()).filter(function(row) { return textOf_(row.request_id).toLowerCase() === request.id; }).length;
    if (saved > 0) {
      console.log('commitImport_: already_saved=' + saved);
      const again = importResult_(account, saved, { duplicate: 0, uncategorised: 0, invalid: 0, unticked: 0 }, 0, 'Already imported, so nothing was added again: ');
      return { ok: true, data: Object.assign(again, { already_saved: true }) };
    }
  }
  if (!plan.complete) return { ok: false, error: 'import_mapping_invalid' };
  if (textOf_(body.preview_id) !== plan.preview_id) return { ok: false, error: 'import_preview_stale' };
  const choices = importChoices_(body.rows, plan.rows.length);
  if (choices.ok !== true) return choices;

  const money = moneyFormatter_();
  const payeeKinds = payeeFields_();
  const categories = categoryIndex_();
  const context = {
    categories: categories, scopes: scopeMembers_(), accounts: input.accounts,
    homeTimezone: plan.context.homeTimezone, now: plan.context.now,
    payees: readPayees_(), currentPayeeId: '',
    beneficiaries: readLookup_('beneficiaries'), currentSplit: [],
  };
  const left = { duplicate: 0, uncategorised: 0, invalid: 0, unticked: 0 };
  const accepted = [];
  let skipped = 0;
  // The first row to name a payee decides what that name is: the payee in
  // use, the one to bring back or the one to add. Later rows use the same.
  const named = {};

  for (const row of plan.rows) {
    const choice = Object.prototype.hasOwnProperty.call(choices.byRow, row.n) ? choices.byRow[row.n] : null;
    const selected = choice !== null && choice.selected === true;
    const key = choice === null ? '' : textOf_(choice.subcategory_key);
    if (!selected || key === '') {
      if (row.problem !== '') left.invalid++;
      else if (row.duplicate !== '' && !selected) left.duplicate++;
      else if (key === '') left.uncategorised++;
      else left.unticked++;
      continue;
    }
    // Imported by another request since the preview: left out, never twice.
    if (row.problem === '' && row.duplicate === 'imported') { left.duplicate++; skipped++; continue; }
    const refuse = function(sentence) {
      console.warn('commitImport_: error=import_row_invalid row=' + (row.n + 1));
      return {
        ok: false, error: 'import_row_invalid', data: { n: row.n },
        message: 'Row ' + (row.n + 1) + (row.problem !== '' ? '' : ' (' + dayLabel_(row.day) + ', ' + (row.direction === 'out' ? '\u2212' : '+') + money(row.amount, textOf_(account.currency_code)) + ')')
          + ': ' + sentence + ' Nothing was imported.',
      };
    };
    if (row.problem !== '') return refuse(row.problem);
    const category = importCategory_(plan.lists, row, key);
    if (category === undefined) return refuse(errorMessage_('subcategory_invalid'));
    const mine = row.direction === 'out' ? 'from' : 'to';
    const sent = { subcategory_key: key, occurred_at: row.day + 'T00:00:00', description: row.description };
    sent[mine + '_account_id'] = String(account.id);
    sent[mine + '_amount'] = amountText_(row.amount);
    if (category.other !== null) {
      const otherId = textOf_(choice.other_account_id);
      if (otherId === '') return refuse(errorMessage_(category.other.side + '_account_required'));
      if (!category.other.accounts.some(function(entry) { return entry.value === otherId; })) return refuse(errorMessage_(category.other.side + '_account_ineligible'));
      sent[category.other.side + '_account_id'] = otherId;
      sent[category.other.side + '_amount'] = amountText_(row.amount);
    }
    // A transfer or an adjustment has no payee: a name left on the row is dropped.
    const kind = textOf_(categories[key].kind_key);
    const payeeKey = Object.prototype.hasOwnProperty.call(payeeKinds, kind) ? normalise_(choice.payee_name) : '';
    const first = payeeKey !== '' && !Object.prototype.hasOwnProperty.call(named, payeeKey);
    if (first || (payeeKey === '' && textOf_(choice.payee_name) !== '' && Object.prototype.hasOwnProperty.call(payeeKinds, kind))) sent.payee_name = textOf_(choice.payee_name);
    const checked = validateTransaction_(sent, context);
    if (checked.ok !== true) return refuse(importSentence_(checked));
    if (first) named[payeeKey] = { checked: checked, saved: null };
    accepted.push({ row: row, checked: checked, payeeKey: payeeKey });
  }
  if (accepted.length === 0 && skipped === 0) return { ok: false, error: 'import_nothing_chosen' };

  // Every check has passed.
  const written = importWrite_(accepted, named, request.id);
  const transactions = written.transactions, payeesAdded = written.payeesAdded;

  console.log('commitImport_: imported=' + transactions.length + ' duplicate=' + left.duplicate + ' uncategorised=' + left.uncategorised + ' invalid=' + left.invalid
    + ' unticked=' + left.unticked + ' payees_added=' + payeesAdded);
  const data = importResult_(account, transactions.length, left, payeesAdded, 'Imported ');
  rememberRequest_('commit_import', request.id, data);
  // Dates before the first rate the sheet holds get theirs now (rates-backfill.gs).
  return { ok: true, data: withBackfilledRates_(data) };
}
