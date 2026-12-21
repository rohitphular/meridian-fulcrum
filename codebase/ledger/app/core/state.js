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

  // The month the month screens show: yyyy-MM, or null for the server's
  // current month until view_months has answered. `months` is that answer.
  month: null,
  months: { status: 'idle', data: null },

  // Transactions for `month`. `open` is the id of the row showing its whole
  // line and its actions, `deleting` the id of the row asking "Delete?".
  // `kind`, `q` and `sub` (a subcategory_key) narrow the list; they are sent
  // to the server, which does the narrowing, and survive a reload.
  transactions: { status: 'idle', data: null, message: '', open: null, deleting: null, kind: '', q: '', sub: '' },

  // The add form. It survives a reload, so several entries can follow each
  // other. `sub` and `kind` are the chosen subcategory and kind (null: the
  // server's default); `subOf` remembers the subcategory last chosen per kind.
  // `pick` is the category picker being open, `q` its search text.
  // `draft` holds what was typed; `when` '' means now; `amount2` is the amount
  // received when the two accounts hold different currencies.
  // `flash` is null or { text, warn } from the last save.
  // `draft.payee` is the payee's name as typed; `payeeHint` is the server's
  // line about it ('' until it has answered). `touched` says which of the
  // subcategory and the two accounts were chosen by hand for this entry: a
  // payee used before fills in only the ones that were not.
  // `editing` is null, or the transaction being corrected in this form:
  // { id, status: idle | loading | ok | failed, updated_at, note, message,
  //   keep: the sub, kind and draft of the new entry the form held before }.
  add: { sub: null, kind: null, subOf: {}, pick: false, q: '', draft: { amount: '', amount2: '', from: '', to: '', when: '', description: '', payee: '' }, payeeHint: '', touched: { sub: false, from: false, to: false }, error: '', flash: null, saving: false, editing: null },

  // Payees. `q` and `unset` (only payees with no type) narrow the list; they
  // are sent to the server and survive a reload. `open` is the id of the row
  // showing its actions; `mode` is what that row is doing: null (its actions),
  // 'edit', 'merge' or 'retire'. `draft` holds the edit form's values, `into`
  // the payee chosen to merge into, `error` the refusal shown in the row.
  payees: { status: 'idle', data: null, message: '', q: '', unset: false, open: null, mode: null, draft: null, into: '', error: '' },
};
