// One icon, one meaning (0.68): the lists in SCREENS.md, held to in the code, and a category's icon wherever categories are listed.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { gasRuntime } = require('./support/gas-runtime.cjs');
const seedEmpty = require('./support/stand-in-seed-empty.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const files = (dir, end) => fs.readdirSync(path.join(ROOT, dir)).filter(name => name.endsWith(end)).map(name => `${dir}/${name}`);

// The tables under "## Icons": [{ list, thing, icon }]
const listed = () => {
  const rows = [];
  let list = '';
  for (const line of read('SCREENS.md').split('\n## Icons')[1].split('\n')) {
    const title = /^\*\*(.+?)\*\*$/.exec(line), row = /^\| (.+?) \| ([a-z]+) \|$/.exec(line);
    if (title !== null) list = title[1];
    else if (row !== null) rows.push({ list, thing: row[1], icon: row[2] });
  }
  return rows;
};
// The owner's own icons are named in these, and only there.
const OWNERS = ['api/lookups-seed.gs', 'api/lookups-core.gs', 'api/payees-schema.gs', 'api/projects-schema.gs'];
const code = () => [...files('api', '.gs'), ...files('app/sections', '.js'), ...files('app/core', '.js'), 'app/main.js', '_shared/ui.js', '_shared/components.js'];
// Every icon named in the code: { file, name, label }
const used = () => code().flatMap(file => {
  const found = [];
  for (const line of read(file).split('\n')) {
    if (/^\s*\/\//.test(line)) continue;
    for (const match of line.matchAll(/(?:\bicon(?:Name|_name)?: *|\bicon\(|_ICON\w* += )'([a-z]+)'/g)) {
      const before = line.slice(0, match.index);
      found.push({ file, name: match[1], label: /label: *(?:'([^']+)'|(\w+)), *$/.exec(before)?.slice(1).find(Boolean) ?? '' });
    }
  }
  return found;
});

test('an icon stands for one thing: no icon is in the lists twice, but the tick of done and saved', async () => {
  const { ICONS } = await import(path.join(ROOT, '_shared/icons.js'));
  const rows = listed();
  assert.ok(rows.length > 45, String(rows.length));
  const by = {};
  for (const row of rows) { assert.ok(row.icon in ICONS, row.icon); (by[row.icon] ??= []).push(row.thing); }
  assert.deepEqual(Object.entries(by).filter(([, things]) => things.length > 1).map(([name]) => name), ['check']);
});

test('the code names no icon that is not in the lists, nor one that is not drawn', async () => {
  const { ICONS } = await import(path.join(ROOT, '_shared/icons.js'));
  const known = new Set(listed().map(row => row.icon).concat(['logo', 'bank', 'pie']));   // the app's mark, and two types of account
  const all = used();
  assert.ok(all.length > 150, String(all.length));
  assert.deepEqual(all.filter(one => !(one.name in ICONS)), []);
  assert.deepEqual(all.filter(one => !OWNERS.includes(one.file) && !known.has(one.name)), []);
});

test('an action has the icon of its word, on every screen', () => {
  const rules = [[/^(New|Add)\b/, 'plus'], [/^(Edit|Change)$/, 'pencil'], [/^(Delete|Remove)\b/, 'trash'], [/^(Copy|Repeat)\b/, 'copy'], [/^Import/, 'upload'], [/^Export/, 'download'],
    [/^(Retire|Stop|Close)\b/, 'stop'], [/^(Restore|Expect again|Reopen)/, 'undo'], [/^Skip/, 'skip'], [/^Select/, 'select'], [/^(Reconcile|RECONCILE)/, 'scales'], [/^Merge/, 'merge'], [/^Confirm/, 'check'],
    [/^(Recurring)$/, 'repeat'], [/^(Transactions|See in Transactions)$/, 'list'], [/^Explore$/, 'compass'], [/^Net worth/, 'layers']];
  const wrong = used().flatMap(one => { const rule = rules.find(([word]) => word.test(one.label)); return rule === undefined || rule[1] === one.name ? [] : [`${one.file}: ${one.label} has ${one.name}`]; });
  assert.deepEqual(wrong, []);
});

test('each screen has its own icon in the menu, the one in the list', async () => {
  const rows = listed().filter(row => row.list === 'Screens and what they hold');
  const sections = [...read('app/sections/sections.js').matchAll(/key: '[a-z]+', label: '([^']+)', icon: '([a-z]+)'/g)].map(match => [match[1], match[2]]);
  assert.equal(sections.length, 17);
  assert.equal(new Set(sections.map(([, name]) => name)).size, sections.length);
  // A place of the menu with several screens wears the icon of one of them (0.94).
  const places = [...read('app/sections/sections.js').matchAll(/\{ label: '([^']+)', icon: '([a-z]+)', keys/g)].map(match => [match[1], match[2]]);
  assert.deepEqual(places.map(([label]) => label), ['Home', 'Transactions', 'Plan', 'Debts', 'Insights', 'Manage']);
  for (const [label, name] of [...sections, ...places]) assert.ok(rows.some(row => row.icon === name && row.thing.split(', ').includes(label)), `${label}: ${name}`);
});

test('a category, a payee, an account and a project show one icon on every screen that lists them', () => {
  const clock = { now: Date.parse('2026-12-15T10:00:00Z') };
  const runtime = gasRuntime({ clock });
  seedEmpty(runtime);
  const plain = answer => { const copy = JSON.parse(JSON.stringify(answer)); assert.equal(copy.ok, true, JSON.stringify(copy)); return copy.data; };
  const ok = (action, fields) => { clock.now += 1000; return plain(runtime.post({ action, ...fields })); };
  const get = (action, params = {}) => plain(runtime.get({ action, ...params }));
  const bank = ok('create_account', { name: 'Everyday', institution: '', subtype_key: 'savings', currency_code: 'GBP', ownership_percent: '100', tracking_from: '2026-08-01', opening_balance: '9000' }).id;
  const trip = ok('create_project', { name: 'Lakes Trip', type_key: 'trip' }).id;
  for (const [month, amount] of [['2026-10', '10'], ['2026-11', '20'], ['2026-12', '50']]) {
    for (const [sub, payee] of [['groceries', 'Corner Shop'], ['rent', 'A Landlord'], ['flights', '']]) {
      ok('create_transaction', { subcategory_key: sub, from_account_id: bank, from_amount: amount, occurred_at: month + '-05T12:00', ...(payee === '' ? { project_id: trip } : { payee_name: payee }) });
    }
  }
  const set = {}, subs = {};
  for (const row of get('get_options').lookups?.categories ?? runtime.ctx.readLookup_('categories')) { set[row.category_key] = String(row.icon); subs[row.subcategory_key] = String(row.icon); }
  const agree = (rows, icons, where) => {
    const named = rows.filter(row => row.key in icons);
    assert.ok(named.length >= 2, `${where}: ${named.length}`);
    for (const row of named) assert.equal(row.icon, icons[row.key], `${where}: ${row.key}`);
  };
  agree(get('view_explore', { by: 'group' }).list.rows, set, 'Explore, groups');
  agree(get('view_explore', { by: 'sub' }).list.rows, subs, 'Explore, categories');
  agree(get('view_budget', { month: '2026-12' }).groups, set, 'Budget');
  for (const view of ['categories', 'changes']) {
    const node = get('view_insight', { view, span: 'last_month' }).nodes[view];
    agree(node.table.rows, set, view + ', figures');
    agree(node.chart.items, set, view + ', bars');
  }
  const payees = Object.fromEntries(get('view_payees').rows.map(row => [row.id, row.icon]));
  assert.deepEqual([...new Set(Object.values(payees))], ['store'], 'a payee whose kind is not set is still a payee');
  agree(get('view_explore', { by: 'payee' }).list.rows, payees, 'Explore, payees');
  agree(get('view_insight', { view: 'payees', span: 'last_month' }).nodes.payees.table.rows, payees, 'Top payees');
  assert.equal(get('view_explore', { by: 'payee' }).list.rows.find(row => row.key === '-').icon, 'dot');
  const icons = by => get('view_explore', { by }).list.rows.filter(row => row.key !== '-').map(row => row.icon);
  assert.deepEqual([icons('account'), icons('project'), icons('type'), icons('person'), icons('month').slice(0, 1)], [['piggy'], ['plane'], ['plane'], ['user'], ['calendar']]);
  assert.equal(get('view_projects').rows.find(row => row.id === trip).icon, 'plane');
});

test('savings carry no currency sign, in a sheet seeded before 0.68 too, and an icon the owner chose stays', () => {
  const runtime = gasRuntime({});
  seedEmpty(runtime);
  const sheet = runtime.sheets.find(one => one.name === 'account_types');
  const at = name => sheet.rows[0].indexOf(name);
  const row = sheet.rows.find(one => one[at('subtype_key')] === 'savings');
  const icon = () => runtime.ctx.readLookup_('account_types').find(one => one.subtype_key === 'savings').icon;
  assert.equal(icon(), 'piggy');
  row[at('icon')] = 'coin';
  assert.equal(icon(), 'piggy');
  row[at('icon')] = 'gem';
  assert.equal(icon(), 'gem');
});
