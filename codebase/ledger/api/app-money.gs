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

// A typed number as a Number, or null. Accepts the typographic minus (−) and
// grouping commas, nothing else: no formulas, no exponents.
function parseNumber_(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = textOf_(value).replace(/\u2212/g, '-').replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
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
// "₹1,25,00,000". `places` defaults to two; totals pass 0. The currencies tab
// is read once, when the formatter is made.
function moneyFormatter_() {
  const symbolOf = {};
  readLookup_('currencies').forEach(function(row) { symbolOf[textOf_(row.currency_code)] = textOf_(row.symbol); });
  return function(amount, code, places) {
    const dp = places === undefined ? MONEY_DECIMALS : places;
    const parts = Math.abs(Number(amount)).toFixed(dp).split('.');
    const negative = Number(amount) < 0 && Number(parts.join('.')) !== 0;
    parts[0] = groupDigits_(parts[0], INDIAN_GROUPING_CURRENCIES.indexOf(code) !== -1);
    const symbol = Object.prototype.hasOwnProperty.call(symbolOf, code) ? symbolOf[code] : code + ' ';
    return (negative ? '\u2212' : '') + symbol + parts.join('.');
  };
}
