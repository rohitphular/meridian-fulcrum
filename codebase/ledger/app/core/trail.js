// Where the screen is (0.55). Two things are worked out here, from the state
// alone, for every screen alike:
//   - the trail a screen hands to pageHead (`trailOf`): the section first, as
//     the navigation names it, then what the screen says is under it;
//   - the place the screen is at (`placeOf`): the deep link that opens it
//     again, which is what an entry of the browser's history stands for
//     (core/nav.js), so Back and Forward walk the same places the trail names.
// Nothing here knows a label: a section's is the navigation's, every other is
// the server's, handed in by the screen.
import { labelOf } from './paint.js';
import { settingsWide } from './utils.js';

// The trail of a screen under `key`: [{ label, go }]. `under` is what the
// screen is showing below its section, outermost first, each { label, go? };
// an entry with no label is left out. With nothing under it the trail is
// empty: a screen at the top level draws none.
export function trailOf(key, under = [], label = '') {
  const below = (Array.isArray(under) ? under : []).filter(one => one !== null && typeof one === 'object' && typeof one.label === 'string' && one.label !== '');
  if (below.length === 0) return [];
  return [{ label: label !== '' ? label : labelOf(key) || key, go: key }, ...below.map(one => ({ label: one.label, go: typeof one.go === 'string' ? one.go : '' }))];
}

// The trail of a screen reached from another (Import, Reconcile): `link` is
// the place it goes back to ('accounts', 'settings:data'), `title` its own
// name. A section of Settings is named as view_settings names it.
export function trailFrom(link, title, s) {
  const [key, part] = String(link ?? '').split(':');
  if (key === '') return [];
  const section = key === 'settings' && typeof part === 'string' ? (Array.isArray(s?.settings?.data?.sections) ? s.settings.data.sections : []).find(one => one?.key === part) : undefined;
  return trailOf(key, [...(section === undefined || typeof section.label !== 'string' ? [] : [{ label: section.label, go: 'settings:' + part }]), { label: title }]);
}

// The trail of a screen that a figure on Home opened (0.56): Home first, so the
// way back is on the page. `trail` is the screen's own, `label` its title when
// it has none. A screen opened any other way keeps the trail it has.
export function trailFromHome(s, key, label, trail = []) {
  return s.came !== key ? trail : [{ label: labelOf('home') || 'Home', go: 'home' }, ...(trail.length === 0 ? [{ label }] : trail)];
}

// A section is opened from the navigation: not from Home, and Transactions
// and Explore without what a link narrowed them to. A filter chosen on the screen
// itself is kept, as ever.
export function fromNav(s, key) {
  s.came = '';
  if (key === 'projects') s.projectPage = { id: '', status: 'idle', data: null, message: '' };
  if (key === 'explore' && s.explore?.via === true) s.explore = { status: 'idle', data: null, message: '', measure: '', by: '', span: '', filters: [] };
  if (key !== 'transactions' || s.transactions?.via !== true) return;
  s.transactions = { ...s.transactions, kind: '', group: '', sub: '', who: '', span: '', via: false, place: '', status: 'idle', data: null, message: '', open: null };
}

// What the browser tab says for a trail: the place first, then what it is
// under ("Rates · Settings"). '' for a screen with no trail.
export function trailTitle(labels) {
  const list = (Array.isArray(labels) ? labels : []).map(label => String(label ?? '').trim()).filter(label => label !== '');
  return list.length < 2 ? '' : list.slice().reverse().join(' \u00b7 ');
}

const _part = value => encodeURIComponent(String(value));

// A place inside a view of Insights: the tab chosen and the nodes opened under it.
export function insightPlace(view, tab = '', path = []) {
  const nodes = Array.isArray(path) ? path : [];
  return 'insights' + (view === '' ? '' : ':' + view) + (nodes.length === 0 ? '' : '/' + [tab, ...nodes].map(_part).join('/'));
}

// What Explore is asked, as view_explore takes it: its three choices and a value for each thing it is narrowed by (0.64).
export function exploreAsked(s) {
  return { measure: s.measure, by: s.by, span: s.span, ...Object.fromEntries(s.filters.map(one => [one.key, one.value])) };
}

// Explore as it stands: 'explore:cost/group/all/project=<id>', a filter for each further part in the order they were made.
export function explorePlace(s) {
  const parts = [s.measure, s.by, s.span].map(_part).concat(s.filters.map(one => one.key + '=' + _part(one.value)));
  return parts.every(part => part === '') ? 'explore' : 'explore:' + parts.join('/');
}

// The place the state is at, as the link that opens it: 'settings:rates',
// 'insights:beneficiaries/…', 'payees:type', 'categories:income'. A section
// that shows one thing is its own key.
export function placeOf(s) {
  const key = s.section;
  // Transactions as a link narrowed it is a place of its own, so Back returns to the list it was opened from (0.97).
  if (key === 'transactions') return s.transactions?.via === true && s.transactions.place ? s.transactions.place : key;
  if (key === 'settings') {
    const nav = s.setNav ?? { key: '', open: false };
    const shown = settingsWide() ? nav.key !== '' : nav.open === true && nav.key !== '';
    return shown ? 'settings:' + nav.key : 'settings';
  }
  if (key === 'insights') return insightPlace(s.insights.view ?? '', s.insights.tab ?? '', s.insights.path);
  if (key === 'payees') return typeof s.payees.view === 'string' && s.payees.view !== '' ? 'payees:' + s.payees.view : 'payees';
  if (key === 'categories') return typeof s.categories.kind === 'string' && s.categories.kind !== '' ? 'categories:' + s.categories.kind : 'categories';
  if (key === 'explore') return explorePlace(s.explore);
  if (key === 'projects') return s.projectPage?.id ? 'projects:see:' + s.projectPage.id : 'projects';
  return String(key ?? '');
}
