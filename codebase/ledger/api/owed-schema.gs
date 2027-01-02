// =============================================================================
// LEDGER — Owed to you (0.85): the two tabs' shape and every word of the screen.
// Nothing here reads or writes.
// =============================================================================

// What is owed: person owes `amount` since `owed_on`.
//   person          a name as typed: nobody has to be in another list first
//   transaction_id  the payment it came from, or empty. What is owed is an
//                   amount of its own: changing or deleting that transaction
//                   leaves it as it is
//   request_id      the id the form gave the draft: the same save sent twice is one row
const OWED_COLUMNS = ['person', 'reason', 'amount', 'currency_code', 'owed_on', 'transaction_id', 'request_id'];
const OWED_KEY_COLUMNS = ['amount', 'owed_on'];
// Money that came back: `amount`, in the currency of what it repays, on `repaid_on`.
const OWED_REPAYMENT_COLUMNS = ['owed_id', 'repaid_on', 'amount', 'request_id'];
const OWED_REPAYMENT_KEY_COLUMNS = ['owed_id', 'amount', 'repaid_on'];

const OWED_TITLE = 'Owed to you';
const OWED_ICON = 'owed';

function owedWords_() {
  return {
    add_label:     'New',
    empty_text:    'Nobody owes you anything. Add what someone has to pay back, here or from a payment on Transactions.',
    settled_title: 'Paid back',
    repay_label:   'Repaid',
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
