// 0.60, server side: a budget file (preview_import_file and commit_import_file
// with type budget) and copy_budget. Both change targets by the rule the
// Budget form uses, so each is compared with the same targets set by hand.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

function setup() {
  const clock = { now: Date.parse('2026-12-30T12:00:00Z') };
  const runtime = gasRuntime({ clock });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const post = body => { clock.now += 1000; return runtime.post(body); };
  const saved = response => { assert.equal(response.ok, true, JSON.stringify(response)); return response.data; };
  let n = 0;
  const file = lines => ['Month,Category group,Category,Amount', ...lines].join('\n') + '\n';
  const preview = text => post({ action: 'preview_import_file', type: 'budget', text });
  const commit = (text, id, request = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`) => post({ action: 'commit_import_file', type: 'budget', text, preview_id: id, request_id: request });
  const bring = text => { const seen = saved(preview(text)); return { seen, done: saved(commit(text, seen.preview_id)) }; };
  const set = (key, amount, month) => saved(post({ action: 'set_budget', subcategory_key: key, amount, month }));
  const copy = month => post({ action: 'copy_budget', month });
  return { runtime, clock, post, saved, file, preview, commit, bring, set, copy };
}
function stored(runtime) {
  const sheet = runtime.sheets.find(one => one.name === 'budgets');
  if (sheet === undefined) return [];
  const at = name => sheet.rows[0].indexOf(name);
  return sheet.rows.slice(1).filter(row => row[at('deleted_at')] === '').map(row => ['subcategory_key', 'amount', 'currency_code', 'start_month', 'end_month'].map(name => row[at(name)]))
    .sort((a, b) => (a[0] + a[3] < b[0] + b[3] ? -1 : 1));
}
const byLine = data => data.rows.slice().sort((a, b) => a.n - b.n);
const statuses = data => byLine(data).map(row => row.status);
const reasons = data => byLine(data).map(row => row.reason);

test('a file of targets is the same as setting each on the form, whatever order its rows are in; importing it again changes nothing', () => {
  const a = setup(), b = setup();
  const text = a.file(['2027-03,Food,Groceries,180', '2027-01,Food,Groceries,"1,250.50"', '2027-02,Housing,Rent,0']);
  const { seen, done } = a.bring(text);
  assert.deepEqual([seen.counts, seen.commit_label], [{ ok: 3, update: 0, exists: 0, refused: 0 }, 'Import 3 budget targets']);
  assert.equal(done.message, 'Imported 3 budget targets.');
  b.set('groceries', '1250.50', '2027-01'); b.set('groceries', '180', '2027-03'); b.set('rent', '0', '2027-02');
  assert.deepEqual(stored(a.runtime), stored(b.runtime));
  assert.deepEqual(stored(a.runtime), [['groceries', 1250.5, 'GBP', '2027-01-01', '2027-02-01'], ['groceries', 180, 'GBP', '2027-03-01', ''], ['rent', 0, 'GBP', '2027-02-01', '']]);
  const again = a.saved(a.preview(text));
  assert.deepEqual([again.counts, again.can_commit], [{ ok: 0, update: 0, exists: 3, refused: 0 }, false]);
});

test('a preview writes nothing, and an import is taken only for the preview it was pressed on', () => {
  const s = setup();
  s.set('groceries', '100', '2027-01');
  const before = JSON.stringify(s.runtime.sheets.map(sheet => [sheet.name, sheet.rows]));
  const text = s.file(['2027-01,,Groceries,120']);
  const seen = s.saved(s.preview(text));
  assert.equal(JSON.stringify(s.runtime.sheets.map(sheet => [sheet.name, sheet.rows])), before);
  s.set('groceries', '110', '2027-01');
  assert.equal(s.commit(text, seen.preview_id).error, 'import_table_stale');
  assert.equal(stored(s.runtime)[0][1], 110);
});

test('a month with another amount is an Update that says both; earlier months keep theirs; the same request twice is done once', () => {
  const s = setup();
  s.set('groceries', '100', '2027-01'); s.set('groceries', '300', '2027-05');
  const text = s.file(['2027-03,,groceries,150']);
  const seen = s.saved(s.preview(text));
  assert.deepEqual([statuses(seen), reasons(seen)], [['update'], ['£100.00 now, £150.00 from March 2027. May 2027 already has a target of its own.']]);
  assert.match(seen.notes.join(' '), /Earlier months keep theirs/);
  assert.equal(s.saved(s.commit(text, seen.preview_id, '00000000-0000-4000-8000-0000000000ff')).message, 'Updated 1 budget target.');
  assert.match(s.saved(s.commit(text, seen.preview_id, '00000000-0000-4000-8000-0000000000ff')).message, /^Already imported/);
  assert.deepEqual(stored(s.runtime), [['groceries', 100, 'GBP', '2027-01-01', '2027-02-01'], ['groceries', 150, 'GBP', '2027-03-01', '2027-04-01'], ['groceries', 300, 'GBP', '2027-05-01', '']]);
});

test('back to an earlier amount later in the file is a target of its own, not "already there"; one that only repeats the month before is left out', () => {
  const s = setup();
  s.set('groceries', '100', '2027-01');
  const seen = s.bring(s.file(['2027-01,,Groceries,100', '2027-02,,Groceries,150', '2027-03,,Groceries,150', '2027-04,,Groceries,100'])).seen;
  assert.deepEqual(statuses(seen), ['exists', 'update', 'exists', 'ok']);
  assert.equal(reasons(seen)[2], 'The target from February 2027 carries on, and it is the same.');
  assert.deepEqual(stored(s.runtime).map(row => [row[1], row[3], row[4]]), [[100, '2027-01-01', '2027-01-01'], [150, '2027-02-01', '2027-03-01'], [100, '2027-04-01', '']]);
});

test('a month is read as a person or a spreadsheet writes it', () => {
  const s = setup();
  const read = value => s.runtime.ctx.importMonth_(value, 'dmy');
  for (const value of ['2027-01', '2027-1', '2027/01', '01/2027', '1-2027', 'Jan-27', 'Jan 2027', 'January 2027', 'jan-2027', '2027-01-01', '01/01/2027', '1 Jan 2027']) assert.equal(read(value), '2027-01', value);
  assert.equal(read('Sept 2027'), '2027-09');
  for (const value of ['', '2027', '2027-13', '13/2027', 'Foo 2027', 'January', 'Marchy 2027']) assert.equal(read(value), '', value);
});

test('what cannot be a target is refused with its reason, and the good rows still go in', () => {
  const s = setup();
  const { seen, done } = s.bring(s.file(['soon,,Groceries,1', '2027-01,,Monthly pay,1', '2027-01,,Nonsense,1', '2027-01,Housing,Groceries,1', '2027-01,,Groceries,-5', '2027-01,,Groceries,lots', '2027-01,,Groceries,', '2027-01,,Groceries,10', 'Jan-27,Food,Groceries,20', '1027-01,,Rent,5']));
  assert.deepEqual(statuses(seen), ['refused', 'refused', 'refused', 'refused', 'refused', 'refused', 'refused', 'ok', 'refused', 'refused']);
  const why = reasons(seen);
  assert.match(why[0], /could not be read\. Write it as 2027-01/);
  assert.match(why[1], /Monthly pay is Income\. Only a spending category has a target/);
  assert.match(why[2], /No category is named/);
  assert.match(why[3], /not what Type and Category group say/);
  assert.match(why[4], /zero or more, with no minus sign/);
  assert.match(why[5], /^Amount: /);
  assert.match(why[6], /nothing in Amount/);
  assert.match(why[8], /^Row 9 of this file is the same category and month/);
  assert.equal(done.message, 'Imported 1 budget target. 9 refused were left out.');
  assert.deepEqual(stored(s.runtime), [['groceries', 10, 'GBP', '2027-01-01', '']]);
});

test('an amount is in the currency Ledger shows, and the preview says which, unless the row names one', () => {
  const s = setup();
  assert.match(s.saved(s.preview(s.file(['2027-01,,Rent,5']))).notes.join(' '), /is in GBP, the currency Ledger shows now/);
  const seen = s.bring('Month,Category,Amount,Currency\n2027-01,Rent,5000,INR\n2027-01,Groceries,5,XYZ\n').seen;
  assert.deepEqual(statuses(seen), ['ok', 'refused']);
  assert.deepEqual(stored(s.runtime), [['rent', 5000, 'INR', '2027-01-01', '']]);
});

test('copy gives a month the targets it is missing from the month before, in their own currency, and changes none it has', () => {
  const s = setup();
  s.set('groceries', '100', '2027-01'); s.set('rent', '900', '2027-01'); s.set('takeaway-delivery', '50', '2027-01');
  s.set('groceries', '', '2027-02'); s.set('rent', '950', '2027-02');   // February: no groceries, its own rent, takeaway carries on
  const answer = s.copy('2027-02');
  assert.deepEqual([answer.data.copied, answer.data.message, Array.from(answer.changed)], [1, '1 target copied from January 2027 to February 2027. The ones February 2027 already had were not changed.', ['budgets']]);
  assert.deepEqual(stored(s.runtime), [['groceries', 100, 'GBP', '2027-01-01', '2027-01-01'], ['groceries', 100, 'GBP', '2027-02-01', ''],
    ['rent', 900, 'GBP', '2027-01-01', '2027-01-01'], ['rent', 950, 'GBP', '2027-02-01', ''], ['takeaway-delivery', 50, 'GBP', '2027-01-01', '']]);
  // Again, and where there is nothing to copy: said, and nothing written.
  const rows = JSON.stringify(stored(s.runtime));
  assert.equal(s.saved(s.copy('2027-02')).message, 'February 2027 already has every target of January 2027, so nothing was copied.');
  assert.equal(s.saved(s.copy('2027-01')).message, 'December 2026 has no targets to copy.');
  assert.equal(JSON.stringify(stored(s.runtime)), rows);
  for (const month of ['', '2027-13', undefined]) assert.equal(s.copy(month).error, 'budget_month_invalid');
});

test('copy stops before a later month that has its own target', () => {
  const s = setup();
  s.set('groceries', '300', '2027-04'); s.set('groceries', '100', '2027-01'); s.set('groceries', '', '2027-02');
  assert.equal(s.saved(s.copy('2027-02')).copied, 1);
  assert.deepEqual(stored(s.runtime).map(row => [row[1], row[3], row[4]]), [[100, '2027-01-01', '2027-01-01'], [100, '2027-02-01', '2027-03-01'], [300, '2027-04-01', '']]);
});

test('the Budget screen offers both, worded for the month on it', () => {
  const s = setup();
  const view = month => s.saved(s.runtime.get({ action: 'view_budget', month }));
  const data = view('2027-01');
  // Copy only while a press would copy something (0.67): not with no targets, nor when they carry on, but for the month one was ended in.
  assert.equal(data.copy_action, null);
  s.set('groceries', '100', '2026-12');
  assert.equal(view('2027-01').copy_action, null);
  s.set('groceries', '', '2027-01');
  assert.equal(view('2027-01').copy_action.label, 'Copy Dec 2026');
  assert.equal(s.saved(s.copy('2027-01')).copied, 1);
  assert.equal(view('2027-01').copy_action, null);
  assert.deepEqual([data.import_action.label, data.import_action.section], ['Import budget', 'import:budget']);
});

// ── Notes on a target (0.62) ──────────────────────────────────────────────────

const notesOf = runtime => { const sheet = runtime.sheets.find(one => one.name === 'budgets'), at = name => sheet.rows[0].indexOf(name); return sheet.rows.slice(1).filter(row => row[at('deleted_at')] === '').map(row => [row[at('start_month')], row[at('amount')], row[at('notes')] ?? '']).sort(); };

test('notes on a target: set, kept when they are not sent, emptied, carried to the next target and by a copy, and shown with the target', () => {
  const s = setup();
  const put = more => s.saved(s.post({ action: 'set_budget', subcategory_key: 'groceries', amount: '100', month: '2027-01', ...more }));
  put({ notes: '  Goes up in <April>  ' });
  put({ amount: '110' });
  assert.deepEqual(notesOf(s.runtime), [['2027-01-01', 110, 'Goes up in <April>']]);
  const view = month => s.saved(s.runtime.get({ action: 'view_budget', month }));
  assert.deepEqual([view('2027-02').form.notes, view('2027-02').groups[0].rows[0].cells.detail, view('2027-02').groups[0].cells.detail], [{ groceries: 'Goes up in <April>' }, 'Goes up in <April>', '']);
  put({ amount: '120', month: '2027-03' });
  put({ notes: '', month: '2027-05', amount: '130' });
  assert.deepEqual(notesOf(s.runtime).map(row => row[2]), ['Goes up in <April>', 'Goes up in <April>', '']);
  put({ amount: '', month: '2027-04' });
  assert.equal(s.saved(s.copy('2027-04')).copied, 1);
  assert.deepEqual(notesOf(s.runtime).find(row => row[0] === '2027-04-01'), ['2027-04-01', 120, 'Goes up in <April>']);
  const long = s.post({ action: 'set_budget', subcategory_key: 'groceries', amount: '1', month: '2027-01', notes: 'x'.repeat(501) });
  assert.deepEqual([long.ok, long.error], [false, 'text_too_long']);
});

test('a Notes column in a budget file: other notes are an Update, an empty cell or no column changes none', () => {
  const s = setup();
  const file = lines => ['Month,Category,Amount,Notes', ...lines].join('\n') + '\n';
  s.bring(file(['2027-01,Groceries,100,Weekly shop', '2027-01,Rent,900,']));
  assert.deepEqual(s.saved(s.preview(file(['2027-01,Groceries,100,', '2027-01,Rent,900,']))).counts, { ok: 0, update: 0, exists: 2, refused: 0 });
  assert.equal(s.saved(s.preview(s.file(['2027-01,,Groceries,100']))).counts.exists, 1);
  const seen = s.bring(file(['2027-01,Groceries,100,Two shops', '2027-01,Rent,950,Goes up', `2027-02,Rent,950,${'x'.repeat(501)}`])).seen;
  assert.deepEqual(statuses(seen), ['update', 'update', 'refused']);
  assert.match(reasons(seen)[0], /^Notes: .Weekly shop. \u2192 .Two shops.\.$/);
  assert.match(reasons(seen)[1], /^£900\.00 now, £950\.00 from January 2027\. Notes: none \u2192 .Goes up.\.$/);
  assert.deepEqual(notesOf(s.runtime).map(row => row[2]).sort(), ['Goes up', 'Two shops']);
});

test('a budgets tab made before the column reads as before, and the first note adds the column', () => {
  const s = setup();
  s.set('groceries', '100', '2027-01');
  const sheet = s.runtime.sheets.find(one => one.name === 'budgets'), at = sheet.rows[0].indexOf('notes');
  sheet.rows.forEach(row => row.splice(at, 1));
  s.runtime.ctx.bumpDataVersion_();
  const was = JSON.stringify(sheet.rows);
  assert.deepEqual(s.saved(s.runtime.get({ action: 'view_budget', month: '2027-01' })).form.notes, {});
  assert.equal(JSON.stringify(sheet.rows), was);
  s.saved(s.post({ action: 'set_budget', subcategory_key: 'groceries', amount: '100', month: '2027-01', notes: 'Kept' }));
  assert.deepEqual(notesOf(s.runtime), [['2027-01-01', 100, 'Kept']]);
});
