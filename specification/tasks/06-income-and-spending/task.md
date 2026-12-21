# 06 · Income and spending

**Goal:** record income and spending from the phone in a few taps, with the server deciding which accounts are allowed, and see balances move.

**Depends on:** 05.

**Mock:** [mock.html](mock.html), **Add transaction** tab, then **Transactions**.

- Step 1 **Kind**: Income or Spending (the other two kinds arrive in task 07).
- **Category**: a button showing the chosen subcategory with its icon and category. Tapping it opens a search box and a list underneath, in place (no dropdown of 66 items). With nothing typed the list is the subcategories of the chosen kind; typing searches every kind built so far, and picking a result from another kind switches the kind with it. It uses `searchCategories` from task 03.
- Whatever has been typed (amount, date, payee, description) survives a change of kind or category.
- Step 3 the account: **Paid from** for spending, **Paid into** for income. Only eligible accounts are offered.
- Amount (labelled with the account's currency), when, description.
- The panel on the right shows the rule for the chosen subcategory and exactly what will be stored. It is a teaching aid in the mock; in the real app keep the rule line, drop the JSON preview.
- After saving, a message states the new balance of the account.
- **Transactions** lists the month, newest first, with income and spending totals. A month picker appears in the header.
- On Categories, **+ Transaction** under a row is enabled for income and spending subcategories and opens the form on that subcategory.

## What exists after this task

- The `transactions` tab and the validation every kind shares.
- The Add transaction form for income and spending.
- A read-only Transactions list for a month.
- Account balances derived from transactions.

## Build

### Backend

| Action | Method | Notes |
|---|---|---|
| `create_transaction` | POST | Validates, saves, returns the row and the new balance of each account touched |
| `view_transactions` | GET | `month`. Rows newest first, each ready to render (labels, formatted amounts, kind), plus income and spending totals in the display currency |
| `view_months` | GET | The months that have transactions, newest first, for the month picker |

Build validation rules 1–7 of the specification below, for **all four kinds**, now. Only the form limits which kinds can be chosen in this task. That keeps task 07 small and means the server never trusts the form.

Not built yet, and the reason each is safe to defer:

| Rule or column | Arrives in |
|---|---|
| Rule 7, the sync cut-off half (frozen history) | Task 16. Build the `tracking_from` half now |
| Rule 8 and `payee_id` | Task 09. Create the column now, leave it empty |
| Rule 9 and `transaction_beneficiaries` | Task 10. Until then spending is treated as 100% for yourself |
| `recurring_id` | Task 12. Create the column now |

| Error | When |
|---|---|
| `subcategory_invalid` | Rule 1 |
| `from_account_required`, `from_account_not_allowed`, `from_account_ineligible` | Rule 2 |
| `to_account_required`, `to_account_not_allowed`, `to_account_ineligible` | Rule 3 |
| `amount_invalid` | Rule 4 |
| `same_account` | Rule 5 |
| `amounts_differ` | Rule 6, same currency with different amounts |
| `before_tracking` | Rule 7 |
| `occurred_at_invalid` | Missing, unparseable, or more than one day in the future |

Warnings (returned with a successful save, in a `warnings` array): `liability_above_zero`, `over_credit_limit`.

`balanceOf_` from task 05 now reads transactions. Balances are computed on the server only.

Totals in `view_transactions` convert each row at the rate on its own date (`convert_`), as the conversion rules in [task 04](../04-rates-and-settings/task.md#conversion) say.

### Frontend

- `sections/add.js` and `sections/transactions.js`.
- The form is driven entirely by `get_options`: kinds, subcategories grouped by category, and for each subcategory the eligible account ids for its From and To scope. The section never decides eligibility.
- Choosing a subcategory shows the From field, the To field, both or neither, as its scope columns say.
- **When** defaults to now in the home timezone.
- The amount field uses the decimal keypad and is labelled with the chosen account's currency.
- If a scope has no eligible account, the field says so and links to Accounts; Save is disabled.
- A server error code becomes a sentence above the form; the form keeps its values.
- Success: a message with the new balance, the form resets to the same subcategory (the common case is several entries in a row), and `lg:reload` fires.
- The month picker in the header lists `view_months` and drives every month-based screen from now on.

## Specification

### Transactions

**Answers:** what happened?

One row per event. A transfer is one row with two accounts, not a pair of rows.

#### Table: `transactions`

| Column | Type | Required | Notes |
|---|---|---|---|
| `id` | uuid | yes | Identity. Set by the server; never blank |
| `occurred_at` | date-time | yes | When it happened, as local wall time |
| `timezone` | text | yes | IANA zone of `occurred_at`, e.g. `Europe/London`. Defaults to the user's home zone |
| `subcategory_key` | text | yes | → [categories](../03-lookups/task.md)`.subcategory_key`. Decides the kind and the eligible accounts |
| `from_account_id` | uuid | by category | → [accounts](../05-accounts/task.md). The account the money left |
| `from_amount` | decimal | with From | Amount that left, in the From account's currency. Positive |
| `to_account_id` | uuid | by category | → [accounts](../05-accounts/task.md). The account the money entered |
| `to_amount` | decimal | with To | Amount that arrived, in the To account's currency. Positive |
| `payee_id` | uuid | no | → [payees](../09-payees/task.md). Who was paid, or who paid you. Income and spending only |
| `description` | text | no | Free text |
| `area` | text | no | Where you were: `Isleworth`, `Paddington` |
| `city` | text | no | `London` |
| `country` | text | no | `UK` |
| `recurring_id` | uuid | no | → [recurring_transactions](../12-recurring/task.md), when this row is an occurrence of one |
| `deleted_at` | date-time | no | Set when deleted. Deleted rows are kept, so the deletion syncs, but are ignored everywhere |

The kind (income, spending, transfer, adjustment) is read from the subcategory, never stored.

#### Validation

Checked by the server, in this order, before anything is saved:

1. `subcategory_key` exists and is active.
2. **From side.** If the subcategory has a `from_scope_key`: `from_account_id` is required, the account is active, and its subtype is in that scope. If it has none: `from_account_id` and `from_amount` must be empty.
3. **To side.** The same, with `to_scope_key`.
4. An amount is present exactly when its account is, and is greater than zero.
5. From and To are different accounts.
6. **Same currency on both sides:** `from_amount` = `to_amount`. **Different currencies:** both are entered as they really were; the exchange rate is whatever they imply.
7. `occurred_at` is not before either account's `tracking_from`, and not before the sync cut-off: history older than the three-month window is frozen. This applies to adding, editing and deleting. See [task 15](../15-postgres-and-sync/task.md#frozen-history).
8. `payee_id`, when given, is an active payee; it is empty on transfers and adjustments. A new payee typed on the form is created in the same save.
9. For spending, the beneficiary split is valid (below).

Warned, not blocked: a liability that would end above zero (you cannot be owed by your own loan; usually missing interest); a card or BNPL that would exceed its `credit_limit`.

#### Table: `transaction_beneficiaries`

Who a spending transaction was for.

| Column | Type | Required | Notes |
|---|---|---|---|
| `transaction_id` | uuid | yes | → `transactions` |
| `beneficiary_key` | text | yes | → [beneficiaries](../03-lookups/task.md) |
| `share_percent` | decimal | yes | Greater than 0, up to 100 |

Rules:

- `(transaction_id, beneficiary_key)` is unique.
- **Spending** has at least one row, and its shares total exactly 100. When none is sent, the server stores one row: yourself at 100.
- **Income, transfers and adjustments** have no rows.
- A beneficiary's amount is `from_amount × share_percent ÷ 100`.

#### One example of each

| What happened | subcategory | From | from_amount | To | to_amount |
|---|---|---|---|---|---|
| July salary | `monthly-pay` | | | Lloyds Bank | 6,498.61 |
| Rent from the Rosa Oasis tenant | `rent-received` | | | ICICI Bank | 37,000.00 |
| Dinner at Shake Shack, half for Natasha | `eating-out` | Lloyds Bank | 38.29 | | |
| Wahaca, paid with Zilch | `eating-out` | CC - Zilch | 55.91 | | |
| First Zilch instalment for that meal | `debt-repayment` | Lloyds Bank | 17.47 | CC - Zilch | 17.47 |
| Zilch's £3.50 fee, taken from the bank | `interest-charged` | Lloyds Bank | 3.50 | | |
| Axis card interest, added to the card | `interest-charged` | CC - Axis Bank | 10,000.00 | | |
| Monthly loan payment | `debt-repayment` | Lloyds Bank | 239.50 | Lendable | 239.50 |
| Mortgage payment | `debt-repayment` | ICICI Bank | 70,000.00 | Rosa Oasis mortgage | 70,000.00 |
| £10,000 from Reena | `borrowing` | Loan - Reena | 10,000.00 | Lloyds Bank | 10,000.00 |
| Finio top-up of £600 | `borrowing` | Finio-2 | 600.00 | Lloyds Bank | 600.00 |
| Finio-2 settles Finio-1 | `refinance` | Finio-2 | 1,482.74 | Finio-1 | 1,482.74 |
| Send money to India | `move-money` | Lloyds Bank | 1,301.99 | ICICI Bank | 1,67,006.26 |
| Cash from an ATM | `move-money` | Lloyds Bank | 20.00 | Cash Wallet - UK | 20.00 |
| Deposit into Trading212 | `invest` | Lloyds Bank | 500.00 | Trading212 | 500.00 |
| Nandos refund | `purchase-refund` | | | Lloyds Bank | 5.50 |
| Wallet is £5 short of the app | `balance-decrease` | Cash Wallet - UK | 5.00 | | |

The Shake Shack row has two `transaction_beneficiaries` rows: `rohit` 50, `natasha` 50.

#### Derived

| Figure | Definition |
|---|---|
| **Income** in a period | Sum of `to_amount` of income transactions |
| **Spending** in a period | Sum of `from_amount` of spending transactions |
| **Spending at a payee** | Sum of `from_amount` of spending transactions with that `payee_id` |
| **Spending on a beneficiary** | Sum of each spending transaction's amount × that beneficiary's share |
| **Essential and discretionary spending** | Spending grouped by the subcategory's `necessity` |
| **Debt repaid** | Sum of `to_amount` of `debt-repayment` transfers |
| **Borrowed** | Sum of `from_amount` of `borrowing` transfers |
| **Invested** | Sum of `to_amount` of `invest`, less `investment-withdrawal` |
| **Sent to India** (or any currency) | `move-money` transfers where the To account's currency differs from the From account's |

Sums across currencies are converted with [exchange_rates](../04-rates-and-settings/task.md) on the transaction's date.

#### Decisions

- **One row per transaction, including transfers.** No parent and child rows to keep in step.
- **Two amounts, each in its own account's currency.** A currency exchange is recorded exactly as it happened, and the rate is implied, not looked up.
- **The kind is not stored.** It always follows from the subcategory, so it cannot disagree with it.
- **Spending on a card is recorded when you buy**, on the card. The repayment is a transfer. This is what makes "where does my money go" correct for card and BNPL spending.
- **Payee is a reference, not text.** A payee has one name everywhere and can be renamed or merged; see [task 09](../09-payees/task.md). New payees are added inline on the form.
- **A fee hidden inside a transfer** (Remitly's £1.99 inside £1,301.99) stays inside `from_amount` unless you enter it as a separate spending row.

#### Later

- **Original amount and currency** for a foreign purchase on a card (the Axis rupee card used in London: "Spent £40").
- **Attachments** (receipts).

### Screen: Add transaction

One form for everything. Three steps, each narrowing the next:

1. **Kind**: Spending (default), Income, Transfer, Adjustment.
2. **Category**: the active subcategories of that kind, grouped by category, recently used first, chosen through the searchable picker described at the top.
3. **Accounts and amount**: only the fields the subcategory needs, only eligible accounts in each list.

| Subcategory has | The form shows |
|---|---|
| `from_scope_key` only | **Paid from** (eligible accounts) and **Amount** |
| `to_scope_key` only | **Paid into** (eligible accounts) and **Amount** |
| both, same currency chosen | **From**, **To**, one **Amount** |
| both, different currencies | **From**, **To**, **Amount sent**, **Amount received**; the implied rate is shown |

Also on the form: date and time (default now), payee (a picker over [payees](../09-payees/task.md) that offers **Add "…"** for a new name; hidden for transfers and adjustments), description, where (default the last area used), and for spending **Who for** (default you, 100%; presets for equal splits).

Choosing a payee used before preselects the subcategory, account and beneficiary split last used with it, and its location. Everything stays editable.

The server returns the form options (subcategories with their scopes, accounts with their subtypes, beneficiaries, payees). The app filters lists; the server validates again on save.

## Out of scope

- Choosing Transfer or Adjustment in the form (task 07). Editing and deleting (task 08). Payees (09). The "who for" split (10).

## How to test

**Automated**

Validation, one test per rule and per error code above. At least:

| Test | Expect |
|---|---|
| Spending, groceries, from a current account, 20.00 | Saved; balance falls by 20.00 |
| Spending on a credit card at −663 | Balance −683: you owe more |
| Income, monthly pay, into a current account, 6,400 | Balance rises by 6,400 |
| Spending with a To account as well | `to_account_not_allowed` |
| Income with a From account | `from_account_not_allowed` |
| Groceries paid from a mortgage account | `from_account_ineligible` |
| Spending from a closed account | `from_account_ineligible` |
| Amount 0, negative, or text | `amount_invalid` |
| Dated before the account's `tracking_from` | `before_tracking` |
| Retired subcategory | `subcategory_invalid` |
| Any failing case | Nothing is written to the sheet |
| Spend that takes a card past its limit | Saved, with warning `over_credit_limit` |
| The saved row | Has `id`, `created_at`, `updated_at`; no `kind` column anywhere |
| `view_transactions` for a month | Only that month by `occurred_at` in its own timezone; newest first |
| Totals with one GBP and one INR spend | Each converted at its own date's rate |
| A transaction at 23:30 on the last day of a month | Belongs to that month, not the next |
| Table-driven: every income and spending subcategory in the seed | Saves with an eligible account and fails with an ineligible one |

**Manual, mostly on a phone**

1. Record a grocery spend from the bank, then one from a credit card. Each message states the new balance; Accounts agrees.
2. Record salary. Bank balance rises.
3. For three different subcategories, compare the accounts offered with the mock's rule panel for that subcategory (open **Builder notes** under the form).
4. Try to save with no amount: a clear message, nothing saved.
5. Transactions shows the entries newest first; the totals are right.
6. Record something dated last month: the month picker gains that month and the row appears there.
7. Time it: from opening the app (already unlocked) to a saved grocery spend should take under 15 seconds on the phone.
8. Categories: tap a row, then **+ Transaction** opens the form on that subcategory.
9. Type an amount, open the category picker, search *sal* and pick a result: the kind switches to Income, the fields follow, and the amount is still there.

## Done when

- [ ] Income and spending can be recorded on the phone and balances follow.
- [ ] Validation for all four kinds is in place and tested.
- [ ] Automated tests pass, with all earlier ones.
- [ ] Manual checks 1–8 done.
- [ ] `progress.md` updated.
