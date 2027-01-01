// The menu (0.94): six places, the same on a desktop and a phone, with the
// screens of a place as tabs over it. core/menu.js writes the markup from
// sections.js and forms.js.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stubDom } = require('./support/stub-dom.cjs');

const ROOT = path.join(__dirname, '..');
const load = file => import(path.join(ROOT, file));
const pressed = html => [...html.matchAll(/data-section="([a-z]+)" aria-current="(\w+)"[^>]*>.*?<span>([^<]+)<\/span>/g)].map(match => [match[1], match[2], match[3]]);
const keysOf = html => pressed(html).map(([key]) => key);

async function parts() {
  stubDom();
  const [menu, { SECTIONS, GROUPS }, { FORMS }] = await Promise.all([load('app/core/menu.js'), load('app/sections/sections.js'), load('app/sections/forms.js')]);
  return { ...menu, SECTIONS, GROUPS, form: FORMS.find(form => form.dock === true), sectionOf: key => SECTIONS.find(section => section.key === key) };
}

test('every screen belongs to one place and no more, every place to screens that exist, and every name is one word', async () => {
  const { SECTIONS, GROUPS } = await parts();
  const placed = GROUPS.flatMap(group => [...group.keys, ...(group.also ?? [])]);
  assert.deepEqual([...placed].sort(), SECTIONS.map(section => section.key).sort());
  assert.deepEqual(GROUPS.map(group => [group.label, group.keys]), [
    ['Home', ['home']], ['Transactions', ['transactions']], ['Plan', ['budget', 'recurring', 'forecast', 'goals']],
    ['Debts', ['debts', 'owed']], ['Insights', ['insights', 'explore']],
    ['Manage', ['accounts', 'payees', 'beneficiaries', 'projects', 'categories', 'settings']]]);
  for (const group of GROUPS) assert.match(group.label, /^\S+$/);
});

test('the side bar has the six places; the one in front is marked, as the page or as where the page is', async () => {
  const { sideHtml } = await parts();
  assert.deepEqual(pressed(sideHtml('budget')), [['home', 'false', 'Home'], ['transactions', 'false', 'Transactions'], ['budget', 'page', 'Plan'], ['debts', 'false', 'Debts'], ['insights', 'false', 'Insights'], ['accounts', 'false', 'Manage']]);
  assert.equal(pressed(sideHtml('settings')).find(([, , label]) => label === 'Manage')[1], 'true');
  // Alerts is opened by the bell and is part of Home.
  assert.equal(pressed(sideHtml('alerts')).find(([, , label]) => label === 'Home')[1], 'true');
});

test('the dock has Home, Transactions, the raised +, Plan and More; the + is never the current place, and More is for what is under it', async () => {
  const { dockHtml, form } = await parts();
  const html = dockHtml('goals', form, false);
  assert.deepEqual(pressed(html), [['home', 'false', 'Home'], ['transactions', 'false', 'Transactions'], ['add', 'false', 'New'], ['budget', 'true', 'Plan']]);
  assert.match(html, /data-section="add" aria-current="false" title="New transaction" class="fab"/);
  const more = shown => /id="moreToggle" aria-haspopup="dialog" aria-expanded="(\w+)" aria-current="(\w+)"/.exec(dockHtml(shown, form, shown === 'owed')).slice(1);
  assert.deepEqual([more('home'), more('goals'), more('owed'), more('settings')], [['false', 'false'], ['false', 'false'], ['true', 'page'], ['false', 'page']]);
});

test('with the dock, More reaches every screen that is not a tab of the dock\u2019s places, each once under its place', async () => {
  const { sheetHtml, sectionOf, GROUPS } = await parts();
  const html = sheetHtml('owed', sectionOf);
  assert.deepEqual([...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map(match => match[1]), ['Debts', 'Insights', 'Manage']);
  assert.deepEqual(keysOf(html), GROUPS.slice(3).flatMap(group => group.keys));
  assert.deepEqual(pressed(html).filter(([, current]) => current === 'page').map(([key]) => key), ['owed']);
});

test('the tabs are the screens of the place in front; a place of one screen has none', async () => {
  const { tabsHtml, sectionOf } = await parts();
  assert.deepEqual(pressed(tabsHtml('forecast', sectionOf)), [['budget', 'false', 'Budget'], ['recurring', 'false', 'Recurring'], ['forecast', 'page', 'Forecast'], ['goals', 'false', 'Goals']]);
  for (const alone of ['home', 'alerts', 'transactions', 'nothing']) assert.equal(tabsHtml(alone, sectionOf), '', alone);
});

test('the page has a place for the tabs over the screen, hidden at the gate, over a form on a phone, and on paper', () => {
  const html = fs.readFileSync(path.join(ROOT, 'app/index.html'), 'utf8');
  assert.match(html, /<nav class="subnav" id="subNav" hidden><\/nav>\n\s*<main id="view"/);
  const css = ['ledger.css', 'ledger-pages.css'].map(name => fs.readFileSync(path.join(ROOT, 'app/style', name), 'utf8')).join('\n');
  assert.ok(css.includes('.app.locked .subnav') && css.includes('.app:has(#view .form-card) .subnav{display:none}') && css.includes('@media print{.subnav{display:none}}'));
});
