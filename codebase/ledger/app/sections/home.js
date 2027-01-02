import { state } from '../core/state.js';
import { draw } from '../core/paint.js';
import { LedgerAPI } from '../core/api.js';
import { el, esc, runMode } from '../core/utils.js';
import { pageHead, card, chip, message, button, icon, cardHead, badge, disclosure, infoButton, warning, progressBar } from '../core/ui.js';
import { isOlder, heldText } from '../core/months.js';
import { goalsCard, shownAttention } from '../core/attention.js';
import { quotesPanel, attachQuotes } from './home-quotes.js';

let _mount = null;
let _ticket = 0;

// The month in one view, exactly as view_home sends it: every figure, label,
// share and bar width is the server's. Nothing is added up or compared here.
export function renderHome(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="homeRoot">${homePage(state.home, shownAttention())}</div>`;
  _attachEvents();
  attachQuotes(state.home.data?.quotes ?? null);
  if (state.home.status === 'idle') _load();
}

// `attention` is view_attention's answer (core/attention.js), or null: the
// Goals card is drawn from it when there is an open goal.
export function homePage(h, attention = null) {
  if (h.status === 'failed') {
    return pageHead('Home') + card('', message('err', h.message) + button('Try again', { id: 'homeRetry', iconName: 'sync', variant: 'primary' }));
  }
  if (h.status !== 'ok') return pageHead('Home') + card('', '<p class="mut" role="status">Loading the month…</p>');
  const d = h.data;
  // Composition (0.56): what is left of the month and its four figures, side by
  // side and as tall as each other; the sentences about them; then where the
  // money went, the longer history and the goals.
  return quotesPanel(d.quotes ?? null) + pageHead(d.title)
    + (d.note === '' ? '' : warning(d.note, d.note_link))
    + _now(safeCard(d.safe), debtCard(d.debt))
    + `<div class="home-top">${_hero(d)}${tilesCard(d.tiles)}</div>`
    + cardsNote(d.cards_paid)
    + cardsNote(d.rounding)
    + disclosure(d.how, { className: 'home-how' })
    + (d.borrowed.warning ? `<div class="msg warn" role="status">${icon('info')}<div><b>${esc(d.borrowed.title)}</b> ${esc(d.borrowed.detail)}</div></div>` : '')
    + `<div class="home-low">${_where(d.where)}${worthCard(d.worth_by_month)}${goalsCard(attention)}${earlierCard(d, runMode())}</div>`;
}

// Where a figure leads, as the server names it (core/places.js reads the
// link), on its month when it is another's. '' from a server that names none.
const _go = (go, month = '') => (typeof go !== 'string' || go === '' ? '' : ` data-go="${esc(go)}"${month === '' ? '' : ` data-month="${esc(month)}"`}`);
// A figure that leads somewhere is a button; one that leads nowhere is text.
const _link = (go, className, inner, said = '') => (_go(go) === '' ? `<div class="${className}">${inner}</div>` : `<button type="button" class="lk ${className}"${_go(go)}${said === '' ? '' : ` aria-label="${esc(said)}"`}>${inner}</button>`);
// A figure under its name. With an explanation (`info`, 1.17) the name and its "i" stand in a line above the button, since
// a button cannot hold another; the button then says the name to a screen reader.
function _figure(item, name, className, inner, said) {
  const info = infoButton(item.info);
  if (info === '') return _link(item.go, className, `<span class="eyebrow">${esc(name)}</span>${inner}`);
  return `<div class="fig"><div class="fig-h"><span class="eyebrow">${esc(name)}</span>${info}</div>${_link(item.go, className, inner, `${name}: ${said}`.trim())}</div>`;
}
// A row that leads somewhere: pressed as a whole, by the keyboard too.
const _row = (go, inner) => (_go(go) === '' ? `<div class="row">${inner}</div>` : `<div class="row tap" role="button" tabindex="0"${_go(go)}>${inner}</div>`);

// The month's four figures, each beside a column for each of a few months. The
// figure opens the transactions it is made of; a column, those of its month.
export function tilesCard(tiles) {
  // One long amount (rupees) puts every icon over its words, so the four are laid out alike.
  const long = tiles.some(tile => /.{8}/.test(tile.text ?? ''));
  return `<div class="card home-tiles${long ? ' long' : ''}">${tiles.map(tile => {
    const months = Array.isArray(tile.months) ? tile.months : [];
    const columns = months.map(one => `<button type="button"${one.current ? ' class="on"' : ''}${_go(tile.go, one.month)} aria-label="${esc(`${tile.label}, ${one.name}: ${one.text}`)}" title="${esc(one.text)}"><span class="col">${one.percent === '0.00' ? '' : `<i style="height:${esc(one.percent)}%"></i>`}</span><span>${esc(one.label)}</span></button>`).join('');
    return `<div class="ht k-${esc(tile.key)}">` + _link(tile.go, 'ht-f', `<span class="chip">${icon(tile.icon ?? 'dot')}</span><span class="ht-t"><span class="ht-l">${esc(tile.label)}</span><b class="${esc(tile.tone)}">${esc(tile.text)}</b><small>${esc(tile.before_text ?? '')}</small></span>`)
      + (columns === '' ? '' : `<div class="ht-m">${columns}</div>`) + '</div>';
  }).join('')}</div>`;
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
  const rows = worth.rows.map(row => _row(row.go, `<div class="body"><div class="t">${esc(row.label)}</div>`
    + `<div class="bar"><i${row.negative ? ' class="over"' : ''} style="width:${esc(row.percent)}%"></i></div></div>`
    + `<div class="amt${row.negative ? ' neg' : ''}">${esc(row.text)}<small>${esc(row.change_text)}</small></div>`)).join('');
  const warns = (worth.old ? message('warn', worth.old_text) : '') + (worth.note === '' ? '' : message('warn', worth.note));
  // One month is one line, not a list of one (0.46): the server's sentence for it.
  if (typeof worth.single_text === 'string' && worth.single_text !== '') {
    return `<div class="card home-worth home-worth-one">${cardHead(worth.title, { meta: typeof worth.meta === 'string' ? worth.meta : '' })}${warns}<p class="home-one">${esc(worth.single_text)}</p></div>`;
  }
  return `<div class="card home-worth">${cardHead(worth.title, { meta: typeof worth.meta === 'string' ? worth.meta : '' })}${warns}`
    + `<div class="list" role="group" aria-label="${esc(worth.label)}">${rows}</div>${disclosure(worth.how)}</div>`;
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

// What can be spent before the next pay day, first on the screen (0.90): the figure and its line, then what it is made
// of. Nothing from a server that sends none, or on a month that is not this one.
export function safeCard(safe) {
  if (safe === null || typeof safe !== 'object' || typeof safe.text !== 'string' || !Array.isArray(safe.rows)) return '';
  const link = safe.hint_link ?? null;
  return `<section class="card home-safe" aria-label="${esc(safe.title)}">`
    + _figure(safe, safe.title, 'hero-main', `<b class="big ${esc(safe.tone)}">${esc(safe.text)}</b><span class="safe-line${safe.tone === 'neg' ? ' neg' : ''}">${esc(safe.line)}</span>`, [safe.text, safe.line].join(' '))
    + `<dl class="safe-rows">${safe.rows.map(row => `<div><dt>${esc(row.label)}${(row.note ?? '') === '' ? '' : ` <small>${esc(row.note)}</small>`}</dt><dd>${esc(row.text)}</dd></div>`).join('')}</dl>`
    + (safe.note === '' ? '' : `<p class="hint">${esc(safe.note)}</p>`)
    + (safe.hint === '' ? '' : `<p class="hint">${esc(safe.hint)}${link === null ? '' : ` <button type="button" class="link"${_go(link.section)}>${esc(link.label)}</button>`}</p>`) + '</section>';
}

// How far the debts are (0.92): the month they end in, the share that is gone, and what to pay this month.
export function debtCard(debt) {
  if (debt === null || typeof debt !== 'object' || typeof debt.text !== 'string' || typeof debt.advice !== 'string') return '';
  const bar = debt.bar ?? null;
  return `<section class="card home-debt" aria-label="${esc(debt.title)}">`
    + _figure(debt, debt.title, 'hero-main', `<b class="big">${esc(debt.text)}</b><span class="safe-line${debt.tone === 'neg' ? ' neg' : ''}">${esc(debt.line)}</span>`, [debt.text, debt.line].join(' '))
    + (bar === null ? '' : `<div class="debt-bar">${progressBar(bar)}<p class="m"><span>${esc(bar.text)}</span>${bar.note === '' ? '' : `<span>${esc(bar.note)}</span>`}</p></div>`)
    + (debt.advice === '' ? '' : `<p class="debt-do">${esc(debt.advice)}</p>`) + '</section>';
}

// Today's two cards side by side, or the one there is across the screen.
const _now = (safe, debt) => (safe === '' || debt === '' ? safe + debt : `<div class="home-now">${safe}${debt}</div>`);

// Left over leads, net worth beside it; under them the bar with its legend,
// or the sentence that stands in for it.
function _hero(d) {
  const left = d.left_over, worth = d.net_worth, bar = d.bar;
  const held = heldText(d) !== '';
  const pill = left.status_text === '' ? '' : `<span class="pill ${esc(left.tone)}">${icon(left.status_icon)}${esc(left.status_text)}</span>`;
  const segments = bar.parts.map(part => (part.show ? `<i class="a-${esc(part.key)}" style="flex:${esc(part.percent)}"${_go(part.go)}></i>` : '')).join('');
  // Beside each name the server's share of the bar (0.43); the amounts are on the tiles and in Left over. A part that is not in the bar keeps its amount.
  const legend = bar.parts.map(part => _link(part.go, 'lg', `<i class="a-${esc(part.key)}"></i>${esc(part.label)} <b>${esc(typeof part.share_text === 'string' && part.share_text !== '' ? part.share_text : part.text)}</b>`)).join('');
  return `<div class="card hero home-hero"><div class="hero-top">`
    + _figure(left, left.label, 'hero-main', `<b class="big ${esc(left.tone)}">${esc(left.text)}</b>${pill}`, [left.text, left.status_text].join(' '))
    + _figure(worth, worth.label, 'hero-side', `<b>${esc(worth.text)}</b><small>${esc(worth.note)}</small>`, [worth.text, worth.note].join(' ')) + '</div>'
    + (bar.show
      ? `<div class="alloc" role="img" aria-label="${esc(bar.label)}">${segments}</div><div class="legend">${legend}</div>`
      : `<p class="mut home-none">${esc(bar.empty_text)}</p>${held ? '' : `<div class="ctl">${button(bar.add_label, { id: 'homeAdd', iconName: 'plus', variant: 'primary', data: typeof bar.add_section === 'string' ? { go: bar.add_section } : {} })}</div>`}`)
    + '</div>';
}

function _where(where) {
  if (where.rows.length === 0) return '';
  const split = where.split.map(piece => (piece.strong ? (_go(piece.go) === '' ? `<b>${esc(piece.text)}</b>` : `<a href="#" class="in"${_go(piece.go)}>${esc(piece.text)}</a>`) : esc(piece.text))).join('');
  return `<div class="card">${cardHead(where.title)}${split === '' ? '' : `<p class="sub home-split">${split}</p>`}<div class="list home-where">${where.rows.map(_whereRow).join('')}</div></div>`;
}

function _whereRow(row) {
  return _row(row.go, chip(row.icon, row.tone)
    + `<div class="body"><div class="t">${esc(row.label)}${row.badge === '' ? '' : ' ' + badge(row.badge, row.tone)}</div>`
    + `<div class="bar"><i class="b-${esc(row.tone)}" style="width:${esc(row.bar)}%"></i></div></div>`
    + `<div class="amt">${esc(row.text)}${row.share_text === '' ? '' : `<small>${esc(row.share_text)}</small>`}</div>`);
}

function _attachEvents() {
  el('homeRoot').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b !== null && b.id === 'homeRetry') { _load(); return; }
    if (b !== null && b.id === 'homeGoals') { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: 'goals' } })); return; }
    if (b !== null && b.id === 'homeAdd') document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go || 'add' } }));
    else if (e.target.closest('[data-go]') !== null) { e.preventDefault(); _follow(e.target.closest('[data-go]')); }
  });
  // A row is pressed with Enter or the space bar, as a button is.
  el('homeRoot').addEventListener('keydown', e => {
    if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.matches('.row[data-go]')) return;
    e.preventDefault();
    _follow(e.target);
  });
}

// Opens the place a figure names. `from` puts Home at the head of its trail.
function _follow(node) {
  document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: node.dataset.go, month: node.dataset.month ?? '', from: 'home' } }));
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
