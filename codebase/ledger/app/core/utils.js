import { el, esc, createStore, dockLayout } from '../../_shared/utils.js';

export { el, esc, dockLayout };

// Remembered on this device: lg_theme, lg_section.
export const store = createStore('lg', globalThis.localStorage);
