// UI state only. Data comes from the server and is rendered as it arrives:
// no totals, rules or lists are worked out in the browser.
export const state = {
  section:  null,     // key of the section on screen
  locked:   true,     // the sign-in gate is showing: nothing is drawn (core/paint.js)
  moreOpen: false,    // the phone dock's More sheet

  // Settings → Connection. status: idle | loading | ok | failed
  connection: { status: 'idle', data: null, message: '' },

  // view_settings: the header badge and Settings → Currency and rates.
  // `editing` is the key of the setting being changed.
  // `clearing` is App problems asking "Clear?" (since 0.35).
  settings: { status: 'idle', data: null, message: '', clearing: false, reset: null, editing: null },

  // Which section of Settings is chosen (0.53): `key` is one of view_settings'
  // `sections` ('' for the first), kept for as long as the page is open and
  // nowhere else. `open` is that section in front on a phone, where Settings
  // is its list of sections until one is tapped.
  setNav: { key: '', open: false },

  // Settings → Sync, the local job's side (Local only). status: idle |
  // checking | ok | unavailable (the job did not answer) | failed (it answered
  // with a refusal, kept in `message`). `data` is its /status answer.
  // `running` is a sync in hand; `steps` are that run's steps as the job
  // sends them, kept after it ends and across a reload.
  sync: { status: 'idle', data: null, message: '', running: false, steps: [] },

  // Categories. `q` and `kind` narrow the loaded rows; `open` is the
  // subcategory_key of the row showing its actions.
  categories: { status: 'idle', data: null, message: '', q: '', kind: '', open: null },

  // get_options: the lists every form draws from.
  options: { status: 'idle', data: null, message: '' },

  // Accounts. `open` is the id of the row showing its actions.
  // `form` is null or { id (null for a new account), draft, error, closing }.
  // `valuing` is null or { id, valued_on, value, error }.
  accounts: { status: 'idle', data: null, message: '', open: null, form: null, valuing: null, want: null },

  // The month the month screens show: yyyy-MM, or null for the server's
  // current month until view_months has answered. `months` is that answer.
  month: null,
  months: { status: 'idle', data: null },

  // Home for `month` (view_home), drawn as it arrives.
  home: { status: 'idle', data: null, message: '' },

  // Transactions for `month`. `open` is the id of the row showing its whole
  // line and its actions, `deleting` the id of the row asking "Delete?".
  // `kind`, `q`, `sub` (a subcategory_key) and `who` (a beneficiary_key)
  // narrow the list; they are sent to the server, which does the narrowing,
  // and survive a reload. `exporting` is the Export choices being open,
  // `more` the folded actions of a narrow screen being shown (0.38).
  // `focusNew`: the form was left, and the keyboard goes back to the New
  // transaction button once the list is drawn (0.39).
  transactions: { status: 'idle', data: null, message: '', open: null, deleting: null, kind: '', q: '', sub: '', who: '', group: '', via: false, span: '', exporting: false, focusNew: false },

  // The section a figure on Home opened (0.56): its trail starts at Home. '' for any other way in.
  came: '',

  // Transactions → Select (since 0.34). `on` is the list being a selection,
  // `ids` the rows ticked, in the order they were ticked. `form` is null, or
  // what one of the selection's actions is asking before it is sent:
  // { key (the action), status: loading | ok, data (what preview_bulk
  // answered), value (what is chosen or typed), error, requestId }.
  // It survives every redraw of the list; another month or filter clears it.
  selection: { on: false, ids: [], form: null },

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
  // `draft.who` is the beneficiary keys chosen on the Who for row; null means
  // the server's default (you).
  // `editing` is null, or the transaction being corrected in this form:
  // { id, status: idle | loading | ok | failed, updated_at, note, message,
  //   keep: the sub, kind and draft of the new entry the form held before,
  //   who: null or { keys, text } the split it was loaded with,
  //   whoExtra: the people it has who are no longer offered }.
  // `sent` is null or { id, text }: what the draft held when it was first sent
  // under its request id (see correctionLost in sections/add.js).
  // `confirming` is null, or the expected item (Recurring → Confirm) this
  // entry will record: { recurring_id, note, back_label,
  //   keep: the sub, kind, draft and touched of the new entry the form held }.
  // Three more are added when they are first needed (since 0.34): `filled`,
  // { name, text, undo_label, before, undone }, what a payee used before put
  // in the form and what was there before it; `split`, { keys, shares,
  // text }, the people and shares a repeated transaction came with, sent as
  // they are while the same people are chosen; and `lastWhen`, the date the
  // entry just saved was given by hand, offered again for the next one.
  add: { sub: null, kind: null, subOf: {}, pick: false, q: '', draft: { amount: '', amount2: '', from: '', to: '', when: '', description: '', payee: '', who: null }, payeeHint: '', touched: { sub: false, from: false, to: false }, error: '', flash: null, saving: false, requestId: null, sent: null, editing: null, confirming: null, suggest: null, usual: null, from: null, allSuggested: false },

  // Recurring for `month` (view_recurring). `open` is the key of the row
  // showing its actions; `allOpen` is the list of everything set up being
  // unfolded, `yearOpen` what subscriptions take in a year. `form` is null or { id (null for a new one), sub (the
  // subcategory a new one starts on, or null), draft (null until the lists
  // have arrived), error, stopping (asking "Stop?"), endTouched (Ends was
  // typed, so it no longer follows the account) }. `asking` is null or the question of Confirm all: { month, requestId, error }.
  recurring: { asking: null, status: 'idle', data: null, message: '', open: null, allOpen: false, yearOpen: false, form: null },

  // Debts as of today, with the cost of debt for `month` (view_debts).
  // The plan's own (0.91): planDraft (what is typed), tried (the extra being tried, '' for the one in the budget), planAll (the whole list), planBusy, dating (the debt whose month is chosen).
  debts: { status: 'idle', data: null, message: '', open: null },

  // Insights (view_insight, since 0.45): one insight at a time. `view` and
  // `span` are the insight and the period chosen from the server's lists (''
  // until one is chosen: the server's default); both survive a reload and are
  // kept on this device. `tab` is the node of the tab chosen inside the view
  // ('' for the view's own), `path` the nodes opened under it by drilling,
  // `selected` the chart mark that is marked, `sort` null or { column, dir }
  // for the table. `lists` (added when first needed) is the two lists as last
  // sent, shown while another choice is on its way.
  insights: { status: 'idle', data: null, message: '', span: '', view: '', tab: '', path: [], selected: '', sort: null },

  // Budget for `month` (view_budget). `sub` is the subcategory chosen in the
  // set-target row ('' until one is chosen: the first in the list), `amount`
  // what is typed there; both survive a reload. `error` is the refusal shown
  // above the row; `focus` asks for the amount field once the screen is drawn
  // (Categories → Budget target). The extra for debts (1.5): extraOpen, extraDraft (null until typed), extraError.
  budget: { status: 'idle', data: null, message: '', sub: '', amount: '', notes: '', error: '', focus: false },

  // Payees. `q` and `unset` (only payees with no type) narrow the list; they
  // are sent to the server and survive a reload. `open` is the id of the row
  // showing its actions; `mode` is what that row is doing: null (its actions),
  // 'edit', 'merge' or 'retire'. `draft` holds the edit form's values, `into`
  // the payee chosen to merge into, `error` the refusal shown in the row.
  // `mode` 'new' with no row open is the form of a new payee: `draft` then
  // also holds the request_id its save is sent with.
  // `view` (0.55) is what the screen shows, one of view_payees' `views` ('' for
  // the first, the list of all payees); it is kept while the page is open.
  payees: { status: 'idle', data: null, message: '', q: '', unset: false, view: '', sort: null, open: null, mode: null, draft: null, kept: null, into: '', error: '' },

  // Import statement (view_import in `data`). `account` is the account chosen,
  // `fileName` and `text` the file as it was read. `preview` is what
  // preview_import answered (null until then), `mapping` the columns as the
  // server read them or as the user corrected them, `choices` what is ticked
  // and chosen per row: { n: { selected, subcategory_key, payee_name,
  // other_account_id } }. `open` is the row showing its fields, `mapOpen`
  // whether the columns are showing, `error` the
  // refusal shown above the form, `requestId` the id the import is sent with,
  // `done` the server's sentence after an import. Since 0.40 `type` is the kind
  // of file chosen ('' until one is: the server's own choice), `table` what
  // preview_import_file answered for a file of named columns (null until
  // then) and `filter` the status its rows are narrowed to ('' for all).
  import: { status: 'idle', data: null, message: '', type: '', table: null, filter: '', account: '', fileName: '', text: '', preview: null, mapping: null, choices: {}, open: null, mapOpen: false, error: '', busy: false, requestId: null, done: '' },

  // Reconcile (view_reconcile in `data`), opened from an Accounts row.
  // `account` is that account's id. `date` is the statement date typed (null:
  // the server's suggestion), `balance` the closing balance typed, `replace`
  // whether the server's offer to replace the latest reconciliation is ticked.
  // `preview` is what preview_reconcile answered for them (null until then,
  // and again once either is changed), `error` the refusal shown above the
  // form, `requestId` the id the save is sent with, `done` the server's
  // sentence after a save.
  reconcile: { status: 'idle', data: null, message: '', account: '', date: null, balance: '', replace: false, preview: null, error: '', busy: false, requestId: null, done: '' },

  // Goals (view_goals). `open` is the id of the goal showing its facts and
  // its actions, `closing` the id of the one asking "Close this goal?".
  // `form` is null or { id (null for a new goal), draft (null until the lists
  // have arrived: name, kind, account_id, target_amount, start_amount,
  // target_on), error, requestId (the id a new goal is sent with), sent }.
  // `error` is the refusal of a close, shown in the goal `error_id`.
  goals: { status: 'idle', data: null, message: '', open: null, closing: null, form: null, error: '', error_id: null },

  // view_attention: what needs attention. The bell in the header, the card at
  // the top of Home and Home's Goals card are drawn from it (core/attention.js).
  // Asked for after sign-in and after every change, not with every screen.
  attention: { status: 'idle', data: null, message: '' },

  // Beneficiaries (view_beneficiaries; a screen of its own since 0.54). `q`
  // narrows the list and is sent to the server; `sort` is the heading the list
  // is in order of. `open` is the key of the row that is open; `mode` is null
  // (its actions), 'edit', 'retire' (the row asks first) or 'new' (the form of
  // a new beneficiary, which belongs to no row). `draft` holds what is typed
  // in a form, `kept` a new beneficiary's draft put away, `error` a refusal.
  beneficiaries: { status: 'idle', data: null, message: '', q: '', sort: null, open: null, mode: null, draft: null, kept: null, error: '' },

  // Explore (view_explore, 0.64): what is asked for. '' for a choice is the server's own; `filters` are
  // [{ key, value }] in the order they were made, so Escape takes back the last.
  explore: { status: 'idle', data: null, message: '', measure: '', by: '', span: '', filters: [] },

  // Owed to you (view_owed, 0.85). `form` is null or { kind: new | edit | repay, id, draft (null until the lists are
  // there), note, error, requestId }; `from` the payment a new one starts from; `asking` the one a delete asks about.
  owed: { status: 'idle', data: null, message: '', open: null, asking: null, form: null, from: '', error: '' },

  // Forecast (view_forecast, 0.83): `span` is how many days ahead, '' for the server's own.
  forecast: { status: 'idle', data: null, message: '', span: '' },

  // Projects (view_projects, 0.61), as Beneficiaries: `mode` is null (a row's
  // actions), 'edit', 'close' or 'remove' (the row asks first) or 'new'.
  // `projectPage` is the page of one project in front of the list (view_project, 0.63); no id, no page.
  projectPage: { id: '', status: 'idle', data: null, message: '' },
  // The section whose form asked for a new project, '' for none (sections/project-field.js).
  projectFor: '',
  projects: { status: 'idle', data: null, message: '', q: '', sort: null, open: null, mode: null, draft: null, kept: null, error: '' },
};
