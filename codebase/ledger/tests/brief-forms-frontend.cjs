// The shorter forms and lists of 1.1: "More details" on the transaction form, categories that start folded, what an
// insight says behind its "i", and rows that say the rest when they are pressed.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const load = file => import(path.join(path.resolve(__dirname, '..'), file));

function server() {
  const clock = { now: Date.parse('2026-12-21T12:00:00Z') }, runtime = gasRuntime({ clock });
  const post = body => { clock.now += 1000; const answer = runtime.post(body); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  post({ action: 'seed_lookups' });
  const bank = post({ action: 'create_account', institution: '', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '1000', name: 'Example Bank', subtype_key: 'current' }).id;
  return { bank, post, get: body => runtime.get(body).data };
}

test('what "More details" stands on is what will be saved: now or the time typed, who it is for, its project and the description', async () => {
  const s = server();
  s.post({ action: 'create_project', name: 'Loft', type_key: 'property' });
  const form = s.get({ action: 'get_options' }).add_form, groceries = form.categories.find(one => one.subcategory_key === 'groceries');
  const { moreSaid } = await load('app/sections/add-form.js');
  const { state } = await load('app/core/state.js');
  state.options = { status: 'ok', data: { add_form: form, limits: {} } };
  const clean = { amount: '', amount2: '', from: s.bank, to: '', when: '', description: '', payee: '', who: null };
  Object.assign(state.add, { editing: null, confirming: null, draft: { ...clean } });
  const self = form.who_for.chips?.find(one => one.is_self)?.beneficiary_value ?? moreSaid(form, groceries).split(' \u00b7 ')[1];
  assert.equal(moreSaid(form, groceries), `Now \u00b7 ${self}`);
  const loft = form.project.options.find(one => one.label === 'Loft').value;
  state.add.draft = { ...clean, when: '2026-12-05T14:30', description: ' Milk ', project: loft };
  assert.equal(moreSaid(form, groceries), ['5 Dec, 14:30', self, ...(groceries.project ? ['Loft'] : []), 'Milk'].join(' \u00b7 '));
  // Emptied, the time is not said to be now.
  state.add.draft = { ...clean, whenEmpty: true };
  assert.equal(moreSaid(form, groceries), self);
});

test('who it was for is said under the field only when it is shared', async () => {
  const { whoHint, splitHint, whoChips } = await load('app/sections/add-draft.js');
  const w = server().get({ action: 'get_options' }).add_form.who_for, chips = whoChips(w), keys = chips.map(one => one.beneficiary_key).slice(0, 2);
  assert.equal(whoHint(w, chips, keys.slice(0, 1)), '');
  if (keys.length === 2) assert.equal(whoHint(w, chips, keys), splitHint(w, chips, keys));
});

test('essential or discretionary is on the category; a subcategory says it only in a category that holds both', () => {
  const data = server().get({ action: 'view_categories' });
  const mixed = new Set(data.categories.filter(one => one.badge?.label === 'Mixed').map(one => one.category_key));
  assert.ok(mixed.size > 0 && mixed.size < data.categories.length);
  for (const row of data.rows) assert.equal(row.badges.length > 0, mixed.has(row.category_key), row.subcategory_key);
});

test('a transaction\u2019s row says what and where; what it says when it is pressed has the description too', () => {
  const s = server();
  s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: s.bank, from_amount: '12.40', occurred_at: '2026-12-12T12:00', payee_name: 'Corner Shop', description: 'Weekly shop' });
  const row = s.get({ action: 'view_transactions', month: '2026-12' }).days[0].rows[0];
  assert.deepEqual([row.title, row.short, row.full, row.line], ['Corner Shop', 'Groceries \u00b7 Example Bank', 'Weekly shop \u00b7 Groceries \u00b7 Example Bank', 'Groceries \u00b7 Example Bank \u00b7 Weekly shop']);
});

test('what an insight is, and how its figures were come by, is behind the "i": every note is there and none is on the page', async () => {
  const s = server();
  s.post({ action: 'create_transaction', subcategory_key: 'groceries', from_account_id: s.bank, from_amount: '12.40', occurred_at: '2026-12-12T12:00' });
  const { insightHow, insightBody } = await load('app/sections/insights.js');
  for (const view of ['categories', 'flow', 'debt', 'worth']) {
    const data = s.get({ action: 'view_insight', view, span: '6m' }), screen = { status: 'ok', data, path: [], tab: null, sort: null, selected: null };
    const how = insightHow(screen), body = insightBody(screen);
    assert.ok(how.lines[0] === data.views.find(one => one.selected).description && !/Select /.test(how.lines[0]), view);
    for (const line of how.lines) assert.equal(body.includes(line), false, line);
    for (const note of data.notes.filter(one => one.tone !== 'warn')) assert.ok(how.lines.includes(note.text));
  }
});
