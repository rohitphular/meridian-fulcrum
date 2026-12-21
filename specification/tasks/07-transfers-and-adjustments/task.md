# 07 · Transfers and adjustments

**Goal:** move money between your own accounts, repay and take on debt, invest, and correct a balance, without any of it counting as income or spending.

**Depends on:** 06.

**Mock:** [mock.html](mock.html), **Add transaction** tab.

- **Kind** now offers all four: Income, Spending, Transfer, Adjustment.
- Choose **Transfer → Debt repayment**: From lists only bank accounts, To only debts.
- Choose **Transfer → Move money** and pick a GBP account and an INR account: a second field, **Amount received**, appears, and the implied rate is shown.
- Choose **Adjustment**: exactly one account is asked for.
- Transactions shows a transfer as `From → To`, and a two-currency transfer as both amounts.

## What exists after this task

- All four kinds can be recorded. On Categories, **+ Transaction** is now enabled on every row.
- A transfer is **one row** with two accounts and two amounts. There is never a pair of rows.

## Build

### Backend

The validation was built in task 06. This task adds only what the form could not reach before:

- Confirm with tests that every transfer and adjustment subcategory in the seed saves with eligible accounts and is refused with ineligible ones.
- Rule 6 in full: same currency means the two amounts must be equal; different currencies means both are required and stored as entered. No rate is looked up or stored.
- `view_transactions` rows gain: `from_label → to_label` for transfers; both formatted amounts when the currencies differ; and the totals line must exclude transfers and adjustments from both income and spending.
- `get_options` already returns all four kinds; make sure nothing on the server filtered them.

The seven transfer subcategories and what each means are in the categories specification in [task 03](../03-lookups/task.md#why-transfers-are-categories-too). The two adjustment subcategories each use exactly one account: one increases a balance (To only), one decreases it (From only).

| Event | Effect on balances |
|---|---|
| Pay £100 to a card (From bank, To card) | bank −100; card −683 → −583: you owe less |
| Borrow £600 (From loan, To bank) | loan −1,594 → −2,194; bank +600 |
| Send £500, receive ₹57,500 (From GBP bank, To INR bank) | GBP −500.00; INR +57,500.00 |
| Refinance (From new loan, To old loan) | new loan owes more; old loan owes less; no bank account moves |

### Frontend

- The Kind control shows all four, from `get_options`.
- With both accounts chosen and their currencies different, show **Amount sent (GBP)** and **Amount received (INR)**, and the implied rate as text once both are filled. The rate is display only. Dividing the two typed amounts in the app is the one allowed exception to the no-arithmetic rule: it is a hint about what was typed, never a stored figure.
- With the same currency, one amount field; the server receives it for both sides.
- From and To can never be the same account: when one is chosen, it is removed from the other list.
- Labels: **From** / **To** for transfers; for an adjustment, the single account field is labelled by its direction.
- The rule line under the form says that a transfer counts as neither income nor spending.

## Out of scope

- Editing and deleting (task 08).

## How to test

**Automated**

| Test | Expect |
|---|---|
| Debt repayment bank → card, 100 | Both balances move as in the table; one row |
| Debt repayment bank → bank | `to_account_ineligible` |
| Debt repayment card → bank | `from_account_ineligible` |
| Borrowing loan → bank, 600 | Loan more negative, bank up |
| Move money GBP → INR with one amount only | `amount_invalid` |
| Move money GBP → INR, 500 and 57,500 | Saved exactly as entered; no rate stored anywhere |
| Move money GBP → GBP with 100 and 101 | `amounts_differ` |
| From and To the same account | `same_account` |
| Adjustment with two accounts | The second is refused (`from_account_not_allowed` or `to_account_not_allowed`) |
| Adjustment increasing a bank balance by 12.34 | Balance up 12.34 |
| Repayment that takes a debt above zero | Saved, with warning `liability_above_zero` |
| Month totals with salary 6,400, groceries 200, repayment 500, borrowing 600 | Income 6,400; spending 200. Neither includes the 500 or the 600 |
| Table-driven: all 7 transfer and 2 adjustment subcategories | Each saves with eligible accounts, fails with an ineligible one |
| Net worth before and after a transfer between two of your own accounts | Unchanged (same currency) |

**Manual**

1. Repay a credit card from the bank. Both balances move; net worth does not.
2. Record borrowing on a loan. Bank up, loan more negative; the month's income is unchanged.
3. Move money from a GBP account to an INR account with both amounts. The implied rate shows; both balances are exact.
4. Open the mock, choose each transfer subcategory, and compare the eligible From and To accounts with the real app.
5. Adjustment: only one account field appears.
6. Transactions shows `From → To` and, for the two-currency row, both amounts.
7. Try From = To: not possible in the form.

## Done when

- [ ] All four kinds record correctly.
- [ ] Transfers never appear in income or spending totals.
- [ ] Automated tests pass, with all earlier ones.
- [ ] Manual checks 1–7 done.
- [ ] `progress.md` updated.
