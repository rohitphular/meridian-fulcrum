// Version 0.45: the chart primitives (app/core/charts-*.js). Small pure
// functions: where things go (scales, ticks, paths), and the three drawings
// made of them (ranked bars, a donut, columns and lines over time). Each is
// given what the server sends and a size and answers a string; what a figure
// SAYS is always the server's text, never a number formatted here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const load = file => import(path.join(ROOT, file));
const count = (text, piece) => text.split(piece).length - 1;
const near = (a, b, by = 0.01) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const tip = (title, rows = [], hint = '') => ({ title, rows: rows.map(([label, text, slot = -1]) => ({ label, text, slot })), hint });

test('niceStep and niceTicks: round steps, the whole range covered, nothing kept in sight for bars and left out for lines', async () => {
  const { niceStep, niceTicks, extent } = await load('app/core/charts-scale.js');
  assert.deepEqual([niceStep(100, 5), niceStep(87, 5), niceStep(1200, 5), niceStep(0.9, 4), niceStep(11, 5), niceStep(0), niceStep(-4)], [20, 20, 250, 0.25, 2.5, 1, 1]);
  assert.deepEqual(niceTicks(0, 87).ticks, [0, 20, 40, 60, 80, 100]);
  assert.deepEqual(niceTicks(120, 480).ticks, [0, 100, 200, 300, 400, 500]);
  assert.deepEqual(niceTicks(-886.5, 2886.5).ticks, [-1000, 0, 1000, 2000, 3000]);
  // A line hugs its values: 8,000 to 9,000 is not drawn from nothing.
  assert.deepEqual(niceTicks(8120, 8960, { zero: false }).ticks, [8000, 8200, 8400, 8600, 8800, 9000]);
  // A flat range still has something to draw against, and steps are never 0.30000000000000004.
  assert.deepEqual(niceTicks(0, 0).ticks, [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.deepEqual(niceTicks(500, 500, { zero: false }).ticks, [440, 460, 480, 500, 520, 540, 560]);
  assert.deepEqual(niceTicks(0.1, 0.7).ticks, [0, 0.2, 0.4, 0.6, 0.8]);
  for (const [min, max, zero] of [[0, 3], [-5, 17], [1234, 98765], [0.01, 0.02], [7700, 7711, false], [-3, -1]]) {
    const axis = niceTicks(min, max, { zero: zero !== false });
    assert.ok(axis.min <= Math.min(min, max) && axis.max >= Math.max(min, max), `${min} to ${max}`);
    assert.ok(axis.ticks.length >= 2 && axis.ticks.length <= 12);
    assert.deepEqual([axis.min, axis.max], [axis.ticks[0], axis.ticks.at(-1)]);
  }
  assert.deepEqual([extent([3, null, -2, NaN, 9, undefined, '7']), extent([]), extent([null])], [{ min: -2, max: 9 }, { min: 0, max: 0 }, { min: 0, max: 0 }]);
});

test('linearScale and bandScale put a value, and a band, where they belong', async () => {
  const { linearScale, bandScale } = await load('app/core/charts-scale.js');
  const y = linearScale(0, 100, 300, 20);   // upside down, as a chart is
  assert.deepEqual([y(0), y(100), y(50), y(-10)], [300, 20, 160, 328]);
  assert.equal(linearScale(5, 5, 10, 90)(5), 10);
  const x = bandScale(4, 100, 500, 0.2);
  assert.deepEqual([x.step, x.width, x.at(0), x.mid(0), x.at(3), x.mid(3)], [100, 80, 110, 150, 410, 450]);
  assert.deepEqual([bandScale(0, 0, 100).step, bandScale(0, 0, 100).width], [0, 0]);
});

test('tickTexts: short, told apart from their neighbours, with the server\u2019s sign and a real minus', async () => {
  const { tickTexts, tickText } = await load('app/core/charts-scale.js');
  assert.deepEqual(tickTexts([-4000, -2000, 0, 2000], '\u00a3'), ['\u2212\u00a34k', '\u2212\u00a32k', '\u00a30', '\u00a32k']);
  assert.deepEqual(tickTexts([135000, 135500, 136000], '\u00a3'), ['\u00a3135k', '\u00a3135.5k', '\u00a3136k']);
  // Never the same label twice, and never 0.25k for 250.
  assert.deepEqual(tickTexts([0, 250, 500, 750, 1000, 1250], '\u00a3'), ['\u00a30', '\u00a3250', '\u00a3500', '\u00a3750', '\u00a31,000', '\u00a31,250']);
  assert.deepEqual(tickTexts([7500, 7550, 7600], '\u00a3'), ['\u00a37,500', '\u00a37,550', '\u00a37,600']);
  assert.deepEqual(tickTexts([1000000, 1250000, 1500000], '\u20b9'), ['\u20b91m', '\u20b91.25m', '\u20b91.5m']);
  assert.deepEqual(tickTexts([0, 0.5, 1]), ['0', '0.5', '1']);
  // Gold's unit follows the number, written out: "1.5k g" would read as a kilogram and a half (0.58).
  assert.deepEqual(tickTexts([-1500, 0, 1500, 1250000.5], '', '\u00a0g'), ['\u22121,500\u00a0g', '0\u00a0g', '1,500\u00a0g', '1,250,000.5\u00a0g']);
  assert.deepEqual([tickText(1500, '\u00a3'), tickText(950), tickText(2e9, '$'), tickText(0, '\u00a3')], ['\u00a31.5k', '950', '$2bn', '\u00a30']);
  for (const ticks of [[0, 20, 40, 60], [8000, 8200, 8400], [-1000, 0, 1000, 2000, 3000], [0, 2500, 5000, 7500, 10000]]) assert.equal(new Set(tickTexts(ticks, '\u00a3')).size, ticks.length);
});

test('textWidth and clipText: a label too long for its place is cut with an ellipsis, never to nothing', async () => {
  const { textWidth, clipText } = await load('app/core/charts-scale.js');
  assert.ok(textWidth('Groceries', 14) > textWidth('Rent', 14) && textWidth('', 14) === 0 && textWidth(null) === 0);
  assert.equal(clipText('Rent', 200, 14), 'Rent');
  const cut = clipText('Entertainment and going out', 80, 14);
  assert.ok(cut.endsWith('\u2026') && cut.length < 12 && cut.length >= 2 && textWidth(cut, 14) <= 80 + 14);
  assert.equal(clipText('Abcdef', 1, 14), 'A\u2026');
});

test('linePath and areaPath: a point with no figure breaks the line, and each stretch is closed down to the base on its own', async () => {
  const { linePath, areaPath } = await load('app/core/charts-scale.js');
  const points = [{ x: 0, y: 10 }, { x: 10, y: 5.126 }, null, { x: 30, y: 8 }, { x: 40, y: null }, { x: 50, y: 2 }];
  assert.equal(linePath(points), 'M0 10L10 5.13M30 8M50 2');
  assert.equal(areaPath(points, 20), 'M0 20L0 10L10 5.13L10 20ZM30 20L30 8L30 20ZM50 20L50 2L50 20Z');
  assert.deepEqual([linePath([]), areaPath([], 5), linePath([null])], ['', '', '']);
});

test('pieAngles, polar and arcPath: shares of a ring from twelve o\u2019clock, clockwise; nothing gets no room; a whole ring is still a ring', async () => {
  const { pieAngles, polar, arcPath } = await load('app/core/charts-scale.js');
  const angles = pieAngles([3, 1, 0, -2, null]);
  near(angles[0].share, 0.75); near(angles[0].from, 0); near(angles[0].to, Math.PI * 1.5); near(angles[1].to, Math.PI * 2);
  assert.deepEqual([angles[2].share, angles[3].share, angles[4].share], [0, 0, 0]);
  // A gap between slices comes off every slice alike; one slice alone has no gap.
  const gapped = pieAngles([1, 1], 0.1);
  near(gapped[0].to - gapped[0].from, Math.PI - 0.1); near(gapped[1].from, Math.PI); near(gapped[1].to, Math.PI * 2 - 0.1);
  near(pieAngles([5], 0.1)[0].to, Math.PI * 2);
  assert.deepEqual(pieAngles([0, 0]).map(angle => angle.share), [0, 0]);
  const top = polar(100, 100, 50, 0), right = polar(100, 100, 50, Math.PI / 2);
  near(top.x, 100); near(top.y, 50); near(right.x, 150); near(right.y, 100);
  const quarter = arcPath(100, 100, 50, 30, 0, Math.PI / 2);
  assert.equal(quarter, 'M100 50A50 50 0 0 1 150 100L130 100A30 30 0 0 0 100 70Z');
  assert.ok(arcPath(100, 100, 50, 30, 0, Math.PI * 1.5).includes('A50 50 0 1 1'));
  const whole = arcPath(100, 100, 50, 30, 0, Math.PI * 2);
  assert.equal(count(whole, 'Z'), 2);
  assert.equal(/NaN|undefined/.test(whole + quarter), false);
});

const ITEMS = [
  { key: 'rent', label: 'Rent & <home>', value: 1200, text: '\u00a31,200', note: '60%', slot: 0, drill: 'cat/rent', tip: tip('Rent & <home>', [['Spent', '\u00a31,200', 0], ['Share', '60%']], 'Select to open.') },
  { key: 'food', label: 'Food', value: 600, text: '\u00a3600', note: '30%', slot: 1, drill: '', tip: tip('Food', [['Spent', '\u00a3600', 1]]) },
  { key: 'rest', label: '3 smaller categories', value: 200, text: '\u00a3200', note: '', slot: 5, drill: '', tip: tip('3 smaller categories') },
];

test('a mark says what it is in words, is reached by the keyboard, and carries what a press opens', async () => {
  const { markAttrs, tipWords, slotOf, patternOf, SLOTS } = await load('app/core/charts-bars.js');
  assert.equal(tipWords(ITEMS[0].tip), 'Rent &amp; <home>: Spent \u00a31,200, Share 60%. Select to open.'.replace('&amp;', '&'));
  assert.deepEqual([tipWords(tip('Food')), tipWords(null), tipWords(tip('A', [['B', 'c']]))], ['Food.', '', 'A: B c.']);
  const first = markAttrs(ITEMS[0], 0);
  assert.equal(first, ' class="ch-mark ch-s0 drill" data-mark="rent" data-drill="cat/rent" tabindex="0" role="button" aria-label="Rent &amp; &lt;home&gt;: Spent \u00a31,200, Share 60%. Select to open."');
  // One Tab stop per chart: the first mark, or the one chosen.
  assert.ok(markAttrs(ITEMS[1], 1).includes('tabindex="-1" role="img"'));
  assert.ok(markAttrs(ITEMS[1], 1, { selected: 'food' }).includes('class="ch-mark ch-s1 sel"') && markAttrs(ITEMS[1], 1, { selected: 'food' }).includes('tabindex="0"'));
  assert.ok(markAttrs(ITEMS[0], 0, { selected: 'food' }).includes('tabindex="-1"'));
  assert.ok(markAttrs(ITEMS[2], 2, { first: 2, extra: 'gap' }).includes('class="ch-mark ch-s5 gap"'));
  // Six places; anything else is the first. Three of them carry a pattern, so colour is never the only sign.
  assert.deepEqual([SLOTS, slotOf(5), slotOf(6), slotOf(-1), slotOf('2'), slotOf(undefined)], [6, 5, 0, 0, 0, 0]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(patternOf), ['', 'hatch', '', '', 'dots', 'lines']);
});

test('hbarChart: one row a bar, lengths in proportion, the server\u2019s words beside it, and nothing a person typed unescaped', async () => {
  const { hbarChart } = await load('app/core/charts-bars.js');
  const svg = hbarChart({ kind: 'hbar', label: 'Spending by <category>', diverging: false, items: ITEMS }, { width: 800 });
  assert.ok(svg.startsWith('<svg class="ch ch-hbar" width="800" height="220" viewBox="0 0 800 220" role="group" aria-label="Spending by &lt;category&gt;" focusable="false">'));
  assert.equal(count(svg, '<g class="ch-mark'), 3);
  assert.equal(svg.includes('<home>'), false);
  assert.ok(svg.includes('>Rent &amp; &lt;home&gt;</text>') && svg.includes('\u00a31,200<tspan class="ch-note" dx="8">60%</tspan>'));
  const bars = [...svg.matchAll(/<rect class="ch-bar" x="([\d.]+)" y="[\d.]+" width="([\d.]+)"/g)].map(match => [Number(match[1]), Number(match[2])]);
  assert.equal(bars.length, 3);
  near(bars[1][1] / bars[0][1], 0.5, 0.005); near(bars[2][1] / bars[0][1], 1 / 6, 0.005);
  assert.ok(bars.every(bar => bar[0] === bars[0][0]), 'every bar starts at the same place');
  // The patterned places are hatched and lined over their colour; the first is plain.
  assert.deepEqual([count(svg, 'class="ch-pat" fill="url(#ch-p-hatch)"'), count(svg, 'class="ch-pat" fill="url(#ch-p-lines)"'), count(svg, 'class="ch-pat"')], [1, 1, 2]);
  assert.ok(svg.includes('<pattern id="ch-p-hatch"') && svg.includes('<pattern id="ch-p-dots"') && svg.includes('<pattern id="ch-p-lines"'));
  // More rows than fit make it taller, never squeezed; a chosen mark is marked and the chart says one is.
  const many = hbarChart({ items: Array.from({ length: 12 }, (_, i) => ({ ...ITEMS[1], key: 'k' + i })) }, { width: 800, selected: 'k3' });
  assert.ok(Number(many.match(/height="(\d+)"/)[1]) >= 12 * 34);
  assert.ok(many.includes('class="ch ch-hbar has-sel"') && count(many, ' sel"') === 1);
  // Narrow: the name and the figure sit over the bar, which takes the whole width.
  const narrow = hbarChart({ items: ITEMS }, { width: 300 });
  assert.equal(Number(narrow.match(/height="(\d+)"/)[1]), 220);
  assert.ok(narrow.includes('<rect class="ch-track" x="0" y="36" width="300" height="12"'));
  assert.equal(/NaN|undefined|Infinity/.test(svg + many + narrow + hbarChart({ items: [] }, { width: 300 }) + hbarChart({ items: [{ ...ITEMS[0], value: 0 }] }, { width: 300 })), false);
});

test('hbarChart, diverging: what rose runs right and what fell runs left of one line at nothing', async () => {
  const { hbarChart } = await load('app/core/charts-bars.js');
  const svg = hbarChart({ diverging: true, items: [{ ...ITEMS[0], value: 300 }, { ...ITEMS[1], value: -150 }] }, { width: 800 });
  const zero = Number(svg.match(/<line class="ch-zero" x1="([\d.]+)"/)[1]);
  const bars = [...svg.matchAll(/<rect class="ch-bar" x="([\d.]+)" y="[\d.]+" width="([\d.]+)"/g)].map(match => [Number(match[1]), Number(match[2])]);
  near(bars[0][0], zero, 0.02); near(bars[1][0] + bars[1][1], zero, 0.02); near(bars[1][1] / bars[0][1], 0.5, 0.005);
  assert.ok(svg.includes('class="ch ch-hbar ch-div"'));
  // Nothing below nothing: no line is drawn.
  assert.equal(hbarChart({ diverging: true, items: [ITEMS[0]] }, { width: 800 }).includes('ch-zero'), false);
});

test('donutChart and its legend: slices by share, the whole in the middle, small slices unlabelled on the ring but named beside it', async () => {
  const { donutChart, donutLegend } = await load('app/core/charts-bars.js');
  const chart = { kind: 'donut', label: 'Essential or not', center: { label: 'Spent', text: '\u00a32,000' }, slices: [
    { ...ITEMS[0], note: '60%' }, { ...ITEMS[1], note: '37%', value: 740 }, { ...ITEMS[2], value: 60, note: '3%' }, { ...ITEMS[2], key: 'none', value: 0, note: '0%' }] };
  const svg = donutChart(chart, { width: 300, height: 280 });
  assert.ok(svg.startsWith('<svg class="ch ch-donut" width="300" height="280"'));
  assert.equal(count(svg, '<g class="ch-mark'), 3, 'a slice of nothing is not drawn');
  assert.deepEqual([...svg.matchAll(/<text class="ch-on"[^>]*>([^<]+)</g)].map(match => match[1]), ['60%', '37%']);
  assert.ok(svg.includes('<text class="ch-mid-l" x="150" y="128" text-anchor="middle">Spent</text><text class="ch-mid-t" x="150" y="156" text-anchor="middle">\u00a32,000</text>'));
  assert.equal(count(svg, 'tabindex="0"'), 1);
  // The ring fits the smaller side.
  assert.ok(svg.includes('A134 134 '));
  assert.ok(donutChart(chart, { width: 200, height: 280 }).includes('A94 94 '));
  const legend = donutLegend(chart, { selected: 'food' });
  assert.ok(legend.startsWith('<ul class="ch-keys" aria-hidden="true"><li class="ch-key drill" data-key="rent"><i class="ch-sw ch-s0"></i><span class="ch-key-l">Rent &amp; &lt;home&gt;</span><b>\u00a31,200</b><small>60%</small></li>'));
  assert.ok(legend.includes('<li class="ch-key sel" data-key="food">'));
  assert.equal(count(legend, '<li'), 3);
  // No middle is fine, and a single slice is a whole ring.
  const one = donutChart({ slices: [ITEMS[0]], center: null }, { width: 300 });
  assert.equal(one.includes('ch-mid'), false);
  assert.equal(/NaN|undefined/.test(svg + one + donutChart({ slices: [] }, { width: 300 })), false);
});

const XY = {
  kind: 'xy', label: 'Income and spending, month by month',
  series: [{ key: 'income', label: 'Income', slot: 0, type: 'bar' }, { key: 'spending', label: 'Spending', slot: 1, type: 'bar' }, { key: 'left', label: 'Left over', slot: 3, type: 'line' }],
  buckets: [
    { key: '2026-09', label: 'Sep', sub: '2026', values: [2000, 316, 1684], texts: ['\u00a32,000', '\u00a3316', '\u00a31,684'], drill: 'flow/2026-09', tip: tip('September 2026', [['Income', '\u00a32,000', 0]]) },
    { key: '2026-10', label: 'Oct', sub: '', values: [2000, 2886.5, -886.5], texts: ['\u00a32,000', '\u00a32,887', '\u2212\u00a3887'], drill: 'flow/2026-10', tip: tip('October 2026') },
    { key: '2026-11', label: 'Nov', sub: '', gap: true, gap_text: 'No figures', values: [null, null, null], texts: ['', '', ''], drill: '', tip: tip('November 2026: no figures') },
    { key: '2026-12', label: 'Dec', sub: '', values: [2100, 0, null], texts: ['\u00a32,100', '\u00a30', ''], drill: '', tip: tip('December 2026') },
  ],
};

test('xyLayout: the axis holds every value (and nothing, under columns), a bucket is a band, and labels are written only where they fit', async () => {
  const { xyLayout } = await load('app/core/charts-xy.js');
  const L = xyLayout(XY, { width: 900, height: 380, prefix: '\u00a3' });
  assert.deepEqual([L.bars, L.lines], [[0, 1], [2]]);
  assert.ok(L.axis.min <= -886.5 && L.axis.max >= 2886.5 && L.axis.ticks.includes(0));
  assert.deepEqual(L.labels[0].slice(0, 2), '\u2212\u00a3');
  assert.ok(L.left > 30 && L.left < 80, 'room for the axis labels and no more');
  near(L.y(L.axis.max), L.top); near(L.y(L.axis.min), 380 - L.bottom); near(L.base, L.y(0));
  assert.ok(L.barWidth > 3 && L.barWidth <= 64 && L.group <= L.x.width + 0.01);
  assert.deepEqual([L.every, L.direct], [1, true]);
  // On a phone the figures over the columns go (the tooltip and the table have them), and every name still fits.
  const small = xyLayout(XY, { width: 300, height: 260, prefix: '\u00a3' });
  assert.deepEqual([small.direct, small.every], [false, 1]);
  assert.ok(small.axis.ticks.length <= L.axis.ticks.length);
  // Thirty days in 300px: every name cannot be written.
  const days = xyLayout({ series: [XY.series[0]], buckets: Array.from({ length: 30 }, (_, i) => ({ key: 'd' + i, label: String(i + 1), sub: '', values: [i], texts: [''], drill: '', tip: tip('d') })) }, { width: 300 });
  assert.ok(days.every > 1 && days.barWidth >= 3);
  // Lines alone hug their values.
  const line = xyLayout({ series: [{ key: 'net', label: 'Net worth', slot: 0, type: 'area' }], buckets: [8120, 8960, 8400].map((value, i) => ({ key: 'm' + i, label: 'M', sub: '', values: [value], texts: ['x'], drill: '', tip: tip('m') })) }, { width: 900 });
  assert.ok(line.axis.min >= 8000 && line.axis.max <= 9000 && line.bars.length === 0 && line.direct === true);
});

test('xyChart: columns from nothing, a line through them that breaks at a gap, a gap that says so, one mark per bucket', async () => {
  const { xyChart, xyLayout } = await load('app/core/charts-xy.js');
  const svg = xyChart(XY, { width: 900, height: 380, prefix: '\u00a3', selected: '2026-10' });
  const L = xyLayout(XY, { width: 900, height: 380, prefix: '\u00a3' });
  assert.ok(svg.startsWith('<svg class="ch ch-xy has-sel" width="900" height="380"'));
  assert.equal(count(svg, '<g class="ch-mark'), 4);
  assert.ok(svg.includes('class="ch-mark ch-s0 sel drill" data-mark="2026-10" data-drill="flow/2026-10" tabindex="0" role="button"'));
  assert.ok(svg.includes('class="ch-mark ch-s0 gap" data-mark="2026-11"') && svg.includes('>No figures</text>'));
  // Six columns: two in each of three months; the month with no figures has none.
  const bars = [...svg.matchAll(/<rect class="ch-bar ch-s(\d)" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map(match => match.slice(1).map(Number));
  assert.equal(bars.length, 6);
  // September's income: from the line at nothing up to 2,000.
  near(bars[0][2], L.y(2000), 0.02); near(bars[0][2] + bars[0][4], L.base, 0.02);
  near(bars[1][4] / bars[0][4], 316 / 2000, 0.01);
  assert.equal(bars.at(-1)[4], 0, 'nothing spent is no column');
  assert.equal(count(svg, 'class="ch-pat" fill="url(#ch-p-hatch)"'), 3);
  // The line: two points, then a break (no figure in November, none in December).
  const d = svg.match(/<path class="ch-line ch-s3" d="([^"]+)"/)[1];
  assert.deepEqual([count(d, 'M'), count(d, 'L')], [1, 1]);
  assert.deepEqual([count(svg, '<circle class="ch-dot ch-s3'), count(svg, '<circle class="ch-dot ch-s3 sel"')], [2, 1]);
  // (0.88) The line is over the columns, with an edge of its own, and the points and the figures are over the line.
  const over = svg.indexOf('<g class="ch-over">');
  assert.ok(over > svg.lastIndexOf('class="ch-bar') && svg.indexOf('class="ch-edge"') > over && svg.indexOf('class="ch-line') > svg.indexOf('class="ch-edge"'));
  assert.ok(svg.indexOf('class="ch-dot') > svg.indexOf('class="ch-line') && svg.indexOf('class="ch-dl"') > svg.indexOf('class="ch-line'));
  assert.equal(count(svg, 'class="ch-zero"'), 1);
  assert.ok(svg.includes('>Sep</text><text class="ch-x2"') && svg.includes('>2026</text>'));
  // The server's own words over the columns, where there is room; none on a phone.
  assert.ok(svg.includes('>\u00a32,887</text>') && svg.includes('>\u00a32,000</text>'));
  const phone = xyChart(XY, { width: 300, height: 260, prefix: '\u00a3' });
  assert.equal(phone.includes('class="ch-dl"'), false);
  assert.ok(phone.includes('class="ch ch-xy"') && count(phone, 'tabindex="0"') === 1);
  assert.equal(/NaN|undefined|Infinity/.test(svg + phone + xyChart({ series: [], buckets: [] }, { width: 300 }) + xyChart({ series: XY.series, buckets: [XY.buckets[2]] }, { width: 300 })), false);
});

test('xyChart, an area: the line with the space under it filled, and each figure written clear of the line', async () => {
  const { xyChart } = await load('app/core/charts-xy.js');
  const chart = { series: [{ key: 'net', label: 'Net worth', slot: 0, type: 'area' }], buckets: [[8120, '\u00a38,120'], [7900, '\u00a37,900'], [8960, '\u00a38,960']].map(([value, text], i) => ({ key: 'm' + i, label: 'M' + i, sub: '', values: [value], texts: [text], drill: '', tip: tip('m') })) };
  const svg = xyChart(chart, { width: 900, height: 380 });
  assert.equal(count(svg, '<path class="ch-area ch-s0"'), 1);
  assert.ok(svg.match(/<path class="ch-area ch-s0" d="([^"]+)"/)[1].endsWith('Z'));
  assert.equal(count(svg, 'class="ch-bar'), 0);
  const points = [...svg.matchAll(/<circle class="ch-dot ch-s0" cx="[\d.]+" cy="([\d.]+)" r="4.5"\/><text class="ch-dl" x="[\d.]+" y="([\d.]+)"/g)].map(match => [Number(match[1]), Number(match[2])]);
  assert.equal(points.length, 3);
  // A peak's figure is over its point; the dip's is under it.
  assert.ok(points[0][1] < points[0][0] && points[2][1] < points[2][0] && points[1][1] > points[1][0]);
});

test('seriesLegend: a block for columns and a stroke for a line; none for a chart of one thing', async () => {
  const { seriesLegend } = await load('app/core/charts-bars.js');
  assert.equal(seriesLegend(XY, 'What the colours mean'),
    '<ul class="ch-series" aria-label="What the colours mean"><li><i class="ch-sw ch-s0"></i>Income</li><li><i class="ch-sw ch-s1"></i>Spending</li><li><i class="ch-sw ch-s3 line"></i>Left over</li></ul>');
  assert.deepEqual([seriesLegend({ series: [XY.series[0]] }), seriesLegend({ items: [] })], ['', '']);
});

test('the tooltip: the server\u2019s words, escaped; placed over its mark, under it when there is no room, never outside the chart', async () => {
  const { tipHtml, placeTip, stepMark } = await load('app/core/charts-tip.js');
  assert.equal(tipHtml(tip('Tesco <b>', [['Spent', '\u00a312', 1], ['Share', '4%']], 'Select to open.')),
    '<div class="ch-tip-t">Tesco &lt;b&gt;</div><div class="ch-tip-r"><i class="ch-sw ch-s1"></i><span>Spent</span><b>\u00a312</b></div><div class="ch-tip-r"><i></i><span>Share</span><b>4%</b></div><div class="ch-tip-h">Select to open.</div>');
  assert.deepEqual([tipHtml(null), tipHtml(tip('A'))], ['', '<div class="ch-tip-t">A</div>']);
  const size = { width: 200, height: 80 }, bounds = { width: 600, height: 400 };
  assert.deepEqual(placeTip(size, { x: 300, y: 200 }, bounds), { left: 200, top: 110 });
  assert.deepEqual(placeTip(size, { x: 20, y: 200 }, bounds), { left: 0, top: 110 }, 'kept inside on the left');
  assert.deepEqual(placeTip(size, { x: 590, y: 200 }, bounds), { left: 400, top: 110 }, 'and on the right');
  assert.deepEqual(placeTip(size, { x: 300, y: 40, height: 30 }, bounds), { left: 200, top: 80 }, 'under the mark when there is no room over it');
  assert.deepEqual(placeTip(size, { x: 300, y: 40, height: 380 }, bounds), { left: 200, top: 320 }, 'and never below the chart');
  // The keyboard: arrows step and stop at the ends, Home and End jump, anything else is not for the chart.
  assert.deepEqual(['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End', 'a', 'Tab'].map(key => stepMark(key, 2, 5)), [3, 3, 1, 1, 0, 4, null, null]);
  assert.deepEqual([stepMark('ArrowRight', 4, 5), stepMark('ArrowLeft', 0, 5), stepMark('ArrowRight', 0, 0)], [4, 0, null]);
});

test('the chart files keep to the rules: no library, no network, no colour of their own, under 500 lines, and the page loads them', () => {
  const files = ['app/core/charts-scale.js', 'app/core/charts-bars.js', 'app/core/charts-xy.js', 'app/core/charts-tip.js', 'app/sections/insights-table.js', 'app/sections/insights.js'];
  const page = read('app/index.html');
  for (const file of files) {
    const source = read(file);
    assert.ok(source.split('\n').length <= 500, file);
    assert.equal(/https?:\/\/|fetch\(|XMLHttpRequest|import\(/.test(source), false, file + ' reaches outside');
    assert.equal(/#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/.test(source.replace(/url\(#ch-p-/g, '').replace(/'#\w+[ '\]]/g, '')), false, file + ' has a colour of its own');
    assert.equal(/getElementById/.test(source), false, file);
    for (const [, from] of source.matchAll(/^import .* from '([^']+)';$/gm)) assert.ok(from.startsWith('./') || from.startsWith('../'), file + ' imports ' + from);
    assert.ok(page.includes(`'${file.replace('app/', '')}'`), file + ' is not in the page\u2019s list');
  }
  // Only the tooltip file touches the page; the drawings are strings.
  for (const file of files.slice(0, 3)) assert.equal(/document\.|window\.|addEventListener|innerHTML/.test(read(file)), false, file);
  // Each palette place is a token with a colour to write on it, in the stylesheet the page links and the worker keeps.
  const css = read('app/style/ledger-insights.css');
  const tokens = read('_shared/style-tokens.css');
  for (const [slot, token] of [[0, 'teal'], [1, 'invest'], [2, 'slate'], [3, 'ink'], [4, 'spend'], [5, 'muted']]) {
    assert.ok(css.includes(`.ch-s${slot}{--c:var(--${token});`), 'place ' + slot);
    assert.match(tokens, new RegExp(`--${token}:\\s+#[0-9A-Fa-f]{6}`));
  }
  assert.equal(/#[0-9a-fA-F]{3,8}\b|rgb\(|font-size:\s*\d|font:[^;]*\d+px/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), false, 'the stylesheet uses tokens only');
  assert.ok(css.includes('@media(prefers-reduced-motion:reduce)') && css.split('\n').length <= 500);
  assert.equal(count(page, 'style/ledger-insights.css'), 2, 'linked, and in the list the worker keeps');
});
