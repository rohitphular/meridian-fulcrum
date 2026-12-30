import { renderAdd } from './add.js';
import { renderImport } from './import.js';
import { renderReconcile } from './reconcile.js';
import { state } from '../core/state.js';

// Screens that are opened from another one and have no place of their own in
// the navigation (sections.js lists those that do). `parent` is the section
// the navigation shows as current while one is open, and the one the app
// comes back to when it is opened again.
// The form a transaction is added and edited in is one of them (0.39): it is
// part of Transactions, unless it confirms a recurring one (0.67): then it is part of Recurring, as its trail says. `dock` gives it the raised button in the middle of the
// phone's dock (`dockLabel` under it), a shortcut that opens it; `sheetOnly`
// and `headingTitle` are as in sections.js.
// Import is opened from several screens (Transactions, Accounts, Payees,
// Recurring, Settings): its `parent` is the one it was opened from this time
// (importParent), so the navigation never shows a section the user did not choose.
export const FORMS = [
  { key: 'add', label: 'New transaction', dockLabel: 'New', icon: 'plus', render: renderAdd, get parent() { return (state.add.confirming ?? null) === null ? 'transactions' : 'recurring'; }, home: 'transactions', dock: true, sheetOnly: true, headingTitle: true },
  { key: 'import', label: 'Import statement', icon: 'upload', render: renderImport, get parent() { return importParent(state.import.from); }, headingTitle: true },
  { key: 'reconcile', label: 'Reconcile', icon: 'scales', render: renderReconcile, parent: 'accounts' },
];

// The section Import belongs to while it is open: the one it was opened from
// (`from`, kept by openImport in import.js). Opened from another of these
// screens (Reconcile), it is that screen's own section; opened from nowhere
// that is known, it is Transactions, as it always was.
export function importParent(from) {
  if (typeof from !== 'string' || from === '' || from === 'import') return 'transactions';
  const form = FORMS.find(entry => entry.key === from);
  return form === undefined ? from : form.parent;
}

// What the phone's dock is laid out from: the sections, with the form that has
// a shortcut there (`dock`) after the section it belongs to (`home`). The side bar and
// the More sheet list the sections alone.
// On a phone Alerts is in the More sheet, wherever it stands in the order: the bell is always in sight there.
export function dockKeys(sectionKeys) {
  const keys = sectionKeys.filter(key => key !== 'alerts');
  if (keys.length < sectionKeys.length) keys.splice(3, 0, 'alerts');
  const shortcut = FORMS.find(form => form.dock === true);
  if (shortcut !== undefined) keys.splice(keys.indexOf(shortcut.home) + 1, 0, shortcut.key);
  return keys;
}
