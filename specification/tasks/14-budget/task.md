# 14 · Budget

**Goal:** set a monthly target for any spending subcategory and see, during the month, whether you are on track.

**Depends on:** 13.

**Mock:** [mock.html](mock.html), **Budget** tab.

- A row to set a target: choose a subcategory, type an amount, **Set target**. It applies from the chosen month. An empty amount removes the target.
- A list of categories with their subcategories indented. Each line shows the name and *spent of target*; with a target it also shows a bar and *left* or *over* underneath. The line across each bar is how much of the month has gone; a bar turns red when over target.
- Discretionary subcategories carry a badge.
- On Categories, **Budget target** under a spending row is enabled: it opens Budget with that subcategory chosen and the amount focused.
- A **By beneficiary** card: this month's spending per beneficiary, with relationship, and the essential and discretionary totals.

## What exists after this task

- The `budgets` tab, `set_budget`, `view_budget` and the Budget section.

## Build

### Backend

| Action | Method | Notes |
|---|---|---|
| `set_budget` | POST | `subcategory_key`, `amount` (or empty to remove), `month` |
| `view_budget` | GET `month` | Rows, category roll-ups, pace, and the beneficiary card |

How a target is stored (specification below): a row has a `start_month` and an optional `end_month`. The target that applies to a month is the row whose range contains it.

`set_budget` for month M:

1. If a row for that subcategory already starts in M, update its amount (or soft-delete it when the amount is empty).
2. Otherwise end the row currently in force by setting its `end_month` to the month before M, then insert a new row starting in M (unless the amount is empty).

So changing a target in March never changes what January and February were measured against.

Figures, all in the display currency for the chosen month:

| Figure | Definition |
|---|---|
| Spent (subcategory) | Spending in that subcategory, each transaction converted at its own date |
| Target (subcategory) | The row in force, converted from its `currency_code` at today's rate; empty when none |
| Left | Target − Spent; empty when there is no target |
| Category row | Sum of its subcategories' spent; target is the sum of its subcategories' targets and is empty only when none of them has one |
| Pace | Fraction of the month elapsed: 1 for a past month, 0 for a future one, day ÷ days-in-month for the current one, in the home timezone |
| Over | Spent > Target |
| Rows shown | Subcategories with spending this month or a target in force. Others are hidden |
| By beneficiary | Each spending transaction's amount × each beneficiary's share, summed per beneficiary, with their relationship (or *not set*) and percentage of spending |
| Essential, Discretionary | As on Home |

A target of 0 is valid and meaningful (a subcategory you intend to spend nothing on): any spending makes it over, and the bar is full.

| Error | When |
|---|---|
| `budget_subcategory_invalid` | Not an active **spending** subcategory |
| `budget_amount_invalid` | Negative or not a number |
| `budget_month_invalid` | Not a `YYYY-MM` month |

### Frontend

- `sections/budget.js`. The subcategory list in the target row is the spending subcategories from `get_options`, grouped by category.
- Bars and the pace line are drawn from percentages the server sends.
- After `set_budget`: a message saying what was set and from which month, and `lg:reload`.
- No targets at all: the list still shows this month's spending by subcategory, with a sentence inviting the first target.

## Specification

### Budgets

**Answers:** what do I plan to spend?

A monthly target for a spending subcategory. Budgets turn "where did it go" into "am I on track".

#### Table: `budgets`

| Column | Type | Required | Notes |
|---|---|---|---|
| `id` | uuid | yes | Identity |
| `subcategory_key` | text | yes | → [categories](../03-lookups/task.md). Must be a spending subcategory |
| `amount` | decimal | yes | Target per calendar month. Zero is a valid target ("spend nothing") |
| `currency_code` | text | yes | → [currencies](../04-rates-and-settings/task.md) |
| `start_month` | date | yes | First day of the first month it applies to |
| `end_month` | date | no | First day of the last month it applies to. Empty = still in force |

Rules:

- For one subcategory, the periods of its rows never overlap. So at most one target applies in any month.
- A target is changed by ending the current row and adding a new one. Past months keep the target they had.
- A subcategory with no row has no target. It is still shown, with spending only.

#### Derived

| Figure | Definition |
|---|---|
| **Target for a category** | Sum of the targets of its subcategories |
| **Spent** | Spending in that subcategory in the month, converted to the budget currency |
| **Left** | Target − spent |
| **Pace** | Spent ÷ target, against the share of the month gone. Ahead of pace = over |
| **Planned surplus** | Expected monthly income − monthly commitments − targets for everything not already a commitment |

A subcategory that is both a commitment and a target (rent) is counted once: the recurring amount wins.

#### Examples

The aggressive plan from December 2026:

| subcategory | amount | currency | start_month |
|---|---|---|---|
| `takeaway-delivery` | 0.00 | GBP | 2027-01-01 |
| `eating-out` | 60.00 | GBP | 2027-01-01 |
| `groceries` | 250.00 | GBP | 2027-01-01 |
| `coffee-snacks` | 20.00 | GBP | 2027-01-01 |
| `tobacco` | 0.00 | GBP | 2027-01-01 |
| `alcohol` | 40.00 | GBP | 2027-01-01 |

#### Decisions

- **Targets are set on subcategories and roll up to categories.** "Takeaway £0" and "Food £330" are then the same data.
- **Spending only.** Debt repayments and money to India are commitments and come from [recurring transactions](../12-recurring/task.md), not budgets.
- **Monthly only.** No weekly or yearly budgets until one is needed.
- **Budgets per beneficiary are not modelled.** Spending per beneficiary is reported; a target per beneficiary can be added as an optional `beneficiary_key` column later.

#### Later

- **Savings goals** (a £1,000 buffer, then three months of costs): a target balance on a savings account.

### Screen: Budget

Spending against target for the month.

| Element | Calculation |
|---|---|
| Category row | Target (sum of its subcategories' targets), spent, left, pace bar |
| Subcategory row | The same, per subcategory. Rows with spending but no target show spending only |
| Pace marker | The share of the month gone. A bar past the marker is ahead of pace |
| **By beneficiary** | Spending in the month split by `transaction_beneficiaries`, with each beneficiary's relationship |
| Necessity | Each subcategory is marked essential or discretionary; the screen totals both |
| **Planned surplus** | Expected income − commitments − targets not already commitments |

## Out of scope

- Budgets per beneficiary. Weekly or yearly budgets. Savings goals.

## How to test

**Automated**

| Test | Expect |
|---|---|
| Set groceries 250 from October | One row, `start_month` October, no end |
| Set groceries 300 from December | October's row ends in November; a new row starts December |
| View October, November, December | 250, 250, 300 |
| Set groceries 280 for December again | December's row updated; still two rows |
| Remove (empty amount) from January | December's row ends in December; January has no target |
| Target on an income subcategory | `budget_subcategory_invalid` |
| Amount −5 | `budget_amount_invalid` |
| Groceries target 250, spent 180 | Left 70, not over |
| Takeaway target 0, spent 12 | Left −12, over |
| Category Food with groceries 250 and takeaway 0 targets, eating out none | Category target 250; spent includes eating out |
| Category with no targets at all | Target and left empty, spent shown |
| Pace on the 19th of a 30-day current month | 0.633… |
| Pace for last month / next month | 1 / 0 |
| Subcategory with neither spending nor target | Not in the rows |
| £10 spend split 34/33/33 | Beneficiary amounts 3.40, 3.30, 3.30 |
| Old spend with no split rows | All to yourself |
| Beneficiary percentages | Sum to 100 (allowing rounding of the display) |
| An INR spend in a budgeted subcategory | Counted, converted at its date |

**Manual**

1. Set targets for groceries, takeaway (0) and eating out. The list matches the mock's shape.
2. Record a takeaway: its bar turns red and Left goes negative.
3. Change a target for next month; this month's target is unchanged.
4. Remove a target: the row disappears if it has no spending.
5. By beneficiary matches a hand calculation for two or three transactions.
6. Mid-month, the pace line sits at roughly the right fraction.
7. Phone: the set-target row wraps; the list fits the width with no sideways scroll.

## Done when

- [ ] Targets can be set, changed and removed without rewriting past months.
- [ ] Progress and pace are correct.
- [ ] Automated tests pass, with all earlier ones.
- [ ] Manual checks 1–7 done.
- [ ] `progress.md` updated.
