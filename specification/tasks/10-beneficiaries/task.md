# 10 · Beneficiaries

**Goal:** every spending transaction says who it was for, and beneficiaries carry the attributes that make that reportable.

**Depends on:** 09.

**Mock:** [mock.html](mock.html).

- **Add transaction**, spending: a **Who for** row of chips, one per beneficiary, with yourself selected. Select more and the hint shows the split that will be stored (`rohit 34%, reena 33%, aryan 33%`). Income, transfers and adjustments have no such row.
- **Transactions**: a **Who for** column, filled only when the spend was not just for you.
- **Settings**: a **Beneficiaries** card. Set relationship, dependent, household and birth year for each; add a beneficiary.

## What exists after this task

- The `transaction_beneficiaries` tab.
- The split on create, update and read.
- Beneficiary management.

## Build

### Backend

| Action | Method | Notes |
|---|---|---|
| `create_transaction`, `update_transaction` | POST | Accept `beneficiaries: [{ beneficiary_key, share_percent }]` on spending. Absent means yourself at 100 |
| `create_beneficiary` | POST | `beneficiary_value`; the key is derived (lowercase, hyphenated) and must be unique |
| `update_beneficiary` | POST | Display name and the attribute columns. The key never changes |
| `retire_beneficiary` | POST | `is_active = false`. Refused for the `self` row |
| `view_beneficiaries` | GET | Rows for the Settings card |

Rules (validation rule 9 and the split rules in [task 06](../06-income-and-spending/task.md#table-transaction_beneficiaries)):

- Spending has at least one split row and the shares total exactly 100. Each share is greater than 0.
- A beneficiary appears at most once per transaction.
- Income, transfers and adjustments have no split rows; sending any is refused.
- Updating a transaction **replaces its split rows as a set** and bumps the transaction's `updated_at`, so sync sees one change.
- Deleting a transaction leaves its split rows in place; they are ignored because the transaction is.
- **Even split:** when the app sends only keys, the server splits 100 evenly in whole percents and gives the remainder to the first key. Three people is 34, 33, 33. The server does this, not the form.
- Spending saved before this task has no split rows. Every read treats that as yourself at 100. Do not backfill.

| Error | When |
|---|---|
| `beneficiaries_not_allowed` | A split on anything but spending |
| `beneficiary_invalid` | Unknown or retired key |
| `beneficiary_duplicate` | The same key twice |
| `beneficiary_shares_invalid` | Shares do not total 100, or a share ≤ 0 |
| `beneficiary_key_taken` | Creating one whose key exists |
| `beneficiary_self_required` | Retiring, or changing the relationship of, the only `self` row |
| `beneficiary_attribute_invalid` | Relationship not in the list; birth year not four digits or in the future |

`view_transactions` rows gain a `who_for` label, empty when the split is yourself at 100. It also accepts a `beneficiary` filter. `view_payees` can now show the **Paid directly to a beneficiary** link from `payees.beneficiary_key`.

### Frontend

- Chips come from `get_options`. Yourself is preselected. At least one chip is always selected.
- The form sends the selected keys; the hint under the chips shows the split returned by a small `preview_split` call or, simpler, computed by the same rule and confirmed by the save response. Do not let the form and the server disagree: the stored split shown after saving is the server's.
- Editing a transaction preselects its beneficiaries.
- Settings card: relationship list from the server; unset values show as *Not set*, never as a default. Changes save on change, with a brief confirmation.

Custom percentages (60/40) are stored and validated by the server but the form offers only the even split in this build. Say so in the progress note if you add more.

## Specification

The table and its attributes are specified in [task 03](../03-lookups/task.md#beneficiaries). The split table is specified in [task 06](../06-income-and-spending/task.md#table-transaction_beneficiaries).

## Out of scope

- Spending by beneficiary on a screen (task 14 shows it on Budget). All-time totals (task 17).

## How to test

**Automated**

| Test | Expect |
|---|---|
| Spend with no split sent | One row: yourself, 100 |
| Spend with three keys, no shares | 34, 33, 33; the first key gets 34 |
| Spend with two keys | 50, 50 |
| Shares 60 and 30 | `beneficiary_shares_invalid`; nothing written to either tab |
| Same key twice | `beneficiary_duplicate` |
| Income with a split | `beneficiaries_not_allowed` |
| Retired beneficiary in a split | `beneficiary_invalid` |
| Update a spend from one beneficiary to two | Old split rows marked deleted or replaced, exactly two live rows remain, transaction `updated_at` changed |
| Change a spend into a transfer by editing | Its split rows no longer count |
| A beneficiary's amount on a £10 spend at 34% | £3.40 |
| Three-way split of £10.00 | Amounts sum to exactly £10.00 |
| Spend saved before this task (no split rows) | Reads as yourself at 100 |
| Create beneficiary `Daya` twice | Second `beneficiary_key_taken` |
| Retire the `self` row | `beneficiary_self_required` |
| Birth year `20` | `beneficiary_attribute_invalid` |

**Manual**

1. Add a spend for yourself only: Transactions shows nothing in **Who for**.
2. Add a spend for three people: the hint shows the split; Transactions shows it.
3. Edit that spend down to two people: the split updates.
4. Income form: no Who for row.
5. Settings: set a relationship, tick dependent, enter a birth year; reload; they persist.
6. Add a beneficiary: it appears as a chip on the form.
7. Phone: chips wrap and are easy to tap.

## Done when

- [ ] Every new spend has a valid split.
- [ ] Beneficiary attributes are editable and unset values are shown as unset.
- [ ] Automated tests pass, with all earlier ones.
- [ ] Manual checks 1–7 done.
- [ ] `progress.md` updated.
