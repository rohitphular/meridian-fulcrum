// How a section gets onto the screen. Three things happen here and nowhere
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
import { state } from './state.js';
import { esc } from './utils.js';
import { pageHead, card, message, button } from './ui.js';

export const UNREADABLE = 'The server sent an answer the app could not read. Try again.';

// The screen a section shows when it could not be drawn.
export function failedPage(label) {
  return `<div id="failRoot" class="narrow">${pageHead(label)}${card('', message('err', UNREADABLE) + button('Try again', { id: 'sectionRetry', iconName: 'sync', variant: 'primary' }))}</div>`;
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
  catch (_) { failSection(key, mount); }
  if (_afterDraw !== null) _afterDraw();
}

// For a part of a section that is drawn on its own (a list under a search
// field), and for what a tapped row does.
export function guarded(key, mount, work) {
  try { return work(); }
  catch (_) { failSection(key, mount); return undefined; }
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
  }

  write();

  const now = doc.activeElement;
  if (held === null && now !== null && now !== doc.body && root.contains(now)) return;   // the draw placed the focus itself
  if (held !== null && now !== null && now !== doc.body && now !== root && root.contains(now)) { _lost = null; return; }
  const target = _matches(root, want.signature)[Math.max(0, want.index)] ?? null;
  if (target === null || target.disabled === true) {
    _keepLost(root, want);
    if (held === null && root.hasAttribute('tabindex')) root.focus({ preventScroll: true });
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

// ── The mount every section draws on ──────────────────────────────────────────

// A stand-in for the page's own element: setting innerHTML keeps the focus,
// and does nothing while the app is locked. Everything else is the element's.
export function viewMount(element) {
  return {
    get innerHTML() { return element.innerHTML; },
    set innerHTML(html) {
      if (state.locked === true) return;
      keepFocus(element, () => { element.innerHTML = html; });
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
