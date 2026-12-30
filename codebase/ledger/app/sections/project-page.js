import { state } from '../core/state.js';
import { draw, labelOf } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { pageHead, statStrip, disclosure, card, cardHead, chip, message, emptyState, button, warning, meterCard, listColumns, recordHead, recordCells } from '../core/ui.js';
import { trailOf } from '../core/trail.js';

const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

let _mount = null;
let _ticket = 0;

// The page of one project (0.63), a place under Projects ('projects:see:<id>'):
// what it brought in, what was paid out for it and what it really cost, by
// category and by month, its budget, and its latest transactions. Every
// figure, word and bar is the server's (view_project); nothing is added up here.
export function renderProjectPage(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="prpRoot">${projectPage(state.projectPage)}</div>`;
  // While it loads, the list it was opened from may still stand here, dimmed (core/paint.js): there is nothing to listen to yet.
  el('prpRoot')?.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b === null) return;
    if (b.id === 'prpRetry') _load();
    if (b.dataset.go !== undefined) document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go, month: b.dataset.month ?? '' } }));
  });
  if (state.projectPage.status === 'idle') _load();
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

const _object = value => value !== null && typeof value === 'object';
const _table = table => _object(table) && typeof table.title === 'string' && Array.isArray(table.rows) && listColumns(table).length > 1;

export function projectPageReadable(data) {
  return _object(data) && typeof data.name === 'string' && typeof data.sub === 'string' && typeof data.note === 'string' && typeof data.empty_text === 'string'
    && Array.isArray(data.figures) && _table(data.categories) && _table(data.months) && _object(data.latest) && Array.isArray(data.latest.rows);
}

export function projectPage(p) {
  const title = labelOf('projects') || 'Projects';
  if (p.status === 'failed') {
    return pageHead(title, '', '', trailOf('projects', [{ label: title }], title)) + card('', message('err', p.message) + button('Try again', { id: 'prpRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (p.status !== 'ok') return pageHead(title) + card('', '<p class="mut" role="status">Loading the project…</p>');
  const d = p.data;
  return pageHead(d.name, d.sub, '', trailOf('projects', [{ label: d.name }], title))
    + (d.note === '' ? '' : warning(d.note, d.note_link))
    + statStrip(d.figures)
    + disclosure(d.how)
    + (d.categories.rows.length === 0 ? card('', emptyState(d.empty_icon, d.empty_text)) : `<div class="two prp-two">${_moneyTable(d.categories)}${_moneyTable(d.months)}</div>`)
    + (d.budget === null && d.latest.rows.length === 0 ? '' : `<div class="prp-more">${meterCard(d.budget)}${_latest(d.latest)}</div>`);
}

// In, out and real cost, by whatever the table is by: the one table of records.
function _moneyTable(table) {
  const columns = listColumns(table);
  return `<div class="card rt rt-money">${cardHead(table.title)}${recordHead(table)}${table.rows.map(row => `<div class="row"><div class="body"><div class="t">${esc(row.name)}</div><div class="m">${esc(row.line)}</div>${recordCells(row, columns)}</div>`
    + `<div class="amt">${esc(row.amount_text)}<small>${esc(row.small_text)}</small></div></div>`).join('')}</div>`;
}

function _latest(latest) {
  if (latest.rows.length === 0) return '';
  return `<div class="card">${cardHead(latest.title)}<div class="list">${latest.rows.map(row => `<div class="row">${chip(row.icon)}<div class="body"><div class="t">${esc(row.title)}</div><div class="m">${esc(row.line)}</div></div>`
    + `<div class="amt">${esc(row.amount_text)}${row.small_text === '' ? '' : `<small>${esc(row.small_text)}</small>`}</div></div>`).join('')}</div>`
    + (_object(latest.link) ? button(latest.link.label, { iconName: 'list', data: { go: latest.link.go, month: latest.link.month } }) : '') + '</div>';
}

// ── Loading ───────────────────────────────────────────────────────────────────

async function _load() {
  const ticket = ++_ticket, id = state.projectPage.id;
  state.projectPage = { ...state.projectPage, status: 'loading', data: null, message: '' };
  _repaint();
  const response = await LedgerAPI.viewProject(id);
  // Another project was opened while this was on its way.
  if (ticket !== _ticket || state.projectPage.id !== id) return;
  const problem = response.ok !== true ? response.message : projectPageReadable(response.data) ? '' : UNREADABLE;
  state.projectPage = { id, status: problem === '' ? 'ok' : 'failed', data: problem === '' ? response.data : null, message: problem };
  _repaint();
}

// The answer may arrive after the user has moved to another place.
function _repaint() {
  if (state.section === 'projects' && state.projectPage.id !== '' && _mount !== null) draw('projects', renderProjectPage, _mount);
}
