// Charts (0.45): ranked horizontal bars and the donut, as SVG text, with the
// pieces every chart shares (a mark's attributes, the fill patterns, the
// legend). Pure: given the chart the server sent and a size, each returns a
// string; nothing here touches the page (core/charts-tip.js does).
//
// A "mark" is one thing of a chart that can be pointed at: a bar, a slice, a
// column. It is a <g class="ch-mark"> that says what it is in words
// (aria-label), can take the keyboard, and carries data-mark (its key) and
// data-drill (the node a click opens, '' for none). Colour is never the only
// sign: a mark is named beside it or in the legend, and every second place of
// the palette is also hatched or dotted.
import { esc } from './utils.js';
import { ICONS, hasIcon } from '../../_shared/icons.js';
import { extent, linearScale, textWidth, clipText, pieAngles, polar, arcPath } from './charts-scale.js';

// The palette places that carry a pattern over their colour.
const PATTERN = { 1: 'hatch', 4: 'dots', 5: 'lines' };
export const SLOTS = 6;
export const slotOf = value => (Number.isInteger(value) && value >= 0 && value < SLOTS ? value : 0);
export const patternOf = slot => PATTERN[slotOf(slot)] ?? '';

// The patterns, once per chart. They are drawn in the card's own colour over
// the bar's, so they show in both themes.
export const PATTERN_DEFS = '<defs>'
  + '<pattern id="ch-p-hatch" class="ch-pat-d" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V6"/></pattern>'
  + '<pattern id="ch-p-dots" class="ch-pat-d" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1.1"/></pattern>'
  + '<pattern id="ch-p-lines" class="ch-pat-d" width="6" height="5" patternUnits="userSpaceOnUse"><path d="M0 2.5H6"/></pattern>'
  + '</defs>';

const _n = value => Number(Number(value).toFixed(2));

// What a mark says, in one sentence: "September 2026: Income £2,000, Spending
// £316. Select to see what the spending was."
export function tipWords(tip) {
  if (tip === null || typeof tip !== 'object') return '';
  const rows = (Array.isArray(tip.rows) ? tip.rows : []).map(row => `${row.label} ${row.text}`).join(', ');
  const hint = typeof tip.hint === 'string' && tip.hint !== '' ? ` ${tip.hint}` : '';
  return `${tip.title ?? ''}${rows === '' ? '' : `: ${rows}`}.${hint}`.trim();
}

// The attributes of a mark. One mark of a chart is a Tab stop (the selected
// one, else the first); the arrow keys move between the rest.
export function markAttrs(item, index, { selected = '', first = 0, extra = '' } = {}) {
  const drill = typeof item.drill === 'string' ? item.drill : '';
  const stop = selected === '' ? index === first : item.key === selected;
  return ` class="ch-mark ch-s${slotOf(item.slot)}${item.key === selected ? ' sel' : ''}${drill === '' ? '' : ' drill'}${extra === '' ? '' : ' ' + extra}" data-mark="${esc(item.key)}" data-drill="${esc(drill)}"`
    + ` tabindex="${stop ? 0 : -1}" role="${drill === '' ? 'img' : 'button'}" aria-label="${esc(tipWords(item.tip))}"`;
}

// The pattern laid over a filled shape, when its place has one. `shape` is
// the shape's own tag without its class and closing ('<rect x=… ').
const _pattern = (slot, shape) => (patternOf(slot) === '' ? '' : `${shape} class="ch-pat" fill="url(#ch-p-${patternOf(slot)})"/>`);

const _svg = (width, height, className, label, inner) =>
  `<svg class="ch ${className}" width="${_n(width)}" height="${_n(height)}" viewBox="0 0 ${_n(width)} ${_n(height)}" role="group" aria-label="${esc(label)}" focusable="false">${PATTERN_DEFS}${inner}</svg>`;
export const svgShell = _svg;

// ── Ranked horizontal bars ────────────────────────────────────────────────────

const HBAR_WIDE = 520;
// The icon of what a bar is of (0.68), before its name, and the room it takes.
const HBAR_ICON = 16, HBAR_ICON_ROOM = 24;
const _barIcon = (item, middle) => (hasIcon(item.icon) ? `<svg class="ic ch-ico" x="0" y="${_n(middle - HBAR_ICON / 2)}" width="${HBAR_ICON}" height="${HBAR_ICON}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[item.icon]}</svg>` : '');

// One bar per item, in the order sent. From 520px wide a row is name, bar,
// figure; narrower, the name and figure sit on a line above the bar, so a
// long name is never cut to nothing. With `diverging` the bars grow both ways
// from a line at nothing. The chart is as tall as its rows need, and never
// shorter than `minHeight`.
export function hbarChart(chart, { width, selected = '', minHeight = 220 } = {}) {
  const items = Array.isArray(chart.items) ? chart.items : [];
  const wide = width >= HBAR_WIDE;
  const range = extent(items.map(item => item.value));
  const low = Math.min(0, range.min), high = Math.max(0, range.max, low === 0 && range.max === 0 ? 1 : 0);
  const pad = 8;
  const room = items.some(item => hasIcon(item.icon)) ? HBAR_ICON_ROOM : 0;
  const valueOf = item => textWidth(item.text, 14) + (item.note === '' || item.note === undefined ? 0 : textWidth(item.note, 12) + 10);
  const valueWidth = Math.ceil(Math.max(0, ...items.map(valueOf))) + 4;
  const labelWidth = wide ? Math.min(Math.max(64, Math.ceil(Math.max(0, ...items.map(item => textWidth(item.label, 14)))) + 4 + room), Math.min(260, width * 0.3)) : 0;
  // A row is a finger tall (44px) at the least: it is what is pressed.
  const rowHeight = wide ? Math.max(44, Math.min(52, Math.floor((minHeight - pad * 2) / Math.max(1, items.length)))) : 52;
  const barHeight = wide ? Math.min(20, rowHeight - 14) : 12;
  const from = wide ? labelWidth + 14 : 0, to = wide ? Math.max(from + 40, width - valueWidth - 14) : width;
  const x = linearScale(low, high, from, to);
  const zero = x(0);
  const height = Math.max(minHeight, pad * 2 + rowHeight * items.length);
  const rows = items.map((item, i) => {
    const top = pad + rowHeight * i;
    const end = x(item.value);
    const left = Math.min(zero, end), length = Math.max(item.value === 0 ? 0 : 2, Math.abs(end - zero));
    const barTop = wide ? top + (rowHeight - barHeight) / 2 : top + 28;
    const bar = `x="${_n(left)}" y="${_n(barTop)}" width="${_n(length)}" height="${barHeight}" rx="3"`;
    const middle = wide ? top + rowHeight / 2 : top + 16;
    const note = item.note === '' || item.note === undefined ? '' : `<tspan class="ch-note" dx="8">${esc(item.note)}</tspan>`;
    const label = clipText(item.label, (wide ? labelWidth : Math.max(40, width - valueWidth - 12)) - room, 14);
    return `<g${markAttrs(item, i, { selected })}>`
      + `<rect class="ch-hit" x="0" y="${_n(top)}" width="${_n(width)}" height="${rowHeight}" rx="6"/>`
      + `<rect class="ch-track" x="${_n(from)}" y="${_n(barTop)}" width="${_n(to - from)}" height="${barHeight}" rx="3"/>`
      + `<rect class="ch-bar" ${bar}/>${_pattern(item.slot, `<rect ${bar}`)}`
      + _barIcon(item, middle)
      + `<text class="ch-lab" x="${room}" y="${_n(middle)}" dy=".35em">${esc(label)}</text>`
      + `<text class="ch-val" x="${_n(width)}" y="${_n(middle)}" dy=".35em" text-anchor="end">${esc(item.text)}${note}</text></g>`;
  }).join('');
  const axis = chart.diverging === true && low < 0 ? `<line class="ch-zero" x1="${_n(zero)}" x2="${_n(zero)}" y1="${pad}" y2="${_n(pad + rowHeight * items.length)}"/>` : '';
  return _svg(width, height, `ch-hbar${selected === '' ? '' : ' has-sel'}${chart.diverging === true ? ' ch-div' : ''}`, chart.label ?? '', rows + axis);
}

// ── Donut ─────────────────────────────────────────────────────────────────────

// A slice smaller than this share of the ring is not labelled on the ring.
const SLICE_LABEL_SHARE = 0.07;
// The least of the ring (in radians) a slice is reached by: 44px across on the smallest ring drawn.
const SLICE_REACH = 0.5;

// Parts of a whole as a ring, the first slice from twelve o'clock, clockwise.
// The middle says the whole (chart.center); a slice big enough carries its
// share. The names are in the legend beside it (donutLegend).
export function donutChart(chart, { width, height = 260, selected = '' } = {}) {
  const slices = Array.isArray(chart.slices) ? chart.slices : [];
  const size = Math.max(120, Math.min(width, height));
  const cx = width / 2, cy = height / 2, outer = size / 2 - 6, inner = outer * 0.62;
  const angles = pieAngles(slices.map(slice => slice.value), 0.03);
  const marks = slices.map((slice, i) => {
    const angle = angles[i];
    if (angle.share === 0) return '';
    const d = arcPath(cx, cy, outer, inner, angle.from, angle.to);
    const at = polar(cx, cy, (outer + inner) / 2, angle.mid);
    const share = angle.share >= SLICE_LABEL_SHARE && typeof slice.note === 'string' && slice.note !== ''
      ? `<text class="ch-on" x="${_n(at.x)}" y="${_n(at.y)}" text-anchor="middle" dominant-baseline="central">${esc(slice.note)}</text>` : '';
    // A sliver is still a target: under SLICE_REACH of the ring it is reached through a clear piece of ring that wide, centred on it (0.54).
    const reach = angle.to - angle.from >= SLICE_REACH ? '' : `<path class="ch-reach" fill="transparent" d="${arcPath(cx, cy, outer, inner, angle.mid - SLICE_REACH / 2, angle.mid + SLICE_REACH / 2)}"/>`;
    return `<g${markAttrs(slice, i, { selected, first: angles.findIndex(one => one.share > 0) })}>${reach}<path class="ch-bar" d="${d}"/>${_pattern(slice.slot, `<path d="${d}"`)}${share}</g>`;
  }).join('');
  const center = chart.center !== null && typeof chart.center === 'object'
    ? `<text class="ch-mid-l" x="${_n(cx)}" y="${_n(cy - 12)}" text-anchor="middle">${esc(clipText(chart.center.label, inner * 1.7, 13))}</text>`
      + `<text class="ch-mid-t" x="${_n(cx)}" y="${_n(cy + 16)}" text-anchor="middle">${esc(chart.center.text)}</text>` : '';
  return _svg(width, height, `ch-donut${selected === '' ? '' : ' has-sel'}`, chart.label ?? '', marks + center);
}

// The names of a donut's slices, beside it: swatch, name, figure, share. It
// repeats the table for the eye, so a screen reader is not told it twice;
// a tap on a line is a tap on its slice.
export function donutLegend(chart, { selected = '' } = {}) {
  const slices = (Array.isArray(chart.slices) ? chart.slices : []).filter(slice => slice.value > 0);
  return `<ul class="ch-keys" aria-hidden="true">${slices.map(slice =>
    `<li class="ch-key${slice.key === selected ? ' sel' : ''}${slice.drill === '' ? '' : ' drill'}" data-key="${esc(slice.key)}"><i class="ch-sw ch-s${slotOf(slice.slot)}"></i>`
    + `<span class="ch-key-l">${esc(slice.label)}</span><b>${esc(slice.text)}</b><small>${esc(slice.note ?? '')}</small></li>`).join('')}</ul>`;
}

// What the colours of an x-y chart stand for: one entry per series, a block
// for columns and a stroke for a line. Nothing for a single series: the
// chart's own name says what it is.
export function seriesLegend(chart, label = '') {
  const series = Array.isArray(chart.series) ? chart.series : [];
  if (series.length < 2) return '';
  return `<ul class="ch-series"${label === '' ? '' : ` aria-label="${esc(label)}"`}>${series.map(entry =>
    `<li><i class="ch-sw ch-s${slotOf(entry.slot)}${entry.type === 'bar' ? '' : ' line'}"></i>${esc(entry.label)}</li>`).join('')}</ul>`;
}
