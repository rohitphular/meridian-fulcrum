# 04 · Rates and settings

**Goal:** a rate set is fetched every day and stored against one gram of gold, and the server can convert any amount between currencies on any date.

**Depends on:** 03.

**Mock:** [mock.html](mock.html), **Settings** tab. A **Currency and rates** card: display currency, home timezone, planning rate, **Rates as of** with its source, and a **Latest rates** table (each currency per gram of gold, and per £1). The header badge now shows the display currency.

## What exists after this task

- Tabs `exchange_rates` and `settings`.
- A daily Apps Script trigger that adds today's rate set.
- One conversion function on the server, used by every later screen.
- The Currency and rates card.

## Build

### Needs you

Confirm the rates source. Look at how `codebase/data-synchronization/forex-database-load/` fetches the gold price and currency rates today (read only; do not change or import it) and propose using the same source. If it needs an API key, the user sets it as a Script Property.

### Backend

| File | Contents |
|---|---|
| `rates-schema.gs`, `rates-core.gs`, `rates-utils.gs` | Table, fetch, conversion |
| `settings-*.gs` | Key/value settings |

| Action | Method | Returns |
|---|---|---|
| `fetch_rates_today` | POST (also run by the trigger) | `{ rate_on, added: n }`; `added: 0` when today's set already exists |
| `view_settings` | GET | Settings, the newest rate set, its date and source, and a `stale` flag |
| `update_setting` | POST | The saved setting |

Functions:

| Function | Behaviour |
|---|---|
| `rateOn_(currency, date)` | The latest rate on or before `date`. `XAU` is always 1. Throws `no_rate` only when no rate exists at all for that currency |
| `convert_(amount, from, to, date)` | `amount × rateOn_(to, date) ÷ rateOn_(from, date)`; same currency returns the amount unchanged |
| `fetchRatesToday_()` | Fetches gold and currency rates, derives every active currency's units per gram, and writes the whole set or nothing |

Rules that must hold (from the specification below):

- **A day is all or nothing.** If any active currency cannot be derived, write no row for that date and log why.
- **Written once.** A `(rate_on, currency_code)` that exists is never changed. A second run on the same day adds nothing.
- `source` is `script` for rows written here. (`local` rows arrive in task 16.)
- `stale` is true when the newest `rate_on` is more than two days before today in the home timezone.
- The daily trigger is installed by a `install_triggers` action, idempotently. It must not create a second trigger when run again.
- Every external call is wrapped in try/catch with `muteHttpExceptions: true`. A failed fetch leaves the sheet untouched and returns `rates_fetch_failed`.

Settings are rows of `key`, `value`: `display_currency` (default `GBP`), `home_timezone` (default `Europe/London`), `planning_rate_GBP_INR` (optional). `update_setting` validates the key is known, the currency is active, and the timezone is a valid IANA zone.

| Error | When |
|---|---|
| `rates_fetch_failed` | The source did not answer or returned something unusable |
| `no_rate` | Conversion asked for a currency with no rate at all |
| `setting_unknown`, `setting_invalid` | Bad key or value |

### Frontend

- Settings gains the Currency and rates card, rendered from `view_settings`.
- Display currency and planning rate are editable in place; saving dispatches `lg:reload`.
- When `stale` is true, **Rates as of** is highlighted with the sentence from the mock, and the header shows `rates as of <date>`.
- The header badge shows the display currency.

## Specification

### Currencies and exchange rates

**Answers:** what is it worth in another currency, or in gold?

Money is always stored in the currency of the account it touches. Rates are used only for *showing* totals in one currency, and for the gold view.

#### Table: `exchange_rates`

| Column | Type | Required | Notes |
|---|---|---|---|
| `rate_on` | date | yes | The day the rate applies to |
| `currency_code` | text | yes | → `currencies` |
| `rate` | decimal | yes | Units of this currency that buy one gram of gold on that day. 8 decimal places. Greater than zero |
| `source` | text | yes | `script` (the daily Apps Script fetch) or `local` (the backfill) |

Rules:

- `(rate_on, currency_code)` is unique.
- `XAU` has no rows; its rate is always 1.
- Rates are written by the two rate jobs below and are read-only in the app.
- **A day is all or nothing.** Every active currency's rate for a date is saved together, or none is. Converting pounds to rupees divides one by the other, so the gold price cancels out only when both are from the same day.
- **Written once.** A rate that exists is never overwritten. Whichever job gets to a date first wins; the other skips it.

#### Where rates come from

| Job | Runs | Does |
|---|---|---|
| **Daily fetch** | Apps Script, on a daily timer | Adds today's set to the sheet if it is missing. Keeps the phone current without the laptop |
| **Backfill** | The local job, during **Sync now** | Finds every date since the last stored rate that has no set, fetches them, and writes them to Postgres and the sheet. Also copies the sheet's `script` rates into Postgres |

Each job fetches the gold price per gram in one currency and that day's currency rates, and derives the rest. If a fetch fails, nothing is saved for that date and the next run tries again.

#### When a rate is missing

The rate for a date is **the latest one on or before that date**. One rule covers weekends, market holidays, a failed fetch and days before the next sync.

- A figure shown with a carried-forward rate is provisional. It corrects itself when the real rate arrives, because no converted amount is ever stored.
- When the newest rate is more than two days old, the app shows **Rates as of** that date beside the display currency.
- [Reports](../15-postgres-and-sync/task.md#reports) are computed only after the backfill, so they never rest on a carried-forward rate for a past market day.

#### Conversion

- **Amount in currency A to currency B on a date:** `amount × rate(B) ÷ rate(A)`.
- **Amount in gold:** `amount ÷ rate(A)`.
- **Which day's rate:** the transaction's own date for income and spending; the as-of date for balances and net worth. A missing day is handled as described [above](#when-a-rate-is-missing).
- **A fixed planning rate** (such as ₹115 per £1 for a monthly plan) is a display setting, not a row here.

A transfer between two currencies never uses this table: both amounts were entered as they really were.

#### Settings

Three values the app needs, kept as simple key and value settings:

| Setting | Example |
|---|---|
| `display_currency` | `GBP` |
| `home_timezone` | `Europe/London` |
| `planning_rate` (optional, per currency pair) | `GBP/INR = 115` |

#### Decisions

- **Gold is the base**, so every currency is one column of rates, and "what did this really cost" is a division.
- **Rates are never used to store money**, only to display it. A late or carried-forward rate therefore never has to be undone.
- **Two jobs, one rule.** The daily fetch keeps the phone fresh; the backfill guarantees no gaps. Write-once means they cannot disagree.

#### Later

- **The gold view** on Home and Budget: the same figures in grams of gold, to see whether rent, food or debt costs more or less in real terms over time.
- **Silver (`XAG`)** and other metals as further currencies when a metals account holds them.

### Screen: Settings

| Element | Calculation |
|---|---|
| Display currency, home timezone, planning rate | The settings in [task 04](../04-rates-and-settings/task.md#settings) |
| **Rates as of** | Date of the newest rate set, and its source. Highlighted when more than two days old |
| **Sync now** | Shown only when the app runs locally. Runs the steps in [task 15](../15-postgres-and-sync/task.md#sync-now) and shows each step's result |
| Last synced | When each sync step last succeeded, and rows moved |
| In the sheet | The window's first month, and the number of transactions held |
| Balance check | Any account whose sheet balance and Postgres balance disagree. Normally empty |

In this task build only the display currency, timezone, planning rate and **Rates as of** rows. The sync rows arrive in tasks 15 and 16.

## Out of scope

- The backfill by the local job (task 16). The gold view (not in the first build).

## How to test

**Automated**

| Test | Expect |
|---|---|
| `convert_` £100 to INR with GBP 68.42 and INR 7868.30 per gram | ₹11,500.00 |
| `convert_` same currency | Amount unchanged, no lookup |
| `convert_` to `XAU` | `amount ÷ rate` |
| `rateOn_` on a Sunday with Friday's rate stored | Friday's rate |
| `rateOn_` before the first stored date | The earliest rate is **not** used; returns `no_rate` only if nothing exists on or before. Document the choice in a comment |
| `fetchRatesToday_`, source returns GBP but not INR | No rows written |
| `fetchRatesToday_` twice in a day | Second call adds 0; first rows unchanged |
| `fetchRatesToday_`, source throws | `rates_fetch_failed`; sheet untouched |
| `install_triggers` twice | One trigger |
| `stale` | False at 2 days old, true at 3 |
| `update_setting` with an inactive currency | `setting_invalid`; nothing saved |

**Manual**

1. Run `fetch_rates_today`. `exchange_rates` has one row per active currency except `XAU`, all with today's date and `source = script`.
2. Check one figure by hand: INR per gram ÷ GBP per gram is close to today's GBP/INR rate.
3. Settings shows the card as in the mock, with real values.
4. In the sheet, change the newest rows' `rate_on` to four days ago. Reload: the stale highlight and header note appear. Run `fetch_rates_today`: they clear.
5. Change the display currency to INR and back; the badge follows.
6. Confirm the daily trigger exists in the Apps Script project, once.

## Done when

- [ ] Today's rate set is stored and a trigger will add tomorrow's.
- [ ] `convert_` is the only place conversion happens.
- [ ] Automated tests pass, with all earlier ones.
- [ ] Manual checks 1–6 done.
- [ ] `progress.md` updated, naming the rates source used.
