// =============================================================================
// LEDGER — Recurring: the month's items in groups (0.99): what is waiting to be
// confirmed, what is still to come, and what is done. Each names the keys of
// its rows, in the order of the list; the first of them is open.
// =============================================================================

function recurringGroups_(rows, month, today) {
  const ahead = month === today.slice(0, 7) ? 'Later this month' : 'Expected';
  return [
    { key: 'due', title: 'To confirm', of: ['due'] },
    { key: 'upcoming', title: ahead, of: ['upcoming'] },
    { key: 'done', title: 'Done', of: ['done', 'skipped'] },
  ].map(function(group) {
    const own = rows.filter(function(row) { return group.of.indexOf(row.status) !== -1; });
    return { key: group.key, title: group.title, count_text: String(own.length), rows: own.map(function(row) { return row.key; }) };
  }).filter(function(group) { return group.rows.length > 0; }).map(function(group, i) { group.open = i === 0; return group; });
}

// The one label a row carries: only what asks for something, or what its group does not say.
function recurringFlag_(status, usable, possible) {
  return status === 'skipped' ? screenBadge_('skipped', 'neutral') : status === 'due' && !usable ? screenBadge_('needs editing', 'warning')
    : possible ? screenBadge_('check first', 'warning') : null;
}

// What a row says when it is opened.
function recurringFacts_(parts) {
  return parts.filter(function(part) { return part[1] !== ''; }).map(function(part) { return { label: part[0], text: part[1] }; });
}
