# 08 · Transactions list

**Goal:** find any transaction in a month and correct or remove it.

**Depends on:** 07.

**Mock:** [mock.html](mock.html), **Transactions** tab.

- A kind filter and a search box above the list.
- On Categories, **Transactions** under a row is enabled: it opens this list filtered to that subcategory, by `subcategory_key` (an exact filter sent to the server, not search text), with a removable chip above the list naming it. The mock shows it as search text; build the exact filter.
- Transactions are grouped by day, newest first, each day headed by its date and what was spent. Each row has the category's icon in its kind's colour, the payee or description, a muted line (subcategory, account, who for), and the signed amount with the time.
- Tap a row to show **Edit** and **Delete** beneath it.
- **Edit** opens the same form as Add, titled *Edit transaction*, prefilled, with **Save changes** and **Cancel**. Saving returns to the list.
- **Delete** asks *Delete this transaction? Yes, delete · Keep* in that same line before doing anything.

## What exists after this task

- Filtering and search on the server.
- Update and soft delete of a transaction.

## Build

### Backend

| Action | Method | Notes |
|---|---|---|
| `view_transactions` | GET | Gains `kind` and `q`. Filtering and searching happen on the server. Totals follow the filter |
| `update_transaction` | POST | `id`, `expected_updated_at`, and the full transaction. Runs the same validation as create |
| `delete_transaction` | POST | `id`, `expected_updated_at`. Sets `deleted_at`. The row stays in the sheet |
| `get_transaction` | GET | One transaction in editable form, to prefill the form |

- An update replaces the whole row's values in place: same `id`, same `created_at`, new `updated_at`.
- A deleted transaction is ignored by every balance, total and list from that moment. `liveRows_` from task 01 does this; check nothing reads the tab without it.
- Search matches description and subcategory name, case-insensitively. (Payee joins the search in task 09.)
- The list is capped (say 250 rows) with a `truncated` flag; a month rarely gets near it.

| Error | When |
|---|---|
| `transaction_not_found` | Unknown `id`, or already deleted |
| `stale_write` | `expected_updated_at` does not match |

### Frontend

- Filter and search send a new `view_transactions` request; debounce typing. The section does not filter in the browser.
- Edit reuses the Add section with an `editing` id: title, button label and Cancel change. The kind and subcategory can be changed while editing; the accounts follow as usual.
- Delete confirms inline in the row, as in the mock. No browser `confirm()`.
- After update or delete: a message, `lg:reload`, and the list stays on the same month and filter.
- If the server answers `stale_write`, say the transaction was changed elsewhere and reload it.

## Specification

### Screen: Transactions

The ledger, newest first.

| Element | Notes |
|---|---|
| Row | Date, payee or description, subcategory, account (From → To for a transfer), amount, beneficiaries when not just you |
| Colour | Income, spending, transfer and adjustment are visually distinct |
| Filters | Month, kind, category, account, beneficiary, payee, text search |
| Totals | Income and spending for the filtered rows; transfers and adjustments are never added into either |

The beneficiary and payee filters named there arrive with tasks 09 and 10.

## Out of scope

- Bulk edit. Undo of a delete (the row is kept in the sheet and can be restored by hand by clearing `deleted_at`).

## How to test

**Automated**

| Test | Expect |
|---|---|
| Update amount 9.80 → 99.50 on a bank spend | Same `id` and `created_at`; balance falls by a further 89.70 |
| Update changing the From account | Old account's balance restored, new account's reduced |
| Update to an ineligible account | The matching validation error; the row is unchanged |
| Update with an old `expected_updated_at` | `stale_write`; unchanged |
| Delete | `deleted_at` set; row still present in the sheet; absent from `view_transactions`; balance restored |
| Delete twice | Second call `transaction_not_found` |
| Update a deleted transaction | `transaction_not_found` |
| Filter `kind = transfer` | Only transfers; income and spending totals are zero |
| Search `coffee` | Rows whose description or subcategory contains it, any case |
| Search with no match | Empty list, `ok: true` |
| Edit a two-currency transfer | Both amounts come back and both are saved |

**Manual**

1. Filter by each kind; search a word from a description. Results and totals match.
2. Edit an amount: the list shows the new amount and the account balance has moved by the difference.
3. Edit a spend into a different subcategory with a different eligible account list: the account field follows.
4. Cancel an edit: nothing changes.
5. Delete: *Yes* removes it and restores the balance; *No* does nothing.
6. Open the app in two tabs. Edit the same transaction in both. The second save is refused with a clear message.
7. In the sheet the deleted row is still there with `deleted_at` filled.
8. Phone width: Edit and Delete are reachable and at least 44px tall.

## Done when

- [ ] Any transaction in a month can be found, edited and deleted.
- [ ] Deleting never removes a row from the sheet.
- [ ] Automated tests pass, with all earlier ones.
- [ ] Manual checks 1–8 done.
- [ ] `progress.md` updated.
