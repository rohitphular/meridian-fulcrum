# Ledger

Ledger is a personal finance ledger for one household: accounts in more than one
currency, every transaction against a category, and debts with their terms. It is a
web page you can install on a phone (vanilla JavaScript, served by GitHub Pages) in
front of a Google Apps Script backend that keeps everything in one Google Sheet. A
small Python job on this computer copies the sheet to Postgres, keeps the sheet to
the current month and the three before it, and writes the all-time reports.

It answers six questions:

| # | Question | Screen |
|---|---|---|
| 1 | What do I owe? | Debts |
| 2 | What do I pay every month? | Debts, Recurring |
| 3 | Where does my income go? | Home |
| 4 | Am I short or in surplus? | Home |
| 5 | When does each debt end, and what does that free up? | Debts |
| 6 | Am I on track this month? | Budget |

There is one environment, `prod`: one sheet, one Apps Script deployment, one database.

| Folder | What it is |
|---|---|
| `app/` | The page. It only draws what the server sends; every rule, list and figure comes from the backend |
| `_shared/` | Sign-in, the request helper, icons and components the page uses |
| `api/` | The Apps Script backend (`.gs`), one `/exec` address |
| `jobs/` | The Python job: sync, reports, the local API behind **Sync now** |
| `tests/` | The automated tests of the page and the backend (Node) |
| `cicd/` | Deploy script, ids (`envs.json`), icon and seed generators, and the detailed runbook |

The detailed runbook is [`cicd/README.md`](cicd/README.md). This page says what to
run and where to look; it does not repeat the runbook.

## Run it locally

All commands are run from the repository root.

| Command | What it does |
|---|---|
| `make ledger-start` / `make ledger-stop` | Serve the page at http://localhost:8001/codebase/ledger/app/ |
| `make ledger-serve` | Start the local job's API on `http://127.0.0.1:8003` (second terminal). The page opened on this computer then shows **Sync now** in Settings and can read any month from Postgres |
| `make ledger-sync` | Run one sync from the terminal, without the page |

The page opened locally talks to the same real backend and sheet as the phone.

## Tests

| Command | What it runs |
|---|---|
| `make ledger-test` | The Node tests of the page and the backend, on a stand-in for Apps Script. No network, no sheet |
| `make ledger-jobs-test` | The Python tests. The integration tests start their own PostgreSQL in a temporary folder (they need `initdb` and `pg_ctl` on the path and are skipped without them); they never touch the real database |
| `cd codebase/ledger/jobs && make lint` | `ruff check` and `ruff format --check` on the job |

## Deploy

| Part | How |
|---|---|
| Backend (`api/`) | `make ledger-deploy DESC="ledger: what changed"`. Pushes the `.gs` files and publishes a new version of the same deployment, so the address does not change. `make ledger-logs` opens the executions page |
| Page (`app/`, `_shared/`) | Commit and push `main`: GitHub Pages serves it. Raise `LEDGER_VERSION` in `app/index.html` together with `APP_VERSION` in `api/app-config.gs` on every release (a test fails if they differ); see *Releasing a new version of the page* in the runbook |
| Job (`jobs/`) | Nothing to deploy: it runs from this folder. `make ledger-serve` and `make ledger-sync` apply any new migration when they start |

## Sync

Press **Sync now** in Settings (page opened on this computer, `make ledger-serve`
running), or run `make ledger-sync`. A sync has six steps, Pull, Verify, Rates,
Checkpoint, Prune and Reports; a step that fails stops the run and the steps after it
do not run. What each step reads and writes is in the runbook under *The three-month
window* and *Reports*.

## First-time setup

Needed only if the sheet, the Apps Script project or the database is ever made again.
The steps are in the runbook (*First-time setup*, *First sync*). Values are never
written in this repository; these are the names.

**Script Properties** (Apps Script editor, Project Settings):

| Name | What it is |
|---|---|
| `MERIDIAN_FULCRUM_PIN` | The PIN (the old name `PIN_SECRET` is still read) |
| `MERIDIAN_FULCRUM_SECRET` | The authenticator secret (the old name `TOTP_SECRET` is still read) |
| `TOTP_ENABLED` | `true` makes the authenticator code required |
| `LEDGER_JOB_SECRET` | Proves a request comes from the local job; the same text as in the environment file |
| `LEDGER_RESET_ALLOWED` | Set to `yes` only to arm one reset (see *Going live*); the reset removes it |
| `DATA_VERSION`, `RATES_TRIGGER_INSTALLED` | Written by the backend itself. Do not set them by hand |

**Environment variables** of the job (`infrastructure/.env.prod`, read by `jobs/cicd/start-up.sh`):

| Name | What it is |
|---|---|
| `LEDGER_DB_HOST`, `LEDGER_DB_PORT`, `LEDGER_DB_USER`, `LEDGER_DB_PASSWORD`, `LEDGER_DB_NAME` | The Postgres database |
| `LEDGER_SERVICE_ACCOUNT_FILE` | Path to the Google service-account key that may read the sheet (Viewer) |
| `LEDGER_JOB_SECRET` | The same text as the Script Property |
| `MERIDIAN_LOG_ROOT` | Logs go to `<root>/ledger-jobs/` |
| `MERIDIAN_FULCRUM_PIN`, `MERIDIAN_FULCRUM_SECRET` | Only for `make ledger-sync` and `make reset`, which sign in from the terminal |
| `LEDGER_SPREADSHEET_ID`, `LEDGER_SCRIPT_URL` | Not in the file: `start-up.sh` sets them from `cicd/envs.json` |
| `LEDGER_RESET` | Never in the file. Given on the command line, for one `make reset` only |

The ids in `cicd/envs.json` and `SCRIPT_URL` in `app/config.js` are not secrets.

The lookup tabs (account types, account scopes, categories, currencies, beneficiaries)
are written by the backend's `seed_lookups` action from `api/lookups-seed.gs`;
Categories shows **Set up the lists** when they are missing.

## Recovery

### A sync failed halfway

Read the step the Sync card stopped at, fix what it names, and press **Sync now**
again. Every step can be run again safely.

- Pull, Verify, Rates and Reports change nothing that a second run does not put right.
- Checkpoint replaces every checkpoint row in one write, then reads them back.
- Prune is the only step that removes anything, and only from the sheet. It removes
  transactions first, then their beneficiary rows, then rates. If it stops part-way,
  balances are still right and the next sync finishes it.
- If the page lost its connection during a sync, the card keeps asking the job and
  then shows the real result.

To stop all pruning without undoing anything, delete the `LEDGER_JOB_SECRET` Script
Property: Pull and Verify still run and the later steps are refused. The cases, one by
one, are in the runbook under *If it goes wrong*.

### Restoring the sheet from Postgres

What exists, honestly:

- **Google's version history is the restore that works today.** File → Version
  history → restore a version. Name a version before the first real sync and before
  any reset. What to do with Postgres afterwards depends on whether that version is
  from before the first prune; the runbook says which (*If it goes wrong*, the entry
  that starts *To put the sheet back exactly*).
- **There is no command that writes Postgres back into the sheet.** The job's service
  account is a Viewer on purpose. If the sheet is lost and no version can be restored,
  the copy is made by hand, as below. It has not been rehearsed on the real sheet.

By hand:

1. Postgres has one table per tab, with the same name and the same columns
   (`jobs/database/tables.py` lists them). It holds every row the sheet ever had,
   including soft-deleted rows and rows that have since been pruned.
2. Make a new sheet and deploy to it (runbook, *First-time setup*). The backend makes
   each tab, with its header row, the first time it is used: open every screen once.
3. Copy these tables whole, pasting the rows under the header, columns in the header's
   order: `account_types`, `account_scopes`, `categories`, `currencies`,
   `beneficiaries`, `settings`, `accounts`, `account_terms`, `account_valuations`,
   `payees`, `recurring_transactions`, `budgets`.
4. Copy only the window for the three tabs that are pruned. The cut-off is the first
   day of the month three months before this month (22 December 2026 gives
   1 September 2026): `transactions` with `occurred_at` on or after it,
   `transaction_beneficiaries` belonging to those transactions, and `exchange_rates`
   with `rate_on` on or after it plus, for each currency, its latest row before it.
5. Checkpoints: `account_checkpoints` in Postgres keeps old sets too. Copy only the
   rows whose cut-off is the latest one. If none are copied the sheet has no cut-off,
   balances then count only what is in the sheet, and Verify will stop the next sync
   on the balances; so copy them.
6. Do not copy `reports`: the next sync writes that tab again. `audit_access` is not in
   Postgres and starts empty.
7. Dates and times must stay text in the form the header's other rows use (paste as
   plain text, or format the columns as plain text first). Then run a sync: Verify
   compares every row and every balance with Postgres and names anything that differs.

### Unlocking sign-in

- **Locked** (three wrong attempts from one address): open the sheet, tab
  `audit_access`, find the row with that address in `ip`, set `is_locked` to `FALSE`
  or delete the row.
- **Paused** (five wrong attempts in 15 minutes, from anywhere): nothing to clear. It
  ends by itself 15 minutes after the last failure that counted.
- Someone keeps hammering the address: move to a new deployment address. The steps are
  in the runbook under *If sign-in is paused or locked*.

### Restoring a soft-deleted row

Nothing is removed when you delete in the app: the row gets a time in `deleted_at`
and every screen then ignores it. There is no button to bring one back.

1. Open the sheet and find the row in its tab (`transactions`, `accounts`, `payees`,
   `recurring_transactions`, `budgets`, …).
2. Clear its `deleted_at` cell.
3. Set its `updated_at` to the time now, in the form the other rows have
   (`2026-12-22T09:30:00.000Z`). Without this the next sync does not copy the change
   to Postgres.
4. A transaction's rows in `transaction_beneficiaries` need nothing: deleting a
   transaction leaves them as they were.
5. Reload the app. Balances follow at once, because they are worked out from the rows.

Bringing back an account, payee or recurring item this way also brings back
everything that still points at it. A retired category or beneficiary is a different
thing: that is `is_active` in its lookup tab.

A transaction dated before the cut-off is no longer in the sheet at all; it is in
Postgres and can be read (month picker, *… (Postgres)*, page opened locally) but not
brought back into the sheet.

## Standards

The coding and design standards are the `building-standards` submodule at the
repository root, under `building-standards/documents/standards/`: `APP-BE-GSCRIPT.md`,
`APP-BE-PYTHON.md`, `APP-FE-VANILLA.md`, `APP-AUTH-PIN-TOTP.md`, `APP-CICD-PATTERNS.md`,
`APP-CICD-BE-PYTHON.md`, `UX-DESIGN-FULCRUM.md`, `APP-CONVENTIONS.md`,
`APP-LOGGING-PATTERNS.md`, `APP-SHARED-CODE.md`. What the product must do, screen by
screen, is in `specification/tasks/`, and what was built and decided is in
`specification/progress.md`.

## Going live

For the owner, in this order. Until step 6 the sheet holds only test data.

1. **Rates.** Open Settings and tap **Fetch today's rates**. Check that
   `exchange_rates` has a row for each currency for today.
2. **Daily fetch.** The daily trigger needs one more Google permission. Deploy, then
   in the Apps Script editor run the function `authorize` and approve; then tap
   **Turn on the daily fetch** in Settings. Check the editor's Triggers page shows
   exactly one daily trigger for `dailyRates`.
3. **Database, service account and job secret.** Create the database, create the
   service account and share the sheet with it as a Viewer, and put the names from
   *First-time setup* in `infrastructure/.env.prod`. Make a new random text for
   `LEDGER_JOB_SECRET` and put the same text in Script Properties. (Runbook, *First sync*.)
4. **Name a version of the sheet.** File → Version history → Name current version.
5. **First sync.** `make ledger-start`, `make ledger-serve`, open the page locally,
   Settings → **Sync now**. Every step should pass. This is also the last sync before
   the reset, so Postgres and the sheet agree.
6. **Clear the test data.** This empties both sides and cannot be undone except from
   the version named in step 4.
   1. Deploy the final backend: `make ledger-deploy DESC="ledger: first release"`.
   2. Arm it: in Script Properties add `LEDGER_RESET_ALLOWED` with the value `yes`.
   3. Run it:

      ```
      cd codebase/ledger/jobs
      LEDGER_RESET=yes make reset CONFIRM='CLEAR ALL LEDGER DATA'
      ```

   It refuses, changing nothing, unless all three are present: the Script Property,
   `LEDGER_RESET=yes` on the command line, and the confirmation text exactly as
   written. In the sheet it empties `accounts`, `account_terms`,
   `account_valuations`, `payees`, `transactions`, `transaction_beneficiaries`,
   `recurring_transactions`, `budgets`, `account_checkpoints` and `reports` (header
   rows stay), puts the five lookup tabs back to the seed, and keeps
   `exchange_rates`, `settings` and `audit_access`. In Postgres it empties every
   Ledger table, `sync_state`, `sync_checks` and `reports` in one transaction (the
   schema and the migration history stay), and only if the sheet side succeeded;
   the next sync copies the lists, rates and settings back. On success the backend
   removes `LEDGER_RESET_ALLOWED` itself, so a second run is refused. There is no
   button for this in the app.
   4. Check: every data tab has only its header row; Categories lists the categories
      (if it shows **Set up the lists**, tap it); Settings shows today's rates; the
      Triggers page still shows one daily trigger. Then **Sync now** once more: every
      step passes and the row counts agree.
7. **Publish.** Commit and push `main`, open the app on the phone and sign in.
8. **Acceptance pass.** Lines 1 to 18 of the table in
   `specification/tasks/18-release/task.md`, on the phone, with small invented
   amounts; then its clean-up. Line 18 is the next day: the daily trigger has added a
   rate set.

Then enter the real accounts with their opening balances.
