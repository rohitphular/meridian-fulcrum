# 16 · Three-month window

**Goal:** the sheet keeps only the current month and the three before it, balances stay exact, older transactions are frozen, and no day is ever missing a rate.

**Depends on:** 15.

**Mock:** [mock.html](mock.html), **Settings** tab, then the month picker.

- The mock starts as if last synced on 30 October with today 19 November, so a new month has begun and rates are three days old. The header shows *rates as of 2026-11-16* in red.
- Switch to **Local** and press **Sync now**: five steps now. **Rates** fetches the missing days, **Checkpoint** writes a balance per account at 1 August, **Prune** removes July from the sheet.
- Switch back to **Phone**: the month picker offers August to November only. In Local it still offers July, marked *(Postgres)*, and Transactions for July says it is read-only.
- Try to add a transaction dated in July: refused, with a message to record an adjustment instead.
- The sheet card shows *Sheet holds from*, *Frozen* and *Balance check*.

The design is specified in [task 15](../15-postgres-and-sync/task.md#the-three-month-window). This task builds steps 3, 4 and 5 and the frozen rule.

## What exists after this task

- The `account_checkpoints` tab, and balances on the sheet computed from it.
- The frozen-history rule on the server.
- Rates backfill, checkpoint and prune in **Sync now**.
- Older months readable from Postgres when running locally.

## Build

### The cut-off

One function on each side, with the same tests: `cutoffFor(today)` is the first day of the month three months before `today`'s month, in the home timezone. For 21 December it is 1 September; for 19 November, 1 August; for 15 February, 1 November of the previous year.

The **current cut-off** is the `checkpoint_on` stored in the sheet (one value, the same on every checkpoint row). It moves only when a sync moves it. Until the first checkpoint there is no cut-off and nothing is frozen.

### Backend (Apps Script)

| Change | Detail |
|---|---|
| `balanceOf_` | When the account has a checkpoint: checkpoint `balance` + received − sent over transactions on or after `checkpoint_on`. Otherwise as before |
| Frozen rule (validation rule 7, second half) | `create_transaction`, `update_transaction` and `delete_transaction` refuse when the transaction's `occurred_at` (old or new value) is before the current cut-off: `history_frozen` |
| Accounts | `tracking_from` and `opening_balance` cannot be changed once the account has a checkpoint: `account_in_use` |
| `view_months` | Only months on or after the cut-off |
| `view_settings` | Adds the cut-off date, the number of transactions held, and the newest rate date |
| `write_checkpoints` | POST, service-account only. Replaces all checkpoint rows in one write |
| `prune_before` | POST, service-account only. Physically removes `transactions`, `transaction_beneficiaries` and `exchange_rates` rows dated before the given cut-off, and only if the cut-off equals the checkpoints just written |
| `write_rates` | POST, service-account only. Adds rate sets for dates that have none; never overwrites |

`prune_before` is the **only** place in the product that physically deletes rows. It refuses unless every checkpoint row carries that same date, so pruning can never run ahead of the checkpoint. The three actions are callable only by the local job, not from the app: decide and document how the endpoint tells them apart (for example a separate secret held only in the local environment file).

The message for `history_frozen` tells the user to record an adjustment dated today, with the reason in its description.

### Local job

Add a migration for the `account_checkpoints` table (the three columns in the specification, plus the sync columns; every checkpoint ever written is kept in Postgres).

Add three steps after Verify, in this order. Each is safe to repeat.

**3. Rates.** Find every date from the last stored rate to today that has no rate set; fetch each from the same source as task 04; write to Postgres and, through `write_rates`, to the sheet with `source = local`. Also copy the sheet's `script` rows into Postgres. All-or-nothing per date; written once; a date the source has no data for (weekend, holiday) is skipped, and the "latest on or before" rule covers it.

**4. Checkpoint.** If `cutoffFor(today)` is later than the current cut-off: for every account compute its balance at the start of the new cut-off date from the **full history in Postgres**, store it in Postgres' `account_checkpoints` history, and replace the sheet's rows through `write_checkpoints`. If the cut-off has not moved, do nothing.

**5. Prune.** Only if step 4 moved the cut-off, and only for rows verified in step 2: call `prune_before(cutoff)`. Then verify again: every account's sheet balance (now from its checkpoint) equals its Postgres balance (from the opening balance). A mismatch is reported in Settings under **Balance check** and stops later steps.

Steps 4 and 5 are one unit of work: if the checkpoint write succeeds and the prune fails, the next run must complete the prune without recomputing anything wrongly. Write that test first.

Local API gains:

| Endpoint | Does |
|---|---|
| `GET /view/transactions?month=` | A month's transactions from Postgres, in the same shape as the sheet's `view_transactions` |
| `GET /view/home?month=` | A month's Home figures from Postgres, in the same shape as `view_home` |

These two are the only screens available for months before the cut-off, and only locally. Reuse one implementation of the monthly figures in Python; task 17 needs the same function for reports.

### Frontend

- The month picker lists `view_months` on the phone. Locally it also lists older months from `GET /months`, marked *(Postgres)*.
- For an older month, Home and Transactions read from the local API and are read-only (no Edit or Delete). Add transaction, Recurring and Budget show a short card saying the month is held in Postgres, as in the mock.
- The date field on Add transaction does not accept a date before the cut-off; the server refuses it regardless.
- Settings shows *Sheet holds from*, *Frozen*, *Balance check* and, when the next sync will move the cut-off, a sentence saying so.
- The stale-rates note from task 04 now clears after a sync as well.

## Out of scope

- Reports for older months on the phone (task 17).

## How to test

**Automated**

Cut-off (same cases in node and pytest):

| Today | Cut-off |
|---|---|
| 2026-12-21 | 2026-09-01 |
| 2026-11-19 | 2026-08-01 |
| 2027-02-15 | 2026-11-01 |
| 2027-03-01 00:10 home time | 2026-12-01 |

Backend (node):

| Test | Expect |
|---|---|
| Create dated before the cut-off | `history_frozen`; nothing written |
| Edit that moves a transaction to before the cut-off | `history_frozen` |
| Edit or delete of a transaction already before the cut-off | `history_frozen` |
| No checkpoint yet | Nothing is frozen |
| Balance with checkpoint 1,000 at 1 Aug and +50, −20 after | 1,030 |
| A transaction dated exactly at the cut-off's first minute | Counted after the checkpoint, not before; never both |
| `prune_before` with a date different from the checkpoints | Refused; nothing removed |
| `prune_before`, `write_checkpoints`, `write_rates` from the app's credentials | Refused |
| `write_rates` for a date that has a set | Adds nothing |
| Change `opening_balance` on a checkpointed account | `account_in_use` |

Local job (pytest, integration):

| Test | Expect |
|---|---|
| Rates: last stored 16 Nov, today 19 Nov | 17, 18 and 19 fetched (those the source has); both stores updated |
| Rates: source lacks INR for one date | That date is skipped entirely |
| Rates: run twice | Second run adds 0 |
| Checkpoint moves from 1 Jul to 1 Aug | One row per account; each equals opening balance + all movement before 1 Aug |
| Prune | July rows gone from the sheet, present in Postgres; rates before the cut-off gone from the sheet |
| After prune, every account | Sheet balance = Postgres balance, to the penny |
| Cut-off unchanged | Checkpoint and prune do nothing |
| Prune fails after checkpoints are written | Next run completes the prune; balances agree |
| An account opened after the cut-off | Checkpoint 0 (or absent) and its balance is still right |
| A soft-deleted July transaction | Excluded from the checkpoint; pruned |
| Payee merge affecting a pruned transaction | Repointed in Postgres |
| `/view/home` for a pruned month | Equals what `view_home` returned for that month before pruning |

**Manual**

Everything in the sheet is still test data. Enter test transactions across at least five months (dated back from today), or set the job's notion of today forward with a test override. Pruning physically removes rows from the real sheet: before the first run, tell the user what will be removed and wait for their yes.

1. Note every account balance. Sync. Balances are identical afterwards.
2. The sheet's `transactions` tab has nothing before the cut-off. Postgres has everything.
3. `account_checkpoints` has one row per account, all with the cut-off date.
4. Phone: the month picker stops at the cut-off month.
5. Local: an older month opens on Home and Transactions, read-only; Recurring shows the held-in-Postgres card.
6. Try to add a transaction before the cut-off on the phone: refused with the adjustment message. Record that adjustment instead: accepted, balance corrected.
7. Make rates stale (as in task 04), sync: the red note clears and `exchange_rates` has `local` rows for the gap.
8. Sync again immediately: every step reports nothing to do.
9. Compare Settings with the mock.

## Done when

- [ ] The sheet never holds more than the window, and no balance changes when it is pruned.
- [ ] Nothing before the cut-off can be added, edited or deleted.
- [ ] No date is missing a rate set after a sync, except days the source has none for.
- [ ] Automated tests pass in both suites.
- [ ] Manual checks 1–9 done.
- [ ] `progress.md` updated, including how the service-only actions are protected.
