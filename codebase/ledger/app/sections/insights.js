import { state } from '../core/state.js';
import { draw, focusNext, byAttr, keepFocus } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { prefetchNear } from '../core/prefetch.js';
import { el, esc, store } from '../core/utils.js';
import { pageHead, toolbar, picker, card, chip, statStrip, message, emptyState, button, warning } from '../core/ui.js';
import { trailOf, trailFromHome, insightPlace } from '../core/trail.js';
import { hbarChart, donutChart, donutLegend, seriesLegend, tipWords } from '../core/charts-bars.js';
import { xyChart } from '../core/charts-xy.js';
import { wireChart } from '../core/charts-tip.js';
import { insightTable, nextSort } from './insights-table.js';

const UNREADABLE = 'The server sent an answer the app could not read. Try again.';
const KEPT = 'insights';          // the view and the period chosen, kept on this device
const NAME = /^[a-z0-9_]{1,24}$/;

let _mount = null;
let _ticket = 0;
let _observer = null;
let _width = 0;       // the width the chart on screen was drawn at
let _drawn = '';      // what the chart on screen shows: it grows in only when that changes

// Insights (0.45): ONE insight at a time, chosen from the server's list, over
// one of its periods. view_insight answers with the view as a small tree of
// nodes (the view, and everything a click can open in it), so a drill, a tab
// or a tooltip asks the server nothing. Every sentence, figure and row is the
// server's; a chart is drawn from the numbers it sent (core/charts-*.js) and
// the table under it says the same in text. Nothing is added up here.
export function renderInsights(mount) {
  _mount = mount;
  const s = state.insights;
  // The view and the period on screen when the app was last used are shown again (kept as two names, no figures).
  if (s.kept !== true) {
    const kept = keptChoice(store.get(KEPT));
    if (s.view === '') s.view = kept.view;
    if (s.span === '') s.span = kept.span;
    s.kept = true;
  }
  mount.innerHTML = `<div id="insRoot">${insightsPage(s)}</div>`;
  _attachEvents();
  _drawChart();
  _watchSize();
  if (s.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

// What was kept on this device, as { view, span }; '' for what was not, or cannot be read.
export function keptChoice(text) {
  let kept = null;
  try { kept = JSON.parse(text ?? 'null'); } catch (_) { kept = null; }
  const name = value => (typeof value === 'string' && NAME.test(value) ? value : '');
  return kept !== null && typeof kept === 'object' ? { view: name(kept.view), span: name(kept.span) } : { view: '', span: '' };
}

const _isNode = node => node !== null && typeof node === 'object' && typeof node.id === 'string' && typeof node.crumb === 'string' && typeof node.headline === 'string'
  && Array.isArray(node.stats) && Array.isArray(node.tabs) && Array.isArray(node.notes) && Array.isArray(node.suggest);

export function insightsReadable(data) {
  return data !== null && typeof data === 'object' && typeof data.title === 'string' && typeof data.sub === 'string' && typeof data.empty === 'boolean'
    && Array.isArray(data.views) && Array.isArray(data.spans) && Array.isArray(data.notes) && data.words !== null && typeof data.words === 'object'
    && data.nodes !== null && typeof data.nodes === 'object' && typeof data.root === 'string'
    && (data.empty || (_isNode(data.nodes[data.root]) && Object.values(data.nodes).every(_isNode)));
}

// Where the screen is in the view: the tab chosen (the view's own node when
// there is none), the nodes opened under it, and the node in front. A node
// the answer no longer has (another period was chosen) is dropped with all
// under it.
export function currentNode(s) {
  const nodes = s.data.nodes;
  const tab = typeof s.tab === 'string' && s.tab !== '' && nodes[s.tab] !== undefined ? s.tab : s.data.root;
  const path = [];
  for (const id of Array.isArray(s.path) ? s.path : []) { if (nodes[id] === undefined) break; path.push(id); }
  return { tab, path, node: nodes[path.length > 0 ? path[path.length - 1] : tab] };
}

// The chart of a node as SVG, `width` px wide. A phone gets a shorter one.
export function chartSvg(chart, { width, selected = '', prefix = '', suffix = '' } = {}) {
  if (chart.kind === 'hbar') return hbarChart(chart, { width, selected, minHeight: 220 });
  if (chart.kind === 'donut') return donutChart(chart, { width, selected, height: width < 300 ? 240 : 280 });
  return xyChart(chart, { width, selected, prefix, suffix, height: width < 520 ? 260 : width < 900 ? 320 : 380 });
}

// The mark `key` of a chart, whatever its kind.
export function markOf(chart, key) {
  if (chart === null || typeof chart !== 'object') return null;
  return (chart.items ?? chart.slices ?? chart.buckets ?? []).find(item => item.key === key) ?? null;
}

// The two controls of the screen: which insight, over which period. Both
// lists, and which entry is chosen, are the server's; while another choice is
// on its way they stay, showing what was asked for.
function _tools(lists, s) {
  const chosenView = s.view !== '' && lists.views.some(view => view.key === s.view) ? s.view : (lists.views.find(view => view.selected === true)?.key ?? '');
  const chosenSpan = s.span !== '' && lists.spans.some(span => span.value === s.span) ? s.span : (lists.spans.find(span => span.selected === true)?.value ?? '');
  // Both are the toolbar's own dropdown (0.55), side by side from the left, as on every screen that has one.
  return toolbar(picker('insView', lists.view_label, lists.views.map(view => ({ value: view.key, label: view.label })), chosenView)
    + picker('insSpan', lists.span_label, lists.spans, chosenSpan, { className: 'pick-s' }), '', { className: 'ins-tools' });
}

// Where the screen is below Insights (0.55): the view, when it is not the one the screen opens on, and every node
// opened under it. Each is a place of its own ('insights:<view>/<tab>/<node>'), so the trail's links, Escape and
// the browser's Back all lead to the same screens. While another view is on its way the trail is the one asked for.
export function insightTrail(s) {
  const lists = s.status === 'ok' ? s.data : s.lists ?? null;
  if (lists === null) return [];
  const key = s.status === 'ok' ? s.data.view : s.view;
  const view = lists.views.find(entry => entry.key === key) ?? null;
  if (view === null) return [];
  const { tab, path } = s.status === 'ok' && !s.data.empty ? currentNode(s) : { tab: '', path: [] };
  const first = typeof lists.default_view === 'string' && lists.default_view !== '' ? lists.default_view : lists.views[0].key;
  if (key === first && path.length === 0) return [];
  const under = [{ label: view.label, go: insightPlace(key) }].concat(path.map((id, i) => ({ label: s.data.nodes[id].crumb, go: insightPlace(key, tab, path.slice(0, i + 1)) })));
  return trailOf('insights', under, lists.title ?? '').map((one, i) => (i === 0 ? { ...one, go: insightPlace(first) } : one));
}

// The head: the title is the place the trail ends on, or the screen's own at its top.
function _head(s, sub = '', how = null) {
  const trail = insightTrail(s);
  const title = trail.length > 0 ? trail[trail.length - 1].label : s.status === 'ok' ? s.data.title : s.lists?.title ?? 'Insights';
  return pageHead(title, sub, '', trailFromHome(state, 'insights', title, trail), { how });
}

export function insightsPage(s) {
  const lists = s.status === 'ok' ? s.data : s.lists ?? null;
  const tools = lists === null ? '' : _tools(lists, s);
  if (s.status === 'failed') {
    return _head(s) + tools + card('', message('err', s.message) + button('Try again', { id: 'insRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (s.status !== 'ok') return _head(s) + tools + '<div class="card ins-wait"><p class="mut" role="status">Loading\u2026</p></div>';
  const d = s.data;
  // A warning is said before the figures it is about; everything else there is to say about them is behind the "i" (1.1).
  return _head(s, d.sub, insightHow(s)) + tools
    + d.notes.filter(note => note.tone === 'warn').map(note => warning(note.text, note.link)).join('')
    + (d.empty
      ? `<div class="card">${emptyState(d.empty_icon, d.empty_text, button(d.add_label, { id: 'insAdd', iconName: 'plus', variant: 'primary' }))}</div>`
      : `<div id="insBody">${insightBody(s)}</div>`);
}

// What the insight is, and how its figures were come by: the server's sentences, for the "i" beside the title.
export function insightHow(s) {
  const d = s.data, view = d.views.find(entry => entry.selected === true) ?? null;
  const { path, node } = d.empty ? { path: [], node: { notes: [] } } : currentNode(s);
  return { label: d.words.how_label ?? '', lines: [...(path.length === 0 && view !== null ? [view.description] : []), ...node.notes.map(note => note.text), ...d.notes.filter(note => note.tone !== 'warn').map(note => note.text)] };
}

// Where the table goes on a wide window. Under the chart when the chart runs over time (it wants the width) and
// when the table is mostly words (a list of transactions: date, payee, category); beside it otherwise, sharing
// the width evenly when it has five columns.
function _placing(kind, table) {
  if (table === null || kind === 'xy' || kind === 'none') return 'ins-over';
  if (table.columns.filter(column => column.numeric !== true).length > 2) return 'ins-over';
  return table.columns.length > 4 ? 'ins-beside ins-wide' : 'ins-beside';
}

// One node: where it is, its finding in a sentence, its key figures, its
// chart and the table of the same figures.
export function insightBody(s) {
  const d = s.data, words = d.words;
  const { tab, path, node } = currentNode(s);
  const view = d.views.find(entry => entry.selected === true) ?? null;
  // The finding is the heading: the sentence with its number. A node with nothing to say is headed by its name.
  const head = `<div class="ins-head">${path.length === 0 && view !== null ? chip(view.icon) : ''}<div class="ins-head-t">`
    + `<h2 id="insTitle" class="ins-headline" tabindex="-1">${esc(node.headline === '' ? node.title : node.headline)}</h2>` + '</div></div>';
  const tabs = node.tabs.length === 0 ? '' : `<div class="chips ins-tabs" role="group" aria-label="${esc(node.title)}">`
    + node.tabs.map(entry => `<button type="button" data-tab="${esc(entry.node)}" aria-pressed="${entry.selected === true}">${esc(entry.label)}</button>`).join('') + '</div>';
  const chart = node.chart;
  const kind = chart === null ? 'none' : chart.kind;
  const offers = node.suggest.map(offer => button(offer.label, { iconName: 'calendar', data: { span: offer.span } })).join('');
  const drawing = chart === null
    ? emptyState(node.empty_icon === '' ? 'bars' : node.empty_icon, node.empty_text, offers === '' ? '' : `<div class="ctl">${offers}</div>`)
    : seriesLegend(chart, words.legend_label)
      + `<div class="ch-wrap ${esc(kind)}" id="insWrap"><div class="ch-host" id="insChart"></div>${kind === 'donut' ? donutLegend(chart, { selected: s.selected }) : ''}`
      + '<div class="ch-tip" role="tooltip" aria-hidden="true" hidden></div></div>'
      + (chart.hint === '' ? '' : `<p class="hint ins-hint">${esc(chart.hint)}</p>`)
      // How the keyboard moves in the chart: for a screen reader only (0.46), tied to the chart by _drawChart.
      + `<p class="vh" id="insKeys">${esc(words.keys_hint)}</p>`;
  const figures = node.table === null ? '' : `<section class="card ins-figs"><h3 class="ins-h">${esc(words.table_title)}</h3>`
    + `<div id="insTable">${insightTable(node.table, { sort: s.sort, selected: s.selected, words })}</div></section>`;
  // The finding and its figures share a row on a wide window (0.55): the sentence at the left, the strip beside it.
  return `<div class="ins-top" data-n="${node.stats.length}">${head}${statStrip(node.stats, { label: node.title, className: 'ins-strip' })}</div>`
    + `<div class="ins-main ${_placing(kind, node.table)}">`
    + `<section class="card ins-chart" data-node="${esc(node.id)}"${chart === null ? '' : ` aria-label="${esc(chart.label)}"`}>${tabs}${node.sub === '' ? '' : `<p class="sub">${esc(node.sub)}</p>`}${drawing}</section>`
    + figures + '</div>';
}

// ── Drawing the chart ─────────────────────────────────────────────────────────

// The chart is drawn at the width its place on the page has, so its words
// are never stretched or squeezed; a place that changes width draws it again.
function _drawChart() {
  const host = el('insChart');
  const s = state.insights;
  if (host === null || s.status !== 'ok') return;
  const width = Math.floor(host.clientWidth ?? 0);
  if (!(width > 0)) return;
  const { node } = currentNode(s);
  if (node.chart === null) return;
  const svg = chartSvg(node.chart, { width, selected: s.selected, prefix: s.data.words.axis_prefix ?? '', suffix: s.data.words.axis_suffix ?? '' });
  const what = `${s.data.view}|${s.data.span}|${node.id}`;
  // It grows in when it is new, not every time the same chart is drawn again.
  host.innerHTML = what === _drawn ? svg : svg.replace('class="ch ', 'class="ch ch-anim ');
  _drawn = what;
  _width = width;
  host.querySelector('svg')?.setAttribute('aria-describedby', 'insKeys');
  _markSelection(false);
  // A level was just left: the keyboard goes back to the mark that had opened it, which is drawn only now.
  const back = typeof s.back === 'string' ? s.back : '';
  s.back = '';
  const mark = back === '' ? null : host.querySelector('.ch-mark' + byAttr('data-drill', back));
  if (mark === null) return;
  for (const one of host.querySelectorAll('.ch-mark')) one.setAttribute('tabindex', one === mark ? '0' : '-1');
  mark.focus({ preventScroll: true });
}

function _watchSize() {
  if (_observer !== null) { _observer.disconnect(); _observer = null; }
  const host = el('insChart');
  if (host === null || typeof globalThis.ResizeObserver !== 'function') return;
  _observer = new globalThis.ResizeObserver(() => { const width = Math.floor(host.clientWidth); if (width > 0 && width !== _width) _drawChart(); });
  _observer.observe(host);
}

// The mark chosen is marked in the chart, in the legend and in the table,
// and (for a donut) named in its middle. Classes only: nothing is drawn again.
function _markSelection(announce) {
  const root = el('insRoot'), s = state.insights;
  if (root === null || s.status !== 'ok' || typeof root.querySelectorAll !== 'function') return;
  const key = s.selected;
  const { node } = currentNode(s);
  root.querySelector('#insChart svg')?.classList.toggle('has-sel', key !== '');
  for (const mark of root.querySelectorAll('.ch-mark')) mark.classList.toggle('sel', key !== '' && mark.dataset.mark === key);
  for (const line of root.querySelectorAll('.ch-key')) line.classList.toggle('sel', key !== '' && line.dataset.key === key);
  for (const row of root.querySelectorAll('#insTable tbody tr')) row.classList.toggle('sel', key !== '' && row.dataset.mark === key);
  const item = markOf(node.chart, key);
  if (node.chart !== null && node.chart.kind === 'donut' && node.chart.center !== null && typeof node.chart.center === 'object') {
    const label = root.querySelector('.ch-mid-l'), text = root.querySelector('.ch-mid-t');
    if (label !== null) label.textContent = item === null ? node.chart.center.label : item.label;
    if (text !== null) text.textContent = item === null ? node.chart.center.text : item.text;
  }
  if (announce && item !== null && el('announcer') !== null) el('announcer').textContent = `${s.data.words.selected_text}: ${tipWords(item.tip)}`;
}

// ── Events and loading ────────────────────────────────────────────────────────

function _keep() {
  store.set(KEPT, JSON.stringify({ view: state.insights.view, span: state.insights.span }));
}

// Another view or period: the server works it out; the place in the old one is left.
function _choose(change, focus) {
  Object.assign(state.insights, change, { tab: '', path: [], selected: '', sort: null });
  _keep();
  focusNext(focus);
  _load();
}

// A place in the view that is already here: another tab, a node opened or left.
function _go(change, focus) {
  Object.assign(state.insights, { selected: '', sort: null }, change);
  focusNext(focus);
  _repaint();
}

// A mark was pressed. One that opens something opens it; a tap first marks it
// (and shows its figures: a finger has no hover), and the second tap opens it.
function _pick(key, { touch = false } = {}) {
  const s = state.insights;
  if (s.status !== 'ok') return;
  const { path, node } = currentNode(s);
  const item = markOf(node.chart, key);
  if (item === null) return;
  const drill = typeof item.drill === 'string' && s.data.nodes[item.drill] !== undefined ? item.drill : '';
  if (drill !== '' && (!touch || s.selected === key)) { _go({ path: path.concat([drill]) }, '#insTitle'); return; }
  s.selected = s.selected === key && drill === '' ? '' : key;
  _markSelection(true);
}

// The period on screen: the one the answer is for, else the one asked for.
const _spanNow = () => (state.insights.status === 'ok' ? state.insights.data.span : state.insights.span);

function _attachEvents() {
  const root = el('insRoot');
  root.addEventListener('change', e => {
    if (e.target.id === 'insView' && e.target.value !== state.insights.view) _choose({ view: e.target.value }, '#insView');
    if (e.target.id === 'insSpan' && e.target.value !== _spanNow()) _choose({ span: e.target.value }, '#insSpan');
  });
  root.addEventListener('click', e => {
    const s = state.insights;
    const b = e.target.closest('button');
    if (b !== null) {
      if (b.id === 'insRetry') { _load(); return; }
      if (b.id === 'insAdd') { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'add' } })); return; }
      // A period offered where there is nothing to draw: chosen as the select would choose it.
      if (b.dataset.span !== undefined) { if (b.dataset.span !== _spanNow()) _choose({ span: b.dataset.span }, '#insSpan'); return; }
      if (s.status !== 'ok') return;
      const { path } = currentNode(s);
      if (b.dataset.tab !== undefined) { if (b.getAttribute('aria-pressed') !== 'true') _go({ tab: b.dataset.tab, path: [] }, '.ins-tabs ' + byAttr('data-tab', b.dataset.tab)); return; }
      // Up to a level above: the keyboard goes back to the mark that was opened.
      if (b.dataset.up !== undefined) { const depth = Number(b.dataset.up); _go({ path: path.slice(0, depth), back: path[depth] ?? '' }, '#insTitle'); return; }
      if (b.dataset.drill !== undefined) { if (s.data.nodes[b.dataset.drill] !== undefined) _go({ path: path.concat([b.dataset.drill]) }, '#insTitle'); return; }
      if (b.dataset.sort !== undefined) { _sort(Number(b.dataset.sort)); return; }
      return;
    }
    // A row of the table: it opens what its name opens, or marks its mark in the chart.
    const row = e.target.closest('#insTable tbody tr');
    if (row === null || s.status !== 'ok') return;
    if (row.dataset.drill !== undefined && s.data.nodes[row.dataset.drill] !== undefined) { _go({ path: currentNode(s).path.concat([row.dataset.drill]) }, '#insTitle'); return; }
    if (row.dataset.mark === '') return;
    s.selected = s.selected === row.dataset.mark ? '' : row.dataset.mark;
    _markSelection(true);
  });
  // The pointer over a row lights its mark in the chart.
  const light = (target, on) => {
    const row = typeof target?.closest === 'function' ? target.closest('#insTable tbody tr') : null;
    if (row === null || row.dataset.mark === '') return;
    for (const mark of root.querySelectorAll('.ch-mark')) mark.classList.toggle('hot', on && mark.dataset.mark === row.dataset.mark);
  };
  root.addEventListener('mouseover', e => light(e.target, true));
  root.addEventListener('mouseout', e => light(e.target, false));
  const wrap = el('insWrap');
  if (wrap !== null) wireChart(wrap, { tipOf: key => (state.insights.status === 'ok' ? markOf(currentNode(state.insights).node.chart, key)?.tip ?? null : null), pick: _pick });
}

// The table in another order: only the table is drawn again, and the heading pressed keeps the keyboard.
function _sort(column) {
  const s = state.insights, host = el('insTable');
  const { node } = currentNode(s);
  if (host === null || node.table === null) return;
  s.sort = nextSort(node.table, s.sort ?? node.table.sort, column);
  keepFocus(host, () => { host.innerHTML = insightTable(node.table, { sort: s.sort, selected: s.selected, words: s.data.words }); });
}

async function _load() {
  const ticket = ++_ticket;
  const s = state.insights;
  state.insights = { ...s, status: 'loading', data: null, message: '', lists: s.status === 'ok' ? _lists(s.data) : s.lists ?? null };
  _repaint();
  const response = await LedgerAPI.viewInsight(state.insights.view, state.insights.span);
  // Another view or period was chosen while this was on its way: the newer request draws the screen.
  if (ticket !== _ticket) return;
  const data = response.ok === true ? response.data : null;
  state.insights = insightsReadable(data)
    ? { ...state.insights, status: 'ok', data, message: '', lists: _lists(data) }
    : { ...state.insights, status: 'failed', data: null, message: response.ok === true ? UNREADABLE : response.message };
  _repaint();
  // The other insights over this period are asked for behind the one shown (core/prefetch.js).
  if (state.insights.status === 'ok') prefetchNear();
}

const _lists = data => ({ views: data.views, spans: data.spans, view_label: data.view_label, span_label: data.span_label, default_view: data.default_view, title: data.title });

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'insights' && _mount !== null) draw('insights', renderInsights, _mount);
}

// Insights opened on a view (and a period) by name, from another screen: 'insights:debt', 'insights:flow:30d'.
export function openInsight(s, view = '', span = '') {
  const kept = keptChoice(JSON.stringify({ view, span }));
  if (kept.view === '' && kept.span === '') return;
  s.insights = { ...s.insights, status: 'idle', data: null, message: '', tab: '', path: [], selected: '', sort: null, kept: true,
    view: kept.view === '' ? s.insights.view : kept.view, span: kept.span === '' ? s.insights.span : kept.span };
}
