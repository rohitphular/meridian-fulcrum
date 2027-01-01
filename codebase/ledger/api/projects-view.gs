// =============================================================================
// LEDGER — Projects: the Projects screen's payload (view_projects): every
// project, open ones first, with what names it, and the form one is added and
// edited with. Reads only; the changes are in projects-core.gs.
// =============================================================================

// '1 Mar 2027 to 9 Mar 2027', 'from 1 Mar 2027', 'until 9 Mar 2027' or ''.
function projectDates_(row) {
  const from = dayText_(row.starts_on), to = dayText_(row.ends_on);
  if (from !== '' && to !== '') return from === to ? shortDay_(from) : shortDay_(from) + ' to ' + shortDay_(to);
  return from !== '' ? 'from ' + shortDay_(from) : to !== '' ? 'until ' + shortDay_(to) : '';
}

// `q` narrows the list by name.
function viewProjects_(params) {
  const words = projectWords_();
  const all = readProjects_();
  const uses = projectUses_();
  const search = textOf_(params === undefined || params === null ? '' : params.q);
  const needle = normalise_(search);
  const byName = function(a, b) { return textOf_(a.name).toLowerCase().localeCompare(textOf_(b.name).toLowerCase()); };
  const open = all.filter(isOpenProject_).sort(byName);
  const closed = all.filter(function(row) { return !isOpenProject_(row); }).sort(byName);
  const listed = open.concat(closed).filter(function(row) { return needle === '' || normalise_(row.name).indexOf(needle) !== -1; });

  const rows = listed.map(function(row) {
    const id = String(row.id), name = textOf_(row.name);
    const type = projectType_(textOf_(row.type_key));
    const isOpen = isOpenProject_(row);
    const used = Object.prototype.hasOwnProperty.call(uses, id) ? uses[id] : { accounts: [], payees: [], recurring: [], transactions: 0, held: 0 };
    const dates = projectDates_(row);
    const typeLabel = type === undefined ? textOf_(row.type_key) : type.label;
    const removable = projectRemovable_(row, uses);
    const status = isOpen ? screenBadgeCell_('Open', 'positive') : screenBadgeCell_('Closed', 'neutral');
    const list = function(label, names) { return names.length === 0 ? [] : [{ label: label, text: names.slice().sort().join(', ') }]; };
    const actions = [{ key: 'page', label: words.page_label, icon: 'right' }, { key: 'edit', label: 'Edit', icon: 'pencil' }].concat(projectLinks_(id));
    if (!isOpen) actions.push({ key: 'reopen', label: words.reopen_label, icon: 'undo' });
    if (removable) actions.push({ key: 'remove', label: words.remove_label, icon: 'trash' });
    else if (isOpen) actions.push({ key: 'close', label: words.close_label, icon: 'stop' });
    return {
      id:          id,
      updated_at:  isoText_(row.updated_at),
      name:        name,
      icon:        projectIcon_(textOf_(row.type_key)),
      is_open:     isOpen,
      flags:       isOpen ? [] : [screenBadge_('Closed', 'neutral')],
      line:        screenFacts_([typeLabel, dates]),
      short:       typeLabel,
      amount_text: String(used.transactions),
      small_text:  used.transactions === 1 ? 'transaction' : 'transactions',
      cells: {
        type: typeLabel, dates: dates === '' ? PROJECT_DASH : dates, status: status,
      },
      sort: { project: name.toLowerCase(), type: typeLabel.toLowerCase(), dates: dayText_(row.starts_on) || dayText_(row.ends_on) || null, used: used.transactions, status: status.text.toLowerCase() },
      note:        isOpen ? '' : words.closed_note,
      // What names it, in the opened row.
      facts:       (dates === '' ? [] : [{ label: 'Dates', text: dates }]).concat(list('Accounts', used.accounts)).concat(list('Payees', used.payees), list('Recurring', used.recurring),
        textOf_(row.notes) === '' ? [] : [{ label: 'Notes', text: textOf_(row.notes) }]),
      actions:     actions,
      ask: {
        close:  { text: 'Close ' + name + '? It stops being offered; what was recorded for it stays.', yes: 'Yes, close it' },
        remove: { text: 'Remove ' + name + '? Nothing was recorded for it.', yes: 'Yes, remove it' },
      },
      form: { name: name, type_key: textOf_(row.type_key), starts_on: dayText_(row.starts_on), ends_on: dayText_(row.ends_on), notes: textOf_(row.notes) },
    };
  });

  return { ok: true, data: {
    title:         PROJECTS_TITLE,
    count:         all.length,
    summary:       all.length === 0 ? '' : screenFacts_([open.length + ' open', closed.length === 0 ? '' : closed.length + ' closed']),
    how:           screenHow_(all.length === 0 ? [] : [
      'A project keeps together what one thing costs, across categories: a home, a trip, a piece of work.',
      'A transaction belongs to one project at most. A new one takes the project of the recurring transaction it confirms, then of its account, then of its payee, and you can change it before you save.',
      'What is recorded keeps its project: changing an account or a payee later moves nothing already recorded.',
      'A project that is finished is closed: it is no longer offered, and its history stays. One that nothing names can be removed.',
    ]),
    columns: [
      screenColumn_('project', 'Project', { sort: true }), screenColumn_('type', 'Type', { sort: true }), screenColumn_('dates', 'Dates', { sort: true }),
      screenColumn_('status', 'Status', { sort: true }), screenColumn_('used', 'Transactions', { numeric: true, sort: true }),
      screenColumn_('actions', 'Actions', { kind: 'actions' }),
    ],
    sort_words:    { label: 'Sort by', up: 'ascending', down: 'descending' },
    filter:        { q: search },
    search_label:  words.search_label,
    empty_text:    needle === '' ? words.empty_text : words.search_empty,
    empty_icon:    'briefcase',
    types:         projectTypes_().map(function(type) { return { value: type.value, label: type.label }; }),
    labels:        { name: 'Name', type_key: 'Type', starts_on: 'Starts on', ends_on: 'Ends on', notes: 'Notes' },
    hints:         { starts_on: 'Optional.', ends_on: 'Optional. It is not closed by itself on this day.' },
    edit:          { title: 'Edit project', save_label: 'Save changes', cancel_label: 'Cancel', keep_label: words.keep_label },
    add: {
      label: words.add_label, title: words.add_label, hint: 'Only the name and the type are needed.', save_label: 'Add project', cancel_label: 'Cancel',
      form: { name: '', type_key: projectTypes_()[0].value, starts_on: '', ends_on: '', notes: '' },
    },
    import_action: importEntry_('projects'),
    limits:        textLimits_(),
    rows:          rows,
  } };
}
