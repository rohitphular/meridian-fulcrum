// =============================================================================
// LEDGER — Payees: table shape and the fixed values of the Payees screen.
// A payee is a row, not typed text: transactions reference its id.
// =============================================================================

const PAYEE_COLUMNS = ['name', 'payee_type_key', 'channel', 'area', 'city', 'country', 'beneficiary_key',
  'linked_account_id', 'project_id', 'merged_into_id', 'notes', 'is_active'];
// A tab named `payees` without these belongs to the old app (see getOrCreateSheet).
const PAYEE_KEY_COLUMNS = ['payee_type_key', 'merged_into_id'];

// How a type, channel or place that has not been set is named in the summaries.
const PAYEE_NOT_SET = 'Not set';
// What a cell of the list says when there is nothing to say (0.46).
const PAYEE_DASH = '\u2014';

// The places card names this many; the rest are added up in one last row.
const PAYEE_PLACES_SHOWN = 6;
const PAYEE_OTHER_PLACES = 'Other places';

const PAYEE_ICON = 'store';

// In the empty payee field: what to do, never a name, which reads as chosen (0.69).
const PAYEE_PROMPT = 'Search or add a payee';

// Under the payee field while it is empty.
const PAYEE_HINT = 'Pick a payee, or type a new name to add it.';

// Fixed lists in the specification, not lookup tabs. `icon` is the tile a
// payee of that type gets on the Payees screen; one with no type gets PAYEE_ICON.
function payeeTypes_() {
  return [
    { value: 'merchant',   label: 'Merchant', icon: 'store' },
    { value: 'employer',   label: 'Employer', icon: 'briefcase' },
    { value: 'landlord',   label: 'Landlord', icon: 'key' },
    { value: 'tenant',     label: 'Tenant', icon: 'door' },
    { value: 'lender',     label: 'Lender', icon: 'percent' },
    { value: 'utility',    label: 'Utility', icon: 'bolt' },
    { value: 'government', label: 'Government', icon: 'building' },
    { value: 'person',     label: 'Person', icon: 'user' },
    { value: 'other',      label: 'Other', icon: 'box' },
  ];
}

function payeeChannels_() {
  return [
    { value: 'in-person', label: 'In person' },
    { value: 'online',    label: 'Online' },
  ];
}

// The kinds that take a payee, and what the field is called on each. A
// transfer or an adjustment has none: both sides are your own accounts.
function payeeFields_() {
  return {
    income:   { label: 'Paid by', placeholder: PAYEE_PROMPT },
    spending: { label: 'Payee',   placeholder: PAYEE_PROMPT },
  };
}
