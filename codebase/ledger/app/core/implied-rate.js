// The one place the app divides two amounts. When money moves between two
// currencies the form asks for both amounts as they really were, and shows the
// rate they imply. It is a hint about what was typed: never sent, never stored.

// An amount as the server reads one (moneyField_ in api/app-money.gs), so the
// hint never shows a rate for something Save would refuse, and never stays
// silent for something Save would take: digits with grouping commas where
// they belong, a point with nothing before it or nothing after it, at most two
// decimal places, one currency sign in front, below ten thousand million.
// Returns the number, or NaN. A test runs the same texts through both.
const NUMBER_TEXT = /^-?((\d+|\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})*,\d{3})(\.\d*)?|\.\d+)$/;
const MONEY_SIGN = /^(-?)\s*[\u00a3$\u20ac\u20b9\u00a5]\s*(-?)(?=[\d.])/;
const MONEY_LIMIT = 1e10;

export function readAmount(typed) {
  let text = String(typed ?? '').trim().replace(/\u2212/g, '-');
  const sign = MONEY_SIGN.exec(text);
  if (sign !== null && !(sign[1] !== '' && sign[2] !== '')) text = sign[1] + sign[2] + text.slice(sign[0].length);
  if (!NUMBER_TEXT.test(text)) return NaN;
  const dot = text.indexOf('.');
  if (dot !== -1 && text.length - dot - 1 > 2) return NaN;
  const n = Number(text.replace(/,/g, ''));
  if (!Number.isFinite(n) || Math.abs(n) >= MONEY_LIMIT) return NaN;
  const pennies = Math.round(Math.abs(n) * 100) / 100;
  return n < 0 ? -pennies : pennies;
}

// Returns the rate as text, or '' until both amounts are numbers above zero.
export function impliedRate(sent, received) {
  const from = readAmount(sent), to = readAmount(received);
  if (!(from > 0) || !(to > 0)) return '';
  const rate = to / from;
  // Four places reads well above 1; a small rate needs more to say anything.
  return rate >= 1 ? rate.toFixed(4) : rate.toPrecision(4);
}
