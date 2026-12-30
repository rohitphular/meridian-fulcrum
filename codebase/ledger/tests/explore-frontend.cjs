// 0.64, the page: Explore is drawn from what the server sent, a row or a choice
// asks for the next question, and every question is a place Back and Escape
// know. Every name is invented.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const ROOT = path.join(__dirname, '..');
const load = file => import(pathToFileURL(path.join(ROOT, file)).href);
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replaceAll('&amp;', '&');

function book() {
  const clock = { now: Date.parse('2026-12-15T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const ok = (action, fields) => { clock.now += 1000; const answer = JSON.parse(JSON.stringify(runtime.post({ action, ...fields }))); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const get = (action, params = {}) => JSON.parse(JSON.stringify(runtime.get({ action, ...params }))).data;
  const flat = ok('create_project', { name: 'Harbour <b>Flat</b>', type_key: 'property' }).id;
  const bank = ok('create_account', { name: 'Everyday', institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '1000' }).id;
  for (const [key, amount, project_id] of [['repairs', '80', flat], ['groceries', '20', '']]) ok('create_transaction', { subcategory_key: key, from_account_id: bank, from_amount: amount, occurred_at: '2026-12-10T10:00', project_id, payee_name: 'A & B' });
  return { get, flat };
}

test('the controls, the rows with their bars, the chips and the transactions are what the server sent, and names are escaped', async () => {
  const b = book();
  const page = await load('app/sections/explore.js');
  const drawn = data => page.explorePage({ status: 'ok', data, message: '', filters: [] });
  const data = b.get('view_explore', { by: 'project' });
  assert.equal(page.exploreReadable(data), true);
  const html = drawn(data);
  assert.ok(html.includes('Harbour &lt;b&gt;Flat') && !html.includes('<b>Flat'));
  for (const id of ['expMeasure', 'expBy', 'expSpan', 'expOnly']) assert.ok(html.includes(`<select id="${id}">`), id);
  assert.match(html, /<optgroup label="Payee"><option value="payee=[^"]+">A &amp; B<\/option><\/optgroup>/);
  assert.match(html, new RegExp(`role="button" tabindex="0" data-row="${b.flat}" title="Harbour`));
  assert.match(html, /style="width:25\.00%"/);
  assert.ok(text(html).includes('80%') && text(html).includes('No project'));
  const only = drawn(b.get('view_explore', { by: 'group', project: b.flat }));
  assert.match(only, /<button type="button" data-drop="project" aria-pressed="true" title="Remove this filter">Project: Harbour &lt;b&gt;/);
  assert.ok(text(only).includes('1 transaction'));
  assert.ok(text(drawn(b.get('view_explore', { sub: 'flights' }))).includes('Nothing here with these filters'));
  assert.ok(page.explorePage({ status: 'failed', message: 'No answer.', filters: [] }).includes('id="expRetry"'));
  for (const bad of [null, {}, { ...data, by: null }, { ...data, list: {} }, { ...data, latest: 1 }, { ...data, narrow: { groups: [1] } }]) assert.equal(page.exploreReadable(bad), false);
});

test('a row, and a choice of the filter, ask for the next question; what the list ends on asks for nothing', async () => {
  const b = book();
  const { openedRow, narrowed } = await load('app/sections/explore.js');
  const data = b.get('view_explore', { by: 'project' }), s = { status: 'ok', data, filters: [] };
  assert.deepEqual(openedRow(s, b.flat), { by: 'group', filters: [{ key: 'project', value: b.flat }] });
  assert.equal(openedRow(s, 'nope'), null);
  assert.equal(openedRow({ ...s, status: 'loading' }, b.flat), null);
  assert.deepEqual(narrowed(s, 'sub=repairs'), { by: 'project', filters: [{ key: 'sub', value: 'repairs' }] });
  // Narrowed by what it is grouped by, it is grouped by what comes next instead of one row.
  assert.deepEqual(narrowed(s, 'project=' + b.flat), { by: 'group', filters: [{ key: 'project', value: b.flat }] });
  assert.equal(narrowed(s, 'sub=nope'), null);
});

test('every question is a place: its link opens it, the same link asks nothing again, Escape takes back the last filter', async () => {
  const [{ state }, { applyPlace }, { placeOf, exploreAsked }, { goUp }] = await Promise.all(['state', 'places', 'trail', 'nav'].map(name => load(`app/core/${name}.js`)));
  state.section = 'explore';
  assert.equal(placeOf(state), 'explore');
  const link = 'explore:cost/month/all/project=p-1/payee=a%3Ab%2Fc';
  assert.equal(applyPlace(state, link), 'explore');
  assert.deepEqual(exploreAsked(state.explore), { measure: 'cost', by: 'month', span: 'all', project: 'p-1', payee: 'a:b/c' });
  assert.equal(placeOf(state), link);
  state.explore.status = 'ok';
  applyPlace(state, link);
  assert.equal(state.explore.status, 'ok');
  applyPlace(state, 'explore');
  assert.equal(placeOf(state), link, 'opened from the navigation it is as it was left');
  assert.equal(goUp(state), true);
  assert.deepEqual([placeOf(state), state.explore.status], ['explore:cost/payee/all/project=p-1', 'idle']);
  assert.equal(goUp(state), true);
  assert.equal(goUp(state), false);
  applyPlace(state, 'explore', { exact: true });
  assert.equal(placeOf(state), 'explore');
});

test('custom dates (0.70): a box of their own, never on the page; the range is what Period shows; what cannot be asked is said', async () => {
  const b = book();
  const page = await load('app/sections/explore.js');
  const drawn = data => page.explorePage({ status: 'ok', data, message: '', filters: [] });
  const data = b.get('view_explore', { span: '2026-12-03_2026-12-12' });
  assert.equal(page.exploreReadable(data), true);
  assert.equal(drawn(data).includes('type="date"'), false);
  assert.ok(drawn(data).includes('<option value="2026-12-03_2026-12-12" selected>3 Dec to 12 Dec 2026</option><option value="custom">'));
  const box = page.datesBox(data.custom);
  assert.ok(box.includes('<input id="expFrom" type="date" value="2026-12-03">') && box.includes('<input id="expTo" type="date" value="2026-12-12">') && box.includes('Apply</button>'));
  assert.deepEqual(page.datesSpan(data.custom, '2026-12-03', '2026-12-12'), { span: '2026-12-03_2026-12-12' });
  assert.deepEqual(page.datesSpan(data.custom, '2026-12-13', '2026-12-12'), { error: 'From is after To.' });
  for (const day of ['', '0002-12-03', '0202-12-03']) assert.deepEqual(page.datesSpan(data.custom, day, '2026-12-12'), { error: 'Choose both dates.' });
});
