# 03 · Lookups

**Goal:** the five lookup tables exist, are seeded, and are served to the app. The Categories screen shows every subcategory and the accounts it may use.

**Depends on:** 02.

**Mock:** [mock.html](mock.html), **Categories** tab. A search box, a kind filter, and a list of all 66 subcategories grouped by category; tapping a row shows its actions. Below it, folded shut, the account groups (scopes) with their account subtypes. Read-only.

## What exists after this task

- Tabs `account_types`, `account_scopes`, `categories`, `currencies`, `beneficiaries` in the sheet, filled from the seed files.
- `get_options`, which later forms are built from.
- The Categories screen.

## Build

### Seed data

The rows are in [seed/](seed/): `account_types.csv`, `account_scopes.csv`, `categories.csv`, `currencies.csv`, `beneficiaries.csv`. They are the single source. The tables printed in the specification below are a copy for reading.

Copy the CSVs into `codebase/ledger/api/seed/` (or embed them as the Apps Script standard prefers) and write one idempotent `seed_lookups` action:

- Inserts a row when its key is not in the sheet. Never changes or removes a row that exists, so edits made in the sheet survive a re-run.
- Keys: `subtype_key`, (`scope_key`, `subtype_key`), `subcategory_key`, `currency_code`, `beneficiary_key`.
- Returns how many rows it added per table.

### Backend

One `<domain>-schema.gs` / `-core.gs` / `-validation.gs` set per lookup, or one shared `lookups-*` set; follow `backend/GOOGLE-SCRIPT.md`.

| Action | Method | Returns |
|---|---|---|
| `seed_lookups` | POST | `{ added: { account_types: n, ... } }` |
| `get_options` | GET | Active rows of all five lookups, sorted by `sort_order`, plus each scope resolved to its list of subtypes |
| `view_categories` | GET | The Categories screen payload: subcategory rows in order, grouped by category, and the scope table. |

Integrity checks, run by `seed_lookups` after inserting and exposed as `check_lookups`:

| Check | Error |
|---|---|
| Every `subtype_key` in `account_scopes` exists in `account_types` | `scope_unknown_subtype` |
| Every `from_scope_key` / `to_scope_key` in `categories` exists in `account_scopes` | `category_unknown_scope` |
| `subcategory_key` is unique across all kinds | `duplicate_subcategory_key` |
| The scope columns match the kind (table in the specification) | `category_scope_mismatch` |
| `necessity` is set on every spending row and empty on all others | `category_necessity_invalid` |
| Exactly one active beneficiary has `relationship_key = self` | `beneficiary_self_invalid` |
| `icon` is set on every `account_types` and `categories` row, and is the same on every row of a category | `lookup_icon_invalid` |

Lookups are edited directly in the sheet in this build; there is no screen to add a category. Editing beneficiaries from the app comes in task 10.

### Frontend

- `sections/categories.js` renders `view_categories`. No computation in the browser.
- **A list, not a table.** Rows are grouped under a category heading (name, kind badge, how many). Every row is the same height: the category's icon, the subcategory name, one muted line (*From: …*, *Into: …* or *… → …* using the scope's display name, then the necessity), and a **···** button. A retired subcategory carries a *retired* badge. Scope keys are never shown.
- **Search filters the rows already on the screen.** `view_categories` returns all rows once; typing narrows them at once, with no request and no loader, and the kind chips (All, Income, Spending, Transfer, Adjustment, read from the payload) narrow them further. The match is text contained, case ignored, in the subcategory, category or kind name, the description or the necessity. Put it in one function in its own file, `core/category-search.js`: `searchCategories(rows, text)`. The add form uses the same function in task 06, and a later version adds a meaning-based (RAG) search behind it as a server action, without changing either screen. This is the one agreed exception to "no filtering in the browser": the list is fixed, small and already loaded. The heading line reads *12 of 66 subcategories* while narrowed; no match shows an empty state that repeats the search text.
- **Row actions.** Tapping a row (or Enter on it) opens a line under it, like every other list; the **···** at the end of the row is only the hint that it opens. The line holds up to four buttons: **+ Transaction** (open the add form on this subcategory), **Transactions** with a search icon (open Transactions filtered to this subcategory), **Budget target** (spending rows only: open Budget with this subcategory chosen and the amount focused) and **Recurring** (not on adjustment rows: open the new recurring form on this subcategory). Build all of them now, disabled, with the note the mock shows. Tasks 06 and 07 enable the first, 08 the second, 14 the third, 12 the fourth. One row is open at a time. An open row shows its muted line in full.
- **Account groups** sit under the list in a block that is folded shut, with display names only.
- The *used* count on a row and the *Your accounts* column of the account groups arrive with tasks 06 and 05; leave them out now.

## Specification

### Account types

**Answers:** what kinds of account exist?

The fixed list of account types. Every account belongs to exactly one subtype. The server owns this list; the app reads it and never hard-codes types.

#### Types

| type_key | type_value | Means | Balance sign |
|---|---|---|---|
| `cash-bank` | Cash & Bank | Money you can spend today | positive |
| `investment` | Investments | Held for growth or income; slower to turn into cash | positive |
| `liability` | Liabilities | What you owe | negative |

**Net worth = Cash & Bank + Investments + Liabilities** (liabilities are negative, so they subtract).

#### Table: `account_types`

| Column | Type | Required | Notes |
|---|---|---|---|
| `id` | uuid | yes | Identity; never changes |
| `type_key` | text | yes | One of the type keys above |
| `type_value` | text | yes | Display name of the type |
| `subtype_key` | text | yes | **Unique.** Lowercase, hyphenated. What accounts and scopes reference |
| `subtype_value` | text | yes | Display name of the subtype |
| `sort_order` | integer | yes | Order on screen |
| `is_active` | boolean | yes | `false` retires a subtype without deleting it |
| `icon` | text | yes | Name of the icon shown beside accounts of this subtype. One of the names in the app's icon set |

Rules:

- `subtype_key` is unique and never renamed once used.
- `type_value` is the same on every row with the same `type_key`.
- A subtype in use is retired (`is_active = false`), never deleted. Retired subtypes are hidden when creating accounts but still shown on existing ones.
- A new subtype is one row here plus its rows in [account_scopes](../03-lookups/task.md). Nothing else changes.

#### Rows

Source: [seed/account_types.csv](../03-lookups/seed/account_types.csv).

| type_key | type_value | subtype_key | subtype_value | sort_order | is_active |
|---|---|---|---|---|---|
| cash-bank | Cash & Bank | current | Current | 10 | true |
| cash-bank | Cash & Bank | savings | Savings | 20 | true |
| cash-bank | Cash & Bank | cash | Cash | 30 | true |
| investment | Investments | stocks-shares | Stocks & Shares | 40 | true |
| investment | Investments | property | Property | 50 | true |
| investment | Investments | pension | Pension / SIPP | 60 | true |
| investment | Investments | fixed-deposit | Fixed Deposit | 70 | true |
| investment | Investments | precious-metals | Precious Metals | 80 | true |
| liability | Liabilities | credit-card | Credit Card | 90 | true |
| liability | Liabilities | personal-loan | Personal Loan | 100 | true |
| liability | Liabilities | mortgage | Mortgage | 110 | true |
| liability | Liabilities | bnpl | Buy Now Pay Later | 120 | true |

#### Decisions

- **The type is repeated on each row** rather than split into its own table. Three types do not justify a second table, and one flat table is easy to read and edit.
- **Property is an investment.** Both properties are rented out and held for income and growth. It stays an investment even if you live in it.
- **Precious metals** covers physical metal and digital gold. Gold ETFs and Sovereign Gold Bonds held at a broker are Stocks & Shares.
- **Family and friend loans are personal loans at 0% interest.** Their terms (rate, end date) are therefore optional; see [task 05](../05-accounts/task.md).
- **Buy Now Pay Later is not a credit card.** Each purchase is its own short instalment plan (Zilch).
### Account scopes

**Answers:** which kinds of account may a category use?

A scope is a named set of account subtypes. A category names a scope for its From side and its To side; the transaction form then offers only accounts whose subtype is in that scope, and the server rejects any other.

A specific category needs specific accounts: groceries can be paid from a bank account or a card, a debt repayment can only go to a debt. Only a handful of distinct account lists are ever needed, so each has a name and is defined once, and categories refer to it by name.

#### Table: `account_scopes`

One row per (scope, subtype) membership.

| Column | Type | Required | Notes |
|---|---|---|---|
| `id` | uuid | yes | Identity |
| `scope_key` | text | yes | Lowercase, hyphenated. What categories reference |
| `scope_value` | text | yes | Display name; the same on every row of a scope |
| `subtype_key` | text | yes | → [account_types](../03-lookups/task.md)`.subtype_key` |

Rules:

- `(scope_key, subtype_key)` is unique.
- A scope exists when it has at least one row. A scope referenced by a category is never removed.
- An account is **eligible** for a scope when its subtype has a row in that scope and the account is active.

#### Scopes

| scope_key | Includes | Used for |
|---|---|---|
| `bank` | current, savings, cash | Where income lands; where repayments, investments and moves come from |
| `payment` | current, savings, cash, credit-card, bnpl | Anything you can pay with: all ordinary spending, and refunds back to it |
| `liability` | credit-card, personal-loan, mortgage, bnpl | The debt being repaid, drawn from, or refinanced |
| `bank-or-liability` | `bank` + `liability` | Interest and fees: paid from the bank, or added to the debt itself |
| `investment` | stocks-shares, property, pension, fixed-deposit, precious-metals | The investment being funded or withdrawn |
| `bank-or-investment` | `bank` + `investment` | Dividends and interest, paid into the bank or kept in the investment account |
| `any` | every subtype | Balance corrections |

#### Rows

Source: [seed/account_scopes.csv](../03-lookups/seed/account_scopes.csv).

| scope_key | scope_value | subtype_key |
|---|---|---|
| bank | Bank & cash | current |
| bank | Bank & cash | savings |
| bank | Bank & cash | cash |
| payment | Anything you can pay with | current |
| payment | Anything you can pay with | savings |
| payment | Anything you can pay with | cash |
| payment | Anything you can pay with | credit-card |
| payment | Anything you can pay with | bnpl |
| liability | Any debt | credit-card |
| liability | Any debt | personal-loan |
| liability | Any debt | mortgage |
| liability | Any debt | bnpl |
| bank-or-liability | Bank & cash or any debt | current |
| bank-or-liability | Bank & cash or any debt | savings |
| bank-or-liability | Bank & cash or any debt | cash |
| bank-or-liability | Bank & cash or any debt | credit-card |
| bank-or-liability | Bank & cash or any debt | personal-loan |
| bank-or-liability | Bank & cash or any debt | mortgage |
| bank-or-liability | Bank & cash or any debt | bnpl |
| investment | Any investment | stocks-shares |
| investment | Any investment | property |
| investment | Any investment | pension |
| investment | Any investment | fixed-deposit |
| investment | Any investment | precious-metals |
| bank-or-investment | Bank & cash or any investment | current |
| bank-or-investment | Bank & cash or any investment | savings |
| bank-or-investment | Bank & cash or any investment | cash |
| bank-or-investment | Bank & cash or any investment | stocks-shares |
| bank-or-investment | Bank & cash or any investment | property |
| bank-or-investment | Bank & cash or any investment | pension |
| bank-or-investment | Bank & cash or any investment | fixed-deposit |
| bank-or-investment | Bank & cash or any investment | precious-metals |
| any | Any account | current |
| any | Any account | savings |
| any | Any account | cash |
| any | Any account | stocks-shares |
| any | Any account | property |
| any | Any account | pension |
| any | Any account | fixed-deposit |
| any | Any account | precious-metals |
| any | Any account | credit-card |
| any | Any account | personal-loan |
| any | Any account | mortgage |
| any | Any account | bnpl |

#### Worked examples

| Subcategory | From scope | To scope | The form shows |
|---|---|---|---|
| Groceries | `payment` | none | From: Lloyds, ICICI, Cash Wallet, Axis card, RBL card, Zopa, Zilch |
| Monthly pay | none | `bank` | To: Lloyds, ICICI, Cash Wallet |
| Debt repayment | `bank` | `liability` | From: Lloyds, ICICI, Cash Wallet. To: every card, loan, the mortgage, Zilch |
| Borrowing | `liability` | `bank` | From: the loan or card drawn on. To: Lloyds, ICICI, Cash Wallet |
| Interest charged | `bank-or-liability` | none | From: any bank account or any debt |
| Invest | `bank` | `investment` | From: Lloyds, ICICI, Cash Wallet. To: Trading212, Zerodha, the properties |

#### Extending

- **New account subtype** (say `overdraft`): add its row to `account_types`, then one row per scope it belongs to (`liability`, `bank-or-liability`, `any`). No category changes.
- **A category needs a set that does not exist** (say only credit cards): add a scope (`credit-card` with one row) and name it on that category. No other row changes.

#### Decisions

- **Membership rows, not a comma-separated list.** Each membership is one row, so it can be validated, joined and extended without parsing text.
- **Scopes are sets of subtypes, never of individual accounts.** A new account is eligible everywhere its subtype is, with no setup.
- **Whether an account is required is not stored.** It follows from the category: a scope present means the account is required; no scope means the account must be empty. This replaces `source_account_mandatory` and `target_account_mandatory`.
### Categories

**Answers:** what was the money for, and which accounts can it touch?

The fixed list of subcategories. Every transaction has exactly one. The server owns this list; the app reads it and never hard-codes categories.

#### Kinds

Each subcategory belongs to one kind. The kind decides how the transaction is counted.

| kind_key | kind_value | Means | From | To | Counted as |
|---|---|---|---|---|---|
| `income` | Income | Money from outside comes in | none | required | income |
| `spending` | Spending | Money leaves your life | required | none | spending |
| `transfer` | Transfer | Money moves between two of your own accounts | required | required | neither |
| `adjustment` | Adjustment | A correction so an account matches reality | one of the two | one of the two | neither |

Consequences:

- **Paying a debt is a transfer**, never spending. The spending is recorded once, when the purchase is made on the card. This is what stops a card purchase being counted twice.
- **Borrowing is a transfer** out of a debt account, never income. Every debt, including a loan from family, therefore has an account and a balance.
- **Interest and fees on a debt are spending** (Cost of debt). They are the price of borrowing, and the clearest signal of financial health.

#### Table: `categories`

| Column | Type | Required | Notes |
|---|---|---|---|
| `id` | uuid | yes | Identity; never changes |
| `kind_key` | text | yes | `income`, `spending`, `transfer` or `adjustment` |
| `kind_value` | text | yes | Display name of the kind |
| `category_key` | text | yes | Lowercase, hyphenated |
| `category_value` | text | yes | Display name of the category |
| `subcategory_key` | text | yes | **Unique across the whole table.** What transactions, recurring transactions and budgets reference |
| `subcategory_value` | text | yes | Display name of the subcategory |
| `from_scope_key` | text | no | → [account_scopes](../03-lookups/task.md). Which accounts the money may come from. Empty = no From account |
| `to_scope_key` | text | no | → [account_scopes](../03-lookups/task.md). Which accounts the money may go to. Empty = no To account |
| `necessity` | text | spending only | `essential` or `discretionary`. Empty on every other kind |
| `description` | text | no | What belongs here. Shown on screen; also the text searched by RAG |
| `sort_order` | integer | yes | Order on screen |
| `is_active` | boolean | yes | `false` retires a subcategory without deleting it |
| `icon` | text | yes | Name of the icon shown beside this category. The same on every row of a category. One of the names in the app's icon set |

Rules:

- `subcategory_key` is unique and never renamed once used.
- `kind_value` is the same on every row of a kind; `category_value` the same on every row of a category; a category belongs to one kind.
- The scope columns must match the kind: income has only `to_scope_key`; spending only `from_scope_key`; transfer both; adjustment exactly one.
- `necessity` is set on every spending row and empty on all others.
- A scope column that is set makes that account **required** and limits it to the scope. A scope column that is empty means that account **must be empty**.
- A subcategory in use is retired (`is_active = false`), never deleted. Retired subcategories are hidden when entering transactions but still shown on existing ones.

#### Rows

Source: [seed/categories.csv](../03-lookups/seed/categories.csv). 66 rows: 12 income, 45 spending, 7 transfer, 2 adjustment.

##### Income

| sort_order | category_key | category_value | subcategory_key | subcategory_value | from_scope_key | to_scope_key | necessity |
|---|---|---|---|---|---|---|---|
| 100 | salary | Salary | monthly-pay | Monthly pay |  | bank |  |
| 110 | salary | Salary | bonus | Bonus |  | bank |  |
| 120 | rental-income | Rental income | rent-received | Rent received |  | bank |  |
| 130 | investment-income | Investment income | dividends | Dividends |  | bank-or-investment |  |
| 140 | investment-income | Investment income | interest-earned | Interest earned |  | bank-or-investment |  |
| 150 | refunds | Refunds | purchase-refund | Purchase refund |  | payment |  |
| 160 | refunds | Refunds | deposit-returned | Deposit returned |  | bank |  |
| 170 | refunds | Refunds | cashback | Cashback |  | payment |  |
| 180 | refunds | Refunds | tax-refund | Tax refund |  | bank |  |
| 190 | other-income | Other income | gift-received | Gift received |  | bank |  |
| 200 | other-income | Other income | sale-of-item | Sale of item |  | bank |  |
| 210 | other-income | Other income | other-income | Other income |  | bank |  |

##### Spending

| sort_order | category_key | category_value | subcategory_key | subcategory_value | from_scope_key | to_scope_key | necessity |
|---|---|---|---|---|---|---|---|
| 300 | housing | Housing | rent | Rent | payment |  | essential |
| 310 | housing | Housing | council-tax | Council tax | payment |  | essential |
| 320 | housing | Housing | electricity | Electricity | payment |  | essential |
| 330 | housing | Housing | gas | Gas | payment |  | essential |
| 340 | housing | Housing | water | Water | payment |  | essential |
| 350 | housing | Housing | service-charge | Service charge | payment |  | essential |
| 360 | housing | Housing | home-insurance | Home insurance | payment |  | essential |
| 370 | housing | Housing | repairs | Repairs | payment |  | essential |
| 400 | bills | Bills | internet | Internet | payment |  | essential |
| 410 | bills | Bills | mobile-phone | Mobile phone | payment |  | essential |
| 420 | bills | Bills | tv-licence | TV licence | payment |  | essential |
| 500 | food | Food | groceries | Groceries | payment |  | essential |
| 510 | food | Food | eating-out | Eating out | payment |  | discretionary |
| 520 | food | Food | takeaway-delivery | Takeaway & delivery | payment |  | discretionary |
| 530 | food | Food | coffee-snacks | Coffee & snacks | payment |  | discretionary |
| 600 | transport | Transport | public-transport | Public transport | payment |  | essential |
| 610 | transport | Transport | taxis | Taxis | payment |  | discretionary |
| 620 | transport | Transport | fuel | Fuel | payment |  | essential |
| 630 | transport | Transport | parking | Parking | payment |  | essential |
| 700 | alcohol-tobacco | Alcohol & tobacco | alcohol | Alcohol | payment |  | discretionary |
| 710 | alcohol-tobacco | Alcohol & tobacco | tobacco | Tobacco | payment |  | discretionary |
| 800 | shopping | Shopping | clothing | Clothing | payment |  | discretionary |
| 810 | shopping | Shopping | personal-care | Personal care | payment |  | essential |
| 820 | shopping | Shopping | household-goods | Household goods | payment |  | essential |
| 830 | shopping | Shopping | electronics | Electronics | payment |  | discretionary |
| 900 | entertainment | Entertainment | streaming | Streaming | payment |  | discretionary |
| 910 | entertainment | Entertainment | apps-software | Apps & software | payment |  | discretionary |
| 920 | entertainment | Entertainment | events-movies | Events & movies | payment |  | discretionary |
| 930 | entertainment | Entertainment | sports | Sports | payment |  | discretionary |
| 940 | entertainment | Entertainment | books | Books | payment |  | discretionary |
| 1000 | health | Health | pharmacy | Pharmacy | payment |  | essential |
| 1010 | health | Health | doctor-dental | Doctor & dental | payment |  | essential |
| 1020 | health | Health | gym | Gym | payment |  | discretionary |
| 1030 | health | Health | health-insurance | Health insurance | payment |  | essential |
| 1100 | family | Family | children | Children | payment |  | essential |
| 1110 | family | Family | school | School | payment |  | essential |
| 1120 | family | Family | family-support | Family support | payment |  | essential |
| 1200 | gifts-giving | Gifts & giving | gifts | Gifts | payment |  | discretionary |
| 1210 | gifts-giving | Gifts & giving | charity | Charity | payment |  | discretionary |
| 1300 | travel | Travel | flights | Flights | payment |  | discretionary |
| 1310 | travel | Travel | accommodation | Accommodation | payment |  | discretionary |
| 1320 | travel | Travel | activities | Activities | payment |  | discretionary |
| 1400 | cost-of-debt | Cost of debt | interest-charged | Interest charged | bank-or-liability |  | essential |
| 1410 | cost-of-debt | Cost of debt | debt-fees | Fees & charges | bank-or-liability |  | essential |
| 1500 | other | Other | other-spending | Other spending | payment |  | discretionary |

##### Transfer

| sort_order | category_key | category_value | subcategory_key | subcategory_value | from_scope_key | to_scope_key | necessity |
|---|---|---|---|---|---|---|---|
| 2000 | own-accounts | Between my accounts | move-money | Move money | bank | bank |  |
| 2100 | debt | Debt | debt-repayment | Debt repayment | bank | liability |  |
| 2110 | debt | Debt | borrowing | Borrowing | liability | bank |  |
| 2120 | debt | Debt | refinance | Refinance | liability | liability |  |
| 2200 | investing | Investing | invest | Invest | bank | investment |  |
| 2210 | investing | Investing | investment-withdrawal | Withdraw investment | investment | bank |  |
| 2220 | investing | Investing | investment-move | Move investment | investment | investment |  |

`Move money` covers every move between bank and cash accounts. What it was is read from the two accounts, not chosen: different currencies make it a currency exchange; a cash account on one side makes it a withdrawal or a deposit.

##### Adjustment

| sort_order | category_key | category_value | subcategory_key | subcategory_value | from_scope_key | to_scope_key | necessity |
|---|---|---|---|---|---|---|---|
| 3000 | adjustments | Adjustments | balance-increase | Balance increase |  | any |  |
| 3010 | adjustments | Adjustments | balance-decrease | Balance decrease | any |  |  |

#### Essential and discretionary

`necessity` says whether spending in a subcategory can realistically be cut.

| Value | Means | Examples |
|---|---|---|
| `essential` | You cannot simply stop it | Rent, council tax, groceries, public transport, interest |
| `discretionary` | A choice, month by month | Takeaway, eating out, alcohol, streaming, gifts |

It drives one figure: **how much of this month's spending could have been cut.** The values in the seed are a starting judgement (25 essential, 20 discretionary); change any row you see differently.

#### Why transfers are categories too

An earlier draft of this spec gave transfers no category and let the two accounts say what happened. That is withdrawn. Giving every transaction a subcategory is simpler:

- The form always works the same way: pick what you are doing, then the eligible accounts appear.
- "Debt repayment" and "Borrowing" are things you think of and want to report on. They deserve a name.
- One rule covers everything: *the subcategory's scopes decide the accounts.*

Two things keep them honest: each transfer is one subcategory, not a money-in and money-out pair, and none counts as income or spending.

#### Decisions

- **Necessity is a fact about the subcategory**, not the payee or the transaction. Rent is essential whoever the landlord is. A one-off exception (an essential taxi) is not modelled.
- **Cost of debt is essential.** Once the debt exists the interest is not optional; the choice was made when borrowing.
- **Electricity, gas and water are Housing.** They follow the home, and that is how the budget is thought about.
- **Alcohol & tobacco is its own category** so it can be budgeted on its own.
- **Cost of debt is its own category.** It may be paid from the bank (Zilch's £3.50 fee from Lloyds) or added to the debt (Axis Bank's ₹10,000 interest on the card), hence the `bank-or-liability` scope.
- **Refunds go back where the payment came from**, so they use the `payment` scope and can land on a card.
- **TV licence is a bill**, not streaming.
- **`Children`, not `childcare`.** It covers clothes, shoes and other things bought for a child, not only care.
- **No split of repayment by debt type.** Credit-card payment, loan repayment and mortgage repayment are one subcategory; the To account already says which debt.

#### Extending

- **New subcategory:** one row, naming existing scopes. No code change.
- **New category:** the same; a category exists when a row uses its key.
- **New kind:** a code change, on purpose. A kind changes how money is counted.

#### Later

- **RAG search** over descriptions and transaction history.
### Table: `currencies`

| Column | Type | Required | Notes |
|---|---|---|---|
| `id` | uuid | yes | Identity |
| `currency_code` | text | yes | **Unique.** ISO 4217 code: `GBP`, `INR`, `XAU` |
| `currency_value` | text | yes | Display name |
| `symbol` | text | yes | `£`, `₹` |
| `decimals` | integer | yes | Places shown: 2 for money, 4 for gold |
| `is_active` | boolean | yes | `false` hides it when creating accounts |

#### Rows

Source: [seed/currencies.csv](../03-lookups/seed/currencies.csv).

| currency_code | currency_value | symbol | decimals | is_active |
|---|---|---|---|---|
| GBP | British Pound | £ | 2 | true |
| INR | Indian Rupee | ₹ | 2 | true |
| XAU | Gold (gram) | g | 4 | true |

`XAU` is one gram of gold. It is a unit of measure here, not an account currency.
### Beneficiaries

**Answers:** who was the spending for?

A beneficiary is someone your spending benefits: you, your family, anyone else you spend on. Much of your spending is for, or shared with, someone other than you, so this is a proper list with attributes, not text.

#### Table: `beneficiaries`

| Column | Type | Required | Notes |
|---|---|---|---|
| `id` | uuid | yes | Identity |
| `beneficiary_key` | text | yes | **Unique.** Lowercase. What `transaction_beneficiaries` and `payees` reference |
| `beneficiary_value` | text | yes | Display name |
| `relationship_key` | text | no | One of the values below. Empty = not set yet |
| `is_dependent` | boolean | no | `true` when you support them financially. Empty = not set yet |
| `is_household` | boolean | no | `true` when they live with you. Empty = not set yet |
| `birth_year` | integer | no | Four digits. Only needed for age-based reporting |
| `sort_order` | integer | yes | Order on screen |
| `is_active` | boolean | yes | `false` hides the beneficiary from forms; history stays |
| `notes` | text | no | Free text |

##### `relationship_key` values

| Value | Means |
|---|---|
| `self` | You |
| `partner` | Spouse or partner |
| `child` | Your child |
| `parent` | Your parent |
| `relative` | Other family |
| `friend` | A friend |
| `other` | Anyone else |

Rules:

- Exactly one active row has `relationship_key = self`. It is the default for new spending.
- A beneficiary in use is retired, never deleted.
- The three insight columns are optional so that a beneficiary can be added in a second and classified later. Reports group anything not set under "Not set", never silently under a default.

#### Rows

Source: [seed/beneficiaries.csv](../03-lookups/seed/beneficiaries.csv). Relationship, dependent and household are set only for you. The others are yours to fill in.

| beneficiary_key | beneficiary_value | relationship_key | is_dependent | is_household | birth_year | sort_order | is_active |
|---|---|---|---|---|---|---|---|
| rohit | Rohit | self | false | true |  | 10 | true |
| reena | Reena |  |  |  |  | 20 | true |
| aryan | Aryan |  |  |  |  | 30 | true |
| natasha | Natasha |  |  |  |  | 40 | true |

How a transaction is split between beneficiaries is in [task 06](../06-income-and-spending/task.md#table-transaction_beneficiaries).

#### Derived

| Figure | Definition |
|---|---|
| **Spent on a beneficiary** | Sum of each spending transaction's amount × that beneficiary's share |
| **On yourself / on others** | The same, grouped by `relationship_key = self` or not |
| **By relationship** | The same, grouped by `relationship_key` |
| **Cost of dependents** | The same, for `is_dependent = true`. An obligation, not a choice |
| **Household / outside** | The same, grouped by `is_household` |
| **Age** | Reporting year − `birth_year`, for child costs by age |

#### Decisions

- **Named for what it does.** The table exists only to say who spending was for; "people" did not say that.
- **`relationship_key` replaces `is_self`.** One column says who is you and how everyone else relates.
- **Relationship values are a fixed list in this spec**, not another lookup table. Seven values do not justify one.
- **Dependent and household are separate from relationship.** A child may be grown and independent; a friend may live with you. Neither can be worked out from the relationship.
- **Beneficiaries are not users and not accounts.** They do not sign in. Someone you owe money to is still an [account](../05-accounts/task.md); someone you pay directly is still a [payee](../09-payees/task.md), which can point back here through `payees.beneficiary_key`.

## Out of scope

- `exchange_rates` (task 04). Accounts (task 05). Using the beneficiary split (task 10).

## How to test

**Automated**

| Test | Expect |
|---|---|
| `icon` missing on a category row | `lookup_icon_invalid` |
| `get_options` | Every subtype and category carries its `icon` |
| `seed_lookups` on empty sheets | 12 account types, 44 scope rows, 66 categories, 3 currencies, 4 beneficiaries |
| `seed_lookups` twice | Second run adds 0 everywhere |
| A row edited in the sheet, then `seed_lookups` | The edit is kept |
| Category counts by kind | 12 income, 45 spending, 7 transfer, 2 adjustment |
| Necessity | 25 essential, 20 discretionary, 21 empty |
| Each integrity check | Fails with its error code on a deliberately broken fixture; passes on the seed |
| `get_options` | Retired rows (`is_active = false`) are absent; order follows `sort_order` |
| `get_options`, scope `payment` | Resolves to the subtypes listed in the scope table |
| Every lookup row | Has `id`, `created_at`, `updated_at` |

**Manual**

1. Open Categories and tap **Set up the lists** (this runs `seed_lookups`). Open the five tabs: headers match the column lists; row counts as above.
2. Categories matches the mock row for row (category group, subcategory, accounts line, necessity), and every row is the same height on a phone and a laptop.
2a. Search *food*, then *zzzz*, then clear it; choose **Spending**. The list, the count line and the empty state match the mock, with no request sent while typing.
2b. Tapping a row shows its actions, disabled; opening another row closes the first. A spending row has four, an income or transfer row three, an adjustment row two.
3. In the sheet set one subcategory's `is_active` to `false`. Reload: it is gone from `get_options` but still listed on Categories, marked retired.
4. Phone width: nothing scrolls sideways; the account groups table stays inside its block.

## Done when

- [ ] Five tabs seeded; integrity checks pass.
- [ ] Categories screen matches the mock.
- [ ] Automated tests pass, with all earlier ones.
- [ ] Manual checks 1–4 done.
- [ ] `progress.md` updated.
