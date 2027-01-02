// Task 04, browser side: the Settings card and header are wired and hold no lists.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { sectionSource } = require('./support/section-source.cjs');

test('the api has the rates and settings calls', async () => {
  const { LedgerAPI } = await import(path.join(ROOT, 'app/core/api.js'));
  for (const name of ['viewSettings', 'updateSetting', 'fetchRatesToday', 'installTriggers']) assert.equal(typeof LedgerAPI[name], 'function', name);
});

test('Settings draws the card from the payload and hardcodes no currency or zone', () => {
  const source = sectionSource('settings');
  for (const word of ['GBP', 'INR', 'XAU', 'Europe/London', 'Display currency', 'Planning rate', 'Older than two days']) assert.equal(source.includes(word), false, word);
  for (const field of ['row.label', 'row.text', 'row.value', 'o.label', 'o.value', 'r.as_of_text', 'r.source', 'r.stale_text', 'r.intro', 'r.missing_text', 'r.missing_days_text', 'column.label', 'cell(row, column)', 'r.empty_text', 'row.hint']) {
    for (const match of source.matchAll(new RegExp('\\$\\{([^}]*' + field.replace('.', '\\.') + '\\b[^}]*)\\}', 'g'))) {
      assert.ok(match[1].includes('esc(') || match[1].startsWith('segmented(') || match[1] === '_dots(row.label)' || /===|\?/.test(match[1]), `${field}: ${match[0]}`);
    }
  }
  assert.ok(source.includes("new CustomEvent('lg:reload')"));
  assert.equal(/fetch\(|getElementById|loadAll/.test(source), false);
});

test('the header badge is in the page and painted with textContent', () => {
  const html = read('app/index.html');
  assert.ok(html.includes('id="ccyBadge"') && html.includes('id="ratesNote"'));
  const source = read('app/core/header.js');
  assert.equal(source.includes('innerHTML'), false);
  assert.ok(read('app/main.js').includes('loadSettings()'));
});
