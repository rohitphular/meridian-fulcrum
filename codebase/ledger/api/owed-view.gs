// =============================================================================
// LEDGER — Owed to you (0.85): what the screen shows (view_owed). Reads only.
// =============================================================================

// What a new one starts from when it is opened on a payment (`transaction_id`):
// the payment's amount less what is owed on it already, its day and its words.
// null when that payment is not there, or no money left an account in it.
function owedStart_(id, claims, accountOf, payeeName, money) {
  const row = findTransaction_(id);
  if (row === undefined) return null;
  const account = accountOf[textOf_(row.from_account_id)];
  if (account === undefined) return null;
  const currency = textOf_(account.currency_code);
  const marked = claims.filter(function(claim) { return textOf_(claim.row.transaction_id) === String(row.id) && textOf_(claim.row.currency_code) === currency; });
  const taken = marked.reduce(function(sum, claim) { return sum + claim.amount; }, 0);
  const amount = roundMoney_((Number(row.from_amount) || 0) - taken);
  return {
    values: { person: '', reason: textOf_(row.description) || payeeName(row.payee_id), amount: amount > 0 ? amountText_(amount) : '', currency_code: currency, owed_on: wallTimeText_(row.occurred_at).slice(0, 10), transaction_id: String(row.id) },
    note: owedSource_(row, currency, payeeName, money) + (marked.length === 0 ? '' : ' Owed on it already: ' + marked.map(function(claim) { return money(claim.amount, currency) + ' by ' + textOf_(claim.row.person); }).join(', ') + '.'),
  };
}

// 'From a payment of £84.00 to Olive Grove on 12 Dec 2026.'
function owedSource_(row, currency, payeeName, money) {
  const payee = payeeName(row.payee_id);
  return 'From a payment of ' + money(roundMoney_(Number(row.from_amount) || 0), currency) + (payee === '' ? '' : ' to ' + payee) + ' on ' + shortDay_(wallTimeText_(row.occurred_at).slice(0, 10)) + '.';
}

// params: { transaction_id }, optional. Totals are in the display currency at
// today's rate; every other amount is in its own.
function viewOwed_(params) {
  const words = owedWords_(), money = moneyFormatter_(), today = todayText_(), display = settingValue_('display_currency');
  const claims = owedClaims_(), noRate = {}, accountOf = {}, payees = {}, payments = {};
  readAccounts_().forEach(function(row) { accountOf[String(row.id)] = row; });
  readPayees_().forEach(function(row) { payees[String(row.id)] = textOf_(row.name); });
  const payeeName = function(id) { return Object.prototype.hasOwnProperty.call(payees, textOf_(id)) ? payees[textOf_(id)] : ''; };
  const linked = {};
  claims.forEach(function(claim) { if (textOf_(claim.row.transaction_id) !== '') linked[textOf_(claim.row.transaction_id)] = true; });
  if (Object.keys(linked).length > 0) liveRows_(readTransactions_()).forEach(function(row) { if (linked[String(row.id)] === true) payments[String(row.id)] = row; });

  // Where it came from. Nothing is said of a payment that is not there any more: it was deleted, or its month has left the sheet.
  const source = function(claim) {
    const row = payments[textOf_(claim.row.transaction_id)];
    if (row === undefined) return '';
    const account = accountOf[textOf_(row.from_account_id)];
    return account === undefined ? '' : owedSource_(row, textOf_(account.currency_code), payeeName, money);
  };
  const card = function(claim) {
    const row = claim.row, currency = textOf_(row.currency_code), reason = textOf_(row.reason), since = shortDay_(dayText_(row.owed_on)), settled = claim.left === 0;
    const last = claim.paid.length === 0 ? '' : dayText_(claim.paid[claim.paid.length - 1].repaid_on);
    return {
      id: String(row.id), updated_at: isoText_(row.updated_at), icon: OWED_ICON,
      title: settled ? textOf_(row.person) : reason === '' ? 'Since ' + since : reason,
      line: screenFacts_(settled ? [reason, last === '' ? '' : 'paid back ' + shortDay_(last)] : [reason === '' ? '' : since, claim.back > 0 ? money(claim.back, currency) + ' of ' + money(claim.amount, currency) + ' paid back' : '']),
      amount_text: money(settled ? claim.amount : claim.left, currency), amount_note: settled ? 'paid back' : 'still owed',
      source: source(claim),
      paid: claim.paid.map(function(one) { return { id: String(one.id), updated_at: isoText_(one.updated_at), text: money(roundMoney_(Number(one.amount) || 0), currency), date_text: shortDay_(dayText_(one.repaid_on)), delete_label: words.remove_label }; }),
      actions: (settled ? [] : [{ key: 'repay', label: words.repay_label, icon: 'check' }, { key: 'edit', label: words.edit_label, icon: 'pencil' }])
        .concat([{ key: 'delete', label: words.delete_label, icon: 'trash' }]),
      values: { person: textOf_(row.person), reason: reason, amount: fieldText_(claim.amount), currency_code: currency, owed_on: dayText_(row.owed_on), transaction_id: textOf_(row.transaction_id) },
      repay: { amount: fieldText_(claim.left), paid_on: today, note: textOf_(row.person) + ' owes ' + money(claim.left, currency) + (reason === '' ? '' : ' for ' + reason) + '.' },
      _paid: last,
    };
  };
  const sent = function(one) { const copy = {}; Object.keys(one).forEach(function(key) { if (key.charAt(0) !== '_') copy[key] = one[key]; }); return copy; };

  // Open ones by person, whoever has owed longest first; one name however it was typed.
  const people = {}, order = [];
  let total = 0, oldest = '';
  claims.filter(function(claim) { return claim.left > 0; }).sort(function(a, b) { return dayText_(a.row.owed_on) < dayText_(b.row.owed_on) ? -1 : dayText_(a.row.owed_on) > dayText_(b.row.owed_on) ? 1 : 0; }).forEach(function(claim) {
    const name = textOf_(claim.row.person), key = name.toLowerCase(), currency = textOf_(claim.row.currency_code);
    if (!Object.prototype.hasOwnProperty.call(people, key)) { people[key] = { name: name, sums: {}, items: [] }; order.push(key); }
    people[key].sums[currency] = roundMoney_((people[key].sums[currency] || 0) + claim.left);
    people[key].items.push(sent(card(claim)));
    if (oldest === '') oldest = dayText_(claim.row.owed_on);
    try { total += roundMoney_(convert_(claim.left, currency, display, today)); }
    catch (error) { if (error.message !== 'no_rate') throw error; noRate[currency] = true; }
  });
  const settled = claims.filter(function(claim) { return claim.left === 0; }).map(card).sort(function(a, b) { return a._paid > b._paid ? -1 : a._paid < b._paid ? 1 : 0; }).map(sent);

  const currencies = activeCurrencies_().map(function(row) { return textOf_(row.currency_code); }).filter(function(code) { return code !== GOLD_CODE; });
  const seen = {}, names = [];
  claims.map(function(claim) { return textOf_(claim.row.person); }).concat(readLookup_('beneficiaries').filter(function(one) { return isActive_(one) && textOf_(one.relationship_key) !== SELF_RELATIONSHIP; }).map(function(one) { return textOf_(one.beneficiary_value); })).forEach(function(name) {
    if (name === '' || seen[name.toLowerCase()] === true) return;
    seen[name.toLowerCase()] = true; names.push(name);
  });
  names.sort(function(a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); });
  const wanted = textOf_(params.transaction_id);
  const start = wanted === '' ? null : owedStart_(wanted, claims, accountOf, payeeName, money);
  const missing = Object.keys(noRate);
  const days = oldest === '' ? 0 : daysBetween_(oldest, today);
  return {
    ok: true,
    data: {
      title: OWED_TITLE,
      sub: order.length === 0 ? '' : screenFacts_([countText_(order.length, 'person', 'people'), settled.length === 0 ? '' : settled.length + ' paid back']),
      how: screenHow_(claims.length === 0 ? [] : ['This is a count beside your books. Spending, income, balances and net worth stay as they are: what you paid is still your spending in full.',
        'When the money reaches an account, add it on Transactions as well.']),
      note: missing.length === 0 ? '' : 'There is no exchange rate for ' + missing.join(', ') + ', so those amounts are left out of the total. Fetch today\u2019s rates in Settings.',
      note_link: ratesLink_(),
      figures: order.length === 0 ? [] : [
        { key: 'total', label: 'Still owed to you', text: money(roundMoney_(total), display, 0), note: '' },
        { key: 'oldest', label: 'Owed longest', text: days === 0 ? 'Since today' : countText_(days, 'day', 'days'), note: people[order[0]].name },
      ],
      icon: OWED_ICON, add_label: words.add_label, empty_text: words.empty_text,
      people: order.map(function(key) {
        const one = people[key];
        return { name: one.name, total_text: Object.keys(one.sums).map(function(currency) { return money(one.sums[currency], currency); }).join(' + '), items: one.items };
      }),
      settled_title: words.settled_title, settled: settled,
      confirm: words.confirm,
      form: Object.assign({}, words.form, {
        person_max: TEXT_LIMITS.name, reason_max: TEXT_LIMITS.description, people: names, currencies: currencies, date_min: EARLIEST_DAY, date_max: today,
        blank: { person: '', reason: '', amount: '', currency_code: currencies.indexOf(display) === -1 ? currencies[0] || '' : display, owed_on: today, transaction_id: '' },
        start: start,
      }),
      repay: Object.assign({}, words.repay, { date_min: EARLIEST_DAY, date_max: today }),
    },
  };
}
