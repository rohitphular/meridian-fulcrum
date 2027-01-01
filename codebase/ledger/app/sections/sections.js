// Every section of the app, in navigation order. A later task adds a section by
// adding one entry here and one file beside this one.
// (The form a transaction is added and edited in is not a section: it is opened
// from Transactions, forms.js.)
//   key    — used in storage and data attributes
//   label  — shown in navigation (dockLabel: shorter text for the phone dock)
//   icon   — a name from _shared/icons.js
//   render — (mount) => void; sets mount.innerHTML, then attaches its events
//   month  — true for a screen about one month: the header shows the month picker
//   sheetOnly — true for a screen that works on the sheet: for a month the
//               sheet no longer holds it shows the held-in-Postgres card
//   headingTitle — true for a screen whose heading changes with what it is
//               doing: the browser tab is named after the heading on screen
import { renderAccounts } from './accounts.js';
import { renderAlerts } from './alerts.js';
import { renderBeneficiaries } from './beneficiaries.js';
import { renderBudget } from './budget.js';
import { renderCategories } from './categories.js';
import { renderDebts } from './debts.js';
import { renderExplore } from './explore.js';
import { renderForecast } from './forecast.js';
import { renderGoals } from './goals.js';
import { renderHome } from './home.js';
import { renderInsights } from './insights.js';
import { renderOwed } from './owed.js';
import { renderPayees } from './payees.js';
import { renderProjects } from './projects.js';
import { renderRecurring } from './recurring.js';
import { renderSettings } from './settings.js';
import { renderTransactions } from './transactions.js';

export const SECTIONS = [
  { key: 'home', label: 'Home', icon: 'home', render: renderHome, month: true },
  { key: 'alerts', label: 'Alerts', icon: 'bell', render: renderAlerts },
  { key: 'transactions', label: 'Transactions', icon: 'list', render: renderTransactions, month: true },
  { key: 'accounts', label: 'Accounts', icon: 'wallet', render: renderAccounts },
  { key: 'budget', label: 'Budget', icon: 'target', render: renderBudget, month: true, sheetOnly: true },
  { key: 'debts', label: 'Debts', icon: 'down', render: renderDebts, month: true, sheetOnly: true },
  { key: 'owed', label: 'Owed', icon: 'owed', render: renderOwed },
  { key: 'recurring', label: 'Recurring', icon: 'repeat', render: renderRecurring, month: true, sheetOnly: true },
  { key: 'forecast', label: 'Forecast', icon: 'ahead', render: renderForecast },
  { key: 'goals', label: 'Goals', icon: 'flag', render: renderGoals },
  { key: 'insights', label: 'Insights', icon: 'bars', render: renderInsights },
  { key: 'explore', label: 'Explore', icon: 'compass', render: renderExplore },
  { key: 'payees', label: 'Payees', icon: 'store', render: renderPayees },
  { key: 'beneficiaries', label: 'Beneficiaries', icon: 'users', render: renderBeneficiaries },
  { key: 'projects', label: 'Projects', icon: 'briefcase', render: renderProjects },
  { key: 'categories', label: 'Categories', icon: 'tag', render: renderCategories },
  { key: 'settings', label: 'Settings', icon: 'sliders', render: renderSettings },
];

// The places of the menu (0.94, core/menu.js), each with its screens in the order of its tabs. `also` is a screen
// that belongs to a place and is not one of its tabs: Alerts is opened by the bell.
export const GROUPS = [
  { label: 'Home', icon: 'home', keys: ['home'], also: ['alerts'] },
  { label: 'Transactions', icon: 'list', keys: ['transactions'] },
  { label: 'Plan', icon: 'target', keys: ['budget', 'recurring', 'forecast', 'goals'] },
  { label: 'Debts', icon: 'down', keys: ['debts', 'owed'] },
  { label: 'Insights', icon: 'bars', keys: ['insights', 'explore'] },
  { label: 'Manage', icon: 'sliders', keys: ['accounts', 'payees', 'beneficiaries', 'projects', 'categories', 'settings'] },
];
