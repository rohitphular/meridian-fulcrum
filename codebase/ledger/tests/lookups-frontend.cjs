// Task 03, browser side: category search and the Categories section's wiring.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

const ROOT = path.resolve(__dirname, '..');
const load = file => import(path.join(ROOT, file));

function viewRows() {
  const runtime = gasRuntime();
  runtime.post({ action: 'seed_lookups' });
  return runtime.get({ action: 'view_categories' }).data.rows;
}

test('searchCategories matches name, category, kind, description and necessity, case ignored', async () => {
  const { searchCategories } = await load('app/core/category-search.js');
  const rows = viewRows();
  const keys = text => searchCategories(rows, text).map(row => row.subcategory_key);
  assert.equal(searchCategories(rows, ''), rows);
  assert.equal(searchCategories(rows, '   '), rows);
  assert.equal(searchCategories(rows, null), rows);
  assert.deepEqual(keys('groc'), ['groceries']);
  assert.deepEqual(keys('  GROC '), ['groceries']);
  assert.deepEqual(keys('sal'), ['monthly-pay', 'bonus', 'sale-of-item']);
  assert.equal(keys('transfer').length >= 7, true);
  assert.equal(keys('discretionary').length >= 20, true);
  assert.ok(keys('food').includes('eating-out'));
  assert.deepEqual(keys('zzzz'), []);
  // Order is kept and the input is not changed.
  assert.deepEqual(keys('a'), rows.filter(row => keys('a').includes(row.subcategory_key)).map(row => row.subcategory_key));
  assert.equal(rows.length, 66);
});

test('the Categories section escapes server text, uses the shared search and hardcodes no list', () => {
  const source = fs.readFileSync(path.join(ROOT, 'app/sections/categories.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '');   // (what its comments say is no list)
  assert.ok(source.includes("from '../core/category-search.js'"));
  // Every value from the payload that reaches markup goes through esc().
  for (const field of ['subcategory_value', 'category_value', 'kind_value', 'scope_value', 'subtypes_text', 'action.label', 'subcategory_key']) {
    for (const match of source.matchAll(new RegExp('\\$\\{([^}]*' + field.replace('.', '\\.') + '[^}]*)\\}', 'g'))) {
      assert.ok(/^esc\(|^badge\(|=== |\? /.test(match[1].trim()) || match[1].includes('esc('), `${field}: ${match[0]}`);   // badge() escapes its label
    }
  }
  for (const word of ['essential', 'discretionary', 'Spending', 'Income', 'Budget', 'Recurring']) assert.equal(source.includes(word), false, word);
  assert.equal(/fetch\(|getElementById/.test(source), false);
});

test('Categories is a section and its api calls exist', async () => {
  const sections = fs.readFileSync(path.join(ROOT, 'app/sections/sections.js'), 'utf8');
  assert.ok(/key: 'categories', label: 'Categories', icon: 'tag'/.test(sections));
  const { LedgerAPI } = await load('app/core/api.js');
  for (const name of ['getOptions', 'viewCategories', 'seedLookups']) assert.equal(typeof LedgerAPI[name], 'function', name);
});
