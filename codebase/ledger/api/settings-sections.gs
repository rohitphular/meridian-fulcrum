// =============================================================================
// LEDGER — Settings as one page (1.7): rows in groups, each a name, its value
// and one control. A row that opens (`open`) is also a section: the cards
// drawn beside the list on a computer, or in a sheet from the bottom on a
// phone and a tablet. What rows there are, in what order, what each is called
// and what it says is decided here; the page draws them.
// =============================================================================

// Every card the Settings screen can draw, by the key the page knows it by. A setting's own card is its key.
const SETTINGS_CARDS = ['display_currency', 'everyday_accounts', 'pay_income', 'rates', 'quotes', 'sync', 'about'];
function settingsCards_() { return SETTINGS_CARDS.slice(); }

// Where the other screens send the user for one thing in Settings ('settings:<key>').
const SETTINGS_RATES_TARGET = 'settings:rates';
const SETTINGS_DATA_TARGET  = 'settings:copy';
// What Settings had before, and where a link to it goes now.
function settingsMoved_() {
  return { people: 'beneficiaries', general: 'settings:currency', data: 'settings:copy', security: 'settings', preferences: 'settings:currency' };
}

// The groups, top to bottom. A row's `control`: open (its cards), switch, mode and colour (kept on the device, so the
// page knows their values), go (another screen), lock.
function settingsRowDefs_() {
  return [
    { label: 'Your money', rows: [
      { key: 'currency', label: 'Show amounts in',       icon: 'cash',     control: 'open', cards: ['display_currency'] },
      { key: 'everyday', label: 'Everyday accounts',     icon: 'bank',     control: 'open', cards: ['everyday_accounts'] },
      { key: 'payday',   label: 'Payday',                icon: 'calendar', control: 'open', cards: ['pay_income'] },
      { key: 'rates',    label: 'Exchange rates',        icon: 'coins',    control: 'open', cards: ['rates'] },
      { key: 'daily',    label: 'Update rates every day', icon: 'sync',    control: 'switch', setting: 'daily_fetch' },
      { key: 'emails',   label: 'Email reminders',       icon: 'bell',     control: 'switch', setting: REMINDERS_SETTING },
    ] },
    { label: 'Look', rows: [
      { key: 'quotes',   label: 'My quotes',             icon: 'quote',    control: 'open', cards: ['quotes'] },
      { key: 'mode',     label: 'Mode',                  icon: 'sun',      control: 'mode' },
      { key: 'colour',   label: 'Colour',                icon: 'gem',      control: 'colour' },
    ] },
    { label: 'Your data', rows: [
      { key: 'import',   label: 'Import from a file',    icon: 'upload',   control: 'go' },
      { key: 'copy',     label: 'Copy to my database',   icon: 'db',       control: 'open', cards: ['sync'] },
    ] },
    { label: 'Sign-in', rows: [
      { key: 'lock',     label: 'Lock now',              icon: 'lock',     control: 'lock' },
    ] },
    { label: 'About', rows: [
      { key: 'about',    label: 'Ledger ' + APP_VERSION, icon: 'info',     control: 'open', cards: ['about'] },
    ] },
  ];
}

// The rows with their values. `values` is by key: { value } or { on } or { section }; a row with none of its own there is
// drawn without, and one that is null is not there at all.
function settingsGroups_(values) {
  return settingsRowDefs_().map(function(group) {
    return { label: group.label, rows: group.rows.filter(function(row) { return values[row.key] !== null; }).map(function(row) {
      return Object.assign({ key: row.key, label: row.label, icon: row.icon, control: row.control, setting: row.setting || '', value: '', note: '', on: false, tone: '', section: '' }, values[row.key]);
    }) };
  }).filter(function(group) { return group.rows.length > 0; });
}

// The rows that open, as sections of the page: [{ key, label, icon, cards }].
function settingsSections_() {
  const sections = [];
  settingsRowDefs_().forEach(function(group) {
    group.rows.forEach(function(row) { if (row.control === 'open') sections.push({ key: row.key, label: row.label, icon: row.icon, cards: row.cards.slice() }); });
  });
  return sections;
}

// The words of the cards that are not a setting's own.
function settingsCardWords_() {
  return {
    rates: { as_of_label: 'Latest rates', latest_title: 'What each currency is worth', missing_label: 'Dates with no rate' },
    about: { well: 'Working normally', checking: 'Checking\u2026', details_label: 'Technical details', rows: [
      { label: 'Home timezone', text: settingValue_('home_timezone') },
      { label: 'Authenticator code', text: versions_().totp ? 'Required at sign-in' : 'Off' },
    ] },
  };
}

// A way from a sentence about a missing exchange rate to the place that fetches it: { label, icon, section }.
function ratesLink_() {
  return { label: 'Open exchange rates', icon: 'coins', section: SETTINGS_RATES_TARGET };
}
