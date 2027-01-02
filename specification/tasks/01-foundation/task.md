# 01 · Foundation

**Goal:** an empty app shell on GitHub Pages that talks to a deployed Apps Script backend, with the helpers every later task builds on.

**Depends on:** nothing. Read [../README.md](../README.md) first.

**Mock:** [mock.html](mock.html). One section, **Settings**, with a **Connection** card: backend connected, environment, version. Nothing else exists yet. Resize the window to see the three layouts: bottom bar on a phone, icon rail on a tablet, sidebar on a laptop.

## What exists after this task

- `codebase/ledger/` with the folder layout in [../README.md](../README.md#where-the-code-goes).
- The Apps Script deployment answering a `ping` action.
- The frontend shell: header, tab bar, one section (Settings), light and dark theme, phone layout.
- The backend helpers that stamp sync columns and bump `data_version`.
- A test harness and a deploy script.

No sign-in yet (task 02). The endpoint is open for this task only, and it is the real one: it holds no data yet, but do not leave it open. Go straight on to task 02, and say so in the progress note.

## Build

### Needs you

1. Create one empty Google Sheet: `Ledger`.
2. Create an Apps Script project bound to it, and run `clasp login` on this machine.
3. Fill `codebase/ledger/cicd/envs.json` with one entry, `prod`: script id, deployment id, script URL and spreadsheet id. The deploy script must refuse to run while any value is `TODO`.

Follow `deployment/PATTERNS.md`, "Adding a new module" and first-time setup. Stop and ask when you reach these steps.

### Backend (`api/`)

Standards: `backend/GOOGLE-SCRIPT.md`, `common/CONVENTIONS.md`, `common/LOGGING.md`.

| File | Contents |
|---|---|
| `app-router.gs` | `doGet` / `doPost`, dispatch by `action`, `unknown_action`, `invalid_json`, script lock around mutations (`busy_retry`) |
| `app-config.gs` | Sheet-name constants. No raw sheet names anywhere else |
| `app-utils.gs` | `json()`, `getOrCreateSheet`, `sheetToObjects`, `getColIndex`, and the helpers below |

Helpers every later task uses:

| Helper | Behaviour |
|---|---|
| `newId_()` | A UUID |
| `stampCreate_(row)` | Sets `id`, `created_at`, `updated_at` (UTC, ISO 8601); `deleted_at` empty |
| `stampUpdate_(row)` | Sets `updated_at` |
| `softDelete_(row)` | Sets `deleted_at` and `updated_at`. The row stays in the sheet |
| `liveRows_(rows)` | Filters out rows with `deleted_at` set. Every read goes through it |
| `checkFresh_(row, expectedUpdatedAt)` | Returns `stale_write` when they differ |
| `bumpDataVersion_()` | Increments a counter in Script Properties; called by every mutation |
| `cachedView_(key, fn)` | CacheService wrapper keyed by `data_version` |

Actions in this task:

| Action | Method | Returns |
|---|---|---|
| `ping` | GET | `{ ok: true, data: { environment, version, data_version, server_time } }` |

`getOrCreateSheet(name, columns)` always appends the four sync columns after the table's own columns.

### Frontend (`app/`, `_shared/`)

Standards: `frontend/VANILLA-JS.md`, `common/SHARED-CODE.md`, `design/FULCRUM.md`.

- `config.js` holds the one endpoint. `localhost` and `*.github.io` both use it. It also exposes whether the app is running locally (`location.hostname`), which task 15 uses to show **Sync now**.
- `core/api.js` is the only place that calls the network. Sections never call `fetch`.
- `core/state.js`, `core/nav.js`, `core/ui.js`, `core/utils.js` as the standard describes.
- `sections/settings.js` renders the Connection card from `ping`.
- Sections are data: one array of `{ key, label, icon, render }`, in the order given in the [README's design section](../README.md#design). Later tasks add entries; nothing else changes.
- **The shell**, as that section describes: sticky header, bottom bar under 720px with **More** sheet, icon rail to 1099px, sidebar above. Build it once here so that every later task only adds a section.
- `_shared/icons.js`: the icon map and `icon(name)`, copied from the mock.
- Shared pieces every later screen uses, built here and shown on Settings: page heading with icon, card, list row, empty state, message banner with icon, primary and plain buttons.
- Design tokens from `_shared/style-tokens.css`. Match the mock's type, spacing and cards.
- **Installable:** `manifest.webmanifest` (name Ledger, `display: standalone`, theme and background colours from the tokens, icons at 192 and 512px, plus a maskable one), an `apple-touch-icon`, `viewport-fit=cover`, and a `theme-color` meta that follows the theme. No service worker and no offline mode.
- Theme toggle persisted as `lg_theme`; last tab as `lg_section`.
- If `ping` fails, the Connection card says so in plain words and offers **Try again**. The shell never shows a blank page.

### Deploy and tests

- `cicd/deploy.sh prod "description"`, as `deployment/PATTERNS.md`. Keep the `<env>` argument the standard uses, with `prod` the only entry. Add `make` targets alongside the existing ones without changing them.
- `tests/support/`: fakes for the Apps Script globals, copied and owned from the old app's `tests/support/`.

## Out of scope

- Sign-in (task 02). Any table of data (from task 03).

## How to test

**Automated** (`node --test codebase/ledger/tests/*.cjs`)

| Test | Expect |
|---|---|
| Router, unknown action | `{ ok: false, error: 'unknown_action' }` |
| Router, POST with broken JSON | `invalid_json` |
| `stampCreate_` | `id` is a UUID; `created_at` = `updated_at`; `deleted_at` empty |
| `stampUpdate_` | `updated_at` changes; `id` and `created_at` do not |
| `softDelete_` then `liveRows_` | Row is still in the sheet, absent from `liveRows_` |
| `checkFresh_` with an old timestamp | `stale_write` |
| `getOrCreateSheet` on a new tab | Header row = given columns + the four sync columns |
| `getOrCreateSheet` on a tab missing a column | The column is appended; existing data untouched |
| `cachedView_` | Second call does not run `fn`; after `bumpDataVersion_` it does |

**Manual**

1. Deploy the backend. Open the app from `localhost`.
2. Settings shows Backend connected, environment `prod`, a version. Compare with the mock.
3. Stop the network (devtools offline). Reload. The card explains it cannot reach the backend and offers Try again. Go online, press it: it recovers.
4. Toggle the theme; reload; it is remembered.
5. Check every size in the README's table: the right navigation appears at each width, and nothing scrolls sideways.
6. Browser console shows no errors.
7. In Chrome's Application panel the manifest loads without warnings and the app is offered for install.

## Done when

- [ ] Folder layout matches the README.
- [ ] `ping` answers on the deployment; the app shows it.
- [ ] All automated tests above pass.
- [ ] Manual checks 1–7 done.
- [ ] `progress.md` updated.
