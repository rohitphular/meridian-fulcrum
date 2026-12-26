// Review round 3 (0.50), server side: a phone, and a keyboard.
//   R3-7  Payees sends the words a heading that sorts says to a screen reader
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gasRuntime } = require('./support/gas-runtime.cjs');

test('view_payees sends the words of a heading that sorts: what it does, and each way the list can be in order', () => {
  const runtime = gasRuntime({ clock: { now: Date.parse('2026-12-15T12:00:00Z') } });
  assert.equal(runtime.post({ action: 'seed_lookups' }).ok, true);
  const answer = runtime.get({ action: 'view_payees' });
  assert.equal(answer.ok, true, JSON.stringify(answer).slice(0, 300));
  assert.deepEqual(answer.data.sort_words, { label: 'Sort by', up: 'ascending', down: 'descending' });
  // Every column but the room for a row's actions sorts, so every heading says them.
  assert.deepEqual(answer.data.columns.filter(column => column.sort === true).map(column => column.key), ['payee', 'type', 'place', 'channel', 'used', 'last', 'total']);
});
