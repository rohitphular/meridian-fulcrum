import { state } from '../core/state.js';
import { draw, fill, UNREADABLE } from '../core/paint.js';
import { LedgerAPI, LOST_ANSWERS } from '../core/api.js';
import { el, esc, maxLength } from '../core/utils.js';
import { newRequestId } from './add.js';
import { pageHead, card, message, emptyState, button, icon } from '../core/ui.js';

// A file this many times the server's limit (which counts characters) cannot
// be under it however it is encoded, so it is not read at all.
const BYTES_PER_CHAR = 4;

let _mount = null;
let _ticket = 0;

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

function _page() {
  const imp = state.import;
  const title = imp.data?.title ?? imp.preview?.title ?? '';
  if (imp.status === 'failed') return pageHead(title) + card('', message('err', imp.message) + button('Try again', { id: 'impRetry', iconName: 'sync', variant: 'primary' }));
  if (imp.status !== 'ok') return pageHead(title) + card('', '<p class="mut" role="status" aria-busy="true">\u2026</p>');
  const d = imp.data;
  const error = imp.error === '' ? '' : message('err', imp.error);
  const done = imp.done === '' ? '' : card('', message('ok', imp.done) + `<div class="ctl">${button(d.back_label, { iconName: 'left', data: { go: d.back_section } })}</div>`);
  if (imp.preview !== null) return pageHead(d.title) + `<div class="imp">${error}${_preview(d, imp)}</div>`;
  if (d.accounts.length === 0) {
    return pageHead(d.title, d.intro) + done + card('', emptyState('wallet', d.account_empty_text) + `<div class="ctl imp-mid">${button(d.accounts_link, { iconName: 'wallet', variant: 'primary', data: { go: d.accounts_section } })}</div>`);
  }
  const chosen = imp.fileName === '' ? '' : `<p class="hint imp-wrap" id="impChosen">${esc(fill(d.file_chosen_text, { name: imp.fileName }))}</p>`;
  return pageHead(d.title, d.intro) + done
    + `<div class="card narrow imp">${error}<div class="form">`
    + `<div class="field wide"><label for="impAccount">${esc(d.account_label)}</label><select id="impAccount">${_options(d.accounts, imp.account)}</select></div>`
    + `<div class="field wide"><label for="impFile">${esc(d.file_label)}</label><input id="impFile" type="file" accept="${esc(d.accept)}">${chosen}<p class="hint">${esc(d.file_hint)}</p></div>`
    + `<div class="field wide ctl imp-end">${button(d.back_label, { iconName: 'left', data: { go: d.back_section } })}`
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
    : `<div class="field"><label for="${id}Other">${esc(category.other.label)}</label><select id="${id}Other" data-other="${row.n}"><option value="">${esc(p.other_placeholder)}</option>${_options(category.other.accounts, choice.other_account_id)}</select></div>`;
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
  const note = category !== undefined ? category.label : row.reason !== '' ? row.reason : p.category_required_text;
  const badge = row.status_text === '' ? '' : `<small><span class="badge warn">${esc(row.status_text)}</span></small>`;
  return `<div class="imp-row${choice.selected ? '' : ' off'}">`
    + `<label class="imp-tick"><input type="checkbox" data-tick="${row.n}" aria-label="${esc(p.select_label)}"${choice.selected ? ' checked' : ''}${row.can_select === true ? '' : ' disabled'}></label>`
    + `<div class="row tap" tabindex="0" role="button" data-open="${row.n}" aria-expanded="${open}">`
    + `<div class="body"><div class="t">${esc(row.description === '' ? row.date_text : row.description)}</div><div class="m">${esc(row.date_text)} \u00b7 ${esc(note)}</div></div>`
    + `<div class="amt ${esc(row.tone)}">${esc(row.amount_text)}${badge}</div></div></div>`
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

// The file chosen, read as text. Nothing in it is looked at here.
function _read(file) {
  const imp = state.import;
  const fail = text => { state.import = { ...state.import, fileName: '', text: '', error: text }; _repaint(); };
  if (file.size > imp.data.limits.max_chars * BYTES_PER_CHAR) { fail(imp.data.too_large_text); return; }
  const reader = new globalThis.FileReader();
  reader.onerror = () => fail(imp.data.file_failed_text);
  reader.onload = () => {
    const hadNote = state.import.error !== '' || state.import.done !== '';
    state.import = { ...state.import, fileName: file.name, text: String(reader.result ?? ''), error: '', done: '', requestId: null };
    // The field itself shows the file's name, and loses it when drawn again:
    // only the button changes, unless a message has to go.
    if (hadNote || el('impPreview') === null) _repaint();
    else el('impPreview').disabled = false;
  };
  reader.readAsText(file);
}

// Asks for the preview: with `corrected`, of the columns as the user set them.
async function _askPreview(corrected) {
  const imp = state.import;
  if (imp.busy || imp.text === '') return;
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
  state.import = { ...state.import, fileName: '', text: '', preview: null, mapping: null, choices: {}, open: null, error: '', requestId: null, mapOpen: false };
  _repaint();
}

// A row's category was chosen: it is ticked when the server said a category
// is all it was waiting for, and unticked when the category is taken away.
function _setCategory(row, choice, key) {
  choice.subcategory_key = key;
  choice.other_account_id = '';
  if (key === '') choice.selected = false;
  else if (row.tick_with_category === true) choice.selected = true;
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
      if (b.dataset.all !== undefined) {
        const from = rowOf(b.dataset.all);
        const chosen = imp.choices[from.n];
        for (const row of imp.preview.rows) {
          if (row.group !== from.group || row.can_select !== true || row.n === from.n) continue;
          _setCategory(row, imp.choices[row.n], chosen.subcategory_key);
          imp.choices[row.n].other_account_id = chosen.other_account_id;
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
      // A row with no category is not ticked: it is opened, where the server says why.
      if (t.checked && choice.subcategory_key === '') imp.open = row.n;
      else choice.selected = t.checked;
      _repaint();
      return;
    }
    if (t.dataset.cat !== undefined) { const row = rowOf(t.dataset.cat); _setCategory(row, imp.choices[row.n], t.value); _repaint(); return; }
    if (t.dataset.other !== undefined) { imp.choices[Number(t.dataset.other)].other_account_id = t.value; }
  });
}
