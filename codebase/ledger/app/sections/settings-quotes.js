import { LedgerAPI } from '../core/api.js';
import { el, esc } from '../core/utils.js';
import { button, icon, message, showMsg } from '../core/ui.js';
import { focusNext, byAttr } from '../core/paint.js';

// Settings → My quotes (1.8): the two switches and how often a quote changes,
// one form for a new quote, and the list, each with Edit and Delete. Every word
// and every limit is the server's (quotes-core.gs). What is typed is kept in
// `s.quote` until it is saved, whatever draws the screen again:
//   { id, words, who, message, asking }   id '' is the new one; asking, the one Delete was pressed on

const _readable = q => q !== null && typeof q === 'object' && Array.isArray(q.switches) && Array.isArray(q.rows) && Array.isArray(q.every?.options) && q.form !== null && typeof q.form === 'object';
export const blankQuote = () => ({ id: '', words: '', who: '', message: '', asking: '' });
const _kept = s => s.quote ?? blankQuote();

function _form(f, k) {
  const editing = k.id !== '';
  return `<form id="quoteForm" class="form qs-form" autocomplete="off">${k.message === '' ? '' : message('err', k.message)}`
    + `<div class="field"><label for="quoteWords">${esc(editing ? f.words_label : f.new_label)}</label><textarea id="quoteWords" rows="2" maxlength="${esc(f.words_max)}">${esc(k.words)}</textarea></div>`
    + `<div class="qs-who"><div class="field"><label for="quoteWho">${esc(f.who_label)}</label><input id="quoteWho" type="text" maxlength="${esc(f.who_max)}" value="${esc(k.who)}"></div>`
    + `<div class="qs-do">${editing ? button(f.cancel_label, { id: 'quoteNo', iconName: 'x' }) : ''}<button type="submit" class="primary" id="quoteSave">${icon(editing ? 'check' : 'plus')}${esc(editing ? f.save_label : f.add_label)}</button></div></div></form>`;
}

function _row(one, f, k) {
  if (k.id === one.id) return `<li class="qs-r">${_form(f, k)}</li>`;
  const body = `<div class="qs-w">${esc(one.words)}${one.who === '' ? '' : `<small>${esc(one.who)}</small>`}</div>`;
  if (k.asking === one.id) return `<li class="qs-r">${body}<div class="qs-ask"><span>${esc(f.ask)}</span>${button(f.no_label, { id: 'quoteKeep', iconName: 'x' })}${button(f.delete_label, { id: 'quoteYes', iconName: 'trash', variant: 'danger', data: { quote: one.id } })}</div></li>`;
  const act = (label, name, key) => `<button type="button" class="qs-b" data-${key}="${esc(one.id)}" aria-label="${esc(label + ': ' + one.words)}" title="${esc(label)}">${icon(name)}</button>`;
  return `<li class="qs-r">${body}<div class="qs-acts">${act(f.edit_label, 'pencil', 'quote-edit')}${act(f.delete_label, 'trash', 'quote-del')}</div></li>`;
}

export function quotesCard(s) {
  const q = s.status === 'ok' ? s.data.quotes : null;
  if (!_readable(q)) return '';
  const k = _kept(s);
  return `<div class="card qs" id="quotesCard"><p class="set-hint">${esc(q.hint)}</p>`
    + q.switches.map(one => `<button type="button" class="set-r" role="switch" aria-checked="${one.on === true}" data-quotes-switch="${esc(one.key)}"><span class="set-w"><span class="set-l">${esc(one.label)}</span></span><i class="switch"></i></button>`).join('')
    + `<div class="set-r qs-every"><label class="set-w" for="quoteEvery"><span class="set-l">${esc(q.every.label)}</span></label><select id="quoteEvery" data-key="${esc(q.every.key)}">${q.every.options.map(o => `<option value="${esc(o.value)}"${o.value === q.every.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div>`
    + (k.id === '' ? _form(q.form, k) : '')
    + (q.rows.length === 0 ? `<p class="mut">${esc(q.empty_text)}</p>` : `<ul class="qs-l">${q.rows.map(one => _row(one, q.form, k)).join('')}</ul>`) + '</div>';
}

// What is typed, kept.
export function quoteTyped(s) {
  if (el('quoteWords') === null) return;
  s.quote = { ..._kept(s), words: el('quoteWords').value, who: el('quoteWho').value };
}

let _sending = false;
// One change at a time. `done` is told the answer of one that was saved; one that was not says why.
async function _send(call, done, failed = null) {
  if (_sending) return;
  _sending = true;
  const response = await call();
  _sending = false;
  if (response.ok !== true) { if (failed !== null) failed(response.message); else showMsg(response.message, 'warn'); return; }
  done(response.data);
  _reload();
}
const _reload = () => document.dispatchEvent(new CustomEvent('lg:reload'));

export function saveQuoteForm(s, repaint) {
  quoteTyped(s);
  const k = _kept(s);
  _send(() => LedgerAPI.saveQuote({ words: k.words, who: k.who, ...(k.id === '' ? {} : { id: k.id }) }), data => {
    s.quote = blankQuote();
    showMsg(data.message);
    focusNext(k.id === '' ? '#quoteWords' : 'button' + byAttr('data-quote-edit', k.id));
  }, why => { s.quote = { ..._kept(s), message: why }; focusNext('#quoteWords'); repaint(); });
}

// A press on the card's buttons and its choice. True when it was one of them.
export function quotePressed(s, b, repaint) {
  const now = to => { s.quote = to; repaint(); };
  const set = (key, value) => { _send(() => LedgerAPI.updateSetting(key, value), () => showMsg('Saved.'), why => { showMsg(why, 'warn'); repaint(); }); };
  const d = b.dataset;
  if (d.quotesSwitch !== undefined) { focusNext('button' + byAttr('data-quotes-switch', d.quotesSwitch)); set(d.quotesSwitch, b.getAttribute('aria-checked') === 'true' ? 'off' : 'on'); return true; }
  if (b.id === 'quoteEvery') { focusNext('#quoteEvery'); set(d.key, b.value); return true; }
  if (d.quoteEdit !== undefined) {
    const one = s.data.quotes.rows.find(row => row.id === d.quoteEdit);
    if (one !== undefined) { focusNext('#quoteWords'); now({ ...blankQuote(), id: one.id, words: one.words, who: one.who }); }
    return true;
  }
  if (b.id === 'quoteNo') { focusNext('button' + byAttr('data-quote-edit', _kept(s).id)); now(blankQuote()); return true; }
  if (d.quoteDel !== undefined) { quoteTyped(s); const k = _kept(s); focusNext('#quoteKeep'); now({ ...(k.id === '' ? k : blankQuote()), message: '', asking: d.quoteDel }); return true; }
  if (b.id === 'quoteKeep') { const k = _kept(s); focusNext('button' + byAttr('data-quote-del', k.asking)); now({ ...k, asking: '' }); return true; }
  if (b.id === 'quoteYes') {
    _send(() => LedgerAPI.deleteQuote(d.quote), data => { s.quote = { ..._kept(s), asking: '' }; showMsg(data.message); focusNext('#quoteWords'); });
    return true;
  }
  return false;
}
