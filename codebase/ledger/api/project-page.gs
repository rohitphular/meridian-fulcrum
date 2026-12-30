// =============================================================================
// LEDGER — Projects: the page of one project (view_project, 0.63): what it
// brought in, what was paid out for it and what it really cost, over the whole
// history, by category and by month, and its budget against that cost. Added
// up from the money lines (lines-core.gs). Reads only.
// =============================================================================

// The months listed by name; the ones before them are one row.
const PROJECT_MONTHS_SHOWN = 12;
// The transactions listed at the end; the rest are in Transactions.
const PROJECT_LATEST_SHOWN = 5;

function viewProject_(params) {
  const row = findProject_(readProjects_(), params === undefined || params === null ? '' : params.id);
  if (row === undefined) return { ok: false, error: 'project_not_found' };
  const id = String(row.id), name = textOf_(row.name), display = settingValue_('display_currency');
  const context = transactionListContext_();
  const money = context.money, categories = context.categories;
  const exact = function(amount) { return money(amount, display); };
  const whole = function(amount) { return money(amount, display, 0); };
  const book = bookLines_(display);
  const lines = book.lines.filter(function(line) { return line.project === id; });
  const sum = lineTotals_(lines);
  const type = projectType_(textOf_(row.type_key));

  // One row of a table: what it is, then in, out and cost. A dash is "none of that", never nought pounds.
  const tableRow = function(key, label, part) {
    const cell = function(amount) { return amount === 0 ? PROJECT_DASH : exact(amount); };
    const cost = part.income === 0 && part.cost === 0 ? PROJECT_DASH : exact(part.cost);
    const said = [part.income === 0 ? '' : 'in ' + exact(part.income), part.out === 0 ? '' : 'out ' + exact(part.out)].filter(function(text) { return text !== ''; });
    return { key: key, name: label, line: said.length === 0 ? 'added to the debt, not paid yet' : said.join(' \u00b7 '), amount_text: cost, small_text: 'real cost',
      cells: { in: cell(part.income), out: cell(part.out) }, income: amountText_(part.income), out: amountText_(part.out), cost: amountText_(part.cost) };
  };
  const grouped = function(keyOf) {
    const by = {};
    lines.forEach(function(line) { const key = keyOf(line); if (!Object.prototype.hasOwnProperty.call(by, key)) by[key] = []; by[key].push(line); });
    return by;
  };
  const columns = function(first) {
    return [screenColumn_('name', first), screenColumn_('in', 'In', { numeric: true }), screenColumn_('out', 'Out', { numeric: true }), screenColumn_('cost', 'Real cost', { numeric: true })];
  };

  // Money put into an investment, or borrowed, is in none of the three figures: a category with nothing else has no row.
  const counts = function(part) { return part.income !== 0 || part.out !== 0 || part.charged !== 0; };
  const bySub = grouped(function(line) { return line.sub; });
  const categoryRows = Object.keys(bySub).map(function(key) {
    const label = Object.prototype.hasOwnProperty.call(categories, key) ? textOf_(categories[key].subcategory_value) : key;
    return { key: key, label: label, part: lineTotals_(bySub[key]) };
  }).filter(function(entry) { return counts(entry.part); }).sort(function(a, b) {
    const size = function(entry) { return entry.part.income + entry.part.out + entry.part.charged; };
    return size(b) - size(a) || (a.label < b.label ? -1 : 1);
  }).map(function(entry) { return tableRow(entry.key, entry.label, entry.part); });

  const byMonth = grouped(function(line) { return line.month; });
  const months = Object.keys(byMonth).filter(function(month) { return counts(lineTotals_(byMonth[month])); }).sort().reverse();
  const monthRows = months.slice(0, PROJECT_MONTHS_SHOWN).map(function(month) { return tableRow(month, monthOption_(month).short_label, lineTotals_(byMonth[month])); });
  const earlier = months.slice(PROJECT_MONTHS_SHOWN);
  if (earlier.length > 0) {
    monthRows.push(tableRow('earlier', countText_(earlier.length, 'earlier month', 'earlier months'),
      lineTotals_(earlier.reduce(function(all, month) { return all.concat(byMonth[month]); }, []))));
  }

  // The budget is what it may cost in all: against the real cost, at today's rate.
  const missing = missingRates_(lines);
  let budget = null;
  if ((Number(row.budget_amount) || 0) > 0) {
    const currency = textOf_(row.currency_code) === '' ? display : textOf_(row.currency_code);
    try { budget = roundMoney_(convert_(Number(row.budget_amount), currency, display, todayText_())); }
    catch (error) { if (error.message !== 'no_rate') throw error; if (missing.indexOf(currency) === -1) missing.push(currency); }
  }
  const spent = Math.max(0, sum.cost), over = budget !== null && spent > budget;
  const share = budget === null ? 0 : spent / budget * 100;

  const bare = lines.length === 0;
  // A loan was paid but no interest was ever recorded: the cost is then lower than it was.
  const noInterest = sum.repaid > 0 && sum.charged === 0;
  const figures = bare ? [] : [
    screenStat_('cost', 'Real cost', whole(sum.cost), { amount: amountText_(sum.cost), note: sum.cost < 0 ? 'more came in than it cost' : noInterest ? 'no loan interest recorded' : sum.income > 0 ? 'after what came in' : 'what it cost in all' }),
    screenStat_('in', 'Money in', whole(sum.income), { amount: amountText_(sum.income), note: 'income' }),
    screenStat_('out', 'Money out', whole(sum.out), { amount: amountText_(sum.out), note: sum.repaid > 0 ? whole(sum.repaid) + ' of it repaid debts' : 'paid' }),
  ];
  if (!bare && budget !== null) figures.push(screenStat_('budget', 'Budget', whole(budget), { amount: amountText_(budget), tone: over ? 'neg' : '', note: over ? whole(spent - budget) + ' over' : whole(budget - spent) + ' left' }));

  const all = matchingTransactions_(context, transactionFilter_({ group: TRANSACTION_GROUP_PROJECT + id }, context), '');
  const notes = [book.gap_text, missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ' on some of these dates, so those amounts are left out.'].filter(function(text) { return text !== ''; });
  const other = [sum.invested === 0 ? '' : exact(sum.invested) + ' put into investments', sum.borrowed === 0 ? '' : exact(sum.borrowed) + ' borrowed'].filter(function(text) { return text !== ''; });
  return { ok: true, data: {
    id:        id,
    name:      name,
    sub:       screenFacts_([type === undefined ? '' : type.label, projectDates_(row), isOpenProject_(row) ? '' : 'closed', bare ? 'no money recorded yet' : '']),
    display_currency: display,
    figures:   figures,
    how: screenHow_(bare ? [] : [
      'Real cost is everything spent on it, with the interest and fees of its loans, less what it brought in.',
      'Money out is what you paid: spending, and repayments to a loan or a mortgage. Interest added to a loan is not paid out until a repayment, so it is in the real cost only. What a repayment takes off the debt itself is not a cost.',
      noInterest ? 'A repayment was recorded and no interest was. Record the interest a loan charges each month, or the real cost reads too low.' : '',
      other.length === 0 ? '' : 'Not in these figures: ' + insightList_(other) + '.',
      'Paying a card and moving money between your own accounts are not counted: what was bought on the card is.',
      budget === null ? '' : 'The budget is set against the real cost' + (textOf_(row.currency_code) !== display ? ', at today\u2019s rate.' : '.'),
      'Each amount is in ' + display + ' at the rate of its own day.',
    ].filter(function(text) { return text !== ''; })),
    note:      notes.join(' '),
    note_link: missing.length > 0 ? ratesLink_() : null,
    categories: { title: 'By category', columns: columns('Category'), rows: categoryRows },
    months:     { title: 'By month', columns: columns('Month'), rows: monthRows },
    budget: bare || budget === null ? null : { title: 'Budget', rows: [{ key: 'budget', label: exact(spent) + ' of ' + exact(budget), text: over ? exact(spent - budget) + ' over' : exact(budget - spent) + ' left',
      small: insightShare_(spent, budget) === '' ? '0%' : insightShare_(spent, budget), bar: screenBar_(Math.min(100, share), over ? 'over' : '', 'Share of the budget used') }] },
    latest: { title: 'Latest transactions', rows: all.slice(0, PROJECT_LATEST_SHOWN).map(function(entry) {
      const listed = listRow_(context, entry, money);
      return { id: listed.id, icon: listed.icon, title: listed.title, line: shortDay_(entry.at.slice(0, 10)) + ' \u00b7 ' + [listed.cells.category, listed.cells.account].filter(function(text) { return text !== '' && text !== listed.title; }).join(' \u00b7 '),
        amount_text: listed.amount_text, small_text: listed.converted_text };
    // (The list is one month at a time: it opens on the month of the newest.)
    }), link: all.length === 0 ? null : { label: 'See ' + monthOption_(all[0].at.slice(0, 7)).short_label + ' in Transactions', month: all[0].at.slice(0, 7), go: 'transactions:group:' + TRANSACTION_GROUP_PROJECT + id } },
    empty_text: 'Nothing recorded for ' + name + ' yet. Choose it under Project when you add a transaction.',
    empty_icon: 'briefcase',
  } };
}
