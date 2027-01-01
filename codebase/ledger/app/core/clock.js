// The time on this device's clock, written as it reads in a named timezone.
// The server says which zone is home; the form's When field starts there.

// A When field's value in words: '5 Jan, 14:30'.
export function whenWords(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
}

// 'yyyy-MM-ddTHH:mm', the value a datetime-local field holds.
export function nowIn(zone, date = new Date()) {
  const options = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  let parts;
  try { parts = new Intl.DateTimeFormat('en-CA', { ...options, timeZone: zone }).formatToParts(date); }
  catch (_) { parts = new Intl.DateTimeFormat('en-CA', options).formatToParts(date); }   // a zone this browser does not know: its own
  const p = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
