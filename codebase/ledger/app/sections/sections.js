// Every section of the app, in navigation order. A later task adds a section by
// adding one entry here and one file beside this one.
// (The form a transaction is added and edited in is not a section: it is opened
// from Transactions, forms.js.)
//   key    — used in storage and data attributes
//   label  — shown in navigation (dockLabel: shorter text for the phone dock)
//   icon   — a name from _shared/icons.js
//   render — (mount) => void; sets mount.innerHTML, then attaches its events
//   month  — for a screen about one month, which months it can show (core/months.js): 'back' for this month and those
//               before it, 'ahead' for those to come as well. The header then shows the month picker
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
  { key: 'home', label: 'Home', icon: 'home', render: renderHome, month: 'back' },
  { key: 'alerts', label: 'Alerts', icon: 'bell', render: renderAlerts },
  { key: 'transactions', label: 'Transactions', icon: 'list', render: renderTransactions, month: 'back' },
  { key: 'accounts', label: 'Accounts', icon: 'wallet', render: renderAccounts },
  { key: 'budget', label: 'Budget', icon: 'target', render: renderBudget, month: 'ahead', sheetOnly: true },
  { key: 'debts', label: 'Debts', icon: 'down', render: renderDebts },
  { key: 'owed', label: 'Owed', icon: 'owed', render: renderOwed },
  { key: 'recurring', label: 'Recurring', icon: 'repeat', render: renderRecurring, month: 'ahead', sheetOnly: true },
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

// The menu (1.4, core/menu.js): one list on every device, in two parts with a line between them. Alerts is not in
// it: the bell opens it, and Home is marked while it is in front.
export const MENU = [
  ['home', 'transactions', 'accounts', 'budget', 'recurring', 'forecast', 'debts', 'owed', 'goals', 'insights', 'explore'],
  ['payees', 'beneficiaries', 'projects', 'categories', 'settings'],
];
// What stands in the bar of a phone, with New transaction in the middle; everything else is under More.
export const DOCK = ['home', 'transactions', 'budget'];
