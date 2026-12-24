// How a section gets onto the screen. These things happen here and nowhere
// else, so every section has them without writing them:
//
//   1. A draw that throws never leaves "Loading…" on screen. One bad element
//      in an otherwise readable answer becomes a failed screen with a sentence
//      and a Try again button (`draw`, `failSection`).
//   2. A redraw does not take the keyboard away. The field or button that had
//      focus has it again afterwards, with the caret where it was
//      (`keepFocus`), so an answer that arrives while a field is being typed
//      in does not move what is typed.
//   3. Nothing is drawn while the app is locked (`viewMount`): an answer that
//      arrives late cannot put figures under the sign-in gate.
//   4. The line under a field belongs to that field for a screen reader too
//      (`tieHints`), and a save the server refused puts the focus on the
//      sentence that says why (`viewMount`).
//   5. A tap that lands while the screen is being drawn again is not lost
//      (`initPress`, 0.38).
import { state } from './state.js';
import { esc } from './utils.js';
import { pageHead, card, message, button } from './ui.js';
import { report } from './report.js';

export const UNREADABLE = 'The server sent an answer the app could not read. Try again.';
// The second way out of a screen that could not be shown: the whole app is loaded again.
export const RELOAD_LABEL = 'Reload';

// The screen a section shows when it could not be drawn.
export function failedPage(label) {
  return `<div id="failRoot" class="narrow">${pageHead(label)}${card('', message('err', UNREADABLE) + `<div class="ctl">${button('Try again', { id: 'sectionRetry', iconName: 'sync', variant: 'primary' })}${button(RELOAD_LABEL, { id: 'sectionReload', iconName: 'download' })}</div>`)}</div>`;
}

let _labels = {};
// main.js says what each section is called, so this file imports no section.
export function nameSections(sections) {
  _labels = Object.fromEntries(sections.map(section => [section.key, section.label]));
}

// Puts the failed screen on `mount` for the section `key`. Whatever was open
// in that section is put away: the next draw starts from the list.
export function failSection(key, mount) {
  if (mount === null || mount === undefined) return;
  // Never the data: only which section, so the log says where to look.
  console.error('failSection: section=' + key);
  mount.innerHTML = failedPage(_labels[key] ?? '');
  const retry = globalThis.document?.getElementById?.('sectionRetry') ?? null;
  if (retry !== null) retry.addEventListener('click', () => document.dispatchEvent(new CustomEvent('lg:reload')));
  const reload = globalThis.document?.getElementById?.('sectionReload') ?? null;
  if (reload !== null) reload.addEventListener('click', () => { try { globalThis.location.reload(); } catch (_) { /* a page that cannot reload still has Try again */ } });
}

// Told after every draw of a section (nav.js keeps the browser's history in
// step with what is open).
let _afterDraw = null;
export function onDraw(fn) { _afterDraw = fn; }

// Draws a section; a throw anywhere in it becomes the failed screen.
// Nothing is drawn, and so nothing is asked for, while the app is locked.
export function draw(key, render, mount) {
  if (mount === null || mount === undefined || state.locked) return;
  try { render(mount); }
  catch (error) { report(error, { kind: 'render', section: key }); failSection(key, mount); }
  if (_afterDraw !== null) _afterDraw();
}

// For a part of a section that is drawn on its own (a list under a search
// field), and for what a tapped row does.
export function guarded(key, mount, work) {
  try { return work(); }
  catch (error) { report(error, { kind: 'render', section: key }); failSection(key, mount); return undefined; }
}

// ── Focus ─────────────────────────────────────────────────────────────────────

const _TEXT_TYPES = ['text', 'search', 'tel', 'url', 'password', ''];

function _signature(node) {
  if (node.id) return '#' + node.id;
  const data = Object.keys(node.dataset ?? {}).sort().map(name => name + '=' + node.dataset[name]).join('&');
  return node.tagName + '|' + data + '|' + (node.getAttribute('name') ?? '');
}

function _matches(root, signature) {
  if (signature.startsWith('#')) {
    const found = document.getElementById(signature.slice(1));
    return found !== null && root.contains(found) ? [found] : [];
  }
  const tag = signature.split('|')[0];
  return [...root.querySelectorAll(tag)].filter(node => _signature(node) === signature);
}

// The focus a write could not give back because its control was not in what
// was written, kept until this turn of the event loop is over. A screen drawn
// again from an answer the app remembers passes through "Loading…" and
// arrives at the same screen within one turn: the second write finds the
// control again and gives it the focus, with its caret.
let _lost = null;

function _keepLost(root, want) {
  _lost = { root, want };
  setTimeout(() => { if (_lost !== null && _lost.want === want) _lost = null; }, 0);
}

// The last few controls that had the focus when their screen was drawn again:
// the button that opened a form or asked a question is among them. When what
// it opened is closed (Escape, Cancel, a save) and the control that had the
// focus has gone with it, the focus goes back to that button (0.35).
const _TRAIL_MAX = 3;
let _trail = [];

function _remember(want) {
  const last = _trail[_trail.length - 1];
  if (last !== undefined && last.signature === want.signature && last.index === want.index) return;
  _trail = [..._trail, { signature: want.signature, index: want.index }].slice(-_TRAIL_MAX);
}

function _opener(root, want) {
  for (let n = _trail.length - 1; n >= 0; n--) {
    const entry = _trail[n];
    if (entry.signature === want.signature && entry.index === want.index) continue;
    const node = _matches(root, entry.signature)[Math.max(0, entry.index)] ?? null;
    if (node !== null && node.disabled !== true && typeof node.focus === 'function') return node;
  }
  return null;
}

// Another section is opened: what was pressed on the one before opens nothing here.
export function forgetOpeners() { _trail = []; }

// Runs `write` (which replaces what is inside `root`) and gives the focus back
// to the same control afterwards. A text field keeps its caret, and what was
// typed in it when the new field differs only by the spaces around it. When
// the control is no longer there, `root` itself takes the focus (when it can),
// so the keyboard and a screen reader stay in this part of the page instead of
// starting again from the top of the document.
export function keepFocus(root, write) {
  const doc = globalThis.document;
  const active = doc?.activeElement ?? null;
  const inside = active !== null && active !== doc.body && typeof root.contains === 'function' && root.contains(active) && active !== root;
  // Nothing inside has the focus now, but a write a moment ago took it from a control here.
  const held = !inside && _lost !== null && _lost.root === root && (active === null || active === doc.body || active === root) ? _lost.want : null;
  if (!inside && held === null) { write(); return; }
  let want = held;
  if (want === null) {
    const signature = _signature(active);
    const isText = (active.tagName === 'INPUT' && _TEXT_TYPES.includes((active.getAttribute('type') ?? '').toLowerCase())) || active.tagName === 'TEXTAREA';
    let caret = null;
    if (isText) { try { caret = { value: active.value, start: active.selectionStart, end: active.selectionEnd }; } catch (_) { caret = null; } }
    want = { signature, index: _matches(root, signature).indexOf(active), caret };
    _remember(want);
  }

  write();

  const now = doc.activeElement;
  if (held === null && now !== null && now !== doc.body && root.contains(now)) return;   // the draw placed the focus itself
  if (held !== null && now !== null && now !== doc.body && now !== root && root.contains(now)) { _lost = null; return; }
  const target = _matches(root, want.signature)[Math.max(0, want.index)] ?? null;
  if (target === null || target.disabled === true) {
    // What had the focus has been closed: back to the control that opened it.
    const opener = _opener(root, want);
    if (opener !== null) { _lost = null; opener.focus({ preventScroll: true }); return; }
    _keepLost(root, want);
    // A part of a screen (a card, a list) hands the focus to the region it is in.
    const region = root.hasAttribute('tabindex') ? root : typeof root.closest === 'function' ? root.closest('[tabindex]') : null;
    if (held === null && region !== null && region !== undefined && typeof region.focus === 'function') region.focus({ preventScroll: true });
    return;
  }
  _lost = null;
  target.focus({ preventScroll: true });
  const caret = want.caret;
  if (caret === null || typeof target.value !== 'string') return;
  if (target.value !== caret.value && target.value.trim() === caret.value.trim()) target.value = caret.value;
  if (target.value !== caret.value) return;
  try { target.setSelectionRange(caret.start, caret.end); } catch (_) { /* a field with no caret */ }
}

// ── A press the screen was drawn again under ──────────────────────────────────

// A tap is a press and a release on the same element. A screen that is drawn
// again between the two (an answer arrived from the server behind what was
// shown from memory; what needs attention arrived; the navigation was drawn
// again) replaces the control that was pressed with one just like it, and the
// browser then sends no click: the tap is lost. So when the control that was
// pressed is no longer in the page at the release, and the same control (the
// same signature keepFocus goes by, and the same words) is under the pointer,
// that one is clicked. Nothing else ever is: another control in that place is
// left alone, and so is a press whose control is still there.
const _PRESSABLE = 'button, [role="button"], a[href], label, summary';
// A browser that works the click's target out at the release (a touch screen)
// sends the click itself, at once. Only when none has come by then is one made.
const _CLICK_WAIT_MS = 60;
let _press = null;

function _pressable(node) {
  return node !== null && node !== undefined && typeof node.closest === 'function' ? node.closest(_PRESSABLE) : null;
}

function _samePress(press, node) {
  return node !== null && node.disabled !== true && _signature(node) === press.signature && node.textContent === press.text;
}

// Called once (main.js). Listens on the document, so it holds for every
// section, the navigation and the header alike, whoever draws them.
export function initPress(doc = globalThis.document) {
  doc.addEventListener('pointerdown', e => {
    const control = e.isPrimary === false || e.button > 0 ? null : _pressable(e.target);
    _press = control === null ? null : { node: control, signature: _signature(control), text: control.textContent };
  }, true);
  doc.addEventListener('pointercancel', () => { _press = null; }, true);
  doc.addEventListener('pointerup', e => {
    const press = _press;
    _press = null;
    if (press === null || press.node.isConnected !== false) return;   // still there: the browser sends the click
    const under = () => _pressable(doc.elementFromPoint(e.clientX, e.clientY));
    if (!_samePress(press, under())) return;
    const seen = click => {
      if (click.isTrusted === true && _samePress(press, _pressable(click.target))) done();
    };
    const done = () => { clearTimeout(timer); doc.removeEventListener('click', seen, true); };
    const timer = setTimeout(() => {
      done();
      const now = under();
      if (_samePress(press, now)) now.click();
    }, _CLICK_WAIT_MS);
    doc.addEventListener('click', seen, true);
  }, true);
}

// ── A field and the line under it ─────────────────────────────────────────────

// Where the <div> that opens at `start` closes (the index after its </div>).
function _closeOf(html, start) {
  const tags = /<div\b|<\/div>/g;
  tags.lastIndex = start;
  let depth = 0;
  for (let match = tags.exec(html); match !== null; match = tags.exec(html)) {
    depth += match[0] === '</div>' ? -1 : 1;
    if (depth === 0) return match.index + 6;
  }
  return html.length;
}

function _tieField(block) {
  const control = /<(?:input|select|textarea)\b[^>]*>/.exec(block);
  const id = control === null ? null : / id="([^"]+)"/.exec(control[0]);
  if (id === null || control[0].includes(' aria-describedby=')) return block;
  const ids = [];
  const tied = block.replace(/<(span|p) class="hint([^"]*)"([^>]*)>/g, (whole, tag, more, rest) => {
    const own = / id="([^"]+)"/.exec(rest);
    ids.push(own !== null ? own[1] : `${id[1]}Hint${ids.length === 0 ? '' : ids.length + 1}`);
    return own !== null ? whole : `<${tag} class="hint${more}" id="${ids[ids.length - 1]}"${rest}>`;
  });
  if (ids.length === 0) return block;
  return tied.replace(control[0], () => `${control[0].slice(0, -1)} aria-describedby="${ids.join(' ')}">`);
}

// Every `.field` that has a hint under its control: the hint gets an id and
// the control names it (aria-describedby), so a screen reader reads the line
// with the field it is about. Pure, on the HTML a section wrote: no section
// has to remember it. A part of a screen that is written on its own (a card
// under Settings) passes what it writes through here itself.
export function tieHints(html) {
  if (typeof html !== 'string' || !html.includes('class="hint')) return html;
  let out = '', at = 0;
  for (let start = html.indexOf('<div class="field', at); start !== -1; start = html.indexOf('<div class="field', at)) {
    const end = _closeOf(html, start);
    out += html.slice(at, start) + _tieField(html.slice(start, end));
    at = end;
  }
  return out + html.slice(at);
}

// The refusals that are on screen inside a form or a row's fields, as text.
const _FORM_ERRORS = 'form .msg.err, .pay-edit .msg.err, .row-acts .msg.err';
function _formErrors(element) {
  try { return [...element.querySelectorAll(_FORM_ERRORS)]; } catch (_) { return []; }
}

// ── The mount every section draws on ──────────────────────────────────────────

// A stand-in for the page's own element: setting innerHTML keeps the focus,
// and does nothing while the app is locked. Everything else is the element's.
export function viewMount(element) {
  return {
    get innerHTML() { return element.innerHTML; },
    set innerHTML(html) {
      if (state.locked === true) return;
      const before = _formErrors(element).map(node => node.textContent).join('\n');
      keepFocus(element, () => { element.innerHTML = tieHints(html); });
      // A save was refused: the sentence that says why takes the focus (it is
      // an alert, so it is read out too), and Tab goes on into the form under it.
      const errors = _formErrors(element);
      if (errors.length === 0 || errors.map(node => node.textContent).join('\n') === before) return;
      errors[0].setAttribute('tabindex', '-1');
      errors[0].focus();
    },
    element,
  };
}

// A sentence with its {name} places filled in. A function does the replacing,
// so a `$` in what a person typed is only ever a `$`.
export function fill(text, values) {
  return String(text ?? '').replace(/\{(\w+)\}/g, (whole, name) => (Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : whole));
}

export const escFill = (text, values) => esc(fill(text, values));
