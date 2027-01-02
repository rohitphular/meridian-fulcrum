import { el, store } from './utils.js';
import { icon } from './ui.js';

// The colours of the app on this device (0.96): a mode (light, dark, or what
// the device is set to) and a theme. Both are remembered here and nowhere else,
// and are attributes of <html>, so a change is the stylesheets' alone and is
// seen at once: nothing is drawn again. index.html sets both before the first
// paint, with this list of its own (a test holds the two together).
//   data-theme    light | dark (style-tokens.css has Ember in both)
//   data-palette  ember | ocean | forest | indigo | gold (style-themes.css)

// `bar` is the colour of the window's own bar: the page colour of the theme.
export const THEMES = [
  { key: 'ember',    label: 'Ember',    bar: { light: '#EEF1F5', dark: '#0D1117' } },
  { key: 'ocean',    label: 'Ocean',    bar: { light: '#E8F1F7', dark: '#071521' } },
  { key: 'forest', label: 'Forest', bar: { light: '#EBF2EC', dark: '#0B150F' } },
  { key: 'indigo', label: 'Indigo', bar: { light: '#EDEEF8', dark: '#0D0E1E' } },
  { key: 'gold',   label: 'Gold',   bar: { light: '#F7F2E6', dark: '#16120A' } },
];
export const MODES = [{ key: 'light', label: 'Light' }, { key: 'dark', label: 'Dark' }, { key: 'device', label: 'Auto' }];

const DARK = '(prefers-color-scheme: dark)';
const _device = () => (globalThis.matchMedia?.(DARK).matches === true ? 'dark' : 'light');

// What was chosen. Nothing chosen, or something that is no longer a choice, is the device's own mode, in Ember.
export function chosenMode() { const mode = store.get('theme'); return mode === 'light' || mode === 'dark' ? mode : 'device'; }
export function chosenTheme() { const key = store.get('palette'); return THEMES.some(theme => theme.key === key) ? key : 'ember'; }
export const shownMode = () => (chosenMode() === 'device' ? _device() : chosenMode());

export function applyTheme() {
  const mode = shownMode(), theme = THEMES.find(one => one.key === chosenTheme());
  const root = document.documentElement;
  root.setAttribute('data-theme', mode);
  root.setAttribute('data-palette', theme.key);
  document.querySelector('meta[name="theme-color"]').setAttribute('content', theme.bar[mode]);
  el('themeToggle').innerHTML = icon(mode === 'dark' ? 'sun' : 'moon');
  el('moreTheme').setAttribute('aria-checked', String(mode === 'dark'));
  document.dispatchEvent(new CustomEvent('lg:theme'));   // Settings shows what is chosen
}

export function chooseMode(mode) { if (mode === 'device') store.remove('theme'); else store.set('theme', mode); applyTheme(); }
export function chooseTheme(key) { store.set('palette', key); applyTheme(); }
// The button in the bar and the switch in the More sheet: the other of light and dark.
export const switchMode = () => chooseMode(shownMode() === 'dark' ? 'light' : 'dark');

// Called once, by main.js. The app follows the device while that is what was chosen.
export function initThemes() {
  applyTheme();
  globalThis.matchMedia?.(DARK).addEventListener?.('change', () => { if (chosenMode() === 'device') applyTheme(); });
}
