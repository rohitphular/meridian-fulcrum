import { state } from '../core/state.js';
import { draw, fill, labelOf, UNREADABLE } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc, maxLength } from '../core/utils.js';
import { newRequestId } from './add.js';
import { pageHead, card, message, emptyState, button, icon, badge, disclosure } from '../core/ui.js';
import { trailOf, trailFrom } from '../core/trail.js';
import { saveFile } from './transactions-rows.js';
import { chosenType, canPreviewTable, tableSetup, tableColumns, tablePreview, tableCommitBody, awaitsOther, settleTick } from './import-table.js';

// A file this many times the server's limit (which counts characters) cannot
// be under it however it is encoded, so it is not read at all.
const BYTES_PER_CHAR = 4;

let _mount = null;
let _ticket = 0;

// Import (since 0.40): one screen for every kind of file the server lists
// (view_import's `types`). A file of named columns (accounts, payees,
// recurring, transactions of several accounts) is drawn by import-table.js;
// the kind is chosen here, or by the screen that opened this one (openImport).
// A bank statement into one account, in three steps the server decides
// everything about: choose the account and the file (view_import); see what
// each row would become and correct it (preview_import); import the rows
// ticked (commit_import). The file is read as text and sent as it is: nothing
// in it is parsed, matched or checked here, and every word on the screen is
// the server's.
export function renderImport(mount) {
  _mount = mount;
  mount.innerHTML = `<div id="impRoot">${_page()}</div>`;
  _attachEvents();
  if (state.import.status === 'idle') _load();
}

// Opens the screen on one kind of file ('' is the server's own choice, the
// statement). Another kind is another file: what was chosen is put away.
// The screen it is opened from is kept (`from`): Back goes there (importBack),
// and the navigation shows it as current meanwhile (forms.js). Choosing
// another kind on the screen itself leaves that as it is.
export function openImport(s, type) {
  const from = typeof s.section === 'string' && s.section !== 'import' ? s.section : s.import.from;
  if (from !== undefined) s.import.from = from;
  if (s.import.type === type) return;
  s.import = { ...s.import, type, fileName: '', text: '', preview: null, table: null, filter: '', mapping: null, choices: {}, open: null, mapOpen: false, error: '', requestId: null, done: '' };
}

// ── Pure pieces (tested without a page) ───────────────────────────────────────

const _isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Whether view_import's answer can be drawn.
export function canSetUp(data) {
  return _isObject(data) && Array.isArray(data.accounts) && _isObject(data.limits) && typeof data.title === 'string';
}

// Whether preview_import's answer can be drawn.
export function canPreview(data) {
  return _isObject(data) && Array.isArray(data.rows) && data.rows.every(row => _isObject(row) && Number.isInteger(row.n))
    && _isObject(data.mapping) && _isObject(data.mapping_form) && Array.isArray(data.mapping_form.fields) && Array.isArray(data.mapping_form.columns)
    && Array.isArray(data.mapping_form.date_formats) && _isObject(data.categories) && Array.isArray(data.categories.out) && Array.isArray(data.categories.in);
}

// What each row starts as: the server's suggestion, ticked when it says so.
export function firstChoices(rows) {
  const choices = {};
  for (const row of rows) {
    choices[row.n] = { selected: row.selected === true, subcategory_key: row.subcategory_key ?? '', payee_name: row.payee_name ?? '', other_account_id: row.other_account_id ?? '' };
  }
  return choices;
}

// The category a row has been given, from the server's list for its direction.
export function categoryOf(data, row, choice) {
  const list = Array.isArray(data.categories[row.direction]) ? data.categories[row.direction] : [];
  return list.find(entry => entry.value === choice.subcategory_key);
}

// What an import sends: the file as it was read, the columns, and for every
// row whether it is ticked and what was chosen for it. Nothing else about a
// row is sent: the server reads the file again.
export function commitBody(imp) {
  return {
    account_id: imp.account,
    text: imp.text,
    mapping: imp.mapping,
    preview_id: imp.preview.preview_id,
    request_id: imp.requestId,
    rows: imp.preview.rows.map(row => ({ n: row.n, ...imp.choices[row.n] })),
  };
}

// Where Back goes and what it says: the screen Import was opened from, when
// the server has words for it (view_import's `backs`); else the kind of
// file's own screen, or the statement's.
export function importBack(data, type, from) {
  const known = (Array.isArray(data.backs) ? data.backs : []).find(back => _isObject(back) && back.section === from && typeof back.label === 'string');
  // (`target`, 0.53: the part of that screen Import was opened from, as Settings → Data.)
  if (known !== undefined) return { label: known.label, section: typeof known.target === 'string' && known.target !== '' ? known.target : known.section };
  return type === null ? { label: data.back_label, section: data.back_section } : { label: type.back_label, section: type.back_section };
}

export const tickedCount = imp => imp.preview.rows.filter(row => imp.choices[row.n].selected).length;

const _options = (list, value) => list.map(o => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}>${esc(o.label)}</option>`).join('');

// The category list, under the server's group headings, in its order.
export function categoryOptions(list, value, placeholder) {
  const groups = [];
  for (const entry of list) {
    let group = groups.find(g => g.label === entry.group);
    if (group === undefined) { group = { label: entry.group, entries: [] }; groups.push(group); }
    group.entries.push(entry);
  }
  return `<option value="">${esc(placeholder)}</option>`
    + groups.map(group => `<optgroup label="${esc(group.label)}">${_options(group.entries, value)}</optgroup>`).join('');
}

// ── The setup form ────────────────────────────────────────────────────────────

// The list of kinds of file, and the order to load them in.
function _picker(d, type) {
  const types = d.types.map(entry => ({ value: entry.key, label: entry.label }));
  return `<div class="field wide"><label for="impType">${esc(d.type_label)}</label><select id="impType">${_options(types, type.key)}</select><p class="hint">${esc(d.order_text)}</p></div>`;
}

// The head of the first step: the title, one line of facts and, behind the disclosure, what the import does (0.48).
// A server that sends no facts keeps its sentence under the title.
function _head(title, words, trail = []) {
  return typeof words.summary === 'string' ? pageHead(title, words.summary, '', trail) + disclosure(words.how) : pageHead(title, words.intro, '', trail);
}

function _page() {
  const imp = state.import;
  const type = imp.status === 'ok' ? chosenType(imp.data, imp.type) : null;
  const title = type?.title ?? imp.data?.title ?? labelOf('import');
  // A place below the screen it was opened from (0.55): "Settings, Data, Import".
  if (imp.status !== 'ok') { const head = pageHead(title, '', '', trailFrom(imp.from || 'accounts', title, state)); return head + (imp.status === 'failed' ? card('', message('err', imp.message) + button('Try again', { id: 'impRetry', iconName: 'sync', variant: 'primary' })) : card('', '<p class="mut" role="status" aria-busy="true">\u2026</p>')); }
  const d = imp.data;
  const error = imp.error === '' ? '' : message('err', imp.error);
  const back = importBack(d, type, imp.from);
  const trail = trailFrom(back.section, title, state);
  const done = imp.done === '' ? '' : card('', message('ok', imp.done) + `<div class="ctl">${button(back.label, { iconName: 'left', data: { go: back.section } })}</div>`);
  if (imp.preview !== null) return pageHead(title, '', '', trail) + `<div class="imp">${error}${_preview(d, imp)}</div>`;
  if ((imp.table ?? null) !== null) return pageHead(title, '', '', trail) + `<div class="imp">${error}${tablePreview(imp)}</div>`;
  const picker = type === null ? '' : _picker(d, type);
  const chosen = imp.fileName === '' ? '' : `<p class="hint imp-wrap" id="impChosen">${esc(fill(d.file_chosen_text, { name: imp.fileName }))}</p>`;
  if (type !== null && type.needs_account !== true) {
    return _head(title, type, trail) + done
      + `<div class="card narrow form-card imp">${error}<div class="form">${picker}${tableSetup(d, { ...type, back_label: back.label, back_section: back.section }, imp, chosen)}</div></div>`
      + tableColumns(d, type);
  }
  if (d.accounts.length === 0) {
    return _head(title, d, trail) + done
      + (picker === '' ? '' : `<div class="card narrow form-card imp"><div class="form">${picker}</div></div>`)
      + card('', emptyState('wallet', d.account_empty_text) + `<div class="ctl imp-mid">${button(d.accounts_link, { iconName: 'wallet', variant: 'primary', data: { go: d.accounts_section } })}</div>`);
  }
  return _head(title, d, trail) + done
    + `<div class="card narrow form-card imp">${error}<div class="form">${picker}`
    + `<div class="field wide"><label for="impAccount">${esc(d.account_label)}</label><select id="impAccount">${_options(d.accounts, imp.account)}</select></div>`
    + `<div class="field wide"><label for="impFile">${esc(d.file_label)}</label><input id="impFile" type="file" accept="${esc(d.accept)}">${chosen}<p class="hint">${esc(d.file_hint)}</p></div>`
    + `<div class="field wide ctl imp-end">${button(back.label, { iconName: 'left', data: { go: back.section } })}`
    + `<button type="button" id="impPreview" class="primary"${imp.text === '' || imp.busy ? ' disabled' : ''}>${icon('search')}${esc(d.preview_label)}</button></div>`
    + '</div></div>';
}

// ── The preview ───────────────────────────────────────────────────────────────

function _mapping(p, imp) {
  const form = p.mapping_form;
  const fields = form.fields.map(field =>
    `<div class="field"><label for="impMap_${esc(field.key)}">${esc(field.label)}</label><select id="impMap_${esc(field.key)}" data-map="${esc(field.key)}">${_options(form.columns, imp.mapping[field.key] ?? '')}</select></div>`).join('');
  return `<details class="fold imp-map"${p.needs_mapping || imp.mapOpen ? ' open' : ''}><summary>${esc(form.title)}</summary>`
    + `<p class="hint">${esc(form.hint)}</p><div class="form">${fields}`
    + `<div class="field"><label for="impMap_date_format">${esc(form.date_format_label)}</label><select id="impMap_date_format" data-map="date_format">${_options(form.date_formats, imp.mapping.date_format)}</select></div>`
    + `<div class="field wide"><label class="imp-check"><input type="checkbox" id="impMapFlip" data-map="flip"${imp.mapping.flip === true ? ' checked' : ''}><span>${esc(form.flip_label)}</span></label><p class="hint">${esc(form.flip_hint)}</p></div>`
    + '</div></details>';
}

function _editor(p, row, choice) {
  const reason = row.reason === '' ? '' : `<p class="hint imp-wrap">${esc(row.reason)}</p>`;
  if (row.can_select !== true) return `<div class="imp-edit">${reason}</div>`;
  const list = Array.isArray(p.categories[row.direction]) ? p.categories[row.direction] : [];
  const category = categoryOf(p, row, choice);
  const id = `imp${row.n}`;
  const needed = category === undefined ? `<p class="hint">${esc(p.category_required_text)}</p>` : '';
  const other = category === undefined || !_isObject(category.other) ? ''
    : `<div class="field"><label for="${id}Other">${esc(category.other.label)}</label><select id="${id}Other" data-other="${row.n}"><option value="">${esc(p.other_placeholder)}</option>${_options(category.other.accounts, choice.other_account_id)}</select>${choice.other_account_id === '' && typeof p.other_required_text === 'string' ? `<p class="hint">${esc(p.other_required_text)}</p>` : ''}</div>`;
  const payee = category === undefined || category.payee !== true ? ''
    : `<div class="field"><label for="${id}Payee">${esc(p.payee_label)}</label><input id="${id}Payee" data-payee="${row.n}" list="impPayees" autocomplete="off" autocapitalize="words"${maxLength(p.limits, 'name')} placeholder="${esc(p.payee_placeholder)}" value="${esc(choice.payee_name)}"><p class="hint">${esc(p.payee_hint)}</p></div>`;
  const all = category !== undefined && row.group_count > 1 ? `<div class="field wide">${button(p.apply_all_label, { iconName: 'check', data: { all: row.n } })}</div>` : '';
  return `<div class="imp-edit">${reason}<div class="form">`
    + `<div class="field"><label for="${id}Cat">${esc(p.category_label)}</label><select id="${id}Cat" data-cat="${row.n}">${categoryOptions(list, choice.subcategory_key, p.category_placeholder)}</select>${needed}</div>`
    + other + payee + all + '</div></div>';
}

function _row(p, imp, row) {
  const choice = imp.choices[row.n];
  const category = categoryOf(p, row, choice);
  const open = imp.open === row.n;
  const note = category !== undefined ? (awaitsOther(p, row, choice) && typeof p.other_required_text === 'string' ? category.label + ' \u00b7 ' + p.other_required_text : category.label) : row.reason !== '' ? row.reason : p.category_required_text;
  const mark = row.status_text === '' ? '' : `<small>${badge(row.status_text, 'warning')}</small>`;
  return `<div class="imp-row${choice.selected ? '' : ' off'}">`
    + `<label class="imp-tick"><input type="checkbox" data-tick="${row.n}" aria-label="${esc(p.select_label)}"${choice.selected ? ' checked' : ''}${row.can_select === true ? '' : ' disabled'}></label>`
    + `<div class="row tap" tabindex="0" role="button" data-open="${row.n}" aria-expanded="${open}">`
    + `<div class="body"><div class="t">${esc(row.description === '' ? row.date_text : row.description)}</div><div class="m">${esc(row.date_text)} \u00b7 ${esc(note)}</div></div>`
    + `<div class="amt ${esc(row.tone)}">${esc(row.amount_text)}${mark}</div></div></div>`
    + (open ? _editor(p, row, choice) : '');
}

function _bar(d, p, imp, where) {
  const count = tickedCount(imp);
  return `<div class="ctl imp-bar${where}">${button(d.reset_label, { iconName: 'undo', data: { act: 'reset' } })}`
    + `<button type="button" class="primary" data-act="commit"${count === 0 || imp.busy ? ' disabled' : ''}>${icon('check')}${esc(fill(p.commit_label, { count }))}</button></div>`;
}

function _preview(d, imp) {
  const p = imp.preview;
  const head = message(p.needs_mapping ? 'warn' : 'info', p.needs_mapping ? p.mapping_text : p.summary)
    + (p.transfer_hint === '' || p.needs_mapping ? '' : `<p class="hint imp-wrap">${esc(p.transfer_hint)}</p>`);
  if (p.needs_mapping) return head + card('', _mapping(p, imp)) + `<div class="ctl imp-bar">${button(d.reset_label, { iconName: 'undo', data: { act: 'reset' } })}</div>`;
  return head + card('', _mapping(p, imp)) + _bar(d, p, imp, '')
    + `<div class="card imp-list">${p.rows.map(row => _row(p, imp, row)).join('')}</div>`
    + `<datalist id="impPayees">${(Array.isArray(p.payees) ? p.payees : []).map(name => `<option value="${esc(name)}"></option>`).join('')}</datalist>`
    + _bar(d, p, imp, ' end');
}

// ── Loading and sending ───────────────────────────────────────────────────────

function _repaint() {
  if (state.section === 'import' && _mount !== null) draw('import', renderImport, _mount);
}

async function _load() {
  const ticket = ++_ticket;
  state.import = { ...state.import, status: 'loading', data: null, message: '' };
  _repaint();
  const response = await LedgerAPI.viewImport();
  if (ticket !== _ticket) return;
  const now = state.import;
  if (response.ok === true && canSetUp(response.data)) {
    const known = response.data.accounts.some(account => account.value === now.account);
    state.import = { ...now, status: 'ok', data: response.data, message: '', account: known ? now.account : (response.data.accounts[0]?.value ?? '') };
  } else {
    state.import = { ...now, status: 'failed', data: null, message: response.ok === true ? UNREADABLE : response.message };
  }
  _repaint();
}

// The bytes of a file as text. A file saved as "Unicode text" (UTF-16, which
// Excel and some banks write) starts with a two-byte mark and is read as
// that; every other file is read as UTF-8, as before. Read any other way such
// a file arrived as rows of unreadable characters (0.51).
export function fileText(bytes) {
  if (typeof bytes === 'string') return bytes;
  if (!(bytes instanceof ArrayBuffer)) return '';
  const head = new Uint8Array(bytes.slice(0, 2));
  const encoding = head[0] === 0xff && head[1] === 0xfe ? 'utf-16le' : head[0] === 0xfe && head[1] === 0xff ? 'utf-16be' : 'utf-8';
  try { return new TextDecoder(encoding).decode(bytes); } catch (_) { return ''; }
}

// The file chosen, read as text. Nothing in it is looked at here.
function _read(file) {
  const imp = state.import;
  const fail = text => { state.import = { ...state.import, fileName: '', text: '', error: text }; _repaint(); };
  if (file.size > imp.data.limits.max_chars * BYTES_PER_CHAR) { fail(imp.data.too_large_text); return; }
  const reader = new globalThis.FileReader();
  reader.onerror = () => fail(imp.data.file_failed_text);
  reader.onload = () => {
    const content = fileText(reader.result);
    // A file with nothing in it says so, instead of a button that stays off (0.49).
    if (content.trim() === '') { fail(typeof imp.data.file_empty_text === 'string' && imp.data.file_empty_text !== '' ? imp.data.file_empty_text : imp.data.file_failed_text); return; }
    const hadNote = state.import.error !== '' || state.import.done !== '';
    state.import = { ...state.import, fileName: file.name, text: content, error: '', done: '', requestId: null };
    // The field itself shows the file's name, and loses it when drawn again:
    // only the button changes, unless a message has to go.
    if (hadNote || el('impPreview') === null) _repaint();
    else el('impPreview').disabled = false;
  };
  // The bytes, so a UTF-16 file can be told from a UTF-8 one (fileText).
  if (typeof reader.readAsArrayBuffer === 'function') reader.readAsArrayBuffer(file);
  else reader.readAsText(file);
}

// The kind of file the screen is on, when it is a file of named columns; else null.
function _tableType() {
  const type = state.import.status === 'ok' ? chosenType(state.import.data, state.import.type) : null;
  return type !== null && type.needs_account !== true ? type : null;
}

// Asks what each row of a file of named columns is.
async function _askTable(type) {
  const imp = state.import;
  state.import.busy = true;
  const response = await LedgerAPI.previewImportFile({ type: type.key, text: imp.text });
  const now = state.import;
  now.busy = false;
  if (response.ok === true && canPreviewTable(response.data)) {
    state.import = { ...now, table: response.data, filter: '', error: '', done: '', requestId: newRequestId() };
  } else {
    now.error = response.ok === true ? UNREADABLE : response.message;
  }
  _repaint();
  window.scrollTo(0, 0);
}

// Imports the rows of the previewed file that the server marked OK.
async function _commitTable() {
  const imp = state.import;
  const type = _tableType();
  if (imp.busy || (imp.table ?? null) === null || type === null || imp.table.can_commit !== true) return;
  state.import.busy = true;
  const response = await LedgerAPI.commitImportFile(tableCommitBody(imp, type.key));
  const now = state.import;
  now.busy = false;
  if (response.ok === true) {
    state.import = { ...now, fileName: '', text: '', table: null, filter: '', error: '', requestId: null, done: response.data.message };
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  now.error = response.message;
  // The answer was lost: everything stays, and importing again sends the same id.
  if (LOST_ANSWERS.includes(response.error)) { document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }
  _repaint();
  window.scrollTo(0, 0);
}

// Asks for the preview: with `corrected`, of the columns as the user set them.
async function _askPreview(corrected) {
  const imp = state.import;
  if (imp.busy || imp.text === '') return;
  const type = _tableType();
  if (type !== null) { _askTable(type); return; }
  state.import.busy = true;
  const response = await LedgerAPI.previewImport({ account_id: imp.account, text: imp.text, ...(corrected ? { mapping: imp.mapping } : {}) });
  const now = state.import;
  now.busy = false;
  if (response.ok === true && canPreview(response.data)) {
    state.import = { ...now, preview: response.data, mapping: { ...response.data.mapping }, choices: firstChoices(response.data.rows), open: null, error: '', done: '', requestId: newRequestId() };
  } else {
    now.error = response.ok === true ? UNREADABLE : response.message;
  }
  _repaint();
}

async function _commit() {
  const imp = state.import;
  if (imp.busy || imp.preview === null || tickedCount(imp) === 0) return;
  state.import.busy = true;
  const response = await LedgerAPI.commitImport(commitBody(imp));
  const now = state.import;
  now.busy = false;
  if (response.ok === true) {
    state.import = { ...now, fileName: '', text: '', preview: null, mapping: null, choices: {}, open: null, error: '', requestId: null, done: response.data.message };
    // The sentence stays on the screen (`done`), so it is not also shown as a passing note.
    document.dispatchEvent(new CustomEvent('lg:reload'));
    return;
  }
  now.error = response.message;
  // The row the server refused is shown open.
  if (Number.isInteger(response.data?.n) && now.choices[response.data.n] !== undefined) now.open = response.data.n;
  // The answer was lost, so nobody knows whether it was imported: everything
  // stays as it is. Importing again sends the same id, and the server answers
  // that it is already imported.
  if (LOST_ANSWERS.includes(response.error)) { document.dispatchEvent(new CustomEvent('lg:reload', { detail: { keepForms: true } })); return; }
  _repaint();
  window.scrollTo(0, 0);
}

// ── Events ────────────────────────────────────────────────────────────────────

function _reset() {
  state.import = { ...state.import, fileName: '', text: '', preview: null, table: null, filter: '', mapping: null, choices: {}, open: null, error: '', requestId: null, mapOpen: false };
  _repaint();
}

// A row's category was chosen: it is ticked when the server said a category
// is all it was waiting for, and unticked when the category is taken away.
function _setCategory(row, choice, key) {
  choice.subcategory_key = key;
  choice.other_account_id = '';
  // A category that needs another account leaves the row unticked until that is chosen (import-table.js).
  settleTick(state.import.preview, row, choice);
}

function _attachEvents() {
  const root = el('impRoot');
  const rowOf = n => state.import.preview?.rows.find(row => row.n === Number(n));

  root.addEventListener('click', e => {
    const imp = state.import;
    const b = e.target.closest('button');
    if (b !== null) {
      if (b.id === 'impRetry') { _load(); return; }
      if (b.id === 'impPreview') { _askPreview(false); return; }
      if (b.dataset.go !== undefined) { document.dispatchEvent(new CustomEvent('lg:open', { detail: { section: b.dataset.go } })); return; }
      if (b.dataset.act === 'reset') { _reset(); return; }
      if (b.dataset.act === 'commit') { _commit(); return; }
      if (b.dataset.act === 'commit-file') { _commitTable(); return; }
      if (b.dataset.act === 'template') { const type = _tableType(); if (type !== null) saveFile(type.template); return; }
      if (b.dataset.filter !== undefined) { imp.filter = b.dataset.filter; _repaint(); return; }
      if (b.dataset.all !== undefined) {
        const from = rowOf(b.dataset.all);
        const chosen = imp.choices[from.n];
        for (const row of imp.preview.rows) {
          if (row.group !== from.group || row.can_select !== true || row.n === from.n) continue;
          _setCategory(row, imp.choices[row.n], chosen.subcategory_key);
          imp.choices[row.n].other_account_id = chosen.other_account_id;
          settleTick(imp.preview, row, imp.choices[row.n]);
          // The same description is the same payee, unless that row already names one.
          if (imp.choices[row.n].payee_name === '') imp.choices[row.n].payee_name = chosen.payee_name;
        }
        _repaint();
      }
      return;
    }
    if (e.target.closest('.imp-tick, .imp-edit, details') !== null) return;
    const row = e.target.closest('[data-open]');
    if (row === null) return;
    const n = Number(row.dataset.open);
    imp.open = imp.open === n ? null : n;
    _repaint();
  });

  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.dataset?.open === undefined) return;
    e.preventDefault();
    e.target.click();
  });

  root.addEventListener('toggle', e => { if (e.target.classList?.contains('imp-map')) state.import.mapOpen = e.target.open; }, true);

  // What is typed goes straight into the row's choice; nothing is drawn again.
  root.addEventListener('input', e => {
    if (e.target.dataset?.payee !== undefined) state.import.choices[Number(e.target.dataset.payee)].payee_name = e.target.value;
  });

  root.addEventListener('change', e => {
    const imp = state.import;
    const t = e.target;
    if (t.id === 'impAccount') { imp.account = t.value; return; }
    if (t.id === 'impType') { openImport(state, t.value); _repaint(); el('impType')?.focus({ preventScroll: true }); return; }
    if (t.id === 'impFile') { if (t.files?.[0] !== undefined) _read(t.files[0]); return; }
    if (t.dataset.map !== undefined) {
      imp.mapping[t.dataset.map] = t.type === 'checkbox' ? t.checked : t.value;
      imp.mapOpen = true;
      _askPreview(true);
      return;
    }
    if (t.dataset.tick !== undefined) {
      const row = rowOf(t.dataset.tick);
      const choice = imp.choices[row.n];
      // A row with no category, or without the other account its category needs, is not ticked: it is opened, where the server says why.
      if (t.checked && (choice.subcategory_key === '' || awaitsOther(imp.preview, row, choice))) imp.open = row.n;
      else choice.selected = t.checked;
      _repaint();
      return;
    }
    if (t.dataset.cat !== undefined) { const row = rowOf(t.dataset.cat); _setCategory(row, imp.choices[row.n], t.value); _repaint(); return; }
    if (t.dataset.other !== undefined) {
      const row = rowOf(t.dataset.other);
      const choice = imp.choices[row.n];
      const waiting = awaitsOther(imp.preview, row, choice);
      choice.other_account_id = t.value;
      // The row is ready once its other account is chosen, and not while it is not.
      settleTick(imp.preview, row, choice, waiting);
      _repaint();
      el(t.id)?.focus({ preventScroll: true });
    }
  });
}
