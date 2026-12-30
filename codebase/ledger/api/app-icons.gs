// =============================================================================
// LEDGER — Icons (0.68). The icon of a record, wherever it is listed: a
// category's from the categories, an account's from its type, a payee's and a
// project's from their kind. Every screen asks here, so one thing has one icon
// (SCREENS.md, "Icons"). Only names are sent; _shared/icons.js draws them.
// =============================================================================

// None: No payee, No category, a record that is gone.
const NO_ICON = 'dot';
// The screens' own, for a record with none of its own.
const ACCOUNT_ICON = 'wallet';
const PERSON_ICON  = 'user';
const PROJECT_ICON = 'briefcase';
const MONTH_ICON   = 'calendar';

function iconOr_(row, fallback) {
  const name = row === undefined || row === null ? '' : textOf_(row.icon);
  return name === '' ? fallback : name;
}

// A subcategory's icon in `categories` (categoryIndex_): its category's, as the lookups check.
function subcategoryIcon_(categories, key) {
  return Object.prototype.hasOwnProperty.call(categories, key) ? iconOr_(categories[key], NO_ICON) : NO_ICON;
}

// { category key: icon }
function categoryIcons_(categories) {
  const icons = {};
  Object.keys(categories).forEach(function(key) {
    const category = textOf_(categories[key].category_key);
    if (!Object.prototype.hasOwnProperty.call(icons, category)) icons[category] = subcategoryIcon_(categories, key);
  });
  return icons;
}

// { payee id: icon }, a payee whose kind is not set included.
function payeeIcons_() {
  const icons = {};
  readPayees_().forEach(function(row) { icons[String(row.id)] = payeeIcon_(textOf_(row.type_key)); });
  return icons;
}
function payeeIcon_(typeKey) {
  return iconOr_(payeeTypes_().filter(function(type) { return type.value === typeKey; })[0], PAYEE_ICON);
}

// { subtype key: icon }
function accountIcons_() {
  const icons = {};
  readLookup_('account_types').forEach(function(row) { icons[textOf_(row.subtype_key)] = iconOr_(row, ACCOUNT_ICON); });
  return icons;
}

function projectIcon_(typeKey) { return iconOr_(projectType_(typeKey), PROJECT_ICON); }
