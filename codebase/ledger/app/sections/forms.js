import { renderAdd } from './add.js';
import { renderImport } from './import.js';
import { renderReconcile } from './reconcile.js';

// Screens that are opened from another one and have no place of their own in
// the navigation (sections.js lists those that do). `parent` is the section
// the navigation shows as current while one is open, and the one the app
// comes back to when it is opened again.
// The form a transaction is added and edited in is one of them (0.39): it is
// part of Transactions. `dock` gives it the raised button in the middle of the
// phone's dock (`dockLabel` under it), a shortcut that opens it; `sheetOnly`
// and `headingTitle` are as in sections.js.
export const FORMS = [
  { key: 'add', label: 'New transaction', dockLabel: 'New', icon: 'plus', render: renderAdd, parent: 'transactions', dock: true, sheetOnly: true, headingTitle: true },
  { key: 'import', label: 'Import statement', icon: 'upload', render: renderImport, parent: 'transactions', headingTitle: true },
  { key: 'reconcile', label: 'Reconcile', icon: 'check', render: renderReconcile, parent: 'accounts' },
];

// What the phone's dock is laid out from: the sections, with the form that has
// a shortcut there (`dock`) after the section it belongs to. The side bar and
// the More sheet list the sections alone.
export function dockKeys(sectionKeys) {
  const keys = sectionKeys.slice();
  const shortcut = FORMS.find(form => form.dock === true);
  if (shortcut !== undefined) keys.splice(keys.indexOf(shortcut.parent) + 1, 0, shortcut.key);
  return keys;
}
