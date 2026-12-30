// =============================================================================
// LEDGER — Payees: the name rule, the payee part of a transaction (rule 8) and
// the check of an edited payee. Nothing here writes.
// =============================================================================

// What two names are compared by. Two names are the same payee when these
// are equal: `Sainsbury's`, `sainsburys` and ` SAINSBURYS ` are one, and so
// are `Café Nero` and `Cafe Nero`, `Straße` and `STRASSE`.
//   - letters are taken apart from their accents (Unicode NFKD) and the
//     accents dropped, so é is e however it was typed;
//   - case is folded through upper case, so ß is ss and İ is i;
//   - everything that is not a letter, a digit or a mark is removed.
// Only the accents of the Latin, Greek and Cyrillic alphabets are dropped
// (U+0300 to U+036F). The marks of other scripts are kept: in Devanagari
// they are the vowels, and राम and रोम are different words.
function normalise_(name) {
  const plain = function(text) { return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''); };
  return plain(plain(textOf_(name)).toUpperCase().toLowerCase()).replace(/[^\p{L}\p{N}\p{M}]/gu, '');
}

// Rule 8 of a transaction: who was paid, or who paid. Only income and
// spending take a payee. `payee_id` names one in use; `payee_name` is matched
// by its normalised form, and a name that matches nothing is a payee to
// create with the transaction.
// `context`: { payees (live rows), currentPayeeId (the row's own, '' when new),
// everyPayee (optional: every row of the tab, read once by an import) }.
// Returns { ok: false, error } or { ok: true, payeeId, row, create, revive }:
//   payeeId — what the transaction stores ('' with `create` set, until saved)
//   row     — the payee row matched, or null
//   create  — null or { name } of the payee to add
//   revive  — true when a retired payee was typed by name: it comes back
function resolvePayee_(body, kindKey, context) {
  const fail = function(code) { return { ok: false, error: code }; };
  const done = function(payeeId, row, create, revive) { return { ok: true, payeeId: payeeId, row: row, create: create, revive: revive }; };
  const sent = function(key) { return Object.prototype.hasOwnProperty.call(body, key); };
  const id = textOf_(body.payee_id), name = textOf_(body.payee_name);

  if (!Object.prototype.hasOwnProperty.call(payeeFields_(), kindKey)) {
    return id !== '' || name !== '' ? fail('payee_not_allowed') : done('', null, null, false);
  }

  const payees = Array.isArray(context.payees) ? context.payees : [];
  const current = textOf_(context.currentPayeeId);
  if (id !== '') {
    const row = payees.find(function(payee) { return String(payee.id) === id; });
    // A retired payee stays on the transaction that already has it.
    if (row === undefined || (!isActive_(row) && id !== current)) return fail('payee_invalid');
    return done(id, row, null, false);
  }
  if (name !== '') {
    const key = normalise_(name);
    if (key === '') return fail('payee_name_required');
    const long = textTooLong_(name, TEXT_LIMITS.name, 'The payee name');
    if (long !== null) return long;
    // A payee in use by that name; else the payee a merged-away one of that
    // name became, so typing the old name never makes the duplicate again.
    const live = payees.find(function(payee) { return normalise_(payee.name) === key; });
    const row = live !== undefined ? live : mergedPayeeFor_(key, payees, context.everyPayee);
    if (row === undefined) return done('', null, { name: name }, false);
    return done(String(row.id), row, null, !isActive_(row) && String(row.id) !== current);
  }
  // Nothing named. A field sent empty means no payee; no field at all keeps
  // the one the transaction has.
  return done(sent('payee_id') || sent('payee_name') ? '' : current, null, null, false);
}

// An edit of a payee: only the fields sent change.
// `context`: { payees (live rows), accounts (live rows), beneficiaries (live rows) }.
// Returns { ok: false, error, ... } or { ok: true, changes }.
function validatePayee_(body, row, context) {
  const fail = function(code) { return { ok: false, error: code }; };
  const sent = function(key) { return Object.prototype.hasOwnProperty.call(body, key); };
  const oneOf = function(list, value) { return value === '' || list.some(function(entry) { return entry.value === value; }); };
  const changes = {};

  if (sent('name')) {
    const name = textOf_(body.name);
    const key = normalise_(name);
    if (key === '') return fail('payee_name_required');
    const long = textTooLong_(name, TEXT_LIMITS.name, 'The name');
    if (long !== null) return long;
    const clash = context.payees.find(function(other) { return String(other.id) !== String(row.id) && normalise_(other.name) === key; });
    if (clash !== undefined) {
      return {
        ok: false, error: 'payee_name_taken',
        message: '\u201c' + name + '\u201d matches the existing payee ' + textOf_(clash.name) + '. Merge instead.',
        data: { payee: { id: String(clash.id), name: textOf_(clash.name) } },
      };
    }
    changes.name = name;
  }
  if (sent('payee_type_key')) {
    if (!oneOf(payeeTypes_(), textOf_(body.payee_type_key))) return fail('payee_type_invalid');
    changes.payee_type_key = textOf_(body.payee_type_key);
  }
  if (sent('channel')) {
    if (!oneOf(payeeChannels_(), textOf_(body.channel))) return fail('payee_channel_invalid');
    changes.channel = textOf_(body.channel);
  }
  for (const key of ['area', 'city', 'country', 'notes']) {
    if (!sent(key)) continue;
    const long = textTooLong_(body[key], TEXT_LIMITS[key], 'The ' + key);
    if (long !== null) return long;
    changes[key] = textOf_(body[key]);
  }

  // The debt this payee's interest and fees belong to.
  if (sent('linked_account_id')) {
    const id = textOf_(body.linked_account_id);
    const account = id === '' ? undefined : context.accounts.find(function(entry) { return String(entry.id) === id; });
    // A debt that has since been closed stays on a payee that already names it.
    const usable = account !== undefined && accountTypeKey_(account) === LIABILITY_TYPE && (isActive_(account) || id === textOf_(row.linked_account_id));
    if (id !== '' && !usable) return fail('payee_link_invalid');
    changes.linked_account_id = id;
  }
  if (sent('beneficiary_key')) {
    const key = textOf_(body.beneficiary_key);
    const known = context.beneficiaries.some(function(entry) { return textOf_(entry.beneficiary_key) === key && isActive_(entry); });
    // A retired beneficiary stays on the payee that already has it.
    if (key !== '' && !known && key !== textOf_(row.beneficiary_key)) return fail('payee_link_invalid');
    changes.beneficiary_key = key;
  }
  // The project what is paid to it belongs to (0.61).
  if (sent('project_id')) {
    const project = projectSent_(body, row.project_id, context);
    if (project.ok !== true) return project;
    changes.project_id = project.projectId;
  }
  return { ok: true, changes: changes };
}
