// Version 0.23: every colour of text and every background it is put on, in
// every theme (0.96), light and dark, worked out from the token values in the stylesheets by the
// WCAG 2 formula. Text needs 4.5:1; an icon, or a control's own shape, 3:1.
// A text colour that is not in the table below fails the last test, so a new
// one cannot be added without its backgrounds being named here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { tokens, THEMES } = require('./support/themes.cjs');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const tokensCss = read('_shared/style-tokens.css');
const css = (read('app/style/ledger.css') + read('app/style/ledger-additions.css') + read('app/style/ledger-system.css')).replace(/\/\*[\s\S]*?\*\//g, '');

const channel = c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const rgb = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
const luminance = hex => { const [r, g, b] = rgb(hex).map(value => channel(value / 255)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
// `share` of one colour over another: color-mix(in srgb, top share%, transparent) on `under`.
const mix = (top, under, share) => '#' + rgb(top).map((value, i) => Math.round(value * share + rgb(under)[i] * (1 - share)).toString(16).padStart(2, '0')).join('');

// [what it is, text token, background, least ratio]. A background is a token,
// or [token, token, share] for a tint of the first over the second.
const TEXT = 4.5, SHAPE = 3;
const PAIRS = [
  ['body text on the page', 'ink', 'canvas', TEXT],
  ['body text on a card', 'ink', 'panel', TEXT],
  ['text on a neutral tile or badge', 'ink', 'tile', TEXT],
  ['a success message, a done or income badge, a chosen chip', 'ink', 'teal-soft', TEXT],
  ['a warning message, a warn badge', 'ink', 'amber-soft', TEXT],
  ['a failure message', 'ink', 'neg-soft', TEXT],
  ['a pressed segment: page colour on ink', 'canvas', 'ink', TEXT],
  ['muted text on the page (hints, sub-lines)', 'muted', 'canvas', TEXT],
  ['muted text on a card (labels, row lines)', 'muted', 'panel', TEXT],
  ['a plain badge, a date chip', 'muted', 'tile', TEXT],
  ['the second line of a chosen row in the picker', 'muted', 'teal-soft', TEXT],
  ['teal text on a card (money in, a link button)', 'teal-text', 'panel', TEXT],
  ['teal text on the page', 'teal-text', 'canvas', TEXT],
  ['teal text on a neutral tile', 'teal-text', 'tile', TEXT],
  ['a warning figure on a card', 'neg', 'panel', TEXT],
  ['a warning figure on the page', 'neg', 'canvas', TEXT],
  ['a warning pill', 'neg', 'neg-soft', TEXT],
  ['the current section in the phone dock and the More sheet (11px label)', 'ember', 'panel', TEXT],
  ['the current section in the dock over the page', 'ember', ['panel', 'canvas', 0.9], TEXT],
  ['the current section in the side bar and in Settings, on its tint', 'ember', ['ember', 'panel', 0.12], TEXT],
  ['a transfer badge', 'slate', 'tile', TEXT],
  ['a primary button, the logo mark, the raised Add button', 'on-ember', 'ember', TEXT],
  ['a tab of the menu over the page', 'ember', 'canvas', TEXT],
  ['the pressed Spending kind, a slice\u2019s share on its place', 'on-spend', 'spend', TEXT],
  ['an investment\u2019s place in a chart', 'on-invest', 'invest', TEXT],
  ['a tick in a list', 'on-accent', 'accent', TEXT],
  ['what can be pressed, on a card', 'accent-text', 'panel', TEXT],
  ['what can be pressed, on the page', 'accent-text', 'canvas', TEXT],
  ['what can be pressed, on a neutral tile', 'accent-text', 'tile', TEXT],
  ['the icon of what to do this month', 'accent-text', 'accent-soft', TEXT],
  ['a chosen chip, row or month', 'ink', 'accent-soft', TEXT],
  ['the second line of a chosen row', 'muted', 'accent-soft', TEXT],
  ['the pressed Income kind', 'on-teal', 'teal', TEXT],
  ['the pressed Transfer kind', 'on-slate', 'slate', TEXT],
  ['the pressed Adjustment kind', 'on-amber', 'amber', TEXT],
  // Icons in their chips.
  ['an income icon in its chip', 'teal', 'teal-soft', SHAPE],
  ['the brand icon in its chip', 'ember', ['ember', 'panel', 0.14], SHAPE],
  ['a transfer icon in its chip', 'slate', 'tile', SHAPE],
  ['an adjustment icon in its chip', 'amber', 'amber-soft', SHAPE],
  ['the focus ring on a card', 'ember', 'panel', SHAPE],
  ['the focus ring on the page', 'ember', 'canvas', SHAPE],
  // What is not text but has to be seen to use the app (0.35): the edge that
  // says where a field is, the filled part of a bar against its track, the
  // line that marks the pace, and the edge of a chip that is pressed.
  ['the edge of a field on a card', 'field-edge', 'panel', SHAPE],
  ['the edge of a field on the page', 'field-edge', 'canvas', SHAPE],
  ['a bar’s fill on its track', 'accent', 'hair', SHAPE],
  ['a share’s bar on its track', 'muted', 'hair', SHAPE],
  ['spending in a chart on a card', 'spend', 'panel', SHAPE],
  ['investments in a chart on a card', 'invest', 'panel', SHAPE],
  ['income in a chart on a card', 'teal', 'panel', SHAPE],
  ['the icon at the head of an insight', 'accent', 'accent-soft', SHAPE],
  ['an over-budget bar on its track', 'neg', 'hair', SHAPE],
  ['a warning bar on its track', 'amber', 'hair', SHAPE],
  ['a transfer bar on its track', 'slate', 'hair', SHAPE],
  ['the pace line, and the card-coloured edge that parts it from a bar\u2019s fill', 'ink', 'panel', SHAPE],
  ['the edge of a pressed chip on a card', 'accent', 'panel', SHAPE],
  ['the edge of a danger button', 'neg', 'panel', SHAPE],
  ['a ticked checkbox on a card', 'ember', 'panel', SHAPE],
  ['an icon in a success chip (Settings, Recurring)', 'teal', 'teal-soft', SHAPE],
];

for (const palette of THEMES) for (const theme of ['light', 'dark']) {
  test(`${palette}, ${theme}: every text colour reaches 4.5:1 on each background it is used on, and every icon 3:1`, () => {
    const t = tokens(theme, palette);
    const colour = name => { assert.match(String(t[name]), /^#[0-9A-Fa-f]{6}$/, `--${name} is a colour in the ${theme} theme`); return t[name]; };
    const failures = [];
    for (const [what, text, background, least] of PAIRS) {
      const under = Array.isArray(background) ? mix(colour(background[0]), colour(background[1]), background[2]) : colour(background);
      const ratio = contrast(colour(text), under);
      if (ratio < least) failures.push(`${what}: --${text} ${t[text]} on ${under} is ${ratio.toFixed(2)}:1, below ${least}:1`);
    }
    assert.deepEqual(failures, []);
  });
}

test('the formula is the WCAG one: black on white is 21:1, and the two published mid-greys land where they should', () => {
  assert.equal(contrast('#000000', '#FFFFFF').toFixed(2), '21.00');
  assert.equal(contrast('#777777', '#FFFFFF').toFixed(2), '4.48');   // the well-known grey that just fails
  assert.equal(contrast('#767676', '#FFFFFF').toFixed(2), '4.54');   // and the one that just passes
  assert.equal(mix('#000000', '#FFFFFF', 0.5), '#808080');
});

test('no text colour is written as a value in the stylesheet, and every token used for text is in the table', () => {
  // A colour written out (#fff on a button) is how white on ember went unnoticed.
  assert.deepEqual(css.match(/(?<![-\w])color\s*:\s*(#[0-9A-Fa-f]{3,8}|white|black|rgb[^;}]*)/g) ?? [], []);
  const used = new Set([...css.matchAll(/(?<![-\w])color\s*:\s*var\(--([\w-]+)/g)].map(match => match[1]));
  for (const match of css.matchAll(/--c\s*:\s*var\(--([\w-]+)/g)) used.add(match[1]);
  const covered = new Set(PAIRS.map(pair => pair[1]).concat(['c']));   // --c is a chip's own colour, set from the tokens above
  assert.deepEqual([...used].filter(name => !covered.has(name)), []);
  // What stands on a fill names that fill's own text colour.
  assert.match(css, /button\.primary\{background:var\(--ember\);border-color:var\(--ember\);color:var\(--on-ember\)/);
  assert.match(css, /\.mark\{[^}]*background:var\(--ember\);color:var\(--on-ember\)/);
  assert.match(css, /\.dock \.fab i\{[^}]*background:var\(--ember\);color:var\(--on-ember\)/);
  for (const [kind, fill] of [['income', 'teal'], ['spending', 'spend'], ['transfer', 'slate'], ['adjustment', 'amber']]) {
    assert.ok(css.includes(`.seg.kinds [data-kind="${kind}"][aria-pressed="true"]{background:var(--${fill});color:var(--on-${fill})}`), kind);
  }
  // A coloured badge has ink for its words; teal as text is the text teal.
  for (const tone of ['positive', 'warning', 'info']) assert.match(css, new RegExp(`\\.badge\\.b-${tone}\\{[^}]*color:var\\(--ink\\)`));   // the one badge's tones (0.46)
  assert.match(css, /\.badge\.b-danger\{background:var\(--neg-soft\);color:var\(--neg\)\}/);
  assert.match(css, /\.pos\{color:var\(--teal-text\)\}/);
  assert.match(css, /button\.link\{[^}]*color:var\(--accent-text\)/);
  // The shapes in the table are the ones the stylesheet draws with those tokens (0.35).
  assert.match(css, /select,input,textarea\{background:var\(--panel\);border:1px solid var\(--field-edge\)/);
  assert.match(css, /\.bar\{height:8px;background:var\(--hair\)/);
  assert.match(css, /\.bar i\{[^}]*background:var\(--accent\)\}/);
  assert.match(css, /\.bar i\.over\{background:var\(--neg\)\}/);
  assert.match(css, /\.bar u\{[^}]*background:var\(--ink\);box-shadow:0 0 0 1px var\(--panel\)\}/);
  assert.match(css, /\.chips button\[aria-pressed="true"\]\{background:var\(--accent-soft\);border-color:var\(--accent\);color:var\(--ink\);font-weight:600\}/);
  assert.match(css, /input\[type=checkbox\]\{[^}]*accent-color:var\(--ember\)\}/);
  // The loader's words are ink on a panel, not white on a dimmed page.
  assert.match(tokensCss, /\.forge-wait \{[^}]*background: var\(--panel\);\s*color: var\(--ink\);/);
});

test('the design rules hold: ember is the one action colour, and the installed app still opens in the page colour', () => {
  const light = tokens('light'), dark = tokens('dark');
  // Still an orange-red, in both themes: red leads, blue is least.
  for (const t of [light, dark]) { const [r, g, b] = rgb(t.ember); assert.ok(r > g && g > b && r - b > 100, t.ember); }
  const html = read('app/index.html'), manifest = JSON.parse(read('app/manifest.webmanifest')), main = read('app/main.js');
  assert.equal(/<meta name="theme-color" content="(#[0-9A-Fa-f]{6})">/.exec(html)[1], light.canvas);
  assert.deepEqual([manifest.theme_color, manifest.background_color], [light.canvas, light.canvas]);
  // The window's bar is dark from the first paint (0.58), before any module has run.
  assert.ok(html.includes(`ember: ['${light.canvas}', '${dark.canvas}']`));
  assert.ok(main.includes('initThemes();'));
});
