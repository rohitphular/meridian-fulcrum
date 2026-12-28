import { el, esc } from '../core/utils.js';
import { cardHead, chip, emptyState } from '../core/ui.js';
import { hbarChart } from '../core/charts-bars.js';
import { wireChart } from '../core/charts-tip.js';
import { insightTable } from './insights-table.js';

// What Payees can show besides its list (0.55): spending added up one way, as
// bars with the same figures in a table, each with the width of the body. The
// view, its sentence, its chart and its table are the server's (view_payees'
// `views`, api/payees-views.gs), in the shapes Insights draws, so they are
// drawn with the same pieces. Nothing is added up here.

let _observer = null;
let _width = 0;

// The view `key` of the answer, or the one the screen opens on.
export function viewOf(data, key) {
  const views = Array.isArray(data?.views) ? data.views.filter(view => view !== null && typeof view === 'object' && typeof view.key === 'string' && typeof view.label === 'string') : [];
  const first = views.find(view => view.key === data?.show?.default_view) ?? views[0] ?? null;
  return views.find(view => view.key === key) ?? first;
}

// Whether `view` is the one the screen opens on (the top of Payees: no trail).
export const isFirstView = (data, view) => view === null || view.key === (data?.show?.default_view ?? view.key);

// One sum: its finding, its bars and the table of the same figures.
export function breakdownHtml(view, words = {}) {
  if (view.chart === null || view.table === null) return `<div class="card">${emptyState('store', view.empty_text ?? '')}</div>`;
  const head = typeof view.headline !== 'string' || view.headline === '' ? ''
    : `<div class="ins-top" data-n="0"><div class="ins-head">${chip('store')}<div class="ins-head-t"><h2 class="ins-headline">${esc(view.headline)}</h2>`
      + `${typeof view.note === 'string' && view.note !== '' ? `<p class="mut ins-desc">${esc(view.note)}</p>` : ''}</div></div></div>`;
  return head + '<div class="ins-main ins-beside pay-view">'
    + `<section class="card ins-chart" aria-label="${esc(view.chart.label)}">${cardHead(view.title)}<div class="ch-wrap hbar" id="payWrap"><div class="ch-host" id="payChart"></div>`
    + '<div class="ch-tip" role="tooltip" aria-hidden="true" hidden></div></div></section>'
    + `<section class="card ins-figs">${cardHead(typeof words.table_title === 'string' ? words.table_title : view.title)}<div id="payTable">${insightTable(view.table, { words })}</div></section></div>`;
}

// The bars are drawn at the width their place has, and again when it changes.
export function drawBreakdown(view) {
  const host = el('payChart');
  if (_observer !== null) { _observer.disconnect(); _observer = null; }
  if (host === null || view === null || view.chart === null || view.chart === undefined) return;
  const paint = () => {
    const width = Math.floor(host.clientWidth ?? 0);
    if (!(width > 0)) return;
    _width = width;
    host.innerHTML = hbarChart(view.chart, { width, minHeight: 120 });
  };
  paint();
  const wrap = el('payWrap');
  if (wrap !== null) wireChart(wrap, { tipOf: key => view.chart.items.find(item => item.key === key)?.tip ?? null, pick: () => {} });
  if (typeof globalThis.ResizeObserver !== 'function') return;
  _observer = new globalThis.ResizeObserver(() => { const width = Math.floor(host.clientWidth); if (width > 0 && width !== _width) paint(); });
  _observer.observe(host);
}
