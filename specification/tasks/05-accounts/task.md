# 05 · Accounts

**Goal:** create, edit and close accounts, with their terms and valuations, and see what you own, what you owe and your net worth.

**Depends on:** 04.

**Mock:** [mock.html](mock.html), **Accounts** tab.

- **Add account** opens a form: name, institution, type, currency, tracking from, opening balance, your share. Choose a credit card, a loan, a mortgage, savings or a fixed deposit and a **Terms** group appears with the fields that suit that type.
- Net worth at the top, with the total of each type beside it.
- Accounts are listed in three cards (Cash & Bank, Investments, Liabilities), each with its total. Each account is a row: its subtype's icon, name, institution, flags, and balance.
- Tap a row to show **Edit**, and **Add valuation** on investments. **Close account** is inside the edit form.
- On Categories, the scope columns now show how many of your accounts are eligible.

There are no transactions yet, so every balance is its opening balance.

## What exists after this task

- Tabs `accounts`, `account_terms`, `account_valuations`.
- The balance and net-worth functions every later screen uses.
- The Accounts screen with its forms.

## Build

### Backend

| Action | Method | Notes |
|---|---|---|
| `create_account` | POST | Account and, when any term is given, its terms row, in one save |
| `update_account` | POST | Same shape. `subtype_key` and `currency_code` are refused once the account has transactions |
| `close_account` | POST | Sets `closed_on` and `is_active = false` |
| `create_valuation` | POST | A new dated row. Valuations are never edited |
| `view_accounts` | GET | Accounts grouped by type with balance, value, value in the display currency, flags, group totals and net worth |

`get_options` now also returns active accounts (id, name, subtype, currency) and, for each scope, the eligible account ids. `view_categories` gains the eligible-account count per scope.

Server functions:

| Function | Behaviour |
|---|---|
| `balanceOf_(account)` | `opening_balance` + received − sent over non-deleted transactions. With no transactions table yet it returns the opening balance; write it to the final formula now and test it again in task 06 |
| `valueOf_(account)` | Latest valuation for an investment that has one, otherwise the balance |
| `netWorthContribution_(account, date)` | `valueOf_ × ownership_percent ÷ 100`, converted with `convert_` at `date` |

Validation, in the standard's order (required, enum, numeric, dates, cross-field, cross-entity):

| Rule | Error |
|---|---|
| `name` present | `account_name_required` |
| `name` unique among active accounts, compared case-insensitively after trimming | `account_name_taken` |
| `subtype_key` is an active account type | `account_subtype_invalid` |
| `currency_code` is an active currency and not `XAU` | `account_currency_invalid` |
| `ownership_percent` between 0 and 100 | `account_ownership_invalid` |
| `tracking_from` present and not in the future | `account_tracking_invalid` |
| Liability: `opening_balance` ≤ 0. Any other type: ≥ 0 | `account_opening_sign` |
| Changing subtype or currency on an account with transactions | `account_in_use` |
| Terms: numbers are numbers; `statement_day` 1–31; `rate_type` is `fixed` or `variable`; `linked_account_id` is a property account | `terms_invalid` |
| Closing with a balance that is not zero | `account_not_settled` |
| Valuation: account is an investment; `value` ≥ 0; `valued_on` not in the future | `valuation_invalid` |

Closing is **refused** unless the balance is exactly zero. (The specification says the balance "should" be zero; this build enforces it, so a debt cannot vanish from net worth.)

Flags returned by `view_accounts`, shown as badges: `joint` (share below 100), `above_zero` (a liability with a positive balance), `negative` (a cash or bank account below zero), `over_limit` (owed more than `credit_limit`).

### Frontend

- `sections/accounts.js` renders `view_accounts` and the form.
- The type list, the currency list and **which term fields each type shows** come from the server (`get_options`), not from the section. The term-field guide is the table in the account-terms specification below.
- Changing the type re-renders the Terms group and keeps what was already typed.
- Opening balance has a hint that changes with the type: a debt is entered as a negative number.
- Type and currency are disabled, with a reason, on an account that has transactions.
- Errors appear in a message above the form and the form keeps its values.
- After any save: `lg:reload`.

## Specification

### Accounts

**Answers:** where does my money sit, and what do I owe?

An account is anything that holds a balance: a bank account, a wallet, a broker, a property, a card, a loan. Every debt is an account, including money owed to family.

#### Table: `accounts`

| Column | Type | Required | Notes |
|---|---|---|---|
| `id` | uuid | yes | Identity. Everything references an account by this, never by name |
| `name` | text | yes | Unique among active accounts. Free to rename |
| `institution` | text | no | Who holds it or who you owe: `Lloyds Bank`, `Zerodha`, `Reena` |
| `subtype_key` | text | yes | → [account_types](../03-lookups/task.md)`.subtype_key`. Fixed once the account has transactions |
| `currency_code` | text | yes | → [currencies](../04-rates-and-settings/task.md). Fixed once the account has transactions |
| `ownership_percent` | decimal | yes | Your share, 0–100. Default 100. Applied when the account counts towards net worth |
| `opened_on` | date | no | When the account really opened |
| `closed_on` | date | no | When it closed. Set together with `is_active = false` |
| `tracking_from` | date-time | yes | The moment the opening balance was true. Transactions cannot be dated before it |
| `opening_balance` | decimal | yes | Balance at `tracking_from`, in the account currency. Negative for a liability |
| `is_active` | boolean | yes | `false` hides the account from forms; history stays |
| `notes` | text | no | Free text |

Rules:

- A liability's `opening_balance` is zero or negative. A cash, bank or investment account's is zero or positive.
- An account opened after you started tracking (a new loan) has `opening_balance = 0`; the borrowing transaction creates the balance.
- An account is never deleted. It is closed: `closed_on` set, `is_active = false`. Its balance must be zero when closed.
- The type (`cash-bank`, `investment`, `liability`) is read from the subtype, never stored on the account.

#### Derived, never stored

| Figure | Definition |
|---|---|
| **Balance** | `opening_balance` + everything received (`to_amount` where the account is To) − everything sent (`from_amount` where it is From), for non-deleted transactions |
| **Value** | For an investment with a [valuation](../05-accounts/task.md): the latest valuation. Otherwise the balance |
| **Net worth contribution** | Value × `ownership_percent` ÷ 100 |
| **Owed** | For a liability: −balance |
| **Available credit** | For a card or BNPL with a limit: `credit_limit` − owed |

In the sheet, where only recent transactions are kept, the same sum starts from the account's [checkpoint](../15-postgres-and-sync/task.md#balances-across-the-cut-off) instead of its opening balance. The result is identical.

One formula gives every balance, with no special cases per type:

| Event | Effect |
|---|---|
| Spend £20 on a card (From = card) | card −663 → −683: you owe more |
| Pay £100 to the card (To = card) | card −683 → −583: you owe less |
| Borrow £600 (From = loan, To = bank) | loan −1,594 → −2,194; bank +600 |
| Interest of ₹10,000 added to a card (From = card) | card −2,00,000 → −2,10,000 |
| Salary £6,400 (To = bank) | bank +6,400 |

#### Related tables

- [account_terms](../05-accounts/task.md): rate, limit, end date and other contract terms. Optional, at most one row per account.
- [account_valuations](../05-accounts/task.md): what an investment is worth, over time.
- [recurring_transactions](../12-recurring/task.md): the regular payment on a debt, the rent a property earns, the salary a bank account receives.

A property is therefore not a special case: it is an account (`property`), with valuations, an `ownership_percent`, a recurring rent and a recurring service charge.

#### Decisions

- **One accounts table, no table per subtype.** Details that only some accounts have live in two small generic tables.
- **`type` is not stored**, because the subtype already determines it.
- **`ownership_percent` lives on the account**, so a jointly owned property and a joint mortgage are handled the same way. The full value and your share are stored separately, never pre-multiplied.
- **Borrowing from a person is an account** with the person as `institution`, subtype `personal-loan`, and no terms.
### Account terms

**Answers:** what are the contract terms of a debt or a deposit?

The terms an institution set on an account: its interest rate, its limit, when it ends. Optional: an account has at most one row, and a loan from family has none.

#### Table: `account_terms`

| Column | Type | Required | Notes |
|---|---|---|---|
| `account_id` | uuid | yes | → [accounts](../05-accounts/task.md). **Unique:** at most one row per account |
| `interest_rate` | decimal | no | Annual rate in percent (APR for a debt, AER for a deposit). `48.70` means 48.7% |
| `rate_type` | text | no | `fixed` or `variable` |
| `credit_limit` | decimal | no | Maximum that can be owed, in the account currency |
| `statement_day` | integer | no | Day of the month the statement is produced, 1–31 |
| `original_principal` | decimal | no | Amount first borrowed or deposited |
| `term_months` | integer | no | Agreed length in months |
| `end_on` | date | no | Date of the final payment, or the maturity date of a deposit |
| `linked_account_id` | uuid | no | → [accounts](../05-accounts/task.md). The property a mortgage is secured on |

Every column except `account_id` is optional. Which ones are worth filling depends on the subtype:

| Subtype | Fill in |
|---|---|
| `credit-card`, `bnpl` | `interest_rate`, `credit_limit`, `statement_day` |
| `personal-loan` (from a lender) | `interest_rate`, `original_principal`, `term_months`, `end_on` |
| `personal-loan` (from family) | nothing; no row needed |
| `mortgage` | `interest_rate`, `rate_type`, `original_principal`, `term_months`, `end_on`, `linked_account_id` |
| `savings` | `interest_rate`, `rate_type` |
| `fixed-deposit` | `interest_rate`, `original_principal`, `term_months`, `end_on` |

This table guides the form (which fields to show first). It is not validation: any column may be filled on any account.

#### What is deliberately not here

**The monthly payment and its day.** They live on the account's [recurring transaction](../12-recurring/task.md). Kept in two places, the two would drift apart; kept once, a change of payment is one edit.

#### Derived

| Figure | Definition |
|---|---|
| **Payments left** | Occurrences of the account's active recurring repayment from today up to `end_on` |
| **Still to pay** | Payments left × the recurring amount. Includes future interest |
| **Ends** | `end_on` |
| **Over limit** | Owed > `credit_limit` |
| **Costliest first** | Debts ordered by `interest_rate`, highest first |

"Owed" (the balance) and "still to pay" are different numbers and both are shown. Owed is what settles the debt today. Still to pay is what leaves your bank if you run it to the end.

#### Decisions

- **One table for every subtype's terms**, with optional columns, instead of a table per subtype. A new liability subtype needs no new table.
- **No requirement by subtype.** A loan from Reena has no rate and no end date and is still a valid loan.
### Account valuations

**Answers:** what is an investment worth today?

Money you put into an investment is recorded by transactions. What it is *worth* changes on its own: a property is revalued, shares move, gold moves. A valuation is a dated statement of worth.

#### Table: `account_valuations`

| Column | Type | Required | Notes |
|---|---|---|---|
| `id` | uuid | yes | Identity |
| `account_id` | uuid | yes | → [accounts](../05-accounts/task.md). The account's type must be `investment` |
| `valued_on` | date | yes | The date the value was true |
| `value` | decimal | yes | Full market value in the account currency, before `ownership_percent` |
| `note` | text | no | Where the figure came from: `broker app`, `agent estimate` |

Rules:

- `(account_id, valued_on)` is unique. A correction replaces the row for that date.
- `value` is zero or positive.
- Valuations are history: a new valuation is a new row, old rows are kept.

#### Derived

| Figure | Definition |
|---|---|
| **Value** | The latest valuation on or before the date asked for. With no valuation, the account balance |
| **Put in** | The account balance: opening balance plus money invested, minus money withdrawn |
| **Gain or loss** | Value − put in |

Example: £9,745 was moved into Trading212, so its balance is £9,745. If the app shows it is worth £8,900, one valuation row records that, and the gain is −£845.

#### Decisions

- **A total per account, not per holding.** A dated total gives net worth and gain or loss with one table and five columns.
- **Property uses the same table.** Its value is a valuation row; its rent and service charge are [recurring transactions](../12-recurring/task.md); its address goes in the account's `notes`.
- **The full value is stored**, and the account's `ownership_percent` gives your share. Rosa Oasis: value ₹1,25,00,000, ownership 50%, contribution ₹62,50,000.
- **Not for cash, bank or liability accounts.** Their worth is their balance.

#### Later

- **Holdings** (`account_holdings`: instrument, quantity, average cost) when you want to see what is inside a broker or metals account. Value would then be quantity × price, with this table as the fallback.

### Screen: Accounts

Everything that holds a balance, in three groups.

| Element | Calculation |
|---|---|
| Group total | Sum of net worth contributions in the group |
| Account row | Name, institution, balance in its own currency, and in the display currency when different |
| Investment row | Value (latest valuation), put in, gain or loss; ownership share when below 100% |
| **Net worth** | Cash & Bank + Investments + Liabilities |

## Out of scope

- Transactions (task 06). The monthly payment of a debt: it belongs to recurring transactions (task 12), never to the account.

## How to test

**Automated**

| Test | Expect |
|---|---|
| Create a current account, GBP, opening 127.91 | Saved; balance 127.91 |
| Create a personal loan, opening −1510, with rate 105.9 and end date | One `accounts` row and one `account_terms` row |
| Create a loan with opening +50 | `account_opening_sign`; nothing written to either tab |
| Create a bank account with opening −1 | `account_opening_sign` |
| Second active account named ` lloyds bank ` | `account_name_taken` |
| Same name as a **closed** account | Allowed |
| Currency `XAU` | `account_currency_invalid` |
| Property worth ₹1,25,00,000 at 50% | Value ₹1,25,00,000; contribution ₹62,50,000 |
| Investment with balance 9,745 and a valuation of 8,900 | Value 8,900; gain −845 |
| Two valuations | The later `valued_on` wins, whatever the insert order |
| Net worth with one GBP and one INR account | Sum in the display currency using `convert_` at today's rate |
| Close with balance −50 | `account_not_settled` |
| Close with balance 0 | `is_active = false`, `closed_on` set; absent from `get_options`, still in the sheet |
| Update with an old `updated_at` | `stale_write` |
| `get_options`, scope `liability` | Only the active liability accounts |

**Manual**

1. Add a current account, a savings account, a credit card with a limit, a loan with terms, a property at 50% and its mortgage. For each, the Terms fields match the mock for that type.
2. The three cards, their totals and net worth match what you entered; check the net worth by hand, including one INR account.
3. Try the invalid cases (duplicate name, positive debt): the message is clear and the form keeps its values.
4. Add a valuation to the property: its value changes; the amount paid in is still shown beneath.
5. Edit an account's name: it changes everywhere after reload.
6. Try to close the loan: refused, with its balance in the message.
7. Categories now shows eligible-account counts that match your accounts.
8. At every size in the README's table: the form is one column on a phone, rows stay readable, nothing scrolls sideways.

## Done when

- [ ] Accounts of every type can be created, edited and closed under the rules above.
- [ ] Net worth is correct across two currencies and a part-owned asset.
- [ ] Automated tests pass, with all earlier ones.
- [ ] Manual checks 1–8 done.
- [ ] `progress.md` updated.
