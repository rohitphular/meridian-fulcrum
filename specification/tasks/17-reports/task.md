# 17 · Reports

**Goal:** figures that need more than three months of history are computed on your machine and shown on the phone.

**Depends on:** 16.

**Mock:** [mock.html](mock.html).

- Switch to **Local** in Settings and press **Sync now**: a sixth step, **Reports**.
- Switch back to **Phone** and open **Home**: a new **Earlier months** card lists the months no longer in the sheet (July in the mock) with income, spending, debt repaid, invested and left over, and says when the report was generated.
- **Payees**: the subtitle says totals cover the months in the sheet and that all-time totals come from the report.

The design is specified in [task 15](../15-postgres-and-sync/task.md#reports).

## What exists after this task

- The `reports` tab in the sheet and table in Postgres.
- Five reports, recomputed on every sync.
- The screens that show them.

## Build

### Local job

Add a migration for the `reports` table.

Step 6, **Reports**, runs after Prune and only if every earlier step passed. For each report: compute from Postgres, store in Postgres, and replace the row in the sheet through a service-only `write_reports` action (protected the same way as task 16's).

Each report is one pure function: `(connection, today, display_currency) → list of (period, payload)`. A new report is a new function and a new key; no table changes.

| `report_key` | `period` | Payload |
|---|---|---|
| `monthly-summary` | one per month with transactions | Income, spending, essential, discretionary, debt repaid, invested, borrowed, left over; spending by category. **Exactly the figures and definitions of Home** ([task 11](../11-home/task.md)); reuse the function behind `/view/home` |
| `net-worth` | one per month | Owned, owed and net worth at each month end, using each account's value on that date (latest valuation on or before it, else balance) and that date's rates |
| `payee-totals` | `all` | Per payee: times used, spent, received, first used, last used |
| `beneficiary-totals` | `all` | Per beneficiary: relationship, spent in total and by year |
| `debt-cost` | `all` | Per debt: borrowed, repaid, interest and fees so far (both routes, as in [task 13](../13-debts/task.md)) |

Rules:

- Amounts are converted to the display currency at each transaction's own date, and are stored in the payload as decimal strings with the currency code beside them. The payload also carries the `display_currency` it was computed in.
- If the display currency setting differs from a report's, the app says the report is in the other currency; it does not convert it.
- `generated_at` is set once per run and is the same on every report of that run.
- Reports run only after the rates backfill succeeded, so no figure rests on a carried-forward rate for a past market day.
- `(report_key, period)` is unique; a re-run replaces. Periods that no longer exist are removed.
- Payload size: keep each row well inside a sheet cell's limit. `payee-totals` holds the top 200 payees by spending and one `other` line with the remainder.

### Backend (Apps Script)

| Action | Method | Notes |
|---|---|---|
| `write_reports` | POST, service-only | Replaces all report rows |
| `view_report` | GET `report_key`, optional `period` | The payload and `generated_at`, or `report_missing` |
| `view_home` | GET | Gains an `earlier_months` list from `monthly-summary`, for months before the cut-off |
| `view_payees` | GET | Gains each payee's all-time figures from `payee-totals` beside its in-window figures |
| `view_debts` | GET | *Interest and fees so far* now comes from `debt-cost` when a report exists, and says so; otherwise the in-window figure, labelled as such |

Before a first sync there are no reports. Every screen must then work exactly as it did, with a short line saying all-time figures appear after the first sync.

### Frontend

- Home: the **Earlier months** card, with *generated <date>*.
- Payees: two groups of columns, *in the sheet* and *all time*; the subtitle from the mock.
- Debts: the source note on interest and fees.
- Settings: a **Reports** row with the last generated time.
- A report older than seven days is marked as old, with the suggestion to sync.

## Out of scope

- Charts of trends. The gold view. Exporting.

## How to test

**Automated**

Local job (pytest, integration), one fixture of six months including pruned ones:

| Test | Expect |
|---|---|
| `monthly-summary` for a month | Equals `/view/home` for that month, field by field |
| `monthly-summary` for a month that was still in the sheet | Equals what the sheet's `view_home` returns for it |
| `net-worth` at a month end | Hand-computed: balances that day, latest valuation on or before, that day's rates, ownership applied |
| `net-worth` with a valuation dated after the month end | That valuation is not used |
| `payee-totals` | Counts and sums over all history, including pruned months; a merged payee's history is under the survivor |
| `beneficiary-totals` for a £10 spend split 34/33/33 | 3.40, 3.30, 3.30; a spend with no split rows goes to yourself |
| `debt-cost` | Interest found by account and fee found by payee link both counted once |
| Soft-deleted transactions | In no report |
| Run twice | Same rows, new `generated_at`; no duplicates |
| A month whose only transaction was deleted | Its `monthly-summary` row is removed |
| Reports step when the rates step failed | Not run; the old reports stay |
| 500 payees | 200 rows and one `other` line; totals still sum to the grand total |

Backend (node):

| Test | Expect |
|---|---|
| `view_report` with no reports | `report_missing` |
| `view_home` with no reports | Works; `earlier_months` empty |
| `view_home` after reports | `earlier_months` lists only months before the cut-off, newest first |
| `write_reports` from app credentials | Refused |
| Report in GBP while display currency is INR | The mismatch is flagged in the payload the app receives |

**Manual**

1. Before syncing, note Home's six figures for the oldest month still in the sheet.
2. Move time forward (or use data old enough) so that month is pruned. Sync.
3. Phone, Home: **Earlier months** shows that month with the same figures you noted.
4. Payees: an all-time figure that is larger than the in-window one for a payee used in a pruned month.
5. Debts: interest and fees matches your own total for one debt across all months.
6. Settings shows when reports were generated.
7. Compare Home with the mock.

## Done when

- [ ] Every figure that needs history beyond the window is available on the phone, with its generated date.
- [ ] A report for a month equals what Home showed for it while it was in the sheet.
- [ ] Automated tests pass in both suites.
- [ ] Manual checks 1–7 done.
- [ ] `progress.md` updated.
