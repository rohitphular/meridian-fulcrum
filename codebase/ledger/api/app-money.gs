// =============================================================================
// LEDGER — Money: reading an amount that was typed, and writing one as text.
// The browser never formats money: every figure it shows is built here.
// =============================================================================

// Money has two decimal places in every currency an account can hold.
const MONEY_DECIMALS = 2;

// Currencies grouped the Indian way: ₹1,25,00,000.
const INDIAN_GROUPING_CURRENCIES = ['INR'];

function textOf_(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

// A typed number as a Number, or null. Accepts the typographic minus (−),
// grouping commas where they belong (1,234,567 or the Indian 12,34,567), and a
// point with nothing before it or nothing after it (.5 is a half, 1. is one).
// Nothing else: no formulas, no exponents, no space inside, no comma used as a
// decimal point. "12,50" and "1,2,3" are not numbers: taking the commas out
// would have made 1250 and 123 of them. A number (a cell, or JSON) is taken as
// it is. The browser's rate hint reads an amount by the same rule
// (app/core/implied-rate.js); a test keeps the two the same.
const NUMBER_TEXT_PATTERN = /^-?((\d+|\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})*,\d{3})(\.\d*)?|\.\d+)$/;
function parseNumber_(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = textOf_(value).replace(/\u2212/g, '-');
  if (!NUMBER_TEXT_PATTERN.test(text)) return null;
  const n = Number(text.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

// The largest amount of money the app takes in one field, in any currency:
// below ten thousand million (0.42; a million million before). A binary number
// holds every penny up to about ninety million million, and a balance or a
// total adds many amounts up: with this ceiling nine thousand of the largest
// still add up to the penny. Nothing a person owns, owes or is paid comes
// near it; a figure beyond it is a slip of the keyboard.
const MONEY_LIMIT = 1e10;

// Money may be typed the way the app writes it: one currency sign in front,
// with the minus on either side of it and spaces around it ("£5", "£ 5",
// "−£1,510.00"). The sign says nothing about the currency, which is the
// account's. Returns the text without it, the minus kept.
const MONEY_SIGN_PATTERN = /^(-?)\s*[\u00a3$\u20ac\u20b9\u00a5]\s*(-?)(?=[\d.])/;
function moneyText_(value) {
  const text = textOf_(value).replace(/\u2212/g, '-');
  const found = MONEY_SIGN_PATTERN.exec(text);
  if (found === null || (found[1] !== '' && found[2] !== '')) return text;
  return found[1] + found[2] + text.slice(found[0].length);
}

// What a field answers when something was typed that is not a number.
const MONEY_FORMAT_TEXT = 'Enter a number like 12.50: a full stop for the pennies, and commas only between thousands.';

// A typed amount of money for a field whose own refusal is `code`:
// { ok: true, value } with the value to the penny, or the failure to answer
// with:
//   code                not a number as parseNumber_ reads one, once its
//                       currency sign is taken away; with MONEY_FORMAT_TEXT
//                       as its sentence unless nothing was typed
//   'amount_decimals'   more than two decimal places: never rounded silently
//   'amount_too_large'  MONEY_LIMIT or more, either side of zero
// A number sent as a number is read by its shortest text, so 1.005 has three
// places and 1e21 is not a number.
function moneyField_(value, code) {
  const text = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : moneyText_(value);
  if (text === '') return { ok: false, error: code };
  if (!NUMBER_TEXT_PATTERN.test(text)) return { ok: false, error: code, message: MONEY_FORMAT_TEXT };
  const dot = text.indexOf('.');
  if (dot !== -1 && text.length - dot - 1 > MONEY_DECIMALS) return { ok: false, error: 'amount_decimals' };
  const n = Number(text.replace(/,/g, ''));
  if (!Number.isFinite(n)) return { ok: false, error: code, message: MONEY_FORMAT_TEXT };
  if (Math.abs(n) >= MONEY_LIMIT) return { ok: false, error: 'amount_too_large' };
  return { ok: true, value: roundMoney_(n) };
}

// Free text is cut off nowhere: a field longer than its limit is refused.
// The forms are sent these as their maxlength values (textLimits_).
const TEXT_LIMITS = { name: 80, institution: 80, description: 200, notes: 500, note: 500, area: 80, city: 80, country: 80 };

// The limits as the forms are sent them (get_options, view_payees,
// view_beneficiaries): each text field's maxlength is the limit the server
// enforces, never a number written in the page.
function textLimits_() {
  return Object.assign({}, TEXT_LIMITS);
}

// The refusal for a free-text field that is too long, or null. `label` is the
// field as the form names it.
function textTooLong_(value, limit, label) {
  if (textOf_(value).length <= limit) return null;
  return { ok: false, error: 'text_too_long', message: label + ' can be at most ' + limit + ' characters.' };
}

// The first day and the last day the app takes anywhere a date is typed.
const EARLIEST_DAY = '2000-01-01';
const LATEST_DAY   = '2100-12-31';

// The refusal for a day (yyyy-MM-dd, or the start of a longer text) outside
// those bounds, or null. A year typed as 0202 is a slip, not history.
function dayOutOfRange_(day) {
  const text = textOf_(day).slice(0, 10);
  if (text === '' || (text >= EARLIEST_DAY && text <= LATEST_DAY)) return null;
  return { ok: false, error: 'date_out_of_range' };
}

function roundMoney_(n) {
  const rounded = Number(Number(n).toFixed(MONEY_DECIMALS));
  return rounded === 0 ? 0 : rounded;
}

// An amount for a response: a string with two places, never a float.
function amountText_(n) {
  return roundMoney_(n).toFixed(MONEY_DECIMALS);
}

function groupDigits_(digits, indian) {
  if (!indian) return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (digits.length <= 3) return digits;
  return digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + digits.slice(-3);
}

// Returns money(amount, currencyCode, places): "£127.91", "−£1,510.00",
// "₹1,25,00,000", "1,477.71 g". `places` defaults to two; totals pass 0, which gold (the
// display currency XAU, in grams) does not follow. The currencies tab
// is read once, when the formatter is made.
function moneyFormatter_() {
  const symbolOf = {};
  readLookup_('currencies').forEach(function(row) { symbolOf[textOf_(row.currency_code)] = textOf_(row.symbol); });
  return function(amount, code, places) {
    // Gold always keeps its two places: a whole gram is far too much money to
    // round a total to (0.38), where a whole pound or rupee is not.
    const dp = places === undefined || code === GOLD_CODE ? MONEY_DECIMALS : places;
    const parts = Math.abs(Number(amount)).toFixed(dp).split('.');
    const negative = Number(amount) < 0 && Number(parts.join('.')) !== 0;
    parts[0] = groupDigits_(parts[0], INDIAN_GROUPING_CURRENCIES.indexOf(code) !== -1);
    const symbol = Object.prototype.hasOwnProperty.call(symbolOf, code) ? symbolOf[code] : code + ' ';
    // Gold is a weight, not a currency with a sign: its unit follows the figure ("1,477.71 g", 0.48), tied to it
    // by a space that never breaks.
    if (code === GOLD_CODE) return (negative ? '\u2212' : '') + parts.join('.') + '\u00a0' + symbol;
    return (negative ? '\u2212' : '') + symbol + parts.join('.');
  };
}
