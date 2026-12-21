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
