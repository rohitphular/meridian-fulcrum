import { renderImport } from './import.js';
import { renderReconcile } from './reconcile.js';

// Screens that are opened from another one and have no place of their own in
// the navigation (sections.js lists those that do). `parent` is the section
// the navigation shows as current while one is open, and the one the app
// comes back to when it is opened again.
export const FORMS = [
  { key: 'import', label: 'Import statement', icon: 'doc', render: renderImport, parent: 'transactions' },
  { key: 'reconcile', label: 'Reconcile', icon: 'check', render: renderReconcile, parent: 'accounts' },
];
