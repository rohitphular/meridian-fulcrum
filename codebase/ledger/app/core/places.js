// A place is opened by its link (0.55): 'insights:debt', 'settings:rates',
// 'payees:type', 'categories:income', 'accounts:<id>', 'import:accounts',
// 'transactions:for:reena'. One function reads every link there is, for a
// screen that asks for another (lg:open, main.js), for a crumb of the trail
// and for the browser's Back and Forward (core/nav.js). It only moves the
// state; the caller shows the section it answers.
import { openImport } from '../sections/import.js';
import { openInsight } from '../sections/insights.js';
import { openSettings, movedSection } from '../sections/settings.js';
import { startReconcile } from '../sections/reconcile.js';
import { settingsWide } from './utils.js';
import { focusNext, byAttr } from './paint.js';
import { fromNav } from './trail.js';

const _decode = text => { try { return decodeURIComponent(text); } catch (_) { return text; } };

const _NARROWS = { group: 'group', for: 'who', sub: 'sub' };

// What a screen was narrowed to is taken off, so the row is in the list; a list the server narrowed is asked for again.
const _whole = slice => Object.assign(slice, { mode: null, error: '' }, slice.q === '' ? {} : { q: '', status: 'idle', data: null });
const _FINDS = {
  payees: s => { if (s.payees.view === 'unset' || s.payees.unset === true) Object.assign(s.payees, { status: 'idle', data: null }); Object.assign(_whole(s.payees), { view: '', unset: false }); },
  beneficiaries: s => _whole(s.beneficiaries),
  projects: s => { _whole(s.projects); s.projectPage = { id: '', status: 'idle', data: null, message: '' }; },
  categories: (s, rest) => Object.assign(s.categories, { q: '', kind: rest[1], opened: {} }),
};

// A row of `key` is marked, brought into sight and given the keyboard once its screen is drawn. (`openNext`: Transactions opens it when its list arrives.)
export function toRow(s, key, id) {
  const slice = s[key];
  if (slice === null || typeof slice !== 'object' || !('open' in slice)) return;
  Object.assign(slice, { open: id, menu: '' }, key === 'transactions' ? { openNext: id } : {});
  focusNext('.row.tap' + byAttr('data-open', id), { scroll: true });
}

// The row a link was pressed in is kept with the entry of the browser's history, so Back returns to it (nav.js hands it back).
export function keepRow(id) {
  const history = globalThis.history;
  if (typeof id !== 'string' || id === '' || typeof history?.replaceState !== 'function' || history.state === null || typeof history.state !== 'object') return;
  try { history.replaceState({ ...history.state, row: id }, ''); } catch (_) { /* a page that may not touch its history still works */ }
}

// Moves `s` to the place `link` names and answers the key of its section.
// `exact` is for a crumb and for the history: the place is taken as it is
// written, so a link to a section alone is that section at its top (the list
// of Settings, the first view of Payees), not wherever it was left.
// `back` is the history alone: the whole list of Transactions is then another place than a narrowed one,
// while the crumb above a form goes back to the list as it was (0.98).
export function applyPlace(s, link, { exact = false, back = false } = {}) {
  const [key, ...rest] = String(link ?? '').split(':');
  // A section that has moved out of Settings opens as the screen it is now: 'settings:people' (0.54).
  const moved = key === 'settings' ? movedSection(s.settings, rest[0]) : null;
  if (moved !== null) return applyPlace(s, moved, { exact, back });
  if (key === 'insights') {
    // 'insights:debt', 'insights:flow:30d', and a place inside a view: 'insights:beneficiaries/<tab>/<node>/<node>'.
    const [view = '', tab = '', ...path] = String(rest[0] ?? '').split('/').map(_decode);
    const span = rest[1] ?? '';
    if (view !== s.insights.view || (span !== '' && span !== s.insights.span)) openInsight(s, view, span);
    Object.assign(s.insights, { tab, path, selected: '', sort: null });
  }
  // Explore on what it is asked: 'explore:cost/group/all/project=<id>' (0.64). Alone and exact, it is as it first opens.
  if (key === 'explore' && (typeof rest[0] === 'string' || exact)) {
    const [measure = '', by = '', span = '', ...more] = String(rest[0] ?? '').split('/').map(_decode);
    const filters = more.filter(part => part.indexOf('=') > 0).map(part => ({ key: part.slice(0, part.indexOf('=')), value: part.slice(part.indexOf('=') + 1) }));
    if (JSON.stringify([measure, by, span, filters]) !== JSON.stringify([s.explore.measure, s.explore.by, s.explore.span, s.explore.filters])) s.explore = { status: 'idle', data: null, message: '', measure, by, span, filters, via: !exact };
  }
  if (key === 'import') openImport(s, rest.join(':'));
  // Back on a list a link had narrowed: as it was left when it is the same one, and the whole list when it was that (0.97).
  if (key === 'transactions' && exact && s.transactions.via === true) {
    if (s.transactions.place === link) return key;
    if (rest.length === 0 && back) fromNav(s, key);
  }
  // Transactions narrowed to one beneficiary: 'transactions:for:reena' (0.54).
  if (key === 'transactions' && rest[0] === 'for' && typeof rest[1] === 'string' && rest[1] !== '') s.transactions = { ...s.transactions, who: rest[1], group: '', via: false, span: '', status: 'idle', data: null, message: '', open: null };
  // Transactions as one figure of Home (0.56): 'transactions:kind:income', 'transactions:group:debt', 'transactions:group:category:food'.
  // Nothing else narrows it, so the list is what that figure is made of. `via`: the navigation opens the whole list again (core/trail.js).
  if (key === 'transactions' && (rest[0] === 'kind' || rest[0] === 'group') && rest.length > 1) {
    s.transactions = { ...s.transactions, kind: '', q: '', sub: '', who: '', group: '', [rest[0]]: rest.slice(1).join(':'), via: true, place: link, span: '', status: 'idle', data: null, message: '', open: null, deleting: null };
  }
  // Transactions over every month, narrowed to one payee, beneficiary, project or category (0.93):
  // 'transactions:all:group:payee:<id>', 'transactions:all:for:reena', 'transactions:all:sub:groceries'.
  if (key === 'transactions' && rest[0] === 'all' && _NARROWS[rest[1]] !== undefined && rest.length > 2) {
    s.transactions = { ...s.transactions, kind: '', q: '', sub: '', who: '', group: '', [_NARROWS[rest[1]]]: rest.slice(2).join(':'), via: true, place: link, span: 'all', status: 'idle', data: null, message: '', open: null, deleting: null };
  }
  // One of them on its own screen, its row marked and in sight, whatever that screen was narrowed to: 'payees:find:<id>',
  // 'categories:find:<type>:<key>' (0.93).
  if (_FINDS[key] !== undefined && rest[0] === 'find') {
    _FINDS[key](s, rest);
    toRow(s, key, rest[rest.length - 1]);
    return key;
  }
  // Settings on one of its sections: 'settings:rates' (0.53). Alone and exact, it is the list (a wide window: its first section).
  if (key === 'settings') {
    if (typeof rest[0] === 'string' && rest[0] !== '') openSettings(s, rest[0]);
    else if (exact) {
      // Back on the list of a phone, the keyboard is on the section that was open.
      if (s.setNav.open === true && !settingsWide()) focusNext('#setNav ' + byAttr('data-set', s.setNav.key));
      s.setNav = { key: settingsWide() ? '' : s.setNav.key, open: false };
    }
  }
  // Payees on one of its views, or on the form of a new payee: 'payees:type', 'payees:new'.
  if (key === 'payees') {
    if (rest[0] === 'new') s.payees.wantNew = true;
    else if (rest[0] === 'open') s.payees.open = rest[1] ?? null;
    else if (typeof rest[0] === 'string' || exact) {
      const view = rest[0] === 'all' ? '' : rest[0] ?? '';
      // The view of payees with no type is narrowed by the server: the list is asked for again on the way in and out.
      if ((view === 'unset') !== (s.payees.view === 'unset')) Object.assign(s.payees, { status: 'idle', data: null });
      Object.assign(s.payees, { view, open: null });
    }
  }
  // Categories on one type: 'categories:income'.
  if (key === 'categories' && (typeof rest[0] === 'string' || exact)) Object.assign(s.categories, { kind: rest[0] ?? '', open: null });
  // Accounts with one account opened: 'accounts:open:<id>' (Payees and Beneficiaries alike). Reconcile for one: 'reconcile:<id>'.
  if (key === 'accounts' && rest[0] === 'open' && typeof rest[1] === 'string' && rest[1] !== '') s.accounts.open = rest[1];
  if (key === 'debts' && rest[0] === 'open' && typeof rest[1] === 'string' && rest[1] !== '') s.debts.open = rest[1];
  if (key === 'beneficiaries' && rest[0] === 'open' && typeof rest[1] === 'string' && rest[1] !== '') s.beneficiaries.open = rest[1];
  // Projects on the page of one project (0.63): 'projects:see:<id>'. Any other link to Projects is its list.
  if (key === 'projects') s.projectPage = rest[0] === 'see' && typeof rest[1] === 'string' && rest[1] !== '' ? (s.projectPage.id === rest[1] ? s.projectPage : { id: rest[1], status: 'idle', data: null, message: '' }) : { id: '', status: 'idle', data: null, message: '' };
  if (key === 'projects' && rest[0] === 'open' && typeof rest[1] === 'string' && rest[1] !== '') s.projects.open = rest[1];
  // Goals and Recurring the same (0.58). A recurring one is opened in the list of everything that is set up, which is unfolded for it.
  if (key === 'goals' && rest[0] === 'open' && typeof rest[1] === 'string' && rest[1] !== '') s.goals.open = rest[1];
  // Owed to you with the form of a new one, started from a payment: 'owed:from:<id>' (0.85).
  if (key === 'owed' && rest[0] === 'from' && typeof rest[1] === 'string' && rest[1] !== '') s.owed = { ...s.owed, status: 'idle', data: null, message: '', asking: null, error: '', from: rest[1], form: { kind: 'new', id: null, draft: null, note: '', error: '', requestId: '' } };
  if (key === 'recurring' && rest[0] === 'open' && typeof rest[1] === 'string' && rest[1] !== '') Object.assign(s.recurring, { open: 'all:' + rest[1], allOpen: true });
  if (key === 'reconcile' && typeof rest[0] === 'string' && rest[0] !== '' && rest[0] !== s.reconcile.account) startReconcile(s, rest[0]);
  return key;
}
