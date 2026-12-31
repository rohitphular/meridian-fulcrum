// What a sync leaves behind, for a sheet in memory: the cut-off is set, every
// transaction before it goes from the transactions tab into the tab the search
// over all months reads, and the report that counts them is written. The
// backend's own job actions do the writing; the runtime needs the property
// LEDGER_JOB_SECRET (JOB_SECRET here). `extra` are more reports to write.
'use strict';
const JOB_SECRET = 'stand-in-job-secret-0123456789';

function leaveSheet(runtime, { extra = [] } = {}) {
  const { ctx } = runtime;
  const job = body => {
    const answer = runtime.post({ job_secret: JOB_SECRET, ...body });
    if (answer.ok !== true) throw new Error(`${body.action}: ${answer.error} ${answer.message ?? ''}`);
    return answer.data;
  };
  const text = value => ctx.textOf_(value);
  const cutoff = ctx.cutoffFor_(ctx.todayText_());
  const { display, self } = ctx.transactionListContext_();
  const tab = runtime.sheets.find(sheet => sheet.name === 'transactions');
  const at = name => tab.rows[0].indexOf(name);
  const day = row => ctx.wallTimeText_(row[at('occurred_at')]).slice(0, 10);
  const older = tab.rows.slice(1).filter(row => day(row) !== '' && day(row) < cutoff);
  const lines = older.filter(row => text(row[at('deleted_at')]) === '').map(row => {
    const get = name => text(row[at(name)]);
    const category = ctx.readLookup_('categories').find(entry => text(entry.subcategory_key) === get('subcategory_key'));
    const split = ctx.splitOf_({ id: get('id') }, text(category?.kind_key), self);
    const money = side => (get(side + '_account_id') === '' ? '' : Number(row[at(side + '_amount')]).toFixed(2));
    const shown = side => {
      if (money(side) === '') return '';
      const account = ctx.readAccounts_().find(entry => String(entry.id) === get(side + '_account_id'));
      try { return ctx.roundMoney_(ctx.convert_(Number(money(side)), text(account.currency_code), display, day(row))).toFixed(2); } catch (_) { return ''; }
    };
    return [get('id'), ctx.wallTimeText_(row[at('occurred_at')]), get('subcategory_key'), get('from_account_id'), money('from'), get('to_account_id'), money('to'), get('payee_id'), get('project_id'), get('description'),
      split.map(part => `${part.beneficiary_key}:${part.share_percent}`).join(','), shown('from'), shown('to'), display, get('created_at')];
  });
  // What each account held at the cut-off, as the checkpoint step works it out.
  const moved = {};
  older.filter(row => text(row[at('deleted_at')]) === '').forEach(row => {
    const add = (id, amount) => { if (id !== '') moved[id] = (moved[id] ?? 0) + amount; };
    add(text(row[at('from_account_id')]), -Number(row[at('from_amount')]));
    add(text(row[at('to_account_id')]), Number(row[at('to_amount')]));
  });
  const checkpoints = ctx.readAccounts_().filter(account => text(account.deleted_at) === '').map(account => ({ account_id: String(account.id), balance: ctx.roundMoney_(Number(account.opening_balance) + (moved[account.id] ?? 0)).toFixed(2) }));
  job({ action: 'write_checkpoints', checkpoint_on: cutoff, checkpoints });
  tab.rows = tab.rows.filter(row => !older.includes(row));
  ctx.bumpDataVersion_();
  job({ action: 'write_archive', rows: lines });
  job({ action: 'write_reports', generated_at: new Date(Date.parse(ctx.todayText_())).toISOString(),
    reports: [{ report_key: 'older-transactions', period: 'all', payload: { display_currency: display, cutoff, count: lines.length } }, ...extra] });
  return { cutoff, moved: lines.length };
}

module.exports = { leaveSheet, JOB_SECRET };
