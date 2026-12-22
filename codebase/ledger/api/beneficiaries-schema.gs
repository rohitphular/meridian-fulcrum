// =============================================================================
// LEDGER — Beneficiaries: who spending was for. The split table's shape, and
// the fixed words of the Who for row and the Settings card. The beneficiaries
// themselves are a lookup tab (lookups-schema.gs).
// =============================================================================

// One row per beneficiary of a spending transaction. Among the rows that are
// not deleted, (transaction_id, beneficiary_key) is unique and the shares of a
// transaction total 100.
const SPLIT_COLUMNS = ['transaction_id', 'beneficiary_key', 'share_percent'];
const SPLIT_KEY_COLUMNS = ['transaction_id', 'beneficiary_key'];

const SELF_RELATIONSHIP = 'self';

// How a value that has not been set is named. Never shown as a default.
const BENEFICIARY_NOT_SET = 'Not set';

const WHO_FOR_LABEL = 'Who for';
// Under the chips: {split} is "Rohit 34%, Reena 33%, Aryan 33%".
const WHO_FOR_SPLIT_TEXT = 'Split: {split}';

// The three answers a yes-or-no attribute can hold; '' is "not set yet".
function yesNoOptions_() {
  return [
    { value: '', label: BENEFICIARY_NOT_SET },
    { value: 'true', label: 'Yes' },
    { value: 'false', label: 'No' },
  ];
}

// 'partner' → 'Partner'.
function relationshipLabel_(key) {
  return key === '' ? BENEFICIARY_NOT_SET : key.charAt(0).toUpperCase() + key.slice(1);
}
