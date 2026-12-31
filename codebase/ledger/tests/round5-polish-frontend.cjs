// Review round 5, the polish pass, browser side: what the designer's review
// changed in how every screen is drawn, kept as rules of the stylesheet and of
// the few pieces that draw. A name is read whole (it wraps, it is not cut); a
// button that cannot be pressed looks out of use; a refused row of an import
// is an error; the verbs on the buttons are one set; a figure beside a point
// of a line chart stands on the clear side of the line; and there is a sheet
// for paper. What must hold in a real browser is in tests/e2e/polish.e2e.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const bare = text => text.replace(/\/\*[\s\S]*?\*\//g, '');
const system = bare(read('app/style/ledger-system.css'));
const insights = bare(read('app/style/ledger-insights.css'));
const all = bare(read('app/style/ledger.css') + read('app/style/ledger-additions.css')) + system + insights;

// The tokens of a theme, as contrast-frontend.cjs reads them.
function tokens(theme) {
  const css = bare(read('_shared/style-tokens.css'));
  const out = {};
  const blocks = [...css.matchAll(theme === 'dark' ? /\[data-theme="dark"\]\s*\{([^}]*)\}/g : /:root\s*\{([^}]*)\}/g)];
  for (const block of blocks) for (const match of block[1].matchAll(/--([\w-]+)\s*:\s*(#[0-9A-Fa-f]{6})/g)) out[match[1]] = match[2];
  return out;
}
function contrast(a, b) {
  const light = hex => {
    const [r, g, b2] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b2;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('a name is never cut while it could take another line: the title of a row wraps on every list, the line under it too, and the amount keeps one line', () => {
  assert.ok(system.includes('.row .t,.tl-n{white-space:normal;overflow-wrap:anywhere;text-overflow:clip}'));
  assert.ok(system.includes('.row .m:not(.rt-d){white-space:normal;overflow-wrap:anywhere}'));
  // The line under a name stops at three lines on a closed row; an opened row shows all of it. The rule carries no
  // weight of its own, so the columns of a wide window (which put that line away) still win.
  assert.ok(system.includes('.row:where(:not([aria-expanded="true"])) .m:where(:not(.rt-d,.acc-rec,.tx-why)){display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}'));
  assert.ok(system.includes('.row .amt{flex:none}') && bare(read('app/style/ledger.css')).includes('.row .amt{text-align:right;font:600 var(--text-lg) var(--grotesk);white-space:nowrap;font-variant-numeric:tabular-nums}'));
  // The rule that cut Recurring's line on a phone is gone, not overridden.
  assert.equal(all.includes('.rec-list .rec-item:not(.open) .row .m{white-space:nowrap'), false);
  // In columns (1280px up) a name has two lines, so a row keeps its height.
  assert.ok(system.includes('.rt .row>.body>.t{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}'));
  // Small print under an amount is in tabular figures too (the font shorthand had put them back to proportional).
  assert.match(system, /\.amt small,\.day>span,\.kvt td,[^{]*\{font-variant-numeric:tabular-nums\}/);
});

test('a button that cannot be pressed is plainly out of use in both themes, and is still read', () => {
  assert.ok(system.includes('button:disabled,button.primary:disabled,button.danger:disabled{opacity:1;background:var(--tile);border-color:var(--hair-strong);border-style:dashed;color:var(--muted);box-shadow:none;filter:none;cursor:not-allowed}'));
  // No fill of ember is left on it, and its words are legible on its fill (3:1 at the least; light and dark).
  for (const theme of ['light', 'dark']) {
    const t = { ...tokens('light'), ...(theme === 'dark' ? tokens('dark') : {}) };
    assert.ok(contrast(t.muted, t.tile) >= 3, `${theme}: ${contrast(t.muted, t.tile).toFixed(2)}`);
    assert.ok(contrast(t.tile, t.ember) >= 1.5, `${theme}: a disabled button is told from the main one`);
  }
  // The month's arrows and the quiet buttons have no fill to lose.
  assert.ok(system.includes('button.link:disabled,.monthbox button:disabled,'));
  // The older rule (a faded copy of the button) is overridden by this one, which comes later in the cascade.
  assert.ok(bare(read('app/style/ledger.css')).includes('button:disabled{opacity:.45;cursor:default}'));
});

test('a refused row of an import is an error: its badge has the error tone, from the server, through the one badge', async () => {
  assert.ok(read('api/import-table.gs').includes("const tones = { ok: 'done', update: 'warning', exists: '', refused: 'neg' };"));
  const { badge } = await load('_shared/components.js');
  assert.equal(badge('Refused', 'neg'), '<span class="badge b-danger">Refused</span>');
  assert.ok(system.includes('.badge.b-danger{background:var(--neg-soft);color:var(--neg)}'));
  // The screen passes the server's tone on and chooses none.
  assert.ok(read('app/sections/import-table.js').includes('badge(row.status_text, row.tone)'));
});

test('one set of verbs: New opens a form, Add saves a new thing, Save changes saves an edit, Cancel leaves; the words are the server’s', () => {
  assert.match(read('api/accounts-view.gs'), /add_action:\s+\{ key: 'add', label: 'New account'/);
  assert.match(read('api/accounts-schema.gs'), /new_title:\s+'New account',\s+add_label:\s+'Add account',\s+edit_title:\s+'Edit \{name\}',[\s\S]*?new_debt_title:\s+'New debt',\s+add_debt_label:\s+'Add debt',\s+save_label:\s+'Save changes',\s+cancel_label:\s+'Cancel'/);
  assert.match(read('api/recurring-view.gs'), /add_label:\s+'New recurring transaction'/);
  assert.match(read('api/goals-schema.gs'), /add_label:\s+'New goal'/);
  assert.match(read('api/goals-schema.gs'), /add_save_label:\s+'Add goal',\s+save_label:\s+'Save changes',\s+cancel_label:\s+'Cancel'/);
  assert.match(read('api/payees-view.gs'), /label:\s+'New payee',\s+title:\s+'New payee',[\s\S]*?save_label:\s+'Add payee',\s+cancel_label:\s+'Cancel'/);
  // The two forms that had one word for both saves take the server's word for each.
  assert.ok(read('app/sections/accounts.js').includes('esc(f.id !== null ? w.save_label : _onDebts() ? f.add : w.add_label)'));
  assert.ok(read('app/sections/goals.js').includes('esc(f.id === null ? info.add_save_label : info.save_label)'));
  for (const file of ['accounts.js', 'goals.js']) for (const words of ['Add account', 'New account', 'Add goal', 'Save goal']) assert.equal(read('app/sections/' + file).includes(words), false, `${file}: ${words}`);
  assert.ok(read('app/sections/goals.js').includes('press Save changes to apply them.'));
});

test('a figure beside a point of a line chart stands on the clear side of the line: over a peak, under a trough, and never off its point', async () => {
  const { xyChart } = await load('app/core/charts-xy.js');
  const tip = title => ({ title, rows: [], hint: '' });
  const draw = values => {
    const chart = { series: [{ key: 'net', label: 'Net worth', slot: 0, type: 'line' }], buckets: values.map((value, i) => ({ key: 'm' + i, label: 'M' + i, sub: '', values: [value], texts: ['\u00a3' + value], drill: '', tip: tip('m' + i) })) };
    const svg = xyChart(chart, { width: 900, height: 380, prefix: '\u00a3' });
    const dots = [...svg.matchAll(/<circle class="ch-dot[^"]*" cx="([\d.]+)" cy="([\d.]+)"/g)].map(match => ({ x: Number(match[1]), y: Number(match[2]) }));
    const labels = [...svg.matchAll(/<text class="ch-dl" x="([\d.]+)" y="([\d.]+)"/g)].map(match => ({ x: Number(match[1]), y: Number(match[2]) }));
    assert.equal(labels.length, values.length);
    // Each figure is over or under its own point, on the point's own x.
    labels.forEach((label, i) => { assert.equal(label.x, dots[i].x); assert.ok(Math.abs(label.y - dots[i].y) <= 21); });
    return labels.map((label, i) => (label.y < dots[i].y ? 'over' : 'under'));
  };
  // A peak in the middle: over it. A trough in the middle, with room above the axis: under it.
  assert.deepEqual(draw([8000, 9000, 8000]), ['over', 'over', 'over']);
  assert.equal(draw([9000, 8500, 9000, 8000])[1], 'under');
  // The lowest point of the chart sits on the axis: there is no room under it, so its figure stays over it.
  assert.equal(draw([9000, 8500, 9000])[1], 'over');
  // The line comes down steeply to a point and runs level from it: over would sit on the line that comes down; under is clear.
  assert.equal(draw([9000, 8200, 8210, 8000])[1], 'under');
  // It climbs away steeply from a point it reached on the level: the same.
  assert.equal(draw([7000, 8000, 8010, 9000])[2], 'under');
  // A level line: over the point, as a reader expects.
  assert.deepEqual(draw([8000, 8000, 8000]), ['over', 'over', 'over']);
  // Drawn the same way twice: nothing depends on anything but the figures.
  assert.deepEqual(draw([8120, 7900, 8960, 8400]), draw([8120, 7900, 8960, 8400]));
  // The halo of 0.48 stays.
  assert.ok(insights.includes('.ch-dl{') && insights.includes('paint-order:stroke;stroke:var(--panel);stroke-width:4px'));
});

test('the layout rules of round 5 are in the stylesheet once: forms, Budget, facts, the strip on a phone, Insights’ two dropdowns, a task in its own column', () => {
  // Recurring's form: an account field takes half the form from 1100px, as in the transaction form.
  assert.ok(system.includes('@media(min-width:1100px){.acc-form .field:has(>select[data-field="from"]),.acc-form .field:has(>select[data-field="to"]){grid-column:span 2}}'));
  // Budget in columns: the badge is beside the name, never under it.
  assert.ok(system.includes('.rt.rt-budget .bud>.body>.t{display:flex;align-items:center;gap:6px}') && system.includes('.rt.rt-budget .bud>.body>.t>.badge{flex:none;margin-left:0}'));
  // A facts table: the button of a value takes no height from its row; on a phone the label stands over its value.
  assert.ok(system.includes('.kvt button.link{margin-top:-11px;margin-bottom:-11px}'));
  assert.match(system, /@media\(max-width:479px\)\{\s*\.kvt,\.kvt tbody,\.kvt tr,\.kvt td\{display:block\}/);
  // The strip on a phone: a label and its figure are rows shared by the whole strip.
  assert.match(system, /@media\(max-width:719px\)\{\s*\.strip\{gap:0;padding:12px 4px 2px\}\s*\.strip-i\{display:grid;[^}]*grid-template-rows:subgrid;grid-row:span 2;/);
  // Insights: under 480px Show and Period stand one over the other.
  assert.match(read('app/style/ledger-pages.css'), /@media\(max-width:479px\)\{\s*\.pick-l\{flex:1 1 100%\}/);   // the toolbar's own dropdown since 0.55: one to a line on a phone
  // Import's first step and Reconcile were a column in the middle of a wide window until 0.55: they have the body's width now, as every screen.
  assert.equal(system.includes('.ph:has(~.narrow)'), false);
  assert.ok(read('app/style/ledger-pages.css').includes('.card.narrow{max-width:none}'));
  // An opened disclosure keeps clear of the card under it; an empty list does not repeat the head's main button.
  assert.ok(system.includes('.how[open]:not(.card>.how){margin-bottom:10px}'));
  assert.ok(system.includes('.ph-row:has(.ph-acts>button.primary)~* .empty>button{display:none}'));
  // The browser's own button in a file field is drawn as one of the app's.
  assert.ok(system.includes('input[type=file]::file-selector-button{'));
});

test('one duration for every transition, each inside a block that someone who asked for less motion never gets', () => {
  assert.ok(system.includes(':root{--dur:.15s}'));
  const moving = [...all.matchAll(/(?<![-\w])transition\s*:\s*([^;}]+)/g)].map(match => match[1]);
  assert.ok(moving.length >= 3);
  for (const value of moving) assert.ok(/var\(--dur\)/.test(value) && !/\d+m?s/.test(value.replace(/var\(--dur\)/g, '')), value);
  const outside = (bare(read('app/style/ledger.css') + read('app/style/ledger-additions.css')) + system).replace(/@media\(prefers-reduced-motion:no-preference\)\{(?:[^{}]*\{[^{}]*\})*\}/g, '');
  assert.equal(/(?<![-\w])transition\s*:/.test(outside), false);
});

test('on paper a screen is its content alone, black on white: the navigation, the bars and the buttons are left out, and no colour is written as a value', () => {
  const print = /@media print\{([\s\S]*?)\n\}/.exec(system);
  assert.ok(print !== null);
  const rules = print[1];
  for (const part of ['.side', '.top', '.dock', '.toast', '.tools', '.ph-acts', '.row-acts', '#busyBar']) assert.ok(new RegExp(`${part.replace(/[.#]/g, '\\$&')}[,{]`).test(rules.split('{display:none!important}')[0] + ','), part);
  assert.ok(rules.includes('--ink:black;--canvas:white;--panel:white'));
  assert.ok(rules.includes('.row,.rec-item,tr,.strip-i,.day+.row{break-inside:avoid}') && rules.includes('.scroll,.ch-host{overflow:visible}'));
  assert.equal(/#[0-9a-fA-F]{3,6}\b|rgb\(/.test(rules), false);
});

test('the installed app is named, has its icons and opens in the page colour; a browser tab says which screen it shows', () => {
  const manifest = JSON.parse(read('app/manifest.webmanifest'));
  assert.deepEqual([manifest.name, manifest.short_name, manifest.display], ['Ledger', 'Ledger', 'standalone']);
  assert.equal(manifest.background_color, tokens('light').canvas);
  assert.equal(manifest.theme_color, tokens('light').canvas);
  for (const entry of manifest.icons) assert.ok(fs.existsSync(path.join(ROOT, 'app', entry.src)), entry.src);
  assert.ok(manifest.icons.some(entry => entry.purpose === 'maskable'));
  assert.ok(read('app/core/nav.js').includes('document.title = tabTitle(section.label,'));
});
