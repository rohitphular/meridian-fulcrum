// =============================================================================
// LEDGER — Transactions: what the add form needs from get_options (the kinds,
// the subcategories and the accounts each side may use, the payees, who it can
// be for, and every word the form shows). Reads only.
// =============================================================================

// ── get_options: the add form ─────────────────────────────────────────────────

// Everything the add form draws. `categories` are the active rows in list
// order, `scopes` the resolved scopes with their eligible account ids,
// `accounts` the active accounts. Each subcategory carries the accounts its
// two sides may use, so the form never decides eligibility.
// `payees` is payeeOptions_(): the active payees, and per subcategory the ones
// used with it, most used first.
function addFormOptions_(categories, scopes, accounts, payees) {
  const payeeFields = payeeFields_();
  const payeeLists = payees === undefined ? { list: [], bySub: {} } : payees;
  const scopeOf = {};
  scopes.forEach(function(scope) { scopeOf[scope.scope_key] = scope; });
  const subtypes = subtypeIndex_();
  const subtypeName = function(key) { return Object.prototype.hasOwnProperty.call(subtypes, key) ? textOf_(subtypes[key].subtype_value) : key; };
  const icons = kindIcons_();
  const rules = kindRules_();

  // When each subcategory was last recorded.
  const lastUsed = {};
  liveRows_(readTransactions_()).forEach(function(row) {
    const key = textOf_(row.subcategory_key), at = isoText_(row.created_at);
    if (!Object.prototype.hasOwnProperty.call(lastUsed, key) || at > lastUsed[key]) lastUsed[key] = at;
  });

  const side = function(label, scopeKey) {
    if (scopeKey === '' || !Object.prototype.hasOwnProperty.call(scopeOf, scopeKey)) return null;
    const scope = scopeOf[scopeKey];
    return {
      label: label,
      account_ids: scope.account_ids,
      hint: scope.scope_value + ': ' + scope.subtype_keys.map(subtypeName).join(', ') + '.',
      empty_text: 'You have no account of this kind yet.',
    };
  };

  const kinds = [];
  let rows = [];
  ADD_FORM_KINDS.forEach(function(kindKey) {
    const ofKind = categories.filter(function(row) { return textOf_(row.kind_key) === kindKey; });
    if (ofKind.length === 0) return;
    // `default_subcategory_key` (0.43): what the form stands on when the kind is
    // chosen, where that is not simply the first of its list (a transfer opens on
    // Move money, the commonest, whichever was used last); '' otherwise.
    const opensOn = Object.prototype.hasOwnProperty.call(ADD_FORM_KIND_OPENS_ON, kindKey) ? ADD_FORM_KIND_OPENS_ON[kindKey] : '';
    // `hint` (0.55): what the kind means, in a few words, under its name on a wide window.
    kinds.push({ kind_key: kindKey, kind_value: textOf_(ofKind[0].kind_value), icon: icons[kindKey], hint: kindHint_(kindKey),
      default_subcategory_key: ofKind.some(function(row) { return textOf_(row.subcategory_key) === opensOn; }) ? opensOn : '' });
    // Recently used first, then the rest in list order.
    const recent = ofKind.filter(function(row) { return Object.prototype.hasOwnProperty.call(lastUsed, textOf_(row.subcategory_key)); })
      .sort(function(a, b) { const x = lastUsed[textOf_(a.subcategory_key)], y = lastUsed[textOf_(b.subcategory_key)]; return x < y ? 1 : x > y ? -1 : 0; })
      .slice(0, RECENT_SUBCATEGORIES);
    rows = rows.concat(recent, ofKind.filter(function(row) { return recent.indexOf(row) === -1; }));
  });

  return {
    kinds: kinds,
    default_kind: kinds.some(function(kind) { return kind.kind_key === ADD_FORM_DEFAULT_KIND; }) ? ADD_FORM_DEFAULT_KIND : (kinds.length > 0 ? kinds[0].kind_key : ''),
    categories: rows.map(function(row) {
      const labels = sideLabels_(textOf_(row.kind_key));
      return {
        subcategory_key:   textOf_(row.subcategory_key),
        subcategory_value: textOf_(row.subcategory_value),
        category_key:      textOf_(row.category_key),
        category_value:    textOf_(row.category_value),
        kind_key:          textOf_(row.kind_key),
        kind_value:        textOf_(row.kind_value),
        necessity:         textOf_(row.necessity),
        description:       textOf_(row.description),
        icon:              textOf_(row.icon),
        from:              side(labels.from, textOf_(row.from_scope_key)),
        to:                side(labels.to, textOf_(row.to_scope_key)),
        rule_text:         Object.prototype.hasOwnProperty.call(rules, textOf_(row.kind_key)) ? rules[textOf_(row.kind_key)] : '',
        // Whether it can belong to a project: everything but an adjustment.
        project:           textOf_(row.kind_key) !== ADJUSTMENT_KIND,
        // Said under the field while it has none (0.63); '' for a category that is as likely to have none.
        project_reminder:  projectReminder_(row),
        // Only spending says who it was for.
        who_for:           textOf_(row.kind_key) === SPENDING_KIND,
        // Null on the kinds that take no payee. `ids` lead the suggestions.
        payee:             !Object.prototype.hasOwnProperty.call(payeeFields, textOf_(row.kind_key)) ? null : {
          label:       payeeFields[textOf_(row.kind_key)].label,
          placeholder: payeeFields[textOf_(row.kind_key)].placeholder,
          ids:         Object.prototype.hasOwnProperty.call(payeeLists.bySub, textOf_(row.subcategory_key)) ? payeeLists.bySub[textOf_(row.subcategory_key)] : [],
        },
      };
    }),
    accounts: accounts.map(function(account) {
      return {
        id: account.id,
        label: account.name + ' \u00b7 ' + subtypeName(account.subtype_key) + ' \u00b7 ' + account.currency_code,
        amount_label: 'Amount (' + account.currency_code + ')',
        // A transfer between two currencies asks for both amounts.
        currency_code:  account.currency_code,
        // The project a new entry on it belongs to, unless something says otherwise.
        project_id:     openProjectId_(account.project_id),
        sent_label:     'Amount sent (' + account.currency_code + ')',
        received_label: 'Amount received (' + account.currency_code + ')',
      };
    }),
    payees: payeeLists.list,
    payee_hint: PAYEE_HINT,
    save_new_label: 'Add transaction', save_label: 'Save changes',
    // The Project field (0.61), or null while there is no project to choose.
    project: projectChoice_(PROJECT_HINTS.transaction),
    who_for: whoForOptions_(),
    amount_label: 'Amount',
    // Shown under the second amount: a hint about what was typed, never stored.
    rate_text: 'Implied rate: 1 {from} = {rate} {to}',
    rate_hint: 'Enter both amounts as they really were. No rate is stored.',
    other_empty_text: 'You have no second account of this kind yet.',
    timezone: settingValue_('home_timezone'),
    // What the form says when When was emptied, before anything is sent: as occurred_at_required.
    when_required_text: errorMessage_('occurred_at_required'),
    // The earliest moment the When field takes: the cut-off, or '' while nothing is frozen.
    earliest_at: currentCutoff_() === '' ? '' : currentCutoff_() + 'T00:00',
    empty_text: 'The category lists have not been set up yet. Set them up on Categories first.',
    accounts_link: 'Add an account',
    // The second save of a new entry: it keeps the form for the next one (0.39).
    save_more_label: 'Save and add another',
  };
}
