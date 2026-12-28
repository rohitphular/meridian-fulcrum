import { el, esc, createStore, storageOf, dockLayout } from '../../_shared/utils.js';

export { el, esc, dockLayout };

// The maxlength attribute of a text field: the limit the server sent for it
// (`limits`, from get_options and the Payees and Beneficiaries screens) and
// enforces itself. No limit is written in the page; without one from the
// server the field has none.
export const maxLength = (limits, key) => (Number.isInteger(limits?.[key]) && limits[key] > 0 ? ` maxlength="${limits[key]}"` : '');

// Remembered on this device: lg_theme, lg_section.
export const store = createStore('lg', storageOf('localStorage'));

// Where the app was opened from: 'local' on this computer, 'phone' anywhere
// else (GitHub Pages). The server sends the words for both; this picks.
export const runMode = () => (globalThis.CONFIG?.IS_LOCAL === true ? 'local' : 'phone');

// From this width Settings shows its list of sections beside the one chosen
// (0.53); under it, the list or one section. A page that cannot say is wide.
export const SETTINGS_WIDE = '(min-width:900px)';
export const settingsWide = () => globalThis.matchMedia?.(SETTINGS_WIDE).matches !== false;
