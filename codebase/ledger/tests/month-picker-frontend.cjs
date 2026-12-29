// The month picker (0.57): a year of twelve places, only the server's months
// can be chosen, and every word in it is the server's.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const ROOT = path.join(__dirname, '..');
const load = file => import(pathToFileURL(path.join(ROOT, file)).href);
const option = (month, label, extra = {}) => ({ month, label, short_label: label, ...extra });
const DATA = {
  current: '2026-12', title: 'Choose a month', current_label: 'This month',
  names: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  months: [option('2027-01', 'January 2027'), option('2026-12', 'December 2026'), option('2026-10', 'October 2026'), option('2025-07', 'July 2025 (Postgres)', { older: true })],
};
const cells = html => [...html.matchAll(/<button type="button"([^>]*)>([^<]*)<\/button>/g)].map(m => ({ attrs: m[1], name: m[2] })).filter(cell => !cell.attrs.includes('mp-now'));

test('a year has its twelve months in order: those in the list can be chosen, the rest cannot, and the one on screen is marked', async () => {
  const { pickerBody, pickerYears } = await load('app/core/month-picker.js');
  assert.deepEqual(pickerYears(DATA.months), ['2025', '2026', '2027']);
  const html = pickerBody(DATA, '2026', '2026-12');
  const year = cells(html);
  assert.deepEqual(year.map(cell => cell.name), DATA.names);
  assert.deepEqual(year.filter(cell => !/\bdisabled\b/.test(cell.attrs)).map(cell => cell.name), ['Oct', 'Dec']);
  assert.deepEqual(year.filter(cell => cell.attrs.includes('aria-current="true"')).map(cell => cell.name), ['Dec']);
  assert.ok(year[9].attrs.includes('data-month="2026-10"') && year[9].attrs.includes('aria-label="October 2026"'));
  assert.match(html, /class="mp-now" data-month="2026-12">This month</);
});

test('the year steps through the years of the list and stops at both ends; a month held in Postgres is named so', async () => {
  const { pickerBody } = await load('app/core/month-picker.js');
  const first = pickerBody(DATA, '2025', '2026-12'), last = pickerBody(DATA, '2027', '2026-12');
  assert.match(first, /data-year="" data-step="left"[^>]* disabled/);
  assert.match(first, /data-year="2026" data-step="right" aria-label="Next year">/);
  assert.match(last, /data-year="" data-step="right"[^>]* disabled/);
  assert.ok(first.includes('aria-label="July 2025 (Postgres)"'));
  assert.equal(first.includes('aria-current'), false, 'the month on screen is in another year');
});

test('what the server sends is escaped, and the picker holds no month name or date of its own', async () => {
  const { pickerBody } = await load('app/core/month-picker.js');
  const html = pickerBody({ ...DATA, title: '<i>', current_label: '<i>', names: DATA.names.map(() => '<i>'), months: [option('2026-12', '"><i>')] }, '2026', '2026-12');
  assert.equal(html.includes('<i>'), false);
  assert.equal(/new Date|toLocale|'Jan|January/.test(fs.readFileSync(path.join(ROOT, 'app/core/month-picker.js'), 'utf8')), false);
});

test('an answer that names no months (the server of before 0.57, for a minute after a release) still offers the months of its list, under their own names', async () => {
  const { pickerBody } = await load('app/core/month-picker.js');
  const { names, title, current_label, ...old } = DATA;
  const html = pickerBody(old, '2026', '2026-12');
  assert.deepEqual(cells(html).map(cell => [cell.name, /data-month="([^"]+)"/.exec(cell.attrs)[1], cell.attrs.includes('aria-current')]), [['October 2026', '2026-10', false], ['December 2026', '2026-12', true]]);
  assert.match(html, /class="mp-now" data-month="2026-12">December 2026</);
});
