import { el, esc, createStore, dockLayout } from '../../_shared/utils.js';

export { el, esc, dockLayout };

// Remembered on this device: lg_theme, lg_section.
export const store = createStore('lg', globalThis.localStorage);

// Where the app was opened from: 'local' on this computer, 'phone' anywhere
// else (GitHub Pages). The server sends the words for both; this picks.
export const runMode = () => (globalThis.CONFIG?.IS_LOCAL === true ? 'local' : 'phone');
