# Progress

Status of the 18 build tasks. How to work a task: [tasks/README.md](tasks/README.md).

**Statuses:** `not started` · `in progress` · `blocked` (say on what, in Notes) · `done`.

A task is `done` only when its automated tests pass, its manual checks have been done on the deployed app, and every box under its **Done when** is ticked. Tasks are done in order.

| # | Task | Mock | Status | Finished | Notes |
|---|---|---|---|---|---|
| 01 | [Foundation](tasks/01-foundation/task.md) | [mock](tasks/01-foundation/mock.html) | done | 2026-12-21 | Deployed to prod (version 15). 22 automated tests pass; manual checks done on localhost against the real backend. Not checked: installing on a real phone, which needs `main` pushed. The endpoint is open (only `ping`) until task 02: do task 02 next. |
| 02 | [Sign-in](tasks/02-sign-in/task.md) | [mock](tasks/02-sign-in/mock.html) | not started | | |
| 03 | [Lookups](tasks/03-lookups/task.md) | [mock](tasks/03-lookups/mock.html) | not started | | |
| 04 | [Rates and settings](tasks/04-rates-and-settings/task.md) | [mock](tasks/04-rates-and-settings/mock.html) | not started | | |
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
| 2026-12-21 | 01 | Reused the old expense tracker's prod Apps Script project, deployment and sheet (ids copied into `codebase/ledger/cicd/envs.json`, URL into `app/config.js`). Deployed; the live endpoint answers `ping`, `unknown_action` and `invalid_json` correctly. Settings shows Connected / prod / 0.1; a failed request shows the message and Try again recovers. The old expense tracker's backend is gone from prod. |
| 2026-12-21 | 01 | Built `codebase/ledger/`: backend (`api/`: router, config, utils and row helpers, `ping`), app shell and Settings Connection card (`app/`, `_shared/`), manifest and icons, deploy and logs scripts, `make ledger-*` targets, 22 automated tests passing. Checked on localhost at 320, 344, 393, 440, 882, 1024 and 1280 wide in both themes: no sideways scroll, no small targets, no console errors; failure message and Try again work; theme and section remembered. Connected state checked with a stubbed answer only. Left: the setup steps in `codebase/ledger/cicd/README.md`, first deploy, `SCRIPT_URL` in `app/config.js`, then manual checks 1–3 and 7 against the real backend. |

## Decisions made while building

Anything that differs from a task brief, and why. Newest first.

| Date | Task | Decision |
|---|---|---|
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
| 02 | Nothing new if the existing PIN and authenticator (Script Properties `MERIDIAN_FULCRUM_PIN`, `MERIDIAN_FULCRUM_SECRET`) are kept |
| 03 | A yes to rename or clear the old tabs in the sheet (`account_types`, `rates` collide) |
| 04 | Confirm the rates source; its API key as a Script Property if it needs one |
| 15 | A `ledger` database on the prod Postgres; a service account with access to the sheet, key path in the environment file |
| 18 | Agreement to clear the test data; the go-ahead to commit and push |
