// =============================================================================
// LEDGER — Money lines (0.63): the whole book as one list of plain lines, each
// what one transaction did with money: which month, what kind of move, which
// category, account, payee, project and person, and how much in the display
// currency. A project's page adds these up.
//
// The sheet holds the last months only. What left it is in the `history-lines`
// report, which the local job works out from the full history by this same rule
// (jobs/reports/history.py) for the days before the cut-off, already added up;
// here are the days from the cut-off on. So the two never overlap, and a
// figure reads the same before and after a month leaves the sheet.
//
// What a line is (`flow`), decided per transaction and never netted:
//   spent      spending paid from money you have, or on a card
//   charged    spending added to a debt that is not a card: the interest or a
//              fee of a loan. It costs, but nothing was paid yet
//   income     income received
//   repaid     a repayment to a debt that is not a card
//   invested, withdrawn, borrowed
// Money out is spent + repaid, money in is income, and the real cost is
// spent + charged − income: a repayment pays the interest that was charged and
// then the debt itself, and paying a debt off is not a cost.
// Paying a card is no line (what was bought on it is), nor is moving money
// between your own accounts or an adjustment.
// =============================================================================

const LINE_FLOWS = ['spent', 'charged', 'income', 'repaid', 'invested', 'withdrawn', 'borrowed'];
const REPORT_HISTORY = 'history-lines';
// A day with no exchange rate for a currency: its line has this flow with the code after it and no money, so what is
// left out is known for whichever lines are looked at (missingRates_), not for the whole book.
const LINE_NO_RATE = 'no-rate:';

// What a transaction did: { flow, account (the row whose currency `amount` is
// in), amount }, or null when it is no line.
function lineFlow_(row, category, accountOf, cardLike) {
  const account = function(id) { return Object.prototype.hasOwnProperty.call(accountOf, String(id)) ? accountOf[String(id)] : null; };
  const kind = category === null ? '' : textOf_(category.kind_key), key = textOf_(row.subcategory_key);
  const from = account(row.from_account_id), to = account(row.to_account_id);
  const out = function(flow) { return from === null ? null : { flow: flow, account: from, amount: Number(row.from_amount) || 0 }; };
  const back = function(flow) { return to === null ? null : { flow: flow, account: to, amount: Number(row.to_amount) || 0 }; };
  if (kind === INCOME_KIND) return back('income');
  if (kind === SPENDING_KIND) return out(from !== null && accountTypeKey_(from) === LIABILITY_TYPE && !isSpendableDebt_(from, cardLike) ? 'charged' : 'spent');
  if (key === HOME_DEBT_REPAYMENT) return isSpendableDebt_(to, cardLike) ? null : out('repaid');
  if (key === HOME_INVEST) return out('invested');
  if (key === HOME_WITHDRAW) return back('withdrawn');
  if (key === HOME_BORROWING) return back('borrowed');
  return null;
}

// Every line: { lines, since, gap_text }. (One of the sheet also has its transaction's `id` and its `day`.)
//   lines     [{ month, flow, sub, account, payee, project, person, pence, count }]. Spending is one line
//             for each person it was for; `count` is 1 on the first of them, so counts add up as well
//   since     '' when the lines are the whole history, else the first day they cover
//   gap_text  why they are not, and what to do about it; '' when they are
function bookLines_(display) {
  const categories = categoryIndex_(), cardLike = spendableDebtSubtypes_(categories), selfKey = selfKey_(readLookup_('beneficiaries'));
  const accountOf = {}, lines = [];
  readAccounts_().forEach(function(row) { accountOf[String(row.id)] = row; });
  const cutoff = currentCutoff_();
  liveRows_(readTransactions_()).forEach(function(row) {
    const day = transactionDay_(row), sub = textOf_(row.subcategory_key);
    if (day === '' || (cutoff !== '' && day < cutoff)) return;
    const move = lineFlow_(row, Object.prototype.hasOwnProperty.call(categories, sub) ? categories[sub] : null, accountOf, cardLike);
    if (move === null) return;
    const line = function(person, pence, count) {
      lines.push({ month: day.slice(0, 7), flow: move.flow, sub: sub, account: String(move.account.id), payee: textOf_(row.payee_id), project: textOf_(row.project_id),
        person: person, pence: pence, count: count, id: String(row.id), day: day });
    };
    let amount;
    try { amount = roundMoney_(convert_(move.amount, textOf_(move.account.currency_code), display, day)); }
    catch (error) { if (error.message !== 'no_rate') throw error; move.flow = LINE_NO_RATE + textOf_(move.account.currency_code); line('', 0, 1); return; }
    const split = move.flow === 'spent' || move.flow === 'charged' ? splitOf_(row, SPENDING_KIND, selfKey) : [];
    if (split.length === 0) line('', Math.round(amount * 100), 1);
    else beneficiaryAmounts_(amount, split).forEach(function(part, i) { line(split[i].beneficiary_key, Math.round(part * 100), i === 0 ? 1 : 0); });
  });
  const before = cutoff === '' ? { lines: [], gap_text: '' } : historyLines_(cutoff, display);
  return { lines: before.lines.concat(lines), since: before.gap_text === '' ? '' : cutoff, gap_text: before.gap_text };
}

// The currencies some of `lines` had no rate for.
function missingRates_(lines) {
  const codes = {};
  lines.forEach(function(line) { if (line.flow.indexOf(LINE_NO_RATE) === 0) codes[line.flow.slice(LINE_NO_RATE.length)] = true; });
  return Object.keys(codes).sort();
}

// The lines of the days before `cutoff`, from the report: { lines, gap_text }. The report is
// used only when it is about exactly those days and in the currency on screen; else there are none,
// and `gap_text` says so.
function historyLines_(cutoff, display) {
  const none = function(why) { return { lines: [], gap_text: 'Only what happened from ' + shortDay_(cutoff) + ' on is counted here: ' + why }; };
  const first = reportOf_(REPORT_HISTORY, REPORT_PERIOD_ALL);
  if (first === null || textOf_(first.payload.cutoff) !== cutoff) return none('older months are added by the next sync.');
  if (textOf_(first.payload.display_currency) !== display) return none('older months were worked out in ' + textOf_(first.payload.display_currency) + '. The next sync does them again in ' + display + '.');
  const lines = [];
  for (let page = 1; page <= Number(first.payload.pages); page++) {
    const held = page === 1 ? first : reportOf_(REPORT_HISTORY, REPORT_PERIOD_ALL + '-' + page);
    if (held === null || held.generated_at !== first.generated_at || !Array.isArray(held.payload.rows) || !Array.isArray(held.payload.names)) {
      console.warn('historyLines_: error=page_missing page=' + page);
      return none('a part of the older months could not be read. Sync again.');
    }
    // A row is the month, six places in the page's own list of names (−1 for none), the pence and the count.
    const name = function(at) { return at === -1 ? '' : textOf_(held.payload.names[at]); };
    held.payload.rows.forEach(function(row) {
      lines.push({ month: String(row[0]), flow: name(row[1]), sub: name(row[2]), account: name(row[3]), payee: name(row[4]), project: name(row[5]), person: name(row[6]), pence: Number(row[7]), count: Number(row[8]) });
    });
  }
  return { lines: lines, gap_text: '' };
}

// What lines add up to, in the display currency: { income, out, cost, repaid, charged, invested, borrowed, count }.
function lineTotals_(lines) {
  const sum = {};
  LINE_FLOWS.forEach(function(flow) { sum[flow] = 0; });
  let count = 0;
  lines.forEach(function(line) { if (Object.prototype.hasOwnProperty.call(sum, line.flow)) sum[line.flow] += line.pence; count += line.count; });
  const pounds = function(pence) { return roundMoney_(pence / 100); };
  return { income: pounds(sum.income), out: pounds(sum.spent + sum.repaid), cost: pounds(sum.spent + sum.charged - sum.income), repaid: pounds(sum.repaid), charged: pounds(sum.charged),
    invested: pounds(sum.invested - sum.withdrawn), borrowed: pounds(sum.borrowed), count: count };
}
