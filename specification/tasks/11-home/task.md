# 11 · Home

**Goal:** one screen that answers "where did this month's income go, and am I short or in surplus?"

**Depends on:** 10.

**Mock:** [mock.html](mock.html), **Home** tab (the app now opens here).

- Six figures. **Left over** leads, large, with *Surplus* or *Short this month*, and **Net worth** beside it. Under them one bar shows how the income was used (spending, debt repaid, invested, left over) with a legend. Then four tiles: Income, Spending, Debt repaid, Invested.
- A warning band when money was borrowed in the month.
- **Where it went**: one sentence splitting spending into essential and discretionary, then a list of categories plus Debt repaid and Invested, each with its icon, amount, share of income, and a bar.

## What exists after this task

- `view_home`, and the Home section as the first tab.

## Build

### Backend

| Action | Method | Returns |
|---|---|---|
| `view_home` | GET `month` | Everything below, already converted to the display currency and formatted |

All figures are for transactions whose `occurred_at` falls in the month, in the transaction's own timezone, excluding deleted rows.

| Figure | Definition |
|---|---|
| Income | Sum of `to_amount` of income transactions |
| Spending | Sum of `from_amount` of spending transactions |
| Essential, Discretionary | Spending grouped by the subcategory's `necessity` |
| Debt repaid | Sum of `from_amount` of `debt-repayment` |
| Invested | `invest` minus `investment-withdrawal` |
| Borrowed | Sum of `to_amount` of `borrowing` |
| Left over | Income − Spending − Debt repaid − Invested |
| Net worth | Sum of every active account's net-worth contribution **today**, not at month end |
| Where it went | Spending by category, plus Debt repaid and Invested as two rows marked *transfer*; rows with zero are omitted; sorted largest first; each with its share of income (empty when income is zero) and a bar width relative to the largest row |

- Each transaction is converted at the rate on its own date; net worth at today's rate. Use `convert_` only.
- Borrowed is **not** in income, and is not subtracted anywhere. It only raises the warning band.
- `investment-move` and `move-money` and `refinance` appear nowhere on this screen.
- The response carries finished numbers and labels. The section draws; it adds nothing up.
- Cache with `cachedView_` keyed by month and display currency.

### Frontend

- `sections/home.js`, first in the tab list. It becomes the default section.
- The summary card, then four tiles in a grid that wraps to two columns on a phone, then the list. The bar's segment sizes come from the server as percentages.
- A month with no transactions shows zeros and a sentence inviting the first entry, not an empty or broken card.

## Specification

### Screen: Home

The month in one view.

| Element | Calculation |
|---|---|
| **Income** | Sum of income transactions in the month |
| **Spending** | Sum of spending transactions in the month |
| **Debt repaid** | Sum of `debt-repayment` transfers in the month |
| **Invested** | `invest` less `investment-withdrawal` in the month |
| **Left over** | Income − spending − debt repaid − invested. Negative = short |
| **Where it went** | One bar per spending category, plus one for debt repaid and one for invested, each as a share of income |
| **Essential / discretionary** | Spending split by the subcategory's `necessity`. Discretionary is what could have been cut |
| **Borrowed this month** | Sum of `borrowing` transfers. Shown as a warning when above zero: the month was funded by debt |
| **Net worth** | Sum of every account's net worth contribution; change since last month |
| **Due soon** | Expected items in the next 7 days with no transaction yet |

"Left over" deliberately ignores borrowing. Borrowed money is not income, so a month that only balanced because of a loan shows as short.

## Out of scope

- Expected income and commitments (task 12). Earlier months from reports (task 17). Trends.

## How to test

**Automated**

Build one fixture month and assert every figure:

| Fixture | |
|---|---|
| Salary | +6,400 GBP |
| Rent received | +₹37,000 on a day whose rate makes it £321.74 |
| Groceries (essential) | 250 |
| Takeaway & delivery (discretionary) | 120 |
| Rent (essential) | 1,000 |
| Debt repayment | 500 |
| Invest | 300 |
| Investment withdrawal | 100 |
| Borrowing | 600 |
| Move money between own accounts | 1,000 |
| A deleted spend | 999 |
| A spend dated the 1st of the next month at 00:10 | 50 |

| Assert | Expect |
|---|---|
| Income | 6,721.74 |
| Spending | 1,370.00 |
| Essential / Discretionary | 1,250.00 / 120.00 |
| Debt repaid | 500.00 |
| Invested | 200.00 |
| Borrowed | 600.00, and the warning flag set |
| Left over | 4,651.74 |
| Where it went | Housing 1,000; Debt repaid 500; Food 370; Invested 200; no row for move-money; in that order |
| Share of income for rent | 15% (rounded) |
| The deleted spend and next month's spend | In no figure |
| Month with no income | Shares are empty, not `NaN` or `Infinity` |
| Change display currency to INR | Every figure converts; left over is still Income − Spending − Debt repaid − Invested |

**Manual**

1. Enter a small month by hand (salary, three spends, one repayment, one borrowing). Work out the six figures on paper and compare.
2. The borrowing band appears and the month reads as short or in surplus correctly.
3. Switch month in the header: Home follows.
4. Add a transaction, return to Home: figures have changed without a manual reload.
5. Open an empty month: zeros and the invitation.
6. At every size in the README's table: tiles wrap, the bar and legend stay readable, nothing overflows.
7. Compare layout with the mock side by side.

## Done when

- [ ] Home's figures match hand calculation for a real month.
- [ ] Borrowing never inflates income; transfers never inflate spending.
- [ ] Automated tests pass, with all earlier ones.
- [ ] Manual checks 1–7 done.
- [ ] `progress.md` updated.
