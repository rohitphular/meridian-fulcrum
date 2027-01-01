// The shared pieces of the shorter screens (0.99): the "i" beside a title, the facts of a row and the head of a group.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const load = file => import(path.join(path.resolve(__dirname, '..'), file));

test('the "i" holds the server\u2019s lines, and there is none when it sends none', async () => {
  const { infoButton, pageHead } = await load('_shared/components.js');
  const how = { label: 'How this is worked out', lines: ['One <b>', 'Two'] };
  const html = infoButton(how);
  assert.ok(html.startsWith('<details class="how how-i"><summary') && html.includes('<span class="vh">How this is worked out</span>') && html.includes('<p>One &lt;b&gt;</p><p>Two</p>'));
  for (const none of ['', null, undefined, {}, { label: 'x', lines: [] }]) assert.equal(infoButton(none), '');
  assert.ok(pageHead('T', 'S', '', [], { how }).includes('<h1>T</h1><details'));
  assert.ok(pageHead('T', 'S', '', [], { howSlot: 'xHow' }).includes('id="xHow"'));
});

test('a press elsewhere or Escape shuts an open "i"; Escape gives the keyboard back to it and goes no further', async () => {
  const { initInfo } = await load('_shared/components.js');
  const on = {}, focused = [];
  const one = { open: true, querySelector: () => ({ focus: () => focused.push('one') }) }, two = { open: true, querySelector: () => ({ focus: () => focused.push('two') }) };
  initInfo({ querySelectorAll: () => [one, two].filter(item => item.open), addEventListener: (type, run) => { on[type] = run; } });
  on.click({ target: { closest: () => one } });
  assert.deepEqual([one.open, two.open], [true, false], 'a press inside one leaves it and shuts the other');
  const stopped = [];
  const key = { key: 'Escape', stopPropagation: () => stopped.push('stop'), preventDefault: () => stopped.push('prevent') };
  on.keydown(key);
  assert.deepEqual([one.open, focused, stopped], [false, ['one'], ['stop', 'prevent']]);
  on.keydown(key);
  assert.equal(stopped.length, 2, 'with none open Escape is left for the screen');
});

test('a row\u2019s facts are escaped and skip what is empty; a group says its name, its count and whether it is open', async () => {
  const { rowFacts, groupHead } = await load('_shared/components.js');
  const facts = rowFacts([{ label: 'A', text: '<i>' }, { label: 'B', text: '' }, null, { label: 3, text: 'x' }]);
  assert.ok(facts.includes('&lt;i&gt;') && !facts.includes('>B<'));
  for (const none of [null, undefined, [], [{ label: 'B', text: '' }]]) assert.equal(rowFacts(none), '');
  assert.ok(groupHead({ key: 'k"', title: '<T>', count_text: '7' }, false).includes('data-group="k&quot;" aria-expanded="false"'));
});
