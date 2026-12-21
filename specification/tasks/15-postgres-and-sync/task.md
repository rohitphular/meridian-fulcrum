# 15 · Postgres and Sync now

**Goal:** everything in the sheet is copied to Postgres on your machine when you press **Sync now**, and the copy is verified.

**Depends on:** 14. This is the first task with Python.

**Mock:** [mock.html](mock.html), **Settings** tab.

- **Running as: Phone / Local.** Phone is what GitHub Pages serves. Switch the mock to **Local** to see what the app shows when opened from your machine.
- A card showing transactions in the sheet, in Postgres, waiting to sync, and when it last synced.
- **Sync now**, only in Local. It lists two steps with their results: **Pull** and **Verify**. A second press finds nothing to do.
- The header badge shows Phone or Local.

Tasks 16 and 17 add the remaining four steps. The whole design is specified below; build only the parts this task names.

## What exists after this task

- A Postgres database with the same tables and columns as the sheet.
- `codebase/ledger/jobs/`: a small local API and the sync job.
- **Sync now** in Settings when the app runs locally.

## Build

### Needs you

1. Create one database, `ledger`, on the prod Postgres container under `infrastructure/`, and add its settings beside the existing ones, without changing existing entries.
2. Provide a Google service account with read and write access to the sheet, and the path to its key in the environment file. The key stays outside the repository and is never printed.

### Python project (`codebase/ledger/jobs/`)

Standards: `APP-BE-PYTHON.md`, `APP-CICD-BE-PYTHON.md`, `APP-LOGGING-PATTERNS.md`. Look at `codebase/data-synchronization/ledger-sheet-extract/` for how a job in this repository is laid out, reads a sheet with a service account, and runs migrations. Do not import from it or change it.

| Part | Contents |
|---|---|
| `pyproject.toml` | uv project; ruff; pytest; `py-logging` and `py-db-migrate[postgres]` from the common libraries |
| `migrations/` | One migration creating every table: the 14 model tables plus `sync_state` |
| `sheets/` | Read a tab as rows; write a range. All Sheets access is here |
| `database/` | Upsert by `id`; queries |
| `sync/` | The steps, one function each |
| `api/` | The local HTTP API |
| `tests/unit`, `tests/integration` | pytest; integration tests use Postgres in a container |
| `Makefile`, `cicd/` | `make test`, `make serve`, `make sync`, as the Python CI/CD standard describes |

Configuration comes from environment variables with one prefix (`LEDGER_`), and the job fails at start, naming the variable, if one is missing.

### Postgres schema

- Table and column names are identical to the sheet's. Types: `uuid`, `numeric(18,2)` for money, `numeric(20,8)` for rates, `date`, `timestamptz` for `*_at`, `text`, `boolean`.
- Every table has `id`, `created_at`, `updated_at`, `deleted_at`.
- Primary key `id`. Lookup keys (`subtype_key`, `subcategory_key`, `currency_code`, `beneficiary_key`) are unique.
- Foreign keys exist but are `DEFERRABLE INITIALLY DEFERRED`, so one sync transaction can load tables in any order.
- `sync_state(table_name, last_pulled_at, last_run_at, rows_moved)`.

### Sync steps in this task

**1. Pull.** For each table, in dependency order (lookups, then accounts, terms, valuations, payees, recurring, budgets, then transactions and their beneficiary rows):

- Read the tab. Select rows whose `updated_at` is later than `sync_state.last_pulled_at` for that table.
- Upsert by `id`. A row with `deleted_at` is upserted too; nothing is deleted from Postgres.
- For a changed transaction, replace its `transaction_beneficiaries` rows as a set.
- Apply payee merges: for each payee with `merged_into_id`, repoint Postgres transactions and recurring transactions that still reference it.
- All tables in one database transaction. On success, set `last_pulled_at` to the latest `updated_at` seen, per table.

**2. Verify.**

- Every transaction `id` in the sheet exists in Postgres with the same `updated_at`.
- Row counts of live rows match, per table.
- For every account, the balance computed in Postgres equals the balance computed by the sheet (`view_accounts`, or a `check_balances` action that returns balances as exact decimals).
- Any failure stops the run and is reported with the table, the id and both values.

Values must survive the round trip exactly: decimals as decimals (never through a float), timestamps in UTC, empty cells as `NULL`, booleans as booleans.

### Local API

A small HTTP server bound to `127.0.0.1` only.

| Endpoint | Does |
|---|---|
| `GET /status` | Per table: rows in Postgres, last pull, rows waiting (changed in the sheet since the last pull) |
| `POST /sync` | Runs the steps; returns each step's name, result text and whether it passed |
| `GET /months` | Months that have transactions in Postgres |

- It allows requests only from the local app's origin.
- It needs no PIN: it is reachable only from this machine. It never serves a secret.
- One sync at a time; a second `POST /sync` while one runs returns `sync_running`.

### Frontend

- `config.js` already knows when it is on `localhost`. Add the local API address for that case only.
- Settings shows the sync card from `GET /status`, and **Sync now** only when the local API answers. On GitHub Pages the card shows sheet figures only and a sentence that sync runs from your machine.
- While a sync runs the button is disabled and each step appears as it finishes. A failed step is shown in red with its message; later steps are shown as not run.
- The header badge shows Local or Phone.
- Entries made locally still go to the sheet through Apps Script, exactly as on the phone.

## Specification

### Architecture

**Answers:** where does the data live, how does it move, and what happens when I press **Sync now**?

#### The pieces

| Piece | What it is | Role |
|---|---|---|
| **App** | A static page on GitHub Pages | Entry and the everyday screens. Used on the phone most of the time |
| **Sheet** | A Google Sheet behind one Apps Script endpoint | **The only place data is written.** Holds everything the phone needs, and the last three months of transactions |
| **Local database** | Postgres on your machine | The full history, pulled from the sheet. A read-only copy |
| **Local jobs** | Python, run on your machine | Sync, the rates backfill and the reports |

```mermaid
flowchart LR
    phone[App on the phone] -- entries and edits --> sheet[(Sheet)]
    sheet -- screens --> phone
    sheet -- Sync now: changed rows --> pg[(Postgres)]
    pg -- reports, checkpoints, missing rates --> sheet
    rates[Rates source] -- daily, Apps Script --> sheet
    rates -- backfill, local job --> pg
```

Three rules hold the design together:

1. **One writer.** Every entry and edit goes to the sheet, from the phone or from the app run locally. Postgres never accepts an entry. With one writer there are no conflicts to resolve.
2. **Postgres is the history.** The sheet is small and recent; Postgres is complete. Nothing leaves the sheet until Postgres has it.
3. **Local sends back only what it computed**: reports, balance checkpoints and missing rates. It never changes a row you entered.

#### What lives where

| Table | Sheet | Postgres |
|---|---|---|
| Lookups: `account_types`, `account_scopes`, `categories`, `currencies`, `beneficiaries` | all | all |
| `accounts`, `account_terms`, `account_valuations`, `payees`, `recurring_transactions`, `budgets` | all | all |
| `transactions`, `transaction_beneficiaries` | the current month and the three before it | all |
| `exchange_rates` | the same window | all |
| `account_checkpoints` | one row per account | history of every checkpoint |
| `reports` | the latest of each | all |

The tables have the same names and columns on both sides, so the direction can change later: when Postgres moves to the cloud it can become the writer, and the sheet can be retired, without redesigning a table.

#### What every row carries

Sync depends on three columns. They are on every table and are not repeated in each spec.

| Column | Set by | Purpose |
|---|---|---|
| `id` | the server, when the row is created | Identity. Sync matches rows by it |
| `updated_at` | the server, on every write, in UTC | Tells sync what changed |
| `deleted_at` | the server, when the row is removed | **Nothing is ever physically deleted by the app.** A removed row stays, marked, so the removal reaches Postgres |

A transaction's beneficiary split travels with the transaction: when a transaction changes, its `updated_at` changes and its split rows are replaced as a set.

#### Sync now

A button in Settings, shown only when the app runs locally. It runs these steps in order. Each is safe to repeat, and a failure stops the run without undoing earlier steps.

| # | Step | Detail |
|---|---|---|
| 1 | **Pull** | For each table, read the sheet rows whose `updated_at` is later than the last successful pull, and insert or update them in Postgres by `id`. Lookups first, then accounts and payees, then transactions. A [payee merge](../09-payees/task.md#edit-and-merge) is then applied to the older transactions that only Postgres holds |
| 2 | **Verify** | Every transaction `id` in the sheet exists in Postgres with the same `updated_at`. If not, stop here |
| 3 | **Rates** | Fetch every day missing since the last stored rate; write them to Postgres and to the sheet. See [task 04](../04-rates-and-settings/task.md#where-rates-come-from) |
| 4 | **Checkpoint** | For each account, compute the balance at the new cut-off from the full history and write it to `account_checkpoints` in the sheet |
| 5 | **Prune** | Remove from the sheet the transactions and rates dated before the cut-off. Only rows verified in step 2 |
| 6 | **Reports** | Recompute the reports from Postgres and replace them in the sheet |

Settings shows when each step last succeeded, and how many rows moved.

#### The three-month window

**The cut-off** is the first day of the month three months before the current one. On 21 December it is 1 September: the sheet holds September, October, November and December. The cut-off is always a month boundary, so every month on the phone is whole.

##### Balances across the cut-off

A balance is the opening balance plus every transaction since. Once old transactions leave the sheet, the phone can no longer add them up. A checkpoint replaces them.

**Table: `account_checkpoints`**

| Column | Type | Notes |
|---|---|---|
| `account_id` | uuid | → [accounts](../05-accounts/task.md). One row per account in the sheet |
| `checkpoint_on` | date | The cut-off the balance was computed at |
| `balance` | decimal | The account's balance at the start of that day, in its own currency |

- **On the phone:** balance = checkpoint `balance` + received − sent, for transactions on or after `checkpoint_on`.
- **In Postgres:** balance = `opening_balance` + received − sent, over the whole history. The two must agree; sync reports any account where they do not.
- An account with no checkpoint yet uses its `opening_balance` and `tracking_from`.
- Steps 4 and 5 happen together: a checkpoint is never moved without pruning to the same date, and never the reverse.

##### Frozen history

Transactions dated before the cut-off cannot be added, edited or deleted. The server refuses them.

A mistake found later is corrected with an [adjustment](../03-lookups/task.md) dated today, with the reason in its description. This keeps the checkpoint true and keeps Postgres a pure copy.

##### What the phone can and cannot show

| On the phone, live from the sheet | From a report |
|---|---|
| Every screen for the current month and the three before it | Monthly totals further back |
| Balances, debts, payments left, budgets | Trends over a year or more |
| Payee and beneficiary totals within the window | All-time totals per payee, per beneficiary, per debt |

#### Reports

Anything that needs more than the window is computed locally and pushed to the sheet. The app renders a report; it never computes one.

**Table: `reports`**

| Column | Type | Notes |
|---|---|---|
| `report_key` | text | Which report: `monthly-summary`, `payee-totals` |
| `period` | text | The month it covers (`2026-09`), or `all` |
| `generated_at` | date-time | When it was computed. Shown on the screen |
| `payload` | JSON | The figures, ready to render |

`(report_key, period)` is unique. A re-run replaces the row.

First reports:

| `report_key` | Per | Contents |
|---|---|---|
| `monthly-summary` | month | Income, spending, essential and discretionary, debt repaid, invested, left over; spending by category |
| `net-worth` | month | Owned, owed and net worth at each month end |
| `payee-totals` | all | Per payee: times used, spent, received, first and last used |
| `beneficiary-totals` | all | Per beneficiary and relationship: spent, by year |
| `debt-cost` | all | Per debt: borrowed, repaid, interest and fees so far |

A new report is a new key and a new function in the local job. No table changes.

Reports are always computed after the rates backfill (step 3 before step 6), so a pushed report never rests on a carried-forward rate.

#### Running the app locally

The same app, opened from your machine. Two things differ:

- **Entries still go to the sheet**, exactly as on the phone.
- **Settings shows Sync now**, and Home and Transactions can read any month from Postgres, read-only, instead of only the window.

#### Rules for the two servers

| | Apps Script (sheet) | Local jobs (Postgres) |
|---|---|---|
| Validates and saves entries | yes | never |
| Sets `id`, `updated_at`, `deleted_at` | yes | never |
| Fetches today's rates, daily | yes | fills gaps |
| Computes checkpoints and reports | no | yes |
| Prunes the sheet | no | yes, after verifying |

Sign-in follows the PIN and TOTP standard in the building standards. The local jobs reach the sheet with a service account whose key stays outside the repository.

#### Decisions

- **The sheet is the writer, for now.** It is what the phone can reach with no server to run. The same tables in Postgres mean the roles can swap later.
- **Postgres, not SQLite**, so the same database can move to the cloud.
- **Three months in the sheet** keeps it fast on the phone. Whole months, so no month is ever half there.
- **Old transactions are frozen** instead of editable in two places. One writer is worth more than editing old rows.
- **Checkpoints, not moving the opening balance.** `opening_balance` means the same thing on both sides; the checkpoint is a separate, replaceable fact.
- **Reports are pushed as finished figures.** The phone stays a renderer, and a slow calculation costs nothing on the phone.

#### Later

- **Postgres in the cloud as the writer**, with the sheet retired.
- **Scheduled sync** instead of a button.

## Out of scope

- Steps 3 to 6 (tasks 16 and 17). Reading older months from Postgres in the app (task 16, when there is something the sheet no longer holds).

## How to test

**Automated** (`make test` in `codebase/ledger/jobs/`)

Unit:

| Test | Expect |
|---|---|
| Row parsing | `"1,234.50"`-style and plain `1234.5` cells become `Decimal('1234.50')`; empty becomes `None`; `TRUE`/`FALSE` become booleans |
| Timestamp parsing | Stored and compared in UTC |
| Changed-row selection | Only rows with `updated_at` > cursor |
| Missing environment variable | Fails at start, naming it |

Integration (Postgres in a container, sheet faked by fixtures):

| Test | Expect |
|---|---|
| First pull of a full fixture | Every table's row count equals the fixture's |
| Second pull, nothing changed | 0 rows moved; cursors unchanged |
| One transaction's amount changed in the sheet | 1 row moved; Postgres has the new amount; same `id` |
| A transaction soft-deleted in the sheet | Present in Postgres with `deleted_at`; excluded from the balance |
| A transaction's split changed from 1 to 3 beneficiaries | Exactly 3 split rows in Postgres |
| Payee A merged into B in the sheet | No Postgres transaction references A |
| Pull fails halfway (inject an error on the last table) | Nothing committed; cursors unchanged; a re-run succeeds |
| Verify with a tampered Postgres row | Fails, naming the table, id and both values |
| Balance check | Postgres and sheet balances equal to the penny for every account, including a two-currency transfer |
| `POST /sync` twice at once | The second returns `sync_running` |
| Request from another origin | Refused |

Backend (node): `check_balances` returns exact decimal strings.

**Manual**

1. `make serve`, open the app from `localhost`. Settings shows Local, the counts, and **Sync now**.
2. First sync: Pull moves everything; Verify passes. Spot-check five rows in Postgres against the sheet.
3. Add two transactions from a second browser tab at phone width (or on the phone, if the frontend has been pushed). Locally, *waiting to sync* shows 2. Sync: 2 moved.
4. Edit one and delete one on the phone. Sync: 2 moved; Postgres shows the edit and the `deleted_at`.
5. Sync again: 0 moved.
6. Stop the local API. Reload the local app: Settings says sync is unavailable, and the rest of the app still works.
7. Open the GitHub Pages app: no **Sync now**.
8. Compare the Settings screen with the mock in both modes.

## Done when

- [ ] Postgres holds an exact, verified copy of the sheet.
- [ ] Sync is repeatable and all-or-nothing.
- [ ] Automated tests pass in both the node and Python suites.
- [ ] Manual checks 1–8 done.
- [ ] `progress.md` updated.
