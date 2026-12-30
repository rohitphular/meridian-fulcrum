// 0.66, the page: the fields with a list of their own (core/combo.js): a name
// to type or pick, and several to tick. How they open and what the keyboard
// does is tests/e2e/combo.e2e.cjs. Every name is invented.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const load = file => import(pathToFileURL(path.join(ROOT, file)).href);

test('what is typed narrows the names, those that start with it first; a name that is there, or nothing, shows all of them', async () => {
  const { namesFor } = await load('app/core/combo.js');
  const names = ['The Corner', 'Corner Grocer', 'Market'];
  assert.deepEqual(namesFor(names, ''), { names, exact: false, isNew: false });
  assert.deepEqual(namesFor(names, ' corner '), { names: ['Corner Grocer', 'The Corner'], exact: false, isNew: true });
  assert.deepEqual(namesFor(names, 'MARKET'), { names, exact: true, isNew: false });
  assert.deepEqual(namesFor(names, 'x'), { names: [], exact: false, isNew: true });
});

test('both fields escape what they are given, are closed as they are drawn, and say who is ticked', async () => {
  const { nameField, nameList, tickField, tickedText } = await load('app/core/combo.js');
  const field = nameField('a', 'names', '"<b>', 'data-field="payee"');
  assert.ok(field.includes('value="&quot;&lt;b&gt;"') && field.includes('aria-expanded="false"') && field.includes('id="aList" role="listbox" hidden') && field.includes('data-field="payee"'));
  assert.equal(/ list=/.test(field), false, 'the browser never shows a list of its own');
  assert.equal(nameList('n', ['<i>']), '<datalist id="n"><option value="&lt;i&gt;"></option></datalist>');
  const people = [{ key: 'me', label: 'Me <3', on: true }, { key: 'b', label: 'Bo', on: false }, { key: 'c', label: 'Cy', on: true }];
  const ticks = tickField('who', 'whoL', 'whoH', people, 'who');
  assert.deepEqual([...ticks.matchAll(/aria-checked="(\w+)" data-who="(\w+)"/g)].map(match => match.slice(1)), [['true', 'me'], ['false', 'b'], ['true', 'c']]);
  assert.ok(ticks.includes('id="whoSaid">Me &lt;3, Cy<') && ticks.includes('role="group" aria-labelledby="whoL" hidden'));
  assert.equal(tickedText(people), 'Me <3, Cy');
});

test('no screen has a list the browser draws: every one is this one', () => {
  for (const file of fs.readdirSync(path.join(ROOT, 'app/sections'))) assert.equal(/ list="|<datalist/.test(fs.readFileSync(path.join(ROOT, 'app/sections', file), 'utf8')), false, file);
});
