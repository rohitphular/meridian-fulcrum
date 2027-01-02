# Ledger — owner's runbook

What to type and what to expect. For one person with a terminal who did not write the
code. Every command is run from the repository root unless it says otherwise. The long
explanations are in [`README.md`](README.md) and the deploy notes in
[`cicd/README.md`](cicd/README.md); this page links to them instead of repeating them.

There is **one environment, prod**: one sheet, one Apps Script deployment, one Postgres
database. The page on this computer and the page on the phone use the same real data.

## 1. What runs where

| Part | Where it runs | Where it is set |
|---|---|---|
| The page (`app/`, `_shared/`) | GitHub Pages, from `main`: `https://rohitphular.github.io/meridian-fulcrum/codebase/ledger/app/`. Locally: `make ledger-start` → http://localhost:8001/codebase/ledger/app/ | `SCRIPT_URL` in `app/config.js` names the backend |
| The backend (`api/*.gs`) | One Google Apps Script project, one deployment (`/exec` address) | `script_id`, `deployment_id`, `script_url` in `cicd/envs.json` (not secrets) |
| The sheet | One Google Sheet; the backend is bound to it | `spreadsheet_id` in `cicd/envs.json` |
| The local job (`jobs/`) and Postgres | This computer only. `make ledger-serve` listens on `http://127.0.0.1:8003`; `make ledger-sync` runs once | Secrets in `infrastructure/.env.prod`; ids from `cicd/envs.json` (`jobs/cicd/start-up.sh`) |
| CI | GitHub Actions, `.github/workflows/ledger-tests.yml`, on every push or pull request that touches `codebase/ledger/**` or the `Makefile` | Nothing to set, except the secret `COMMON_LIBS_DEPLOY_KEY` for the Python job (skipped without it) |

## 2. First-time setup

Needed only if the sheet, the Apps Script project or the database is made again. The
project, deployment and sheet already exist.

1. **Sheet, project, first deployment.** Follow *First-time setup* in
   [`cicd/README.md`](cicd/README.md#first-time-setup) (steps 1 to 8: `clasp login`,
   first `clasp push`, run `authorize` in the editor, fill `cicd/envs.json` and
   `SCRIPT_URL` in `app/config.js`). Expect `<script_url>?action=ping` to answer
   `"ok":true`.
2. **Script Properties** (Apps Script editor → Project Settings → Script Properties).
   These are every property the backend reads:

   | Name | For | Needed | How to make it |
   |---|---|---|---|
   | `MERIDIAN_FULCRUM_PIN` | The PIN at sign-in. The old name `PIN_SECRET` is still read if this one is empty | Required | Choose it |
   | `MERIDIAN_FULCRUM_SECRET` | The authenticator secret (Base32). The old name `TOTP_SECRET` is still read | Required once `TOTP_ENABLED` is `true` | `python3 -c "import base64, os; print(base64.b32encode(os.urandom(20)).decode())"` (from `security/AUTH-PIN-TOTP.md`), then add the same text to your authenticator app |
   | `TOTP_ENABLED` | `true` makes the 6-digit code required. Anything else: the PIN alone unlocks | Set it to `true` | Type `true` |
   | `LEDGER_JOB_SECRET` | Proves a request comes from the local job (rates, checkpoints, prune, reports, reset, restore). 24 characters or more, or it is refused | Required for a full sync | `openssl rand -hex 32`; the same text goes in `infrastructure/.env.prod` |
   | `LEDGER_DEV_KEY` | Read-only developer key for `make ledger-dev-read`. 32 characters or more | Optional | `make ledger-dev-key` (section 5) |
   | `LEDGER_RESET_ALLOWED` | `yes` arms one reset; the backend removes it afterwards | Only for a reset | Type `yes` (section 6) |
   | `LEDGER_RESTORE_ALLOWED` | `yes` arms one restore; the backend removes it after a success | Only for a restore | Type `yes` (section 6) |
   | `DATA_VERSION`, `RATES_TRIGGER_INSTALLED`, `LEDGER_LAST_RESET` | Written by the backend itself | Never set by hand | — |

3. **The job's environment file**, `infrastructure/.env.prod` (never committed, never
   printed). Names only: `LEDGER_DB_HOST`, `LEDGER_DB_PORT`, `LEDGER_DB_USER`,
   `LEDGER_DB_PASSWORD`, `LEDGER_DB_NAME`, `LEDGER_SERVICE_ACCOUNT_FILE` (path to the
   Google service-account key that can read the sheet as a Viewer), `LEDGER_JOB_SECRET`,
   `MERIDIAN_LOG_ROOT`, and for a run from the terminal `MERIDIAN_FULCRUM_PIN` and
   `MERIDIAN_FULCRUM_SECRET`. `start-up.sh` stops and names the first one that is
   missing; it never shows a value. `LEDGER_SPREADSHEET_ID` and `LEDGER_SCRIPT_URL` are
   not in the file: they come from `cicd/envs.json`.
4. **The database.** Create an empty database whose name is `LEDGER_DB_NAME` (the
   deploy notes give `createdb ledger` as an example) and share the sheet with the
   service account's email as a Viewer. See *First sync* in
   [`cicd/README.md`](cicd/README.md#first-sync).
5. **Name a version of the sheet first**: File → Version history → Name current
   version. The first sync removes rows from the sheet (step 6).
6. **First sync.** `make ledger-start`, then `make ledger-serve` in a second terminal;
   open http://localhost:8001/codebase/ledger/app/ , unlock, Settings → **Sync now**.
   (Or `make ledger-sync`.) The start applies every migration that has not been
   applied, `0001` through `0011` today (tracked in the table
   `schema_migrations_ledger`), then runs Pull, Verify, Rates, Checkpoint, Prune,
   Reports. Expect every step to say done. What the first sync changes in the sheet:
   *What the first real sync changes in the sheet* in
   [`cicd/README.md`](cicd/README.md#what-the-first-real-sync-changes-in-the-sheet).
7. **Turn on the sign-in code.** Set `MERIDIAN_FULCRUM_SECRET` and `TOTP_ENABLED` =
   `true` (table above). Expect Settings → Ledger (the version's row) → *Authenticator code* to read
   *Required at sign-in*; until then it reads *Off*.
8. **Daily rates.** Settings → **Fetch today's rates** (expect *Today's rates are in.*).
   For the daily trigger: in the Apps Script editor run the function `authorize` and
   approve, then Settings → **Update rates every day** on (expect *The rates are updated every day.*). If it answers that the project is not yet allowed to create its daily trigger, `authorize` was not approved
   after the last deploy. The editor's Triggers page should show one daily trigger for
   `dailyRates`.
9. **Reminders by email** (optional, off). In `api/appsscript.json` add to `oauthScopes`:
   `https://www.googleapis.com/auth/script.send_mail`,
   `https://www.googleapis.com/auth/userinfo.email` and
   `https://www.googleapis.com/auth/script.scriptapp`. In `api/reminders-core.gs` set
   `REMINDERS_ALLOWED` to `true`. Push the code, and **before** deploying it run the
   function `authorize` in the Apps Script editor and choose Allow: a deployment that
   asks for a permission nobody has given stops the whole app. Then deploy, and
   Settings → **Email reminders** on.
10. **Going live** (clearing test data, the acceptance pass):
   [README → Going live](README.md#going-live).

### Loading your data the first time

Everything can be typed in through the forms. To load it from files instead, use
Settings → **Import from CSV** (README → *Import from CSV*). Try it first with the
made-up files in [`tests/support/import/`](tests/support/import/README.md) on
`make ledger-stand-in SEED=empty`, which touches nothing real.

- [ ] **Rates first.** Settings → Fetch today's rates, so a second currency can be shown.
- [ ] **1. Accounts.** Download the accounts template, fill one row per account: name,
      type, currency, the day you start from (*Tracking from*) and what it held that day
      (a debt is negative). Preview, read every refused row's reason, Import. Expect
      Accounts to show each balance as you typed it.
- [ ] **2. Payees** (optional). One row per payee; only the name is needed.
- [ ] **3. Recurring** (optional). Pay, rent, bills, repayments. Each names its account.
- [ ] **4. Transactions.** Either one file for all accounts (each row names its account
      and category; a transfer is one row), or each bank's own statement into its account
      with **Bank statement, into one account**. Nothing dated before an account's
      *Tracking from* day is accepted: move that day back on Accounts if you need to.
- [ ] **Check.** Accounts: every balance equals the bank's. Reconcile each account
      against its statement (Accounts → the account → Reconcile).

A file can be imported again after a correction: what is already there is left out.
Each file holds at most 500 rows and 1 MB; split a longer one, for example by month.

## 3. Everyday

**Release a change**

1. Raise the version in three places to the same number: `APP_VERSION` in
   `api/app-config.gs`, `LEDGER_VERSION` in `app/index.html`, `VERSION` in `app/sw.js`.
   Several tests pin the number: `grep -rnF -e '0\.38' -e "'0.38'" codebase/ledger/tests`
   lists them (put the current number in place of 0.38).
2. `make ledger-test`, `make ledger-e2e`, `make ledger-jobs-test`. All three must pass.
3. Backend: `make ledger-deploy DESC="ledger: what changed"`. Expect `Pushing to GAS
   draft (prod)...`, `Deploying new version on prod...`, `✓ Done.` and
   `api/.clasp.json restored to placeholder.` The address does not change. It never
   touches git.
4. Page: commit and push `main`. GitHub Pages serves it within a few minutes.
5. CI then runs `make ledger-test` (job *App and backend*), `make ledger-e2e` (job
   *End to end*, which fails if Chrome is missing or a test is skipped) and, once the
   deploy key is set, the job's lint and tests.
6. Confirm what is live: open `<script_url>?action=ping` (the address is `script_url`
   in `cicd/envs.json`) and read `version`; in the app, Settings → About →
   *Version*. An app left open shows *A new version of Ledger is ready.* with **Reload**.

Deploy the backend before pushing the page when the page needs a new action; either
order is safe otherwise.

**A sync and a backup every night.** `make ledger-nightly-on`, once; `make
ledger-nightly-status` says whether it is on and how the last one ended. `make ledger-backup-check`
proves that the latest backup can be put back; `make ledger-backup` makes one now, before anything risky.
Putting one back:
[README → Every night, by itself](README.md#every-night-by-itself-081).

**Run a sync.** Page opened locally with `make ledger-serve` running: Settings →
**Sync now**. Or `make ledger-sync` (signs in with the PIN and secret from the
environment file). Expect six steps, each done. Logs: `<MERIDIAN_LOG_ROOT>/ledger-jobs/`.

**Look at a change without real data.** `make ledger-stand-in` →
http://127.0.0.1:8002/codebase/ledger/app/ (`PORT=9000` for another port). Invented
data, the real `.gs` files, nothing real behind it; PIN `1234`, code `123456` work only
there. Ctrl-C stops it; every start is a fresh sheet.
[README → The stand-in](README.md#the-stand-in).

**Read from the real backend without signing in.**
`make ledger-dev-read READ=view_home PARAMS='month=2026-12'` prints the backend's JSON
answer. `READ` is any read action; the key reaches no action that writes. Needs the
developer key (section 5). `make ledger-logs` opens the Apps Script executions page.
Since 0.47 the answer ends with `timings`: the total, the spreadsheet's share, and
milliseconds and calls per phase (each tab by name). Run it twice to see a slow screen's
cost after a change and its cost when kept.
[README → Speed](README.md#speed-what-is-kept-and-when-it-is-forgotten-047).

## 4. Checks

| Command | Covers | Time |
|---|---|---|
| `make ledger-test` | The page's modules and the real `.gs` files on a stand-in for Apps Script: every action, every rule, and the source-text rules (escaping, one place for the network, every module listed, the versions equal). No network, no sheet, no browser | seconds |
| `make ledger-e2e` | The real page in headless Chrome against the stand-in: every screen at phone and desktop size, add/edit/delete, bulk, export, import, a tap during a redraw, reconcile, goals, offline and the outbox, lock, the version banner, the keyboard. Skipped with a notice if no Chrome is installed (`CHROME_BIN=/path/to/chrome` to choose one) | about 10 s |
| `make ledger-jobs-test` | The Python job: unit tests, and integration tests on a PostgreSQL it starts in a temporary folder (needs `initdb` and `pg_ctl` on the path; skipped without). Never the real database | about a minute |

**A failing end-to-end test**

1. Read the line it prints: it names a `.png` (the screen when it failed) and a `.log`
   (the error, the page's console, every backend call) under
   `codebase/ledger/tests/e2e/artifacts/` (git-ignored; CI uploads the folder as
   `ledger-e2e-artifacts`).
2. Run that file alone: `make ledger-e2e FILES=offline` (any word in the file's name),
   or `node codebase/ledger/tests/e2e/offline.e2e.cjs` for the full report.
3. See every step: `LEDGER_E2E_TRACE=1 make ledger-e2e FILES=offline`.
4. Look at the same screen yourself: `make ledger-stand-in`.

What the end-to-end tests do not cover is listed in
[README → End-to-end tests](README.md#end-to-end-tests).

## 5. Keys and secrets

| Secret | Lives in | To rotate |
|---|---|---|
| PIN | Script Property `MERIDIAN_FULCRUM_PIN` (or the old `PIN_SECRET`); `infrastructure/.env.prod` for terminal runs | Change the property (if only the old name exists, change that one or add the new name: the new name wins). Put the same value in the environment file. Sessions already open last up to 6 hours: press **Lock now** in Settings on each device |
| Authenticator secret | Script Property `MERIDIAN_FULCRUM_SECRET` (or the old `TOTP_SECRET`); the authenticator app; `infrastructure/.env.prod` | Make a new Base32 secret (section 2), set the property, replace the entry in the authenticator app, update the environment file |
| Job secret | Script Property `LEDGER_JOB_SECRET` and `infrastructure/.env.prod` (same text) | `openssl rand -hex 32`, set both, restart `make ledger-serve`. Until both match, Pull and Verify run and the later steps are refused |
| Developer key | Script Property `LEDGER_DEV_KEY` and the file `codebase/ledger/.dev-key` (git-ignored, mode 600) | Delete the file, `make ledger-dev-key`, then `pbcopy < codebase/ledger/.dev-key` and paste it into the property. The script never prints the key; do not print it either |
| Google service-account key | The file `LEDGER_SERVICE_ACCOUNT_FILE` points at | In Google Cloud: make a new key for the service account, replace the file, delete the old key |
| clasp sign-in | `.clasprc.json` (made by `clasp login`) | `clasp login` again |

- **Switch the developer key off:** delete the Script Property `LEDGER_DEV_KEY`.
  `make ledger-dev-read` then answers that the key is off and why.
- A wrong developer key counts as a wrong sign-in: three from one address lock that
  address (section 6).
- **Safe to commit:** `cicd/envs.json` (ids and the `/exec` address are public parts of
  an address), `app/config.js`, `api/.clasp.json` with its placeholder
  (`${SCRIPT_ID_PLACEHOLDER}`; `deploy.sh` puts it back on exit).
- **Never commit:** `infrastructure/.env.*`, `codebase/ledger/.dev-key`,
  `.clasprc.json`, a service-account key file, a PIN or secret in any file. The first
  three are in `.gitignore`. No secret is ever written to a log.

## 6. When something goes wrong

**Locked out.** Two separate guards ([`cicd/README.md`](cicd/README.md#if-sign-in-is-paused-or-locked)):

1. *Locked after 3 wrong attempts*: three failures in a row from one address lock that
   address until you clear it. Open the sheet, tab `audit_access`, find the row with
   your address in `ip`, set `is_locked` to `FALSE` (or delete the row). Sign in again.
2. *Too many wrong attempts*: five failures within 15 minutes, from anywhere, pause
   sign-in for everyone. Nothing to clear: it ends 15 minutes after the last failure
   that counted.
3. An offline phone cannot sign in at all: the lock screen says it needs a connection.

**"A new version of Ledger is ready" will not go away.** Press **Reload** on the banner. The page
loads itself again at most once per version, so if the banner returns: close every tab
of the app and open it again (an installed app: close and reopen it). If it still
shows, GitHub Pages has not finished publishing or the push did not happen: check the
commit is on `main`, wait ten minutes, and confirm the three version numbers are equal
(`make ledger-test` fails if they are not).

**A screen fails** (*The server sent an answer the app could not read*, with **Try again** and **Reload**).

1. Press **Try again**, then **Reload**.
2. Settings → **App problems** lists the latest five reports of the last 7 days; the
   sheet's `client_errors` tab holds the newest 500 with the section, the request, the
   app version and a short stack. Reports never hold an amount, a name or a token.
3. `make ledger-logs` shows the backend's side. Reproduce on `make ledger-stand-in`
   before changing anything. **Clear** in App problems empties the list.

**The bell says "In the sheet, row N of the … tab …".** Since 0.51 the app names a row
it cannot count as it stands: an amount, a share, an opening balance or a rate that is
not a number; a date it cannot read; an account, category, currency or type that is not
in the sheet; an id that is missing or there twice. Such a row only comes from a cell
changed by hand. Until it is put right the row is left out or miscounted exactly as the
sentence says, so the figures are off by that row. Open the sheet, go to the tab and
row named (row 1 is the header), correct the cell, and open Home again: the item goes.
Five rows are named at a time and the rest are counted. If you cannot tell what the
cell held, File → Version history shows it. Nothing is repaired for you.

**"The header row of the … tab has been changed".** A column name in row 1 was renamed
or removed. Nothing was read or written. Put the name the sentence gives back in row 1
of that tab (Version history shows where it was) and try again. Since 0.51 this also
covers `occurred_at`, `from_amount` and `to_amount` on `transactions` and
`currency_code` on `accounts`.

**"The server did not answer, so the app cannot tell whether this was saved."** A change
went out and no readable answer came back. It may have been saved. Look for it (the
list is loaded again for you) before doing it a second time. A new transaction never
needs this: it waits in the outbox and cannot be saved twice.

**The app opens but forgets the theme, the screen and the session on reload.** The
browser is blocking site data for the app's address (a private window, or a setting).
The app still works; the outbox cannot keep a transaction, so the form keeps it and
says so. Allow site data for the address to get them back.

**"Your session ended" straight after signing in.** Before 0.51 this happened on a
device whose clock was hours ahead. It should not now; if it does, check the device's
date and time, and `make ledger-logs` for the sign-in.

**Import says "That file is not plain text".** The file is a spreadsheet, a PDF, or
text in an encoding the app could not read. Download it from the bank as CSV, or in
the spreadsheet program choose Save as → CSV (UTF-8), then choose that file.

**The sheet is damaged or lost.**

1. First choice: Google's own File → Version history → restore a version.
2. Otherwise fill an empty sheet from Postgres. Empty every tab except `audit_access`
   under its header row (or use a new sheet set up as in section 2; do not press *Set
   up the lists*). Add the Script Property `LEDGER_RESTORE_ALLOWED` = `yes`. Then:

       LEDGER_RESTORE=yes make ledger-restore CONFIRM='RESTORE LEDGER SHEET'

3. Expect the rows written per tab, then a comparison of every balance. Then
   `make ledger-sync`: Pull should say *Nothing new to copy* and Verify should pass.
4. It is refused, with nothing written, unless the switch, the exact words, the Script
   Property and empty tabs are all there. It only reads Postgres. Stopped part-way, run
   the same command again. What comes back and what does not:
   [README → Restoring the sheet from Postgres](README.md#restoring-the-sheet-from-postgres).
5. **This has never been run against the real sheet**, only in the automated tests.

**Starting over (reset).** Clears every data tab and every Ledger table; cannot be
undone except from a named version of the sheet. Name a version, add the Script Property
`LEDGER_RESET_ALLOWED` = `yes`, then:

    cd codebase/ledger/jobs
    LEDGER_RESET=yes make reset CONFIRM='CLEAR ALL LEDGER DATA'

It keeps `exchange_rates`, `settings`, `audit_access` and `client_errors`, and puts the
five lists back to the seed. If it ends with *could not be reached*, run the same
command again without arming anything. Details:
[README → Going live](README.md#going-live), step 6. **Not yet run on the real sheet.**

**A sync fails midway.** Safe to run again: read the step the Sync card stopped at, fix
what it names, press **Sync now**. What the code guarantees: a failed step stops the
run; Pull, Verify, Rates and Reports change nothing a second run does not put right;
Checkpoint replaces every checkpoint row in one write and is refused if any balance
would change; Prune is the only step that removes anything, only from the sheet, only
after Pull and Verify passed in the same run, and only rows that are identical in
Postgres. Nothing is ever deleted from Postgres. To stop all pruning: delete the Script
Property `LEDGER_JOB_SECRET`. [README → A sync failed halfway](README.md#a-sync-failed-halfway).

**Rates are missing for a day.** The header shows *rates as of …* and Settings marks the
date red once the latest rates are more than two days old; figures use the last known
rate meanwhile. Settings → **Fetch today's rates** adds today. Earlier days are filled
by a sync (the Rates step). Since 0.47 dates that no rate reaches at all (a statement
imported from before the first rate) are fetched by the server itself: after every
import, with the daily fetch, and by that same button, which says how many days it
added and how many are still missing (`make ledger-logs`: `backfillRates_: …`). If the daily fetch has stopped, check the editor's Triggers
page for one `dailyRates` trigger and `make ledger-logs` for `dailyRates: error=…`.

**A screen shows something other than the sheet.** Since 0.47 the server keeps what it
read and what it answered until a change is saved through the app. A cell typed by
hand is noticed (`onEdit`) and the tab is read again. Not noticed: rows deleted,
inserted or sorted by hand, a tab renamed or restored from version history, a paste
by a script, the spreadsheet's timezone changed. After any of those, run the function
`forgetCache` in the Apps Script editor. Nothing kept outlives six hours. The two
Script Properties behind it, `LEDGER_TAB_VERSIONS` and `LEDGER_WRITING`, are the
app's own: leave them; deleting them is harmless and forgets everything.

**The outbox has an item that will not send.** Tap the pill in the header (*N waiting
to send*). Each entry shows the server's sentence if it was refused, with **Send now**
and **Discard** (asks first). A refused entry never blocks the others. Sending twice is
safe: each entry carries its own request id and the server saves an id once. Since
0.51 an entry the server has not refused is tried again by itself while the app is
open, online and unlocked (after 15 seconds, then less often, up to every 5 minutes),
so one that waits for long means the server is not answering: see the next entry.
While it waits, the Transactions list can show it twice (the waiting entry, and the
row the server saved when only the answer was lost); it becomes one when it is sent.
Do not delete the saved row to tidy up: discard the waiting entry instead, or wait.
Last resort: remove `lg_outbox` from the site's local storage in the browser.

**Apps Script is slow, busy or out of quota.**

1. *Another change is being saved. Try again in a moment.*: a write waited 10 seconds
   for another write to finish. Try again.
2. *The server took too long to answer.*: the page gives up after 30 seconds on a read
   and 60 on a write. A new transaction goes to the outbox; for any other change the
   app says so and loads the data again: look whether it was saved before repeating it.
3. Google's daily quotas and its limit on how long one execution may run are Google's,
   not the app's: the code has no special handling beyond the two above. `make
   ledger-logs` shows failed or timed-out executions. A restore or reset that timed out
   is run again as described above.

## 7. Limits worth knowing

- **The sheet holds the current month and the three before it.** Older months live in
  Postgres only and are read-only, reachable from the month picker only with the page
  opened locally and `make ledger-serve` running. Nothing moves until a sync runs.
- **Import:** one CSV of at most 500 rows, 60 columns and 1,000,000 characters at a time
  (a bank statement into one account; or a file of accounts, payees, recurring
  transactions, or transactions of several accounts). **Export:** at most 5,000 rows. **Bulk change:** at most 200 transactions at
  once. **Transactions list:** the newest 250 of a month's matches; narrow the search to
  see the rest.
- **A session lasts 6 hours.** App problems keeps 500 rows.
- **Reminders are in the app only:** the *Needs attention* card, the bell and the badge
  on an installed app's icon. No push notification, no email (settled in 0.38: either
  needs a new permission scope).
- **A currency switched on later has no earlier rates.** A transaction dated before
  its first rate is shown, left out of the totals, and the screen names the currency.
  Since 0.47 the server fetches earlier days for it after an import, with the daily
  fetch and on Settings → Fetch today's rates: whole days the sheet has no rate for,
  from a week before the transaction, at most 800 days a run. It never adds a currency
  to a day that already has rates. To count a transaction it could not cover, add that
  currency's rate for an earlier day to `exchange_rates` by hand (units per gram of gold, like the other
  rows, with its own `id` and an `updated_at`: `cicd/README.md`, *Editing a row by hand*).
- **A transaction counts in full** whatever share of the account is yours; the share
  is for balances, net worth and Total owed.
- **On a phone, Transactions shows Select alone**; Import and Export are for a computer.
- **A deleted transaction cannot be brought back** in the app (0.74). Only a version of
  the sheet named beforehand has it.
- **All-time figures and Insights' older months are as of the last sync.**
- **Only Chrome is driven by the end-to-end tests.** Safari, Firefox and installing to a
  home screen are checked by hand.
- **Never run against real data yet** (from `specification/progress.md`, *Waiting on the
  user*, and the README): the first real sync (the database and service account are
  still to be created) and with it Checkpoint, Prune and Reports on the real sheet; the
  restore; the reset; the daily rates trigger's approval; `TOTP_ENABLED` (today the PIN
  alone unlocks); the manual checks of tasks 04 to 18 with real accounts.

## 8. Where things are in the code

| Folder | What is in it |
|---|---|
| `api/` | The backend, one global scope. `app-*.gs` are shared (router, config, auth, money, row helpers). Each area is `<area>-<role>.gs`: `-schema` (columns and lists), `-validation` (checks, no writes), `-core` (the tab, its figures and its changes), `-view` (a screen's payload, reads only). Also `transactions-form.gs` (the add form's lists), `transactions-bulk.gs`, `import-parse.gs` and `import-rows.gs`, `import-types.gs`, `import-table.gs` and `import-table-rows.gs` (files of named columns), `insights-cards.gs`, `lookups-seed.gs` |
| `app/` | The page. `index.html` (the version and the list of modules), `main.js`, `sw.js` (offline shell), `core/` (the only network code `api.js`, state, navigation, painting, the outbox), `sections/` (one file per screen, listed in `sections.js` and `forms.js`; a big screen has helper files beside it: `add-draft.js`, `add-payee.js`, `add-form.js`, `transactions-selection.js`, `transactions-rows.js`, `settings-sync.js`, `settings-beneficiaries.js`, `import-table.js`), `style/ledger.css` |
| `_shared/` | Browser helpers used by every Forge app: sign-in screen, components, icons, tokens |
| `jobs/` | The Python job: `sync/` (one file per step, plus reset and restore), `sheets/`, `database/`, `migrations/` (never edit one that has shipped; add the next number), `reports/`, `views/`, `api/` (the local API), `cicd/start-up.sh` |
| `tests/` | `*-backend.cjs` and `*-frontend.cjs` (`make ledger-test`), `e2e/` (`make ledger-e2e`), `support/` (the Apps Script stand-in, the stand-in server and its seed, `section-source.cjs` for a section split over several files) |
| `tests/support/import/` | Made-up CSV files to try Import with, and what each should show |
| `cicd/` | `deploy.sh`, `logs.sh`, `dev-key.sh`, `dev-read.sh`, `envs.json`, the icon and seed scripts |

Rules a change must keep (the tests enforce most of them):

- **The browser only draws.** Lists, labels, rules, totals and formatted money come from
  the server. No enum value is written in a section.
- **Backend:** validate everything before any write; reach a tab only through
  `getOrCreateSheet`; every answer is `{ ok: true, … }` or `{ ok: false, error:
  'snake_case' }`, and every new error code gets a sentence in `errorMessage_`;
  `checkLocked` before `checkPin`; no file uses another file's functions at load time.
- **Frontend:** `esc()` around every value put into `innerHTML`; `el()`, never
  `getElementById`; set `innerHTML` first, attach events after; after a save dispatch
  `lg:reload`, never call a loader; the network only through `core/api.js`; a new module
  goes in `LEDGER_MODULES` in `app/index.html`.
- **Logging:** never a PIN, token, session or personal amount.
- A file that passes about 500 lines is split along a real seam, as a pure move.

The standards are in `building-standards/documents/standards/`
([README → Standards](README.md#standards)); what the product must do is in
`specification/tasks/`, and what was built and decided is in `specification/progress.md`.
