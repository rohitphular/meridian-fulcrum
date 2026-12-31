// =============================================================================
// LEDGER — Window: the cut-off, the checkpoints balances start from, the
// frozen-history rule, and the three actions only the local job may call.
// prune_before is the only place in the product that physically deletes rows.
// =============================================================================

function checkpointsSheet_() {
  return getOrCreateSheet(ACCOUNT_CHECKPOINTS_SHEET, CHECKPOINT_COLUMNS, { keyColumns: CHECKPOINT_KEY_COLUMNS });
}

// The first day of the month WINDOW_MONTHS before `day`'s month. For
// 2026-12-21 it is 2026-09-01; for 2027-02-15, 2026-11-01. '' for no day.
function cutoffFor_(day) {
  const text = dayText_(day);
  if (text === '') return '';
  let year = Number(text.slice(0, 4));
  let month = Number(text.slice(5, 7)) - WINDOW_MONTHS;
  while (month < 1) { month += 12; year--; }
  return year + '-' + (month < 10 ? '0' : '') + month + '-01';
}

// The checkpoints as { cutoff, count, byAccount: { id: { checkpoint_on,
// balance } } }. `cutoff` is the date they carry ('' when there are none: no
// sync has set one yet, and nothing is frozen). Read once per data version.
function readCheckpoints_() {
  return accountMemo_('checkpoints', function() {
    const byAccount = {};
    let cutoff = '', count = 0;
    // Reading never makes the tab: it first appears with the first checkpoint.
    const sheet = existingSheet_(ACCOUNT_CHECKPOINTS_SHEET);
    (sheet === null ? [] : liveRows_(sheetToObjects(sheet))).forEach(function(row) {
      const on = dayText_(row.checkpoint_on), id = textOf_(row.account_id), balance = Number(row.balance);
      if (on === '' || id === '' || textOf_(row.balance) === '' || !Number.isFinite(balance)) return;
      count++;
      if (on > cutoff) cutoff = on;
      if (!Object.prototype.hasOwnProperty.call(byAccount, id) || on > byAccount[id].checkpoint_on) byAccount[id] = { checkpoint_on: on, balance: balance };
    });
    return { cutoff: cutoff, count: count, byAccount: byAccount };
  });
}

function forgetCheckpoints_() {
  delete ACCOUNT_MEMO_.checkpoints;
}

// The current cut-off as yyyy-MM-dd, or '' until a sync has set one. It moves
// only when a sync moves it.
function currentCutoff_() {
  return readCheckpoints_().cutoff;
}

function hasCheckpoint_(account) {
  return Object.prototype.hasOwnProperty.call(readCheckpoints_().byAccount, String(account.id));
}

// The day a transaction row happened on (its own wall time), read once per row.
function transactionDay_(row) {
  if (row._day === undefined) row._day = wallTimeText_(row.occurred_at).slice(0, 10);
  return row._day;
}

// An account's balance given a set of checkpoints (`byAccount`, as in
// readCheckpoints_). With a checkpoint: its balance + received − sent over
// transactions on or after its date. Without: opening_balance + received −
// sent over every transaction. A transaction dated in the first minute of the
// checkpoint's day counts after it, never before and never twice.
// `dropBefore` (a day, or '') leaves out every transaction before that day,
// as if it were no longer in the sheet: what the balance will be after a prune.
function balanceUsing_(account, byAccount, dropBefore) {
  const id = String(account.id);
  const checkpoint = Object.prototype.hasOwnProperty.call(byAccount, id) ? byAccount[id] : null;
  let balance = checkpoint === null ? (Number(account.opening_balance) || 0) : checkpoint.balance;
  const from = checkpoint === null ? '' : checkpoint.checkpoint_on;
  const floor = dropBefore !== undefined && dropBefore > from ? dropBefore : from;
  liveRows_(readTransactions_()).forEach(function(row) {
    const to = String(row.to_account_id) === id, sent = String(row.from_account_id) === id;
    if (!to && !sent) return;
    if (floor !== '' && transactionDay_(row) < floor) return;
    if (to) balance += Number(row.to_amount) || 0;
    if (sent) balance -= Number(row.from_amount) || 0;
  });
  return roundMoney_(balance);
}

// ── Frozen history ────────────────────────────────────────────────────────────

// "1 Aug 2026"
function cutoffLabel_(day) {
  return dayLabel_(day).split(' ').slice(1).join(' ');
}

// The refusal for a transaction dated before the cut-off, or null when
// `occurredAt` (a wall time or a day) is not frozen. Until the first
// checkpoint there is no cut-off and nothing is frozen.
function frozenFailure_(occurredAt) {
  const cutoff = currentCutoff_();
  const day = textOf_(occurredAt).slice(0, 10);
  if (cutoff === '' || day === '' || day >= cutoff) return null;
  return {
    ok: false, error: 'history_frozen',
    message: 'History before ' + cutoffLabel_(cutoff) + ' is frozen: it has left the sheet and is kept in Postgres. To correct it, record an adjustment dated today, with the reason in its description.',
  };
}

// ── What Settings and the forms say about the window ──────────────────────────

// `today` is today in the home timezone.
function windowInfo_(today) {
  const cutoff = currentCutoff_();
  const next = cutoffFor_(today);
  const due = next !== '' && next > cutoff;
  return {
    cutoff: cutoff,
    cutoff_text: cutoff === '' ? '' : cutoffLabel_(cutoff),
    next_cutoff: next,
    due: due,
    // What the next sync will do, when it will move the cut-off.
    due_text: !due ? ''
      : cutoff === '' ? 'The first sync that finds history before ' + cutoffLabel_(next) + ' moves it out of the sheet: it stays in Postgres, and each account keeps its balance.'
      : 'A new month has started since the last sync: the next sync moves the cut-off to ' + cutoffLabel_(next) + '.',
    // Words for a month the sheet no longer holds (shown in Local only, where
    // the local job can still read it from Postgres).
    older: {
      title: 'Held in Postgres',
      held_text: 'This month is no longer in the sheet. It is held in Postgres, read-only.',
      held_hint: 'Open Home or Transactions to see it, or go back to a month inside the window.',
      back_label: 'Back to this month',
    },
  };
}

// ── The local job's actions ───────────────────────────────────────────────────

// Compared in full whatever the first difference, so the time taken says nothing.
function sameText_(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// The refusal for a request that is not the local job's, or null. The router
// has already checked the session; this checks the secret that only the local
// job's environment file holds. The secret is never logged.
function jobRefusal_(body) {
  const stored = PropertiesService.getScriptProperties().getProperty(JOB_SECRET_PROPERTY);
  if (stored === null || String(stored).length < JOB_SECRET_MIN_LENGTH) {
    console.warn('jobRefusal_: error=job_not_setup');
    return { ok: false, error: 'job_not_setup' };
  }
  const given = typeof body.job_secret === 'string' ? body.job_secret : '';
  if (!sameText_(given, String(stored))) {
    console.warn('jobRefusal_: error=job_only');
    return { ok: false, error: 'job_only' };
  }
  return null;
}

// Money sent by the job: plain decimal text with at most two places.
function jobAmount_(value) {
  return typeof value === 'string' && /^-?\d+(\.\d{1,2})?$/.test(value) ? roundMoney_(Number(value)) : null;
}

// Replaces every checkpoint row in one write. Refused, with nothing written,
// unless: the date is a first of the month, no later than today's cut-off and
// no earlier than the current one; every entry names a different account that
// exists; no account that has a checkpoint is left out; and every account's
// balance, worked out from the new rows with everything before the date left
// out, equals its balance now. So a checkpoint can never change a balance,
// and the prune that follows cannot either.
function writeCheckpoints_(body) {
  const refused = jobRefusal_(body) || resetRefusal_();
  if (refused !== null) return refused;
  const bad = { ok: false, error: 'checkpoint_invalid' };

  const on = cleanDay_(body.checkpoint_on);
  const current = readCheckpoints_();
  if (on === '' || on.slice(8) !== '01' || on > cutoffFor_(todayText_()) || on < current.cutoff) return bad;
  if (!Array.isArray(body.checkpoints) || body.checkpoints.length === 0) return bad;

  const accounts = readAccounts_();
  const next = {};
  for (let i = 0; i < body.checkpoints.length; i++) {
    const entry = body.checkpoints[i];
    if (entry === null || typeof entry !== 'object') return bad;
    const id = textOf_(entry.account_id);
    const balance = jobAmount_(entry.balance);
    if (balance === null || findAccount_(accounts, id) === undefined || Object.prototype.hasOwnProperty.call(next, id)) return bad;
    next[id] = { checkpoint_on: on, balance: balance };
  }
  if (Object.keys(current.byAccount).some(function(id) { return findAccount_(accounts, id) !== undefined && !Object.prototype.hasOwnProperty.call(next, id); })) return bad;

  const moved = accounts.filter(function(account) { return balanceUsing_(account, next, on) !== balanceOf_(account); });
  if (moved.length > 0) {
    console.warn('writeCheckpoints_: error=checkpoint_mismatch accounts=' + moved.length);
    return {
      ok: false, error: 'checkpoint_mismatch',
      message: 'The checkpoint would change the balance of ' + moved.map(function(account) { return textOf_(account.name); }).join(', ') + ', so nothing was written.',
    };
  }

  const sheet = checkpointsSheet_();
  const headers = sheetHeaders_(sheet);
  const rows = Object.keys(next).map(function(id) {
    return rowValues_(headers, stampCreate_({ account_id: id, checkpoint_on: on, balance: next[id].balance }));
  });
  // One write: the new rows over the old, and blanks over any old rows left.
  const blank = headers.map(function() { return ''; });
  for (let n = rows.length; n < sheet.getLastRow() - 1; n++) rows.push(blank);
  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  forgetCheckpoints_();
  console.log('writeCheckpoints_: checkpoint_on=' + on + ' accounts=' + Object.keys(next).length);
  return { ok: true, data: { checkpoint_on: on, written: Object.keys(next).length } };
}

// Deletes the given 1-based rows of a tab, from the bottom up, one call per
// run of neighbouring rows. Rows that stay are never rewritten.
function deleteSheetRows_(sheet, rowNumbers) {
  if (rowNumbers.length === 0) return;
  const rows = rowNumbers.slice().sort(function(a, b) { return b - a; });
  // Sheets refuses to delete every row under the frozen header.
  if (rows.length >= sheet.getMaxRows() - 1) sheet.insertRowsAfter(sheet.getMaxRows(), 1);
  let end = rows[0], start = rows[0];
  for (let i = 1; i <= rows.length; i++) {
    if (i < rows.length && rows[i] === start - 1) { start = rows[i]; continue; }
    sheet.deleteRows(start, end - start + 1);
    if (i < rows.length) { end = rows[i]; start = rows[i]; }
  }
}

// The rows a prune to `cutoff` would remove, per tab, as sheet rows (deleted
// ones included): every transaction dated before the cut-off, the beneficiary
// rows of those transactions, and the rates before the cut-off. A beneficiary
// row whose transaction is not in the sheet at all goes too: an earlier prune
// removed its transaction and stopped before it. For each currency the latest
// rate on or before the cut-off stays, with everything after it, so the first
// days of the window still find a rate.
// For each currency, the first day its rates stay in the sheet when
// everything before `cutoff` leaves. An amount is converted with both
// currencies' rates from one day: the latest day on or before its own on which
// both have a rate (ratePair_). So a currency keeps its rates from the earliest
// of: its own latest rate on or before the cut-off, and the latest day on or
// before the cut-off that it shares with each other currency. Every
// conversion dated in the window then finds exactly the rates it found before.
// The local job works out the same days (rate_keep_from in jobs/core/window.py).
function rateKeepFrom_(rates, cutoff) {
  const days = {};
  liveRows_(rates).forEach(function(row) {
    const day = dayText_(row.rate_on), code = textOf_(row.currency_code);
    if (day === '' || day > cutoff || !(Number(row.rate) > 0)) return;
    if (!Object.prototype.hasOwnProperty.call(days, code)) days[code] = {};
    days[code][day] = true;
  });
  const keepFrom = {};
  const codes = Object.keys(days);
  codes.forEach(function(code) {
    const own = Object.keys(days[code]).sort();
    let keep = own[own.length - 1];
    codes.forEach(function(other) {
      if (other === code) return;
      for (let i = own.length - 1; i >= 0; i--) {
        if (days[other][own[i]] === true) { if (own[i] < keep) keep = own[i]; break; }
      }
    });
    keepFrom[code] = keep;
  });
  return keepFrom;
}

function pruneCandidates_(cutoff) {
  const every = sheetToObjects(transactionsSheet_());
  const transactions = every.filter(function(row) {
    const day = wallTimeText_(row.occurred_at).slice(0, 10);
    return day !== '' && day < cutoff;
  });
  const gone = {}, present = {};
  every.forEach(function(row) { present[textOf_(row.id)] = true; });
  transactions.forEach(function(row) { gone[textOf_(row.id)] = true; });
  const splits = sheetToObjects(splitsSheet_()).filter(function(row) {
    const id = textOf_(row.transaction_id);
    return Object.prototype.hasOwnProperty.call(gone, id) || !Object.prototype.hasOwnProperty.call(present, id);
  });
  const rates = sheetToObjects(ratesSheet_());
  const keepFrom = rateKeepFrom_(rates, cutoff);
  const oldRates = rates.filter(function(row) {
    const day = dayText_(row.rate_on), code = textOf_(row.currency_code);
    return day !== '' && Object.prototype.hasOwnProperty.call(keepFrom, code) && day < keepFrom[code];
  });
  return { transaction_beneficiaries: splits, transactions: transactions, exchange_rates: oldRates };
}

// A cell as the text it is compared by, for a column of the given kind. The
// local job writes what Postgres holds in exactly this form (proof_text in
// jobs/sync/prune.py): an empty cell is '', money has two places, a rate
// eight, a day is yyyy-MM-dd, a local date-time yyyy-MM-ddTHH:mm:ss, an id is
// lowercase, and text is the cell as it is.
function proofText_(value, kind) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' && value.trim() === '') return '';
  if (kind === 'date') return dayText_(value);
  if (kind === 'wall') return wallTimeText_(value);
  if (kind === 'uuid') return String(value).trim().toLowerCase();
  if (kind === 'money' || kind === 'rate' || kind === 'number') {
    const n = typeof value === 'number' || typeof value === 'string' ? parseNumber_(value) : null;
    if (n === null) return String(value);
    if (kind === 'money') return amountText_(n);
    if (kind === 'rate') return n.toFixed(RATE_DECIMALS);
    const rounded = Number(n.toFixed(PROOF_NUMBER_DECIMALS));
    return String(rounded === 0 ? 0 : rounded);
  }
  return String(value);
}

// The columns of a row that differ from what the job says Postgres holds
// (`values`: { column: text }), by name. A column only one side knows differs.
function proofDifferences_(row, kinds, values) {
  const sent = values !== null && typeof values === 'object' && !Array.isArray(values) ? values : {};
  const differing = Object.keys(kinds).filter(function(column) {
    return !Object.prototype.hasOwnProperty.call(sent, column) || typeof sent[column] !== 'string' || sent[column] !== proofText_(row[column], kinds[column]);
  });
  return differing.concat(Object.keys(sent).filter(function(column) { return !Object.prototype.hasOwnProperty.call(kinds, column); }));
}

// Physically removes transactions, their beneficiary rows and rates dated
// before `cutoff`. Refused, with nothing removed, unless:
//   - there are checkpoints and every one carries exactly this date, so a
//     prune can never run ahead of the checkpoint;
//   - every row it would remove is named in `rows` with the updated_at the
//     sheet has now and with the values Postgres holds for it, and those are
//     the values the sheet has now: the job's proof that Postgres holds that
//     very row. The values matter because a cell changed by hand keeps its
//     row's updated_at, so the timestamp alone would let the change be lost;
//   - no account's balance would change.
// `rows` is { tab: { id: { updated_at, values: { column: text } } } }.
function pruneBefore_(body) {
  const refused = jobRefusal_(body) || resetRefusal_();
  if (refused !== null) return refused;

  const cutoff = cleanDay_(body.cutoff);
  const tab = existingSheet_(ACCOUNT_CHECKPOINTS_SHEET);
  const stored = tab === null ? [] : liveRows_(sheetToObjects(tab));
  if (cutoff === '' || stored.length === 0 || cutoff > cutoffFor_(todayText_())
      || stored.some(function(row) { return dayText_(row.checkpoint_on) !== cutoff; })) {
    console.warn('pruneBefore_: error=prune_not_checkpointed');
    return { ok: false, error: 'prune_not_checkpointed' };
  }

  const candidates = pruneCandidates_(cutoff);
  const proven = body.rows !== null && typeof body.rows === 'object' && !Array.isArray(body.rows) ? body.rows : {};
  const kinds = prunedColumnKinds_();
  for (let t = 0; t < PRUNED_SHEETS.length; t++) {
    const tab = PRUNED_SHEETS[t];
    const known = proven[tab] !== null && typeof proven[tab] === 'object' ? proven[tab] : {};
    const proofOf = function(row) {
      const id = textOf_(row.id);
      const proof = id !== '' && Object.prototype.hasOwnProperty.call(known, id) ? known[id] : null;
      return proof !== null && typeof proof === 'object' && !Array.isArray(proof) ? proof : null;
    };
    const unproven = candidates[tab].filter(function(row) {
      const proof = proofOf(row), stamp = Date.parse(isoText_(row.updated_at));
      return proof === null || !Number.isFinite(stamp) || Date.parse(textOf_(proof.updated_at)) !== stamp;
    });
    if (unproven.length > 0) {
      console.warn('pruneBefore_: error=prune_not_verified tab=' + tab + ' rows=' + unproven.length);
      return { ok: false, error: 'prune_not_verified' };
    }
    for (let r = 0; r < candidates[tab].length; r++) {
      const row = candidates[tab][r];
      const columns = proofDifferences_(row, kinds[tab], proofOf(row).values);
      if (columns.length === 0) continue;
      // The tab, the id and the columns; never what either side holds.
      console.warn('pruneBefore_: error=prune_row_differs tab=' + tab + ' id=' + textOf_(row.id) + ' columns=' + columns.join(','));
      return {
        ok: false, error: 'prune_row_differs',
        message: 'The row ' + textOf_(row.id) + ' of the ' + tab + ' tab is not the same in the sheet and in Postgres (' + columns.join(', ')
          + '), so nothing was removed. It was probably changed by hand in the sheet: set its updated_at to the time now, then sync again.',
      };
    }
  }

  const checkpoints = readCheckpoints_().byAccount;
  const moved = readAccounts_().filter(function(account) { return balanceUsing_(account, checkpoints, cutoff) !== balanceOf_(account); });
  if (moved.length > 0) {
    console.warn('pruneBefore_: error=prune_would_change_balance accounts=' + moved.length);
    return {
      ok: false, error: 'prune_would_change_balance',
      message: 'Removing history before ' + cutoffLabel_(cutoff) + ' would change the balance of ' + moved.map(function(account) { return textOf_(account.name); }).join(', ') + ', so nothing was removed.',
    };
  }

  const sheets = { transaction_beneficiaries: splitsSheet_(), transactions: transactionsSheet_(), exchange_rates: ratesSheet_() };
  // Rows are about to go. The data version moves first, so that a prune cut
  // short (Apps Script stops a request after six minutes) cannot leave a
  // cached screen that still shows them. The router bumps it again at the end.
  if (PRUNED_SHEETS.some(function(tab) { return candidates[tab].length > 0; })) bumpDataVersion_();
  // A recurring transaction whose amount is fixed by a transaction that is
  // about to go keeps that fact on its own row (keepRecordedLocks_, 0.43).
  keepRecordedLocks_(candidates.transactions);
  const removed = {};
  PRUNED_SHEETS.forEach(function(tab) {
    deleteSheetRows_(sheets[tab], candidates[tab].map(function(row) { return row._row; }));
    removed[tab] = candidates[tab].length;
  });
  forgetTransactions_();
  forgetSplits_();
  RATE_INDEX_ = null;
  console.log('pruneBefore_: cutoff=' + cutoff + ' transactions=' + removed.transactions + ' beneficiary_rows=' + removed.transaction_beneficiaries + ' rates=' + removed.exchange_rates);
  return { ok: true, data: { cutoff: cutoff, removed: removed, live_transactions: liveRows_(candidates.transactions).length } };
}

// Adds rate sets for days that have none; a day that has any row is left as
// it is. `sets` is [{ rate_on, rates: { GBP: '68.42', ... } }]. A set must be
// whole: a rate above zero, with at most RATE_DECIMALS places, for every
// active currency and no other. Everything is checked before anything is
// written, and the new rows go in as one write with source `local`.
function writeRates_(body) {
  const refused = jobRefusal_(body);
  if (refused !== null) return refused;
  const bad = { ok: false, error: 'rates_invalid' };
  if (!Array.isArray(body.sets)) return bad;

  const today = todayText_();
  const codes = readLookup_('currencies').filter(isActive_)
    .map(function(row) { return textOf_(row.currency_code); })
    .filter(function(code) { return code !== '' && code !== GOLD_CODE; });
  const pattern = new RegExp('^\\d+(\\.\\d{1,' + RATE_DECIMALS + '})?$');
  const sets = [];
  const asked = {};
  for (let i = 0; i < body.sets.length; i++) {
    const set = body.sets[i];
    if (set === null || typeof set !== 'object' || set.rates === null || typeof set.rates !== 'object' || Array.isArray(set.rates)) return bad;
    const day = cleanDay_(set.rate_on);
    if (day === '' || day > today || Object.prototype.hasOwnProperty.call(asked, day)) return bad;
    if (Object.keys(set.rates).length !== codes.length) return bad;
    const rates = {};
    for (let c = 0; c < codes.length; c++) {
      const text = set.rates[codes[c]];
      if (typeof text !== 'string' || !pattern.test(text) || !(Number(text) > 0)) return bad;
      rates[codes[c]] = Number(text);
    }
    asked[day] = true;
    sets.push({ rate_on: day, rates: rates });
  }

  const sheet = ratesSheet_();
  const have = {};
  sheetToObjects(sheet).forEach(function(row) { have[dayText_(row.rate_on)] = true; });
  const headers = sheetHeaders_(sheet);
  const rows = [];
  const added = [];
  sets.forEach(function(set) {
    if (Object.prototype.hasOwnProperty.call(have, set.rate_on)) return;
    added.push(set.rate_on);
    codes.forEach(function(code) {
      rows.push(rowValues_(headers, stampCreate_({ rate_on: set.rate_on, currency_code: code, rate: set.rates[code], source: RATE_SOURCE_LOCAL })));
    });
  });
  if (rows.length > 0) sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
  RATE_INDEX_ = null;
  console.log('writeRates_: asked=' + sets.length + ' added_days=' + added.length + ' rows=' + rows.length);
  return { ok: true, data: { added: added, rows: rows.length, skipped: sets.length - added.length } };
}
