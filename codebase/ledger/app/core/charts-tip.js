// Charts (0.45): what the page does with a chart once it is drawn. The
// tooltip that says a mark's exact figures (for the pointer, the keyboard and
// a tap alike; nothing is fetched for it), the arrow keys that move between
// marks, and the press that picks one. The drawing itself is in
// charts-bars.js and charts-xy.js; this is the only chart file that touches
// the page.
import { esc } from './utils.js';
import { slotOf } from './charts-bars.js';

// What the tooltip holds: the mark's name, its figures line by line, and what
// a press would do. Every word is the server's.
export function tipHtml(tip) {
  if (tip === null || typeof tip !== 'object') return '';
  const rows = (Array.isArray(tip.rows) ? tip.rows : []).map(row =>
    `<div class="ch-tip-r">${Number.isInteger(row.slot) && row.slot >= 0 ? `<i class="ch-sw ch-s${slotOf(row.slot)}"></i>` : '<i></i>'}<span>${esc(row.label)}</span><b>${esc(row.text)}</b></div>`).join('');
  return `<div class="ch-tip-t">${esc(tip.title ?? '')}</div>${rows}${typeof tip.hint === 'string' && tip.hint !== '' ? `<div class="ch-tip-h">${esc(tip.hint)}</div>` : ''}`;
}

// Where a tooltip of `size` goes for an anchor inside a box of `bounds`:
// above the anchor and centred on it, below when there is no room above, and
// never outside the box. Pure. `anchor` is { x, y, height? }: a point, or the
// top middle of a mark with its height.
export function placeTip(size, anchor, bounds, gap = 10) {
  const left = Math.max(0, Math.min(bounds.width - size.width, anchor.x - size.width / 2));
  const above = anchor.y - size.height - gap;
  const top = above >= 0 ? above : Math.min(Math.max(0, bounds.height - size.height), anchor.y + (anchor.height ?? 0) + gap);
  return { left: Math.round(left), top: Math.round(top) };
}

// The mark the keyboard moves to from mark `index` of `count`: the arrow
// keys step (and stop at the ends), Home and End jump. null for another key.
export function stepMark(key, index, count) {
  if (count === 0) return null;
  if (key === 'ArrowRight' || key === 'ArrowDown') return Math.min(count - 1, index + 1);
  if (key === 'ArrowLeft' || key === 'ArrowUp') return Math.max(0, index - 1);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

// Wires the chart inside `wrap` (it holds the chart's host and one .ch-tip).
// `tipOf(key)` answers a mark's tooltip; `pick(key, { touch })` is told when
// one is pressed, by a click, a tap or Enter. The listeners sit on `wrap`,
// so the chart can be drawn again inside it (a resize) without wiring again.
export function wireChart(wrap, { tipOf, pick }) {
  const tip = wrap.querySelector('.ch-tip');
  let touch = false, pinned = null;
  const marks = () => [...wrap.querySelectorAll('.ch-mark')];
  const markOf = target => (typeof target?.closest === 'function' ? target.closest('.ch-mark') : null);
  const hide = () => { if (tip !== null) tip.hidden = true; pinned = null; };
  const show = (mark, point = null) => {
    const content = tip === null ? '' : tipHtml(tipOf(mark.dataset.mark));
    if (content === '') { hide(); return; }
    tip.innerHTML = content;
    tip.hidden = false;
    const box = wrap.getBoundingClientRect(), at = mark.getBoundingClientRect();
    const anchor = point !== null ? { x: point.x - box.left, y: point.y - box.top } : { x: at.left + at.width / 2 - box.left, y: at.top - box.top, height: at.height };
    const place = placeTip({ width: tip.offsetWidth, height: tip.offsetHeight }, anchor, { width: box.width, height: box.height });
    tip.style.left = place.left + 'px';
    tip.style.top = place.top + 'px';
  };
  wrap.addEventListener('pointerdown', e => { touch = e.pointerType === 'touch' || e.pointerType === 'pen'; });
  wrap.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') return;
    const mark = markOf(e.target);
    if (mark === null) { if (pinned === null) hide(); return; }
    pinned = null;
    show(mark, { x: e.clientX, y: e.clientY });
  });
  wrap.addEventListener('pointerleave', () => { if (pinned === null) hide(); });
  wrap.addEventListener('focusin', e => { const mark = markOf(e.target); if (mark !== null) { show(mark); pinned = mark.dataset.mark; } });
  wrap.addEventListener('focusout', e => { if (markOf(e.target) !== null) hide(); });
  wrap.addEventListener('keydown', e => {
    const mark = markOf(e.target);
    if (mark === null || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(mark.dataset.mark, { touch: false }); return; }
    const all = marks().filter(one => !one.classList.contains('gap'));
    const to = stepMark(e.key, all.indexOf(mark), all.length);
    if (to === null) return;
    e.preventDefault();
    // One mark of a chart is a Tab stop: the one the keyboard is on.
    for (const one of marks()) one.setAttribute('tabindex', '-1');
    all[to].setAttribute('tabindex', '0');
    all[to].focus({ preventScroll: true });
  });
  wrap.addEventListener('click', e => {
    const mark = markOf(e.target);
    const key = mark !== null ? mark.dataset.mark : e.target.closest?.('.ch-key')?.dataset.key ?? null;
    if (key === null || key === undefined) { hide(); return; }
    const wasTouch = touch;
    pick(key, { touch: wasTouch });
    // A tap has no hover: the figures of what was tapped stay up until the next tap.
    const again = wasTouch ? marks().find(one => one.dataset.mark === key) : undefined;
    if (again !== undefined) { show(again); pinned = key; }
  });
  return { hide };
}
