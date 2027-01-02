// =============================================================================
// LEDGER — Rates: what Settings → Rates says (0.54). One sentence of what a
// rate is for, and a table whose headings read as sentences: what one unit of
// the display currency buys of each other currency, and what one unit of that
// currency is worth in the display currency. Gold is a currency here, by the
// gram. Reads only; nothing in this file converts an amount of the book
// (that is convert_, rates-utils.gs), and there is no fixed rate anywhere.
// =============================================================================

// The dates with no rate that are named in the card; the rest are counted.
const RATES_DAYS_NAMED = 6;

// A rate as it is shown: two places from 1 up, four under that, six under a
// hundredth, so a small rate never reads as nothing.
function fxDigits_(amount) {
  return amount >= 1 ? 2 : amount >= 0.01 ? 4 : 6;
}

// '£0.0094', '₹106.42', '0.0154 g': a rate in a currency, with its sign.
function fxText_(amount, code, symbolOf) {
  const parts = Number(amount).toFixed(fxDigits_(amount)).split('.');
  parts[0] = groupDigits_(parts[0], INDIAN_GROUPING_CURRENCIES.indexOf(code) !== -1);
  const symbol = Object.prototype.hasOwnProperty.call(symbolOf, code) && symbolOf[code] !== '' ? symbolOf[code] : code + ' ';
  return code === GOLD_CODE ? parts.join('.') + '\u00a0' + symbol : symbol + parts.join('.');
}

// One unit of a currency, as a sentence begins with it: '1 GBP', '1 g of gold'.
function fxUnit_(code) {
  return code === GOLD_CODE ? '1 g of gold' : '1 ' + code;
}

// One unit of a currency with its sign: '£1', '₹1', '1 g'.
function fxOne_(code, symbolOf) {
  const symbol = Object.prototype.hasOwnProperty.call(symbolOf, code) && symbolOf[code] !== '' ? symbolOf[code] : code + ' ';
  return code === GOLD_CODE ? '1\u00a0' + symbol : symbol + '1';
}

// The card's sentence and its table: { intro, about_text, columns, rows }.
// `rates` is readRates_(), `currencies` the live lookup rows, `asOf` the
// latest day any rate is of ('' when there is none). A row is a currency in
// use other than the display currency that has a rate on or before that day:
//   { currency_code, currency_text, buys_text, worth_text, as_of_text }
function ratesTable_(rates, currencies, display, asOf) {
  const symbolOf = {}, nameOf = {};
  currencies.forEach(function(row) { symbolOf[textOf_(row.currency_code)] = textOf_(row.symbol); nameOf[textOf_(row.currency_code)] = textOf_(row.currency_value); });
  const displayName = display === GOLD_CODE ? 'gold, by the gram' : Object.prototype.hasOwnProperty.call(nameOf, display) && nameOf[display] !== '' ? display + ' (' + nameOf[display] + ')' : display;
  // The latest day each currency has a rate of.
  const latest = {};
  rates.forEach(function(row) { if (!Object.prototype.hasOwnProperty.call(latest, row.currency_code) || row.rate_on > latest[row.currency_code]) latest[row.currency_code] = row.rate_on; });
  const rows = [];
  currencies.filter(isActive_).forEach(function(row) {
    const code = textOf_(row.currency_code);
    if (code === display || code === '' || asOf === '') return;
    let buys;
    try { buys = convert_(1, display, code, asOf); }
    catch (error) { if (error.message !== 'no_rate') throw error; return; }
    if (!(buys > 0) || !Number.isFinite(buys)) return;
    // Gold has no rate of its own (a gram is the unit every rate is in): it is as old as the display currency's.
    const day = code === GOLD_CODE ? latest[display] : display === GOLD_CODE ? latest[code] : (latest[code] < latest[display] ? latest[code] : latest[display]);
    rows.push({
      currency_code: code,
      currency_text: code === GOLD_CODE ? 'Gold \u00b7 by the gram' : (nameOf[code] === '' ? code : nameOf[code] + ' \u00b7 ' + code),
      buys_text:     fxText_(buys, code, symbolOf),
      short_text:    fxOne_(display, symbolOf) + ' = ' + fxText_(buys, code, symbolOf),
      worth_text:    fxOne_(code, symbolOf) + ' = ' + fxText_(1 / buys, display, symbolOf),
      as_of_text:    day === undefined || day === '' ? '' : shortDay_(day),
    });
  });
  return {
    intro: 'Rates turn other currencies into ' + displayName + '. They come from ' + RATES_SOURCE_NAME
      + ' each day; a transaction uses the rate of its own day, or the latest earlier one.',
    about_text: 'Every rate is stored as the price of one gram of gold in that currency, so any two currencies are one division apart. Nothing is ever converted at a fixed rate. Source: ' + RATES_SOURCE_NAME + '.',
    columns: [
      { key: 'currency', label: 'Currency', numeric: false },
      { key: 'buys', label: fxUnit_(display) + ' buys', numeric: true },
      { key: 'worth', label: 'Worth in ' + (display === GOLD_CODE ? 'gold' : display), numeric: true },
      { key: 'as_of', label: 'As of', numeric: false },
    ],
    rows: rows,
  };
}
