// The one place the app divides two amounts. When money moves between two
// currencies the form asks for both amounts as they really were, and shows the
// rate they imply. It is a hint about what was typed: never sent, never stored.
// Returns the rate as text, or '' until both amounts are numbers above zero.
export function impliedRate(sent, received) {
  const number = text => { const clean = String(text ?? '').replace(/,/g, '').trim(); return /^\d*\.?\d+$|^\d+\.$/.test(clean) ? Number(clean) : NaN; };
  const from = number(sent), to = number(received);
  if (!(from > 0) || !(to > 0)) return '';
  const rate = to / from;
  // Four places reads well above 1; a small rate needs more to say anything.
  return rate >= 1 ? rate.toFixed(4) : rate.toPrecision(4);
}
