// Loading overlay and toast banner. The only _shared file that touches the DOM.
import { icon } from './icons.js';

let _overlay = null;
let _depth   = 0;

function _getOverlay() {
  if (_overlay === null) {
    _overlay = document.createElement('div');
    _overlay.id = 'loadingOverlay';
    _overlay.className = 'hidden';
    _overlay.innerHTML = '<div class="forge-spinner"></div>';
    document.body.appendChild(_overlay);
  }
  return _overlay;
}

// Reference-counted: nested calls are safe.
export function showLoading() {
  _depth++;
  _getOverlay().classList.remove('hidden');
}

export function hideLoading() {
  if (--_depth <= 0) {
    _depth = 0;
    _getOverlay().classList.add('hidden');
  }
}

// type: success | warn. Text is set with textContent, never as HTML.
export function showMsg(text, type = 'success') {
  const banner = document.getElementById('msgBanner');
  document.getElementById('msgText').textContent = text;
  document.getElementById('msgIco').innerHTML = icon(type === 'warn' ? 'alert' : 'check');
  banner.className = `msg toast ${type === 'warn' ? 'err' : 'ok'}`;
  clearTimeout(showMsg._t);
  showMsg._t = setTimeout(() => banner.classList.add('hidden'), 4500);
}

export function hideMsg() {
  clearTimeout(showMsg._t);
  document.getElementById('msgBanner').classList.add('hidden');
}
