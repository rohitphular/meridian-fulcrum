// UI state only. Data comes from the server and is rendered as it arrives:
// no totals, rules or lists are worked out in the browser.
export const state = {
  section:  null,     // key of the section on screen
  moreOpen: false,    // the phone dock's More sheet

  // Settings → Connection. status: idle | loading | ok | failed
  connection: { status: 'idle', data: null, message: '' },

  // view_settings: the header badge and Settings → Currency and rates.
  // `editing` is the key of the setting being changed.
  settings: { status: 'idle', data: null, message: '', editing: null },

  // Categories. `q` and `kind` narrow the loaded rows; `open` is the
  // subcategory_key of the row showing its actions.
  categories: { status: 'idle', data: null, message: '', q: '', kind: '', open: null },

  // get_options: the lists every form draws from.
  options: { status: 'idle', data: null, message: '' },

  // Accounts. `open` is the id of the row showing its actions.
  // `form` is null or { id (null for a new account), draft, error, closing }.
  // `valuing` is null or { id, valued_on, value, error }.
  accounts: { status: 'idle', data: null, message: '', open: null, form: null, valuing: null },
};
