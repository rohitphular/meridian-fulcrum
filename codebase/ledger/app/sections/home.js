import { state } from '../core/state.js';
import { draw } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc, runMode } from '../core/utils.js';
import { pageHead, card, chip, message, button, icon, statStrip, cardHead, badge, disclosure, warning } from '../core/ui.js';
import { isOlder, heldText } from '../core/months.js';
import { attentionCard, goalsCard, followItem, itemAt, openAttention, shownAttention } from '../core/attention.js';

let _mount = null;
let _ticket = 0;

// The month in one view, exactly as view_home sends it: every figure, label,
// share and bar width is the server's. Nothing is added up or compared here.
export function renderHome(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="homeRoot">${homePage(state.home, shownAttention())}</div>`;
  _attachEvents();
  if (state.home.status === 'idle') _load();
}

// `attention` is view_attention's answer (core/attention.js), or null: the
// card of what needs attention and the Goals card are drawn from it, each only when
// the server sent something for it.
export function homePage(h, attention = null) {
  if (h.status === 'failed') {
    return pageHead('Home') + card('', message('err', h.message) + button('Try again', { id: 'homeRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (h.status !== 'ok') return pageHead('Home') + card('', '<p class="mut" role="status">Loading the month…</p>');
  const d = h.data;
  // Composition (0.42): the month's own figures lead (A); what needs doing and
  // the goals follow (B); then where the money went and the longer history (C).
  // On a wide window B stands beside A and C instead of over them, and with no
  // B the history stands beside the figures.
  const aside = attentionCard(attention) + goalsCard(attention);
  return pageHead(d.title)
    + (d.note === '' ? '' : warning(d.note, d.note_link))
    + `<div class="home-grid${aside === '' ? ' solo' : ''}"><div class="home-a">`
    + _hero(d)
    + statStrip(d.tiles, { className: 'home-tiles' })
    + cardsNote(d.cards_paid)
    + cardsNote(d.rounding)
    + disclosure(d.how, { className: 'home-how' })
    + (d.borrowed.warning ? `<div class="msg warn" role="status">${icon('info')}<div><b>${esc(d.borrowed.title)}</b> ${esc(d.borrowed.detail)}</div></div>` : '')
    + '</div>'
    + (aside === '' ? '' : `<div class="home-b">${aside}</div>`)
    + `<div class="home-c">${_where(d.where)}${worthCard(d.worth_by_month)}${earlierCard(d, runMode())}</div></div>`;
}

// Under the tiles, the server's sentence about what was paid to cards: it is in
// no figure, because what was bought on them is already Spending. Nothing is
// drawn when nothing was paid, or from a server that does not send it.
// The part of a loan's repayments that paid interest already in Spending
// (`cost_repaid`) explains Debt repaid and is nothing to act on: since 0.52 it
// is a line of the server's `how`, behind the disclosure under the tiles.
export function cardsNote(paid) {
  if (paid === null || typeof paid !== 'object' || paid.show !== true || typeof paid.note !== 'string' || paid.note === '') return '';
  return `<p class="sub home-cards">${esc(paid.note)}</p>`;
}

// Net worth at each month end, newest first, as the report has it: the month,
// a bar whose length the server worked out, the figure, and the change from
// the month before in words. Nothing is drawn until a sync has written the
// report, or from a server that does not send it.
export function worthCard(worth) {
  if (worth === null || typeof worth !== 'object' || worth.show !== true || !Array.isArray(worth.rows) || worth.rows.length === 0) return '';
  const rows = worth.rows.map(row => `<div class="row" role="listitem"><div class="body"><div class="t">${esc(row.label)}</div>`
    + `<div class="bar"><i${row.negative ? ' class="over"' : ''} style="width:${esc(row.percent)}%"></i></div></div>`
    + `<div class="amt${row.negative ? ' neg' : ''}">${esc(row.text)}<small>${esc(row.change_text)}</small></div></div>`).join('');
  const warns = (worth.old ? message('warn', worth.old_text) : '') + (worth.note === '' ? '' : message('warn', worth.note));
  // One month is one line, not a list of one (0.46): the server's sentence for it.
  if (typeof worth.single_text === 'string' && worth.single_text !== '') {
    return `<div class="card home-worth home-worth-one">${cardHead(worth.title, { meta: typeof worth.meta === 'string' ? worth.meta : '' })}${warns}<p class="home-one">${esc(worth.single_text)}</p></div>`;
  }
  return `<div class="card home-worth">${cardHead(worth.title, { meta: typeof worth.meta === 'string' ? worth.meta : '' })}${warns}`
    + `<div class="list" role="list" aria-label="${esc(worth.label)}">${rows}</div>${disclosure(worth.how)}</div>`;
}

// The months that have left the sheet, as the report has them. Drawn only on
// a phone: in Local any month can be opened from Postgres with the month
// picker. Nothing is drawn until the server sends a month.
export function earlierCard(d, mode) {
  const rows = Array.isArray(d.earlier_months) ? d.earlier_months : [];
  const words = d.earlier;
  if (mode === 'local' || rows.length === 0 || words === null || typeof words !== 'object') return '';
  const head = words.columns.map((label, i) => `<th${i === 0 ? '' : ' class="n"'} scope="col">${esc(label)}</th>`).join('');
  const body = rows.map(row => `<tr><th scope="row">${esc(row.label)}</th>${row.cells.map(cell => `<td class="n ${esc(cell.tone)}">${esc(cell.text)}</td>`).join('')}</tr>`).join('');
  return `<div class="card home-earlier">${cardHead(words.title)}<p class="hint home-earlier-sub">${esc(words.sub)}</p>`
    + (words.old ? message('warn', words.old_text) : '')
    + (words.note === '' ? '' : message('warn', words.note))
    + `<div class="scroll" tabindex="0" role="region" aria-label="${esc(words.title)}"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div></div>`;
}

// Left over leads, net worth beside it; under them the bar with its legend,
// or the sentence that stands in for it.
function _hero(d) {
  const left = d.left_over, worth = d.net_worth, bar = d.bar;
  const held = heldText(d) !== '';
  const pill = left.status_text === '' ? '' : `<span class="pill ${esc(left.tone)}">${icon(left.status_icon)}${esc(left.status_text)}</span>`;
  const segments = bar.parts.map(part => (part.show ? `<i class="a-${esc(part.key)}" style="flex:${esc(part.percent)}"></i>` : '')).join('');
  // Beside each name the server's share of the bar (0.43); the amounts are on the tiles and in Left over. A part that is not in the bar keeps its amount.
  const legend = bar.parts.map(part => `<span><i class="a-${esc(part.key)}"></i>${esc(part.label)} <b>${esc(typeof part.share_text === 'string' && part.share_text !== '' ? part.share_text : part.text)}</b></span>`).join('');
  return `<div class="card hero home-hero"><div class="hero-top">`
    + `<div><span class="eyebrow">${esc(left.label)}</span><b class="big ${esc(left.tone)}">${esc(left.text)}</b>${pill}</div>`
    + `<div class="hero-side"><span class="eyebrow">${esc(worth.label)}</span><b>${esc(worth.text)}</b><small>${esc(worth.note)}</small></div></div>`
    + (bar.show
      ? `<div class="alloc" role="img" aria-label="${esc(bar.label)}">${segments}</div><div class="legend">${legend}</div>`
      : `<p class="mut home-none">${esc(bar.empty_text)}</p>${held ? '' : `<div class="ctl">${button(bar.add_label, { id: 'homeAdd', iconName: 'plus', variant: 'primary', data: typeof bar.add_section === 'string' ? { go: bar.add_section } : {} })}</div>`}`)
    + '</div>';
}

function _where(where) {
  if (where.rows.length === 0) return '';
  const split = where.split.map(piece => (piece.strong ? `<b>${esc(piece.text)}</b>` : esc(piece.text))).join('');
  return `<div class="card">${cardHead(where.title)}${split === '' ? '' : `<p class="sub home-split">${split}</p>`}<div class="list home-where">${where.rows.map(_whereRow).join('')}</div></div>`;
}

function _whereRow(row) {
  return `<div class="row">${chip(row.icon, row.tone)}`
    + `<div class="body"><div class="t">${esc(row.label)}${row.badge === '' ? '' : ' ' + badge(row.badge, row.tone)}</div>`
    + `<div class="bar"><i class="b-${esc(row.tone)}" style="width:${esc(row.bar)}%"></i></div></div>`
    + `<div class="amt">${esc(row.text)}${row.share_text === '' ? '' : `<small>${esc(row.share_text)}</small>`}</div></div>`;
}

function _attachEvents() {
  el('homeRoot').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b !== null && b.id === 'homeRetry') { _load(); return; }
    // What needs attention: a row leads where the server says; "and N more" opens the whole list.
    if (b !== null && b.dataset.att !== undefined) { followItem(itemAt(shownAttention(), b.dataset.att, b.dataset.index)); return; }
    if (b !== null && b.id === 'homeAttMore') { openAttention(); return; }
    if (b !== null && b.id === 'homeGoals') { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'goals' } })); return; }
    if (b !== null && b.id === 'homeAdd') document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go || 'add' } }));
  });
}

export function homeReadable(data) {
  const figure = value => value !== null && typeof value === 'object' && typeof value.text === 'string';
  return data !== null && typeof data === 'object' && typeof data.title === 'string' && typeof data.note === 'string'
    && figure(data.left_over) && figure(data.net_worth) && Array.isArray(data.tiles)
    && data.bar !== null && typeof data.bar === 'object' && Array.isArray(data.bar.parts)
    && data.borrowed !== null && typeof data.borrowed === 'object'
    && data.where !== null && typeof data.where === 'object' && Array.isArray(data.where.rows) && Array.isArray(data.where.split);
}

async function _load() {
  const ticket = ++_ticket;
  state.home = { status: 'loading', data: null, message: '' };
  _repaint();
  // A month the sheet no longer holds is read from Postgres by the local job.
  const response = isOlder() ? await LedgerAPI.localHome(state.month) : await LedgerAPI.viewHome(state.month ?? '');
  // The month was changed while this was on its way: the newer request draws the screen.
  if (ticket !== _ticket) return;
  const data = response.ok === true ? response.data : null;
  state.home = homeReadable(data)
    ? { status: 'ok', data, message: '' }
    : { status: 'failed', data: null, message: response.ok === true ? 'The server sent an answer the app could not read. Try again.' : response.message };
  _repaint();
}

// The answer may arrive after the user has moved to another section.
function _repaint() {
  if (state.section === 'home' && _mount !== null) draw('home', renderHome, _mount);
}
