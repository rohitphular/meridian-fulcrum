// The screens most likely to be opened next are asked for ahead of time
// (0.47), behind the one in front and without the loader: by the time one is
// opened its answer is already remembered (core/api.js), so it is drawn at
// once. Asked for after the first screen is drawn and again after a change,
// only for what is not remembered, and only while the app is in front and
// online. The answers are kept in memory like every other: nothing here is
// written to the device.
import { state } from './state.js';
import { LedgerAPI } from './api.js';
import { isOlder } from './months.js';

// Long enough for the screen in front to have asked for what it needs.
const WAIT_MS = 400;
// While something is waiting to be asked for, or on its way: read by the
// end-to-end tests, which wait for the app to be at rest.
const MARK = 'prefetch';

let _round = 0;
let _timer = null;

const _month = () => state.month ?? '';

// Each list is one request (core/batch.js); the second goes when the first is back.
const _rounds = [
  () => [LedgerAPI.getOptions(), LedgerAPI.viewHome(_month()), LedgerAPI.viewTransactions(_month()), LedgerAPI.viewAccounts()],
  () => [LedgerAPI.viewInsight(state.insights.view, state.insights.span), LedgerAPI.viewRecurring(_month()), LedgerAPI.viewBudget(_month()), LedgerAPI.viewPayees()],
];

function _mark(on) {
  const root = globalThis.document?.documentElement;
  if (root === undefined || root === null) return;
  if (on) root.dataset[MARK] = 'busy'; else delete root.dataset[MARK];
}

const _resting = () => !state.locked && globalThis.navigator?.onLine !== false && globalThis.document?.visibilityState !== 'hidden'
  // A month the sheet no longer holds is read by the local job, one screen at a time.
  && !isOlder();

async function _run(round) {
  for (const asks of _rounds) {
    if (round !== _round || !_resting()) break;
    await Promise.all(LedgerAPI.quietly(asks));
  }
  if (round === _round) _mark(false);
}

// Asks, in a moment, for what is not remembered. Called again, it starts over.
export function prefetchSoon() {
  stopPrefetch();
  _mark(true);
  const round = _round;
  _timer = setTimeout(() => { _timer = null; _run(round); }, WAIT_MS);
}

// Nothing more is asked for ahead of time (the app is being locked).
export function stopPrefetch() {
  _round++;
  if (_timer !== null) { clearTimeout(_timer); _timer = null; }
  _mark(false);
}
