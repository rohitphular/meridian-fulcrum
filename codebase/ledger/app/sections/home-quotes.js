import { el, esc } from '../core/utils.js';
import { icon } from '../core/ui.js';

// The panel at the top of Home (1.8): the server's lines one at a time, in its
// order, each for the seconds it gives. Turned by the arrows, by a swipe or a
// touch, or by the arrow keys. It waits while it is held, hovered or has the
// keyboard, while the page is in the background, and for good on a device that
// asks for less motion. Every line is on the page, one over the other, so the
// panel is as tall as the longest and nothing under it moves.

// More than this many is a count instead of dots.
const DOTS_MOST = 10;

let _at = 0;        // the line in front, kept while the screen is drawn again
let _said = '';     // the lines _at counts in
let _timer = null;

export const quotesReadable = q => q !== null && typeof q === 'object' && Array.isArray(q.lines) && q.lines.length > 0
  && q.lines.every(one => one !== null && typeof one === 'object' && typeof one.text === 'string' && typeof one.who === 'string' && typeof one.seconds === 'number')
  && ['label', 'previous_label', 'next_label'].every(key => typeof q[key] === 'string');

// Nothing when the server sends none (switched off, or nothing to say), or is from before 1.8.
export function quotesPanel(q) {
  if (!quotesReadable(q)) return '';
  const key = JSON.stringify(q.lines.map(one => one.text));
  if (key !== _said) { _said = key; _at = 0; }
  const many = q.lines.length > 1;
  const lines = q.lines.map((one, i) => `<figure class="qt-l${i === _at ? ' on' : ''}"${i === _at ? '' : ' aria-hidden="true"'}><blockquote>${esc(one.text)}</blockquote>${one.who === '' ? '' : `<figcaption>${esc(one.who)}</figcaption>`}</figure>`).join('');
  const dots = !many ? '' : q.lines.length > DOTS_MOST ? `<div class="qt-n" id="quoteCount">${_at + 1} / ${q.lines.length}</div>` : `<div class="qt-d" aria-hidden="true">${q.lines.map((_, i) => `<i${i === _at ? ' class="on"' : ''}></i>`).join('')}</div>`;
  const arrow = (id, label, name) => (many ? `<button type="button" class="qt-b" id="${id}" aria-label="${esc(label)}">${icon(name)}</button>` : '');
  return `<section class="qt" id="quotes" aria-roledescription="carousel" aria-label="${esc(q.label)}"${many ? ' role="group" tabindex="0"' : ''}>`
    + '<svg class="qt-h" viewBox="0 0 1200 120" preserveAspectRatio="none" aria-hidden="true"><path d="M0 120V84l150-38 130 30 190-62 170 58 160-44 180 40 220-68v120z"/></svg>'
    + `${arrow('quotePrev', q.previous_label, 'left')}<div class="qt-s">${lines}</div>${dots}${arrow('quoteNext', q.next_label, 'right')}</section>`;
}

function _turn(by) {
  const panel = el('quotes');
  if (panel === null) return;
  const lines = [...panel.querySelectorAll('.qt-l')];
  _at = (_at + by + lines.length) % lines.length;
  lines.forEach((line, i) => { line.classList.toggle('on', i === _at); if (i === _at) line.removeAttribute('aria-hidden'); else line.setAttribute('aria-hidden', 'true'); });
  panel.querySelectorAll('.qt-d i').forEach((dot, i) => dot.classList.toggle('on', i === _at));
  if (el('quoteCount') !== null) el('quoteCount').textContent = `${_at + 1} / ${lines.length}`;
}

// The next line after its seconds, unless something holds the panel: then it is asked again a second later.
function _wait(q, held) {
  clearTimeout(_timer);
  const seconds = q.lines[_at]?.seconds ?? 0;
  if (q.lines.length < 2 || !(seconds > 0) || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true) return;
  const panel = el('quotes');
  if (panel === null) return;
  const next = () => {
    if (!panel.isConnected) return;
    if (held() || document.hidden || panel.matches(':hover') || panel.contains(document.activeElement)) { _timer = setTimeout(next, 1000); return; }
    _turn(1);
    _wait(q, held);
  };
  _timer = setTimeout(next, seconds * 1000);
}

export function attachQuotes(q) {
  clearTimeout(_timer);
  const panel = el('quotes');
  if (panel === null || !quotesReadable(q)) return;
  let from = null;
  const held = () => from !== null;
  const turn = by => { if (q.lines.length > 1) { _turn(by); _wait(q, held); } };
  panel.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b !== null) turn(b.id === 'quotePrev' ? -1 : 1);
  });
  panel.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    turn(e.key === 'ArrowLeft' ? -1 : 1);
  });
  // A finger: across is the next or the one before, a touch alone is the next; up and down still scrolls the page.
  panel.addEventListener('pointerdown', e => { if (e.pointerType === 'touch' && e.target.closest('button') === null) from = e.clientX; });
  panel.addEventListener('pointerup', e => {
    if (from === null) return;
    const moved = e.clientX - from;
    from = null;
    turn(moved > 30 ? -1 : 1);
  });
  panel.addEventListener('pointercancel', () => { from = null; });
  _wait(q, held);
}
