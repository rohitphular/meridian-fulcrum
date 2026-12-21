// Every section of the app, in navigation order. A later task adds a section by
// adding one entry here and one file beside this one.
//   key    — used in storage and data attributes
//   label  — shown in navigation (dockLabel: shorter text for the phone dock)
//   icon   — a name from _shared/icons.js
//   render — (mount) => void; sets mount.innerHTML, then attaches its events
import { renderAccounts } from './accounts.js';
import { renderCategories } from './categories.js';
import { renderSettings } from './settings.js';

export const SECTIONS = [
  { key: 'accounts', label: 'Accounts', icon: 'wallet', render: renderAccounts },
  { key: 'categories', label: 'Categories', icon: 'tag', render: renderCategories },
  { key: 'settings', label: 'Settings', icon: 'sliders', render: renderSettings },
];
