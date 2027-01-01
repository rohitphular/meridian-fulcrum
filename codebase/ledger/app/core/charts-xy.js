// Charts (0.45): columns and lines over a period, as SVG text. Pure: given
// the chart the server sent and a size, it returns a string.
//
// `chart.series` is [{ key, label, slot, type }] and `chart.buckets` one
// entry per piece of the period, each with one value per series (null for
// none) and the same values as the server's own text. A series of type `bar`
// is a column in its bucket, side by side with the other columns; `line` is a
// line through the buckets with a point in each; `area` is a line with the
// space under it filled. Columns start from nothing, so the axis holds zero;
// a chart of lines alone hugs its values, since a balance that moves between
// 8,000 and 9,000 drawn from zero is a flat line that says nothing.
//
// One bucket is one mark: pointing anywhere in its column says all its
// figures, whichever series the pointer is nearest.
import { esc } from './utils.js';
import { extent, niceTicks, linearScale, bandScale, tickTexts, textWidth, linePath, areaPath } from './charts-scale.js';
import { markAttrs, patternOf, slotOf, svgShell } from './charts-bars.js';

const _n = value => Number(Number(value).toFixed(2));
const MAX_BAR = 64;

// The layout, worked out apart from the drawing so it can be checked: the
// axis, where each bucket and bar sits, which labels are written.
export function xyLayout(chart, { width, height = 320, prefix = '', suffix = '' } = {}) {
  const series = Array.isArray(chart.series) ? chart.series : [];
  const buckets = Array.isArray(chart.buckets) ? chart.buckets : [];
  const bars = series.map((entry, n) => (entry.type === 'bar' ? n : -1)).filter(n => n !== -1);
  const lines = series.map((entry, n) => (entry.type === 'bar' ? -1 : n)).filter(n => n !== -1);
  const range = extent(buckets.flatMap(bucket => (bucket.gap === true || !Array.isArray(bucket.values) ? [] : bucket.values)));
  // A grid line about every 50px: enough to read a height off, never a ladder.
  const axis = niceTicks(range.min, range.max, { count: Math.max(3, Math.min(8, Math.round((height - 72) / 50))), zero: bars.length > 0 });
  const labels = tickTexts(axis.ticks, prefix, suffix);
  const left = Math.ceil(Math.max(...labels.map(label => textWidth(label, 12)))) + 12;
  const top = 26, bottom = 46, right = 10;
  const y = linearScale(axis.min, axis.max, height - bottom, top);
  const x = bandScale(buckets.length, left, Math.max(left + 20, width - right), 0.3);
  const base = y(Math.min(Math.max(0, axis.min), axis.max));
  const barWidth = bars.length === 0 ? 0 : Math.max(3, Math.min(MAX_BAR, (x.width - (bars.length - 1) * 4) / bars.length));
  const group = barWidth * bars.length + (bars.length - 1) * 4;
  // Every k-th name is written under the axis when they would run into each other.
  const widest = Math.max(0, ...buckets.map(bucket => Math.max(textWidth(bucket.label, 12), textWidth(bucket.sub ?? '', 11))));
  const every = Math.max(1, Math.ceil((widest + 10) / Math.max(1, x.step)));
  // A figure is written over a column or a point only where there is room for it.
  const direct = (bars.length > 0 ? x.step >= 60 * bars.length + 30 && bars.length <= 2 : lines.length === 1 && x.step >= 74);
  return { series, buckets, bars, lines, axis, labels, left, top, bottom, right, y, x, base, barWidth, group, every, direct, width, height };
}

export function xyChart(chart, { width, height = 320, selected = '', prefix = '', suffix = '' } = {}) {
  const L = xyLayout(chart, { width, height, prefix, suffix });
  const { series, buckets, bars, lines, axis, x, y, base } = L;
  const plotBottom = height - L.bottom;

  const grid = axis.ticks.map((tick, i) =>
    `<line class="${tick === 0 ? 'ch-zero' : 'ch-grid'}" x1="${L.left}" x2="${_n(width - L.right)}" y1="${_n(y(tick))}" y2="${_n(y(tick))}"/>`
    + `<text class="ch-tick" x="${L.left - 8}" y="${_n(y(tick))}" text-anchor="end">${esc(L.labels[i])}</text>`).join('');

  // The lines: a break where a bucket has no figure. Under the marks in a chart of lines; over the columns where
  // there are any (a column would hide the line), with an edge that keeps it apart from them.
  const over = bars.length > 0 && lines.length > 0;
  const strokes = lines.map(n => {
    const points = buckets.map((bucket, i) => (bucket.gap === true || bucket.values[n] === null || bucket.values[n] === undefined ? null : { x: x.mid(i), y: y(bucket.values[n]) }));
    const slot = slotOf(series[n].slot);
    return (series[n].type === 'area' ? `<path class="ch-area ch-s${slot}" d="${areaPath(points, base)}"/>` : '')
      + (over ? `<path class="ch-edge" d="${linePath(points)}"/>` : '') + `<path class="ch-line ch-s${slot}" d="${linePath(points)}"/>`;
  }).join('');

  const first = buckets.findIndex(bucket => bucket.gap !== true);
  // What is written and dotted over those lines, in a chart that has columns too.
  const top = [];
  const marks = buckets.map((bucket, i) => {
    const hit = `<rect class="ch-hit" x="${_n(x.mid(i) - x.step / 2 + 1)}" y="${L.top - 14}" width="${_n(Math.max(1, x.step - 2))}" height="${_n(plotBottom - L.top + 14)}" rx="6"/>`;
    if (bucket.gap === true) {
      return `<g${markAttrs(bucket, i, { selected, first, extra: 'gap' })}>${hit}`
        + `<text class="ch-gap" x="${_n(x.mid(i))}" y="${_n((L.top + plotBottom) / 2)}" text-anchor="middle"${textWidth(bucket.gap_text, 12) > x.step - 6 ? ` transform="rotate(-90 ${_n(x.mid(i))} ${_n((L.top + plotBottom) / 2)})"` : ''}>${esc(bucket.gap_text)}</text></g>`;
    }
    const texts = Array.isArray(bucket.texts) ? bucket.texts : [];
    const columns = bars.map((n, at) => {
      const value = bucket.values[n];
      if (value === null || value === undefined) return '';
      const left = x.mid(i) - L.group / 2 + at * (L.barWidth + 4);
      const end = y(value);
      const topY = Math.min(base, end), size = Math.max(value === 0 ? 0 : 2, Math.abs(end - base));
      const shape = `x="${_n(left)}" y="${_n(topY)}" width="${_n(L.barWidth)}" height="${_n(size)}" rx="3"`;
      const slot = slotOf(series[n].slot);
      // (A column of nothing has no figure over it: the gap says it.)
      const label = L.direct && value !== 0 && typeof texts[n] === 'string' && texts[n] !== ''
        ? `<text class="ch-dl" x="${_n(left + L.barWidth / 2)}" y="${_n(value < 0 ? topY + size + 14 : topY - 7)}" text-anchor="middle">${esc(texts[n])}</text>` : '';
      if (over) top.push(label);
      return `<rect class="ch-bar ch-s${slot}" ${shape}/>${patternOf(slot) === '' ? '' : `<rect class="ch-pat" fill="url(#ch-p-${patternOf(slot)})" ${shape}/>`}${over ? '' : label}`;
    }).join('');
    const dots = lines.map(n => {
      const value = bucket.values[n];
      if (value === null || value === undefined) return '';
      // The figure sits over its point, on the clear side of the line where there is one: over a peak (both lines
      // leave downwards), under a trough (both leave upwards, when there is room above the axis). Where the line
      // runs through either place, it is under the point when the point is below its neighbours and over it if not;
      // on a level line it is over the point.
      const near = [buckets[i - 1], buckets[i + 1]].map(other => (other === undefined || other.gap === true ? null : other.values[n])).filter(other => typeof other === 'number');
      const half = Math.min(x.step, textWidth(typeof texts[n] === 'string' ? texts[n] : '', 12) / 2 + 2) / Math.max(1, x.step);
      const reach = near.map(other => (y(other) - y(value)) * half);
      const overHit = reach.some(d => d < -5), underHit = reach.some(d => d > 5), room = y(value) + 24 < plotBottom;
      const dips = room && (overHit !== underHit ? overHit : overHit && value < near.reduce((sum, other) => sum + other, 0) / near.length);
      const label = L.direct && bars.length === 0 && typeof texts[n] === 'string' && texts[n] !== ''
        ? `<text class="ch-dl" x="${_n(x.mid(i))}" y="${_n(y(value) + (dips ? 21 : -12))}" text-anchor="middle">${esc(texts[n])}</text>` : '';
      return `<circle class="ch-dot ch-s${slotOf(series[n].slot)}${over && bucket.key === selected ? ' sel' : ''}" cx="${_n(x.mid(i))}" cy="${_n(y(value))}" r="4.5"/>${label}`;
    }).join('');
    if (over) top.push(dots);
    return `<g${markAttrs(bucket, i, { selected, first })}>${hit}${columns}${over ? '' : dots}</g>`;
  }).join('');

  const names = buckets.map((bucket, i) => (i % L.every !== 0 ? '' :
    `<text class="ch-x" x="${_n(x.mid(i))}" y="${plotBottom + 19}" text-anchor="middle">${esc(bucket.label)}</text>`
    + (bucket.sub === '' || bucket.sub === undefined ? '' : `<text class="ch-x2" x="${_n(x.mid(i))}" y="${plotBottom + 35}" text-anchor="middle">${esc(bucket.sub)}</text>`))).join('');

  return svgShell(width, height, `ch-xy${selected === '' ? '' : ' has-sel'}`, chart.label ?? '', grid + (over ? `${marks}<g class="ch-over">${strokes}${top.join('')}</g>` : strokes + marks) + names);
}
