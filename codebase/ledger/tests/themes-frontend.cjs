// Themes (0.96; five since 1.7): each a whole set of colours in light and in dark, and
// nothing in the app with a colour of its own. core/themes.js, style-themes.css.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { stubDom } = require('./support/stub-dom.cjs');
const { tokens, THEMES } = require('./support/themes.cjs');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const COLOUR = /^#|^rgb|^url|^0 \d/;

test('every theme has every colour there is, in light and in dark, and none is left as Ember has it by being missed', () => {
  const colours = mode => Object.keys(tokens(mode, 'ember', { all: true })).filter(name => COLOUR.test(tokens(mode, 'ember', { all: true })[name])).sort();
  const names = colours('light');
  assert.ok(names.length >= 30 && ['spend', 'invest', 'accent', 'chevron', 'calendar', 'shadow', 'row-hover'].every(name => names.includes(name)), String(names));
  for (const theme of THEMES) for (const mode of ['light', 'dark']) {
    const own = tokens(mode, theme, { all: true });
    assert.deepEqual(names.filter(name => own[name] === undefined), [], `${theme} ${mode}`);
    // An arrow or a calendar is a picture, which cannot read a token: it has the colour of --muted written in it.
    for (const picture of ['chevron', 'calendar']) assert.ok(own[picture].includes(`%23${own.muted.slice(1)}`), `${theme} ${mode} ${picture}`);
  }
  // And each is a look of its own, not one colour changed.
  for (const mode of ['light', 'dark']) for (const name of ['ink', 'canvas', 'tile', 'hair', 'muted', 'ember', 'accent', 'spend', 'teal', 'slate', 'neg']) assert.equal(new Set(THEMES.map(theme => tokens(mode, theme)[name])).size, 5, `${name}, ${mode}`);
});

// OKLab, and how a red-blind and a green-blind reader see a colour (Machado 2009, in full).
const linear = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
const BLIND = { red: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]], green: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]] };
const seen = (rgb, kind) => (kind === 'all' ? rgb : BLIND[kind].map(row => Math.min(1, Math.max(0, row.reduce((sum, k, i) => sum + k * rgb[i], 0)))));
function lab([r, g, b]) {
  const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const apart = (a, b, kind) => { const [x, y] = [a, b].map(hex => lab(seen(linear(hex), kind))); return 100 * Math.hypot(...x.map((v, i) => v - y[i])); };

test('income, spending, debt and investments can be told apart in every theme, by a colour-blind reader too; so can neighbours in a chart', () => {
  const close = [];
  const look = (where, t, pairs) => { for (const [a, b] of pairs) for (const [kind, least] of [['all', 15], ['red', 8], ['green', 8]]) { const d = apart(t[a], t[b], kind); if (d < least) close.push(`${where}: ${a} and ${b}, ${kind}: ${d.toFixed(1)}`); } };
  const every = list => list.flatMap((a, i) => list.slice(i + 1).map(b => [a, b]));
  const places = ['teal', 'invest', 'slate', 'ink', 'spend', 'muted'];   // the places of a chart in order (ledger-insights.css)
  for (const theme of THEMES) for (const mode of ['light', 'dark']) {
    const t = tokens(mode, theme);
    look(`${theme} ${mode}`, t, places.slice(1).map((name, i) => [places[i], name]));
    // (Ember is as it was: its spending and investments are near each other, never side by side, and patterned apart.)
    if (theme !== 'ember') look(`${theme} ${mode}`, t, every(['teal', 'invest', 'slate', 'spend']));
  }
  assert.deepEqual(close, []);
});

test('nothing in the app has a colour of its own: every one is a token', () => {
  const found = [];
  for (const dir of ['app/style', 'app/core', 'app/sections', '_shared']) for (const name of fs.readdirSync(path.join(ROOT, dir))) {
    if (!/\.(css|js)$/.test(name) || /^style-t(okens|hemes)\.css$/.test(name) || name === 'themes.js') continue;
    const text = read(`${dir}/${name}`).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const [colour] of text.matchAll(/#[0-9A-Fa-f]{6}\b|(?<=[:,(\s])#[0-9A-Fa-f]{3}(?=[;,)\s}])|hsla?\([^)]*\)|rgba?\([^)]*\)/g)) found.push(`${name}: ${colour}`);
  }
  // A dimmed page behind a dialog and the shadow of a floating list are black, seen through: the same over any theme.
  assert.deepEqual(found.filter(one => !/rgba\((10,14,20|16,24,40),\.\d+\)$/.test(one)), []);
});

test('the page has the theme before the first paint: its own list is the app’s', async () => {
  stubDom();
  const { THEMES: list, MODES } = await load('app/core/themes.js');
  assert.deepEqual(list.map(theme => theme.key), THEMES);
  assert.deepEqual(MODES.map(mode => mode.label), ['Light', 'Dark', 'Auto']);
  const html = read('app/index.html');
  for (const theme of list) {
    assert.deepEqual(theme.bar, { light: tokens('light', theme.key).canvas, dark: tokens('dark', theme.key).canvas }, theme.key);
    assert.ok(html.includes(`${theme.key}: ['${theme.bar.light}', '${theme.bar.dark}']`), theme.key);
  }
  assert.ok(html.indexOf("'lg_palette'") < html.indexOf('<link rel="preconnect"'));
  for (const use of [`href="../_shared/style-themes.css' + query`, `'../_shared/style-themes.css' + query, 'style/ledger.css'`]) assert.ok(html.includes(use), use);
});

test('Appearance: the mode and the theme, each theme with its own colours beside its name; what is chosen is remembered, and the device is followed until then', async () => {
  const dom = stubDom();
  const kept = new Map();
  globalThis.document = dom.document;
  const { chosenMode, chosenTheme, shownMode } = await load('app/core/themes.js');
  const { settingsHtml } = await load('app/sections/settings.js');
  const row = (key, control) => ({ key, label: key, icon: 'sun', control, value: '', note: '', setting: '', section: '' });
  const html = settingsHtml({ status: 'ok', data: { groups: [{ label: 'Look', rows: [row('mode', 'mode'), row('colour', 'colour')] }], sections: [{ key: 'rates', label: 'Rates', cards: ['about'] }], settings: [], card_words: {} } });
  assert.deepEqual([...html.matchAll(/data-mode="(\w+)" aria-pressed="(\w+)"/g)].map(match => match.slice(1)), [['light', 'false'], ['dark', 'false'], ['device', 'true']]);
  // A dot wears the theme it stands for, in the mode that is on, and is named for a screen reader.
  assert.deepEqual([...html.matchAll(/role="radio" aria-checked="(\w+)" data-swatch="(\w+)" aria-label="(\w+)" title="\w+"><i data-theme="light" data-palette="(\w+)"/g)].map(match => match.slice(1)),
    THEMES.map(key => [String(key === 'ember'), key, key[0].toUpperCase() + key.slice(1), key]));
});
