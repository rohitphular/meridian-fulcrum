// Every section of the app, in navigation order. A later task adds a section by
// adding one entry here and one file beside this one.
//   key    — used in storage and data attributes
//   label  — shown in navigation (dockLabel: shorter text for the phone dock)
//   icon   — a name from _shared/icons.js
//   render — (mount) => void; sets mount.innerHTML, then attaches its events
//   month  — true for a screen about one month: the header shows the month picker
import { renderAccounts } from './accounts.js';
import { renderAdd } from './add.js';
import { renderBudget } from './budget.js';
import { renderCategories } from './categories.js';
import { renderDebts } from './debts.js';
import { renderHome } from './home.js';
import { renderPayees } from './payees.js';
import { renderRecurring } from './recurring.js';
import { renderSettings } from './settings.js';
import { renderTransactions } from './transactions.js';

export const SECTIONS = [
  { key: 'home', label: 'Home', icon: 'home', render: renderHome, month: true },
  { key: 'transactions', label: 'Transactions', icon: 'list', render: renderTransactions, month: true },
  { key: 'add', label: 'Add transaction', dockLabel: 'Add', icon: 'plus', render: renderAdd },
  { key: 'accounts', label: 'Accounts', icon: 'wallet', render: renderAccounts },
  { key: 'budget', label: 'Budget', icon: 'target', render: renderBudget, month: true },
  { key: 'debts', label: 'Debts', icon: 'down', render: renderDebts, month: true },
  { key: 'recurring', label: 'Recurring', icon: 'repeat', render: renderRecurring, month: true },
  { key: 'payees', label: 'Payees', icon: 'store', render: renderPayees },
  { key: 'categories', label: 'Categories', icon: 'tag', render: renderCategories },
  { key: 'settings', label: 'Settings', icon: 'sliders', render: renderSettings },
];
