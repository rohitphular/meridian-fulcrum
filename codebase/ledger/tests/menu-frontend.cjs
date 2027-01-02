// The menu (1.4): one list of screens on every device. core/menu.js writes
// the markup from sections.js and forms.js. And the months each screen about
// a month can show (core/months.js).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.join(__dirname, '..');
const load = file => import(path.join(ROOT, file));
const pressed = html => [...html.matchAll(/data-section="([a-z]+)" aria-current="(\w+)"[^>]*>.*?<span>([^<]+)<\/span>/g)].map(match => [match[1], match[2], match[3]]);
const marked = html => pressed(html).filter(([, current]) => current !== 'false').map(([key, current]) => [key, current]);

async function parts() {
  stubDom();
  const [menu, { SECTIONS, MENU, DOCK }, { FORMS }] = await Promise.all([load('app/core/menu.js'), load('app/sections/sections.js'), load('app/sections/forms.js')]);
  return { ...menu, SECTIONS, MENU, DOCK, form: FORMS.find(form => form.dock === true), sectionOf: key => SECTIONS.find(section => section.key === key) };
}

test('every screen is in the menu once, but Alerts, which the bell opens; the order is the one agreed', async () => {
  const { SECTIONS, MENU } = await parts();
  assert.deepEqual(MENU, [['home', 'transactions', 'accounts', 'budget', 'recurring', 'forecast', 'debts', 'owed', 'goals', 'insights', 'explore'], ['payees', 'beneficiaries', 'projects', 'categories', 'settings']]);
  assert.deepEqual(MENU.flat().sort(), SECTIONS.map(section => section.key).filter(key => key !== 'alerts').sort());
});

test('the side bar is the whole list by name, a line between its two parts; the screen in front is marked, and Home while Alerts is', async () => {
  const { sideHtml, sectionOf, MENU } = await parts();
  const html = sideHtml('goals', sectionOf);
  assert.deepEqual(pressed(html).map(([key, , label]) => [key, label]), MENU.flat().map(key => [key, sectionOf(key).label]));
  assert.equal(html.split('<hr>').length, 2);
  assert.equal(pressed(html.split('<hr>')[1])[0][0], 'payees');
  assert.deepEqual(marked(html), [['goals', 'page']]);
  assert.deepEqual(marked(sideHtml('alerts', sectionOf)), [['home', 'true']]);
});

test('the bar of a phone has Home, Transactions, the raised +, Budget and More; the + is never the current screen, and More is for what is under it', async () => {
  const { dockHtml, form, sectionOf } = await parts();
  const html = dockHtml('budget', form, false, sectionOf);
  assert.deepEqual(pressed(html), [['home', 'false', 'Home'], ['transactions', 'false', 'Transactions'], ['add', 'false', 'New'], ['budget', 'page', 'Budget']]);
  assert.match(html, /data-section="add" aria-current="false" title="New transaction" class="fab"/);
  const more = shown => /id="moreToggle" aria-haspopup="dialog" aria-expanded="(\w+)" aria-current="(\w+)"/.exec(dockHtml(shown, form, shown === 'owed', sectionOf)).slice(1);
  assert.deepEqual([more('home'), more('alerts'), more('goals'), more('owed'), more('settings')], [['false', 'false'], ['false', 'false'], ['false', 'page'], ['true', 'page'], ['false', 'page']]);
});

test('with the bar, More reaches every screen: thirteen boxes in the order of the menu, no headings', async () => {
  const { sheetHtml, sectionOf, MENU, DOCK } = await parts();
  const html = sheetHtml('owed', sectionOf);
  assert.deepEqual(pressed(html).map(([key]) => key), MENU.flat().filter(key => !DOCK.includes(key)));
  assert.equal(pressed(html).length, 13);
  assert.equal(/<h\d/.test(html), false);
  assert.deepEqual(marked(html), [['owed', 'page']]);
});

test('no tabs are left over a page', () => {
  const files = ['app/index.html', 'app/core/nav.js', 'app/core/menu.js', ...fs.readdirSync(path.join(ROOT, 'app/style')).map(name => 'app/style/' + name)];
  for (const file of files) assert.equal(/subnav|sheet-places/i.test(fs.readFileSync(path.join(ROOT, file), 'utf8')), false, file);
});

test('a screen that looks back is offered no month to come; one that plans is; a month to come is left for this one (1.4)', async () => {
  stubDom();
  const { monthsFor, fitMonth } = await load('app/core/months.js');
  const { state } = await load('app/core/state.js');
  const months = [{ month: '2027-02', ahead: true }, { month: '2027-01' }, { month: '2026-12' }, { month: '2026-11' }];
  assert.deepEqual(monthsFor(months, 'back').map(one => one.month), ['2027-01', '2026-12', '2026-11'], 'a later month that holds a transaction is a month like any other');
  assert.equal(monthsFor(months, 'ahead').length, 4);
  // What is asked for ahead of time keeps to the same months.
  const { SECTIONS } = await parts(), said = Object.fromEntries(SECTIONS.filter(section => section.month !== undefined).map(section => [section.key, section.month]));
  const kept = /const _MONTHLY = \{([^}]+)\}/.exec(fs.readFileSync(path.join(ROOT, 'app/core/prefetch.js'), 'utf8'))[1];
  assert.deepEqual(Object.fromEntries([...kept.matchAll(/(\w+): '(\w+)'/g)].map(match => [match[1], match[2]])), said);
  state.months = { status: 'ok', data: { current: '2026-12', months } };
  state.month = '2027-02';
  assert.deepEqual([fitMonth('ahead'), fitMonth(undefined), state.month], [false, false, '2027-02']);
  assert.deepEqual([fitMonth('back'), state.month, fitMonth('back')], [true, '2026-12', false]);
});
