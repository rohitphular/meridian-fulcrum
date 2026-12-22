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

### First sync

1. Create an empty database for Ledger on your Postgres (for example `createdb ledger`).
2. Create a Google service account with the Sheets API on, download its key
   file, and share the Ledger sheet with the service account's email as a Viewer.
3. Add the names above to `infrastructure/.env.prod`.
4. Deploy the backend (`make ledger-deploy`) so it has `check_balances`.
5. `make ledger-start`, then `make ledger-serve` in a second terminal. The
   first start creates the tables (`py-db-migrate`, tracked in
   `schema_migrations_ledger`).
6. Open `http://localhost:8001/codebase/ledger/app/`, unlock, Settings → **Sync now**.
   Or, without the app: `make ledger-sync`.

`make ledger-jobs-test` runs the Python tests. The integration tests start
their own PostgreSQL in a temporary folder (they need `initdb` and `pg_ctl` on
the path, and are skipped without them); they never touch the database above.
