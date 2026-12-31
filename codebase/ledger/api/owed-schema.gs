// =============================================================================
// LEDGER — Owed to you (0.85): the tab's shape and every word of the screen.
// Nothing here reads or writes.
// =============================================================================

// Two kinds of row in one tab, told apart by `repays_id`:
//   what is owed (repays_id empty)   person owes `amount` since `owed_on`
//   money paid back (repays_id set)  `amount` came back on `owed_on`, against
//                                    the row of that id; person and reason stay empty
//   person          a name as typed: nobody has to be in another list first
//   currency_code   of the amount; a payback has the one of what it repays
//   transaction_id  the payment it came from, or empty. What is owed is an
//                   amount of its own: changing or deleting that transaction
//                   leaves it as it is
//   request_id      the id the form gave the draft: the same save sent twice is one row
const OWED_COLUMNS = ['repays_id', 'person', 'reason', 'amount', 'currency_code', 'owed_on', 'transaction_id', 'request_id'];
const OWED_KEY_COLUMNS = ['amount', 'owed_on'];

const OWED_TITLE = 'Owed to you';
const OWED_ICON = 'owed';

function owedWords_() {
  return {
    add_label:     'New',
    empty_text:    'Nobody owes you anything. Add what someone has to pay back, here or from a payment on Transactions.',
    settled_title: 'Paid back',
    repay_label:   'Paid back',
    edit_label:    'Edit',
    delete_label:  'Delete',
    confirm: { text: 'Delete this? What was paid back on it goes too. Transactions are not touched.', yes_label: 'Yes, delete it', no_label: 'Keep it' },
    remove_label:  'Remove',
    undo_label:    'Undo',
    form: {
      new_title:    'New: owed to you',
      edit_title:   'Edit what is owed',
      person_label: 'Who owes you',
      reason_label: 'What for (optional)',
      amount_label: 'Amount',
      currency_label: 'Currency',
      date_label:   'Since',
      save_label:   'Save',
      cancel_label: 'Cancel',
    },
    repay: {
      title:        'Money paid back',
      amount_label: 'Amount paid back',
      date_label:   'When',
      hint:         'If the money reached one of your accounts, add it on Transactions as well: this only keeps count of what is still owed.',
      save_label:   'Save',
      cancel_label: 'Cancel',
    },
  };
}
