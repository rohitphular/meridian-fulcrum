// The one place category search lives. The Categories screen and the add form's
// category picker both call this, so they always find the same things.
//
// Today: text contained, case ignored, in the subcategory, category or kind
// name, the description or the necessity. The list is fixed, small and already
// loaded, so it is narrowed here instead of asking the server on every key.
// Later: a meaning-based search becomes a server action behind the same box.
export function searchCategories(rows, text) {
  const query = String(text ?? '').trim().toLowerCase();
  if (query === '') return rows;
  return rows.filter(row =>
    [row.subcategory_value, row.category_value, row.kind_value, row.description, row.necessity]
      .join(' ').toLowerCase().includes(query));
}
