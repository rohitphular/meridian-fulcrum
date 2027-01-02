// =============================================================================
// LEDGER — Quotes at the top of Home (1.8): the owner's own, kept as one row of
// `settings` (quotes, a JSON list), with lines about the progress made mixed in
// when they are true. Which lines are shown, in what order and for how long is
// decided here; the page only turns them.
// =============================================================================

const QUOTES_SETTING   = 'quotes';
const QUOTES_SHOW      = 'quotes_show';
const QUOTES_EVERY     = 'quotes_every';
const QUOTES_PROGRESS  = 'quotes_progress';
// One cell of the sheet holds them all: 100 of the longest fit with room to spare.
const QUOTES_MOST      = 100;
const QUOTE_WORDS_MAX  = 200;
const QUOTE_WHO_MAX    = 60;
const QUOTES_DAILY     = 'day';
// How fast a line is read: a long one stays longer than was asked for.
const QUOTE_WORDS_A_SECOND = 4;

// What there is until the owner changes the list. Nobody is named: nobody said them.
const QUOTES_TO_START = [
  'Every pound I pay off is a pound I get back.',
  'Small steps, every day.',
  'I am building a life I do not need to borrow for.',
  'Spend on what matters. Skip the rest.',
  'Future me is counting on today.',
  'I do not have to be perfect. I have to keep going.',
];

function quotesEvery_() {
  return [
    { value: '3',  label: 'Every 3 seconds' }, { value: '5', label: 'Every 5 seconds' },
    { value: '10', label: 'Every 10 seconds' }, { value: '15', label: 'Every 15 seconds' },
    { value: QUOTES_DAILY, label: 'Every day' },
  ];
}

// [{ id, words, who }], oldest first. A list that cannot be read is an empty one; the cell is left as it is until the next change.
function readQuotes_() {
  const kept = settingValue_(QUOTES_SETTING);
  if (kept === '') return QUOTES_TO_START.map(function(words, at) { return { id: 'start-' + (at + 1), words: words, who: '' }; });
  let list = [];
  try { list = JSON.parse(kept); }
  catch (error) { console.warn('readQuotes_: error=quotes_unreadable'); }
  return (Array.isArray(list) ? list : []).filter(function(one) { return isPlainObject_(one) && typeof one.id === 'string' && typeof one.words === 'string' && one.words !== ''; })
    .map(function(one) { return { id: one.id, words: one.words, who: typeof one.who === 'string' ? one.who : '' }; });
}

// A value of one of the three settings, or null when it is not one.
function cleanQuoteSetting_(key, text) {
  if (key === QUOTES_EVERY) return quotesEvery_().some(function(one) { return one.value === text; }) ? text : null;
  return text === 'on' || text === 'off' ? text : null;
}

// ── save_quote, delete_quote ──────────────────────────────────────────────────

function quoteText_(value) { return (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim(); }

// { words, who, id } : a new one without an id. The same one sent twice (its first answer was lost) is one.
function saveQuote_(body) {
  const words = quoteText_(body.words), who = quoteText_(body.who), id = textOf_(body.id);
  if (words === '') return { ok: false, error: 'quote_words_required' };
  if (words.length > QUOTE_WORDS_MAX) return { ok: false, error: 'quote_words_long' };
  if (who.length > QUOTE_WHO_MAX) return { ok: false, error: 'quote_who_long' };
  forgetSettings_();
  const list = readQuotes_(), found = list.filter(function(one) { return one.id === id; })[0];
  if (id !== '' && found === undefined) return { ok: false, error: 'quote_not_found' };
  const same = list.filter(function(one) { return one.words.toLowerCase() === words.toLowerCase() && one !== found; })[0];
  if (same !== undefined) return id === '' && same.who === who ? { ok: true, data: { id: same.id, message: 'You have that quote already.' } } : { ok: false, error: 'quote_exists' };
  if (found === undefined && list.length >= QUOTES_MOST) return { ok: false, error: 'quotes_full' };
  const quote = found === undefined ? { id: Utilities.getUuid(), words: words, who: who } : Object.assign(found, { words: words, who: who });
  if (found === undefined) list.push(quote);
  writeSetting_(QUOTES_SETTING, JSON.stringify(list));
  console.log('saveQuote_: id=' + quote.id + ' count=' + list.length);
  return { ok: true, data: { id: quote.id, message: 'Saved.' } };
}

// One that is gone already is no mistake: it is what was asked for.
function deleteQuote_(body) {
  forgetSettings_();
  const list = readQuotes_(), id = textOf_(body.id), left = list.filter(function(one) { return one.id !== id; });
  if (id === '') return { ok: false, error: 'quote_not_found' };
  if (left.length < list.length) writeSetting_(QUOTES_SETTING, JSON.stringify(left));
  console.log('deleteQuote_: count=' + left.length);
  return { ok: true, data: { message: 'Deleted.' } };
}

// ── Settings → My quotes ──────────────────────────────────────────────────────

function quotesCard_() {
  const settings = readSettings_(), list = readQuotes_();
  return {
    hint: 'Shown at the top of Home to keep you going.',
    switches: [
      { key: QUOTES_SHOW,     label: 'Show on Home',        on: settings[QUOTES_SHOW] === 'on' },
      { key: QUOTES_PROGRESS, label: 'Include my progress', on: settings[QUOTES_PROGRESS] === 'on' },
    ],
    every: { key: QUOTES_EVERY, label: 'Change quote', value: settings[QUOTES_EVERY], options: quotesEvery_() },
    form: { words_label: 'Quote', who_label: 'Who said it (optional)', new_label: 'New quote', add_label: 'Add', save_label: 'Save', cancel_label: 'Cancel', words_max: QUOTE_WORDS_MAX, who_max: QUOTE_WHO_MAX,
      edit_label: 'Edit', delete_label: 'Delete', ask: 'Delete this quote?', no_label: 'Keep' },
    rows: list,
    empty_text: 'There are no quotes yet.',
  };
}

// What the row of Settings says.
function quotesRowText_() {
  return settingValue_(QUOTES_SHOW) === 'on' ? formatNumber_(readQuotes_().length, 0) : 'Off';
}

// ── Home ──────────────────────────────────────────────────────────────────────

// The panel: null when it is switched off or there is nothing to say. The first line is another one each day.
// `seconds` is how long each stays; 0 is a line for the whole day.
function homeQuotes_(plan, accounts, display, today, money) {
  const settings = readSettings_();
  if (settings[QUOTES_SHOW] !== 'on') return null;
  const quotes = readQuotes_().map(function(one) { return { text: one.words, who: one.who, icon: '' }; });
  const mine = settings[QUOTES_PROGRESS] === 'on' ? progressLines_(plan, accounts, display, today, money).map(function(text) { return { text: text, who: '', icon: 'flag' }; }) : [];
  // Spread evenly among the quotes, one after the first.
  const gap = Math.max(1, Math.floor(quotes.length / Math.max(1, mine.length))), lines = [];
  quotes.forEach(function(one, at) { lines.push(one); if (at % gap === 0 && mine.length > 0) lines.push(mine.shift()); });
  const all = lines.concat(mine);
  if (all.length === 0) return null;
  const first = Math.floor(Date.parse(today + 'T00:00:00Z') / 86400000) % all.length, every = settings[QUOTES_EVERY];
  return {
    label: 'Quotes', previous_label: 'Previous quote', next_label: 'Next quote',
    lines: all.slice(first).concat(all.slice(0, first)).map(function(one) {
      return Object.assign(one, { seconds: every === QUOTES_DAILY ? 0 : Math.max(Number(every), 1 + Math.ceil((one.text + ' ' + one.who).trim().split(' ').length / QUOTE_WORDS_A_SECOND)) });
    }),
  };
}

// What has been achieved, each only when it is so: never what has not.
function progressLines_(plan, accounts, display, today, money) {
  const lines = [], whole = function(amount, currency) { return money(Math.round(amount), currency, 0); };
  if (plan !== null) {
    const moved = planCleared_(plan, accounts, display, today), gone = roundMoney_(moved.start - moved.now);
    // With a debt that has no rate, what is left is not all there is.
    if (plan.lost.length === 0 && gone >= 1) lines.push('You have cleared ' + whole(gone, display) + ' of debt' + sinceText_(moved.from, today) + '.');
    if (moved.cleared > 0) lines.push(moved.cleared === moved.count ? (moved.count === 1 ? 'Your debt is gone.' : 'All ' + moved.count + ' of your debts are gone.') : moved.cleared + ' of your ' + moved.count + ' debts ' + (moved.cleared === 1 ? 'is' : 'are') + ' gone.');
    if (plan.inside.length > 0 && plan.lost.length === 0 && plan.run.done) {
      const pace = planPace_(plan.chosen.aim, monthAfter_(plan.month, plan.run.months));
      if (pace.indexOf('ahead') !== -1) lines.push('You are ' + pace + '.');
    }
  }
  const of = {};
  accounts.forEach(function(row) { of[String(row.id)] = row; });
  readGoals_().filter(function(goal) { return isOpenGoal_(goal) && textOf_(goal.kind) === GOAL_SAVE; }).forEach(function(goal) {
    const account = of[textOf_(goal.account_id)];
    if (account === undefined || !isActive_(account)) return;
    const saved = Math.min(goalHeld_(account, today) - (Number(goal.start_amount) || 0), Number(goal.target_amount) || 0);
    if (saved >= 1) lines.push('You have saved ' + whole(saved, textOf_(account.currency_code)) + ' towards ' + textOf_(goal.name) + '.');
  });
  return lines;
}

// ' since January', with the year when it is another one. '' when the day is not known, or is in this very month.
function sinceText_(day, today) {
  if (day === '' || day.slice(0, 7) >= today.slice(0, 7)) return '';
  const label = monthOption_(day.slice(0, 7)).label;
  return ' since ' + (day.slice(0, 4) === today.slice(0, 4) ? label.replace(/ \d{4}$/, '') : label);
}
