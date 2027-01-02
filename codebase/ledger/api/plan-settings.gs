// =============================================================================
// LEDGER — What the user chose for the debt plan (0.91): kept as one row of
// `settings` (debt_plan), written only by save_debt_plan. Ids of debts that are
// gone are left where they are and mean nothing.
// =============================================================================

const PLAN_SETTING = 'debt_plan';
// How far ahead a debt can be given a month to be paid by.
const PLAN_BY_MONTHS = 60;
// The day of the month the extra is paid on until another is chosen (1.16).
const PLAN_EXTRA_DAY = 15;

// `tried` is an extra Debts is only trying out (1.5), null for the one that is kept: nothing of it is saved.
// { extra, day (of the month it is paid on), currency, typed (the extra as it is kept), unrated, order, mine: [ids], out: { id: true | false }, by: { id: 'YYYY-MM' }, aim: { free: 'YYYY-MM' } | null }
function planChosen_(tried) {
  let kept = {};
  try { kept = JSON.parse(settingValue_(PLAN_SETTING) || '{}'); }
  catch (error) { console.warn('planChosen_: error=debt_plan_unreadable'); }
  if (!isPlainObject_(kept)) kept = {};
  const out = {}, by = {}, display = settingValue_('display_currency');
  // Kept in the currency it was typed in.
  let extra = Number(kept.extra), unrated = '';
  const typed = { extra: extra > 0 && Number.isFinite(extra) ? extra : 0, currency: typeof kept.currency === 'string' ? kept.currency : display };
  if (extra > 0 && typeof kept.currency === 'string' && kept.currency !== display) {
    try { extra = convert_(extra, kept.currency, display, todayText_()); }
    catch (error) { if (error.message !== 'no_rate') throw error; extra = 0; unrated = kept.currency; }
  }
  if (isPlainObject_(kept.out)) Object.keys(kept.out).forEach(function(id) { if (typeof kept.out[id] === 'boolean') out[id] = kept.out[id]; });
  if (isPlainObject_(kept.by)) Object.keys(kept.by).forEach(function(id) { if (isMonth_(kept.by[id])) by[id] = kept.by[id]; });
  const trying = typeof tried === 'number';
  return {
    day: isDayOfMonth_(kept.day) ? kept.day : PLAN_EXTRA_DAY,
    extra: trying ? tried : Number.isFinite(extra) && extra > 0 ? roundMoney_(extra) : 0,
    order: PLAN_ORDERS.indexOf(kept.order) === -1 ? PLAN_ORDERS[0] : kept.order,
    mine: Array.isArray(kept.mine) ? kept.mine.filter(function(id) { return typeof id === 'string'; }) : [],
    out: out, by: by, currency: display, typed: typed, unrated: trying ? '' : unrated,
    // The month the plan ended in when it was last changed: what Home compares with (plan-home.gs).
    aim: isPlainObject_(kept.aim) && isMonth_(kept.aim.free) ? { free: kept.aim.free } : null,
  };
}

function isDayOfMonth_(value) {
  return Number.isInteger(value) && value >= 1 && value <= 31;
}

// The day the extra of `month` is paid on: the last of a month that is too short for it.
function extraDay_(chosen, month) {
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  return month + '-' + twoDigits_(Math.min(chosen.day, last));
}

// ── save_debt_plan ────────────────────────────────────────────────────────────

// One change at a time, so two devices do not undo each other's:
//   { change: 'extra', value, day }   an amount in the display currency, or '' for none (from Budget, 1.5), and the day it is paid on (1.16; not sent, it stays)
//   { change: 'order', value }        one of PLAN_ORDERS
//   { change: 'move', id, value }     'first' | 'up' | 'down': from the order on screen, which then is the user's own
//   { change: 'out', id, value }      true leaves that debt out, false takes it back in
//   { change: 'by', id, value }       a month it has to be paid by, or '' for none
function saveDebtPlan_(body) {
  const chosen = planChosen_(), today = todayText_(), change = textOf_(body.change), bad = { ok: false, error: 'plan_invalid' };
  if (change === 'extra') {
    const text = textOf_(body.value), amount = text === '' ? { ok: true, value: 0 } : moneyField_(body.value, 'amount_invalid');
    if (amount.ok !== true) return amount;
    if (amount.value < 0) return { ok: false, error: 'amount_invalid' };
    if (body.day !== undefined && body.day !== null) {
      const day = /^\d{1,2}$/.test(textOf_(body.day)) ? Number(textOf_(body.day)) : 0;
      if (!isDayOfMonth_(day)) return { ok: false, error: 'plan_day_invalid' };
      chosen.day = day;
    }
    chosen.extra = amount.value;
    chosen.typed = { extra: amount.value, currency: chosen.currency };
    chosen.unrated = '';
  } else if (change === 'order') {
    if (PLAN_ORDERS.indexOf(body.value) === -1) return bad;
    chosen.order = body.value;
  } else if (change !== 'move' && change !== 'out' && change !== 'by') {
    return bad;
  } else {
    const id = textOf_(body.id), plan = debtPlan_(readAccounts_(), readRecurring_(), chosen, settingValue_('display_currency'), today, true);
    if (!plan.book.debts.some(function(debt) { return debt.id === id; })) return { ok: false, error: 'account_not_found' };
    if (change === 'out') {
      if (typeof body.value !== 'boolean') return bad;
      chosen.out[id] = body.value;
    } else if (change === 'by') {
      const month = textOf_(body.value);
      if (month === '') delete chosen.by[id];
      else if (!isMonth_(month) || month < today.slice(0, 7) || month > monthAfter_(today.slice(0, 7), PLAN_BY_MONTHS)) return bad;
      else chosen.by[id] = month;
    } else {
      const ids = plan.ordered[plan.order].map(function(debt) { return debt.id; }), at = ids.indexOf(id);
      const to = body.value === 'first' ? 0 : body.value === 'up' ? at - 1 : body.value === 'down' ? at + 1 : -1;
      if (at === -1 || to < 0 || to >= ids.length) return bad;
      ids.splice(to, 0, ids.splice(at, 1)[0]);
      // A debt that is left out keeps its place for when it is taken back in.
      chosen.mine = ids.concat(chosen.mine.filter(function(one) { return ids.indexOf(one) === -1; }));
      chosen.order = 'mine';
    }
  }
  const now = debtPlan_(readAccounts_(), readRecurring_(), chosen, settingValue_('display_currency'), today, true);
  // With no rate for the extra or for a debt the month is not the plan's: the one before it stays.
  if (chosen.unrated === '' && now.lost.length === 0) chosen.aim = now.run.done && now.inside.length > 0 ? { free: monthAfter_(now.month, now.run.months) } : null;
  // The extra goes back as it was typed, in its own currency: another change never rewrites it (0.97).
  writeSetting_(PLAN_SETTING, JSON.stringify({ extra: chosen.typed.extra, currency: chosen.typed.currency, day: chosen.day, order: chosen.order, mine: chosen.mine, out: chosen.out, by: chosen.by, aim: chosen.aim }));
  console.log('saveDebtPlan_: change=' + change);
  return { ok: true, data: { change: change, message: change !== 'extra' ? '' : chosen.extra === 0 ? 'Nothing extra is set aside for the debts.' : 'Extra for debts: ' + budgetMoney_(moneyFormatter_(), chosen.extra, chosen.currency) + ' on the ' + ordinal_(chosen.day) + ' of each month.' } };
}
