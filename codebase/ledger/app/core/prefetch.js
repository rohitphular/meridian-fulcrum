// The screens most likely to be opened next are asked for ahead of time
// (0.47), behind the one in front and without the loader: by the time one is
// opened its answer is already remembered (core/api.js), so it is drawn at
// once. Asked for after the first screen is drawn and again after a change,
// only for what is not remembered, and only while the app is in front and
// online. The answers are kept in memory like every other: nothing here is
// written to the device.
import { state } from './state.js';
import { LedgerAPI } from './api.js';
import { loadSuggestions } from './options.js';
import { exploreAsked } from './trail.js';
import { isOlder, monthStep, monthsFor } from './months.js';

// Long enough for the screen in front to have asked for what it needs.
const WAIT_MS = 400;
// While something is waiting to be asked for, or on its way: read by the
// end-to-end tests, which wait for the app to be at rest.
const MARK = 'prefetch';

let _round = 0;
let _timer = null;
let _whole = false;   // every list is waiting or on its way, not only the first

const _month = () => state.month ?? '';

// How each screen asks for itself (`month` is yyyy-MM, or '' for the server's current one).
const _VIEWS = {
  home: month => LedgerAPI.viewHome(month),
  transactions: month => LedgerAPI.viewTransactions(month),
  accounts: () => LedgerAPI.viewAccounts(),
  budget: month => LedgerAPI.viewBudget(month),
  debts: () => LedgerAPI.viewDebts(),
  recurring: month => LedgerAPI.viewRecurring(month),
  forecast: () => LedgerAPI.viewForecast(state.forecast.span),
  owed: () => LedgerAPI.viewOwed(),
  goals: () => LedgerAPI.viewGoals(),
  insights: () => LedgerAPI.viewInsight(state.insights.view, state.insights.span),
  payees: () => LedgerAPI.viewPayees(),
  categories: () => LedgerAPI.viewCategories(),
  beneficiaries: () => LedgerAPI.viewBeneficiaries(),
  projects: () => LedgerAPI.viewProjects(),
  explore: () => LedgerAPI.viewExplore(exploreAsked(state.explore)),
};
// The screens about one month, and which months each can show (`month` in sections/sections.js).
const _MONTHLY = { home: 'back', transactions: 'back', budget: 'ahead', recurring: 'ahead' };

// The month before and the month after the one on screen, for the screen in front (0.52): a step with the
// header's arrows is then drawn at once. Months the sheet no longer holds are left to the local job.
function _around() {
  if (_MONTHLY[state.section] === undefined || state.months.status !== 'ok') return [];
  return [-1, 1].map(step => monthStep(monthsFor(state.months.data.months, _MONTHLY[state.section]), state.month, step)).filter(month => month !== null && !isOlder(month)).map(month => _VIEWS[state.section](month));
}

// The other insights over the period on screen, while Insights is in front (0.52): choosing one is then drawn at once.
// One with periods of its own (the year in review) is asked for when it is chosen: its answer is no other period's.
function _otherInsights() {
  const s = state.insights;
  if (state.section !== 'insights' || s.status !== 'ok' || !Array.isArray(s.data.views)) return [];
  return s.data.views.filter(view => view !== null && typeof view === 'object' && typeof view.key === 'string' && view.selected !== true && view.own_period !== true).map(view => LedgerAPI.viewInsight(view.key, s.span));
}

// Each list is one request (core/batch.js); the next goes when the one before is back. What matters to the
// screen in front goes first; a list with nothing left to ask sends nothing.
const _rounds = [
  () => [..._around(), ..._otherInsights()],
  () => [LedgerAPI.getOptions(), _VIEWS.home(_month()), _VIEWS.transactions(_month()), _VIEWS.accounts(), loadSuggestions()],
  () => [_VIEWS.insights(), _VIEWS.recurring(_month()), _VIEWS.budget(_month()), _VIEWS.payees()],
  () => [_VIEWS.debts(), _VIEWS.owed(), _VIEWS.forecast(), _VIEWS.goals(), _VIEWS.categories(), _VIEWS.beneficiaries(), _VIEWS.projects(), _VIEWS.explore()],
];

// What the first screen asks the moment someone has signed in: sent with the sign-in itself, so the session
// and the first screen come back in one round trip (core/api.js, verify). `section` is the one the app opens on.
// Only the questions: nothing is sent here.
export function firstQuestions(section) {
  const month = _month();
  return LedgerAPI.questionsOf(() => {
    LedgerAPI.viewSettings(); LedgerAPI.viewAttention(); LedgerAPI.viewMonths();
    (_VIEWS[state.section ?? section] ?? _VIEWS.home)(month);
    LedgerAPI.getOptions();
  });
}

function _mark(on) {
  const root = globalThis.document?.documentElement;
  if (root === undefined || root === null) return;
  if (on) root.dataset[MARK] = 'busy'; else delete root.dataset[MARK];
}

const _resting = () => !state.locked && globalThis.navigator?.onLine !== false && globalThis.document?.visibilityState !== 'hidden'
  // A month the sheet no longer holds is read by the local job, one screen at a time.
  && !isOlder();

// `rounds` is every list, or the first alone.
async function _run(round, rounds) {
  for (const asks of rounds) {
    if (round !== _round || !_resting()) break;
    await Promise.all(LedgerAPI.quietly(asks));
  }
  if (round === _round) { _mark(false); _whole = false; }
}

function _soon(rounds) {
  stopPrefetch();
  _mark(true);
  _whole = rounds.length > 1;
  const round = _round;
  _timer = setTimeout(() => { _timer = null; _run(round, rounds); }, WAIT_MS);
}

// Asks, in a moment, for what is not remembered. Called again, it starts over.
export function prefetchSoon() { _soon(_rounds); }

// Another screen or month is in front: only what stands beside it is asked for (its neighbouring months, the
// other insights). While everything is still being asked for, that starts over instead, so nothing is left out.
export function prefetchNear() { _soon(_whole ? _rounds : _rounds.slice(0, 1)); }

// Nothing more is asked for ahead of time (the app is being locked).
export function stopPrefetch() {
  _round++;
  _whole = false;
  if (_timer !== null) { clearTimeout(_timer); _timer = null; }
  _mark(false);
}
