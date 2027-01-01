import { state } from '../core/state.js';
import { el, esc } from '../core/utils.js';
import { readSession } from '../core/auth.js';
import { cardHead, badge, card, message, button, facts, icon, segmented } from '../core/ui.js';
import { sampleField } from '../core/combo.js';
import { THEMES, MODES, chosenMode, chosenTheme, shownMode } from '../core/themes.js';
import { about } from './settings-sync.js';

// Settings → the cards drawn from view_settings alone (0.53; they were part of
// settings.js): Preferences, Exchange rates, Lock and sign-in, Connection,
// Import and App problems. Each returns HTML; settings.js puts the cards of
// the section chosen on the page and attaches their events.

// What a card is called and says, in the server's words (`card_words`); a
// server from before 0.53 sends none, and the word the page had is used.
const _words = (s, key) => {
  const words = s?.data?.card_words?.[key];
  return words !== null && typeof words === 'object' ? words : {};
};
const _word = (words, key, fallback) => (typeof words[key] === 'string' && words[key] !== '' ? words[key] : fallback);

// ── Preferences ───────────────────────────────────────────────────────────────

// The settings themselves: the display currency, the home timezone. Each row
// the server marks as changeable has Change; its field is drawn in its place.
export function preferencesCard(s) {
  if (s.status !== 'ok') return '';
  const rows = s.data.settings.map(row => [row.label, s.editing === row.key ? _editor(row) : _shown(row)]);
  return card(_word(_words(s, 'preferences'), 'title', 'Preferences'), facts(rows));
}

function _shown(row) {
  return `${esc(row.text)}${row.input === '' ? '' : ` <button type="button" class="link" data-edit="${esc(row.key)}" aria-label="Change ${esc(row.label)}">${icon('pencil')}Change</button>`}`;
}

// The field for one setting; its choices come from the server.
function _editor(row) {
  // What has been typed or chosen so far (kept through a redraw), else the stored value.
  const value = typeof state.settings.draft === 'string' ? state.settings.draft : row.value;
  const hinted = typeof row.hint === 'string' && row.hint !== '';
  const tied = hinted ? ' aria-describedby="setHint"' : '';
  const field = row.input === 'many' ? _many(row, value.split(','), tied) : row.input === 'choice'
    ? `<select id="setValue" aria-label="${esc(row.label)}"${tied}>${row.options.map(o => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
    : `<input id="setValue" inputmode="decimal" autocomplete="off" aria-label="${esc(row.label)}"${tied} enterkeyhint="done" value="${esc(value)}">`;
  return `<div class="ctl">${field}${button('Save', { id: 'setSave', iconName: 'check', variant: 'primary', data: { key: row.key } })}${button('Cancel', { id: 'setCancel', iconName: 'x' })}</div>`
    + (hinted ? `<p class="hint" id="setHint">${esc(row.hint)}</p>` : '');
}

// Several of a list: a tick each (0.90). What is ticked is kept and sent as the values with commas between.
const _many = (row, chosen, tied) => `<fieldset class="set-many" id="setMany"${tied}><legend class="vh">${esc(row.label)}</legend>`
  + `${row.options.map(o => `<label><input type="checkbox" data-many="${esc(o.value)}"${chosen.includes(o.value) ? ' checked' : ''}>${esc(o.label)}</label>`).join('')}</fieldset>`;
export const manyChosen = () => [...(el('setMany')?.querySelectorAll('input[data-many]') ?? [])].filter(box => box.checked).map(box => box.dataset.many).join(',');

// ── Appearance ────────────────────────────────────────────────────────────────

// The mode and the theme of this device (core/themes.js, 0.96). A sample wears its own theme: the colours in it
// are the tokens of that theme, in the mode that is showing.
const _sample = theme => `<span class="swatch" data-theme="${shownMode()}" data-palette="${esc(theme.key)}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>`;

export function appearanceCard(s) {
  const w = _words(s, 'appearance'), mode = _word(w, 'mode_label', 'Mode'), theme = _word(w, 'theme_label', 'Theme');
  const themes = THEMES.map(one => ({ key: one.key, label: one.label, sample: _sample(one) }));
  // (Not a table of facts: its edge would cut the open list short.)
  return card(_word(w, 'title', 'Appearance'), `<div class="look"><div><span>${esc(mode)}</span>${segmented(MODES, { value: chosenMode(), name: 'mode', label: mode, id: 'modePick' })}</div>`
    + `<div><span id="themeWord">${esc(theme)}</span>${sampleField('themePick', 'themeWord', themes, chosenTheme(), 'swatch')}</div></div>`);
}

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
  const daily = s.data.daily_fetch === true ? '' : button(_word(w, 'daily_label', 'Turn on the daily fetch'), { id: 'ratesDaily', iconName: 'sync' });
  const missing = said(r.missing_text);
  const rows = [[_word(w, 'as_of_label', 'Latest rates'), `<span${r.stale === true ? ' class="neg"' : ''}>${esc(r.as_of_text)}</span>${r.source === '' ? '' : ' ' + badge(r.source)}`
    + (r.stale === true ? `<br><span class="mut">${esc(r.stale_text)}</span>` : '') + (missing !== '' || fetch === '' ? '' : `<div class="ctl rate-act">${fetch}</div>`)]];
  if (said(r.daily_text) !== '') rows.push([_word(w, 'daily_row_label', 'Daily fetch'), esc(r.daily_text) + (daily === '' ? '' : `<div class="ctl rate-act">${daily}</div>`)]);
  // The dates a transaction is on that no rate reaches: what that means, which they are, and the button that looks for them.
  if (missing !== '') rows.push([_word(w, 'missing_label', 'Dates with no rate'), `<span class="neg">${esc(missing)}</span>`
    + (said(r.missing_days_text) === '' ? '' : `<br><span class="mut">${esc(r.missing_days_text)}</span>`) + (fetch === '' ? '' : `<div class="ctl rate-act">${fetch}</div>`)]);
  const columns = Array.isArray(r.columns) ? r.columns.filter(column => column !== null && typeof column === 'object' && typeof column.key === 'string' && typeof column.label === 'string') : [];
  const cell = (row, column) => said(row[column.key + '_text']);
  const table = r.rows.length === 0 || columns.length === 0
    ? `<p class="mut">${esc(r.empty_text)}</p>`
    : `<div class="scroll"><table class="rate-t" aria-label="${esc(_word(w, 'latest_title', 'What each currency is worth'))}"><thead><tr>${columns.map(column => `<th scope="col"${column.numeric === true ? ' class="n"' : ''}>${esc(column.label)}</th>`).join('')}</tr></thead>`
      + `<tbody>${r.rows.map(row => `<tr>${columns.map((column, at) => (at === 0 ? `<th scope="row">${esc(cell(row, column))}</th>` : `<td${column.numeric === true ? ' class="n"' : ''} data-label="${esc(column.label)}">${esc(cell(row, column))}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
  return card(_word(w, 'title', 'Exchange rates'), (said(r.intro) === '' ? '' : `<p class="rate-intro">${esc(r.intro)}</p>`) + facts(rows)
    + `<h3 class="set-sub">${esc(_word(w, 'latest_title', 'What each currency is worth'))}</h3>${table}` + about(s, [said(r.about_text)]));
}

// ── Lock and sign-in ──────────────────────────────────────────────────────────

// Display only: how long the session on this device has left.
function _sessionText() {
  const session = readSession();
  if (session === null) return 'Locked';
  const minutes = Math.max(0, Math.floor((Date.parse(session.expires_at) - Date.now()) / 60000));
  const hours = Math.floor(minutes / 60);
  return `Unlocked · ends in ${hours > 0 ? `${hours} h ` : ''}${minutes % 60} min`;
}

// The lock, the session on this device, and what sign-in takes (the server's
// rows, in plain ink: off is a choice, not a fault). Nothing here waits for an
// answer: a device that is offline can still be locked.
export function securityCard(s) {
  const w = _words(s, 'security');
  const rows = [[_word(w, 'session_label', 'Session'), esc(_sessionText())]]
    .concat((Array.isArray(w.rows) ? w.rows : []).filter(row => row !== null && typeof row === 'object' && typeof row.label === 'string' && typeof row.text === 'string').map(row => [row.label, esc(row.text)]));
  return card(_word(w, 'title', 'Lock and sign-in'), facts(rows)
    + `<div class="ctl set-acts">${button(_word(w, 'lock_label', 'Lock now'), { id: 'lockNow', iconName: 'lock' })}</div>` + about(s, [w.hint]));
}

// ── Connection ────────────────────────────────────────────────────────────────

// What the server says it is, asked for when the card is drawn (settings.js).
export function connectionCard(c, s) {
  const title = _word(_words(s, 'connection'), 'title', 'Connection');
  if (c.status === 'ok') {
    return card(title, facts([
      ['Backend', `<span class="pos">${icon('check')} Connected</span>`],
      ['Environment', esc(c.data.environment)],
      ['Version', esc(c.data.version)],
    ]));
  }
  if (c.status === 'failed') return card(title, message('err', c.message) + `<div class="ctl">${button('Try again', { id: 'connectionRetry', iconName: 'sync', variant: 'primary' })}</div>`);
  return card(title, '<p class="mut" role="status">Checking the connection…</p>');
}

// ── The way into Import ───────────────────────────────────────────────────────

// The card that opens Import (0.40). Every word, and the screen its button
// opens, is the server's; an answer without the card draws nothing.
export function importCard(s) {
  const c = s.status === 'ok' ? s.data.import : null;
  if (c === null || typeof c !== 'object' || typeof c.title !== 'string' || typeof c.hint !== 'string' || c.action === null || typeof c.action !== 'object') return '';
  return `<div class="card" id="setImport">${cardHead(c.title)}`
    + `<div class="ctl">${button(c.action.label, { iconName: c.action.icon, data: { go: c.action.section } })}</div>${about(s, [c.hint])}</div>`;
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
