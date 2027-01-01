// 0.85, the page: Owed to you is drawn from what the server sent. Every name
// and figure is invented.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const ROOT = path.join(__dirname, '..');
const load = file => import(pathToFileURL(path.join(ROOT, file)).href);
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>');
const blank = { status: 'ok', message: '', open: null, asking: null, form: null, from: '', error: '' };

test('each person with what they owe, an open row with its paybacks and its actions, the question, and the forms; names are escaped', async () => {
  const clock = { now: Date.parse('2026-12-15T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const post = body => { clock.now += 1000; const answer = runtime.post(body); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const view = () => JSON.parse(JSON.stringify(runtime.get({ action: 'view_owed' }))).data;
  const { owedPage, owedReadable } = await load('app/sections/owed.js');
  assert.match(text(owedPage({ ...blank, data: view() })), /Nobody owes you anything/);
  const id = post({ action: 'create_owed', person: 'Mina <b>', reason: 'Dinner <i>', amount: '84', currency_code: 'GBP', owed_on: '2026-12-01' }).id;
  post({ action: 'repay_owed', id, amount: '40', paid_on: '2026-12-05' });
  const data = view(), page = more => owedPage({ ...blank, data, ...more });
  assert.equal(owedReadable(data), true);
  assert.ok(!/Mina <b>|Dinner <i>/.test(page({})) && text(page({})).includes('Mina <b> \u00a344.00'));
  const open = page({ open: id });
  assert.ok(text(open).includes('5 Dec 2026 \u00a340.00 Remove') && !/data-act="repay"/.test(open) && open.includes(`data-menu="${id}"`));
  // (0.89) What can be done is in the menu of its dots, over the details or without them.
  const over = page({ open: id, menu: 'over' }), only = page({ open: id, menu: 'only' });
  for (const html of [over, only]) assert.ok(/data-act="repay"/.test(html) && /data-act="edit"/.test(html));
  assert.deepEqual([text(over).includes('5 Dec 2026'), text(only).includes('5 Dec 2026')], [true, false]);
  const asking = page({ open: id, menu: 'only', asking: id });
  assert.ok(text(asking).includes('Delete this? What was paid back on it goes too.') && /data-act="delete-yes"/.test(asking) && !/data-act="repay"/.test(asking));
  const form = page({ form: { kind: 'new', id: null, draft: data.form.blank, note: 'From <x>.', error: 'No <y>.', requestId: '' } });
  assert.ok(form.includes('From &lt;x&gt;.') && form.includes('No &lt;y&gt;.') && form.includes('max="2026-12-15"') && form.includes('<option value="Mina &lt;b&gt;">'));
  const repay = page({ form: { kind: 'repay', id, draft: { amount: '44', paid_on: '2026-12-15' }, note: data.people[0].items[0].repay.note, error: '', requestId: '' } });
  // (0.88) The note is a row of its own: the fields start at the left under it.
  for (const html of [form, repay]) assert.match(html, /<div class="form"><div class="field wide full"><span class="hint">[^<]+<\/span><\/div><div class="field">/);
  assert.ok(text(repay).includes('Mina <b> owes \u00a344.00 for Dinner <i>.') && repay.includes('value="44"') && text(repay).includes('add it on Transactions as well'));
  assert.ok(owedPage({ ...blank, status: 'failed', message: 'No answer.' }).includes('id="owedRetry"'));
  for (const bad of [null, {}, { ...data, people: [{}] }, { ...data, settled: null }, { ...data, form: null }, { ...data, figures: 1 }]) assert.equal(owedReadable(bad), false);
});

test('a link to a payment opens the form of a new one; Escape puts the question away first and then the form; the form is kept over a sign-in', async () => {
  const { state } = await load('app/core/state.js');
  const { applyPlace } = await load('app/core/places.js');
  const { closeLayer, layerOpen } = await load('app/core/nav.js');
  const { openForms } = await load('app/main.js').catch(() => ({ openForms: null }));
  state.section = 'owed';
  assert.equal(applyPlace(state, 'owed:from:abc'), 'owed');
  assert.deepEqual([state.owed.from, state.owed.form.kind, state.owed.status, layerOpen(state)], ['abc', 'new', 'idle', true]);
  if (openForms !== null) assert.equal(openForms(state).owed.form, state.owed.form);
  state.owed.asking = 'x';
  assert.equal(closeLayer(state), 'section');
  assert.deepEqual([state.owed.asking, state.owed.form !== null], [null, true]);
  closeLayer(state);
  assert.deepEqual([state.owed.form, state.owed.from, layerOpen(state)], [null, '', false]);
  const source = fs.readFileSync(path.join(ROOT, 'app/sections/owed.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.equal(/toFixed|toLocaleString|Intl\.|Math\.|new Date|\.reduce\(|\u00a3|GBP/.test(source), false, 'no arithmetic and no money of its own');
});
