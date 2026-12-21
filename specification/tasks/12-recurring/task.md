# 12 · Recurring transactions

**Goal:** know what is expected each month (salary, rent, bills, every debt repayment), see what has happened and what is due, and record an expected item in two taps.

**Depends on:** 11.

**Mock:** [mock.html](mock.html), **Recurring** tab.

- Three figures: Expected income, Commitments, Left after commitments.
- **Add recurring transaction** opens a form: name, what it is, accounts (following the subcategory's scopes exactly as on a transaction), expected amount, how often, day of month, starts, ends, payee.
- A list of what should fall in the chosen month, by date. Each row has the day, the name, a muted line (subcategory, account, end date), a status (*done*, *due*, *upcoming*), and the expected amount with the actual under it once done. A due row shows **Confirm** without a tap.
- **Confirm** opens Add transaction prefilled with the subcategory, accounts, amount, payee and date. Nothing is posted automatically.
- Tap a row to show **Edit**; **Stop from today** is inside the edit form.
- On Categories, **Recurring** under a row is enabled: it opens the new recurring form on that subcategory.

## What exists after this task

- The `recurring_transactions` tab.
- Occurrence calculation for a month.
- `recurring_id` set on transactions created from **Confirm**.

## Build

### Backend

| Action | Method | Notes |
|---|---|---|
| `create_recurring`, `update_recurring` | POST | Same account and payee validation as a transaction, for the subcategory's scopes |
| `stop_recurring` | POST | Sets `end_on` to today |
| `view_recurring` | GET `month` | The three figures and the rows, with status and the prefill for Confirm |

| Function | Behaviour |
|---|---|
| `occurrencesIn_(recurring, month)` | The dates it falls on in that month, by frequency, clipped to `start_on`…`end_on` |
| `matchOccurrence_(recurring, date)` | The non-deleted transaction with this `recurring_id` in the same period, if any |

Occurrence rules:

| Frequency | Falls on |
|---|---|
| `monthly` | `day_of_month` each month; a shorter month uses its last day (31 → 30 April, 28 or 29 February) |
| `weekly` | Every `day_of_week` in the month (1 = Monday) |
| `quarterly` | `day_of_month` in `month_of_year` and every third month from it |
| `yearly` | `day_of_month` in `month_of_year` |

Status of an occurrence: *done* when a transaction carries this `recurring_id` in the same month (same week for weekly); otherwise *due* when its date is today or earlier; otherwise *upcoming*. The actual amount shown is the matched transaction's.

Figures (all for the chosen month, in the display currency):

| Figure | Definition |
|---|---|
| Expected income | Occurrences whose subcategory kind is income |
| Commitments | Occurrences that are spending, plus `debt-repayment` |
| Left after commitments | Expected income − Commitments |

Other rules:

- A recurring transaction may use any subcategory except an adjustment.
- `amount` is in the From account's currency, or the To account's when there is no From.
- A change of amount is made by stopping the old row and adding a new one, so past months keep the old amount. `update_recurring` therefore refuses a change to `amount` when any transaction already carries this `recurring_id`; the response says to stop and re-add.
- For a debt whose account has terms with an `end_on`, the form's **Ends** defaults to it.
- `create_transaction` accepts `recurring_id`, checks it exists, and stores it. Editing a confirmed transaction keeps it.
- Payee merge (task 09) now also repoints `recurring_transactions.payee_id`. Add that test.

| Error | When |
|---|---|
| `recurring_name_required`, `recurring_amount_invalid`, `recurring_schedule_invalid`, `recurring_dates_invalid` | Field validation; schedule covers the day/weekday/month required by the frequency |
| `recurring_subcategory_invalid` | An adjustment, or a retired subcategory |
| `recurring_amount_locked` | Changing the amount of one already used |
| `recurring_not_found` | Unknown id |
| (account and payee errors) | The same codes as transactions |

### Frontend

- `sections/recurring.js`. The form reuses the account-eligibility behaviour of Add transaction: choose the subcategory, the right account fields appear.
- The frequency list comes from the server. The day/weekday/month fields shown depend on the frequency.
- **Confirm** navigates to Add transaction with the prefill from `view_recurring`, including `recurring_id`. The user can change the amount before saving (the actual may differ from the expected).
- After saving a confirmed item, return to Recurring; the row is *done*.

## Specification

### Recurring transactions

**Answers:** what is expected every month?

Anything that repeats on a schedule: salary, rent received, rent paid, bills, loan repayments, the monthly transfer to India. A recurring transaction is a template. It never moves money by itself; it produces *expected* items that you confirm.

This replaces "subscriptions". A loan repayment and a salary are not subscriptions, but they recur in exactly the same way.

#### Table: `recurring_transactions`

| Column | Type | Required | Notes |
|---|---|---|---|
| `id` | uuid | yes | Identity |
| `name` | text | yes | `Rent - OakHill`, `Lendable repayment` |
| `subcategory_key` | text | yes | → [categories](../03-lookups/task.md). Any kind except adjustment |
| `from_account_id` | uuid | by category | → [accounts](../05-accounts/task.md). Same rule as on a transaction |
| `to_account_id` | uuid | by category | → [accounts](../05-accounts/task.md). Same rule as on a transaction |
| `amount` | decimal | yes | Expected amount, in the From account's currency; in the To account's currency when there is no From |
| `frequency` | text | yes | `weekly`, `monthly`, `quarterly` or `yearly` |
| `day_of_month` | integer | monthly, quarterly, yearly | 1–31. A month with fewer days uses its last day |
| `day_of_week` | integer | weekly | 1 (Monday) to 7 |
| `month_of_year` | integer | quarterly, yearly | 1–12. The month it falls in; quarterly repeats every three months from it |
| `start_on` | date | yes | First date it can fall on |
| `end_on` | date | no | Last date it can fall on. Empty = until stopped |
| `payee_id` | uuid | no | → [payees](../09-payees/task.md). Copied onto each transaction. Income and spending only |
| `is_active` | boolean | yes | `false` stops new expected items; history stays |
| `notes` | text | no | Free text |

Rules:

- The accounts follow the subcategory's scopes exactly as in [task 06](../06-income-and-spending/task.md#validation).
- A change of amount (a rent change, a loan top-up) is made by ending the old row (`end_on`) and adding a new one. History then keeps the amount that was true at the time.
- For a debt with [terms](../05-accounts/task.md), `end_on` defaults to the terms' `end_on`.

#### How it is used

1. Each period, every active recurring transaction produces an **expected item**: its date, amount and accounts.
2. The item shows as *due* until a transaction with that `recurring_id` exists for the period. Confirming opens the normal transaction form, prefilled; you can change the amount or date before saving.
3. An item that will not happen this period can be skipped.

Expected items are derived, not stored.

#### Derived

| Figure | Definition |
|---|---|
| **Monthly commitments** | Active recurring spending and debt repayments, each expressed per month (weekly × 52 ÷ 12, quarterly ÷ 3, yearly ÷ 12) |
| **Expected monthly income** | The same, for income |
| **Due this month** | Expected items in the month with no transaction yet |
| **Payments left** on a debt | Occurrences from today to `end_on` |
| **What a debt frees up** | Its recurring amount, from the month after `end_on` |

#### Examples

| name | subcategory | From | To | amount | day |
|---|---|---|---|---|---|
| Salary - Vega | `monthly-pay` | | Lloyds Bank | 6,400.00 | 24 |
| Rent received - Rosa Oasis | `rent-received` | | ICICI Bank | 37,000.00 | 1 |
| Rent - OakHill | `rent` | Lloyds Bank | | 1,000.00 | 1 |
| Council tax | `council-tax` | Lloyds Bank | | 285.00 | 1 |
| Netflix | `streaming` | Lloyds Bank | | 13.99 | 2 |
| Lendable repayment | `debt-repayment` | Lloyds Bank | Lendable | 239.50 | 1 |
| Mortgage - Rosa Oasis | `debt-repayment` | ICICI Bank | Rosa Oasis mortgage | 70,000.00 | 4 |
| Service charge - Rosa Oasis | `service-charge` | ICICI Bank | | 5,573.00 | 10 |
| Money to India | `move-money` | Lloyds Bank | ICICI Bank | 1,465.00 | 25 |

#### Decisions

- **Income and transfers recur too**, so this is not limited to spending.
- **The monthly payment of a debt lives here only**, not also on the debt's terms.
- **A property's rent and service charge live here only**, not also on the property.
- **Nothing is posted automatically.** You confirm each item, so the ledger only holds what really happened.

### Screen: Recurring

What should happen this month, and whether it has.

| Element | Calculation |
|---|---|
| Expected item | From each active recurring transaction: date, name, amount, accounts |
| Status | *Done* (a transaction with its `recurring_id` exists this month), *Due* (date reached, none yet), *Upcoming*, *Skipped* |
| Confirm | Opens Add transaction, prefilled |
| Totals | Expected income, commitments (spending + debt repayments), and what is left after them |

## Out of scope

- Automatic posting. Reminders or notifications. Home does not show expected figures in this build.

## How to test

**Automated**

| Test | Expect |
|---|---|
| Monthly on the 31st, in April | Falls on the 30th |
| Monthly on the 30th, February 2028 | The 29th |
| Monthly, `start_on` mid-month after its day | No occurrence that month; one the next |
| Monthly with `end_on` the 10th, day 15 | No occurrence in the end month |
| Weekly on Monday, a month with five Mondays | Five occurrences |
| Quarterly from March, day 1 | March, June, September, December only |
| Yearly in April | April only |
| Occurrence with a matching transaction | *done*, actual = the transaction's amount |
| Its transaction deleted | Back to *due* |
| Occurrence dated tomorrow | *upcoming* |
| Debt repayment bank → bank | `to_account_ineligible` |
| Adjustment subcategory | `recurring_subcategory_invalid` |
| Change the amount after one confirmation | `recurring_amount_locked` |
| Stop today | Still listed in past months; absent from next month |
| Figures: salary 6,400; rent 1,000; repayment 500; a transfer to savings 200 | Income 6,400; commitments 1,500; left 4,900 (the savings transfer is in neither) |
| An INR commitment | Converted for the figure; shown in INR in its row |
| Merge a payee used by a recurring row | The recurring row points at the survivor |

**Manual**

1. Add salary, rent and one debt repayment as recurring. The figures add up.
2. For the debt, **Ends** defaulted to the account's end date.
3. **Confirm** a due item: the form is prefilled; change the amount slightly; save. The row is *done* and shows expected and actual side by side.
4. Delete that transaction on Transactions: the row is *due* again.
5. Move to next month: everything is *upcoming*.
6. Stop one: it is gone from next month, still in this one.
7. Try the forms on a phone.

## Done when

- [ ] Every regular income, bill and repayment can be set up and confirmed.
- [ ] Nothing is ever posted without the user saving it.
- [ ] Automated tests pass, with all earlier ones.
- [ ] Manual checks 1–7 done.
- [ ] `progress.md` updated.
