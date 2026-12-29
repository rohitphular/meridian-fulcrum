// Chart arithmetic (0.45): where things go. Small pure functions, no page,
// no state. A chart is drawn from numbers the server sent (charts-bars.js,
// charts-xy.js); what a figure SAYS is always the server's own text.

// The step between axis ticks for a range of `span` cut into about `count`
// pieces: 1, 2, 2.5 or 5 times a power of ten.
export function niceStep(span, count = 5) {
  if (!(span > 0) || !(count > 0)) return 1;
  const raw = span / count;
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  const part = raw / power;
  const nice = part <= 1 ? 1 : part <= 2 ? 2 : part <= 2.5 ? 2.5 : part <= 5 ? 5 : 10;
  return nice * power;
}

// The smallest and largest of the numbers in `values`; null and NaN are
// skipped. { min: 0, max: 0 } when there are none.
export function extent(values) {
  let min = Infinity, max = -Infinity;
  for (const value of values) {
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min === Infinity ? { min: 0, max: 0 } : { min, max };
}

// An axis that covers min to max with round ticks: { min, max, step, ticks }.
// `zero` keeps nothing in the range (bars grow from it); without it the axis
// hugs the values (a line that never comes near nothing). A flat range gets
// room above and below, so there is always something to draw against.
export function niceTicks(min, max, { count = 5, zero = true } = {}) {
  let low = Math.min(min, max), high = Math.max(min, max);
  if (zero) { low = Math.min(low, 0); high = Math.max(high, 0); }
  if (low === high) {
    const pad = low === 0 ? 1 : Math.abs(low) * 0.1;
    low -= zero && low >= 0 ? 0 : pad;
    high += pad;
  }
  const step = niceStep(high - low, count);
  const start = Math.floor(low / step + 1e-9) * step, end = Math.ceil(high / step - 1e-9) * step;
  const ticks = [];
  // Whole steps, counted, so a tick is never 0.30000000000000004.
  const places = Math.max(0, -Math.floor(Math.log10(step)) + 1);
  for (let n = 0; start + n * step <= end + step * 1e-9; n++) ticks.push(Number((start + n * step).toFixed(places)));
  return { min: ticks[0], max: ticks[ticks.length - 1], step, ticks };
}

// A straight scale: a value between d0 and d1 to a place between r0 and r1.
export function linearScale(d0, d1, r0, r1) {
  const span = d1 - d0;
  return value => (span === 0 ? r0 : r0 + (value - d0) / span * (r1 - r0));
}

// `count` equal bands between r0 and r1 with a gap between them (`padding`,
// a share of a band's step): { step, width, at(i) → where band i starts,
// mid(i) → its middle }.
export function bandScale(count, r0, r1, padding = 0.2) {
  const step = count > 0 ? (r1 - r0) / count : 0;
  const width = step * (1 - padding);
  return { step, width, at: i => r0 + step * i + (step - width) / 2, mid: i => r0 + step * i + step / 2 };
}

// The labels of an axis: each tick as a short number (950, 1.5k, 25k, 1.5m)
// in the largest unit that needs at most one decimal (two for millions) to
// tell two neighbours apart (136k and 136.5k, never 136k twice; 250 and 500, never 0.25k). The
// sign is a real minus; `prefix` is the currency sign the server sent, `suffix`
// the unit that follows instead (gold's grams, 0.58): "1.5k g" would read as a
// kilogram and a half, so a number with a unit after it is written out.
const _UNITS = [[1e9, 'bn'], [1e6, 'm'], [1e3, 'k'], [1, '']];
const _short = number => {
  const [whole, part] = String(Math.round(number * 1000) / 1000).split('.');
  return whole.replace(/\B(?=(\d{3})+$)/g, ',') + (part === undefined ? '' : '.' + part);
};
export function tickTexts(ticks, prefix = '', suffix = '') {
  const largest = Math.max(0, ...ticks.map(tick => Math.abs(tick)));
  const fits = size => ticks.every(tick => Number.isInteger(Math.round(Math.abs(tick) / size * 1e6) / (size >= 1e6 ? 1e4 : 1e5)));
  const [size, unit] = suffix !== '' ? _UNITS[_UNITS.length - 1] : _UNITS.find(([each]) => largest >= each && fits(each)) ?? _UNITS[_UNITS.length - 1];
  return ticks.map(tick => (tick < 0 ? '\u2212' : '') + prefix + _short(Math.abs(tick) / size) + (tick === 0 ? '' : unit) + suffix);
}

// One tick on its own.
export const tickText = (value, prefix = '', suffix = '') => tickTexts([value], prefix, suffix)[0];

// How wide `text` is drawn at `size` px, near enough to lay labels out: the
// app's typeface averages a little over half its size per character.
export function textWidth(text, size = 12) {
  return String(text ?? '').length * size * 0.58;
}

// `text` cut to fit `width` px at `size`, with an ellipsis when it was cut.
export function clipText(text, width, size = 12) {
  const full = String(text ?? '');
  if (textWidth(full, size) <= width) return full;
  const room = Math.max(1, Math.floor(width / (size * 0.58)) - 1);
  return full.slice(0, room).trimEnd() + '\u2026';
}

const _n = value => Number(value.toFixed(2));

// The path of a line through `points` ([{ x, y }]); a null point breaks the
// line, and the next point starts a new stretch.
export function linePath(points) {
  let path = '', pen = false;
  for (const point of points) {
    if (point === null || point === undefined || point.y === null) { pen = false; continue; }
    path += `${pen ? 'L' : 'M'}${_n(point.x)} ${_n(point.y)}`;
    pen = true;
  }
  return path;
}

// The path of the area between a line and `base` (a y): one closed shape per
// unbroken stretch of the line.
export function areaPath(points, base) {
  let path = '', run = [];
  const close = () => {
    if (run.length > 0) path += `M${_n(run[0].x)} ${_n(base)}` + run.map(point => `L${_n(point.x)} ${_n(point.y)}`).join('') + `L${_n(run[run.length - 1].x)} ${_n(base)}Z`;
    run = [];
  };
  for (const point of points) {
    if (point === null || point === undefined || point.y === null) close();
    else run.push(point);
  }
  close();
  return path;
}

// Where each of `values` sits on a ring, as angles in radians from twelve
// o'clock, clockwise: [{ from, to, mid, share }]. Values of nothing or less
// get no room. `gap` is the space between two slices, in radians.
export function pieAngles(values, gap = 0) {
  const sizes = values.map(value => (typeof value === 'number' && value > 0 ? value : 0));
  const total = sizes.reduce((sum, value) => sum + value, 0);
  const drawn = sizes.filter(value => value > 0).length;
  const room = Math.PI * 2 - (drawn > 1 ? gap * drawn : 0);
  let at = 0;
  return sizes.map(value => {
    if (!(total > 0) || value === 0) return { from: at, to: at, mid: at, share: 0 };
    const sweep = value / total * room;
    const slice = { from: at, to: at + sweep, mid: at + sweep / 2, share: value / total };
    at += sweep + (drawn > 1 ? gap : 0);
    return slice;
  });
}

// The point at `angle` (radians from twelve o'clock, clockwise) on a circle.
export function polar(cx, cy, radius, angle) {
  return { x: cx + radius * Math.sin(angle), y: cy - radius * Math.cos(angle) };
}

// The path of one slice of a ring between two angles. A slice that is the
// whole ring is drawn as two halves, since an arc cannot end where it starts.
export function arcPath(cx, cy, outer, inner, from, to) {
  if (to - from >= Math.PI * 2 - 1e-6) {
    const half = from + Math.PI;
    return arcPath(cx, cy, outer, inner, from, half) + arcPath(cx, cy, outer, inner, half, from + Math.PI * 2 - 1e-4);
  }
  const large = to - from > Math.PI ? 1 : 0;
  const a = polar(cx, cy, outer, from), b = polar(cx, cy, outer, to), c = polar(cx, cy, inner, to), d = polar(cx, cy, inner, from);
  return `M${_n(a.x)} ${_n(a.y)}A${_n(outer)} ${_n(outer)} 0 ${large} 1 ${_n(b.x)} ${_n(b.y)}L${_n(c.x)} ${_n(c.y)}A${_n(inner)} ${_n(inner)} 0 ${large} 0 ${_n(d.x)} ${_n(d.y)}Z`;
}
