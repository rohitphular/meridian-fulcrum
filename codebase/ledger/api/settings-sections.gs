// =============================================================================
// LEDGER — Settings: the sections of the screen (0.53). Settings is a list of
// sections, each one word, and every card of the screen belongs to exactly one
// of them. The page draws the list and the cards of the section chosen; which
// sections there are, what they are called and what is in each is said here.
// =============================================================================

// Every card the Settings screen can draw, by the key the page knows it by.
const SETTINGS_CARDS = ['preferences', 'appearance', 'rates', 'sync', 'import', 'reset', 'security', 'connection', 'problems'];
function settingsCards_() { return SETTINGS_CARDS.slice(); }

// Where the other screens send the user for one thing in Settings: the section
// that has it, as the page opens it ('settings:<key>').
const SETTINGS_RATES_TARGET = 'settings:rates';
const SETTINGS_DATA_TARGET  = 'settings:data';
// Sections Settings no longer has, and the screen each one's link opens now:
// who spending is for is a screen of its own since 0.54 ('settings:people').
function settingsMoved_() { return { people: 'beneficiaries' }; }

// The sections in the order of the list. `label` is ONE word, always: it is
// what the list shows (a test holds every label to that).
function settingsSectionDefs_() {
  return [
    { key: 'general',  label: 'General',  icon: 'sliders', cards: ['preferences', 'appearance'] },
    { key: 'rates',    label: 'Rates',    icon: 'coins',   cards: ['rates'] },
    { key: 'data',     label: 'Data',     icon: 'db',      cards: ['sync', 'import', 'reset'] },
    { key: 'security', label: 'Security', icon: 'lock',    cards: ['security'] },
    { key: 'about',    label: 'About',    icon: 'info',    cards: ['connection', 'problems'] },
  ];
}

// The list the page draws: [{ key, label, icon, summary, cards }]. `summary`
// is the one line under a section's name on a phone (`summaries`: by key).
// `absent` names the cards this answer does not carry; a section left with no
// card is not sent.
function settingsSections_(summaries, absent) {
  const gone = absent === undefined ? [] : absent;
  return settingsSectionDefs_().map(function(section) {
    return {
      key: section.key, label: section.label, icon: section.icon,
      summary: textOf_(summaries[section.key]),
      cards: section.cards.filter(function(card) { return gone.indexOf(card) === -1; }),
    };
  }).filter(function(section) { return section.cards.length > 0; });
}

// What the cards the page used to name itself are called (0.53), and the
// words of Security: the lock, the session on this device, the sign-in.
function settingsCardWords_() {
  return {
    preferences: { title: 'Preferences' },
    appearance:  { title: 'Appearance', mode_label: 'Mode', theme_label: 'Theme' },   // kept on the device (app/core/themes.js)
    rates:       { title: 'Exchange rates', as_of_label: 'Latest rates', latest_title: 'What each currency is worth', daily_label: 'Turn on the daily fetch', daily_row_label: 'Daily fetch', missing_label: 'Dates with no rate' },
    security: {
      title: 'Lock and sign-in',
      session_label: 'Session',
      lock_label: 'Lock now',
      rows: [{ label: 'Authenticator code', text: versions_().totp ? 'Required at sign-in' : 'Off' }],
      hint: 'Lock now ends the session on this device. The session also ends by itself; signing in again takes your PIN, and your authenticator code when that is on.',
    },
    connection: { title: 'Connection' },
  };
}

// A way from a sentence about a missing exchange rate to the place that
// fetches it: { label, icon, section }. The label names the section by its own word.
function ratesLink_() {
  const section = settingsSectionDefs_().filter(function(one) { return one.key === 'rates'; })[0];
  return { label: 'Open ' + section.label, icon: section.icon, section: SETTINGS_RATES_TARGET };
}
