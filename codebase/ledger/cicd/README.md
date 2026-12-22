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
lives in Postgres only. A sync now has five steps, and a step that fails stops
the run with the steps after it not run:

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
the job with the `updated_at` Postgres holds for it, and no balance would
change. For each currency the latest rate on or before the cut-off stays in the
sheet. Nothing is ever deleted from Postgres.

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

- A failed step leaves the sheet as it was at that point; press **Sync now**
  again. If Prune failed after Checkpoint succeeded, balances are still right
  (the checkpoints and the old rows agree) and the next sync finishes the prune.
- To put the sheet back exactly: Google Sheets → File → Version history →
  restore the version from before the sync. Make a named version first
  (File → Version history → Name current version) before the first real sync.
  The restored sheet has no checkpoints, so nothing is frozen again. Postgres
  then holds rows the sheet no longer has (the fetched rates), so Verify will
  stop the next sync: because the restored sheet is whole, empty the Ledger
  database (drop it and create it again) and sync afresh. Do this only when the
  version you restore is from before the first prune; after that, Postgres is
  the only place older months live and must not be emptied.
- To stop any pruning without restoring: delete the `LEDGER_JOB_SECRET` Script
  Property. Pull and Verify still run; Rates, Checkpoint and Prune are refused.
- Postgres keeps every row that ever left the sheet, so a pruned month is never
  lost: open the app locally and pick it in the month picker (*… (Postgres)*).
