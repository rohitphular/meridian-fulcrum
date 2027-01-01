// =============================================================================
// LEDGER — Categories as three levels (0.55): a TYPE (income, spending,
// transfer, adjustment) holds CATEGORIES (Food, Housing), and a category holds
// SUBCATEGORIES (Groceries, Eating out), which is what a transaction is filed
// under. The Categories screen shows one type at a time, its categories as
// headings and their subcategories under each. Which types there are, how
// many of each level, what a category's heading says and every word of the
// screen is decided here; the page only draws. Reads only.
// =============================================================================

// The type the screen opens on: the one most transactions are.
const CATEGORY_DEFAULT_TYPE = 'spending';
// What a category that holds both essential and discretionary subcategories is called.
const CATEGORY_MIXED = 'Mixed';

// `kinds` is [{ kind_key, kind_value }] in list order and `rows` the
// subcategories as buildCategoriesView_ made them (each with its category,
// kind, icon and necessity).
function categoryTree_(kinds, rows) {
  const icons = kindIcons_();
  const plural = function(count, one, many) { return count + ' ' + (count === 1 ? one : many); };
  const categories = [];
  const byKey = {};
  rows.forEach(function(row) {
    const key = textOf_(row.category_key);
    if (!Object.prototype.hasOwnProperty.call(byKey, key)) {
      byKey[key] = { category_key: key, category_value: textOf_(row.category_value), kind_key: textOf_(row.kind_key), icon: textOf_(row.icon), count: 0, needs: {} };
      categories.push(byKey[key]);
    }
    byKey[key].count++;
    if (textOf_(row.necessity) !== '') byKey[key].needs[textOf_(row.necessity)] = true;
  });
  const types = kinds.map(function(kind) {
    const key = textOf_(kind.kind_key);
    const subs = rows.filter(function(row) { return textOf_(row.kind_key) === key; }).length;
    const cats = categories.filter(function(category) { return category.kind_key === key; }).length;
    return {
      kind_key: key, kind_value: textOf_(kind.kind_value), icon: Object.prototype.hasOwnProperty.call(icons, key) ? icons[key] : '',
      tone: kindBadgeTone_(key), hint: kindHint_(key),
      // How much is in it: on its segment, and as the line under the title when it is the one shown.
      count_text: String(subs),
      summary: plural(subs, 'subcategory', 'subcategories') + ' in ' + plural(cats, 'category', 'categories'),
    };
  });
  return {
    show: { label: 'Type', default_type: types.some(function(type) { return type.kind_key === CATEGORY_DEFAULT_TYPE; }) ? CATEGORY_DEFAULT_TYPE : (types.length > 0 ? types[0].kind_key : '') },
    types: types,
    categories: categories.map(function(category) {
      const needs = Object.keys(category.needs);
      return {
        category_key: category.category_key, category_value: category.category_value, kind_key: category.kind_key, icon: category.icon,
        count_text: String(category.count), count_label: plural(category.count, 'subcategory', 'subcategories'),
        // Essential or discretionary where every subcategory of it is the same; "Mixed" where they differ.
        badge: needs.length === 0 ? null : needs.length > 1 ? screenBadge_(CATEGORY_MIXED, 'neutral') : screenBadge_(needs[0], needs[0] === BUDGET_DISCRETIONARY ? 'info' : 'neutral'),
      };
    }),
    words: {
      search_label: 'Search categories',
      expand_label: 'Expand all', collapse_label: 'Collapse all',
      empty_text: 'No category of this type.', no_match_text: 'No category matches \u201c{q}\u201d.',
      found_text: '{shown} found in every type',
    },
    // What each level is, behind "How this is worked out".
    lines: [
      'A type says which way money moves: ' + types.map(function(type) { return type.kind_value + ' (' + type.hint.charAt(0).toLowerCase() + type.hint.slice(1) + ')'; }).join(', ') + '.',
      'A category is a heading, such as Food or Housing: Budget and Insights add spending up by category.',
      'A subcategory is what a transaction is filed under, such as Groceries: it is what you pick when you add one.',
    ],
  };
}
