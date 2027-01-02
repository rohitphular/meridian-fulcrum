// =============================================================================
// LEDGER — Suggestions on the New transaction form (view_suggestions, 1.6):
// what is most likely to be recorded now. By plain rules, from the sheet, each
// time; nothing is stored. In this order:
//   1. every bill, pay or transfer of Recurring that is due and not recorded
//      (saving it confirms it, as Confirm does);
//   2. patterns in what was recorded by hand: near this day of the month in 2
//      of the last 3 months, or on this weekday in 3 of the last 5 weeks;
//   3. what was recorded most often lately.
// 2 and 3 are five together at most. What is already recorded for this turn
// is left out. A suggestion fills the form; it never saves anything.
// =============================================================================

const SUGGEST_FIRST = 5;          // shown before "Show all"
const SUGGEST_DUE_FIRST = 3;      // of them, at most this many due, when there is anything else to show
const SUGGEST_HABITS = 5;
const SUGGEST_LATE_DAYS = 14;     // one of last month still not recorded is suggested this long
const SUGGEST_NEAR_DAYS = 3;      // "near this day of the month"
const SUGGEST_MONTHS = 3, SUGGEST_MONTHS_SEEN = 2, SUGGEST_MONTH_MOST = 2;
const SUGGEST_WEEKS = 5, SUGGEST_WEEKS_SEEN = 3;
const SUGGEST_OFTEN_DAYS = 60, SUGGEST_OFTEN_TIMES = 3;
const SUGGEST_DAILY_DAYS = 15;    // on this many of the last 35 days it is simply often, not "most Saturdays"
const SUGGEST_LOOK_DAYS = 100;

function viewSuggestions_() {
  const due = suggestedDue_(), habits = suggestedHabits_('').slice(0, SUGGEST_HABITS);
  const dueFirst = Math.min(due.length, Math.max(SUGGEST_DUE_FIRST, SUGGEST_FIRST - habits.length));
  const items = due.slice(0, dueFirst).concat(habits.slice(0, SUGGEST_FIRST - dueFirst), due.slice(dueFirst), habits.slice(SUGGEST_FIRST - dueFirst));
  return { ok: true, data: Object.assign({ items: items }, suggestWords_(items.length)) };
}

function suggestWords_(count) {
  return { title: 'Suggestions', hint: 'Press one to fill the form', first: SUGGEST_FIRST,
    more_label: count > SUGGEST_FIRST ? 'Show all (' + count + ')' : '', less_label: 'Show fewer' };
}

// What is usual with one payee, for when it has been chosen on the form (part of match_payee).
function suggestedFor_(payeeId) {
  const items = suggestedHabits_(payeeId).slice(0, SUGGEST_HABITS);
  return items.length === 0 ? null : Object.assign({ items: items }, suggestWords_(items.length));
}

function suggestedItem_(fields) {
  return Object.assign({ key: '', icon: 'tag', kind_key: '', title: '', sub: '', amount_text: '', why: '', due: false, hint: '', fill_text: '', undo_label: 'Undo', recurring: null, prefill: {} }, fields);
}

// ── Due ───────────────────────────────────────────────────────────────────────

function suggestedDue_() {
  const today = todayText_(), since = attentionDayAfter_(today, -SUGGEST_LATE_DAYS), month = today.slice(0, 7);
  const months = since.slice(0, 7) === month ? [month] : [since.slice(0, 7), month];
  const categories = categoryIndex_(), items = [];
  months.forEach(function(one) {
    viewRecurring_({ month: one }).data.rows.forEach(function(row) {
      // One that may be recorded already is left to Recurring, which shows what it may be.
      if (row.status !== 'due' || row.confirm === null || row.confirm.prefill.possible !== null || (one !== month && row.date < since)) return;
      const prefill = row.confirm.prefill, category = categories[prefill.subcategory_key];
      const ago = daysBetween_(row.date, today), when = ago === 0 ? 'due today' : ago === 1 ? 'due yesterday' : 'due ' + shortDay_(row.date).split(' ').slice(0, 2).join(' ');
      items.push(suggestedItem_({
        key: 'due:' + row.id + ':' + row.date, icon: category === undefined ? 'repeat' : textOf_(category.icon), kind_key: row.kind_key,
        title: row.name, sub: prefill.payee_name !== '' ? prefill.payee_name : row.short, amount_text: row.amount_text.replace(/^[+\u2212]/, ''), due: true,
        why: when.charAt(0).toUpperCase() + when.slice(1), fill_text: 'Filled from ' + row.name + ', ' + when + '.',
        prefill: { recurring_id: row.id, subcategory_key: prefill.subcategory_key, from_account_id: prefill.from_account_id, to_account_id: prefill.to_account_id, amount: Number(prefill.amount) > 0 ? prefill.amount : '',
          payee_name: prefill.payee_name, project_id: prefill.project_id, description: prefill.description, occurred_at: prefill.occurred_at, beneficiaries: [] },
      }));
    });
  });
  return items.sort(function(a, b) { const x = a.key.slice(-10), y = b.key.slice(-10); return x < y ? -1 : x > y ? 1 : 0; });
}

// ── Patterns, and what is used often ──────────────────────────────────────────

// The same day of the month `back` months before, or that month's last day.
function suggestDayBefore_(today, back) {
  const at = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 - back, year = Math.floor(at / 12), month = at % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return year + '-' + ('0' + (month + 1)).slice(-2) + '-' + ('0' + Math.min(Number(today.slice(8)), last)).slice(-2);
}

// Why it is suggested, or null: { rank, why, monthly (months in a row) }. `days` are the days it was recorded on.
function suggestReason_(days, today) {
  const ago = days.map(function(day) { return daysBetween_(day, today); });
  if (ago.indexOf(0) !== -1) return null;   // recorded today
  const weeks = [1, 2, 3, 4, 5].filter(function(week) { return ago.indexOf(week * 7) !== -1; }).length;
  const near = {};
  for (let back = 1; back <= SUGGEST_MONTHS; back++) {
    near[back] = days.some(function(day) { return Math.abs(daysBetween_(day, suggestDayBefore_(today, back))) <= SUGGEST_NEAR_DAYS; });
  }
  const seen = [1, 2, 3].filter(function(back) { return near[back]; }).length, lately = Math.min.apply(null, ago);
  const unique = days.filter(function(day, i) { return days.indexOf(day) === i; });
  if (seen >= SUGGEST_MONTHS_SEEN && unique.length <= SUGGEST_MONTHS * SUGGEST_MONTH_MOST && lately > 2 * SUGGEST_NEAR_DAYS + 1) {
    return { rank: 0, why: 'Around this day each month', monthly: seen === SUGGEST_MONTHS };
  }
  const recent = unique.filter(function(day) { return daysBetween_(day, today) <= SUGGEST_WEEKS * 7; }).length;
  if (weeks >= SUGGEST_WEEKS_SEEN && recent < SUGGEST_DAILY_DAYS) {
    return { rank: 1, why: 'Most ' + ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][new Date(today + 'T00:00:00Z').getUTCDay()], monthly: false };
  }
  return ago.filter(function(n) { return n <= SUGGEST_OFTEN_DAYS; }).length >= SUGGEST_OFTEN_TIMES ? { rank: 2, why: 'Often used', monthly: false } : null;
}

// What is recorded by hand, grouped by payee and subcategory (without a payee, by its accounts too), best first. With
// `payeeId`, everything recorded with that payee lately, whatever its pattern.
function suggestedHabits_(payeeId) {
  const money = moneyFormatter_(), today = todayText_(), since = attentionDayAfter_(today, -SUGGEST_LOOK_DAYS);
  const categories = categoryIndex_(), members = scopeMembers_(), groups = {}, accounts = {}, payees = {};
  accountOptions_().forEach(function(account) { accounts[account.id] = account; });
  readPayees_().filter(isActive_).forEach(function(payee) { payees[String(payee.id)] = textOf_(payee.name); });
  liveRows_(readTransactions_()).forEach(function(row) {
    const day = wallTimeText_(row.occurred_at).slice(0, 10), payee = textOf_(row.payee_id), sub = textOf_(row.subcategory_key);
    if (day < since || day > today || textOf_(row.recurring_id) !== '' || (payeeId !== '' && payee !== payeeId)) return;
    const key = JSON.stringify(payee !== '' ? [sub, payee] : [sub, '', textOf_(row.from_account_id), textOf_(row.to_account_id)]);
    if (!Object.prototype.hasOwnProperty.call(groups, key)) groups[key] = [];
    groups[key].push({ row: row, day: day, at: wallTimeText_(row.occurred_at) });
  });
  const expected = readRecurring_().filter(isActive_);
  const beneficiaries = readLookup_('beneficiaries'), self = selfKey_(beneficiaries), found = [];
  // An account the form offers on that side; none where the category has no such side.
  const usable = function(scope, id) {
    return scope === '' ? id === '' : Object.prototype.hasOwnProperty.call(accounts, id) && (members[scope] || []).indexOf(accounts[id].subtype_key) !== -1;
  };
  Object.keys(groups).forEach(function(key) {
    const group = groups[key].sort(function(a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; }), last = group[0].row;
    const sub = textOf_(last.subcategory_key), payee = textOf_(last.payee_id), from = textOf_(last.from_account_id), to = textOf_(last.to_account_id);
    const category = categories[sub];
    if (category === undefined || !isActive_(category) || textOf_(category.kind_key) === ADJUSTMENT_KIND || ADD_FORM_KINDS.indexOf(textOf_(category.kind_key)) === -1) return;
    if (!usable(textOf_(category.from_scope_key), from) || !usable(textOf_(category.to_scope_key), to)) return;
    if (payee !== '' && !Object.prototype.hasOwnProperty.call(payees, payee)) return;
    if (from !== '' && to !== '' && accounts[from].currency_code !== accounts[to].currency_code) return;
    // Recurring looks after it already.
    if (expected.some(function(item) { const who = textOf_(item.payee_id); return textOf_(item.subcategory_key) === sub && (who === '' || payee === '' || who === payee); })) return;
    const days = group.map(function(entry) { return entry.day; });
    const reason = suggestReason_(days, today) || (payeeId === '' ? null : { rank: 3, why: 'Usual here', monthly: false });
    if (reason === null) return;

    const side = from !== '' ? 'from_amount' : 'to_amount', currency = accounts[from !== '' ? from : to].currency_code;
    const amounts = group.slice(0, 5).map(function(entry) { return Number(entry.row[side]); }).filter(function(n) { return n > 0; });
    if (amounts.length === 0) return;
    const same = amounts.every(function(n) { return n === amounts[0]; });
    const middle = amounts.slice().sort(function(a, b) { return a - b; })[Math.floor(amounts.length / 2)];
    const about = same ? '' : 'about ' + money(middle, currency, 0);
    const name = textOf_(category.subcategory_value), who = payee === '' ? '' : payees[payee];
    const people = sharedWith_(last, textOf_(category.kind_key), beneficiaries, self);
    const amount = same ? amountText_(amounts[0]) : '';
    found.push({ rank: reason.rank, count: group.length, last: group[0].at, item: suggestedItem_({
      key: 'habit:' + key, icon: textOf_(category.icon), kind_key: textOf_(category.kind_key), title: name,
      sub: who !== '' ? who : [from, to].filter(function(id) { return id !== ''; }).map(function(id) { return accounts[id].name; }).join(' to '),
      amount_text: same ? money(amounts[0], currency) : about, why: reason.why, hint: about,
      fill_text: 'Filled from ' + name + (who === '' ? '' : ' at ' + who) + '.',
      // Seen in each of the last three months: it may as well be expected.
      recurring: !reason.monthly ? null : { label: 'Make this recurring?', start: { name: who !== '' ? who : name, subcategory_key: sub, from: from, to: to, amount: same ? amount : amountText_(middle), payee: who, frequency: RECURRING_MONTHLY, day_of_month: String(Number(today.slice(8))) } },
      prefill: { recurring_id: '', subcategory_key: sub, from_account_id: from, to_account_id: to, amount: amount, payee_name: who, project_id: '', description: '', occurred_at: '', beneficiaries: people },
    }) });
  });
  return found.sort(function(a, b) { return a.rank - b.rank || b.count - a.count || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0); }).map(function(one) { return one.item; });
}
