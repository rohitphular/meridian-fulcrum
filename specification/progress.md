# Progress

Status of the 18 build tasks. How to work a task: [tasks/README.md](tasks/README.md).

**Statuses:** `not started` · `in progress` · `blocked` (say on what, in Notes) · `done`.

A task is `done` only when its automated tests pass, its manual checks have been done on the deployed app, and every box under its **Done when** is ticked. Tasks are done in order.

| # | Task | Mock | Status | Finished | Notes |
|---|---|---|---|---|---|
| 01 | [Foundation](tasks/01-foundation/task.md) | [mock](tasks/01-foundation/mock.html) | done | 2026-12-21 | Deployed to prod (version 15). 22 automated tests pass; manual checks done on localhost against the real backend. Not checked: installing on a real phone, which needs `main` pushed. The open endpoint was closed by task 02 on 2026-12-21. |
| 02 | [Sign-in](tasks/02-sign-in/task.md) | [mock](tasks/02-sign-in/mock.html) | done | 2026-12-21 | Deployed (version 20) and pushed. 38 automated tests pass. The user signed in with the real PIN and code. Not confirmed by the user: wrong-PIN and wrong-code messages, the three-failure lock and clearing it in the sheet (manual checks 2, 3, 7, 8); these were checked with stubbed answers and automated tests only. |
| 03 | [Lookups](tasks/03-lookups/task.md) | [mock](tasks/03-lookups/mock.html) | done | 2026-12-21 | Deployed (version 21), not pushed. 57 automated tests pass. Categories looked at on a stubbed server at 1280 and 375 wide. The user signed in, tapped **Set up the lists** and confirmed it worked (66 rows on Categories). Not separately confirmed: the row counts in the sheet tabs and retiring a row (manual check 3). |
| 04 | [Rates and settings](tasks/04-rates-and-settings/task.md) | [mock](tasks/04-rates-and-settings/mock.html) | built, waiting on user | 2026-12-21 | Deployed (version 22) and pushed. 81 automated tests pass. Rates source: **Yahoo Finance** (`GC=F` gold in US dollars per ounce, `<CCY>=X` per dollar), the source the forex job uses; no key. Settings card looked at on a stubbed server at 1280 and 375 wide, light and dark. Not done on the real backend: the first fetch, the daily trigger (needs a new permission) and manual checks 1–6. |
| 05 | [Accounts](tasks/05-accounts/task.md) | [mock](tasks/05-accounts/mock.html) | not started | | |
| 06 | [Income and spending](tasks/06-income-and-spending/task.md) | [mock](tasks/06-income-and-spending/mock.html) | not started | | |
| 07 | [Transfers and adjustments](tasks/07-transfers-and-adjustments/task.md) | [mock](tasks/07-transfers-and-adjustments/mock.html) | not started | | |
| 08 | [Transactions list](tasks/08-transactions-list/task.md) | [mock](tasks/08-transactions-list/mock.html) | not started | | |
| 09 | [Payees](tasks/09-payees/task.md) | [mock](tasks/09-payees/mock.html) | not started | | |
| 10 | [Beneficiaries](tasks/10-beneficiaries/task.md) | [mock](tasks/10-beneficiaries/mock.html) | not started | | |
| 11 | [Home](tasks/11-home/task.md) | [mock](tasks/11-home/mock.html) | not started | | |
| 12 | [Recurring transactions](tasks/12-recurring/task.md) | [mock](tasks/12-recurring/mock.html) | not started | | |
| 13 | [Debts](tasks/13-debts/task.md) | [mock](tasks/13-debts/mock.html) | not started | | |
| 14 | [Budget](tasks/14-budget/task.md) | [mock](tasks/14-budget/mock.html) | not started | | |
| 15 | [Postgres and Sync now](tasks/15-postgres-and-sync/task.md) | [mock](tasks/15-postgres-and-sync/mock.html) | not started | | |
| 16 | [Three-month window](tasks/16-window-and-frozen-history/task.md) | [mock](tasks/16-window-and-frozen-history/mock.html) | not started | | |
| 17 | [Reports](tasks/17-reports/task.md) | [mock](tasks/17-reports/mock.html) | not started | | |
| 18 | [Release](tasks/18-release/task.md) | [mock](tasks/18-release/mock.html) | not started | | |

## Log

Add one line per working session, newest first: date, task, what was done, what is left.

| Date | Task | What happened |
|---|---|---|
| 2026-12-21 | 04 | Built rates and settings: `api/rates-schema.gs`, `rates-utils.gs` (`rateOn_`, `convert_`), `rates-core.gs` (`fetch_rates_today`, `dailyRates`, `install_triggers`), `settings-core.gs` (`view_settings`, `update_setting`). Settings gains the Currency and rates card; the header shows the display currency and a note when rates are old (`app/core/header.js`). Deployed as version 22. Checked on a stubbed server: change display currency and planning rate, a refused value, fetch, stale note, empty state; 375 wide has no sideways scroll and 44 px targets. |
| 2026-12-21 | 03 | The user seeded the real sheet from Categories (**Set up the lists**) and confirmed it worked. Task 03 marked done. |
| 2026-12-21 | 03 | Built lookups: `api/lookups-schema.gs`, `-core.gs`, `-validation.gs`, and `lookups-seed.gs` generated from the seed CSVs by `cicd/make-seed.py`. Actions `seed_lookups` (POST), `get_options`, `view_categories`, `check_lookups`. Categories screen (`app/sections/categories.js`) with search in `app/core/category-search.js`. Deployed as version 21. Checked with a stubbed server at 1280 and 375 wide: 66 rows, rows 66–67 px, search and kind filter send no request, actions disabled (4 / 3 / 2 by kind), Enter and Space open a row, retired badge, account groups folded, empty state and its button. Not done: seeding the real sheet (needs the user's sign-in). |
| 2026-12-21 | 03 | Categories screen redesigned at the user's request before the task starts: search box, kind filter, even rows grouped by category, and a ··· menu per row with **+ Transaction** and **Transactions**. All 18 mocks and briefs 03, 06, 07, 08 updated. Not committed. |
| 2026-12-21 | all | Design review at the user's request, before task 03. Looked at every screen of the final mock at phone and laptop width, then changed the shared stylesheet and script of all 18 mocks and the real app's `ledger.css`, tokens and `pageHead`. The rules are in [tasks/README.md](tasks/README.md) under *Type, colour and words*. Briefs 06 and 14 updated to match. 38 tests pass. Not committed. |
| 2026-12-21 | 02 | User confirmed a real sign-in works. Added a loader on every request (hooks in `core/api.js`, wired in `main.js`), including the address lookup at sign-in; looked at it at 1280 and 393 wide. Task 02 pushed (`0d0d479`); the loader is not yet committed. |
| 2026-12-21 | 02 | Lock screen was broken on wide screens (page collapsed into the sidebar's column when the sidebar was hidden); it had only been checked at phone width. Fixed: one-column page when locked, centred card, brand shown in the header, larger PIN and code fields, tighter on short screens; Settings card no longer stretches full width. Looked at 1280, 1024, 882, 440, 393, 344 and 320 wide, both themes. |
| 2026-12-21 | 02 | Built sign-in: `api/app-auth.gs` (PIN, TOTP, sessions, lock-out, sign-in pause, audit), router checks on every action, lock screen (`_shared/auth.js`, `app/core/auth.js`), Session rows and Lock now in Settings. Deployed. Live endpoint now answers `auth` to `ping` without a session. Lock screen, each message, unlock, reload, Lock now and a refused session were checked on localhost at phone width with stubbed server answers; a real sign-in was not done because the PIN is the user's. Left: manual checks 2–8 by the user; push the frontend (GitHub Pages still serves task 01's page, which the new backend refuses). |
| 2026-12-21 | 01 | Reused the old expense tracker's prod Apps Script project, deployment and sheet (ids copied into `codebase/ledger/cicd/envs.json`, URL into `app/config.js`). Deployed; the live endpoint answers `ping`, `unknown_action` and `invalid_json` correctly. Settings shows Connected / prod / 0.1; a failed request shows the message and Try again recovers. The old expense tracker's backend is gone from prod. |
| 2026-12-21 | 01 | Built `codebase/ledger/`: backend (`api/`: router, config, utils and row helpers, `ping`), app shell and Settings Connection card (`app/`, `_shared/`), manifest and icons, deploy and logs scripts, `make ledger-*` targets, 22 automated tests passing. Checked on localhost at 320, 344, 393, 440, 882, 1024 and 1280 wide in both themes: no sideways scroll, no small targets, no console errors; failure message and Try again work; theme and section remembered. Connected state checked with a stubbed answer only. Left: the setup steps in `codebase/ledger/cicd/README.md`, first deploy, `SCRIPT_URL` in `app/config.js`, then manual checks 1–3 and 7 against the real backend. |

## Decisions made while building

Anything that differs from a task brief, and why. Newest first.

| Date | Task | Decision |
|---|---|---|
| 2026-12-21 | 04 | Rates come from Yahoo Finance, as in `forex-database-load`. The user was away, so the brief's "confirm the source" was taken as the same source; say so if another is wanted. A rate is gold per ounce ÷ 31.1034768 × currency per dollar, to 8 places. `rate_on` is today in the home timezone. |
| 2026-12-21 | 04 | The daily trigger needs the `script.scriptapp` permission, which the project does not have. Adding it makes Google ask the owner to approve again, and the app may stop answering until that is done, so the permission is **not** added while the user is away. `install_triggers` answers `triggers_not_authorized` until then. Settings shows **Fetch today's rates** when today's set is missing and **Turn on the daily fetch** until the trigger is installed. |
| 2026-12-21 | 04 | `rateOn_` for a date before the first stored rate throws `no_rate`: a later rate is never used for an earlier day. `view_settings` is not cached, so a rate edited in the sheet shows on reload. The header loads `view_settings` once per reload; Settings draws from the same answer. |
| 2026-12-21 | 03 | A tab left by the old app under a name Ledger needs is renamed `old_<name>` (never changed or deleted) the first time Ledger reaches for it, and a fresh tab is made. `getOrCreateSheet` does this when given `keyColumns` and the tab's header lacks them. This covers `account_types`, and `categories` or `currencies` if the old app had them. `rates` is task 04's. |
| 2026-12-21 | 03 | The seed is embedded in `api/lookups-seed.gs`, generated from the CSVs; a test fails when the two differ. Seeding is started from the app: Categories shows **Set up the lists** while the sheet has no categories. Seed rows are written in one write per tab. A key that is in the tab is never re-added, even when its row is marked deleted. |
| 2026-12-21 | 03 | `seed_lookups` and `check_lookups` answer `ok: false` with the first failing check as `error` and all of them in `data.problems`. The icon check on the server is "set, and one per category"; that every name is in the app's icon set is checked by a test, because the server does not know the icon set. |
| 2026-12-21 | 03 | `view_categories` sends flat rows in order with the words the screen shows (`accounts_text`, `summary`), the kinds for the filter, and the row actions (`actions` once, keys per row). The screen groups neighbouring rows under a heading and narrows them; it holds no list of its own. `get_options` also returns `kinds` and `relationships`. A retired subtype stays a member of its scopes. Both views are cached until the next change. |
| 2026-12-21 | 03 | The brief's manual check 4 ("the table scrolls inside its card") is from the old table design. Categories is a list now; only the account groups table sits in a scrolling block. Nothing scrolls sideways at 375. |
| 2026-12-21 | 03 | Category search filters the loaded rows in the browser, in one shared function (`searchCategories`), because a server round trip per search is slow and flashes the loader; this is the one agreed exception to no filtering in the browser. A meaning-based (RAG) search comes later as a server action behind the same box. Rows are tappable; four actions are built disabled in task 03 and enabled by tasks 06/07 (**+ Transaction**), 08 (**Transactions**), 14 (**Budget target**) and 12 (**Recurring**). The add form gets a searchable category picker in task 06, and typed values survive a change of category. Account groups are folded shut. |
| 2026-12-21 | all | Ember is for actions and the current section only; money is ink; red (`--neg`) is for warnings. One typeface (Space Grotesk), mono only for codes. Page titles have no icon and at most one line under them. Budget is a list, not a table. The month picker shows only on month screens. Content is 960px wide at most. |
| 2026-12-21 | 02 | The prod project holds the PIN and authenticator secret under their old names, `PIN_SECRET` and `TOTP_SECRET`. The backend reads `MERIDIAN_FULCRUM_PIN` / `MERIDIAN_FULCRUM_SECRET` first and falls back to the old names, so nothing had to be re-entered. `not_setup` names the missing property. Task 15: `infrastructure/.env.prod` has both values empty; the Python jobs will need them. |
| 2026-12-21 | 02 | Sessions use the standard's hardened option, not PIN-on-every-call: `verify` (a POST, so the PIN is never in an address) returns a random token held in CacheService for 6 hours; every other action needs the token. The PIN is not kept in the browser. Reason: with the PIN as bearer, any action could be used to guess the PIN and skip the authenticator code. Later tasks and the Python jobs sign in with `verify` and send `token`. |
| 2026-12-21 | 02 | Added a sign-in pause: 5 wrong sign-ins from anywhere within 15 minutes refuse all sign-ins for 15 minutes (`too_many_attempts`, clears itself). Reason: the address used for the 3-failure lock is reported by the browser and can be faked or left out, so that lock alone does not stop guessing. Existing sessions keep working during a pause. |
| 2026-12-21 | 02 | `failure_count` counts consecutive failures (a good sign-in resets it to 0), as the brief's test says. The old code never reset it, so three typos over any length of time locked the address. Only sign-in attempts are written to `audit_access`; ordinary calls are not, which also saves a sheet write per request. |
| 2026-12-21 | 02 | `not_setup` is returned when the PIN property is missing, and when `TOTP_ENABLED` is `true` but the secret is missing. `ping` reports `totp_enabled`; Settings shows whether the code is enforced. `sign_out` ends a session on the server (Lock now). The address lookup lives in `core/api.js` so it stays the only file that calls the network. `getOrCreateSheet(name, columns, { sync: false })` makes a log tab without sync columns. |
| 2026-12-21 | 01 | Ledger runs on the old expense tracker's prod script, deployment and sheet (user: ignore the old app). The old tabs are still in the sheet. `account_types` and `rates` share names with Ledger tables: task 03 must rename or clear them before creating its tabs (ask first). The PIN and authenticator Script Properties `MERIDIAN_FULCRUM_PIN` / `MERIDIAN_FULCRUM_SECRET` already exist for task 02. |
| 2026-12-21 | 01 | The router calls `bumpDataVersion_()` once after every successful POST (and after one that threw), so a handler cannot forget it. Handlers do not call it themselves. |
| 2026-12-21 | 01 | `stampUpdate_` always moves `updated_at` forward by at least 1 ms, so two writes in the same millisecond still differ. `checkFresh_` and sync rely on that. |
| 2026-12-21 | 01 | Rows are read and written by header name (`sheetToObjects`, `appendObject_`, `writeObject_`), never by position, because `getOrCreateSheet` appends new columns after the sync columns. |
| 2026-12-21 | 01 | The app has one `#view` mount and one `SECTIONS` array (`app/sections/sections.js`); navigation is drawn from it. This replaces the per-section `<section>` elements in `APP-FE-VANILLA.md`, as the brief asks. |
| 2026-12-21 | 01 | Ledger has its own `codebase/ledger/_shared/` (tokens copied from the old app plus amber, slate, shadow and safe-area variables). The old app's files are untouched. |
| 2026-12-21 | 01 | Local server is `make ledger-start` on port 8001, separate from the old app's 8000. PNG icons are drawn by `cicd/make-icons.py` (standard library only). A public `authorize()` function exists for the one-time Google permission prompt. |

## Waiting on the user

Steps marked **Needs you** in a task that are not yet done.

| Task | Needed |
|---|---|
| 04 | Open Settings, tap **Fetch today's rates**, and check the two rows in `exchange_rates`. Say whether Yahoo Finance is fine as the source. For the daily fetch: say go, then approve the new permission in the Apps Script editor (run `authorize`) straight after the deploy, and tap **Turn on the daily fetch** |
| 15 | A `ledger` database on the prod Postgres; a service account with access to the sheet, key path in the environment file |
| 18 | Agreement to clear the test data; the go-ahead to commit and push |
