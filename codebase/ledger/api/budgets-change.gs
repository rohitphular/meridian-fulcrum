// =============================================================================
// LEDGER — Budgets: how a target changes (since 0.60). The one rule behind the
// Budget screen's form (set_budget), a budget file (import-budget.gs) and
// "copy from last month" (copy_budget): placeTarget_ works a change out on the
// rows in memory, storeTargets_ writes what it changed. A file is planned and
// previewed with the first alone, so nothing is written by a preview.
// =============================================================================

// The target of `key` in force in `month`, among targets readBudgets_ read
// and placeTarget_ changed; undefined when there is none.
function targetInForce_(targets, key, month) {
  return targets.find(function(budget) { return budget.key === key && budget.removed !== true && budgetCovers_(budget, month); });
}

// Sets the target of `key` from `month` on, in `targets`; `amount` null
// removes it from that month on. `notes` is what is written about it (0.62);
// undefined leaves the notes as they are, and a target that starts in `month`
// then takes those of the one it follows. Earlier months keep the target they had:
//   1. a row that starts in `month` is changed (or marked removed);
//   2. otherwise the row in force is ended the month before, and a new row
//      starts in `month` (unless the target is being removed).
// A target set for a later month stays as it is: the new or changed row ends
// the month before that one starts (else it has no end), so the periods never
// overlap. Answers { action: none | added | updated | removed, next (the
// later month that has its own target, or ''), until (the month before it) }.
function placeTarget_(targets, key, month, amount, currency, notes) {
  const removing = amount === null;
  const own = targets.filter(function(budget) { return budget.key === key && budget.removed !== true; });
  const starting = own.find(function(budget) { return budget.start === month; });
  const inForce = own.find(function(budget) { return budgetCovers_(budget, month); });
  // The next target already set for a later month, if any.
  let next = '';
  own.forEach(function(budget) { if (budget.start > month && (next === '' || budget.start < next)) next = budget.start; });
  // A new or changed target runs until the month before the next one starts.
  const until = next === '' ? '' : previousMonth_(next);
  const end = function(budget, last) {
    budget.end = last;
    budget.row.end_month = last === '' ? '' : last + '-01';
    budget.changed = true;
  };

  let action = 'none';
  if (starting !== undefined) {
    if (removing) {
      starting.removed = true;
      action = 'removed';
    } else {
      starting.row.amount = amount;
      starting.row.currency_code = currency;
      if (notes !== undefined) starting.row.notes = notes;
      starting.changed = true;
      // The month it already ends in stays: correcting October's amount
      // must not stretch it over a November that was given no target.
      if (starting.end === '') end(starting, until);
      action = 'updated';
    }
  } else {
    if (inForce !== undefined) {
      end(inForce, previousMonth_(month));
      action = 'removed';
    }
    if (!removing) {
      targets.push({ key: key, start: month, end: until, made: true,
        row: { subcategory_key: key, amount: amount, currency_code: currency, start_month: month + '-01', end_month: until === '' ? '' : until + '-01',
          notes: notes !== undefined ? notes : inForce !== undefined ? textOf_(inForce.row.notes) : '' } });
      action = 'added';
    }
  }
  return { action: action, next: next, until: until };
}

// Writes what placeTarget_ changed: the rows that were there, then the new
// ones in one write.
function storeTargets_(sheet, targets) {
  targets.forEach(function(budget) {
    if (budget.made === true) return;
    if (budget.removed === true) writeObject_(sheet, softDelete_(budget.row));
    else if (budget.changed === true) writeObject_(sheet, stampUpdate_(budget.row));
  });
  appendObjects_(sheet, targets.filter(function(budget) { return budget.made === true && budget.removed !== true; })
    .map(function(budget) { return stampCreate_(budget.row); }));
}

// ── copy_budget ───────────────────────────────────────────────────────────────

// What the month before `month` could give it: how many spending subcategories
// in use had a target there (`had`), and the targets `month` has none for.
// Budget offers Copy only when there is one (budgets-core.gs, 0.67).
function copyable_(targets, categories, month) {
  const before = previousMonth_(month);
  const had = Object.keys(categories).filter(function(key) { return isActive_(categories[key]) && textOf_(categories[key].kind_key) === SPENDING_KIND; })
    .map(function(key) { return targetInForce_(targets, key, before); }).filter(function(target) { return target !== undefined; });
  return { had: had.length, missing: had.filter(function(target) { return targetInForce_(targets, target.key, month) === undefined; }) };
}

// Gives `month` the targets of the month before that it does not have: every
// spending subcategory in use with a target there and none here, with the
// same amount in the same currency and the same notes. A target `month` has is never changed. A
// target carries on by itself, so this fills the months one was ended for.
function copyBudget_(body) {
  if (!isMonth_(body.month)) return { ok: false, error: 'budget_month_invalid' };
  const month = textOf_(body.month);
  const range = dayOutOfRange_(month + '-01');
  if (range !== null) return range;

  const before = previousMonth_(month);
  const sheet = budgetsSheet_();
  const targets = readBudgets_(sheet);
  const categories = categoryIndex_();
  const last = copyable_(targets, categories, month);
  const had = last.had, copied = last.missing.length;
  last.missing.forEach(function(one) {
    placeTarget_(targets, one.key, month, roundMoney_(Number(one.row.amount) || 0), textOf_(one.row.currency_code), textOf_(one.row.notes));
  });
  if (copied > 0) storeTargets_(sheet, targets);
  console.log('copyBudget_: copied=' + copied + ' month=' + month);

  const here = monthOption_(month).label, there = monthOption_(before).label;
  return { ok: true, data: { month: month, copied: copied,
    message: had === 0 ? there + ' has no targets to copy.'
      : copied === 0 ? here + ' already has every target of ' + there + ', so nothing was copied.'
      : countText_(copied, 'target', 'targets') + ' copied from ' + there + ' to ' + here + '.' + (copied < had ? ' The ones ' + here + ' already had were not changed.' : '') } };
}
