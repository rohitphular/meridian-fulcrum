import { state } from '../core/state.js';
import { el, esc } from '../core/utils.js';
import { readSession } from '../core/auth.js';
import { cardHead, badge, card, message, button, facts, icon } from '../core/ui.js';
import { about } from './settings-sync.js';

// Settings → what a row opens (1.7): the choices of a setting, Exchange rates,
// and About (how the app is, its technical details, App problems). Each
// returns HTML; settings.js puts the cards of the row chosen on the page,
// under the row's own name, and attaches their events.

// What a card is called and says, in the server's words (`card_words`); a
// server from before 0.53 sends none, and the word the page had is used.
const _words = (s, key) => {
  const words = s?.data?.card_words?.[key];
  return words !== null && typeof words === 'object' ? words : {};
};
const _word = (words, key, fallback) => (typeof words[key] === 'string' && words[key] !== '' ? words[key] : fallback);

// ── A setting's choices ───────────────────────────────────────────────────────

// One of a list is saved by the press that chooses it; several are ticked, then saved. The choices, and the sentence
// about what the setting is for, are the server's.
export function choiceCard(s, key) {
  if (s.status !== 'ok') return '';
  const row = s.data.settings.find(one => one.key === key);
  if (row === undefined) return '';
  const hint = typeof row.hint === 'string' && row.hint !== '' ? `<p class="set-hint">${esc(row.hint)}</p>` : '';
  if (row.input === '' || !Array.isArray(row.options)) return card('', hint + `<p class="mut">${esc(row.text)}</p>`);
  if (row.input === 'many') return card('', hint + _many(row, (typeof s.draft === 'string' ? s.draft : row.value).split(',')) + `<div class="ctl">${button('Save', { id: 'setSave', iconName: 'check', variant: 'primary', data: { key: row.key } })}</div>`);
  return card('', hint + `<div class="set-opts" role="radiogroup" aria-label="${esc(row.label)}">${row.options.map(o => `<button type="button" role="radio" aria-checked="${o.value === row.value}" data-key="${esc(row.key)}" data-choose="${esc(o.value)}">${icon(o.value === row.value ? 'check' : '')}<span>${esc(o.label)}</span></button>`).join('')}</div>`);
}

// Several of a list: a tick each (0.90). What is ticked is kept and sent as the values with commas between.
const _many = (row, chosen) => `<fieldset class="set-many" id="setMany" data-of="${esc(row.key)}"><legend class="vh">${esc(row.label)}</legend>`
  + `${row.options.map(o => `<label><input type="checkbox" data-many="${esc(o.value)}"${chosen.includes(o.value) ? ' checked' : ''}>${esc(o.label)}</label>`).join('')}</fieldset>`;
export const manyChosen = () => [...(el('setMany')?.querySelectorAll('input[data-many]') ?? [])].filter(box => box.checked).map(box => box.dataset.many).join(',');

// ── Exchange rates ────────────────────────────────────────────────────────────

// What a rate is for in one sentence, then facts in labelled rows (how fresh
// the rates are, the daily fetch, the dates with none) with the button that
// deals with each beside it, then the table. Every word is the server's: the
// headings read as sentences (what one unit of the display currency buys,
// what one unit of the other is worth) and the cells carry their own signs
// (0.54: no heading is a bare "per one" any more).
export function ratesCard(s) {
  if (s.status !== 'ok') return '';
  const r = s.data.rates;
  const w = _words(s, 'rates');
  const said = text => (typeof text === 'string' ? text : '');
  // The server says whether there is something to fetch, and what the button is called (0.49).
  const canFetch = typeof r.can_fetch === 'boolean' ? r.can_fetch : r.has_today !== true;
  const fetch = canFetch ? button(_word(r, 'fetch_label', 'Fetch today\u2019s rates'), { id: 'ratesFetch', iconName: 'sync' }) : '';
  const missing = said(r.missing_text);
  const rows = [[_word(w, 'as_of_label', 'Latest rates'), `<span${r.stale === true ? ' class="neg"' : ''}>${esc(r.as_of_text)}</span>${r.source === '' ? '' : ' ' + badge(r.source)}`
    + (r.stale === true ? `<br><span class="mut">${esc(r.stale_text)}</span>` : '') + (missing !== '' || fetch === '' ? '' : `<div class="ctl rate-act">${fetch}</div>`)]];
  // The dates a transaction is on that no rate reaches: what that means, which they are, and the button that looks for them.
  if (missing !== '') rows.push([_word(w, 'missing_label', 'Dates with no rate'), `<span class="neg">${esc(missing)}</span>`
    + (said(r.missing_days_text) === '' ? '' : `<br><span class="mut">${esc(r.missing_days_text)}</span>`) + (fetch === '' ? '' : `<div class="ctl rate-act">${fetch}</div>`)]);
  const columns = Array.isArray(r.columns) ? r.columns.filter(column => column !== null && typeof column === 'object' && typeof column.key === 'string' && typeof column.label === 'string') : [];
  const cell = (row, column) => said(row[column.key + '_text']);
  const table = r.rows.length === 0 || columns.length === 0
    ? `<p class="mut">${esc(r.empty_text)}</p>`
    : `<div class="scroll"><table class="rate-t" aria-label="${esc(_word(w, 'latest_title', 'What each currency is worth'))}"><thead><tr>${columns.map(column => `<th scope="col"${column.numeric === true ? ' class="n"' : ''}>${esc(column.label)}</th>`).join('')}</tr></thead>`
      + `<tbody>${r.rows.map(row => `<tr>${columns.map((column, at) => (at === 0 ? `<th scope="row">${esc(cell(row, column))}</th>` : `<td${column.numeric === true ? ' class="n"' : ''} data-label="${esc(column.label)}">${esc(cell(row, column))}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
  return card('', (said(r.intro) === '' ? '' : `<p class="rate-intro">${esc(r.intro)}</p>`) + facts(rows)
    + `<h3 class="set-sub">${esc(_word(w, 'latest_title', 'What each currency is worth'))}</h3>${table}` + about(s, [said(r.about_text)]));
}

// ── About ─────────────────────────────────────────────────────────────────────

// Display only, on the row of Lock now: how long the session on this device has left.
export function sessionText() {
  const session = readSession();
  if (session === null) return '';
  const minutes = Math.max(0, Math.floor((Date.parse(session.expires_at) - Date.now()) / 60000));
  const hours = Math.floor(minutes / 60);
  return `Locks by itself in ${hours > 0 ? `${hours} h ` : ''}${minutes % 60} min`;
}

// How the app is, in a word; what went wrong lately; and behind one line the technical details. `c` is
// state.connection, what the server says it is, asked for when this is opened (settings.js).
export function aboutCard(s, c) {
  const w = _words(s, 'about');
  const well = c.status === 'failed' ? message('err', c.message) + `<div class="ctl">${button('Try again', { id: 'connectionRetry', iconName: 'sync', variant: 'primary' })}</div>`
    : c.status !== 'ok' ? `<p class="mut" role="status">${esc(_word(w, 'checking', 'Checking\u2026'))}</p>`
      : (s.data.problems?.count ?? 0) > 0 ? '' : `<p class="set-well pos">${icon('check')}${esc(_word(w, 'well', 'Working normally'))}</p>`;
  const rows = (c.status === 'ok' ? [['Version', esc(c.data.version)], ['Environment', esc(c.data.environment)]] : [])
    .concat((Array.isArray(w.rows) ? w.rows : []).filter(row => row !== null && typeof row === 'object' && typeof row.label === 'string' && typeof row.text === 'string').map(row => [row.label, esc(row.text)]));
  return card('', `<div id="conCard">${well}</div>`) + ((s.data.problems?.count ?? 0) > 0 ? problemsCard(s) : '')
    + `<details class="how set-tech" id="setTech"><summary>${esc(_word(w, 'details_label', 'Technical details'))}</summary><div class="how-b">${facts(rows)}</div></details>`;
}

// ── App problems ──────────────────────────────────────────────────────────────

export function problemsReadable(p) {
  return p !== null && typeof p === 'object' && ['title', 'hint', 'list_label', 'empty_text', 'count_text'].every(key => typeof p[key] === 'string') && Number.isInteger(p.count)
    && Array.isArray(p.rows) && p.rows.every(row => row !== null && typeof row === 'object' && typeof row.message === 'string' && typeof row.meta_text === 'string')
    && (p.clear === null || (typeof p.clear === 'object' && ['label', 'ask', 'yes_label', 'no_label'].every(key => typeof p.clear[key] === 'string')));
}

// What went wrong in the app lately, as the server lists it (0.35): how many
// in the last days, the latest few, and Clear. Every word is the server's; an
// answer without the card (an older server) draws nothing.
export function problemsCard(s) {
  if (s.status !== 'ok' || !problemsReadable(s.data.problems)) return '';
  const p = s.data.problems;
  const rows = p.rows.map(row => `<li class="row"><div class="body"><div class="t">${esc(row.message)}</div><div class="m">${esc(row.meta_text)}</div></div></li>`).join('');
  const clear = p.clear === null ? ''
    : s.clearing === true
      ? `<div class="row-acts prob-acts"><span class="tx-ask" id="probAsk">${esc(p.clear.ask)}</span>${button(p.clear.yes_label, { id: 'probYes', iconName: 'trash', variant: 'danger' })}${button(p.clear.no_label, { id: 'probNo', iconName: 'x' })}</div>`
      : `<div class="row-acts prob-acts">${button(p.clear.label, { id: 'probClear', iconName: 'trash' })}</div>`;
  return `<div class="card prob" id="probCard">${cardHead(p.title)}`
    + `<p class="prob-count">${esc(p.rows.length === 0 ? p.empty_text : p.count_text)}</p>`
    + (rows === '' ? '' : `<ul class="list prob-list" aria-label="${esc(p.list_label)}">${rows}</ul>`)
    + clear + about(s, [p.hint]) + '</div>';
}
