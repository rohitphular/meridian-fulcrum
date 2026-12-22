# Ledger — deploy

One environment: `prod`. One sheet, one Apps Script deployment. The page on this
computer and the page on GitHub Pages both talk to it.

| Command | What it does |
|---|---|
| `make ledger-start` / `make ledger-stop` | Serve the app at http://localhost:8001/codebase/ledger/app/ |
| `make ledger-test` | Run the automated tests |
| `make ledger-deploy DESC="ledger: what changed"` | Push `api/` and publish a new version of the deployment |
| `make ledger-logs` | Open the Apps Script executions page |

`deploy.sh` refuses to run while `script_id` or `deployment_id` in `envs.json` is
`TODO`. It writes the real script id into `api/.clasp.json` for the push and puts
the placeholder back when it exits. It never touches git.

## First-time setup

Already done: Ledger uses the Apps Script project, deployment and sheet that the old
expense tracker's prod used. The steps below are only for moving to a new sheet.

1. Create an empty Google Sheet named `Ledger`. Its id is the long part of its
   address between `/d/` and `/edit` → `spreadsheet_id`.
2. In the sheet: Extensions → Apps Script. Name the project `Ledger`. Project
   Settings → copy the **Script ID** → `script_id`.
3. Turn on the Apps Script API at https://script.google.com/home/usersettings,
   then run `clasp login` in a terminal.
4. First push and deployment (the deploy script cannot do this one, because the
   deployment does not exist yet):
   - put the script id in `api/.clasp.json` in place of the placeholder
   - `cd codebase/ledger/api && clasp push --force`
   - `clasp deploy --description "ledger: first deploy"` → prints the deployment id
   - put the placeholder `${SCRIPT_ID_PLACEHOLDER}` back in `api/.clasp.json`
5. In the Apps Script editor choose the function `authorize`, press Run, and
   allow access. Without this the web app answers with a Google sign-in page.
6. Fill `envs.json`: `script_id`, `deployment_id`, `spreadsheet_id`, and
   `script_url` = `https://script.google.com/macros/s/<deployment_id>/exec`.
7. Put the same `script_url` in `app/config.js` as `SCRIPT_URL`.
8. Open `<script_url>?action=ping` in a browser: it should answer `"ok":true`.

These ids are not secrets. The PIN, the authenticator secret and any API key
live in Script Properties (task 02 onwards) and are never written to a file here.

## Icons

`python3 codebase/ledger/cicd/make-icons.py` redraws the PNG icons in `app/icons/`.

## Lookup seed

`python3 codebase/ledger/cicd/make-seed.py` rewrites `api/lookups-seed.gs` from the CSVs in
`specification/tasks/03-lookups/seed/`. Run it after changing a CSV, then deploy. Seeding only
adds rows that are missing; to change a row that is already in the sheet, edit the sheet.

## Postgres and Sync now (task 15)

The Python job in `codebase/ledger/jobs/` copies the sheet to Postgres (Pull) and
checks the copy (Verify). It runs on this computer only. `make ledger-serve`
starts a small API on `http://127.0.0.1:8003` that the Sync card in Settings
calls when the app is opened at `http://localhost:8001`; it answers no other
page and listens on no other address. `make ledger-sync` runs one sync from the
terminal instead.

### Settings, by name

Values are never written in this repository. Names only:

| Name | Where it lives | What it is |
|---|---|---|
| `LEDGER_DB_HOST`, `LEDGER_DB_PORT`, `LEDGER_DB_USER`, `LEDGER_DB_PASSWORD`, `LEDGER_DB_NAME` | `infrastructure/.env.prod` | The Postgres database Ledger syncs into |
| `LEDGER_SERVICE_ACCOUNT_FILE` | `infrastructure/.env.prod` | Path to the Google service-account key file that may read the sheet |
| `MERIDIAN_LOG_ROOT` | `infrastructure/.env.prod` (already there for other jobs) | Logs go to `<root>/ledger-jobs/` |
| `MERIDIAN_FULCRUM_PIN`, `MERIDIAN_FULCRUM_SECRET` | `infrastructure/.env.prod` | Only for `make ledger-sync`: the app's PIN and authenticator secret, so a terminal run can ask the backend for balances. `make ledger-serve` does not use them: the app sends its own session |
| `LEDGER_SPREADSHEET_ID`, `LEDGER_SCRIPT_URL` | set by `jobs/cicd/start-up.sh` from `cicd/envs.json` (`spreadsheet_id`, `script_url`) | The sheet and the Apps Script backend |
| `LEDGER_JOB_SECRET` | `infrastructure/.env.prod`, **and** the Apps Script project's Script Properties under the same name | A long random text (24 characters or more) that proves a request comes from this job. Only with it will the backend add missing rates, write checkpoints or prune the sheet (task 16); the app never has it |

### First sync

1. Create an empty database for Ledger on your Postgres (for example `createdb ledger`).
2. Create a Google service account with the Sheets API on, download its key
   file, and share the Ledger sheet with the service account's email as a Viewer.
3. Add the names above to `infrastructure/.env.prod`. For `LEDGER_JOB_SECRET` make a new
   random text (for example `openssl rand -hex 32`) and put the same text in the Apps Script
   editor under Project Settings → Script Properties → `LEDGER_JOB_SECRET`.
4. Deploy the backend (`make ledger-deploy`) so it has `check_balances` and the three
   actions of task 16.
5. `make ledger-start`, then `make ledger-serve` in a second terminal. The
   first start creates the tables (`py-db-migrate`, tracked in
   `schema_migrations_ledger`).
6. Open `http://localhost:8001/codebase/ledger/app/`, unlock, Settings → **Sync now**.
   Or, without the app: `make ledger-sync`.

`make ledger-jobs-test` runs the Python tests. The integration tests start
their own PostgreSQL in a temporary folder (they need `initdb` and `pg_ctl` on
the path, and are skipped without them); they never touch the database above.

## The three-month window (task 16)

The sheet keeps the current month and the three before it. Everything older
lives in Postgres only. A sync has six steps (the sixth, Reports, is described
in the next section), and a step that fails stops the run with the steps after
it not run:

| Step | What it does | What it writes |
|---|---|---|
| Pull | Copies what changed in the sheet to Postgres | Postgres |
| Verify | Every sheet row is in Postgres with the same `updated_at`; row counts and every account balance agree | nothing |
| Rates | Fetches every day that has no rate set (Yahoo Finance, the source the daily fetch uses) | `exchange_rates` in the sheet (`source` = `local`), then Postgres |
| Checkpoint | When a new month has moved the cut-off: each account's balance at the new cut-off, from the full history in Postgres | `account_checkpoints` in the sheet (every row replaced in one write), then Postgres |
| Prune | Removes from the sheet what is dated before the cut-off | deletes rows of `transactions`, `transaction_beneficiaries` and `exchange_rates` in the sheet |

The cut-off is the first day of the month three months before today's month
(21 December 2026 gives 1 September 2026). Until a first sync has written
checkpoints there is no cut-off: nothing is frozen and the app behaves as before.

Prune is the only step that removes anything, and it removes only from the
sheet. It cannot run unless Pull and Verify passed in the same run and the
checkpoints were written and read back. The backend refuses it unless every
checkpoint carries exactly that cut-off, every row to be removed is named by
the job with the `updated_at` and the values Postgres holds for it, those are
the values the sheet has at that moment, and no balance would change. Each
currency keeps its rates from the latest day on or before the cut-off that it
shares with every other currency (an amount is converted with both currencies'
rates from one day), so a little more than one day of rates can stay. Nothing
is ever deleted from Postgres.

**Editing a row by hand in the sheet.** Sync copies every row whose
`updated_at` is not the one Postgres holds for it, so a cell changed by hand is
not copied unless that row's `updated_at` changes too. After any hand edit, set
the row's `updated_at` to the time now **in UTC**, in exactly the form the
other rows have (`2026-12-22T09:30:00.000Z`: the `T`, three decimals, the `Z`).
UTC is London time in winter and one hour behind it in summer. A time typed a
little wrong (your own clock's hour, say) still gets the row copied, because
it differs from the one before; a value that cannot be read as a time stops
the sync at Pull, which names the tab, the row and the column.
If you forget, nothing is lost: Prune compares every column of every row it is
about to remove with Postgres, and stops with *The row … of the … tab is not
the same in the sheet and in Postgres*, naming the tab, the row's id and the
columns. Set that row's `updated_at` and sync again. A changed amount is caught
earlier, by Verify, because the balances no longer agree.

The service account stays a **Viewer**: the job never writes to the sheet
itself. The three writes go through the Apps Script backend (`write_rates`,
`write_checkpoints`, `prune_before`), which needs a session and `LEDGER_JOB_SECRET`.

### What the first real sync changes in the sheet

- `exchange_rates`: one row per currency for every past day the source has
  rates for and the sheet does not (`source` = `local`). Existing rows are never changed.
- `account_checkpoints`: a new tab, one row for each account that has history
  before the cut-off.
- `transactions`, `transaction_beneficiaries`, `exchange_rates`: rows dated
  before the cut-off are deleted (soft-deleted ones too). If the cut-off is
  earlier than everything in the sheet, nothing is deleted.
- Afterwards the backend refuses to add, edit or delete a transaction dated
  before the cut-off (`history_frozen`), and an account that has a checkpoint
  cannot change its *Tracking from* or *Opening balance*.

### If it goes wrong

- The Sync card's **Last synced** is the last run in which every step passed.
  A run that stopped adds a red **Last attempt** row saying at which step and
  when (or that it started and did not finish, when the job was closed or the
  computer slept mid-run). The row goes when a run next completes.
- A failed step leaves the sheet as it was at that point; press **Sync now**
  again. If Prune failed after Checkpoint succeeded, balances are still right
  (the checkpoints and the old rows agree) and the next sync finishes the prune.
  Prune removes transactions first, then their beneficiary rows, then rates. If
  it stops part-way, the sheet may hold beneficiary rows whose transaction has
  gone; they change nothing on any screen and the next sync removes them.
- Rates: the source is asked only for the days after the latest day that has
  rates, and for gaps longer than four days. If it cannot be read for days
  before the cut-off, the Rates step says so and the sync goes on; if it cannot
  be read for a day from the cut-off on, the sync stops at Rates as before.
- **Sync now** has no time limit in the browser. If the page loses its
  connection to the local job while a sync runs, the card keeps asking the job
  until the run stops and then shows its real result.
- To put the sheet back exactly: Google Sheets → File → Version history →
  restore the version from before the sync. Make a named version first
  (File → Version history → Name current version) before the first real sync.
  The restored sheet has no checkpoints, so nothing is frozen again. Postgres
  then holds rows the sheet no longer has (the fetched rates), so Verify will
  stop the next sync: because the restored sheet is whole, empty the Ledger
  database (drop it and create it again) and sync afresh. Do this only when the
  version you restore is from before the first prune; after that, Postgres is
  the only place older months live and must not be emptied.
- If the sheet is lost or damaged and no version can be restored:
  `make ledger-restore` writes the sheet's tabs again from Postgres, into empty
  tabs only. The steps are in the module README under *Recovery*.
- To stop any pruning without restoring: delete the `LEDGER_JOB_SECRET` Script
  Property. Pull and Verify still run; Rates is refused, so Checkpoint, Prune
  and Reports are not run.
- Postgres keeps every row that ever left the sheet, so a pruned month is never
  lost: open the app locally and pick it in the month picker (*… (Postgres)*).

## Reports (task 17)

The sheet holds only its window, so figures that need more history than that
are worked out by the local job from the full history in Postgres and written
to the sheet on every sync. This is the sixth step:

| Step | What it does | What it writes |
|---|---|---|
| Reports | Runs only when every earlier step passed (so always after the rates backfill). Recomputes every report from the full history. | `reports` in Postgres (every row replaced), and the `reports` tab in the sheet (every row replaced in one write) |

| Report | Period | What it holds |
|---|---|---|
| `monthly-summary` | one row per month that has a transaction | income, spending (essential, discretionary), debt repaid, invested, borrowed, left over, spending by category: exactly Home's figures for that month |
| `net-worth` | one row per month since tracking began | owned, owed and net worth at the month's end (today, for this month) |
| `payee-totals` | `all` | per payee: times used, spent, received, first and last day; the 200 most spent, then one `other` line |
| `beneficiary-totals` | `all` | per beneficiary: relationship, spent in total and by year |
| `debt-cost` | `all` | per debt: borrowed, repaid, interest and fees so far, in the debt's own currency |

One more key is written with them and shown on no screen: `valuation-carry`
(`all`, and only once history has left the sheet). An investment that has a
valuation is worth the valuation plus what was paid in or taken out on the days
after it. When some of those days have left the sheet, the sheet's server reads
from this row what moved between the valuation and the cut-off. Because of it,
a **new** valuation cannot be dated before the cut-off (the amount of one that
is already there can still be corrected).

Each row is `report_key`, `period`, `generated_at`, `payload` (JSON, amounts as
decimal text with their currency code, and the display currency the report was
made in). Every row of one sync carries the same `generated_at`. A new report
is a new function in `jobs/reports/build.py` and a new key; no column or table
changes.

The `reports` tab is the job's own output. It is **not** pulled back into
Postgres and Verify does not count it: the job writes the same rows to its own
`reports` table (migration `0003`) in the same step, and commits them only once
the sheet has taken them. The write goes through the Apps Script backend
(`write_reports`), which needs a session and `LEDGER_JOB_SECRET` like the other
job writes; the service account stays a Viewer. The table is made by the
migration that `make serve` and `make sync` apply when they start.

Migration `0005` adds `sheet_positions`: where each row sat in its tab at the
last pull. A restore puts every row back in that order, because for two tabs
the order is what the app shows (the account groups of the add form, the rates
listed in Settings). It is applied the same way, on the next `make serve` or
`make sync`; rows pulled before it existed get their position at that sync.

What reads them: Home lists the months that have left the sheet (*Earlier
months*, on a phone); Payees shows each payee's all-time figure under its
total in the sheet; Debts shows interest and fees so far over the whole
history; Settings says when the reports were generated. `view_report` returns
any report as written. A report more than 7 days old is marked as old, and a
report made in another display currency says so and is shown in its own
currency until the next sync makes it again.

### What the first real sync adds to the sheet

- A new `reports` tab: one `monthly-summary` row per month that has a
  transaction, one `net-worth` row per month since the earliest *Tracking from*,
  and one row each for `payee-totals`, `beneficiary-totals` and `debt-cost`.
  No other tab is touched by this step.
- Until then, and whenever the tab is missing or empty, every screen is as it
  was: no Earlier months card, and Payees and Debts show the sheet's own totals.

### If it goes wrong

- Reports failing changes nothing: Postgres keeps the reports of the last good
  sync and so does the sheet. Press **Sync now** again.
- The tab can be deleted by hand at any time; the screens fall back to the
  sheet's own figures and the next sync writes it again. Do not edit it by
  hand: a row that cannot be read is ignored.
- The all-time figures are as of the last sync. An entry made since then shows
  in the sheet's own totals at once and in the all-time figure after the next sync.

## If sign-in is paused or locked

A wrong PIN and a wrong authenticator code get the same answer (*The PIN or the
code is not right*), so a guess never learns which one was wrong. Two separate
guards then apply.

- **Locked** (*Locked after 3 wrong attempts…*): three failures in a row from one
  address lock that address. It stays locked until you clear it: open the
  sheet, tab `audit_access`, find the row with that address in `ip`, and set
  `is_locked` to `FALSE` (or delete the row). Sign in again. The tab is read
  by its header names, so the columns may be in any order.
- **Paused** (*Too many wrong attempts…*): five failures within 15 minutes, from
  anywhere, pause sign-in for everyone. Nothing is stored for this in the
  sheet or in Script Properties (it is a counter in the script cache), so
  there is nothing to clear: it ends by itself 15 minutes after the last
  failure that counted. Attempts made while it is paused are refused before
  anything is checked and do not extend it.
- **If someone keeps hammering the address**, the pause comes back every 15
  minutes and you cannot get in. The way out is a new address: in the Apps
  Script editor, Deploy → New deployment (web app, execute as you, anyone has
  access), copy its `/exec` URL and its deployment id into `cicd/envs.json`
  (`script_url`, `deployment_id`) and the URL into `SCRIPT_URL` in
  `app/config.js`, then commit and push so GitHub Pages serves it. Archive the
  old deployment (Deploy → Manage deployments) so the old address answers
  nothing. The local job reads the new URL from `cicd/envs.json` the next time
  it starts.
- The local job sends no address of its own, so it has no row in
  `audit_access` and cannot be locked out that way. Its sign-in failures still
  count towards the pause.

## Releasing a new version of the page

`LEDGER_VERSION` at the top of `app/index.html` is the one version every
stylesheet, `config.js` and every module is fetched by (`file?v=<version>`; the
modules through an import map, so no import statement changes). Raise it
together with `APP_VERSION` in `api/app-config.gs` on every release: a browser
that has kept the old files then fetches the new ones on its next ordinary
load, with no hard refresh. `make ledger-test` fails if the two numbers differ,
or if a module file is missing from `LEDGER_MODULES` in `app/index.html`.
GitHub Pages lets a browser keep `index.html` itself for up to ten minutes, so
on every load the page also asks for itself afresh and, when a newer
`LEDGER_VERSION` is out, loads itself again once (at most once per version).
The same check runs when the copy the browser kept is older than that.

