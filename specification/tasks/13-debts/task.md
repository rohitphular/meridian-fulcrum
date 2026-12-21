# 13 · Debts

**Goal:** one screen that answers "what do I owe, what does it cost me each month, and when does each debt end?"

**Depends on:** 12.

**Mock:** [mock.html](mock.html), **Debts** tab.

- Four figures: Total owed, Monthly repayments (with its share of expected income), Still to pay, Cost of debt in the chosen month.
- One card per debt, costliest rate first: name, subtype, rate and what is owed; for a card or BNPL a bar of the limit used, with what is available; then monthly payment, end month, payments left, still to pay, interest and fees so far; then flags.
- A timeline: when each debt ends and how much a month that frees, with the running monthly total falling as each one finishes.

This screen adds no table. It reads accounts, terms, recurring transactions, transactions and payees.

## What exists after this task

- `view_debts` and the Debts section.

## Build

### Backend

| Action | Method | Returns |
|---|---|---|
| `view_debts` | GET `month` | Figures, rows and timeline, converted and formatted |

A debt is an active account whose type is `liability`. For each:

| Column | Definition |
|---|---|
| Rate | `account_terms.interest_rate`, or empty |
| Owed | −balance, in the account's currency |
| Monthly | The amount of its active monthly `debt-repayment` recurring transaction (To = this account), or empty |
| Ends | That recurring transaction's `end_on`, shown as a month |
| Payments left | Occurrences strictly after today up to `end_on`, using `occurrencesIn_` from task 12 |
| Still to pay | Payments left × monthly amount |
| Interest and fees so far | Sum of spending in category `cost-of-debt` where the From account is this debt, **plus** where the transaction's payee has `linked_account_id` = this debt |
| Limit, available | For cards and BNPL with a `credit_limit`: the limit and `limit − owed` |

Flags:

| Flag | When |
|---|---|
| `above_zero` | Owed is negative (the balance is above zero): interest was probably never recorded |
| `over_limit` | Owed exceeds `credit_limit` |
| `no_schedule` | No active repayment recurring transaction |
| `no_repayment_recorded` | It has a schedule but no `debt-repayment` transaction has ever been recorded to it |

Figures:

| Figure | Definition |
|---|---|
| Total owed | Sum of owed, in the display currency at today's rate |
| Monthly repayments | Sum of monthly amounts, with its percentage of expected income (income recurring transactions) when that is above zero |
| Still to pay | Sum over debts that have an end date |
| Cost of debt | Spending in category `cost-of-debt` in the chosen month |

Order: by interest rate, highest first; debts with no rate last. That is the order to overpay in.

Timeline: debts that have an end date, soonest first. For each: the end month, the monthly amount it frees, and the monthly total remaining after it ends. The chart's right-hand edge is the latest end date within five years; debts ending later (a mortgage) are listed in a note, not drawn off the scale.

A debt with more than one active repayment schedule shows their sum as Monthly and the latest `end_on`.

**Still to pay** is what leaves your bank if it runs to the end. It is not the settlement figure and will not equal Owed; the screen's subtitle says so.

### Frontend

- `sections/debts.js` renders the payload. Bars are positioned from percentages the server sends.
- Debt cards sit in a grid: one column on a phone, two or three on wider screens.
- With no debts: a sentence saying so, not an empty grid.

## Specification

### Screen: Debts

The screen for getting out of debt.

| Element | Calculation |
|---|---|
| **Total owed** | Sum of −balance of all liabilities |
| **Monthly repayments** | Sum of active recurring `debt-repayment` amounts, per month |
| **Share of income** | Monthly repayments ÷ expected monthly income |
| **Still to pay** | Per debt with an end date: payments left × recurring amount. Total across debts |
| **Cost of debt this month** | Spending in the Cost of debt category |
| Debt row | Name, rate, owed, monthly payment, ends, payments left, still to pay; limit and available for cards |
| **Interest and fees so far** | Per debt: cost-of-debt spending from the account itself, plus from the bank to a payee whose `linked_account_id` is this debt |
| Order | Highest `interest_rate` first: the order to overpay in |
| **Timeline** | One line per debt from today to its `end_on`; below it, the monthly repayment total stepping down as each ends |
| Flags | Over limit; no repayment recorded this month; balance above zero |

Debts with no terms (family loans) are listed last, with owed only.

Payee link used for interest and fees: [task 09](../09-payees/task.md#derived).

## Out of scope

- Payoff simulation ("what if I overpay £100"). All-time borrowed and repaid per debt (task 17).

## How to test

**Automated**

One fixture, today fixed at 19 November 2026:

| Debt | Setup |
|---|---|
| Loan A | Balance −1,510; rate 105.9%; repayment 191.37 on the 9th until 9 June 2027 |
| Card B | Balance −803.14; rate 34.9%; limit 500; repayment 100 on the 1st, no end |
| Family loan C | Balance −10,000; no terms; no schedule |
| Card D (INR) | Balance −₹2,00,000; repayment ₹40,000 on the 5th |
| BNPL E | Balance +12.00 |

Plus: a £3.50 `debt-fees` spend from the bank to a payee linked to Card B; a ₹10,000 `interest-charged` spend with From = Card D.

| Assert | Expect |
|---|---|
| Order | A, B, then those without a rate |
| Loan A payments left | 7 (9 Dec to 9 Jun) |
| Loan A still to pay | 1,339.59 |
| Card B flags | `over_limit`; available −303.14 |
| Card B interest and fees | 3.50, found through the payee |
| Card D interest and fees | ₹10,000, found through the account |
| Family loan C | `no_schedule`; monthly, ends and left are empty |
| BNPL E | `above_zero` |
| A debt with a schedule and no repayment transaction | `no_repayment_recorded` |
| Total owed | Sum of all five in GBP at today's rate, E reducing it by 12 |
| Monthly repayments | 191.37 + 100 + ₹40,000 converted |
| Still to pay | Loan A only |
| Timeline | Loan A ends June 2027, frees 191.37, remaining = monthly total − 191.37 |
| A closed liability | Absent |
| A repayment dated today | Not counted in payments left |

**Manual**

1. With your real debts entered (accounts, terms, repayment schedules), compare every column with your own records for at least two debts.
2. Record an interest charge on a card, and a fee paid from the bank to a payee you link to a debt. Both appear under interest and fees for the right debt.
3. Stop a repayment schedule: the debt gains *no schedule*.
4. The timeline's first debt to end and the amount it frees are right.
5. Compare with the mock; check phone width.

## Done when

- [ ] Every figure on Debts is derived; nothing about a debt is typed twice.
- [ ] Interest and fees are attributed to the right debt through either route.
- [ ] Automated tests pass, with all earlier ones.
- [ ] Manual checks 1–5 done.
- [ ] `progress.md` updated.
