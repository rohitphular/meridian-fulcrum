// =============================================================================
// LEDGER — What every screen's payload is built from (0.46): the figures of
// its strip, the disclosure under it, a badge, the columns of its table, a
// bar. The browser only draws these (_shared/components.js, records.js); what
// they say, in which tone and to how many decimals is decided here.
//
// The precision rule: a summary figure (a strip, a card's total) is in whole
// units; an amount in a row has two decimals; one column never mixes the two.
// =============================================================================

// The tones a badge can have. Anything else is drawn neutral.
const BADGE_TONES = ['neutral', 'positive', 'warning', 'danger', 'info'];

// The longest note a figure of the strip carries. A longer explanation goes
// behind the disclosure (screenHow_).
const STAT_NOTE_LIMIT = 40;

// What the disclosure under a strip is called, on every screen.
const HOW_LABEL = 'How this is worked out';

// One figure of a strip: { key, label, amount, text, tone, note }. `text` is
// what is shown (already formatted, whole units for money); `amount` the
// figure for a test or a script, '' when it is not money. A note longer than
// the limit is dropped here rather than drawn: say it in the disclosure.
function screenStat_(key, label, text, options) {
  const more = options === undefined ? {} : options;
  const note = textOf_(more.note);
  return { key: key, label: label, amount: more.amount === undefined ? '' : more.amount, text: text,
    tone: more.tone === undefined ? '' : more.tone, note: note.length <= STAT_NOTE_LIMIT ? note : '' };
}

// The disclosure: its label and the sentences behind it, the empty ones left out.
function screenHow_(lines) {
  return { label: HOW_LABEL, lines: lines.filter(function(line) { return textOf_(line) !== ''; }) };
}

// A badge: { label, tone }, the tone one of BADGE_TONES.
function screenBadge_(label, tone) {
  return { label: label, tone: BADGE_TONES.indexOf(tone) === -1 ? 'neutral' : tone };
}

// A badge as a cell of a table.
function screenBadgeCell_(label, tone) {
  return { text: label, tone: BADGE_TONES.indexOf(tone) === -1 ? 'neutral' : tone };
}

// One column of a table of records: { key, label } and, when given, its kind
// ('lead' over a row's tile, 'actions' after its amount), whether it holds
// figures (`numeric`: set to the right) and whether its heading sorts (`sort`).
function screenColumn_(key, label, options) {
  const column = { key: key, label: label };
  const more = options === undefined ? {} : options;
  ['kind', 'numeric', 'sort'].forEach(function(name) { if (more[name] !== undefined) column[name] = more[name]; });
  return column;
}

// A bar: how full (0 to 100, two places), its tone ('' | 'over' | 'warn' |
// 'share'), what it says to a screen reader, and where a line crosses it.
function screenBar_(share, tone, label, mark) {
  const percent = Math.max(0, Math.min(100, Number(share) || 0));
  return { percent: percent.toFixed(2), tone: tone, label: label, mark: mark === undefined ? '' : mark };
}

// "3 payees": a count with its noun, for a subtitle of facts.
function screenFacts_(parts) {
  return parts.filter(function(part) { return textOf_(part) !== ''; }).join(' \u00b7 ');
}

// The tone of a kind's badge (income, spending, transfer, adjustment).
function kindBadgeTone_(kindKey) {
  const key = textOf_(kindKey);
  return key === INCOME_KIND ? 'positive' : key === TRANSFER_KIND ? 'info' : key === ADJUSTMENT_KIND ? 'warning' : 'neutral';
}
