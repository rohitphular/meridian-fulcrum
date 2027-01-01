// The menu of a row (0.89, app/core/row-menu.js): which of a row's two parts is open, and where the box goes.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const load = file => import(path.join(path.resolve(__dirname, '..'), file));

test('a row with details has two things to open: its details by the row, its menu by the dots', async () => {
  const m = await load('app/core/row-menu.js');
  const s = { open: null, menu: '' };
  const shown = () => [m.detailsShown(s, 'a'), m.menuShown(s, 'a')];
  m.pressMenu(s, 'a'); assert.deepEqual(shown(), [false, true], 'the dots open the menu alone');
  m.pressMenu(s, 'a'); assert.deepEqual([shown(), s.open], [[false, false], null], 'the dots again shut it, and nothing stays in hand');
  m.pressDetails(s, 'a'); assert.deepEqual(shown(), [true, false]);
  m.pressMenu(s, 'a'); assert.deepEqual(shown(), [true, true], 'over details that were open');
  assert.equal(m.shutMenu(s), true); assert.deepEqual(shown(), [true, false], 'which stay when it goes');
  assert.equal(m.shutMenu(s), false, 'there is none to shut');
  m.pressMenu(s, 'b'); assert.deepEqual([shown(), m.menuShown(s, 'b'), m.detailsShown(s, 'b')], [[false, false], true, false], 'one row at a time');
  m.pressDetails(s, 'b'); assert.deepEqual([m.detailsShown(s, 'b'), m.menuShown(s, 'b')], [true, false], 'the row turns its menu into its details');
  m.pressDetails(s, 'b'); assert.equal(s.open, null);
});

test('a link to a row marks it and opens no menu, whatever was open before it', async () => {
  const { menuShown } = await load('app/core/row-menu.js');
  assert.equal(menuShown({ open: 'a' }, 'a'), false);
  const { closeRow } = await load('app/core/nav.js');
  const s = { section: 'payees', payees: { open: 'a', menu: 'over' } };
  assert.deepEqual([closeRow(s), s.payees.open], [true, 'a'], 'Escape: the menu first');
  assert.deepEqual([closeRow(s), s.payees.open], [true, null], 'then the details');
});

test('the box stands under the dots, over them where there is no room, and always inside the window', async () => {
  const { placeFor } = await load('app/core/row-menu.js');
  const room = { top: 60, bottom: 740, width: 375 }, size = { width: 176, height: 200 };
  assert.deepEqual(placeFor({ top: 300, bottom: 320, right: 345 }, size, room), { up: false, top: 324, left: 169 });
  assert.deepEqual(placeFor({ top: 700, bottom: 720, right: 345 }, size, room), { up: true, top: 496, left: 169 });
  assert.equal(placeFor({ top: 300, bottom: 320, right: 100 }, size, room).left, 8);
  assert.equal(placeFor({ top: 300, bottom: 320, right: 400 }, size, room).left, 191);
  assert.equal(placeFor({ top: 500, bottom: 520, right: 345 }, { width: 176, height: 600 }, room).top, 60, 'never above the bar at the top');
  assert.equal(placeFor({ top: 200, bottom: 300, right: 345 }, { width: 176, height: room.bottom - room.top - 20 }, room).top, 80, 'with room on neither side it ends where the room does');
});

test('the dots are a button of their own beside the row, named after it, and what a name holds is escaped', async () => {
  const { withDots } = await load('app/core/row-menu.js');
  const html = withDots('<div class="row tap"></div>', 'A <b>', 'x"y', true);
  assert.ok(html.startsWith('<div class="row-w"><div class="row tap"></div><button type="button" class="more-b" data-menu="x&quot;y"'), html);
  assert.ok(html.includes('aria-expanded="true"') && html.includes('aria-label="Actions for A &lt;b&gt;"'));
});
