# Ledger: build tasks

A personal finance ledger, built from scratch in 18 tasks. Each task is a folder with two files:

| File | What it is |
|---|---|
| `task.md` | What to build, the specification it implements, how to test it, and when it is done |
| `mock.html` | A working mock of the product **as it should look and behave when that task is finished**. Open it in a browser; it needs no server |

The mocks grow task by task. `01` shows an almost empty shell; `18` is the finished product. Status of every task is in [../progress.md](../progress.md).

## How to work a task

1. Open [../progress.md](../progress.md). Take the lowest-numbered task that is not `done`. Tasks are built in order; each assumes all earlier ones.
2. Read this file once per session, then the task's `task.md` in full.
3. Open the task's `mock.html` and use the screen the task names. Compare it with the previous task's mock to see exactly what is new.
4. Read the standards the task lists (table below) before writing code.
5. Build it. Write the automated tests the task lists as you go.
6. Run every check in the task's **How to test** section. Paste real output when reporting; do not claim a check passed without running it.
7. Update [../progress.md](../progress.md): status, date, and a one-line note of anything that differs from the brief.
8. Stop. Do not start the next task, and do not commit or push, unless the user asks.

If the task text and the mock disagree, the task text wins; say so in the progress note. If something is impossible or ambiguous, stop and ask instead of guessing.

**The mock is a reference for behaviour and layout, not for code.** It is one file with sample data and shortcuts. The real app follows the standards below. In particular, the mock computes everything in the browser; the real app computes on the server and only renders.

## Where the code goes

A new module, separate from the old app:

```
codebase/ledger/
  app/        static frontend (GitHub Pages): index.html, main.js, config.js, core/, sections/, style/
  _shared/    shared browser utilities, copied in as the shared-code standard describes
  api/        Apps Script backend: one /exec endpoint, Sheets as the datastore
  cicd/       deploy.sh, envs.json, README.md
  tests/      node tests for the backend and frontend logic
  jobs/       Python: local API, sync, rates backfill, reports (from task 15)
```

- **Slug:** `lg`. Storage keys are `lg_<key>`; the reload event is `lg:reload`.
- **Do not modify** `codebase/expense-tracker/` or `codebase/data-synchronization/`. They are the old app. Read them only to see how a pattern from the standards is applied (router, deploy script, test harness, uv project layout).
- **Do not read or use** anything under `_do-not-touch/`. This product starts with empty data. Nothing is migrated and nothing needs to stay compatible with the old app.
- **There is one environment: prod.** One Google Sheet, one Apps Script deployment, one Postgres database. There is no dev copy. The app opened from `localhost` and the app on GitHub Pages talk to the same backend.

## Standards to follow

All under `building-standards/documents/standards/` in this repository.

| When you are | Read |
|---|---|
| Writing backend `.gs` files | `backend/GOOGLE-SCRIPT.md`, `backend/PATTERNS.md` |
| Writing frontend `.js` / `.html` | `frontend/VANILLA-JS.md`, `frontend/PATTERNS.md` |
| Touching sign-in, PIN, TOTP, audit log | `security/AUTH-PIN-TOTP.md` |
| Deploying | `deployment/PATTERNS.md` |
| Writing Python jobs | `backend/PYTHON.md`, `deployment/PYTHON-JOBS.md` |
| Styling, layout, dark mode | `design/FULCRUM.md` |
| Naming anything | `common/CONVENTIONS.md` |
| Logging | `common/LOGGING.md` |
| Changing a table, a Sheet tab or a migration | `database/README.md` |
| Adding or reusing a shared utility | `common/SHARED-CODE.md` |

Rules that are never broken:

**Backend (Apps Script)**
- Validate before any sheet write. Never mutate on invalid input.
- Use `getOrCreateSheet`, never `getSheetByName` directly.
- Wrap `JSON.parse` and `UrlFetchApp.fetch` in try/catch; set `muteHttpExceptions: true` on external calls.
- `checkLocked` before `checkPin`.
- Every response is `{ ok: true, ... }` or `{ ok: false, error: 'snake_case_code' }`.

**Frontend**
- Wrap every user-supplied value in `esc()` before it goes into `innerHTML`.
- After a successful mutation dispatch `lg:reload`; never call `loadAll` directly.
- Use `el()`, never `document.getElementById`.
- Never hardcode a list of values in section HTML. Lists come from the server.
- Set `innerHTML` first, attach events after.

**Both**
- **Dumb UI, server authority.** The app renders what the server sends. Totals, balances, conversions, eligibility, validation, sorting and every list of allowed values are computed on the server. If the frontend is doing arithmetic on money, it is in the wrong place.
- Never log PINs, tokens, session objects or account numbers.

## Design

The mock in each task is the reference for layout, spacing and behaviour. The colours and the two font families are the Fulcrum tokens in `design/FULCRUM.md` and do not change. The type scale and what each colour is used for are Ledger's own, set out under *Type, colour and words* below. What is specific to this app is below. Where it differs from the Fulcrum multi-tab shell (tabs along the top), this section wins for this module; put the difference in the module's own CSS, not in the shared tokens.

### One layout, three widths

| Width | Navigation | Typical device |
|---|---|---|
| Under 720px | A bar fixed to the bottom: up to four sections, a raised **Add** button in the middle, and **More**, which opens a sheet with the rest | Any phone; a closed fold |
| 720px to 1099px | A narrow rail of icons down the left | An open fold; a small tablet; a phone on its side |
| 1100px and up | A sidebar with icons and names | Tablet, laptop |

- The order of sections is one array: Home, Transactions, Add, Accounts, Budget, Debts, Recurring, Payees, Categories, Settings. The bar shows the first four that exist plus More; with five or fewer sections it shows them all.
- The header is sticky: the app mark, the month (previous, picker, next) and the theme toggle. Under 480px the month is shortened (*Oct 2026*). The month shows only on screens that are about a month: Home, Transactions, Budget, Recurring and Debts.
- Content sits in one column up to 960px wide, and a form in a card up to 640px, so a name and its amount are never a screen apart. Two-column forms fall to one column under 860px.
- The page itself never scrolls sideways at any width from 320px up. A table that is wider than its card scrolls inside the card.

### Icons

- One set of line icons, drawn on a 24-unit grid with a 1.75 stroke and round ends, in the current text colour. They live in one file, `_shared/icons.js`, as a map of name to SVG paths, with one helper: `icon(name)`. The mock's script contains the full set; copy it.
- No icon font, no image files, no emoji, no icon library from a CDN.
- **Which icon a category or an account subtype uses is data**: the `icon` column in the lookups ([task 03](03-lookups/task.md)). Sections, kinds (income, spending, transfer, adjustment) and account types have fixed icons in the app.
- An icon never stands alone as the only label of an action, except the theme toggle and the month arrows, which carry an `aria-label`. Every other button has its icon and its words.
- Kind colours: income teal, transfer slate, adjustment amber; spending is neutral. Colour is always backed by the icon, a sign or a word.
- Icon tiles are neutral grey. Only income and adjustment tiles are tinted.

### Type, colour and words

These came out of a design review on 2026-12-21, after tasks 01 and 02. Every mock follows them; so must every screen.

- **Ember is for doing, not for money.** It marks the primary button, the Add button and the current section. It is never the colour of an amount, a category or a warning.
- **Money is ink.** Spending, balances and what is owed are plain text with a minus sign where one applies. Income is teal with a plus. A screen full of red numbers says nothing.
- **Red (`--neg`) means act on this**: the month is short, a budget is over, a bank account is below zero, a card is over its limit, an input is wrong, a delete. Nothing else is red.
- **One typeface for reading.** Space Grotesk for everything, with tabular figures for money. IBM Plex Mono is only for codes: the PIN and authenticator fields, and keys shown to the builder.
- **Sizes**: body 15px; page title 26px (24px on a phone); the one headline figure on a screen 40px (34px); figures in stat tiles 22px; row title 15px semibold; the muted line and labels 12.5 to 13px. Nothing under 11px, and no uppercase mono labels.
- **A page starts with its title**, with no icon beside it, and at most one short line under it that the user needs. No explanation of how the app works, and no builder vocabulary (scope, key, stored as). The mock's builder notes sit in a collapsed block marked *not shown in the app*.
- **A row is two lines**: a title, and one muted line that is cut with an ellipsis. Tapping the row shows the whole line and its actions. No time of day under an amount.
- **Stat tiles** hold a label, a figure and at most one short note. No icon.
- **Badges** are small rounded pills, sentence case, no border.
- **Budget is a list**, not a table: name, *spent of target*, the bar underneath, then *left* or *over*. It reads the same on a phone.
- **A debt card** shows the name, what is owed, the interest rate as a badge, then one line (*£201 a month · 7 payments left · ends Jun 2027*) and one muted line (*Still to pay…*).
- **A due recurring item** shows **Confirm** directly under its text, not on a separate right-aligned line.
- **The add form starts with the amount**, large, straight after the kind.

### Lists, not tables, for the everyday screens

- Transactions, Accounts, Recurring and Debts are lists of rows: an icon, a name with one muted line under it, and the amount on the right. They read the same on a phone and a laptop.
- **Tap a row to show its actions** (Edit, Delete, Add valuation) on a line beneath it. Rows are not crowded with buttons. A recurring item that is due shows **Confirm** without a tap. Rows are reachable by keyboard and open with Enter.
- Deleting asks in that same line (*Delete this transaction? Yes, delete · Keep*).
- Tables remain for reference screens with many columns: Categories, Payees, and the rates in Settings.
- Every empty list has an icon and a sentence.

### Touch and phones

- Every control is at least 44px tall. Inputs use 16px text so iOS does not zoom the page on focus.
- Amount fields open the decimal keypad (`inputmode="decimal"`); the PIN and code fields the number pad.
- The header and the bottom bar respect the safe areas (`env(safe-area-inset-*)`, with `viewport-fit=cover`), so nothing sits under a notch or the home indicator.
- Light and dark themes both work; the browser's `theme-color` follows the theme.
- Motion is limited to short colour transitions and is off under `prefers-reduced-motion`.

### Sizes to check on every task

Check the screens the task touched at each of these, in the browser's device toolbar, in light and dark:

| Width × height | Stands for |
|---|---|
| 320 × 568 | The smallest phone still in use |
| 344 × 882 | Samsung Galaxy Z Fold, closed |
| 393 × 852 | iPhone 16 |
| 440 × 956 | iPhone 16 Pro Max |
| 882 × 1104 | Samsung Galaxy Z Fold, open |
| 1024 × 768 | Tablet on its side |
| 1280 × 800 | Laptop |

At each: no sideways scroll, no clipped or overlapping text, the right navigation for the width, and every action reachable. The mocks were checked this way. They were **not** checked on physical devices or in a simulator, so the first real-phone pass happens after the frontend is first pushed: check safe areas, the keyboard covering fields, and the bottom bar on an iPhone and on a fold, and record what you find.

A fold is treated as two ordinary widths, closed and open. The layout does not try to split content around the hinge.

### An installable web app, not Electron

The app stays a static web page. It is used on a phone most of the time, and Electron only produces desktop programs. Instead the page is installable: a web manifest and icons let it be added to the phone's home screen and opened full-screen without browser bars ([task 01](01-foundation/task.md)). On the laptop it runs in the browser, talking to the local job for sync ([task 15](15-postgres-and-sync/task.md)). There is no offline mode: every screen needs the backend.

## How the backend is shaped

Decided once here so every task agrees.

- **One sheet tab per table**, named exactly as the table. Column headers are the column names.
- **Sync columns on every table:** `id`, `created_at`, `updated_at`, `deleted_at`. One helper stamps them on every write. No row is ever physically deleted by the app. Details: [task 15](15-postgres-and-sync/task.md#what-every-row-carries). They are built from task 01, long before sync exists.
- **Actions** are named `verb_noun` as in `common/CONVENTIONS.md`:
  - `get_options` returns everything forms need (lookups, accounts, payees, beneficiaries), already filtered and sorted.
  - `view_<screen>` returns one screen's payload, ready to render, for a month and display currency.
  - `create_<entity>`, `update_<entity>`, `delete_<entity>` mutate.
- **Stale edits are refused.** An update or delete sends the `updated_at` it last saw; the server returns `stale_write` if the row changed since.
- **Every mutation bumps `data_version`**, which invalidates cached views.
- **Money** is a decimal with 2 places, stored in the currency of the account it touches. Never a float in storage or in a response; send amounts as strings or integer minor units, consistently.
- **Errors** are `snake_case` codes. Each task lists the codes it adds. The frontend maps a code to a sentence.

## Testing

| Layer | How | Run |
|---|---|---|
| Backend logic (validation, balances, views) | Node tests with Apps Script globals faked, as `codebase/expense-tracker/tests/` does | `node --test codebase/ledger/tests/*.cjs` |
| Frontend logic (formatting, rendering from a payload) | Node tests on pure functions | same command |
| Python jobs | pytest, unit and integration (Postgres in a container) | `make test` in `codebase/ledger/jobs/` |
| The real thing | Deploy the backend, open the app from `localhost`, then follow the task's manual checks against the mock, at phone width (375px) as well as desktop | per task |

A task is not done until its automated tests pass **and** its manual checks have been done against the deployed app. Keep all earlier tasks' tests passing.

### Working in the one environment

Because there is no dev copy, the build uses the real sheet and database from the first task.

- **Until task 18 everything in them is test data.** Use small invented amounts. Nothing real is entered before release.
- **Task 18 clears it.** The data tabs and Postgres tables are emptied and the lookups re-seeded, so real use starts clean. Do not clear anything before then without the user's agreement.
- **Automated tests never touch the real sheet or database.** Node tests use the faked Apps Script globals; pytest uses Postgres in a container and a faked sheet.
- **Be deliberate with anything destructive** (prune in task 16, clearing in task 18): say what will be removed and wait for the user's yes.
- **The phone sees a change only after `main` is pushed**, which publishes the frontend, and that happens only when the user asks. Do the phone-width checks in the browser from `localhost`; note in `progress.md` which checks still need a real phone, for the user to do after the next push.
- The backend is live as soon as it is deployed. A backend change that the published frontend cannot handle breaks the phone until the next push: say so before deploying one.

## Things only the user can do

Some steps need the user's own Google account or secrets. Tasks mark these **Needs you**. When you reach one, stop, say exactly what is needed, and wait. Never ask for a PIN, a key or a token to be pasted into the chat, and never commit one.

## Vision

> Know every month exactly where my money goes, what I owe, and whether I am getting healthier.

The product answers six questions. Every table and column below exists because one of them needs it.

| # | Question | Screen |
|---|---|---|
| 1 | What do I owe? | Debts |
| 2 | What do I pay every month? | Debts, Recurring |
| 3 | Where does my income go? | Home |
| 4 | Am I short or in surplus? | Home |
| 5 | When does each debt end, and what does that free up? | Debts |
| 6 | Am I on track this month? | Budget |

Each screen and its calculations are specified in the task that builds it. The finished product as a clickable mock: [18-release/mock.html](18-release/mock.html).

## The model in one page

```mermaid
erDiagram
    account_types   ||--o{ accounts : "subtype_key"
    account_types   ||--o{ account_scopes : "subtype_key"
    account_scopes  ||--o{ categories : "from / to scope"
    currencies      ||--o{ accounts : "currency_code"
    currencies      ||--o{ exchange_rates : "currency_code"
    accounts        ||--o| account_terms : "one optional"
    accounts        ||--o{ account_valuations : "history"
    accounts        ||--o{ transactions : "from / to"
    categories      ||--o{ transactions : "subcategory_key"
    categories      ||--o{ recurring_transactions : "subcategory_key"
    categories      ||--o{ budgets : "subcategory_key"
    accounts        ||--o{ recurring_transactions : "from / to"
    recurring_transactions ||--o{ transactions : "recurring_id"
    transactions    ||--o{ transaction_beneficiaries : "split"
    beneficiaries   ||--o{ transaction_beneficiaries : "beneficiary_key"
    beneficiaries   ||--o{ payees : "beneficiary_key"
    accounts        ||--o{ payees : "linked_account_id"
    payees          ||--o{ transactions : "payee_id"
    payees          ||--o{ recurring_transactions : "payee_id"
```

| Entity | Answers | Spec |
|---|---|---|
| `account_types` | What kinds of account exist? | [task 03](03-lookups/task.md) |
| `account_scopes` | Which kinds of account may a category use? | [task 03](03-lookups/task.md) |
| `categories` | What was the money for, which accounts can it touch, and was it essential? | [task 03](03-lookups/task.md) |
| `currencies`, `exchange_rates` | What is it worth in another currency, or in gold? | [task 04](04-rates-and-settings/task.md) |
| `beneficiaries` | Who was the spending for? | [task 03](03-lookups/task.md) |
| `payees` | Who did I pay, who paid me, and what kind of payee are they? | [task 09](09-payees/task.md) |
| `accounts` | Where does my money sit, and what do I owe? | [task 05](05-accounts/task.md) |
| `account_terms` | What are the contract terms of a debt or deposit? | [task 05](05-accounts/task.md) |
| `account_valuations` | What is an investment worth today? | [task 05](05-accounts/task.md) |
| `transactions`, `transaction_beneficiaries` | What happened? | [task 06](06-income-and-spending/task.md) |
| `recurring_transactions` | What is expected every month? | [task 12](12-recurring/task.md) |
| `budgets` | What do I plan to spend? | [task 14](14-budget/task.md) |

Fourteen tables: five lookups that rarely change, one table of daily rates, and eight that hold your data. Two more exist only to make sync work, `account_checkpoints` and `reports`, and are specified in [task 15](15-postgres-and-sync/task.md).

## How a transaction works

Every transaction is one row with one **subcategory**. The subcategory belongs to one of four **kinds**, and names which accounts it may use.

| Kind | From account | To account | Counts as income or spending? |
|---|---|---|---|
| Income | none | required | income |
| Spending | required | none | spending |
| Transfer | required | required | neither |
| Adjustment | one of the two | one of the two | neither |

The subcategory's two scope columns say *which* accounts are eligible. `Groceries` may be paid from anything you can pay with. `Debt repayment` goes from a bank account to a debt. `Interest charged` may come from the bank or be added to the debt itself. The form shows only eligible accounts, and the server rejects anything else.

Because paying a debt and moving money are transfers, they never inflate spending, and borrowing never looks like income.

## Design principles

1. **One fact, one place.** A loan's monthly payment lives on its recurring transaction, not also on the loan. A property's rent lives on a recurring transaction, not also on the property.
2. **Each table answers one question** (the table above). A column that answers a different question belongs elsewhere.
3. **Rules are data, defined once.** Account eligibility is a scope named on the category and defined in `account_scopes`, not a list repeated on every row.
4. **Store facts, derive the rest.** Balances, net worth, payments left and the kind of a transaction are computed, never typed.
5. **The server owns rules and lists.** The app only renders what the server sends.
6. **No column without a screen.** A field is added when a screen needs it, and listed under "Later" until then.

## Conventions

- **Names:** tables plural `snake_case`; columns `snake_case`; keys lowercase and hyphenated (`personal-loan`).
- **Fixed value lists** (`relationship_key`, `payee_type_key`, `channel`, `necessity`, `frequency`) are defined in the spec of the table that uses them, not in tables of their own.
- **Lookup tables** (`account_types`, `account_scopes`, `categories`, `currencies`, `beneficiaries`) each have a unique, human-readable key. Other tables reference them by that key. Keys are never renamed once used; a row is retired with `is_active = false`, never deleted.
- **Data tables** (`accounts`, `transactions`, …) have a `uuid` `id` and are referenced by it, never by name.
- **Key / value pairs:** `*_key` is the stable identifier, `*_value` the display name.
- **Money:** decimal with 2 places, always in the currency of the account it touches. Never a float.
- **Signs:** amounts on a transaction are always positive; direction comes from the from/to account. Account balances are signed: what you own is positive, what you owe is negative.
- **Dates and times:** `*_on` is a calendar date; `*_at` is a local date-time stored with its IANA `timezone`.
- **Sync columns:** every table has `id`, `created_at`, `updated_at` and `deleted_at`, set by the server. They are not repeated in each spec; see [task 15](15-postgres-and-sync/task.md#what-every-row-carries).
- **Deleting:** no row is ever physically deleted by the app. A removed row has `deleted_at` set and is ignored everywhere. Accounts, lookups and recurring transactions are closed or retired, not removed.

## Starting point

This is a clean start. Nothing is carried over from the previous app: no data, no file formats, no column names. Both the sheet and Postgres begin empty, apart from the lookup rows in `seed/`. Each account is created with an `opening_balance` on its `tracking_from` date, and history begins there.

## Open questions

1. **Joint mortgage.** When you create the mortgage account, enter the whole loan and your share as `ownership_percent`, the same way as the property. See [task 05](05-accounts/task.md).
2. **Refunds.** A refund is recorded as income, which overstates both income and spending. Should refunds instead reduce spending in their original subcategory? See [task 03](03-lookups/task.md).
3. **Money lent.** Money lent to someone is recorded as spending. If lending becomes regular it needs a "money owed to me" account subtype.
4. **Taxes, insurance, education.** Not in the category list. Add rows when the first one is needed.

## Not in the first build

- Gold view (the same figures in grams of gold). Rates are stored against gold from task 04 so this can be added later without changing data.
- Import from bank statements.
- Savings goals.
- Holdings inside an investment account. Only a dated total is kept.
- Postgres in the cloud as the writer. The tables are the same on both sides so the direction can change later.

## Task list

| # | Task | Adds to the product |
|---|---|---|
| 01 | [Foundation](01-foundation/task.md) | Empty app shell talking to a deployed backend |
| 02 | [Sign-in](02-sign-in/task.md) | PIN and authenticator code |
| 03 | [Lookups](03-lookups/task.md) | Account types, scopes, categories, currencies, beneficiaries; Categories screen |
| 04 | [Rates and settings](04-rates-and-settings/task.md) | Daily gold-based rates; display currency |
| 05 | [Accounts](05-accounts/task.md) | Create and edit accounts, terms and valuations; net worth |
| 06 | [Income and spending](06-income-and-spending/task.md) | The transaction form and the rules behind it |
| 07 | [Transfers and adjustments](07-transfers-and-adjustments/task.md) | Moving money, repaying debt, borrowing, two currencies |
| 08 | [Transactions list](08-transactions-list/task.md) | Search, filter, edit, delete |
| 09 | [Payees](09-payees/task.md) | Payee picker with inline add; Payees screen |
| 10 | [Beneficiaries](10-beneficiaries/task.md) | Who spending was for |
| 11 | [Home](11-home/task.md) | Where the month's income went |
| 12 | [Recurring](12-recurring/task.md) | What is expected each month |
| 13 | [Debts](13-debts/task.md) | What is owed, what it costs, when it ends |
| 14 | [Budget](14-budget/task.md) | Targets and progress |
| 15 | [Postgres and Sync now](15-postgres-and-sync/task.md) | Full history on your machine |
| 16 | [Three-month window](16-window-and-frozen-history/task.md) | Checkpoints, pruning, frozen history, rates backfill |
| 17 | [Reports](17-reports/task.md) | Figures beyond the window, on the phone |
| 18 | [Release](18-release/task.md) | Test data cleared, a full acceptance pass, ready for real use |
