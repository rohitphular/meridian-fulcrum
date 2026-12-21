# 18 · Release

**Goal:** the finished product, cleared of test data, checked end to end on a phone, ready for real data.

**Depends on:** 17.

**Mock:** [mock.html](mock.html). The complete product: sign-in, all ten tabs, every form, sync, the window and reports. Every screen of the real app should now match it.

## What exists after this task

- The one environment with empty data and the lookups seeded.
- A written acceptance record.
- Documentation of how to run, deploy, sync and recover.

## Build

### 1. Polish pass

Go through every screen against the mock at every size in the [README's table](../README.md#sizes-to-check-on-every-task), in light and dark theme. Then, once the frontend is published, on real devices: an iPhone and, if you have one, a fold, both closed and open.

| Check on every screen | Standard |
|---|---|
| Nothing scrolls sideways except inside a table's card | |
| Every tap target is at least 44px | `UX-DESIGN-FULCRUM.md` |
| On a real phone: nothing under the notch or home indicator; the keyboard never hides the field being typed in or the Save button | |
| Added to the home screen, it opens full-screen with its own icon and name | |
| Every action has an icon and words; every category and account shows its icon | |
| An empty state has a sentence, never a blank card or a bare table header | |
| A loading state is visible within 200ms of any request | |
| Every error code the server can return has a sentence in the app; no raw code or stack is ever shown | |
| A failed request offers a retry and loses nothing the user typed | |
| Numeric fields open the numeric keypad; date fields the date picker | |
| Focus is visible; forms work with the keyboard alone | |
| Colour is never the only signal (over budget has text as well as red) | |

Fix what fails. Do not add features.

### 2. Consistency sweep

| Check | How |
|---|---|
| No arithmetic on money in the frontend | Search `app/` for `+`, `-`, `reduce` on amounts; the only allowed case is the implied-rate hint in the transfer form |
| No hardcoded list of values in the frontend | Search `sections/` for subtype, kind, relationship, frequency and channel names |
| Every read of a sheet tab goes through `liveRows_` | Search `api/` |
| Every mutation validates before writing, stamps the row, and bumps `data_version` | Review each `create_`, `update_`, `delete_` |
| No secret, PIN, token or account number in any log line | Search for logging calls; read the logs after a session |
| Every `innerHTML` value from the user goes through `esc()` | Search `app/` |
| Names follow `APP-CONVENTIONS.md` | Review |

### 3. Clear the test data and go live

There is one environment, and until now it has held only test data.

**Needs you:** agreement to clear the test data, and the decision to push `main` (which publishes the frontend to the phone).

1. Deploy the final backend with `cicd/deploy.sh prod "first release"`.
2. Run a last **Sync now**, so Postgres and the sheet agree before anything is cleared.
3. With the user's yes, clear the test data on both sides:
   - **Emptied:** `accounts`, `account_terms`, `account_valuations`, `payees`, `transactions`, `transaction_beneficiaries`, `recurring_transactions`, `budgets`, `account_checkpoints`, `reports`, and the Postgres `sync_state`.
   - **Kept:** the five lookup tabs, `exchange_rates`, `settings`, `audit_access`.
   - Lookups edited during testing (retired rows, test beneficiaries) are reset to the seed: empty those five tabs too and run `seed_lookups`.
   - Do this with one `reset_data` action on the backend and one `make reset` in the jobs, each refusing to run without an explicit confirmation argument. Remove or disable both afterwards, and say which in the progress note.
4. Confirm: every data tab has a header row only; Postgres data tables are empty; `check_lookups` passes; one daily rate trigger exists; today's rate set is present.
5. Only when the user asks: commit and push, which publishes the frontend.
6. Open the app on the phone and sign in.
7. Run the acceptance pass below, then its clean-up.

The user then enters their accounts with opening balances as the first real use.

### 4. Documentation

`codebase/ledger/README.md`, short and practical:

- What the product is, in three sentences, and the six questions it answers.
- How to run it locally, run the tests, deploy each part, and sync.
- First-time setup, should the sheet or database ever need recreating.
- **Recovery:** what to do if a sync fails halfway; how to restore the sheet from Postgres (which tables, which window, how checkpoints are rebuilt); how to unlock sign-in; how to restore a soft-deleted row.
- Where the standards are.

Do not create other documents.

## How to test

### Automated

- The full node suite and the full pytest suite pass, from a clean checkout.
- `ruff check` and `ruff format --check` pass on `jobs/`.

### Acceptance pass, on the phone

Run it after step 3 has cleared the build's test data, so it starts from empty. Use small invented amounts; the clean-up below removes them. It needs the frontend published: if `main` has not been pushed, do the pass in the browser at phone width and list the lines still to repeat on a real phone.

| # | Do | Expect |
|---|---|---|
| 1 | Sign in | PIN and code accepted; a wrong PIN is refused |
| 2 | Add a current account, a credit card with a limit, a loan with terms, a savings account, and an INR bank account | Listed under the right type; net worth is right |
| 3 | Record salary into the current account | Balance and Home income rise |
| 4 | Record groceries on the card, with a new payee, for two beneficiaries | Card owes more; payee created; split shown |
| 5 | Record the same payee again in lower case | No second payee |
| 6 | Repay the card from the bank | Both balances move; spending unchanged |
| 7 | Move money to the INR account with both amounts | Both exact; net worth unchanged apart from the rate difference |
| 8 | Record an interest charge on the card | Debts shows it under interest and fees |
| 9 | Edit a transaction's amount; delete another | Balances follow; the deleted row is still in the sheet |
| 10 | Set up salary, rent and the loan repayment as recurring; confirm one | Row shows done with expected and actual |
| 11 | Open Debts | Owed, monthly, ends, payments left and still to pay are right for the loan |
| 12 | Set a budget of 0 for one subcategory and spend in it | Shown over target |
| 13 | Open Home | Six figures match a hand calculation |
| 14 | On the machine: open locally, Sync now | Every step passes; Postgres row counts equal the sheet's |
| 15 | Sync again | Nothing to do |
| 16 | On the phone: Settings | Rates are current; last synced is shown |
| 17 | Lock, and sign in again | Works |
| 18 | Leave it a day | The daily rate trigger has added a rate set |

The window, frozen history and reports were exercised with back-dated test data in tasks 16 and 17. They are not repeated here.

### Clean up

Run step 3's clear once more after the pass, with the user's yes, and repeat check 4. Real use starts from empty.

## Done when

- [ ] Polish and consistency checks done, with what was fixed listed in the progress note.
- [ ] Test data cleared on both sides, lookups re-seeded, rates fetching daily.
- [ ] Acceptance lines 1–18 recorded.
- [ ] `codebase/ledger/README.md` written.
- [ ] `progress.md` shows all 18 tasks done.

## Open questions to settle with the user after release

These do not block the build. They are listed in [../README.md](../README.md#open-questions).
