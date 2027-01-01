// 0.61, browser side: the Projects screen, and the Project field on the forms
// of a transaction, an account, a payee and a recurring transaction. The screen
// decides nothing: every word, list, figure and refusal is the server's. Every
// name is invented.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const plain = value => JSON.parse(JSON.stringify(value));
const text = html => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const BLANK = { status: 'idle', data: null, message: '', q: '', sort: null, open: null, mode: null, draft: null, kept: null, error: '' };

function server() {
  const clock = { now: Date.parse('2026-12-15T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const ok = (action, fields = {}) => { clock.now += 1000; const answer = plain(runtime.post({ action, ...fields })); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const get = (action, params = {}) => { const answer = plain(runtime.get({ action, ...params })); assert.equal(answer.ok, true, JSON.stringify(answer)); return answer.data; };
  const project = (name, more = {}) => ok('create_project', { name, type_key: 'property', ...more }).id;
  const account = (name, more = {}) => ok('create_account', { name, institution: '', subtype_key: 'current', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-07-24', opening_balance: '1000', ...more }).id;
  const close = id => ok('close_project', { id, expected_updated_at: get('view_projects').rows.find(row => row.id === id).updated_at });
  return { runtime, ok, get, project, account, close };
}
async function screen(data, more = {}) {
  const [{ state }, section] = await Promise.all([load('app/core/state.js'), load('app/sections/projects.js')]);
  state.projects = { ...BLANK, status: 'ok', data, ...more };
  return { state, section };
}

test('the list, an open row, its questions and its form are drawn from what the server sent, and names are escaped', async () => {
  const s = server();
  const id = s.project('Harbour <b>Flat</b>', { starts_on: '2026-01-01', notes: 'Let & kept' });
  s.project('Unused');
  s.account('Flat costs', { project_id: id });
  const data = s.get('view_projects');
  const row = data.rows.find(one => one.id === id);
  const { section, state } = await screen(data);
  const { listColumns } = await load('app/core/ui.js');
  const draw = () => section.projectRow(row, listColumns(data));
  assert.ok(draw().includes('Harbour &lt;b&gt;Flat&lt;/b&gt;') && !draw().includes('<b>Flat'));
  assert.match(draw(), /aria-expanded="false"/);
  assert.match(text(section.projectsPage()), /New project Import projects/);
  assert.ok(section.projectsPage().includes('data-go="import:projects"'));
  state.projects.open = id;
  assert.match(text(draw()), /Let & kept/);
  assert.deepEqual([...draw().matchAll(/data-act="(\w+)"/g)], []);   // the row shows what there is to read, its dots what can be done (0.89)
  state.projects.menu = 'only';
  assert.equal(/Let & kept/.test(text(draw())), false);
  assert.deepEqual([...draw().matchAll(/data-act="(\w+)"/g)].map(match => match[1]), ['page', 'edit', 'close']);
  for (const mode of ['close', 'remove']) {
    state.projects.mode = mode;
    assert.ok(text(draw()).includes(row.ask[mode].yes), mode);
    assert.deepEqual([...draw().matchAll(/data-act="(\w+)"/g)].map(match => match[1]), ['yes', 'cancel']);
  }
  Object.assign(state.projects, { mode: 'edit', draft: { ...row.form }, error: 'A sentence.' });
  const form = section.projectForm(row);
  assert.ok(form.includes('A sentence.') && form.includes('value="Harbour &lt;b&gt;Flat&lt;/b&gt;"'));
  assert.deepEqual([...form.matchAll(/data-field="(\w+)"/g)].map(match => match[1]), ['name', 'type_key', 'starts_on', 'ends_on', 'notes']);
  // Unchanged, the form goes back as the server takes it; a new one carries an id of its own.
  s.ok('update_project', section.projectBody(row, row.form));
  const made = s.ok('create_project', { ...section.newProjectDraft(data.add, '6f0d9f0e-3b8f-4c59-9f61-0c8d6a1f7a10'), name: 'Loft' });
  assert.ok(typeof made.id === 'string');
});

test('with no project: one sentence and its button; a failed load can be tried again', async () => {
  const s = server();
  const { section, state } = await screen(s.get('view_projects'));
  assert.ok(text(section.projectsPage()).includes(state.projects.data.empty_text));
  Object.assign(state.projects, { status: 'failed', data: null, message: 'No answer.' });
  assert.ok(section.projectsPage().includes('id="proRetry"') && section.projectsPage().includes('No answer.'));
});

test('the Project field: on None with no project and the way to add one, a closed one only on what has it, and shown as the server will fill it in', async () => {
  const field = await load('app/sections/project-field.js');
  const s = server();
  assert.match(field.projectField(s.get('get_options').add_form.project, 'x', '', { reminder: 'Choose one' }), /<option value="" selected>None<\/option><\/select><span class="hint">There are no projects yet\. <button type="button" class="link" data-new-project>Add a project<\/button><\/span>/);
  assert.equal(field.projectField(null, 'x', ''), '', 'a server that sends no field');
  const one = s.project('One'), two = s.project('Two'), old = s.project('Old');
  s.close(old);
  const flat = s.account('Flat costs', { project_id: one }), other = s.account('Other costs', { project_id: two }), bank = s.account('Everyday');
  s.ok('create_payee', { name: 'Builder', project_id: two });
  const form = s.get('get_options').add_form;
  const drawn = value => [...field.projectField(form.project, 'x', value).matchAll(/<option value="([^"]*)"( selected)?>([^<]*)/g)].map(match => [match[3], match[2] !== undefined]);
  assert.deepEqual(drawn(''), [['None', true], ['One', false], ['Two', false]]);
  assert.deepEqual(drawn(old), [['None', false], ['Old (closed)', true], ['One', false], ['Two', false]]);
  const of = key => form.categories.find(row => row.subcategory_key === key);
  const add = (draft, more = {}) => ({ draft: { from: '', to: '', payee: '', project: null, ...draft }, ...more });
  const shown = (draft, key = 'groceries', more = {}) => field.shownProject(add(draft, more), form, of(key));
  assert.deepEqual([shown({ from: bank }), shown({ from: bank, payee: 'builder' }), shown({ from: flat, payee: 'Builder' })], ['', two, one]);
  assert.deepEqual([shown({ from: flat }, 'groceries', { confirming: { project_id: two } }), shown({ from: flat, project: '' }), shown({ from: flat, project: two })], [two, '', two]);
  assert.deepEqual([shown({ from: flat, to: other }, 'move-money'), shown({ from: bank, to: other }, 'move-money')], ['', two]);
  assert.equal(field.takesProject(form, of('balance-decrease')), false);
  assert.deepEqual([field.repeatedProject(form, one), field.repeatedProject(form, old), field.repeatedProject(form, '')], [one, null, '']);
  // What is shown is what the server does with an entry that says nothing of it.
  const { transactionBody } = await load('app/sections/add.js');
  for (const [draft, expected] of [[{ from: flat, payee: 'Builder' }, one], [{ from: bank, payee: 'Builder' }, two], [{ from: flat, project: '' }, '']]) {
    const body = transactionBody({ amount: '5', amount2: '', description: '', who: null, when: '', to: '', payee: '', project: null, ...draft }, of('groceries'), '2026-12-10T10:00', form, null);
    assert.equal('project_id' in body, typeof draft.project === 'string');
    const id = s.ok('create_transaction', body).id;
    assert.equal(s.get('get_transaction', { id }).project_id, expected);
  }
});

test('the page of a project: loading, failed, empty and full are drawn from what the server sent; its link, its way up and its trail', async () => {
  const s = server();
  const id = s.project('Harbour <b>Flat</b>');
  const page = await load('app/sections/project-page.js');
  const { state } = await load('app/core/state.js');
  const { applyPlace } = await load('app/core/places.js');
  const { placeOf, fromNav } = await load('app/core/trail.js');
  const { goUp, closeRow } = await load('app/core/nav.js');
  const drawn = more => page.projectPage({ id, status: 'ok', data: null, message: '', ...more });
  assert.ok(text(drawn({ status: 'loading' })).includes('Loading the project'));
  assert.ok(drawn({ status: 'failed', message: 'No answer.' }).includes('id="prpRetry"'));
  const none = s.get('view_project', { id });
  assert.equal(page.projectPageReadable(none), true);
  assert.ok(text(drawn({ data: none })).includes('yet. Choose it under Project'));
  const bank = s.account('Everyday');
  s.ok('create_transaction', { subcategory_key: 'repairs', from_account_id: bank, from_amount: '80', occurred_at: '2026-12-10T10:00', project_id: id });
  const full = drawn({ data: s.get('view_project', { id }) });
  assert.ok(full.includes('Harbour &lt;b&gt;Flat') && !full.includes('<b>Flat'));
  for (const piece of ['Real cost', 'By category', 'Repairs', 'By month', 'Latest transactions', 'See Dec 2026 in Transactions']) assert.ok(text(full).includes(piece), piece);
  assert.ok(full.includes(`data-go="transactions:group:project:${id}" data-month="2026-12"`));
  for (const bad of [null, {}, { ...none, months: null }, { ...none, figures: 'x' }, { ...none, latest: {} }]) assert.equal(page.projectPageReadable(bad), false);
  // Its link opens it; the same link keeps what is loaded; any other link to Projects is the list; Escape goes to the row it came from.
  state.section = 'projects';
  applyPlace(state, 'projects:see:' + id);
  assert.deepEqual([state.projectPage.id, state.projectPage.status, placeOf(state)], [id, 'idle', 'projects:see:' + id]);
  state.projectPage.status = 'ok';
  applyPlace(state, 'projects:see:' + id);
  assert.equal(state.projectPage.status, 'ok');
  Object.assign(state.projects, { open: null, menu: '' });
  assert.equal(closeRow(state), false);
  assert.equal(goUp(state), true);
  assert.deepEqual([state.projectPage.id, state.projects.open, placeOf(state)], ['', id, 'projects']);
  assert.equal(goUp(state), false);
  for (const leave of [() => applyPlace(state, 'projects'), () => fromNav(state, 'projects')]) { applyPlace(state, 'projects:see:' + id); leave(); assert.equal(state.projectPage.id, ''); }
});

test('the reminder stands in for the hint until a project is chosen, or None is', async () => {
  const field = await load('app/sections/project-field.js');
  const choice = { hint: 'A hint.' }, category = { project_reminder: 'Usually one.' };
  const says = (draft, value) => text(field.projectHint(choice, value, field.projectReminder({ draft }, category)));
  assert.deepEqual([says({ project: null }, ''), says({ project: null }, 'p1'), says({ project: '' }, ''), says({ project: 'p1' }, 'p1')], ['Usually one.', 'A hint.', 'A hint.', 'A hint.']);
  assert.equal(field.projectReminder({ draft: { project: null } }, {}), '');
});

test('the rules every screen keeps: one reload after a save, events after the page, under 500 lines, the state it starts from', () => {
  const source = read('app/sections/projects.js');
  assert.ok(source.split('\n').length <= 500);
  const send = source.split('async function _send(action, fields) {')[1].split('\n}')[0];
  assert.ok(send.includes('showMsg(response.data.message)') && send.includes("new CustomEvent('lg:reload')") && !/_load\(/.test(send));
  const render = source.split('export function renderProjects(mount) {')[1].split('\n}')[0];
  assert.ok(render.indexOf('mount.innerHTML') < render.indexOf('_attachEvents()'));
  assert.ok(read('app/core/state.js').includes("projects: { status: 'idle', data: null, message: '', q: '', sort: null, open: null, mode: null, draft: null, kept: null, error: '' },"));
  assert.ok(read('app/main.js').includes("state.projects = { ...state.projects, status: 'idle', data: null, message: '', open: null, mode: null, draft: null, error: '' };"));
  assert.ok(read('app/core/nav.js').includes("if (s.section === 'projects') return s.projects.mode !== null;"));
  for (const file of ['app/core/api.js', 'app/sections/recurring.js', 'app/core/nav.js', 'app/main.js']) assert.ok(read(file).split('\n').length <= 501, file);
});
