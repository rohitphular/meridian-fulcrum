import { state } from '../core/state.js';
import { draw, focusNext, byAttr } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { pageHead, toolbar, card, chip, message, emptyState, button } from '../core/ui.js';

const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

let _mount = null;
let _ticket = 0;

// Trends over several months, exactly as view_insights sends them: one card
// per question, in the server's order. Every figure, sentence, tone, bar
// position and bar size is the server's; a chart is drawn from the numbers it
// is given and says them again in words. Nothing is added up or compared here.
export function renderInsights(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="insRoot">${insightsPage(state.insights)}</div>`;
  _attachEvents();
  _showChosen();
  if (state.insights.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

export function insightsReadable(data) {
  return data !== null && typeof data === 'object' && typeof data.title === 'string' && typeof data.sub === 'string'
    && typeof data.empty === 'boolean' && Array.isArray(data.spans) && Array.isArray(data.notes) && Array.isArray(data.cards);
}

export function insightsPage(s) {
  if (s.status === 'failed') {
    return pageHead('Insights') + card('', message('err', s.message) + button('Try again', { id: 'insRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (s.status !== 'ok') return pageHead('Insights') + card('', '<p class="mut" role="status">Loading the trends…</p>');
  const d = s.data;
  return pageHead(d.title, d.sub)
    + _spans(d)
    + d.notes.map(note => (note.tone === 'warn' ? message('warn', note.text) : `<p class="hint ins-note">${esc(note.text)}</p>`)).join('')
    + (d.empty
      ? `<div class="card">${emptyState(d.empty_icon, d.empty_text, button(d.add_label, { id: 'insAdd', iconName: 'plus', variant: 'primary' }))}</div>`
      : `<div class="ins-grid">${d.cards.map(insightCard).join('')}</div>`);
}

// The periods the server offers; the one it used is pressed.
function _spans(d) {
  const options = d.spans.map(option => `<button type="button" data-span="${esc(option.value)}" aria-pressed="${option.selected === true}">${esc(option.label)}</button>`).join('');
  // The screen's toolbar (0.41): the periods, in one row.
  return toolbar(`<div class="chips ins-spans" role="group" aria-label="${esc(d.span_label)}">${options}</div>`, '', { className: 'ins-tools' });
}

// One question: its sentences, then whatever the server sent to draw, then
// the same figures as a table.
export function insightCard(c) {
  return `<section class="card ins" data-card="${esc(c.key)}"><h2>${esc(c.title)}</h2>`
    + (c.sub === '' ? '' : `<p class="sub">${esc(c.sub)}</p>`)
    + (c.needs_text === '' ? '' : `<p class="mut ins-needs">${esc(c.needs_text)}</p>`)
    + c.lines.map(line => `<p class="ins-line">${esc(line.text)}</p>`).join('')
    + _legend(c.legend)
    + c.charts.map(columnChart).join('')
    + (c.stack === null ? '' : stackChart(c.stack))
    + c.lists.map(_list).join('')
    + c.tables.map(figureTable).join('')
    + '</section>';
}

// What each tone stands for, in words, with its total.
function _legend(legend) {
  if (legend.length === 0) return '';
  return `<div class="legend ins-legend">${legend.map(entry => `<span><i class="ins-t-${esc(entry.tone)}"></i>${esc(entry.label)} <b>${esc(entry.text)}</b>${entry.share_text === '' ? '' : ` ${esc(entry.share_text)}`}</span>`).join('')}</div>`;
}

// Columns, one per month. Each bar starts and ends where the server says
// (percent of the plot's height). A month with no figures is a marked gap.
// Every column says its figures in words; the picture itself is hidden from a
// screen reader. Wider than the card, it scrolls inside it with its labels.
export function columnChart(chart) {
  const columns = chart.columns.map(column => {
    const bars = column.bars.map(bar => `<span class="ins-slot"><i class="ins-bar ins-t-${esc(bar.tone)}" style="bottom:${esc(bar.from)}%;height:${esc(bar.size)}%"></i></span>`).join('');
    return `<div class="ins-col${column.gap === true ? ' gap' : ''}" role="listitem" title="${esc(column.text)}">`
      + `<div class="ins-plot" aria-hidden="true">${column.gap === true ? `<span class="ins-gap">${esc(column.gap_text)}</span>` : `${bars}<u style="bottom:${esc(chart.zero)}%"></u>`}</div>`
      + `<span class="ins-x" aria-hidden="true">${esc(column.label)}<small>${esc(column.year)}</small></span>`
      + `<span class="vh">${esc(column.text)}</span></div>`;
  }).join('');
  return (chart.title === '' ? '' : `<h3 class="ins-h">${esc(chart.title)}</h3>`)
    + `<div class="scroll ins-scroll" tabindex="0" role="region" aria-label="${esc(chart.label)}"><div class="ins-chart" role="list" style="--n:${chart.series.length}">${columns}</div></div>`;
}

// One bar per month, as long as the server says, cut into the parts it names.
export function stackChart(stack) {
  const rows = stack.rows.map(row => {
    const segments = row.segments.map(part => `<i class="ins-t-${esc(part.tone)}" style="flex:${esc(part.percent)}" title="${esc(part.label)} ${esc(part.text)}"></i>`).join('');
    return `<div class="ins-srow${row.gap === true ? ' gap' : ''}" role="listitem"><span class="ins-sl" aria-hidden="true">${esc(row.label)}</span>`
      + `<div class="ins-sbar" aria-hidden="true">${row.gap === true ? `<span class="ins-gap">${esc(row.gap_text)}</span>` : `<div class="alloc" style="width:${esc(row.percent)}%">${segments}</div>`}</div>`
      + `<span class="ins-sv" aria-hidden="true">${esc(row.total_text)}</span><span class="vh">${esc(row.text)}</span></div>`;
  }).join('');
  return `<div class="ins-stack" role="list" aria-label="${esc(stack.label)}">${rows}</div>`;
}

// A list of rows: a sentence or a name, a bar when the server sends its
// length, and the amount with its share.
function _list(list) {
  const rows = list.rows.map(row => `<div class="row">${chip(row.icon, row.tone)}`
    + `<div class="body"><div class="t">${esc(row.text)}</div>${row.percent === '' ? '' : `<div class="bar"><i style="width:${esc(row.percent)}%"></i></div>`}</div>`
    + `<div class="amt">${esc(row.amount_text)}${row.share_text === '' ? '' : `<small>${esc(row.share_text)}</small>`}</div></div>`).join('');
  return `<h3 class="ins-h">${esc(list.title)}</h3>`
    + (list.rows.length === 0 ? `<p class="mut ins-none">${esc(list.empty_text)}</p>` : `<div class="list ins-list">${rows}</div>`);
}

// The figures behind a chart, as a table that opens under it.
export function figureTable(table) {
  const head = table.head.map((label, i) => `<th${i === 0 ? '' : ' class="n"'} scope="col">${esc(label)}</th>`).join('');
  const body = table.rows.map(row => `<tr><th scope="row">${esc(row.label)}</th>${row.cells.map(cell => `<td class="n ${esc(cell.tone)}">${esc(cell.text)}</td>`).join('')}</tr>`).join('');
  return `<details class="ins-fig"><summary>${esc(table.toggle_label)}</summary>`
    + `<div class="scroll" tabindex="0" role="region" aria-label="${esc(table.caption)}"><table><caption class="vh">${esc(table.caption)}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div></details>`;
}

// ── Events and loading ────────────────────────────────────────────────────────

function _attachEvents() {
  el('insRoot').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b === null) return;
    if (b.id === 'insRetry') { _load(); return; }
    if (b.id === 'insAdd') { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'add' } })); return; }
    // Another period: the server works everything out again for it.
    if (b.dataset.span !== undefined && b.getAttribute('aria-pressed') !== 'true') { state.insights.span = b.dataset.span; focusNext('.ins-spans ' + byAttr('data-span', b.dataset.span)); _load(); }
  });
}

async function _load() {
  const ticket = ++_ticket;
  state.insights = { ...state.insights, status: 'loading', data: null, message: '' };
  _repaint();
  const response = await LedgerAPI.viewInsights(state.insights.span);
  // The period was changed while this was on its way: the newer request draws the screen.
  if (ticket !== _ticket) return;
  const data = response.ok === true ? response.data : null;
  state.insights = insightsReadable(data)
    ? { ...state.insights, status: 'ok', data, message: '' }
    : { ...state.insights, status: 'failed', data: null, message: response.ok === true ? UNREADABLE : response.message };
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'insights' && _mount !== null) draw('insights', renderInsights, _mount);
}

// On a narrow screen the periods are one row that scrolls sideways: the one
// in use is brought into sight, in the middle of the row. Only the row moves,
// never the page.
function _showChosen() {
  const row = el('insRoot')?.querySelector?.('.ins-spans') ?? null;
  const chosen = row?.querySelector('[aria-pressed="true"]') ?? null;
  if (chosen === null || typeof row.getBoundingClientRect !== 'function' || !(row.scrollWidth > row.clientWidth)) return;
  row.scrollLeft += chosen.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - chosen.getBoundingClientRect().width) / 2;
}
