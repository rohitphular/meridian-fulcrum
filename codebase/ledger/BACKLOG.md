# Ledger: the tasks agreed after 0.66

Written 30 December 2026. Live version then: 0.66. Paths are from `codebase/ledger` unless they say otherwise.
Line numbers are left out on purpose: search for the names.

This repo is public. Nothing here, in the code, in a test or in a screenshot may hold a real name, place,
amount, account number, PIN or key.

## Status

| # | Task | Asked by | Status |
|---|---|---|---|
| 1 | Open on the current month | Visual test | Live in 0.67 |
| 2 | New transaction works while the list loads | Visual test | Live in 0.67 |
| 3 | Category list opens over the form | Visual test | Live in 0.69 |
| 4 | Payee example text is not a real payee | Visual test | Live in 0.69 |
| 5 | Budget offers Copy only when there is something to copy | Visual test | Live in 0.67 |
| 6 | Confirm keeps Recurring highlighted | Visual test | Live in 0.67 |
| 7 | Accounts bars have one length of track | Visual test | Live in 0.70 |
| 8 | Settings, Rates text uses the full width | Visual test | Live in 0.70 |
| 9 | Savings icon carries no currency sign | Visual test | Live in 0.68 |
| 10 | Projects does not repeat "transactions" | Visual test | Live in 0.70 |
| 11 | The Project field always shows | Owner | Live in 0.69 |
| 12 | The last field of a form fills its row | Owner | Live in 0.69 |
| 13 | Made-up names in examples and tests | Found on the way | Live in 0.67 |
| 14 | Explore: custom dates in a small box | Owner | Live in 0.70 |
| 15 | Category icons everywhere | Owner | Live in 0.68 |
| 16 | Factory reset button | Owner | Live in 0.73 |
| 17 | Release test pack | Owner | Done: passed in full on the live app, both sizes, 31 December 2026 (0.78) |
| 18 | No Import or Export on a phone | Owner | Live in 0.71 |
| 19 | Phone: buttons take less room | Owner | Live in 0.71 |
| 20 | Every screen built the same way | Owner | Live in 0.72 |
| 21 | One icon, one meaning | Owner | Live in 0.68 |
| 22 | Phone: rows spread evenly | Owner | Live in 0.71 |
| 23 | No Recently deleted, no restore, no Undo after a delete | Owner | Live in 0.74 |
| 24 | Show Transactions on every account; Recurring's button has the same name | Owner | Live in 0.74 |
| 25 | Nightly sync and backup | Owner, 31 December 2026 | Live in 0.81 |
| 26 | Search across all months | Owner, 31 December 2026 | Live in 0.82 |
| 27 | Cash forecast | Owner, 31 December 2026 | Live in 0.83 |
| 28 | Debt payoff planner | Owner, 31 December 2026 | Live in 0.84 |
| 29 | Money owed to you | Owner, 31 December 2026 | Live in 0.85 |
| 30 | Price rises and yearly cost | Owner, 31 December 2026 | Live in 0.86 |
| 31 | Year in review | Owner, 31 December 2026 | Live in 0.87 |
| 32 | Release test: six months of data and tasks 25 to 31 | Owner, 31 December 2026 | Done |
| 33 | The Left over line is over the columns; the note on the Owed forms has its own row | Found on the live release test, 1 January 2027 | Live in 0.88 |
| 34 | On a phone the actions over a selection stay in one row in the app's own font; the release test on a copy uses that font | Found on the live release test, 1 January 2027 | Live in 0.88 |
| 35 | Debt planner redesigned: one debt-free date, one numbered order, five ways to choose it | Owner, 1 January 2027 | Live in 0.91 |
| 36 | The debt planner counts a repayment that starts next month | Found on the way, 1 January 2027 | Live in 0.91 |
| 37 | The three dots open a floating menu, the same on every screen | Owner, 1 January 2027 | Live in 0.89 |
| 38 | Payees, Beneficiaries, Projects and Categories link to Transactions and Explore, and a transaction links back | Owner, 1 January 2027 | Live in 0.94 (built as 0.93) |
| 39 | Themes: a dropdown in Settings that changes every colour in the app | Owner, 1 January 2027 | Live in 0.96 |
| 40 | Safe to spend, at the top of Home | Owner, 1 January 2027 | Live in 0.90, the extra for debts in 0.91 |
| 41 | Debt progress on Home | Owner, 1 January 2027 | Live in 0.92 |
| 42 | A simpler menu: five places and Manage | Owner, 1 January 2027 | Live in 0.94 |
| 43 | Reminders by email | Owner, 1 January 2027 | Built in 0.95, switched off: waits for the owner's permission |
| 44 | Release tests cover 35 to 43, and everything is reviewed | Owner, 1 January 2027 | Done in 0.97 |
| 45 | Release tests run, gaps fixed, run again until everything passes | Owner, 1 January 2027 | Done on 0.98: the whole run passed on a copy, 64 steps on a computer and 62 on a phone |
| 46 | Factory reset, and the files imported again | Owner, 1 January 2027 | Done, 1 January 2027 |
| 47 | Less text on every screen: short rows, closed groups, explanations behind an "i" | Owner, 1 January 2027 | Budget, Recurring and Debts in 0.99, Forecast, Accounts and Payees in 1.0, the forms and the rest in 1.1: done |
| 48 | Recurring: Confirm all | Owner, 1 January 2027 | Done in 1.2 |
| 49 | Forecast: a line of the balance with its lowest day | Owner, 1 January 2027 | Done, 1.0 |
| 50 | The month in the header offers only what a screen can use: Home and Transactions back from this month; Budget and Recurring back, and up to 12 months ahead. Debts loses the calendar (it only changes Cost of debt) and always shows this month; no arrows while there is a single month | Owner, 1 January 2027 | Done, 1.4 |
| 51 | Forecast counts what is left of the everyday budget and the debt extra, always (no switch); estimates are told apart from what is known, a bill is never counted twice, and the warnings use it | Owner, 1 January 2027 | Done, 1.5 |
| 52 | Debts: the extra is a calculator. It opens on the amount in Budget, trying another saves nothing, and "Use in my budget" opens Budget with it filled in. Beside it: about how much is spare, and a warning when it would take an account below zero before pay day (needs 51 and 53) | Owner (calculator) and suggested (spare, warning), 1 January 2027 | Done, 1.5 |
| 53 | Budget: the debt extra is set here and nowhere else, as a line of its own that Planned surplus takes off; not spending and not a target. Home, Forecast, Alerts and Debts read it from here. The amount saved today moves over | Owner, 1 January 2027 | Done, 1.5 |
| 54 | The menu as one list, no tabs and no headings. Computer and tablet, in this order: Home, Transactions, Accounts, Budget, Recurring, Forecast, Debts, Owed, Goals, Insights, Explore; a thin line; Payees, Beneficiaries, Projects, Categories, Settings. Tablet: icons with names, and the logo. Phone bar: Home, Transactions, New, Budget, More; More is 13 boxes in the same order: Accounts, Recurring, Forecast, Debts, Owed, Goals, Insights, Explore, Payees, Beneficiaries, Projects, Categories, Settings. Alerts stays on the bell, New transaction and Import on their buttons | Owner, 1 January 2027: money only for now | Done, 1.4 |
| 55 | Settings as one page with no inner menu: a row is a name, its value and one control; a press opens the choice (a sheet from the bottom on a phone and a tablet; on a computer beside the list, where one is always open). Your money: currency, everyday accounts, payday, exchange rates, a switch for the daily rates that also turns off. Look: mode, colour dots. Your data: import, copy to the database. Sign-in: Lock now. About: version and health, with the technical details behind it, and Factory reset. Email reminders gets a switch once they are allowed | Owner asked for a redesign, 1 January 2027 | Done, 1.7 |
| 56 | Motivational quotes: a carousel at the top of Home (arrows on a computer and a tablet, a swipe on a phone, dots), in the colours of the theme. Settings, Look, My quotes: show on Home or not, how often it changes (3, 5, 10 or 15 seconds, or every day; 3 seconds to begin with), add as many as wanted (words, and who said it if known), edit, delete. It pauses under a finger or the pointer and never moves by itself when the device asks for less motion. A long quote stays long enough to be read. Lines about the owner's own progress are mixed in when they are true ("You have cleared £1,200 since January"), with a switch of their own. No quotes and no progress: no panel | Owner, 1 January 2027 | Done, 1.8 |
| 57 | Themes: Plum and Graphite go (a device on one of them opens in Ember). Five in all: Ember, Ocean, Forest (green), Indigo (blue-violet), Gold (amber), each in light and dark, held to the same checks as today's. In Forest, money coming in keeps a bluer green of its own, apart from the buttons | Owner, 1 January 2027 | Done, 1.7 |
| 58 | Clean-up, these only: delete `codebase/expense-tracker` and `codebase/data-synchronization` whole (with their files outside git: the pipeline's dev and prod settings and its saved run results); their commands in the `Makefile`; the README and `.gitignore` lines that mention them; all but the latest two reports in `e2e-testing/reports`. `meridian/CLAUDE.md`, which sends Claude to a file of `expense-tracker` before any task, points at Ledger instead. Everything else stays as it is: the old databases in `_volume`, `_do-not-touch`, the worktree, `infrastructure`, `specification`. Nothing of Ledger runs the two folders (checked: jobs, nightly run, CI) | Owner, 1 January 2027 | Done, 2 January 2027 |
| 59 | New transaction: a panel of suggestions: every bill due now, without a limit, and up to five patterns and often used; five cards show at first, a mix of both, and "Show all (12)" opens the rest (on a phone, swipe on); a press fills the form and saves nothing. First what Recurring expects around now (saved, it counts as that one), then patterns seen in what is recorded (same payee and category near the same day of the month, or the same weekday), then the most often used lately. Each says why it is there. Nothing already recorded for this turn is suggested. Monthly: seen in 2 of the last 3 months, within 3 days of the date; weekly: on this weekday in 3 of the last 5 weeks. Choosing a payee narrows the list to what is usual there. A pattern seen 3 months in a row offers "Make this recurring?". Worked out on the server by plain rules | Owner, 2 January 2027 | Done, 1.6 |
| 60 | Forecast covers the next 30, 60, 90, 120, 150, 180, 270 or 365 days (today 30, 60, 90), in the same list; it still opens on 60. Suggested with it: what comes after the next 7 days is one closed line a month; a loan's payments stop when it is cleared and a recurring item at its end date, to be proved by a test over 365 days; the low-balance warnings keep looking 30 days ahead. Built with 51 | Owner, 2 January 2027 | Done, 1.5 |
| 61 | The database answers on this Mac only, not on the whole network (`infrastructure/postgres/docker-compose.yml`). In force once the container is made again, which the owner does | Database review, 2 January 2027 | File done; restart by the owner |
| 62 | Backups hold the whole database, its rules and migration history too; one command proves that a copy can be put back, another puts it back | Database review, 2 January 2027 | Done |
| 63 | One list of rules for every tab: a sync names each row that breaks one before it writes, and the sheet check covers the same tabs | Database review, 2 January 2027 | Done, 1.9 |
| 64 | Postgres: what must have a value has to have one (NOT NULL) | Database review, 2 January 2027 | Done |
| 65 | Postgres: values it may not hold are refused (CHECK): amounts, shares, days, lists of words; counts and days as whole numbers | Database review, 2 January 2027 | Done |
| 66 | Postgres: what the app keeps unique is unique there too: budget periods, valuations, reconciliations, open goals, scopes, request ids; not import refs, which may be used again | Database review, 2 January 2027 | Done |
| 67 | Recurring: skipped days and "not this one" as rows of their own, not lists in one cell | Database review, 2 January 2027 | Done, 1.11 |
| 68 | Owed: what came back in a table of its own, apart from what is owed | Database review, 2 January 2027 | Done, 1.11 |
| 69 | Categories, account types and scopes: each name in one place, in parent lists | Database review, 2 January 2027 | Done, 1.12 |
| 70 | Interest rates and other terms keep their history: from which day each was in force | Database review, 2 January 2027 | Done, 1.13 |
| 71 | A change log: what a row said before it was edited | Database review, 2 January 2027 | Done, 1.10 |
| 72 | An account's currency cannot change under its goals and reconciliations | Database review, 2 January 2027 | Done, 1.10 |
| 73 | Tracking from is a day, in the sheet and in Postgres | Database review, 2 January 2027 | Done, 1.10 |
| 74 | The sync works with only the rights it needs (database roles). A separate login needs a password, so that part is the owner's | Database review, 2 January 2027 | Done, the job only. A separate login is the owner's |
| 75 | One view of the splits of live transactions, used by everything that counts them | Database review, 2 January 2027 | Done, the job only |
| 76 | Tables and unclear columns described in the database itself | Database review, 2 January 2027 | Done, the job only |
| 77 | Columns in a logical order in every tab and table, `id` first and the three times last; the tabs nothing uses removed | Owner, 2 January 2027 | Done, 1.14 (order) and 1.15 (tabs) |
| 78 | The extra for debts is paid around the 15th, so that the owner sees before pay day whether it can be afforded; Home, Forecast and Debts put it on different days | Done, 1.16: a day beside the amount on Budget (15 until changed), used by all three; Debts says from which day to which pay its "spare" is about |
| 79 | Insights said net worth "rose" from nothing when the period began before the records | Done, 1.16: measured from what the records begin with; the weeks before are gaps |
| 80 | The tab `older_transactions` reads like one nobody uses | Done, 1.16: `transactions_archive`, the same tab renamed; the code that removed the seven tabs in 1.15 is out |
| 81 | It is not clear what a figure means, above all Safe to spend beside Planned surplus: an "i" with an explanation wherever one is needed | Done, 1.17: beside every figure that is worked out from others, on nine screens |
| 82 | In the menu of a row, the answers to "Remove?" stand apart: one in the middle, one at the left | Done, 1.17: one line down the left, and the square behind the dots stays inside its row |
| 83 | On a phone, More pressed over such a question in Payees, Beneficiaries or Projects left a page that could not be pressed | Done, 1.17 |
| 84 | A beneficiary's notes are in the sheet and the database, and nowhere on the screen | Done, 1.18: in the form and the opened row |
| 85 | A file exported has another name and other columns than the one imported, so there are two of the same month | Done, 1.18: `0-2027-01-transactions.csv`, with the same columns and Refs; the templates are numbered as the files are |
| 86 | A transaction added in the app has no Ref, so the file and the app cannot be told to match | Done, 1.19: `A2701-001`, and the one it is given in the file takes its place |
| 87 | Paid at the end of the month, Home says "Short this month" until then | Done, 1.19: "£2,500 pay to come on 25 Jan" while the month's pay is expected |
| 88 | An exported transfer in one currency fills `Other amount`, which the file leaves empty | Done, 1.19 |
| 89 | Budget and Recurring overlap, and the planned surplus was too high: card repayments were taken off the targets | Done, 1.20: one sum, income less the budget (bills in it) less the debt repayments |
| 90 | Forecast and Debts counted too little for every day: a target with any bill, and as much as is repaid to cards, was left out | Done, 1.20: each target less its bills still to come, one daily figure on Home, Forecast and Debts |
| 91 | Nothing said that Safe to spend has the month's food and travel still in it | Done, 1.20: a line on Home when it is less than the budget needs until pay |

Order to build 50 to 60, each step released and tested alone: 58; 54, 50; 53, 51 with 60, 52; 59; 55, 57, 56. Left out for now by the owner (2 January 2027): a copy of the nightly backups off this Mac.

Order to build 61 to 76, agreed between the two sessions that reviewed it: 61 and 62, 63, 64 to 66 together, 72, 73, 71, 67, 68, 69, 70, 75, 74, 76. The standard is `documents/standards/database/` of meridian-building-standards. Each: tests, the migration tried on a restored copy, counts and balances equal before and after, then applied and synced by hand.

**Order,** in eight steps, each released and looked at live before the next:

| Step | Tasks |
|---|---|
| A. The standard | 20 (written part), 21 (the icon list) |
| B. Quick fixes | 13, 1, 2, 5, 6 |
| C. Icons | 21 (the rest), 15, 9 |
| D. Forms | 4, 3, 11, then 12 |
| E. Desktop layout and Explore | 14, 7, 8, 10 |
| F. Phone | 18, 19, 22 |
| G. Final pass | 20 (the sweep) |
| H. Reset and test pack | 16, then 17 |

12 comes after 11, which changes the same rows. 17 starts from 16 and must test the finished app.

## How every task is done

1. **Impact first:** what else uses the code, on the server, in the app, in the sync job and in the tests.
2. **Code it.** Words, lists, rules, figures and icon names come from the server; the app only draws them.
   Escape every value put into HTML. Validate before any write to the sheet.
3. **Test it:** unit tests, browser tests, and a look at each changed screen at desktop and phone size, light and dark.
   Add a test that fails without the change. Saving is tried on the made-up copy.
4. **Release:** raise the version, deploy the server, push, watch CI to the end.
5. **Look at it live,** then go to the next one. Update the table above.

Useful commands and limits:

- Unit tests: `node tests/support/run-all.cjs`. Browser tests: `node tests/e2e/support/run-e2e.cjs [names]`
  (the whole suite in three parts at once).
- Made-up copy: `make ledger-stand-in` from the repo root. Its data is invented and every start is fresh.
- No app or API file over 500 lines, except `app/sections/add.js`, which must not grow.
- A new app file goes in `LEDGER_MODULES` in `app/index.html`.
- The version stands in `app/index.html`, `app/sw.js`, `api/app-config.gs` and some tests.
- `api/appsscript.json` is not changed without the owner. Shipped migrations are never edited.

---

## 1. Open on the current month

**Now:** the app opens on Home, but on the last month looked at. It opened on October in December.

**Why:** `app/core/months.js` keeps the chosen month on the device (`lg_month`) and brings it back on every
load until the calendar month changes.

**Wanted:** opening the app's address shows Home on the current month.

**How:** stop bringing the kept month back when the app is opened. Moving between screens keeps the chosen month,
as now. A reload counts as opening, as it already does for the section (0.65). Remove the stored value and the
code that only served it, and delete an old one left on a device.

**Watch for:** the way back from a month the sheet no longer holds, and the change of month at midnight, both in
the same file. Tests that expect the kept month.

**Done when:** choose October, reload, and Home shows the current month. Going from October on Home to
Transactions still shows October.

## 2. New transaction works while the list loads

**Found while fixing it:** a list already on screen stays there, dimmed, while another month loads, and the page ignored every press. That was the
missed press; the missing button is the first load only. Both are fixed.

**Then:** while Transactions is loading there is no New transaction button, so a press there does nothing.
Confirmed on the made-up copy with answers held back 1.5 seconds: the screen had no button at all.

**Why:** in `app/sections/transactions.js` the page head is drawn without its button until the list is there
(`t.status !== 'ok'`); the button's words come with the list's answer (`primaryAction(d)`).

**Wanted:** the button is there at once and works.

**How:** draw it from what the app already holds (the form's options, or the last answer's words), also when the
list failed to load. If the words have not arrived yet, the first load of the app is the only time it may be missing.
Check the other screens with a "New ..." button for the same hole: Accounts, Recurring, Goals, Payees,
Beneficiaries and Projects.

**Done when:** with slow answers, pressing New transaction during loading opens the form, on both sizes.

## 3. Category list opens over the form

**Now:** in New transaction, opening Category pushes the other fields about. Payee and Who for open over the form.

**Why:** the list is part of the form's grid (`.picker` in `app/sections/add-form.js`), and
`app/style/ledger-system.css` lets the open field span five rows.

**Wanted:** it behaves as Payee and Who for do: nothing moves.

**How:** use the shared list in `app/core/combo.js` (0.66) or its placing code, which keeps a list inside the
screen, the header, the dock and a phone's keyboard. Keep the search box, the icons, the group names and the
arrow keys, Enter and Escape. Remove the five-row rule.

**Watch for:** `add.js` may not grow. Recurring uses a plain list for "What it is": leave it, or change it on purpose.

**Done when:** the position of every other field is the same with the list open and shut, at both sizes.

## 4. Payee example text is not a real payee

**Now:** an empty Payee box shows "Corner Grocer" in grey. That is a payee in the list, so the box looks filled in.

**Why:** `placeholder: 'Corner Grocer'` in `api/payees-schema.gs`, for spending.

**Wanted:** words that say what to do, such as "Search or add a payee". Check the word for income too.

**Also:** the new recurring form shows the same example. The import's example column (`api/import-types.gs`) is a
sample of a file and may keep a made-up name.

**Done when:** no form shows a name as the example of a payee.

## 5. Budget offers Copy only when there is something to copy

**Now:** Budget always offers "Copy <month before>", even when that month has no targets. Pressing it answers
"<month> has no targets to copy."

**Why:** `copy_action` in `api/budgets-core.gs` is always sent. `copyBudget_` in `api/budgets-change.gs` works out
how many there are only after the press.

**Wanted:** the button shows only when a press would copy at least one target.

**How:** the server sends `copy_action: null` otherwise; `app/sections/budget.js` already draws nothing for null.
Use one shared rule for the view and the change: a target in force the month before, for an active spending
category, that this month does not already have. Keep the server's messages for a press that comes too late.

**Done when:** no button when the month before has no targets, or this month already has them all; the button
otherwise, and it copies them.

## 6. Confirm keeps Recurring highlighted

**Now:** Confirm on Recurring opens the New transaction form. The trail reads "Recurring > New transaction", but the
side menu highlights Transactions.

**Wanted:** Recurring stays highlighted, in the side menu and in the phone's dock (under More), until the form is
saved or left. The same goes for any other screen that opens this form and is named in its trail.

**Where:** the highlighted entry is chosen in `app/core/nav.js` (`aria-current`); the form knows where it came from
(`state.add.confirming`, in `app/core/state.js`).

**Done when:** the trail and the menu always name the same screen, at both sizes.

## 7. Accounts bars have one length of track

**Now:** in "What you own" and "Held in" the grey tracks have different lengths (240, 221, 221, 254 and 240 px in
one test), so the bars cannot be compared. Budget's "Essential and discretionary" does the same.

**Why:** the track takes what the amount beside it leaves over, and amounts have different widths.

**Wanted:** every track in a card has the same length.

**How:** give the amounts of one card one column. The rows are `.meters > .row` in
`app/style/ledger-system.css`; check every card that uses them.

**Done when:** all tracks in one card measure the same, at both sizes, with long rupee amounts too.

## 8. Settings, Rates text uses the full width

**Now:** the text at the top of Settings, Rates turns to a new line at 53% of the card.

**Why:** `.rate-intro` has `max-width: 76ch` in `app/style/ledger-additions.css`.

**Wanted:** it uses the whole card, as "How this is worked out" does since 0.65. Look for other text with a
`ch` limit: `.sub` (62ch) stands under every title.

## 9. Savings icon carries no currency sign

**Now:** a rupee savings account shows a £ icon.

**Why:** the icon belongs to the kind of account and is stored with the list of account types in the sheet
(`api/lookups-seed.gs`), so it is the same for every currency.

**Wanted:** a savings icon without a currency sign, such as a piggy bank or a safe.

**Watch for:** the live sheet already holds the old icon name. Changing the seed alone does not change the sheet:
its name there is `coin`. Either draw `coin` without the £ (then nothing in the sheet changes), or have the server put the new one in. Check other icons with a £ in them.

**Done when:** the live app shows the new icon for pounds and rupees alike.

## 10. Projects does not repeat "transactions"

**Now:** under the heading Transactions the row reads "0 transactions".

**Wanted:** on a wide screen, where the column has its heading, only the number. On a phone, where there is no
heading, the number with its word. One reads "1 transaction".

**Where:** `api/projects-core.gs`, the projects view beside it, and `app/sections/projects.js`. Look for the same
repetition in Payees and Beneficiaries.

## 11. The Project field always shows

**Now:** New transaction has no Project field, and nothing says why. The live app has no projects, and the field is
hidden until there is one. That was deliberate; the silence was the gap.

**Why:** the server sends no options while there is no project (`projectChoice_` in `api/projects-core.gs`), and
`hasProjects` in `app/sections/project-field.js` then draws no field.

**Wanted:** the field always shows, set to None, on the forms of a transaction, an account, a payee and a recurring
transaction. With no projects its hint says so and gives a way to add one.

**How:** the server always sends the field with None and the words. Choosing "Add a project" opens the New project
form. What was typed in the first form must not be lost: come back to it afterwards with the new project chosen.
If that proves too much, a hint with a link is enough, but it still may not lose what was typed.

**Keep:** a category that cannot belong to a project shows no field. Closed projects are listed only where already used.
Saving with None on purpose is different from saying nothing: the server fills it in only when nobody chose.

**Also use the field in:** the import preview and bulk change, wherever they ask for a project.

**Done when:** with no projects all four forms show it; adding one from there works and keeps the typed values.

## 12. The last field of a form fills its row

**Now:** when the last row of a form is not full, its last field keeps its normal width and the rest is blank.
Owner's words: "description or notes covers 50% span while rest 50% is blank. It should show full in that case."

**Rule:** the last field of a row that is not full fills the rest of that row. In every form.

Measured at 1920 wide:

| Form | Field | Width used |
|---|---|---|
| New transaction, Income, Transfer, Adjustment | Description | 50% |
| New transaction, Spending, with no projects | Description | 50% |
| New recurring transaction, with no projects | Payee | 75% |
| New recurring transaction, with projects | Project | 50% |
| New account, with no projects | Your share | 75% |
| New payee | Name | 50% |
| New payee, with projects | Project | 50% |
| New goal | Reach it by | 50% |
| New beneficiary | Birth year | 24% |
| Import, every kind | What to import, and File | 50% |

Task 11 changes some of these rows, so do 11 first, then measure again.

**Not measured yet, so check them:** the edit form of each of these, revalue, reconcile and close on an account,
a new category, bulk change, Export's choices, every kind of account and of goal (their fields differ), and widths
between phone and desktop.

**Where:** the grids are `.form`, `.add-form .form`, `.acc-form .form`, `.form-card .form` and `.form-card.imp` in
`app/style/`. Prefer one rule for all of them. Fields come and go while typing, so it must hold without a list of cases.

**Done when:** a browser test opens every form in every kind and finds no row with more than a gap left blank.

## 13. Made-up names in examples and tests

**Wanted:** every example text, sample and test uses made-up names, such as "Rent - Example Street".

**How:** the owner's list of names to look for is not in this repo. Run the search on what is about to be committed, every time.

## 14. Explore: custom dates in a small box

**Now:** choosing Custom dates in Period adds From and To on a second row, where they stay.
Owner's words: "It should ask then and there and after selection it should be hidden or removed to preserve the
list of filter alignment."

**Wanted:**

1. Choosing **Custom dates...** opens a small box at the Period control, over the page, with From, To and Apply.
   Nothing on the page moves.
2. Apply closes it. The filters stay on one row, and Period itself shows the range: "15 Nov to 30 Dec 2026".
3. Choosing Custom dates again opens the box with those dates.
4. Escape, or a press elsewhere, closes it and changes nothing: Period goes back to what it was.
5. The same on a phone, clear of the keyboard and the dock.

**Where:** `_dates`, `datesSpan` and the date handling in `app/sections/explore.js`; `EXPLORE_CUSTOM`,
`exploreSpans_`, `exploreDates_` in `api/explore-core.gs`; `api/explore-view.gs`.

**Watch for:**

- A browser's own list does not report choosing the same option twice, so step 3 needs an answer: for instance the
  range as an option of its own, with Custom dates below it.
- Choosing Custom dates now asks the server for this month so far straight away. It should ask only on Apply.
- Apply is refused in place, with words, when From is after To or a date is missing.
- The guard against asking again while drawing (`_drawing`, 0.66) was for the dates on the page. Remove it if unused.
- Drilling into a row, filters and Back must keep the range.

**Done when:** the filters stand in the same place before, during and after, and the figures are those of the range.

## 15. Category icons everywhere

**Now:** Home ("Where it went"), Transactions and Categories show a category's icon. Explore, Budget and Insights
(Spending by category, What changed) do not. Owner's words: "make it standard."

**Wanted:**

- Everywhere the app lists categories, each shows the icon set on Categories.
- In Explore, the other groupings show their own screen's icon: payee, account, beneficiary, project.
- Budget: the icon on each group (Housing, Food). Subcategories stay indented without one, unless the owner asks.
- Insights: in the figures, and beside the bars where there is room. Decide after a look at both sizes.

**How:** the server sends the icon's name with each row (`explore-core.gs`, `explore-view.gs`, `budgets-core.gs`,
`insights-core.gs`), from one shared function, with one fallback for "none" rows such as No payee or No project.
The app draws it with `chip()`. Months that come back as monthly totals have the same icons.

**Watch for:** sizes of answers and the cache; column alignment in `.rt` tables; two of these API files may be near 500 lines.

**Done when:** a test goes through every list of categories and finds the icon Categories has.

## 16. Factory reset button

Owner's words: "on settings -> data - Add factory reset button that should wipe out all data from google excel sheet
and database. Add a confirmation too."

**Now:** only a command does it: `make reset` (`jobs/sync/reset.py` and `api/reset-core.gs`), behind a switch in
the environment, a switch on the server (`LEDGER_RESET_ALLOWED`) and typed words. The app has no button.

**The limit:** the database is on the owner's Mac, and the app cannot reach it. So it takes two steps:

1. **The sheet, at once.** The button clears it and leaves a mark, "reset asked for", with an id.
2. **The database, at the next sync.** The sync looks for the mark before anything else. It backs the database up,
   empties it, then clears the mark and carries on.

Until step 2, Settings, Data says: "The database will be cleared at the next sync."

**Confirmation:** a box that names what goes, with counts ("75 transactions, 9 accounts"). The set phrase is typed
out and the PIN is entered again. The button works only when both are filled in. Cancel is the default.

**Goes:** transactions and their splits, accounts with their terms, valuations, checkpoints and reconciliations,
payees, recurring, budgets, goals, projects and reports. The lists, categories and beneficiaries among them, go back
to the starting set.

**Stays:** settings, exchange rates, the sign-in log and the error log, as `make reset` does.

**On the server:**

- An action of its own, sharing the clearing code with `reset_data`. `make reset` keeps its own switches.
- Order: session, lock, the words, then `checkLocked` before `checkPin`. A wrong PIN counts as a failed try.
  The PIN is never logged.
- The mark is written before the first row goes, so a run cut short is still known. The same request sent twice is
  answered as done (as with `RESET_LAST_PROPERTY`).
- The data version and epoch move, so no screen or cache shows the old data.

**In the app:** changes waiting to be sent, on this and on any other device, must not be sent into the empty sheet.
Kept screens are thrown away. When the page is served from the Mac (`make ledger-serve`) Settings has Sync now, so
the database can be cleared straight after the sheet there.

**In the sync:**

- With the mark set, nothing is pulled, verified, pruned or restored before the database has been emptied. The danger
  is the opposite order: old months coming back from the database, or the sync taking an empty sheet for a damaged one.
- The backup goes first and must have worked, or the sync stops with nothing emptied. It goes in a folder git ignores.
- A run cut short between the steps can be run again. `reset.py` already has a pending id of its own
  (`RESET_PENDING`): use one idea for both.
- Entries made after the reset and before the sync are new data and must survive.

**No undo in the app.** A version of the sheet named beforehand (File, Version history) is a second way back; the README's
*Going live* already asks for one. The backup lacks whatever was entered after the last sync; the box should say so.

**Test:** only on the made-up copy and the test database. Update the README (it says the app has no button).

**Done when:** on the copy, reset then sync leaves both sides empty and equal; an entry made in between is kept;
a wrong phrase, a wrong PIN and a second press each do no harm; a cut at every step recovers.

## 17. Release test pack

**Purpose:** the end-to-end test run before every release.

**Place:** `/Users/rohitphular/Data/personal/codebase/meridian/meridian-fulcrum/e2e-testing` (from the repo root:
`e2e-testing/`). One file or several, with a short guide and one command to run it.

**Decided by the owner:**

- It runs against the **live app and the prod sheet** for now, because the app is not in real use yet.
- It starts from a **factory reset**, a clean slate.
- **No check** of what the sheet holds before clearing it: "no need of safeguards".
- It covers create, read, change and delete for **every entity**, checks **every calculation** and **every operation**.
- It runs in **Chrome at desktop size and again at phone size** (Chrome's phone emulation, with touch), each time in
  full and from a clean slate.
- It checks **both logic and UI**.

**Before real data goes in (planned 1 January 2027): remind the owner.** From then on a run would wipe it, so the pack
needs another target first, such as a test sheet or the made-up copy.

### What it goes through

1. **Reset,** then every screen in its empty state.
2. **Each entity: add, see it, change it, delete or close it, and see it gone or closed.** Projects, beneficiaries, accounts
   of every kind (pounds and rupees, a shared one, a debt), payees, categories, recurring transactions, transactions
   (spending, income, transfer, adjustment), budget targets and goals.
3. **The other operations:** splitting between people, a new payee while typing, confirming and skipping recurring,
   revaluing and reconciling an account, closing and reopening, moving and merging payees, bulk change, Show Transactions on an account,
   import of each kind of file (and the same file twice; desktop only, task 18), export (desktop only), search and filters, months, custom dates, settings,
   alerts, lock and sign-in, and entries made offline and sent later.
4. **What must be refused:** missing and wrong values, deleting something in use, closing an account that holds money.
5. **Calculations,** against figures worked out by hand and written in the pack, never against the app's own answer:
   balances, net worth (shares and currencies), Home, budget and planned surplus, debts and their cost, goals and their pace,
   each Insights view, Explore in every grouping and period, exchange rates, month totals.
6. **The same figure in two places is the same:** Home, Insights, Explore, Budget and the list of transactions.
7. **The database:** a sync, then sheet and database compared; the figures again after older months have left the sheet.

### UI checks

- **Automatic, on every screen and form, light and dark:** nothing cut off, overlapping or scrolling sideways; no half-empty
  form rows (task 12); icons present (task 15); equal bar tracks (task 7); buttons big enough to tap; the right menu entry
  highlighted; every screen follows the standard of task 20; no errors in the browser.
- **By eye:** a screenshot of every screen at both sizes, looked through before each release.

### How it is built

- Build on `tests/e2e/support/browser.cjs` and what the present browser tests have learnt, but press real buttons and read the
  screen, as a person would.
- The owner **types the PIN** when a run starts. It is never kept in the pack, a log, a screenshot or the repo.
- Made-up data only, and dates worked out from today, so the pack passes in any month.
- Each step stands in a report as pass or fail, with a screenshot of a failure. Reports and screenshots are ignored by git.
- A live answer takes 3 to 4 seconds, so a full run is long. Parts can be run alone, and a failed step says what was expected.
- Everything it adds is recognisable as test data. It leaves the sheet as it found the clean slate: empty.

**Limit:** Chrome's phone mode is not an iPhone. The keyboard and Safari can differ, so a short look on a real phone stays
part of a release.

**Done when:** the pack passes in full at both sizes on the live app, and a fault put in on purpose makes it fail.

**Where it stands (31 December 2026):** built in `e2e-testing/` (its README is the guide). On the made-up copy it passes in
full at both sizes, also with the date set to 1 January and 1 March. A wrong share in net worth and a button over
another were put in on purpose and each failed at the step it belongs to.
On the live app (0.78) it passed in full on 31 December 2026: 106 steps, none failed, 85 minutes. Two earlier live runs that day
stopped part way and led to 0.78 (a long run of changes signed the owner out; a kept transaction was not sent again after a busy
server). Its pictures, looked through by eye, showed a description twice while selecting on a phone: put right in 0.79, and the pack
now checks for it. Before the next live run it needs another target: real data goes in on 1 January 2027.

## 18. No Import or Export on a phone

Owner's words: "Import option on modules should be hidden on the phone as imports are only possible via browser." Then: "same goes for export too."

**Now:** a phone shows Import on every screen that has it, and it takes a good part of the first screen. Export is on
Transactions, under More.

**Wanted:** at phone size there is no way into Import: not on Accounts, Budget, Recurring, Payees, Beneficiaries and
Projects, not on Transactions (Import statement, under More), and not in Settings, Data (the Import from CSV card).
The same for Export, wherever it is offered. What is left on Transactions is laid out by task 19.
Desktop and tablet keep it as it is.

**How:** one rule for all of them, at the width where the app takes its phone layout (under 720 px), so a narrow browser window
hides it too. The buttons left behind take the freed space: no half-empty row (task 12).

**Watch for:** empty screens and messages that offer or mention an import; a window made narrow while an import is open
must not lose it; the phone tests of the import and the export.

**In the pack (17):** imports are tested at desktop size only. Export too. The phone run checks that neither shows.

**Done when:** a browser test goes through every screen at phone size and finds no Import and no Export, and at desktop size finds them all.

## 19. Phone: buttons take less room

Owner's words, with a picture of Transactions on a phone: "These button on screen are occupying lot of space. you need to
think when it comes to mobile device."

**Now:** on Transactions the title, a full-width New transaction, the kind and the search, then Select and More take
four rows, about 300 px with the header, before the first transaction. New transaction is there twice: the round New
button in the dock does the same. Other screens are alike: Recurring and Beneficiaries stack two full-width buttons,
and Budget stacks its two buttons and a form of four rows.

**Wanted:** on a phone the content starts as high as it can, and nothing that can be done now is lost.

**Proposed, one pattern for every screen:**

1. **Title row:** the title on the left; on the right small icon buttons, at most two: the screen's own add (+) and "..." for the rest.
2. **Transactions:** no New transaction button, as the dock has New. "..." opened a short menu with Select and Recently deleted; since 0.74 Select stands there itself.
3. **Accounts, Recurring, Goals, Payees, Beneficiaries, Projects:** the wide "New ..." button becomes a + in the title row,
   with its full name for screen readers. An empty screen keeps the wide button with its words, as nothing else is there.
4. **Budget:** the target form is folded behind one "Set target" button. Copy goes under "...".
5. **One row for finding:** filter and search side by side, as on Transactions now. Payees uses two rows today.
6. Categories: Collapse all goes into the title row or beside the search.

**Rules:** at least 44 px to tap; the menu opens over the page and moves nothing; it closes on Escape and on a press elsewhere;
the keyboard's place goes back to its button. Under 720 px only: desktop and tablet stay as they are.

**Watch for:** task 2 (the dock's New must work while a list loads); task 5 (Copy may not be there); task 18 (Import and Export are gone,
so "..." may be empty and is then not drawn); selection mode, which has its own bar; long titles and 320 px wide phones; tests
that press these buttons at phone size.

**Done when:** on a 390 px wide phone the first transaction shows at least 100 px higher than now, every other screen has at most
one row of controls under its title, and a browser test finds every action still reachable. Look at all screens, light and dark.

## 20. Every screen built the same way

Owner's words: "There should be consistency among all the screens to have better look and feel and this is applicable for
both browser and mobile version."

**Now:** the screens share their parts, but not the order or the words. Seen on 30 December:

| What | How it differs |
|---|---|
| Save button of a form | "Add account" and "Add goal" have a plus; "Add payee", "Add project" and "Add beneficiary" a tick; recurring says only "Add" |
| Leaving a form | "Cancel" on most, "Back to Recurring" when confirming, "Back to Budget" on import |
| "How this is worked out" | Above the search on Projects and Beneficiaries, below it on Payees and Categories |
| Figures at the top | A strip on Accounts, Budget, Debts, Recurring, Beneficiaries and Explore; none on Payees, Projects and Goals |
| Line under a form's title | "Only the name is needed" on some, nothing on others |
| Month control in the header | Shown on New recurring transaction, not on New transaction |
| Filter labels | "Show", "Period" on Insights and Explore; no label on Transactions and Payees |
| Icons in rows | On most lists; none on Explore, Budget and Insights (task 15) |
| Fields in a form | Two or four to a row, with odd gaps (task 12) |

**Wanted:** one standard, written down, that every screen follows, at desktop and at phone size.

**The standard, proposed:**

1. **Page, from the top:** title with one line under it, actions on the right; figures; filter and search in one row; notes
   ("How this is worked out"); the list. A part a screen does not need is left out; the order never changes.
2. **Actions:** the main one first, filled; the others outlined, in one fixed order. On a phone the pattern of task 19.
3. **Lists:** icon, name with a line under it, columns, amount on the right, "..." at the end. Same height and spacing.
4. **Forms:** the same grid, the last field fills its row, hints under fields, then save and Cancel. One icon and one wording for
   saving a new record ("Add account") and one for a change ("Save changes").
5. **Words:** the same word for the same thing on every screen, sent by the server.
6. **Empty, loading and failed:** one look for each.
7. **Lists to choose from, date boxes, menus and confirmations:** one look and one behaviour (tasks 3, 14, 19).
8. **Space, corners, letter sizes and colours:** only from the shared values in `app/style/`, in light and dark.

**How:**

- **First, before the other tasks:** go through every screen and form at both sizes, side by side, and finish the table above. Write the
  standard in the README. Tasks 1 to 19 then build to it.
- **Last, before 16:** a sweep that brings the remaining screens into line, by changing the shared parts (`app/core/ui.js` and
  `app/style/`), not each screen.
- Remove styles that only one screen used.

**Watch for:** consistent does not mean identical: Home and Insights are not lists and keep their own middle part. Keep the way
things work that people have learnt, unless it breaks the standard.

**Done when:** a browser test checks the order of the parts, the spacing, the buttons and the row pattern on every screen at both
sizes, a sheet of all screens side by side looks like one app, and the pack (17) carries that test.

## 21. One icon, one meaning

Owner's words: "Use of icons is very very important and icons should be consistent to have better user experience."

**Rule:** a thing or an action has one icon, everywhere, and an icon stands for one thing.

**Now** (read from the code and the screens on 30 December; finish this list first):

| What | How it differs |
|---|---|
| A payee | A shop in the menu, a question mark when its kind is not set, a dot for "No payee recorded" |
| Saving a new record | A plus on some forms, a tick on others |
| Copy (Budget) | A calendar, which says nothing about copying |
| Coins | Exchange rates in Settings, and Net worth on Accounts |
| Magnifying glass | Every search box, and the Explore screen in the menu |
| Savings account | A coin with a pound sign, for rupees too (task 9) |
| Categories | Icons on some lists, none on others (task 15) |
| Accounts wallet | The Accounts screen, and the group Cash & Bank inside it |

**Wanted:**

1. **One list of icons** in one place: each screen, kind of record, action and state with its icon. Written in the README, and
   used by the server and the app, so nothing picks its own.
2. **Records:** a payee, account, category, beneficiary, project or goal shows the same icon in its own list, in Explore, Insights,
   Budget, Home, Alerts, forms, lists to choose from and pages of its own.
3. **Actions:** add, edit, delete, save, cancel, copy, import, export, repeat, restore, close and more each have one icon, with the same
   word beside it. On a phone, where some buttons are an icon alone (task 19), each has a name for screen readers.
4. **States:** done, to do, late, a warning and a failure each have one icon and one colour, and always words too.
5. **Not set** has one icon, the same for payees, categories and projects, and is quiet.
6. **Same drawing:** one size for each place, one line thickness, one kind of background, light and dark.
7. **No icon that only decorates.** One that repeats the word beside it without helping is left out.

**Open choices, to settle when the list is written:** Explore needs an icon other than the magnifying glass, such as a compass. Coins stay
with one of rates and net worth. A new payee's kind is often not set, so its icon should be the shop, not a question mark.

**Watch for:** the icons of categories and kinds of account are stored in the live sheet, so changing the starting list does not change
them there (see task 9). The owner may have changed a category's icon: keep it. Names drawn but not used can go.

**Done when:** a test reads the list and fails when a screen uses an icon that is not in it or uses one for something else, and a sheet of
every icon with its uses, at both sizes and in both themes, has been looked at.

## 22. Phone: rows spread evenly

Owner's words, with a picture of the key under Home's bar on a phone: "there is space in the right side rather than evenly
distributed. you need to ensure it is corrected for all the screens / sections."

**Now:** the four words under the bar (Spending, Debt repaid, Invested, Left over) wrap to two rows of different lengths, bunched to the
left. The second column does not line up and the right side is blank (87 and 110 px at 390 wide).

**Why:** `.legend` (`app/style/ledger.css`, `.home-top .legend` in `ledger-pages.css`) is a line that wraps, so each item is as
wide as its words.

**Wanted:** two equal columns across the full width, lined up. On a wide screen one row, as now.

**The others.** Every screen was measured at 390 wide with sample data, looking only for items that wrap to more rows:

| Screen | What |
|---|---|
| Home | The key under the bar (above) |
| Insights, Debt | The two buttons "What you owe" and "Repaid and what it cost" stand one above the other, each as wide as its words |
| Categories | The badge under a long name (87 to 136 px blank): text that wraps, so leave it unless it looks wrong |

Seen by eye in the same screenshots, single rows that fill only part of the width:

| Screen | What |
|---|---|
| Transactions | Select and More on the right, blank on the left (gone with task 19) |
| Categories | Collapse all alone on the right (task 19) |
| Recurring | Expected income alone in its row, with a blank half beside it, above two others |

**Not looked at yet:** the forms, a payee's and a project's own page, account actions, selection, Alerts with many kinds, Export and import
(gone from phones with task 18), other widths (320 to 430), and long rupee amounts.

**Rule for every screen on a phone:** items of one group stand in equal columns over the full width. Two, or four as two by two. An odd one
out fills its row. Words do not decide the width. Buttons in a row share it equally. This belongs in the standard of task 20.

**Watch for:** each item of the key opens its transactions and must stay 44 px to tap; long amounts in rupees; large letters set on the phone.

**Done when:** a browser test measures every group on every screen and form at 320, 390 and 430 wide and finds no blank end, and the pack (17)
carries that test.

---

## 25 to 32. The seven features agreed on 31 December 2026, and their tests

One at a time, in this order, each released and looked at live before the next.

**What they all have to respect:** the sheet holds the last three months and this one; older months are only in Postgres and in what
the sync writes back. A figure must read the same before and after its month leaves the sheet. No new permission is asked of Apps Script.

### 25. Nightly sync and backup

- `make ledger-nightly-on` has the Mac run the sync each night, then write every table to a dated folder beside the factory-reset copies
  (`jobs/backups`, never committed). `make ledger-nightly-off` stops it.
- Skipped, with the reason kept, when the jobs' code has changes that are not committed, when Postgres is not running, and when a sync is
  already going. A refused sign-in is never tried again: three lock the address.
- Only nightly folders are ever removed, and only past the number kept.
- Alerts says so when the last finished sync is some days old.

### 26. Search across all months

- Transactions gets "All months". Months that have left the sheet come from a tab of their own that the sync writes whole each time and
  only this search reads. Those rows can be read, not changed.
- Dates carry their year. The count, the cap, selecting and the empty text all make sense for more than one month. A factory reset clears the tab.

### 27. Cash forecast

- Each open bank or cash account from today's balance, over 30, 60 or 90 days, moved only by recurring items still expected
  (an occurrence that is confirmed, recorded or skipped is not counted). Overdue ones count today. Both sides of a transfer move.
- Says the lowest point and when, warns below zero, in Alerts too. Says that everyday spending is not in it.

### 28. Debt payoff planner

- An extra amount a month gives, for each debt, the new end and the interest saved. Both sides come from one calculation.
- The amount goes in the body of the request, never in an address. A debt with no rate, no repayment, or a repayment below its interest says so.
- Pay first: the highest rate, as Debts already orders them, and why in one sentence.

### 29. Money owed to you

- A tab of its own that is never pruned (migration 0015): who, how much, since when, for which transaction; each payback against it, in parts if need be.
- Spending, income and net worth are not changed by it, and the screen says so.

### 30. Price rises and yearly cost

- The latest confirmed amount of a recurring item against the one before (or the expected amount when that one has left the sheet).
- What subscriptions cost in a year, and all recurring spending beside it.

### 31. Year in review

- One page for a chosen year: income, spending, debt cleared, interest paid, change in net worth. In January it opens on the year just ended.
- Net worth is measured from the first month with data, so opening balances are no gain.

### 32. Release test

- Six months of data with months behind a real cut-off and reports written, so 26 and 31 are tested on the hard path.
- Figures worked out from the day of the run, and tried on a December day and a January day.
- From 1 January 2027 it runs on the copy only: the live app holds real data.

---

## 35 and 36. The debt planner, redesigned

Replaces the screen of 28. Agreed with the owner from a working sketch on 1 January 2027.

**Why.** Today each debt is answered as if the whole extra went to it alone. The answers cannot all happen, and none gives a debt-free date.
The right-hand column changes meaning from row to row: money saved on one, a date on the next.

**What it shows**

- At the top: the debt-free month, the interest from now, and what the extra saves against no extra.
- One instruction: which debt gets this month's extra.
- One numbered list in the order the debts are paid, each with the month it clears. When one clears, its repayment moves to the next.
- It sits at the top of Debts, above the boxes.

**What the owner can set**

- The extra each month.
- Pay first, a dropdown, with the debt-free month and interest beside each choice:
  1. Highest interest (the default).
  2. Frees up cash soonest: the least owed for the size of its monthly repayment; those with no repayment last.
  3. Smallest debt.
  4. Family and friends. An account needs a way to say so; the app must not guess from names.
  5. My own order: debts moved up and down the list.
- Leave out: any debt. A mortgage starts left out. A debt left out is still listed.
- Pay by: a month for a debt with a deadline, such as a tax. It holds whichever order is chosen.
- The choice, the order, the debts left out and the pay-by months are remembered.

**Rules**

- All of it is worked out by the server; the screen only draws it.
- Every currency is one pot at today's rate, and the screen says so.
- Payments that never clear a debt say so; no date is made up.
- What goes to a card is its repayment, not new spending put on it.

**36.** `payoffDebts_` leaves out a schedule whose start is after today, so a debt with its first repayment next month reads "no monthly repayment".
Count it from the month it starts.

**Test:** server tests for the five orders, a start next month, a pay-by month that can and cannot be met, two currencies, a debt left out and one never cleared; the screen on desktop and phone.

---

## 37. The three dots open a floating menu

Before 35: the planner's list uses the same menu.

**Why.** The buttons open inside the row, so everything below it jumps, and in a card they open far from the dots.

**Where.** Accounts, Debts, Goals, Owed, Recurring, Payees, Projects, Beneficiaries and Categories. Transactions opens its buttons on a tap and has no dots: it gets them.

**The menu**

- One shared part in `app/core`, used by every screen. It floats under the dots, in line with the right edge of the card; upwards when there is no room below. Nothing on the page moves.
- One action a line: an icon and one word. Delete and Remove are last, in the danger colour, under a thin line.
- It closes on a choice, a click elsewhere, its row being scrolled out of sight, or Escape, which puts the keyboard back on the dots.
- The dots are a button of their own. Arrow keys move through the menu. On a phone it is the same menu with taller lines.

**The words,** from the server as now:

| Now | In the menu |
|---|---|
| Show Transactions | Transactions |
| Add valuation | Value |
| Merge into… | Merge |
| See what it cost | Costs |
| Expect again | Unskip |
| Not this one | Unlink |
| Edit, Repeat, Skip, Retire, Reconcile | No change |

Any other action of more than one word gets one word too. A screen reader says the same word, and that the menu is "Actions for" the row: a name that differs from what is drawn cannot be used by voice.

**Details are not actions.** A click on the row shows its details where it has some (recent spending, facts). Where it has none, it opens the menu.

**Questions.** Delete, Remove and Retire ask in the same floating box; Merge picks its payee in it.

**Confirm on Recurring stays a button on the row.** It is used most.

**Test:** every screen on desktop and phone: no row below moves, the last row on a page opens upwards, the keyboard alone can do all of it, and every action still does what it did.

---

## 38. Links to what was spent, and back

After 37: the links are in its menu.

**Today.** The page of a project links to Transactions (one month) and Explore. An open beneficiary links to Transactions (the month in front). Payees and Categories link to neither, and a transaction does not link to any of the four.

**Out.** Two items in the menu of every payee, beneficiary, project and category:

- Transactions: the list for that one alone, over all months, since one month is often empty. The screen says what it is narrowed to and can show everything again.
- Explore: that one as its filter. It can already filter by all four.

Insights is left out: its views compare everything, not one payee.

**Back.** In the details of a transaction, its payee, beneficiary, project and category each open that one on its own screen.

**To build**

- Transactions takes a payee as a group, beside category, project and account (`api/transactions-group.gs`); a merged payee counts as the one it was merged into.
- A beneficiary, a project and a category over all months, by the way 26 searches them.
- The links on the page of a project and under an open beneficiary lead to the same lists.
- Nothing recorded: the links are still there, and the list says it is empty.

**Test:** each link from each screen, desktop and phone: the total in Transactions is the total on the row it came from, the browser's Back returns to that row, months behind the cut-off are in, and a retired or merged one works.

---

## 39. Themes

The last one built: the others add parts that a theme has to cover.

**In Settings, Appearance**

- Mode: Light, Dark, or Match device. Today the sun and moon button is the only way, and once it is used the app stops following the device. The button stays.
- Theme: a dropdown, each choice with a sample of its colours. Ember (as now), Ocean, Plum and Graphite. It changes at once and is remembered on the device.

**A theme changes everything** (the owner's decision): background, panels, lines, text, buttons, menus, icons and their tiles, badges, charts, graphs, progress bars, the logo in the app, the loading screen and the window's bar.

**Each theme is a full palette,** in light and in dark, not one colour swapped:

- Spending, income, debt and investments each have a colour of their own in every theme, the same one on every screen of that theme.
- The colours of a chart are chosen as a set, so that lines and slices side by side can be told apart, by a colour-blind reader too.
- A warning and an error still look like one, and never like a plain button.
- Text is readable on everything: 4.5 to 1 at least.

**To build**

- Today `--ember` is both the app's own colour and the colour of spending. They become two tokens first, with no change on screen.
- Every colour comes from a token; a test fails on a colour written anywhere else. Charts read the tokens, and redraw when the theme changes.
- The palettes are in Ledger only: `expense-tracker` has its own copy of the tokens and is not touched.
- The theme is applied before the first paint, as the mode is now.
- Printing stays black on white.
- Not possible: the icon of the installed app on a phone or a desktop does not follow the theme.

**Before building:** the owner sees the four palettes on Home, a chart and a form, in light and dark.

**Test:** contrast and chart colours measured by a script for all eight palettes; every screen looked at in each, on desktop and phone.

---

## 35 to 46. The order

37, 40, 35 with 36, 41, 38, 42, 43, 39, then 44, 45, 46. Each of 35 to 43 is released and looked at live before the next.

**Not wanted by the owner:** fixed bills that record themselves (each one is still confirmed by hand), and a guided weekly check-in.

### 40. Safe to spend

- One figure at the top of Home: what the everyday accounts hold, less what is due from them before the next pay day and the extra for debts, and what that is a day.
- It names the day it runs to and what it took off. Below zero, it says how much is missing and on which day.
- From the same calculation as Forecast, so the two never differ. The owner says which accounts are for everyday spending, and which income is pay.

### 41. Debt progress on Home

- The debt-free month, what has been cleared since the start, and how far ahead or behind the plan.
- From the planner of 35, with the choices remembered there.

### 42. A simpler menu

- Home, Transactions, Plan (Budget, Recurring, Forecast, Goals), Debts (with Owed) and Insights (with Explore). Manage holds Accounts, Payees, Beneficiaries, Projects, Categories and Settings. Alerts stay on the bell.
- The same places on a desktop and a phone. Every old link still opens its screen.

### 43. Reminders by email

- A bill due tomorrow, and an account about to run short. One email a day at most; none when there is nothing to say. Off until it is turned on in Settings.
- It needs a new permission in `api/appsscript.json`, which the owner gives. It goes to the owner's own address, which is never written in this repo.

### 44. Tests and review

- The release test pack covers 35 to 43 on a desktop and a phone, with made-up data only.
- A review of everything: each screen at each size and in each theme, the code, the words, the docs, and old links.

### 45. Run, fix, run again

- On a copy only, never the live app while it holds real data.
- Every gap is fixed and gets a test, then the whole pack runs again from the start. Done when one full run passes with nothing changed after it.

### 46. Factory reset and import

- Only after 45. The files are first brought up to that day's balances; a transaction recorded before then is exported if it is to be kept.
- The debt plan and the two choices of Safe to spend are kept by account id: they are entered again after the import, and the type Family & Friends is set in the private files first.
- A backup is made and checked. The owner does the reset. The files are imported, every balance is compared with them, and the sync is run.

### 47. Less text on every screen

- The rules are in SCREENS.md, under Lists and A screen, from the top. Nothing is lost: what left a row is said when it is pressed.
- In this order: Debts, Budget, Recurring; then Forecast, Accounts, Payees; then the forms, Insights and the rest.
- The form for a transaction asks for the amount, category, account and payee; the rest is under More details, filled in where it can be.

### 48. Confirm all

- On Recurring, over what waits to be confirmed. It lists what it will record and records nothing until it is pressed.
- One that may be recorded already, has no amount, or is in two currencies is left out and named: it is confirmed by itself.

### 49. The line of Forecast

- All bank and cash accounts together, day by day, with the lowest day marked. Under it the next seven days; the rest is one closed line.

---

## Seen in the same test, not on the list

For the owner to add if wanted:

- Typing part of a name in Payee and pressing Escape leaves it there, and saving would add it as a new payee.
- On a wide screen Accounts has an empty space under Investments, beside Liabilities.
- Budget's Progress bar shows the share of spending when there is no target, which can be taken for progress.
- Alerts cover this month and the last only, while Recurring still shows older ones to confirm.
- Explore's "A month on average" counts only months that have records, and says so only under How this is worked out.
- On a phone, *Who for* shuts by itself if it is opened before the app has remembered what was last chosen for the payee.
- *Turn on the daily fetch* in Settings, Rates cannot be turned off again in the app.
- Explore takes 3 to 4 seconds a change on the live app. The server's own part is about half a second.
