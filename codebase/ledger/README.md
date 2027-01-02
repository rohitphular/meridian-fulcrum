# Ledger

Ledger is a personal finance ledger for one household: accounts in more than one
currency, every transaction against a category, and debts with their terms. It is a
web page you can install on a phone (vanilla JavaScript, served by GitHub Pages) in
front of a Google Apps Script backend that keeps everything in one Google Sheet. A
small Python job on this computer copies the sheet to Postgres, keeps the sheet to
the current month and the three before it, and writes the all-time reports.

**Running it day to day:** [`RUNBOOK.md`](RUNBOOK.md) is the owner's short guide: what
runs where, setup, releasing, syncing, the checks, the keys, and what to do when
something goes wrong. This page explains how each part works.

It answers six questions:

| # | Question | Screen |
|---|---|---|
| 1 | What do I owe? | Debts |
| 2 | What do I pay every month? | Debts, Recurring |
| 3 | Where does my income go? | Home |
| 4 | Am I short or in surplus? | Home |
| 5 | When does each debt end, and what does that free up? | Debts |
| 6 | Am I on track this month? | Budget |

Those are about this month. **Insights** (since 0.31) is about the months together:
whether spending stays under income, where the money goes, what changed this month,
who gets it, whether net worth is growing, and what the debt costs.

On Home, `Left over = Income − Spending − Debt repaid − Invested`. A repayment to a
card or to buy now pay later is counted once: what was bought on it is already in
Spending, so the repayment is not in Debt repaid (Home says how much was paid to those
accounts, naming them by their labels, in a sentence under the tiles). Repayments to
loans and mortgages are Debt repaid. The same rule on the other screens: Debts leaves
those repayments out of Monthly repayments and says how much they are; Recurring leaves
a recurring repayment to a card out of Commitments only as far as recurring spending on
that same card covers it, and counts the rest; Budget's Debt repayments leave out the
same part, for what was bought is in the budget already. Nothing is taken off a target
for a repayment to a card (since 1.20).

Interest and fees are counted once too (since 0.38). Interest or a fee **added to a
loan or mortgage itself** is Spending on the day it is added, and the repayment that
later covers it would take the same money off Left over a second time. So, debt by
debt, a month's repayments are Debt repaid only for what is over the interest and fees
added to that debt in that month; Home says how much was left out, in a second sentence
under the tiles (`cost_repaid`). Interest paid from the bank is money that left the
bank on its own, and changes nothing. Insights uses Home's figures; Recurring and
Budget's planned surplus leave a recurring repayment out of Commitments as far as it
pays recurring interest added to that same debt, and say so; the `monthly-summary`
report carries `cost_repaid`, and the Python job works it out by the same rule
(`jobs/views/figures.py`). Debts is unchanged: Monthly repayments is what leaves the
bank for each lender, and Cost of debt is beside it, never added to it.

Rules that are settled (the reasons are in `specification/progress.md`, 0.38):

- **Every amount is converted at the rate of its own day, or the latest one before
  it.** There is no fixed rate anywhere. When a currency has no rate on or before a
  day (it was switched on in the sheet after that day), nothing is guessed: the row is
  shown in its own currency, left out of the totals, and the screen names the currency.
  The daily fetch and the sync's Rates step add whole days that have no rate at all,
  and never add a currency to a day that has rates. Since 0.47 the server also fetches
  the days before a transaction that no rate reaches (after an import, with the daily
  fetch, and on Fetch today's rates: *Speed*, below), again only whole days the sheet
  has no rate for. Switching a currency
  on is itself an edit in the sheet; rates typed into `exchange_rates` at the same time
  are used like any other, and each such row needs its own `id` and an `updated_at`
  (as in `cicd/README.md`, *Editing a row by hand*), or Pull stops and names the row.
- **A transaction counts in full, as it was entered**, whatever share of the account
  is yours. The share (`ownership_percent`) is for what is owned and owed: balances,
  net worth, Total owed. Who a spend was for is its *Who for* split.
- **Gold (`XAU`) as the display currency** shows grams to two places in every figure,
  totals included (a total in pounds or rupees has no pennies). Amounts are kept to
  0.01 g, as money is kept to 0.01.
- **Reminders are in the app**: the Alerts screen, the bell and the badge. Reminders
  by email are built and switched off (0.95, `api/reminders-core.gs`): sending needs
  new permissions, which only the owner gives (RUNBOOK, *Reminders by email*).

**Navigation and layout (since 0.39).** The navigation lists places only (six since 0.94, below): a side bar
on a wide window, a dock and a **More** sheet on a phone. The form a transaction is
added or edited in is part of **Transactions**, not a section of its own: **New
transaction**, the primary button beside the title of Transactions, opens it in the list's
place (the heading and the tab's title say *New transaction* or *Edit transaction*,
and Transactions stays the current section). The button is the server's
(`view_transactions.actions`, the one marked `primary`). On a phone the raised **+** in
the middle of the dock is a shortcut to the same form from anywhere. **Save
transaction** returns to the list, on the month of the entry and with nothing
narrowing it, so the saved row is in sight; **Save and add another** (the server's
`add_form.save_more_label`) saves and keeps the form for the next entry. **Cancel**
and *Back to Transactions* return to the list and put the keyboard back on New
transaction; what was typed for a new entry is kept. An entry kept on this device
while offline stays in the form, which says so.

**One head on every screen (since 0.41).** Every section starts the same way, built
from three shared pieces in `_shared/components.js` (`pageHead`, `toolbar`,
`statStrip`) so that the list below starts as near the top as it can:

| Piece | What it holds |
|---|---|
| Title row | The `h1` with its one line, and on the same row, at the right, what the screen can start: its main button first (New transaction, Add account, Add recurring transaction, New goal, New payee), then Import where there is one. The main button is the first thing the keyboard reaches after the title. |
| Toolbar | One row under the title: what narrows the list from the left (Transactions: kind and search; Payees: search and *No type set*; Categories: search; Budget: the set-target row; Insights: the *Show* dropdown, then the periods), what else can be done from the right (Transactions: Import statement, Export, Select; Categories: the kinds). The search takes the spare width, up to 520px. |
| Summary strip | The screen's figures in one line about 66px tall, a rule between them, the first a little larger: net worth and the three totals on Accounts, the three figures on Recurring, the sum that ends in the planned surplus on Budget, how many goals stand in each state on Goals. |

From 720px up the toolbar is one row and nothing in it wraps (since 0.42; it was
1280px): the search shrinks, a row of choices scrolls inside itself, and under 1440px
Transactions shows its four other actions as 44px icons, each named for a screen
reader and with its words as the pointer's tooltip. From 1280px up the title row and
the strip are one row each. On a phone the main button has a
line of its own under the title, the strip is two figures to a row, and Transactions
still folds its secondary actions under **More**. Budget's toolbar is
the subcategory, the amount, the notes and **Set target**. An empty list is one line with the
way to add what is missing beside the words. Debts, Home and Settings have nothing to
start from their head and keep the plain title. Which button is the main one, and its
words, are the server's (`primary` on the action; `view_accounts.add_action`).

**The design review (0.42).** What every screen shares, and where it lives
(`app/style/ledger.css`, the block at the end; `_shared/components.js`):

| Rule | What it means |
|---|---|
| One button hierarchy | Primary (filled; at most one on a screen), secondary (the outline, no class), quiet (`.link`, words alone) and destructive (`.danger`). Each answers the pointer and the press; a disabled one answers neither. |
| Figures | Every amount is set in tabular numerals, right-aligned in its row. |
| Corners and edges | `--r-ctl` (10px) for a control, `--r-card` (16px) for a surface, 99px for a pill; one hairline and one shadow. |
| Home | Two boxes of one size (Left over; the four figures with their months), side by side from 1100px. Under them where the money went, net worth by month and the goals. Every figure leads to what it is made of (0.56). |
| Insights | One insight at a time (0.45). Its two dropdowns, *Show* and *Period*, are one row at every width (0.46). A chart over time has the full width with its table under it; a chart of bars or a ring has the table beside it from 1280px (the chart at least half, the table two fifths and up to the other half when its figures need it); a list of transactions is always under its chart. On a phone: finding, figures, chart (220px tall at the least), table. |
| Recurring | From 900px Confirm, on an item that is due, stands at the end of its row in a column of its own (Skip is on the opened row since 0.46), so every amount keeps the same right edge; from 1280px (0.48) it stands in the Status column of that row instead, and the amount ends the row beside the three dots; an open item shows everything under its row. |
| Payees | Under 1100px the list comes first and its three summaries after it; from 1280px to 1599px they stand under the list three to a row, so its seven columns have the body's width; from 1600px they stand beside it. |
| Toast | While the phone's More sheet is open a toast is shown at the top, never over the sheet's tiles. |

**0.44: forms use the width.** From 1100px a form that is a whole card (new transaction, account, recurring, goal) spans the body and lays its fields out four across, a wide field taking half; below 1100px it keeps the readable width `--form`. The small questions inside a list (new payee, bulk change, export, payee edit, import row) keep `--form` at every width.

**0.45: Insights shows one thing at a time.** The six cards are gone. A *Show* dropdown chooses one of seven insights and the periods choose how far back; the screen then has one finding in a sentence, two to four figures, one large chart and the table of the same figures. A mark of the chart can be pointed at (its exact figures), selected, and opened to the level under it; the table can be sorted by any heading and marks what is selected in the chart. See *Insights: one insight at a time* below.

**0.46: one system on every screen.** Every screen is drawn from the same few pieces, and the server says what goes in them (`api/app-screen.gs`):

| Piece | Rule |
|---|---|
| Strip (`statStrip`) | A screen's figures: a label, a value in whole units, at most one note of 40 characters. Home, Accounts, Budget, Debts, Recurring, Goals and Insights use it; no screen has tiles of its own. On a phone an even number of figures is rows of two. |
| Disclosure (`disclosure`) | "How this is worked out", shut until asked for, under the strip: the rules and the longer sentences that used to stand on the page. Settings cards have the same piece as "About this". A screen with nothing listed has none. |
| Subtitle | One line of facts ("10 expected · 4 recorded · 2 to confirm"); no instruction. |
| Badge (`badge`, `badges`) | One size and radius, five tones: neutral, positive, warning, danger, info. |
| Card header (`cardHead`) | The title at the left, one fact or one action at the right. |
| Table of records (`_shared/records.js`) | The server names the `columns` and each row carries `cells`. From 1280px the list is read under a row of headings (Transactions, Payees, Recurring, Budget); below that a row is its title, its line and its amount. A Payees heading sorts by its column. |
| Rows | Two heights, as tokens: `--row-h` (64px) and `--row-h-compact` (44px). A row that opens, or has a menu, ends in three dots (0.89); only Confirm stands beside a row without a tap. |
| Amounts | A headline figure is in whole units; every amount down a list has two decimals. |
| Bar (`progressBar`) | Budget has one on every line: of the target where there is one, else the line's share of the month's spending. |

Budget's side column gains *Essential and discretionary* and *The month so far*. Insights' period is a second dropdown, and how the keyboard moves in a chart is said to a screen reader only. Settings shows the authenticator code as plain "Off". Home's net worth by month is one line while there is one month. The layout rules are checked end to end in `tests/e2e/system.e2e.cjs`, the pieces in `tests/system-frontend.cjs` and `tests/system-backend.cjs`.

**0.65: small corrections.** Opened anew or reloaded, the app starts on **Home**; unlocked while it stayed open, it is where it was. **Net worth today** on Accounts has an icon as the figures beside it do. The text under **How this is worked out** takes the whole width of the page. A project no longer has a **budget**: the form, the list, its page, the import file (a Budget or Currency column in an older file is not read), the tab's columns and, with migration 0014, the two columns in Postgres are gone.

**0.73: Factory reset.** Settings, Data has a button that clears everything entered, on both sides:

1. **The sheet, at once** (`factory_reset`, `api/reset-factory.gs`). It asks for the words `CLEAR ALL LEDGER DATA` and the PIN. The lists go back to the starting set; settings, rates, the sign-in log and the error log stay. It leaves a mark, the Script Property `LEDGER_FACTORY_RESET`.
2. **The database, at the next sync** (`jobs/sync/factory_reset.py`). Before it reads anything, the sync looks for the mark, writes every table as CSV to `jobs/backups/factory-reset-<time>-<id>/` (ignored by git), empties the database and takes the mark away. What was entered after the reset is kept. While the mark is there the server refuses the job's checkpoints, prune, reports and restore.

Pressed twice, or cut short, it does no harm: press it again, or sync again. To put one table back from a backup, use `\copy <table> FROM '<file>' WITH (FORMAT csv, HEADER)` in `psql`, parents before children. The sheet's own second way back is File, Version history: name a version first.

**0.97: what a review of 0.89 to 0.96 found.** Safe to spend, the debt plan and Back at their edges (`tests/review-backend.cjs`):

- Safe to spend runs to the next pay day that is still expected: pay that came early or is skipped is not it. Overdue pay that is not recorded does not hide what is due today. It sets aside no more for debts than a debt can take.
- An extra paid more than three days before the scheduled repayment is due is the extra, for the plan and the forecast alike. A last repayment due today still counts.
- A debt with no exchange rate is not "all clear" on Home. A plan change made with no rate leaves the extra as it was typed. A debt that is shared is counted whole, and the plan says so.
- What is typed for the plan, the month being chosen and the whole list stay through a change. Back from a list a link had narrowed returns to the list before it, and the menu opens Explore whole.

**1.20: Budget is one sum.** Income, less the budget, less the debt repayments, is the planned surplus (`budgetPlan_`, `api/budgets-plan.gs`), and the
strip is that sum in its order. The budget has the bills in it: a subcategory counts its target, or the bills Recurring expects in it when they are more or
it has no target, and the screen then says so (`plan_note`; the target that is set is not changed). The list shows each bill beside its category and ends
with the debt repayments and the extra, so it adds up to the strip; the repayments are in no spending, no target and no count. What is kept for every day
is one figure, used by Forecast, Debts and Home: each target, less what is spent this month, less its bills still to come, over the days left
(`everydayDaily_`, `api/forecast-estimates.gs`). When Safe to spend is less than that needs until pay, Home says by how much; the amount itself is not
changed. Tests: `additions-backend.cjs`, `forecast-estimates.cjs`, `differential-backend.cjs`, `e2e/budget-plan.e2e.cjs`.

**1.8: quotes at the top of Home.** A panel in the theme's colour over the month, on this month only: the owner's quotes one at a time, with lines about what has
been achieved mixed in when they are true (debt cleared since it was entered, debts gone, months ahead of the plan, money saved towards a goal). Arrows from
720px, a swipe or a touch under that, the arrow keys; it waits under the pointer, a finger or the keyboard and never moves by itself on a device that asks
for less motion. Settings → My quotes: Show on Home, Include my progress, how often it changes (3 seconds to begin with; a long quote stays long enough to
be read), and the list: add, edit, delete. The list is one row of `settings` (`quotes`, JSON, at most 100 of 200 characters), written by `save_quote` and
`delete_quote` (`api/quotes-core.gs`); until it is first changed there are six to start with. What is shown, in what order and for how long is the server's
(`quotes` of `view_home`); `app/sections/home-quotes.js` turns it. Messages are lifted over an open sheet or drawer (`raiseMsg`).
A month read from Postgres has what a month of the sheet has again (`jobs/views/screens.py`): the short and the whole line of a row, its links, and the
part that was for the person the list is narrowed to.

**1.7: Settings is one page, and five themes.** Rows in groups (Your money, Look, Your data, Sign-in, About), each a name, its value and one control, all
the server's (`groups` of `view_settings`, `api/settings-sections.gs`). A row that opens shows its cards beside the rows from 900px and in a sheet from the
bottom under that (`app/sections/settings.js`). One of a list is saved by the press that chooses it. "Update rates every day" is a switch: off is
`remove_triggers`, which leaves the trigger there while the email reminders need it. Factory reset, app problems and the technical details are in the row of
the version. Old links (`settings:general`, `settings:data`, `settings:security`) go where their things are now. Themes: Ember, Ocean, Forest, Indigo and
Gold, each in light and dark; a device left on Plum or Graphite opens in Ember.

**1.6: suggestions on New transaction.** Under the form (on a phone a row to swipe, over it) stands what is most likely to be recorded now
(`view_suggestions`, `api/suggest-core.gs`): everything of Recurring that is due, then up to five habits seen in what was recorded by hand: near this day of
the month in 2 of the last 3 months, this weekday in 3 of the last 5 weeks, or used often lately. Five show at first and "Show all" opens the rest. A press
fills the form (`app/sections/add-suggest.js`) and saves nothing; a bar says what it was filled from, with Undo. Saving one that was due confirms it, as
Confirm does. An amount that varies is left empty with the usual one as a hint. With a payee chosen the list is what is usual there (`match_payee`'s `usual`).
A habit seen three months in a row offers "Make this recurring?". Nothing is stored: it is worked out from the sheet each time.

**1.5: the extra for debts is in the budget, and Forecast counts everyday spending.** The extra is set on Budget only, a line of its own that is taken off
Planned surplus until the debts are clear (`api/budgets-extra.gs`; kept in the `debt_plan` setting as before). Debts is a calculator: an amount is tried
there (`view_debts` with `extra`) and nothing is saved; it says what is spare before the next pay and warns when the extra is more (`api/plan-room.gs`), and
"Use in my budget" takes the amount to Budget. Forecast looks up to 365 days ahead, a closed line a month after the first week, and adds two estimates
(`api/forecast-estimates.gs`): what is left of each target a day at a time (since 1.20 less its bills, which go on their own days), and the extra on its own day of the month (1.16, the 15th until another is set beside it on Budget; Home and Debts use the same day). A loan is
followed day by day, so its repayments stop when it is clear. Warnings stay 30 days ahead, the same as Alerts. The amount of Safe to spend uses none of the estimates.

**1.4: one menu, and months only where they help.** Every screen is in one list, in one order, on every device: Home, Transactions, Accounts, Budget,
Recurring, Forecast, Debts, Owed, Goals, Insights, Explore, a line, then Payees, Beneficiaries, Projects, Categories, Settings. A tablet has the name
under each icon; a phone has Home, Transactions, the +, Budget and More, and More is the rest as boxes. The tabs of 0.94 are gone. The list is `MENU`
and `DOCK` in `app/sections/sections.js`, drawn by `app/core/menu.js`. The month in the header goes back only on Home and Transactions; Budget and
Recurring go twelve months ahead too (`view_months` marks those months `ahead`); Debts is always of this month. Left for Home, a month to come is this
month again. With one month to show, there are no arrows (`app/core/months.js`, `tests/menu-frontend.cjs`, `tests/e2e/months.e2e.cjs`).

1.2 adds Confirm all: what waits to be confirmed in a month, listed and then recorded in one press, each as its own Confirm would record it, all
or none, and once however often it is sent. What may be recorded already, has no amount, is in two currencies or has a retired payee is left out
and named (`api/recurring-confirm.gs`, `app/sections/recurring-confirm-all.js`, `tests/recurring-confirm-all.cjs`). Since 1.3 an answer that was
lost, or a list that changed meanwhile, is said in a message and in the question, which stays open while there is something left to ask.
1.1 finishes it. New transaction asks for the kind, the amount, the category, the account and the payee; when, who it was for, its project and a
description are behind "More details", whose line says what they stand on. Categories start folded, an insight says what it is behind its "i",
and the rows of Transactions, Beneficiaries and Projects say one fact until they are pressed (`tests/brief-forms-frontend.cjs`).
1.0 does the same for Forecast, Accounts and Payees. Forecast draws all bank and cash together as one line with its lowest day marked, then the next
seven days, with the rest one closed line (`api/forecast-line.gs`, `app/sections/forecast-line.js`). An account group over eight accounts starts
closed, and payees nothing uses yet are a closed group of their own.
0.99 cuts the words on Budget, Recurring and Debts by about three quarters: closed groups, two-line rows that say the rest when pressed, and
how the figures are worked out behind an "i" beside every title (`api/debts-list.gs`, `api/recurring-groups.gs`, `app/style/ledger-brief.css`).
Since 1.17 a figure that is worked out from others has an "i" of its own beside its label, on Home, Accounts, Budget, Recurring, Debts, Forecast, Insights, Explore and
a project: one file holds the sentences (`api/figure-info.gs`; `explained_` puts them on a figure as `info`), and `statStrip` and Home's cards draw them. Change a
calculation and its sentence together.
0.98 keeps a narrowed list narrowed when the link above a form is pressed (0.97 dropped it; `tests/e2e/links.e2e.cjs`).

Meant as it is: a repayment missed last month is not expected again by the plan, so the month it ends in slips and Home says "behind plan".

**0.96: themes.** Settings → General → **Appearance**: a mode (Light, Dark, Match device) and a theme (Ember, as before, Ocean, Plum, Graphite), kept on the device (`lg_theme`, `lg_palette`; `app/core/themes.js`). A theme is a whole set of colours in light and in dark (`_shared/style-themes.css`): background, panels, lines, text, icons and their tiles, badges, menus, charts, bars, the logo and the window's bar. The app's own colour (`--ember`), what can be pressed or is chosen (`--accent`), and the money colours (`--spend`, `--teal` for income, `--slate` for debt and transfers, `--invest`) are now tokens of their own; the charts over time draw Spending in the spending colour, as Home does. `index.html` sets both before the first paint. Printing stays black on white, and the icon of the installed app stays as it is. `tests/themes-frontend.cjs` checks that every theme has every colour, that neighbours in a chart can be told apart by a colour-blind reader, and that no colour is written anywhere else; `tests/contrast-frontend.cjs` runs for all eight.

Put right with it: **Save** beside the plan's extra did nothing when pressed (Enter did save), so an amount that was refused said nothing either.

**0.95: reminders by email, switched off.** One email a day at most, to the owner alone: a payment due tomorrow, and an account about to go below zero within a week (said once). It is sent by the daily run after the rates. It is off in the code (`REMINDERS_ALLOWED`) until the owner gives the permission, so Settings shows nothing new.

**0.94: a simpler menu** (replaced in 1.4). Six places instead of seventeen entries, the same on a desktop and a phone: **Home**, **Transactions**, **Plan** (Budget, Recurring, Forecast, Goals), **Debts** (Debts, Owed), **Insights** (Insights, Explore) and **Manage** (Accounts, Payees, Beneficiaries, Projects, Categories, Settings). A place opens on its first screen, and its screens are tabs over the page; on a phone the tabs go away while a form is open. On a phone the dock has Home, Transactions, the +, Plan and More, and More lists the screens of Debts, Insights and Manage under their names. Alerts is opened by the bell. Every screen keeps its address, so an old link still opens it. The places are `GROUPS` in `app/sections/sections.js`, drawn by `app/core/menu.js`.

**0.93: links to what was recorded, and back.** The menu of every payee, beneficiary, project and category has **Transactions** (the list for that one alone, over every month; what was merged into a payee is in it) and **Explore** (filtered by it, all time; not on a transfer or an adjustment, which Explore does not measure). The menu of a transaction has the way back to each of the four it names, and that row is marked and in sight on its own screen. The browser's Back returns to the row the link was pressed in. A transaction shared with others counts whole in the list of a beneficiary, and the head says their part, which is the figure on their row. The places are made in `api/app-links.gs` and read in `app/core/places.js`. Tests: `links-backend.cjs`, `e2e/links.e2e.cjs`.

**0.92: debt progress, on Home.** Beside Safe to spend (`api/plan-home.gs`; `view_home`'s `debt`, this month only): the month the debt plan ends in, how that compares with the month it ended in when the plan was last changed (`aim`, kept with the plan), the share of what was owed when the debts were entered that is gone, and what to pay this month. A debt that is cleared while its repayment is still set up is said on Debts, with the money it frees. Tests: `plan-home-backend.cjs`, `e2e/safe.e2e.cjs`.

**0.91: the debt plan.** One plan for every debt in place of a list of what-ifs: see *The debt plan on Debts*. A first repayment that starts next month is counted from then. A new type of debt, Family & Friends (`seed_lookups` adds it). Tests: `plan-backend.cjs`, `debts-frontend.cjs`, `e2e/planning.e2e.cjs`.

**0.90: Safe to spend, first on Home.** What the everyday accounts can spare before the next pay day, and what that is a day (`api/safe-core.gs`; `view_home`'s `safe`, null on any month but this one). It is the forecast (`forecast_`) read for one question: the everyday accounts together, from today to the day before pay, and the least they hold at the end of any of those days, rounded down. Below zero it says how much is missing and on which day. The card shows what is held and what goes out, and opens Forecast. Two settings in Settings, General say what counts: **Everyday accounts** (ticks, a new kind of field: `input: 'many'`) and **Pay** (one income of Recurring). Left alone, pay is the largest income in Recurring and the everyday account is the one it is paid into. With no pay it runs to the end of the month. Nothing is stored but the two choices. Tests: `safe-backend.cjs`, `e2e/safe.e2e.cjs`.

**0.89: the three dots open a floating menu.** What can be done with a row is in one menu on every list (`core/row-menu.js`): it floats over the page under the dots, upwards when there is no room, and nothing on the page moves. Each action is an icon and one word, the server's; what takes something away is last. A section still writes its `.row-acts` after the row, only while `menuShown` says so, and its own listener still hears what is chosen; the shared part lifts that box (the Popover API), places it, and shuts it on a choice, a press elsewhere, Escape, or its row leaving the screen. A row with something to read (Payees, Projects, Goals, Beneficiaries, Owed) opens that, and its dots are a button of their own (`withDots`); any other row opens its menu. Questions, a new value and the payee to merge into are asked in the same box. A link to a row marks it and opens no menu. Confirm on Recurring stays on the row. Tests: `row-menu-frontend.cjs`, `e2e/row-menu.e2e.cjs`.

**0.80: date fields fit their place on an iPhone.** Safari there draws a date field as a button of its own, 26px too wide and with the date in the middle. All of them (When, Tracking from, Starts, Ends, statement and valuation dates, Explore's From and To) now have the look of the other fields and a calendar at the end. Chrome's phone mode does not show this fault, so the tests look for its cause: a date field left to the browser's own look.

**0.79: a description is said once while selecting on a phone.** The line under a title holds it already; the styles of a row being selected also showed the wide screen's copy below it. The release test now fails when a row says the same words twice.

**0.78: a transaction kept on the device waits for a busy server.** When its answer is lost, a new transaction is kept on the device and sent again. If another change held the server at that moment (`busy_retry`), it was marked as refused and not sent again by itself; now it waits and is tried again, as when the server cannot be reached (`core/outbox.js`). Google can hold one save for as long as six minutes, which the first live release test met.

**0.78: a long run of changes no longer signs you out.** Google's cache holds 1,000 entries and past that drops the ones that end first. Kept screens lasted as long as a session (6 hours), so after about 45 changes the session, being older, was dropped and the PIN asked for. Kept screens now last one hour (`VIEW_CACHE_TTL_SECONDS`), so they go first. The stand-in's cache has the same limit.

**0.77: a debt is added and changed from Debts.** Debts has New debt, and a debt's row opens to Edit and Show Transactions. A debt is still an account under Liabilities: `sections/debts.js` asks `sections/accounts.js` for its own form (`askDebtForm`), which is drawn under Debts with the kinds of debt alone, and closing one is on that form. The words are in `accountWords_()`; `view_debts` sends `add_action`, `form` and `actions`.

**0.76: all time means now.** After a sync, a beneficiary's all-time total and a debt's interest and fees stood still until the next one, while a payee's did not. The reports `beneficiary-totals` and `debt-cost` now say what was recorded before the cut-off (`spent_before`, `interest_before`, `cutoff`), and the server adds what the sheet holds. With a report from before 0.76 the old figure stands until the next sync. The pack checks all three after a sync, and takes its pictures once the colours have settled.

**0.75: two faults the release pack's pictures showed.** A search in Categories on a wide window keeps the group it finds in one piece, over the whole width (it was cut in two between columns). On a phone, Select stands clear of the search in Transactions also when nothing is found. The pack now fails on both: a card in two pieces, and two controls that touch.

**0.74: a deleted transaction is gone, and an account shows its transactions.** Recently deleted, Restore and the Undo after a delete are removed from the page and the server; the question before a delete says it cannot be undone. Every account, closed ones too, has **Show Transactions**: Transactions for the month at the top, narrowed to that account (`group` = `account:<id>`), with what came in and what went out in the account's own currency. Recurring's button has the same name. Months read from Postgres do the same (`jobs/views/home_links.py`).

**0.72: one order for every screen.** Title, figures, search, "How this is worked out", list: Beneficiaries and Projects had the note above the search. The transaction form's button says "Add transaction", as every other form's does, in the server's words. The month at the top is not shown over a form. `tests/e2e/standard.e2e.cjs` holds every screen to the order and every form to its buttons.

**0.71: the phone.** Under 720px the title row has the title and at most two icons: the screen's own + and, on Transactions, Select ("..." with a menu until 0.74). New transaction is the dock's alone. Budget's form is folded behind its +. The filter and the search share a row. A phone offers no Import and no Export. Things of one group stand in equal columns over the whole width. All of it is in `app/style/ledger-phone.css` and held to by `tests/e2e/standard-phone.e2e.cjs`.

**0.70: Explore's dates, and even bars.** Custom dates in Explore opens a small box at Period, over the page; Apply asks for the range and Period then shows it, so the four choices never move. The bars of one card have tracks of one length. Text under a title and on Rates uses the whole width. Projects says only the number under its Transactions heading.

**0.69: forms.** The category list of a transaction opens over the form, as every other list to choose from does: nothing moves, and a press elsewhere, Escape or a choice shuts it. An empty payee field says "Search or add a payee", never a name. The Project field always shows; with no project yet it stands on None and has **Add a project**, which opens the form of a new project and comes back with it chosen and nothing typed lost (`app/sections/project-field.js`). The last field of a row that is not full fills it, on every form at every width (`app/core/form-rows.js`). Held to by `tests/e2e/standard.e2e.cjs`.

**0.68: one icon, one meaning.** Every screen, record and action has one icon, listed in `SCREENS.md` and held to by `tests/icons-backend.cjs`. The icon of a category, payee, account or project comes from one place, `api/app-icons.gs`, so Explore, Budget and Insights show the ones the other screens do. Explore is a compass, net worth layers, Copy and Repeat two sheets. Savings are a money box, with no currency sign.

**0.67: one standard, and five fixes.** How every screen, form and icon is built is written down in `SCREENS.md`, and what is still to do in `BACKLOG.md`. The app opens on the current month: the month chosen is kept while the app is open, no longer on the device. New transaction answers while a list is on its way. Budget offers Copy only when a press would copy a target. While a recurring transaction is confirmed the navigation shows Recurring, as the trail does. Examples and tests use made-up names.

**0.66: fields that open a list, and custom dates.** **Who for** is one field that says who is chosen; pressed, it opens on everyone with a tick each, and stays open for the next. **Payee** opens the app's own list, not the browser's: it narrows as you type, and a name that is not there is offered as a new payee. The same field is on New transaction, Recurring, Import and the bulk change in Transactions (`core/combo.js`). **Explore** has **Custom dates…** in Period, with From and To. Days count one by one while the sheet has them (this month and the three before); an older month is kept as one total, so all of it is counted and the screen says so.

**0.64: Explore.** A screen after Insights (`view_explore`, `api/explore-view.gs` and `api/explore-core.gs`, `app/sections/explore.js`) that answers one question at a time: **Show** (Spending, Money in, Money out, Real cost), **Group by** (category group, category, payee, beneficiary, project, project type, account, month), a **Period** of whole months, and any number of filters, one value of each thing, all of them together. Pressing a row makes it a filter and groups by what comes next, down to the month; a filter goes by its chip, and Escape takes back the last. The rows always add up to the total: after 60 the others are one row. A period is compared with the one as long just before it when that was recorded from its start. Only spending is shared out between beneficiaries, so by beneficiary only Spending is offered. It is added up from the same lines as a project's page (`api/lines-core.gs`), so the two agree, and a month reads the same after it leaves the sheet; the transactions listed under a narrowed figure are those the sheet still holds. Every question is a link, `explore:<show>/<group>/<period>/<thing>=<value>`, and a project's page has **Explore it**. Tests: `tests/explore-backend.cjs`, `tests/explore-frontend.cjs`, `tests/e2e/explore.e2e.cjs`, `jobs/tests/integration/test_explore.py`.

**0.63: the page of a project.** **See what it cost** on a project's row opens its page (`view_project`, `api/project-page.gs`, `app/sections/project-page.js`, the link `projects:see:<id>`): **Money in** (income), **Money out** (spending, and repayments to a debt that is not a card) and **Real cost** (spending, with the interest and fees added to its loans, less income; what a repayment takes off the debt itself is not a cost), the same three by category and by month, and its latest transactions, with a way to the month of the newest in Transactions. An amount on a day with no exchange rate is left out and said, on the page of its own project only. Paying a card and moving money between your own accounts are not counted. A loan repaid with no interest recorded is said to read too low. The figures cover the whole history: `api/lines-core.gs` turns each transaction in the sheet into a line, and the job sends the months that have left the sheet as the `history-lines` report, worked out by the same rule (`jobs/reports/history.py`) and added up by month, kind of move, subcategory, account, payee, project and person. The report is used only when it is about exactly the days before the cut-off and in the currency on screen; until then the page says it counts from the cut-off on. In Transactions, **No project** stands with the types while there is a project (an adjustment is never listed there). On the form of a transaction, a category that nearly always has a project (`PROJECT_LIKELY`) says so while none is chosen; it saves either way. No new column and no migration; the first sync after the update writes the report. Tests: `tests/project-page-backend.cjs`, `tests/projects-frontend.cjs`, `tests/e2e/projects.e2e.cjs`, `jobs/tests/unit/test_history.py`, `jobs/tests/integration/test_project_page.py`.

**0.62: notes on a budget target.** A target can say why it is what it is: **Notes** beside the amount on the Budget screen, shown under the subcategory's name, stored with the target (`budgets.notes`, the last column of the tab), and an optional **Notes** column in a budget file. A request or a file that says nothing about notes leaves them alone (an empty cell in a file too); emptying the field on the form removes them. A target that follows another, and one copied from the month before, take its notes. In a file, other notes on the same amount are an **Update** that says both. **Copy** and **Import budget** now end the title's row, as Import does on every screen, and how the form works is said in the disclosure. The bar on each line is drawn on a phone again: a later rule had taken its width. Postgres has the column from migration 0013. Tests: `tests/budget-import-backend.cjs`, `tests/e2e/budget.e2e.cjs`, `jobs/tests/integration/test_budget_notes.py`.

**0.61: projects.** A project is what money belongs to besides its category: a home, a trip, a piece of work, an event, a vehicle. **Projects** is a screen after Beneficiaries (name, type, dates, notes; the `projects` tab, `api/projects-*.gs`), and an account, a payee, a recurring transaction and a transaction each have an optional **Project** (`project_id`, the last column of those four tabs). There is no Project field while there is no project. A new transaction that says nothing about its project is given one by the server: the recurring transaction's it confirms, else its account's (for a transfer, the one that has it; none when both do and differ), else its payee's. It is stored on the transaction, so changing an account's project later changes nothing already recorded. Choosing **None** is a choice and is kept (`project_id` sent empty); a request without the field leaves a stored project alone. An adjustment belongs to none. A project in use is closed, not removed: it leaves the lists, stays on what has it, and can be opened again; one nothing uses can be removed. The list of transactions names the project and its search finds it; the export has a Project column. Import takes files of **projects** and of **beneficiaries**, and the accounts, payees, recurring and transactions files may have a Project column. Postgres has the table and the four columns from migration 0012. What a project costs, by category and month, is not in this release. Tests: `tests/projects-backend.cjs`, `tests/projects-frontend.cjs`, `tests/e2e/projects.e2e.cjs`, `jobs/tests/integration/test_projects.py`.

**0.60: a budget from a CSV file, and copied from the month before.** Import has a sixth kind of file, **5. Budget, a target for each category** (Month, Category group, Category, Amount, and Currency when it is not the one shown), opened from **Import budget** on the Budget screen or from Settings. A row is a target from its month on; it carries on until a later month has its own, so a file lists only the months an amount changes. The month is read as `2027-01`, and as `Jan-27` or a whole day, which is what a spreadsheet makes of it. The preview marks a row **OK** (the month had no target), **Update** (another amount: old and new are said) or **Already there**; a category that is not spending, a minus amount, and a category twice in one month are refused. **Copy <last month>** beside it (`copy_budget`) gives the month on screen the targets of the month before that it does not have, in their own currency, and never changes one it has. The form, the file and the copy change targets by one rule (`placeTarget_`, `api/budgets-change.gs`), so periods never overlap whichever is used. No new column and no migration. Tests: `tests/budget-import-backend.cjs`.

**0.59: a Ref on each row of a transactions file.** An optional column, Ref, holds a name the person gives a row once (`T2701-001`). It is stored in the transaction's `import_ref` as `ref_` and the Ref in small letters, where a row without one has `imp_` and a hash of its contents, so there is no new column. A row whose Ref a transaction carries is that transaction: the preview marks it **Update** and says each change, old and new, and the import changes it through the checks of an edit (`updatePlan_`). An empty cell empties its field; a column the file does not have, the time of day and the place are left as they are. A row imported, or typed, before it had a Ref is given it. Refused: a Ref twice in one file (every row that has it), and one that would move a transaction to another month or change its day, amount and description all at once, which is what a copied row with its old Ref looks like. What an update would change is part of `preview_id`, so an edit in the app after the preview stops the import. A row taken out of the file deletes nothing. `api/import-refs.gs`, `api/import-transactions.gs`; `import-refs-backend.cjs`.

**0.58: the open list closed, and files to keep from 1 January.** `tests/support/keep/` holds made-up copies of the CSV files (the owner's own are never in the repository) to fill in from 1 January 2027, before the app is in daily use: accounts, payees, recurring, one transactions file for each month, and a list of the names that can be used; `keep-samples-backend.cjs` imports them and compares every balance with sums done by hand. In Insights on a phone a figure is never broken over two lines: names give way first, a list of transactions has its category under its payee, and the column of how many is headed Count. Only a table whose figures alone are wider than the phone is moved sideways, inside its card. The axis of a chart in gold reads "1,500 g". The name in the trail of a goal or a recurring one being edited opens it in its list. The dark theme colours the window's bar from the first paint. A settings tab deleted from the sheet is said under Alerts: a change that finds the tab notes it with the versions (`s` in `LEDGER_TAB_VERSIONS`). The month picker works on an answer from the server of before 0.57. In Safari the share beside a bar stood too high; every screen was opened in Safari's engine for this version. CI runs on the current versions of the GitHub actions. Unused styles are gone.

**0.57: the bar on a phone, and a month picker.** Between 400px and 480px the bar held six things and cut the month to "De…". Under 720px it now holds four: the month as its title, previous, next and the bell. The mark is there only on a screen without a month; Home's own heading, the same month, is read out but not drawn a second time. The light and dark switch and the display currency (with the note about old rates) are two rows at the foot of the **More** sheet. On a wide window the bar is as it was, except that it says the currency alone: where the app was opened from is in Settings. **The month opens a picker** (`core/month-picker.js`): a year at a time, twelve months in a grid, a sheet from the bottom on a phone and a panel under the month on a wide window. Only months the server lists can be chosen; `view_months` also sends the twelve names, the title and the words of *This month*. `e2e/topbar.e2e.cjs` measures the bar at every fourth width from 280px to 760px, with the longest month and with a transaction waiting, because the break was between two sizes that were tested.

**0.56: Home is the way in, and Alerts is a screen.** The owner chose this from a mock-up. **Home** opens with two boxes of one size, side by side from 1100px: what is left of the month, and its four figures (Income, Spending, Debt repaid, Invested), each with its icon, the month before in words and a column for each of three months (the shown one and the two before it; a book that does not go back that far fills the row with the months after). Where it went, Net worth by month and the Goals card follow. What needs attention is no longer on Home. **Every figure is a link**, named by the server (`go`; `api/home-tiles.gs`): a figure, a line of Where it went and the essential and discretionary amounts open Transactions on what they are made of, a column opens its own month, Left over opens *Income and spending over time*, net worth opens Accounts, a month of net worth opens *Net worth over time*. The screen that opens has Home at the head of its trail; opened from the navigation, Transactions is the whole list again. **`group`** is a new filter of `view_transactions` and `export_transactions` (`api/transactions-group.gs`): `category:<category_key>`, `debt`, `invest`, `essential`, `discretionary`, each by the rule Home counts that figure by, so the list adds up to the figure pressed. Debt repaid is the exception, because the part of a repayment that paid interest is already in Spending: the list says so in a sentence (`group_note`). The local job answers the same for the months that have left the sheet (`jobs/views/home_links.py`), compared field by field in `jobs/tests/integration/test_screens.py`. **Alerts** is a menu item under Home (under More on a phone) with the bell's count beside it: the list in groups (To fix, Overdue, Coming up, To check, Goals) under a line that counts them. **The bell** opens a drawer at the right, the height of the window (the whole of a phone), with the same groups and a button to the screen. Tests: `home-links-backend.cjs`, `e2e/home.e2e.cjs`.

**0.55: one page head, one trail, one way to lay a screen out.** The owner's verdict on 0.54 was a lack of consistency and of navigation, so this version is rules rather than features, and a test that holds every screen to them. **The trail.** Every screen draws its head with one function (`pageHead`, `_shared/components.js`), and a screen below the top level has its trail above the title: *Transactions › New transaction*, *Accounts › Everyday Current › Reconcile*, *Settings › Rates*, *Settings › Data › Import*, *Insights › By beneficiary › Rohit › Groceries*, *Payees › By type*, *Categories › Income*. The title is the place itself (the last entry); every entry before it is a link (`nav aria-label="Breadcrumb"`, a list, `aria-current="page"` on the last), and a top-level screen has none. On a phone the trail is one link back to the place above. Where a screen is, is worked out in one place from the state (`app/core/trail.js`: the trail, the deep link, the tab's name, which reads place first: *Rates · Settings · Ledger*) and a place is opened by its link in one place (`app/core/places.js`), so a crumb, a link from another screen and the browser's Back and Forward all walk the same places; Escape and Cancel go one level up. Deep links: `payees:<view>`, `payees:new`, `categories:<type>`, `settings:<section>`, `insights:<view>/<tab>/<node>…`, `reconcile:<account>`, `import:<type>`. Settings' section is now the page's title under *Settings ›*, and its own back button is gone. **Forms.** A form opened from a list (account, goal, recurring, payee, beneficiary, and Reconcile and Import, which used to be a column in the middle of the window) is a place of its own below the list: the trail, its title, and one card across the body (`.form-card`), its fields four across from 1100px under small group names. **Payees** shows one thing at a time: a **Show** dropdown sent by the server (`show`, `views` in `view_payees`, `api/payees-views.gs`) switches between *All payees*, *By type*, *By place*, *Online and in person* and *Not set up*. The list keeps the essentials (Payee, Type, Last used, Spent) and the rest is in the opened row (`facts`); what were three cards over the list are whole-width views, bars beside the table of the same figures, drawn with Insights' pieces. The choice is kept while the app is open. **Categories** is three levels that cannot be mistaken: the *type* is a row of segments with how many each holds (one at a time, opening on Spending), a *category* is a heading with its icon, its count and an Essential, Discretionary or Mixed badge, and its *subcategories* are set in under it along a rail. A category folds, one button folds or unfolds them all, the search looks in every type and shows what it finds under its type and category, and the disclosure says in the server's words what the three levels are (`api/lookups-tree.gs`; `view_categories` gains `show`, `types`, `categories`, `words`). **Insights**' finding and its sentence run the width of the body, and Show and Period are the toolbar's dropdowns (`picker`), each the width of its words. **New transaction**: Kind runs the width of the form as equal segments, each with its icon, its name and what it means (`hint`, from the server), drawn by the shared `segmented`. **The sweep.** `tests/e2e/consistency.e2e.cjs` walks every screen and every state below one (43 of them) on the sample book at 1280px and 1800px, as this computer and as Linux draws them, and fails on any of: (a) something across the body that does not start at its left edge or is narrower than 90% of it, unless it is on the allow-list with its reason (the trail, a sentence, a message, a closed disclosure, a row of buttons; Settings' cards stand beside its list); (b) a form opened from a list that is not the shared form or does not span the body; (c) more or fewer than one h1, or a trail that is missing below the top level or present at it; (d) a list whose main action is not at the right of the head; (e) a Show, Period, search or filter outside the toolbar, or toolbar controls of different heights. The pieces are in `tests/pages-frontend.cjs`, the screens in `tests/e2e/pages.e2e.cjs`.

**0.54: Beneficiaries is a screen, Insights shows who spending was for, and Rates reads as sentences.** Three things the owner asked for. **Beneficiaries** left Settings (where it was the section *People*) for the main menu, after Payees, and is built as Payees is: the title with its line of facts and **New beneficiary**, four figures (how many, spent this month, spent this year, who most was for), a search, and one row a person under the server's headings (Beneficiary, Relationship, This month, This year, Share, Status, Total), each of which sorts. A row opens to **Edit** and, as fits, **Retire**, **Remove** or **Restore**, and to the latest spending for that person with **See in Transactions**, which opens the list narrowed to them (`transactions:for:<key>`). Someone with a share of any transaction, or a payee paid to them, is *retired*: no longer offered, everything recorded stays, and they can be restored. Someone nothing was ever recorded for is *removed* (the row is marked deleted, never erased) and comes back as the same row if added again. Adding takes the relationship, dependent, household and birth year with the name; only the name is needed. `view_beneficiaries` says all of it (`api/beneficiaries-view.gs`): the figures count each person's share of a split transaction once, to the penny, so the people come to the spending and the month agrees with Budget's *By beneficiary*. Settings has five sections (General, Rates, Data, Security, About); a link to `settings:people` opens the new screen (`view_settings` → `moved`). **Insights** has an eighth view, **By beneficiary** (`api/insight-beneficiaries.gs`, `insights:beneficiaries[:period]`): a ring with its legend and the same figures as a table (Beneficiary, Spent, Share, Transactions, Change against the period before, left empty when there is nothing before to set it against). A beneficiary opens their categories, a category its transactions, each amount that person's part with the whole beside it. A sliver of any ring is now reached through a clear piece of ring 44px across, so a person with 1% of the spending can still be tapped. **Settings → Rates** no longer has a column called *Per £1*. It starts with one sentence saying what a rate is for, then *Latest rates*, *Daily fetch* and (when there are any) *Dates with no rate* as labelled rows with the button for each beside it, then a table whose headings are sentences: **Currency**, **1 GBP buys**, **Worth in GBP**, **As of**, with currencies by name ("Indian Rupee · INR", "Gold · by the gram") and every figure carrying its own sign ("₹1 = £0.008478", "1 g = £91.50"). Shown in gold the headings are *1 g of gold buys* and *Worth in gold*; on a phone each figure has its heading beside it. The words are the server's (`api/rates-view.gs`); how rates are stored and used is unchanged, and nothing is converted at a fixed rate. Tests: `tests/beneficiaries-screen-backend.cjs`, `tests/beneficiaries-screen-frontend.cjs`, `tests/rates-backend.cjs`, `tests/e2e/beneficiaries.e2e.cjs`, and by-beneficiary totals worked out a second time from the sheet's rows in `tests/e2e/money-walk.e2e.cjs`.

**0.53: Settings is a list of sections.** Settings was one long page of unrelated cards. It is now a list of sections, each named by a single word, and every card belongs to exactly one of them: **General** (the display currency and the home timezone), **Rates** (today's exchange rates, the fetch, the daily fetch, the dates still missing a rate), **People** (who spending is for), **Data** (Sync and the sheet's window, Import from CSV), **Security** (the session on this device, what sign-in takes, Lock now) and **About** (the connection and version, App problems). The server sends the list (`view_settings` → `sections: [{ key, label, icon, summary, cards }]`, `api/settings-sections.gs`); the page names none of them, and a test holds every label to one word. From 900px the list stands at the left of the Settings body with the chosen section beside it; under that Settings opens as the list (icon, name, one line of what is in it, an arrow), a tap shows one section with a way back, and Escape or the browser's Back returns to the list with the keyboard on the section that was open. Choosing a section asks the server nothing: the one answer has every card, and the connection is checked only when About is shown. `settings:<key>` opens a section from anywhere (`lg:open`, as `insights:<view>` does), and the places that used to say "in Settings" now lead there: a warning about a missing exchange rate on Home, Accounts, Budget, Debts, Recurring and Insights carries an **Open Rates** button (`note_link`, drawn by `warning()` in `_shared/components.js`) that lands on Settings → Rates, and Back from an import opened in Settings returns to Data. The section chosen is remembered while the page is open and nowhere on the device. The cards moved to `app/sections/settings-cards.js`; what the page used to name itself (Preferences, Exchange rates, Lock and sign-in, Connection) is the server's (`card_words`). The Authenticator code row is the server's too, and is part of the key the answer is kept under. Tests: `tests/settings-sections-backend.cjs`, `tests/settings-sections-frontend.cjs`, `tests/e2e/settings.e2e.cjs`.

**0.52: speed, and the last polish.** The fifth review measured the app with every answer held back 2.5 seconds on the stand-in, and removed every wait that was not the server's own. A change, and a sign-in, now carry in their address (`?then=`) the questions the page would ask the moment they are answered: the header's, the bell's, the month list's, the forms' lists and those of the screen in front and the one before it, eight at the most. The server answers them after the change is written and the lock released, as a read of its own (`thenAnswered_`, `api/app-read.gs`), each exactly as a GET sent next would be told, and the page remembers them (`app/core/follow.js`): signing in and saving are one round trip, not two (sign-in to Home 5.1 s to 2.5 s at that delay; a budget target saved and shown 5.0 s to 2.5 s). Only a saved change is followed; a preview, a problem report, a list that is not screens, or two changes on their way at once are not. Behind the screen in front the page now asks for the month before and after the one on screen and for the other insights, then for every screen of the navigation (Debts, Goals, Categories and Settings' people used to wait 2.5 s on first opening; a step of a month too): `prefetchNear`, `core/prefetch.js`. The device's address is looked up while the PIN is typed, not after Unlock. The page opens as the gate has it (the frame used to be drawn whole and folded away: layout shift 0.18 to 0), asks for all its modules at once (`modulepreload`) and no longer waits for the fonts' sheet. A search of Transactions, which the server answers, dims the list it will replace. Rules settled: a goal paced by a schedule counts this month's payment still to come; a debt with several schedules says so; a share of 0 is refused; Insights never says "You kept" beside a month that ran short; a core tab gone from the sheet is said first under the bell; Home of a book with no account offers New account. Polish: names wrap on a phone instead of being cut, one verb for each kind of button (New opens, Add saves a new one, Save changes saves an old one), disabled buttons are grey, a refused import row is red, Import and Reconcile are centred, tabular figures everywhere, a print sheet. `tests/e2e/speed.e2e.cjs` holds the budget from now on: requests per screen, none for a search, sort or filter of what is in memory, no second request after a save, and no listener or element left by fifty redraws. `view_insights` is still served: nothing draws it, the tests use it as the figures' oracle.

**0.51: things going wrong.** The app was broken on purpose, through the page and at the server: answers lost, cut short or replaced by Google's own HTML page; a slow and a flapping connection; the session ended mid-form; two tabs; a sheet changed by hand in some fifty ways; 20,000 rows; files that are not CSV; a blocked storage; a clock that is hours out. Nothing was lost or saved twice in any of it. What was wrong was what the app said, and five places where it stopped. A cell that is not a number no longer puts "NaN" on Accounts, Home or Insights (a share that cannot be read counts as the whole account). A row the screens cannot count as it stands (an amount that is not a number, a date that cannot be read, an account or category that is not in the sheet, an id missing or there twice) used to be left out or miscounted without a word; it is now named first under the bell and at the top of Home, by tab and row, until it is put right in the sheet (`api/sheet-check.gs`; nothing is repaired, and nothing of the row is sent or logged). A header row that has lost `occurred_at`, `from_amount` or `to_amount` stops the read with the sentence that names the column, where every transaction used to vanish. A browser that blocks the app's storage used to show a blank page; the app now opens and runs without remembering (`storageOf`, `_shared/utils.js`). A device whose clock was hours ahead could never sign in ("Your session ended" at once); the server now says how long a session lasts (`ttl_seconds`) and the page counts it on its own clock. A change whose answer was lost no longer says "The server could not be reached. Try again": it says that the app cannot tell whether it was saved, and to look first (`core/api-words.js`); an edit saved that way, then saved again, says the first save went through instead of "changed somewhere else". A new transaction that waits while the device is online (its answer was lost) is tried again by itself, after 15 seconds and then less often up to every 5 minutes, and the form says so instead of "when you are back online" (`retrySoon`, `core/outbox.js`). A screen seen before stays, with the time it was loaded, when the server sends something unreadable, and the notice says "The server could not be reached just now" on a device that is online. **Lock now** is on the Connection card even when the connection check failed. A statement saved as UTF-16 is read as what it is, and a file that is not text (a spreadsheet, a PDF) is refused whole with what to do (`import_not_text`). An app left open looks for a new version each time it comes back to the front. Left as it is: a new transaction that waited on a device is saved as a new row even if the row its first try made was deleted in between (deliberate since 0.34: the waiting entry is on screen and can be discarded). The stand-in can now make any request go wrong (`serve.chaos`), and `tests/e2e/chaos.e2e.cjs` keeps nine of these cases.

**0.50: a phone, and a keyboard.** Every screen, opened row, form, sheet and list over the page was looked at at 280, 320, 360, 375, 390 and 430px, on its side (844x390, 667x375, 568x320) and at 717px, in both themes, with the sample book and with an empty one, and every screen was walked with Tab, Enter, Space and Escape alone. Nothing was wider than its window, every control was already a 44px target and every field 16px. What was wrong was mostly where the keyboard ended up. A control that takes the keyboard is now scrolled clear of the bar at the top and of the phone's dock (`scroll-padding` on the page, `style/ledger-system.css`): before, Tab put a row or a form's Save under the dock on every screen. A message at the foot of the page waits while the keyboard or a finger is on it, and when it goes (its time, Dismiss, Undo) the keyboard goes back to where it came from or to the screen, never to the top of the document (`_shared/ui.js`). A question asked inside a form or a row (stop a recurring transaction, close an account, close or delete a goal) takes the keyboard on the answer that changes nothing, and that answer or Escape gives it back to the button that asked. Export's choices, put away with Escape on a phone, give the keyboard to More, where the Export button is folded. On Recurring the fold *Everything set up* stays open when a row in it is opened straight after the screen was drawn again (its state is read from the page, not only from the `toggle` event, which can arrive late). A heading that sorts a list says which way in words for a screen reader, the server's (`sort_words` on `view_payees`; `_shared/records.js`). On a phone on its side the bar at the top scrolls away with the page (it and the dock took half the window), the side bar keeps clear of the notch and the page beside it no longer takes the notch's inset a second time; the More sheet scrolls inside itself. Neighbours in a bar are 8px apart at 320px too, a folded phone (280px) reads the month whole, and a search field has the keyboard's Search key. Two sweeps are kept: `tests/e2e/phone.e2e.cjs` (every screen and what opens from it at 320 and 375px) and `tests/e2e/keys.e2e.cjs` (Tab reaches every control, each with its ring and none under a bar; Escape and where the keyboard is afterwards; a recurring transaction edited and stopped, and a debt repayment confirmed through to the save, with keys alone); both also run as Chrome on Linux draws the page.

**0.49: every feature walked, and the money added up a second time.** Every feature was driven through the page on the sample book (transactions in pounds and rupees, accounts of every kind, reconciling, recurring, budget, debts, goals, Insights over all seven periods, the four kinds of import and files with mistakes, display in pounds, rupees and gold), and after each change the figures on Accounts, Debts, Home, Transactions, Budget, Insights and Goals were compared with the same figures worked out from the sheet's rows by a model that uses none of the server's code (`tests/e2e/support/sheet-book.cjs`; the walk is kept as `tests/e2e/money-walk.e2e.cjs`). One figure was wrong: over a period cut into days or weeks (Insights' last 7 days, last week, last 30 days) a loan's interest was counted twice, in Spending and in Debt repaid, when the interest and the repayment that covered it fell in different days or weeks, so Left over was too low by the interest. The rule is by calendar month whatever the pieces are, and `monthSums_` now works it out that way (`api/home-core.gs`). Four things that left the user without a word were given one. A screen that leaves an amount out for want of an exchange rate sends the user to Settings, and Settings now keeps **Fetch today's rates** while any date with a transaction has no rate, with how many there are (`rates.can_fetch`, `rates.missing_text`); before, the button went once today's set was in, and there was nothing to press. A transaction changed into another month says where it went ("It is now in November 2026, so it has left the list of December 2026."). Home and Recurring show whole pounds, each figure rounded on its own, so the figures can be one apart from Left over; when they are, the sum is said to the penny (`rounding` on Home, mirrored in `jobs/views/screens.py`; a line behind "How this is worked out" on Recurring). A CSV file with nothing in it is said to be empty instead of leaving Preview off.

**0.48: a design review of every screen.** Every screen was looked at with the sample book in it, dark and light, at 375, 1280 and 1800px, and what did not fit the one system was changed. A screen that is asked for again (after a save, or when the month changes) keeps what it shows, dimmed and not to be pressed, until the fresh answer replaces it in place; it says "Loading…" only the first time (`core/paint.js`, for every section at once). The strip of figures is one height (82px) from 720px, with notes or without. Import and Reconcile have a line of facts under the title ("CSV file · up to 1 MB · 500 rows at most") and keep their sentence behind an "About this" disclosure; the sentence under Transactions about another currency is behind "How this is worked out"; the words of Categories' "Account groups" fold come from the server (`scopes_fold`). Recurring at 1280px cuts no name short: Confirm stands in the Status column and the amount ends the row. Home's three cards are one height from 1500px, and "Where it went" is two columns when it has a row to itself. Accounts has small cards from the server (`side`: what you own by group, held in which currency, what you owe against it), beside the groups from 1500px and under them below that; they are Budget's side cards (`meterCard`, now a shared piece). In the form an account field takes half the width from 1100px, and an open list of categories runs down beside the fields instead of holding a gap open. An opened goal no longer stretches the cards beside it. A debt in another currency says what it is in the display currency ("owed · £1,739 in GBP"). Gold is written as a weight, "1,477.71 g". On a phone every Insights table fits its card; the ring's legend breaks no word; a figure beside a point of a line chart is drawn on a halo so the line does not run through it.

**0.43: what the 0.42 review and walkthrough left open.**

- **Transactions in columns.** From 1280px the list is read across under a header row:
  payee or description (with the note under it), category, account, amount. The server
  sends the column list and each row's parts (`view_transactions`: `columns`, `cells`);
  a phone keeps title, line and amount. A row whose currency is not the display currency
  keeps its own amount and says under it about what that was in the display currency on
  its day (`converted_text`; the rate of that day or the latest earlier one), and one
  sentence under the list says so (`converted_note`). Search also covers the account and
  the amount.
- **Keyboard.** Escape closes an open row (focus back on the row) and, in the transaction
  form, does what Cancel does. After a save the focus goes where the section says
  (`focusNext` in `core/paint.js`): the saved row, the field or button that was used.
  While a message with Undo is up, the next Tab reaches Undo. Tab stays inside the bell's
  list and the waiting list (`trapTab`).
- **Offline.** Transactions saved on the device are shown at the top of the list, marked
  as waiting, in no total. Edit while offline says it needs a connection and leaves the
  list in front.
- **Recurring.** An occurrence recorded by a transaction that only matched has **Not this
  one** (with Undo) and every done row has **Show Transactions**. The choice is stored
  beside the recurring row (tab `recurring_exclusions` since 1.11), and the day a matched transaction fixed the amount
  is kept when its month leaves the sheet (`recorded_on`), so the amount stays locked
  after a prune. Postgres migration `0011_add_recurring_match_columns.py`. Debts and a
  goal to pay a debt off follow skipped repayments through the one function Recurring
  uses (`expectedDays_`).
- **Import.** A statement is refused by the server for an account that has no statements
  (`import_account_no_statement`). On a narrow window a row's reason is a line under the
  row that stays in sight while the columns scroll.
- **Smaller things.** Categories never parts a group between two columns. Home from
  1500px puts the figures and what needs attention side by side with Where it went under
  both. A long Recurring line is one line on a phone until its row is opened. The month
  chosen is kept through a reload. The header says Online, not Phone. Wording: Insights
  periods and the saving sentence, Debts timeline, the daily-fetch permission, Budget's
  notes; a transfer opens on Move money.
- **Files.** The stylesheet is two files (`app/style/ledger.css` and
  `app/style/ledger-additions.css`, from the 0.23 block on); every font size in both is a
  token of the type scale in `_shared/style-tokens.css`. New modules:
  `app/sections/transactions-cells.js`, `app/sections/transactions-waiting.js`,
  `api/recurring-occurrences.gs`, `api/goals-write.gs`.

**Since 0.42, from the walkthrough:** Recurring shows an occurrence whose transaction
already exists (same subcategory, accounts and amount within three days) as
**recorded**, with no Confirm; a probable one keeps Confirm and the form offers **It is
this one**, which ties the existing transaction to it and saves nothing new; one
occurrence can be **skipped** (and expected again), and a skipped one is in no figure.
The skipped days are kept beside the recurring row, one row a day (tab
`recurring_skips` since 1.11), so a restore brings them back.
Needs attention lists only what Recurring still shows as open, one line per recurring
transaction with how many times it was missed. A Budget category's line compares the
spending of its targeted subcategories with their targets, and says the rest
separately; choosing a subcategory fills in its present target. Accounts keeps closed
accounts in a folded **Closed accounts** group with **Reopen**, and says before asking
why an account cannot be closed. A goal can be deleted (with Undo). Import goes back to
the screen it was opened from. Amounts of 10,000,000,000 or more are refused, an empty
*When* is refused, and a transfer between two currencies names the amount that is
missing.

**Icons (since 0.41).** One set, `_shared/icons.js`: a 24 grid, one stroke width
(1.75), drawn at 16, 20 or 24px; no emoji, no picture, no second style. The server
names an icon by key and the page maps the key to the drawing. Every row of
Transactions and every recurring transaction shows its category's icon in its tile and
its **kind** on the tile's corner: a small round marker (arrow in for income, arrow
out for spending, two arrows for a transfer, a slider for an adjustment), named for a
screen reader (`kind_value`, `kind_icon` on the row). A debt repayment and investing
are transfers and are told apart by their category's own icon. Each group of accounts
has an icon (`type_icon`), each account subtype and each payee type its own, and every
way into Import the same upload icon. A sheet seeded before 0.41 keeps its old icon
names for two categories (dividends and interest, other spending); they are replaced
when the lookup is read, so nothing needs re-seeding.

A section's body is as wide as the window lets it be: the page has no width cap and is
not centred. Lists and tables stretch, and card grids gain columns (account groups,
Settings, Categories on a wide window). A form keeps a readable width (`--form`,
680px) and starts at the left edge; a line of prose keeps its measure. A dropdown's
arrow is drawn by the stylesheet (`--chevron`): in the middle of the field's height,
12px from its edge, with room kept so a long choice is cut short before it.

On a phone the title row of Transactions holds Select, as an icon; New transaction is
the + of the dock, and Import and Export are for a computer. A wide screen shows them all.

A payee is added in one of two ways: by typing a new name in the Payee field of New
transaction, or with **New payee** on the Payees screen, before any transaction names
it. Either way a name is compared after normalising (capitals, spaces, punctuation
and accents do not make a different payee). On Payees, a name that is in use is
refused and the payee is named; a name that was merged away is refused and the payee
it became is named; the name of a retired payee brings that payee back as it was.
Payees is also where a payee is edited, merged into another, retired, or removed if
it was never used.

### Importing a bank statement

**Import statement** on the Transactions screen brings a bank's CSV file into one
account:

1. Download the statement from the bank as CSV. Choose the account and the file, then
   **Preview**. Nothing is saved by a preview.
2. The server finds the header row (lines the bank puts above it are skipped), the
   date, description and amount columns (one signed amount, or money out and money
   in), and how dates are written: day first unless the dates themselves say
   otherwise. If the rows look wrong, open **Columns and date format**, correct it,
   and the preview is made again. For a card statement that shows spending without a
   minus sign, tick **Spending is shown as positive**.
3. Every row is shown as it would be saved. A row is ticked when it is new and has a
   category; the category and payee are suggested from what the same description, or
   the payee it names, was recorded as before. Tap a row to choose its category and
   payee; **Use this category for every row with this description** does the rest.
   A row without a category cannot be ticked and is left out.
4. **Import** saves the ticked rows in one go and says what it did. If any ticked row
   cannot be saved, nothing is saved and the row is named.

Importing the same file again is safe. Each imported transaction keeps a reference
made from its account, date, amount, description and its place among identical lines
of the file, so the same line is never imported twice, while two identical purchases
on one day both come in. A line that matches a transaction recorded by hand (same
account, date and amount) is shown as a duplicate and left unticked; tick it if it
really is another one. A row imported before and deleted since stays unticked too.

Money moved between two of your own accounts is not detected: give that row the
Transfer (or Debt repayment) category and choose the other account, and import it
from one statement only. The other statement then shows it as a duplicate. Both
accounts must be in the same currency; otherwise add it by hand.

Limits, set by the server (`IMPORT_MAX_CHARS`, `IMPORT_MAX_ROWS` in
`api/import-schema.gs`): 1 MB of text and 500 rows per import. A larger file is
refused with a sentence that says to split it, for example one file per month.
Amounts are read by the app's own strict rule, after thousands separators, currency
signs, brackets, a trailing minus and `DR`/`CR` are taken away; a decimal comma
(`1.234,56`) is refused, not guessed. Dates follow the rules of any transaction: not
before the account was tracked, not in frozen history, not more than a day ahead.

The reference is the `import_ref` column of the `transactions` tab (added by the
backend the first time it opens the tab) and of the `transactions` table in Postgres
(migration `0007_add_transaction_import_ref.py`, applied by the next
`make ledger-serve` or `make ledger-sync`). Sync, verify, prune and restore carry it
like any other column, so a restored sheet still knows what was imported. An
imported row's `request_id` is the id of the import it came in with.

### Import from CSV: projects, beneficiaries, accounts, payees, recurring and transactions

Since 0.40 the Import screen takes files with named columns, eight kinds in all with the statement, chosen under **What to
import**. It is opened from Settings → **Import from CSV**, from the **Import**
button on Projects, Beneficiaries, Accounts, Payees, Recurring and Budget (each opens it on its own kind), and from
**Import statement** on Transactions (the bank statement above, unchanged).

| What to import | One row is | Needed columns | Already there when |
|---|---|---|---|
| 1. Projects | a project (0.61) | Name, Type | a project has that name; it is left as it is |
| 2. Beneficiaries | a person (0.61) | Name | the person says the same; anything the file fills in differently is an Update, an empty cell changes nothing, and *Self* is refused |
| 3. Accounts, with opening balances | an account | Name, Type, Currency, Tracking from, Opening balance | an open account has that name |
| 4. Payees | a payee | Name | a payee in use has that name, compared as the Payees screen compares names (a retired one comes back) |
| 5. Recurring transactions | a recurring transaction | Name, Category, Account, Amount, Frequency, Starts on | one that is set up has the same name, category and accounts (the amount and schedule are not compared: a file never changes what is there) |
| 6. Transactions, several accounts in one file | a transaction | Date, Account, Category, and Amount (or Money out and Money in) | its Ref is on a transaction that says the same (one that differs is an Update, 0.59); without a Ref, the same rule as a statement's line, worked out for the row's own account: its reference was imported before, or a transaction with that account, day and amount is recorded |
| 7. Budget, a target for each category | the target of a spending category from a month on (0.60) | Month, Category, Amount | that month has the same amount and notes; another amount, or other notes, is an Update |
| Bank statement, into one account | a line of the statement | (the columns are found, or chosen) | as described above |

**Load them in that order.** A row that names an account that is not there is
refused; no account is ever made from a payees, recurring or transactions file. The
optional Project column of files 3 to 6 names an open project the same way; an empty
cell leaves an existing transaction's project as it is. A
payee named in a recurring or transactions file that is not a payee yet *is* added,
as the Add form adds one, and the preview says how many and which.

How it works, for the seven kinds of file with named columns:

1. Choose the kind. The screen lists its columns (name, needed or optional, what goes
   in it, allowed values, an example), all from the server, and **Download template**
   saves a file with the column names and two example rows.
2. Choose the file and press **Preview**. Nothing is written. Every row is shown as
   **OK**, **Already there** or **Refused**, with the reason beside it; refused rows
   come first, and the list can be narrowed to one status.
3. **Import** saves the OK rows together. Rows that are already there and refused
   rows are left out and counted (the same "import what is good, report the rest"
   the statement import does). Correct the refused rows in the file and import it
   again: the rows already imported are then "already there".

Rules worth knowing:

- **The first row holds the column names**, in any order. Extra columns are ignored
  and named in a note. Comma, semicolon and tab separated files are read.
- **Things are named, not numbered.** An account, a category, a payee and a person
  are written as the app shows them. Capitals and spaces do not matter; the spelling
  does. A name that is not there, or that two things share, refuses the row with a
  sentence that quotes the value and names the column. Nothing is guessed.
- **Every row passes the same checks as the form** for that thing, and is stored by
  the same function, so a rule can never differ between a form and a file.
- **Amounts are in the account's own currency.** In a transactions file money out of
  `Account` is negative and money in is positive. A transfer or a repayment is **one
  row**: `Account`, a negative amount and `Other account` (or the other way round
  with a positive amount). When the two accounts hold different currencies,
  `Other amount` says what arrived in the other one; no rate is ever assumed. If the
  file gives the same transfer from both accounts, the second row is shown as "the
  other side of row N" and recorded once.
- **`For`** (spending only) says who a row was for: `Reena`, `Reena, Aryan` (shared
  evenly) or `Rohit 50%, Reena 50%`.
- **An opening balance** is stored exactly as the Accounts form stores it: on the
  account, with its Tracking from date. A debt is zero or negative.
- **A file exported from Transactions can be imported**: it has the same columns, and
  what the file of everything has besides is ignored.
- **A template has the number and name of the file it is for**: `6-budget-template.csv` (1.18).
- **Limits:** 1 MB and 500 rows per file, as for a statement.
- **An import is taken only for the preview it was pressed on.** If the book changed
  in between so that any row would now be something else, nothing is written and the
  screen asks for the preview again. The same import sent twice adds nothing.

Sample files to try it with, and what each should show, are in
[`tests/support/import/`](tests/support/import/README.md). `make ledger-stand-in SEED=empty`
serves the app over an empty book to try them on, with nothing real involved.

In the code: `api/import-types.gs` (the kinds, their columns, words and templates),
`api/import-table.gs` (`preview_import_file`, a read; `commit_import_file`, a change)
`api/import-table-rows.gs` (what a row of each kind is, and its save),
`api/import-transactions.gs` (the same for transactions) and `api/import-refs.gs` (the Ref);
`app/sections/import-table.js` draws them. No new tab or column was needed.

### Exporting transactions to CSV

**Export** on the Transactions screen (since 0.32, beside Import statement) makes a
CSV file of transactions and hands it to the browser to save. It offers two choices:

- **What this list shows**: the month in the header with the filter and search as
  they stand, so the file has exactly the rows on screen (all of them, not only the
  first 250 the list draws).
- **Everything in the sheet**: every month the sheet holds, whatever the list is
  narrowed to.

The sheet holds a window of history (see [Sync](#sync)). Once a sync has moved older
months to Postgres they are in neither file, and the sentence shown after an export
of everything says so, with the date the sheet's history starts. A month read from
Postgres (older than the window) has no Export button.

**The file of a month takes the place of the one that was filled in** (since 1.18). It is
called `0-2027-01-transactions.csv` and has the columns of an import, the Refs included,
so importing it again changes nothing. A list that is narrowed is saved as
`0-2027-01-transactions-filtered.csv`, every month as `0-all-months-transactions.csv`, and
everything in the sheet as `0-all-transactions.csv`. A browser that finds a file of that
name in its folder adds a number to the new one. `Other amount` is filled only when
the two accounts hold different currencies, as an import asks for it (1.19).

**A transaction added in the app has a Ref too** (since 1.19): `A2701-001`, the year, the
month and the next number of that month, with an A so that it is never one numbered by
hand. It is given under the write lock (`appRefs_`, `api/import-refs.gs`), is never used
again, and stays when the date is changed. Edit transaction shows it under its title. It
is stored as `app_a2701-001`, not `ref_`: a row of a file with the same account, day and
amount is then the same transaction and gives it its own Ref, so what was added on the
phone can be written in the file later and is there once. Confirmed payments have one too.

One row per transaction, oldest first. A transfer is one row: the account the money
left, a negative amount, and where it went. Deleted transactions are left out. The
columns are fixed, in this order; the last five are only in the file of everything:

| Column | What it holds |
|---|---|
| `Ref` | The name the row was given in its file, or the one the app gave it (`A2701-001`, 1.19). Empty for a line of a bank statement, or one added in the app before 1.19. |
| `Date` | The day, `YYYY-MM-DD`. |
| `Account` | The account the money left; for money in, the account it arrived in. |
| `Type` | Spending, Income, Transfer, Adjustment: the category's type. |
| `Category group` | The group, e.g. Food. |
| `Category` | The subcategory, e.g. Groceries. |
| `Payee` | The payee's name, or empty. |
| `Description` | As typed. |
| `Amount` | Signed, in the account's currency: negative for money out. A plain number with a full stop and two places, no thousands separator, no currency sign. |
| `For` | Who it was for: empty for you, a name, or shares: `Rohit 50%, Reena 50%`. In the file of everything always with shares. |
| `Other account` | For a row with two accounts, the one the money arrived in. |
| `Other amount` | What arrived there, positive, in that account's currency. |
| `Project` | The project it belongs to (0.61), or empty. |
| `Currency` | The account's currency code. |
| `Amount in display currency` | The same amount in the display currency at that day's rate; empty when there is no rate for the day (the sentence says how many). |
| `Display currency` | The display currency's code, so the header never changes with the setting. |
| `Other currency` | That account's currency code. |
| `Id` | The transaction's id in the sheet. |

The file is UTF-8 with a byte-order mark (so Excel reads the accents and currency
names), lines end in CRLF, and cells are quoted as RFC 4180 says. A text cell that
starts with `=`, `+`, `-`, `@`, a tab or a carriage return is written with an
apostrophe in front, so a spreadsheet shows it as text and never runs it as a
formula; amounts are exempt, so a negative amount stays a number. One file takes at
most 5,000 transactions: more is refused with a sentence that says to narrow the
list or export a month at a time. With nothing to export there is a sentence and no
file. The server (`api/export-core.gs`, action `export_transactions`) decides all of
this; the page only saves what it is sent.

### Reconciling an account against its statement

**Reconcile** (since 0.32) is an action on the row of every open bank, cash and debt
account on Accounts (tap the row). An investment is known by its valuations and has
no Reconcile; a closed account has no row.

1. Enter the statement's **closing date** (it starts on the last day of last month)
   and its **closing balance**, in the account's own currency. Nothing is converted.
   For a debt, enter what you owed as a negative number.
2. **Compare** shows what Ledger held at the end of that day beside the statement's
   balance, and says in a sentence whether they match or by how much Ledger is higher
   or lower. Under it is every transaction of the account since the last
   reconciliation up to that date, oldest first as a statement lists them, each with
   the running balance, to check line by line.
3. When they match, **Record as reconciled** saves it. When they do not, correct the
   transactions (a missing one, one entered twice, a wrong amount) with New
   transaction or Import statement, then compare again. Ledger never adds a
   balancing adjustment of its own.

The Accounts row then says **Reconciled to 30 Nov 2026**. If a transaction dated on
or before that day is later added, changed or deleted, the row says so instead:
**No longer matches its 30 Nov statement: £12.40 out**. This is worked out each time
Accounts is opened; nothing is blocked. Reconciling again to the same date, once the
books are right, corrects the record.

The rules, all the server's (`api/reconcile-core.gs`):

- The date must be a real date, not in the future, not before the account's Tracking
  from date, and not in frozen history (before the sheet's window). Each is refused
  with its own sentence.
- A later date is a new reconciliation. The same date as the latest corrects it. An
  earlier date is refused unless you tick the offer to **replace** the latest one,
  and it must still be after the one before that.
- Saving works the balance out again and refuses if it no longer matches. The same
  save sent twice (a lost answer) is one record.

Reconciliations are the `reconciliations` tab (made by the first save; columns
`account_id`, `statement_date`, `statement_balance`, `currency_code`, `request_id`
and the four every tab has) and the `reconciliations` table in Postgres (migration
`0008_create_reconciliations.py`, applied by the next `make ledger-serve` or
`make ledger-sync`). Sync, verify, restore and reset carry it like any other data
tab. Deploy the backend and update the local job together: from 0.32 a restore
sends, and the backend expects, this tab among the others.

### Goals

**Goals** (since 0.33; after Recurring in the side navigation, under More on a phone)
holds what you are saving up for and the debts you are paying off. A goal has a name
and is linked to **one account**:

- **Save up**: one open bank, cash or investment account, and an amount to reach.
  Progress is what the account holds (an investment at its latest valuation), or,
  with a **starting amount**, only what it holds above that.
- **Pay off a debt**: one open debt. Leave the amount empty to pay it off completely,
  or enter the most you want to still owe. Progress is what has been repaid since the
  goal was made; the server records what was owed that day.

A date to reach it by is optional. Everything is in the linked account's own
currency; where that is not your display currency a second line gives the figures in
it at today's rate.

Each goal shows its progress as a bar with the figures as text, what is still needed,
and one sentence about the pace, for example *On track: you add about £420 a month
and need £350* or *Behind: you add about £120 a month and need £350; at this pace
you reach it in Aug 2028*. Without a date the sentence gives the month the recent
pace gets there. Tap a goal for its facts, **Edit** and **Close goal**. A goal that is
reached says so and offers **Mark as reached and close**. A closed goal is kept in
the list under **Closed**, marked Reached or Closed, and can no longer be changed.

The rules, all the server's (`api/goals-core.gs`, `view_goals`, `create_goal`,
`update_goal`, `close_goal`):

- **An account backs one open goal at a time**, whichever kind, so a balance is never
  counted twice. A second goal on the same account is refused by name until the first
  is closed.
- **Needed each month** is what is still needed divided by the months from this
  month to the month of the date (December to June is six; never less than one).
- **Recent pace** is the average change of that account over the last three full
  months, from its own transactions. Only months the sheet still holds whole are
  counted (not before the account's Tracking from date, not before the sync
  cut-off); with none there is *no pace yet*. A debt with a running monthly repayment
  in Recurring is paced by that schedule instead, the same figure Debts shows.
- The states are on track, behind (a date that has passed, or a balance that has not
  grown, is behind too), reached, no pace yet, and account closed (the goal stops
  moving: edit it to use another account, or close it).
- The date must be after today. Every refusal has its own sentence. The same save
  sent twice (a lost answer) is one goal; an edit or a close needs the copy on screen
  to be current.

Goals are the `goals` tab (made by the first save; columns `name`, `kind`,
`account_id`, `target_amount`, `start_amount`, `target_on`, `currency_code`,
`closed_on`, `outcome`, `request_id` and the four every tab has) and the `goals`
table in Postgres (migration `0009_create_goals.py`, applied by the next
`make ledger-serve` or `make ledger-sync`). Sync, verify, restore and reset carry it
like any other data tab. Deploy the backend and update the local job together: from
0.33 a restore sends, and the backend expects, this tab among the others.

### Many at once, and faster entry

Since 0.34 (`api/transactions-bulk.gs`; no new tab and no new column).

**Select** on Transactions turns the list into a selection: every row has a tick (the
whole row is its target), and a bar that stays in sight says how many are ticked and
offers *Select all shown*, *Clear*, *Done*, and the actions the server lists:
**Change category**, **Change payee**, **Delete**. A row on a closed account cannot be
ticked and says why. Another search or filter clears the ticks; another month, Escape
or Back leaves the selection. A selection takes at most 200 rows (the server's limit).

- An action first asks the server what this selection can have (`preview_bulk`, a POST
  that writes nothing): for a category, only the categories every ticked row passes
  with, so nothing can be chosen that would be refused; a selection that mixes kinds,
  or a payee for a transfer, gets the reason instead of a field.
- `bulk_update_transactions` takes `{ rows: [{ id, expected_updated_at }], change:
  { subcategory_key } | { payee_name }, request_id }` and `bulk_delete_transactions`
  the rows. Every row is checked exactly as `update_transaction` / `delete_transaction`
  check one (the same functions) **before anything is written**. One row that fails
  refuses them all (`bulk_refused`): the sentence names the first three and why, then
  counts the rest. Passed, each changed column is written in one write. A category
  change never touches the amounts, accounts, people or split of a row.

**A delete is final** (0.74). It asks first, and says that it cannot be undone. There
is no Undo, no list of what was deleted and no request that restores one. The row
stays in the sheet marked `deleted_at` only so the sync can take it out of Postgres
too, and it is in no figure, no search and no count: a project or a beneficiary that
only deleted transactions name can be removed. An imported line that was deleted
stays "deleted since" in Import and is not brought back by importing the file again.

**Repeat**, on a row between Edit and Delete, opens New transaction on a copy:
everything the transaction has (kind, category, accounts, amounts, payee, people with
their shares, description) but its date, which is now, and with a `request_id` of its
own. Nothing is saved until you save it.

**A payee remembers.** Typing a payee used before fills in the category, the account
and the people of its last transaction, each only where you have not chosen one
yourself, and says so under the field ("Filled from your last Tesco.") with **Undo**,
which puts the form back as it was. The values and the words come from `match_payee`.
The people come with an even split, which the line under them shows.

**Several in a row.** Opening New transaction puts the keyboard in the amount (a
decimal keypad on a phone), and so does each **Save and add another** (since 0.39 a
plain Save returns to the list). The category and the accounts stay for the next
entry, as before. The date still goes back to now; when the entry just
saved had a date of its own, *Same date and time as the last entry* under the field
brings it back in one press.

### What needs attention

Since 0.33 one list, worked out by the server each time it is asked
(`view_attention`, `api/attention-core.gs`; it reads and never writes), says what
needs you:

- a **recurring transaction** that is overdue (its day has passed, back to the first
  of last month, and it is not confirmed) or due within 7 days. One line per item:
  the latest day missed, else the next one;
- a **card or loan payment**: a recurring debt repayment, worded as a payment to that
  debt. Ledger holds no payment due date for an account, so a debt with no recurring
  repayment has no line; none is invented;
- an **account that no longer matches** its last reconciliation;
- a **goal** that has fallen behind, or is reached and waiting to be closed.

Overdue comes first (longest overdue first), then what is due (soonest first), then
accounts, goals behind, goals reached. An item goes when its cause does: confirm the
recurring item, correct or reconcile the account, close the goal.

Since 0.56 it is called **Alerts**: a screen of its own under Home in the menu (under
More on a phone) with the count beside its name, and the list in groups (To fix,
Overdue, Coming up, To check, Goals). The **bell** in the header carries the same count
and opens the same groups in a drawer at the right; it is hidden at zero. Home keeps
only its *Goals* card, with the first three open goals. Tapping a line opens the screen,
month and row it is about. On an **installed app** the icon carries the count where
the browser supports it (`navigator.setAppBadge`), cleared at zero and when the app
locks. There are no push notifications and no email: both would need a new Apps
Script permission.

The list is asked for once after sign-in and once after every saved change, not with
every screen.

### Offline, and screens that open at once

Since 0.30 the app opens with no connection, shows a screen it has shown before
without waiting, and keeps a new transaction that could not be sent.

**The offline shell.** `app/sw.js` is a service worker, registered by `index.html` by
a relative address, so its scope is the app's folder wherever it is served from. It
keeps the app's own files (`app/` and `_shared/`) in Cache Storage under
`ledger-shell-<version>` and nothing else: a request to the Apps Script endpoint, to
the local job on `127.0.0.1:8003` or to any other origin is never answered or kept
by it, so nothing a person entered and nothing the server answered is ever in Cache
Storage. It asks the network first and gives the kept copy only when the network
fails or has not answered in three seconds, so the files always come from one
release while the network is there. The page tells the worker which files make up
its version and the worker fetches the ones it has not kept, so the app opens
offline after one visit. A release changes `VERSION` in `sw.js` (a test keeps it
equal to `LEDGER_VERSION`): the new worker takes over at once and deletes the caches
of earlier versions. The page's own check for a new version asks for itself with
`cache: 'no-store'`, which the worker leaves alone, so that check and the
**Reload** banner work exactly as before. The web fonts are not kept: offline the
page falls back to the device's own.

Signing in needs the server. A locked app that is offline says so on the sign-in
screen. This sentence, the notice below and the words of the outbox are the only
ones the page owns (the server cannot send them); they are all in `WORDS` in
`app/core/offline.js`.

**The last answers.** `app/core/api.js` remembers, in memory only, what the server
last answered to each screen's question (every `view_*` action and `get_options`),
keyed by the action and everything sent with it, so each month and each filter has
its own. When a section is opened again, or the month is changed back, the screen is
drawn from that answer at once and the server is asked again behind it, with the
thin bar showing; if the new answer differs the screen is drawn again in place,
keeping the focus, the caret, what is typed and the scroll position, and if it is
the same nothing is redrawn. If the server cannot be reached the screen stays, under
the notice "Showing what was loaded at HH:MM. You are offline.". Nothing remembered
is written to `localStorage`, `sessionStorage`, IndexedDB or Cache Storage. After a
saved change (`lg:reload`) what was made from a tab the change wrote to is dropped
(since 0.47 the server says which; everything, when it does not or its answer was
lost), and all of it when the app is locked and when the session changes, so nothing
from before a change is shown as current.

**The outbox.** If saving a new transaction fails because the server was not reached
or its answer was lost (not because the server refused it), the transaction is kept
on the device and the form says "Saved on this device. It will be sent when you are
back online." This is the one place the app stores anything a person entered:
`localStorage` key `lg_outbox`, holding exactly what `create_transaction` would have
been sent, without the session. Each entry carries its `request_id`, so sending it
again is safe: the server saves an id once and answers a repeat with the row it has.
The entries are sent one at a time, in order, only while signed in: when the browser
says it is back online, after sign-in, when the app is opened and when it comes back
to the front. Since 0.51 an entry that waits while the device is online (the server
was reached and its answer lost) is also tried again by itself, after 15 seconds and
then twice as long each time up to 5 minutes, and the form then says "Saved on this
device: the server did not answer. It is sent again by itself in a moment, and is
never saved twice." An entry the server refuses stays, with the server's sentence, and
does not hold up the rest. A pill in the header ("2 waiting to send") opens the
list, where each entry has **Send now** and **Discard** (which asks first). Only a
new transaction waits like this; an edit, a delete, an import and every other change
is answered or refused there and then. The add form needs the lists it draws from;
offline it has them if any form was opened since sign-in, and otherwise says it
could not reach the server. To clear the outbox by hand, discard each entry in the
list, or remove `lg_outbox` in the browser's storage for the site.

### When the app itself fails: App problems

Since 0.35 (`app/core/report.js`, `api/client-errors-core.gs`; one new tab,
`client_errors`, and no migration).

A screen that throws on a phone used to be seen by nobody. Now the app notes it and
tells the server, and **Settings → App problems** shows how many there were in the
last 7 days and the latest five, with **Clear** (asked first).

- **What is caught.** An error nothing caught (`error` on the window), a promise nobody
  handled (`unhandledrejection`), a screen that could not be drawn (the guarded path in
  `core/paint.js`) and an answer that could not be read (`invalid_response` in
  `core/api.js`, with the name of the request and nothing of it).
- **What a report holds.** A short message, at most six lines of stack, the app's
  version, the section, the request in hand, the window's size, online or not, the kind
  of device in two words (`iPhone Safari`), and the time. **Never** an amount, a name,
  a description, an account, a token, a PIN, a request or an answer. `scrub` takes out
  whatever is in double quotes or backticks, whatever is in single quotes unless it is
  a name from the code (`reading 'rows'`), email addresses, ids, the site's address and
  anything after a `?` or `#`, long runs of letters and digits, and every number of two
  digits or more (a place in the app's own files, `home.js:120:14`, is kept). The server
  checks and caps every field and scrubs the text again (`scrubClientText_`): the two
  are the same rules, and one test feeds both the same hostile inputs.
- **How it is sent.** `log_client_error` (POST, quiet: no loader, no toast), only while
  someone is signed in and online. Before that, reports wait **in memory only**, 20 at
  most. The same error is sent once, and a session sends at most 10, so a screen that
  fails on every draw cannot fill the sheet. Reporting never throws, shows nothing and
  is never waited for; an unreadable answer to a report is not itself reported.
- **On the server.** The tab keeps the newest 500 rows. Logging takes the lock but does
  not change the data version (no screen is asked for again because of it). A tab that
  cannot be written answers `logged: false` and logs the code `log_failed`, nothing else.
- **The tab is a log, treated as `audit_access` is.** No sync columns; the job never
  reads it and Postgres has no table for it; a restore never writes it; `reset_data`
  keeps it (`resetKeptTabs_`). It is made by the first report, never by reading Settings.
- **The failed screen** says one sentence and offers **Try again** (asks the server
  again) and **Reload** (loads the page again).

### Accessibility

Since 0.35 every screen and state is held to WCAG 2.2 AA, and two tests keep it there.

- **Structure.** One `h1` per view (the page's title; at the gate, *Unlock*), a card's
  title is an `h2`, a heading inside a card an `h3`; a dialog's title is its own `h2`.
  One `main`, the navigation named, a **Skip to content** link as the first stop, the
  tab's title names the section (`Budget · Ledger`), and a polite line (`#announcer`)
  says the section's name when it changes and the bell's count when that changes.
- **Keyboard.** Everything that can be pressed is a button or says it is one and is in
  the tab order. Escape closes the top thing. While the More sheet is open, the page
  behind it and (since 0.36) the skip link, whose target is that page, cannot be reached. When what was open closes, the focus
  goes back to the control that opened it (`keepFocus` in `core/paint.js` remembers
  the last three); it is never left on the page's body.
- **Forms.** The line under a field is tied to it (`aria-describedby`) by `tieHints`,
  on the HTML every section writes, so no section has to remember. A save the server
  refused puts the focus on the sentence that says why (an alert). The server does
  not say which field was wrong, so no field is marked invalid.
- **Seeing it.** A field's edge is `--field-edge` (3:1 on a card and on the page, both
  themes); bars, the pace line, pressed chips and the focus ring are in the contrast
  table. Nothing moves for someone who asked for less motion.
- **Tests.** `tests/a11y-frontend.cjs` draws every section, every form and question,
  the gate, the More sheet, the dialogs, the toast and the failed screen from seeded
  server answers, and checks the markup rule by rule (names, ids that are pointed at,
  one `h1` and no skipped level, pictures named or hidden, roles and tab order, lists,
  alerts, hints tied to fields, landmarks). `tests/contrast-frontend.cjs` works out
  every text and non-text colour pair from the tokens. Focus order, focus return
  and the themes as drawn are checked in a real browser by `make ledger-e2e`
  (`keyboard.e2e.cjs`, `smoke.e2e.cjs`); reflow at 320px is checked on screen.

### Speed: what is kept, and when it is forgotten (0.47)

A request to Apps Script costs about two seconds before any code of ours runs, and
after that its cost is the number of calls it makes to Google's services. Before 0.47
a view made 30 to 90 calls to the spreadsheet and took 5 to 9 seconds; the first
screen was four such requests one after the other.

**A read never writes.** Every GET (and every preview) runs in read mode
(`api/app-sheets.gs`): the spreadsheet is opened once, each tab is found and read once
(`getDataRange().getValues()`) however many helpers ask for it, and nothing is created,
checked or written: no header check, no missing tab made, no audit row for a ping, no
flag written by Accounts. A missing tab reads as empty and is made by the first
change that writes to it. A change runs in write mode: the same single open, plus a
record of every tab it wrote to.

**What the server keeps (CacheService, six hours at most).**

| Kept | Key | Used for |
|---|---|---|
| A tab's values | `lg:t:<tab>:<epoch>.<tab version>` | Any read that needs the tab |
| A whole answer | `lg:q:<action>:<hash of app version, action, parameters, the versions of every tab the action may read>` | Every `view_*` action and `get_options` (the plans are in `api/app-read.gs`) |
| The session and the lock state of the address | one `getAll` | Signing a request in: one cache read |

A value over 90,000 characters is kept in pieces (CacheService takes 100 KB per key)
with a mark that makes a half-kept value read as nothing; over twelve pieces it is not
kept. Never kept as an answer: `ping`, `check_lookups`, `check_balances`,
`match_payee`, `get_transaction`, `export_transactions`, and anything answered
`ok: false`. An answer also records the day (home timezone) it was made on,
and is worked out again on another day. If the cache cannot be read or written the
request is answered from the sheet as before.

**How it is forgotten.** One Script Property, `LEDGER_TAB_VERSIONS`, holds a number per
tab and an epoch. A change, inside the script lock it already holds and before it
answers, adds one to every tab it wrote to (`commitVersions_`, `api/app-versions.gs`).
The keys above contain those numbers, so what was kept from before the change is
never asked for again: nothing has to be deleted. Before its first write a change sets
`LEDGER_WRITING`; while that is set every read goes to the sheet. A change that was
killed half way leaves it set: the next change, or the first read seven minutes later,
moves the epoch, which forgets everything. A reset, a restore and a prune move the
epoch too. A cell changed by hand moves its tab's number (`onEdit`); see the runbook
for what a hand edit cannot report. No figure from before a change can be shown after
it: `tests/cache-changes-backend.cjs` makes every kind of change the app can send and
after each compares every screen with the same question answered with the cache off,
and the test runtime fails any test in which a read writes, or a change writes a tab
without moving its number.

**One request for several questions.** `view_batch` (GET, `q` = a JSON list of up to
twelve questions) answers each as its own action would, in one request, and says for
each kept answer which tabs it was made from. Every successful change says which tabs
it wrote to (`changed`; `['*']` when it moved everything).

**The page** (`app/core/api.js`, `core/batch.js`, `core/prefetch.js`). Questions asked in
the same moment go as one `view_batch`: the first screen is one request, not four. A
moment after the first screen, and after every change, the screens most likely to be
opened next (Transactions, Accounts, Insights, Recurring, Budget, Payees, and the
forms' lists) are asked for behind it, in two requests, without the loader. A screen
that is remembered is drawn at once and looked up again behind what is shown, as since
0.30. After a change the page forgets only the answers made from a tab the change
wrote to; if the change did not say, or its answer was lost, it forgets everything.
What is remembered is in memory only: nothing the server answered is written to the
device, as before. A backend older than 0.47 answers `unknown_action` to `view_batch`
once and is then asked one question at a time.

Since 0.52 a change and a sign-in carry what would be asked next (`?then=<json>` on the
POST's address, never in its body): the answers come back as `then`, beside `changed`,
and are remembered as if each had been asked (`core/follow.js` keeps the questions of
the screen in front and the one before it; nothing else). A backend older than 0.52
ignores the address and is asked afterwards, as before. Behind the screen the page asks
in four requests: the months beside the one on screen and the other insights; the forms'
lists, Home, Transactions, Accounts; Insights, Recurring, Budget, Payees; Debts, Goals,
Categories and Settings' people. A step of a month or another insight asks only the
first of them (`prefetchNear`).

**Rates for imported dates.** After an import is committed, with the daily fetch, and
on Settings → Fetch today's rates, the server looks for transactions dated on a day no
rate reaches (none on or before it) and fetches those days itself
(`api/rates-backfill.gs`): one request per symbol for the whole span, from a week
before the first such day, at most 800 days a run. It writes only whole days, never
changes a rate that exists, never fails the import, and says in the import's message
how many days it added and how many are still missing. The rule is unchanged: the rate
of the day, else the latest earlier one.

**Reading the timings.** `make ledger-dev-read READ=view_home PARAMS='month=2026-12'`
(developer key) adds `timings` to the answer: `total_ms`, `sheet_ms` (the spreadsheet's
share), `tabs_read`, and `phases`, slowest first, each with its milliseconds and its
number of calls (`auth`, `versions`, `cache_read`, `open`, `zone`, `tab:<name>`,
`handler:<action>`, `cache_write`, `serialise`). Run it twice: the first is the cost
after a change, the second (`tabs_read: 0`) the cost of a kept answer. The executions
log says the same in one line (`answerReads_: action=… answer=computed|kept`).
`timings` is never sent to the page.

**Tests.** `tests/cache-backend.cjs` (a budget of calls for every GET action: one
open, one read per tab, no write, none at all when kept; pieces over 100 KB; a cache
that fails), `tests/cache-changes-backend.cjs`, `tests/cache-frontend.cjs`,
`tests/rates-backfill-backend.cjs`, `tests/e2e/speed.e2e.cjs` (the first screen is one
request; a prefetched screen is drawn before the backend answers and never says
Loading; after a change the figures on screen are the new ones).

### Insights: one insight at a time

The Insights screen (side navigation; under More on a phone) answers one question at
a time since 0.45. Its header row has a **Show** dropdown (the insight) and a
**Period** dropdown (0.46; one row at every width): the last 6 months (the default), the last 12, this year, and four short
ones (see *Periods of days* below). What is chosen is kept on the device as two
names (`lg_insights`: view and period, no figures), so it is still chosen after a
reload; another screen opens Insights on one by name with
`lg:open` and `insights:<view>[:<period>]`.

It is one GET per insight and period, `view_insight` with `view` and `span`, kept in
memory like every other view; the answer holds every level a click can open, so
pointing, selecting, sorting and opening ask the server nothing. The list of
insights (key, label, icon, description), the periods, every figure as text, every
sentence, the kind of chart and the colour slot of each series are the server's
(`api/insight-view.gs`, with `insight-spending.gs`, `insight-time.gs` and
`insight-changes.gs`, on the facts of `api/insights-core.gs`);
`app/sections/insights.js` adds nothing up. The six-card answer of 0.31,
`view_insights`, is still served and no longer drawn.

| Insight | What it shows | A click opens |
|---|---|---|
| Spending by category | A bar per top-level category, largest first, with its share and number of transactions. | The category's subcategories, then a subcategory's transactions with a column per month, week or day. |
| Income and spending over time | Income and Spending as two columns per month (week, day) and Left over as a line, with Home's definitions and the savings rate. | What was spent in that column, by category, then its transactions. |
| Where the money went | A ring: essential against discretionary. A second tab: who it was for. | The categories of a slice, then their transactions. |
| Top payees | A bar per payee, the twelve largest and the rest as one bar; the table lists every payee. | The payee's transactions. |
| Net worth over time | Net worth at each month end as a line; a second tab stacks it by kind of account. It says how much of the change came from saving. | The accounts behind a point, each with its balance that day. |
| Debt | What is owed at each month end; a second tab: what was repaid and what it cost in interest and fees. Each pound is counted once, and the sentence under the chart says where. | The accounts owed on at that point. |
| What changed | Spending against the period of the same length just before, per category: what rose (amber, hatched) and what fell (teal), from a centre line. Over six or twelve months with too little history it says so and offers Last month and Last 30 days. | The category's subcategories, compared the same way. |

**Using it.** Pointing at a mark, or moving the keyboard to it, shows its exact
figures in a tooltip. A click or Enter opens the level under it, or selects it when
there is nothing under it; the breadcrumb, its Back arrow and Escape go back one
level and the keyboard returns to the mark that was opened. The chart is one Tab
stop and the arrow keys move between its marks. On a touch screen the first tap
selects a mark and keeps its figures up, the second opens it. A selected mark is
marked in the table and a selected row in the chart. A heading of the table sorts
by its column, and again turns it round. The table is the chart's text alternative:
every mark also carries its figures as an `aria-label`.

**The charts** are hand-written SVG with no library: `app/core/charts-scale.js`
(scales, ticks, paths, arcs), `charts-bars.js` (horizontal bars, also from a centre
line, and the ring), `charts-xy.js` (columns, stacks, lines and areas over time) and
`charts-tip.js` (tooltip, keys, selection). They are pure functions from the server's
payload and a width to a string of SVG, drawn again when the width changes. Colours
come from the tokens through six series slots in `app/style/ledger-insights.css`;
slots also differ by pattern (plain, hatched, dotted, lined) and every series is
named in a legend or labelled directly, so nothing is told by colour alone. Marks
grow in over a third of a second, and not at all under `prefers-reduced-motion`.

**With little or nothing to show.** An empty book has one sentence and a *New
transaction* button under the dropdown, whatever is chosen. When the records start
inside the period the page says so under the insight ("Records start in October
2026, so 3 months are shown"). A month with no figures is drawn as a gap, never as
zero.

**Periods of days (since 0.41).** Four more periods, listed before the three of
months; the list, the labels and all the date arithmetic are the server's
(`insightSpans_`, `api/insights-days.gs`), from today in the book's home timezone.

| Period | Days it covers | Drawn |
|---|---|---|
| Last 7 days | The seven days ending today | Day by day |
| Last week | The calendar week before this one, Monday to Sunday | Day by day |
| Last 30 days | The thirty days ending today | Week by week, Monday to Sunday; the first and last week are cut to the period |
| Last month | The calendar month before this one | Week by week, the same way |

Over a short period every insight is drawn day by day or week by week instead of
month by month. Net worth and Debt are then what was owned and owed at the end of
each day or week, and the change is measured from the evening before the period
began. What changed compares the period with the same number of days just before it
(Last month: with the calendar month before).

The sheet holds this month and the three before it, so a short period is always
worked out from the sheet, each amount at the rate of its own day (or the latest one
before it); the sync's reports, which are by month, are not used for it, and
`jobs/views/` has no Insights of its own. The weeks of *Last month* add up to the
penny to that month in the six-month view.

**Where a month's figures come from.** A month still in the sheet is worked out from
the sheet, by the same code as Home (`monthSums_` in `api/home-core.gs`), so the
latest month equals Home to the penny; each amount is converted at the rate of its
own day. A month that a sync has moved out of the sheet is read from the
`monthly-summary` and `net-worth` reports (a month in between with nothing in it has a
row of zeros there). A month in neither (or whose report is in
another display currency) is drawn as a marked gap, with one sentence above the
cards, and is never drawn as zero; totals and averages then say they cover "the N
months with figures". Months before the first record are not drawn. Before the first
sync nothing has left the sheet and no report is needed.

**What is left out, and said on the screen.** Payees and people are only kept month
by month while a month is in the sheet (the payee and beneficiary reports are
all-time), so those two lists cover the months still in the sheet and say so. The
split of the change in net worth is left out when a month in between has no figures
or an exchange rate is missing, because the two parts would not add up. The latest
month is the month so far.

**Charts.** Each chart says every column again in words for a screen reader and on
hover, and has its figures as a table under "Show the figures"; nothing is told by
colour alone. A chart wider than its card scrolls inside the card. `view_insights`
reads each tab once and, like `view_home`, is never kept in the server's cache (a
cell changed in the sheet shows at the next request); the app remembers the last
answer per period as it does for every screen.

There is one environment, `prod`: one sheet, one Apps Script deployment, one database.

| Folder | What it is |
|---|---|
| `app/` | The page. It only draws what the server sends; every rule, list and figure comes from the backend |
| `_shared/` | Sign-in, the request helper, icons and components the page uses |
| `api/` | The Apps Script backend (`.gs`), one `/exec` address |
| `jobs/` | The Python job: sync, reports, the local API behind **Sync now** |
| `tests/` | The automated tests of the page and the backend (Node) |
| `cicd/` | Deploy script, ids (`envs.json`), icon and seed generators, and the detailed runbook |

The detailed deploy and sync notes are [`cicd/README.md`](cicd/README.md) ("the runbook"
in the sections below); the owner's short guide is [`RUNBOOK.md`](RUNBOOK.md). This page
says what to run and where to look; it does not repeat them.

## Run it locally

All commands are run from the repository root.

| Command | What it does |
|---|---|
| `make ledger-start` / `make ledger-stop` | Serve the page at http://localhost:8001/codebase/ledger/app/ |
| `make ledger-serve` | Start the local job's API on `http://127.0.0.1:8003` (second terminal). The page opened on this computer then shows **Sync now** in Settings and can read any month from Postgres |
| `make ledger-sync` | Run one sync from the terminal, without the page |
| `make ledger-restore` | Fill an empty sheet from Postgres. Refused unless armed in two places; see *Recovery* |
| `make ledger-stand-in` | Serve the page on **invented data with no real backend** at http://127.0.0.1:8002/codebase/ledger/app/ (`PORT=9000` for another port). For looking at a change before it ships; see *The stand-in* under *Tests* |

The page opened with `make ledger-start` talks to the same real backend and sheet as
the phone. The page opened with `make ledger-stand-in` talks to nothing real.

## Tests

| Command | What it runs |
|---|---|
| `make ledger-test` | The Node tests of the page and the backend, on a stand-in for Apps Script. No network, no sheet, no browser; a few seconds |
| `make ledger-e2e` | The end-to-end tests: the real page in a real Chrome, clicked and typed through, against the stand-in. About ten seconds. Skipped (and says so) on a computer with no Chrome |
| `make ledger-jobs-test` | The Python tests. The integration tests start their own PostgreSQL in a temporary folder (they need `initdb` and `pg_ctl` on the path and are skipped without them); they never touch the real database |
| `cd codebase/ledger/jobs && make lint` | `ruff check` and `ruff format --check` on the job |

Before a release, `node e2e-testing/run.cjs` from the repository's root walks the live app
from a factory reset to an empty book, at desktop and at phone size: see
[e2e-testing/README.md](../../e2e-testing/README.md). It clears the live sheet and database.

`make ledger-test` and `make ledger-e2e` run on every push that touches Ledger (`.github/workflows/ledger-tests.yml`); the Python tests join them once their deploy key is set.

### The stand-in

`tests/support/stand-in-server.cjs` is Ledger with nothing real behind it. It serves
the page's own files from this repository (`app/` and `_shared/`, nothing else) and
answers the backend's address itself, by running the real `api/*.gs` files on the
test runtime (`gas-runtime.cjs`) over a sheet in memory filled by
`stand-in-seed.cjs`. Every name and amount in that seed is made up, and it is dated
from the backend's own "today", so it reads the same on any day.

- `make ledger-stand-in` starts it on port 8002 and prints the address. Unlock with
  PIN `1234` and code `123456`: they are the stand-in's own, are checked by it and
  open nothing else. Every start is a fresh sheet; Ctrl-C stops it. Use it to look at
  a change on screen without touching the real sheet.
- `make ledger-stand-in SEED=empty` starts it on an empty book instead
  (`stand-in-seed-empty.cjs`: the lists and rates of a new sheet, no account), to try
  a first import on with the files of `tests/support/import/`.
- It listens on `127.0.0.1` only.
- It answers `?then=` as the backend does (0.52); each entry of `calls` carries the `then` it was sent with.
- A test can make it go wrong (0.51): `serve.chaos = (method, action) => 'drop' | 'lost' | 'cut' | 'html' | 'error' | null`
  cuts the connection before the backend sees the request, lets the backend act and
  breaks the answer off, sends half the answer, sends Google's HTML page, or a 500.
  `serve.down` and `serve.delay` are as before.
- The page refuses a backend whose address is not `https://`. So the stand-in gives
  the page its own `config.js` in place of `app/config.js` (which it never touches):
  that config names an address that cannot exist (`https://ledger-stand-in.invalid/exec`)
  and sends requests for it to `/exec` on the stand-in. It also says the page is not
  local, so the job behind Sync now (port 8003) is never called. Nothing else differs
  from the page as published, and no line of the app knows about the stand-in.
- `tests/stand-in-backend.cjs` (part of `make ledger-test`) keeps it honest: the seed
  is taken whole by the backend, only its own PIN and code sign in, the real backend's
  address is not in what it serves, and nothing outside the page's two folders is served.

### End-to-end tests

`make ledger-e2e` opens the real page in a real, headless Chrome and uses it as a
person does: real clicks, real key presses, a real file on the file field, a real
download, a real service worker. There is nothing to install: `tests/e2e/support/browser.cjs`
drives Chrome over its DevTools protocol with Node's own modules (no Playwright, no
Puppeteer, no `package.json`).

Each file in `tests/e2e/` starts its own stand-in on a free port and its own Chrome
on a temporary profile, and stops both when it ends, pass or fail.

- **Nothing real, nothing outside.** Chrome is started so that no host name resolves:
  only `127.0.0.1` can be reached, whatever the page asks for. The two outside things
  the page asks for (Google Fonts, and the address lookup at sign-in) are refused like
  any other, and the tests check the app works without them. A request to any other
  outside host fails the test that made it.
- **A fixed day.** The backend and the page are both told it is 15 December 2026, so
  the figures in the assertions never change. Chrome's timezone is set to Europe/London.
- **No sleeps.** Every step waits for what it needs to be on screen, with a time limit.
  A click is not held back until the app is idle (it was, until 0.38): a tap that lands
  while a screen is drawn again is no longer lost (`initPress` in `app/core/paint.js`
  clicks the same control in the new markup when the one that was pressed has gone),
  and a test presses a control between its press and its release being replaced.
- **Offline is real.** The stand-in drops every connection (so neither the page nor
  its service worker gets an answer) and Chrome is told it is offline, in that order;
  coming back, the connection returns first.

| File | What it covers |
|---|---|
| `smoke.e2e.cjs` | Every section and every form screen, at 375×812, 1280×800 and 1920×1080, light and dark, and 768×1024 light: one visible `h1`, nothing wider than the window, no control under 44px, no `undefined` / `NaN` / `[object` on screen, no console error or uncaught exception, the tab's title names the section. No form in the navigation. Each section's body as wide as the content area, with something spanning it and no field wider than 760px; each form at most 720px, from the left edge. A dropdown's arrow at 375 and 1280, light and dark (drawn by the stylesheet, centred, 12px in, room kept, a long choice cut short). The lock screen and a refused PIN. Reduced motion. That the checks themselves catch a broken screen, a capped body, a centred or full-width form and a browser-drawn arrow |
| `safe.e2e.cjs` | 0.90. Safe to spend on Home, desktop and phone: first on the screen, its figure is what its rows come to, it opens Forecast; the accounts it counts ticked in Settings with the keyboard. |
| `row-menu.e2e.cjs` | 0.89. The menu of a row on every list, desktop and phone: it floats, nothing under it moves, one word and an icon each, the last row stays in sight; the keyboard alone; what puts it away. |
| `transactions.e2e.cjs` | Add through the form, opened by New transaction on a wide window and by the dock's + on a phone (amount typed key by key, category from the picker) → Save shows the list with the row and the keyboard on New transaction → Home's figures → edit → delete, which asks and is final, at both sizes. Show Transactions from an open account and from a closed one. Two rows given another category at once. Export: the downloaded file's name, byte order mark and first line. Import: a real CSV, a category "for every row like it", the import, and the same file again shown as already recorded. No Add in the side bar or under More; Cancel and Back return to the list and keep the draft; Save and add another keeps the form; a save clears what narrows the list; Repeat opens the same form. On a phone Select is an icon in the title row; a wide screen shows New transaction, Import statement, Export and Select. A tap whose control is replaced between press and release still counts, in a section and in the navigation |
| `import.e2e.cjs` | On an empty book (`start({ seed: 'empty' })`): the sample files of `tests/support/import/` imported in order through the screen (accounts, payees, recurring, transactions of several accounts, then the bank statement), the template downloaded, every balance on Accounts afterwards, the same file again shown as already there, the file of mistakes with each row's own reason and nothing to import, a mixed file narrowed to its refused rows, and the way in from Accounts, Payees, Recurring, Settings and Transactions; each step looked over at 1280 and 375 |
| `money.e2e.cjs` | Reconcile: a statement that disagrees, one that agrees, and what the Accounts row says after. A new goal reaching Home's cards, the bell's count and the list under it |
| `offline.e2e.cjs` | With the network gone: the page still opens from the service worker and the lock screen says it needs a connection; signed in, a seen screen is shown with the offline notice and an unseen one says why it cannot be; a new transaction waits in the outbox (the pill says 1) and is sent on reconnecting. Cache Storage holds the app's own files only, never an answer of the backend |
| `topbar.e2e.cjs` | 0.57. The bar at every width from 280px to 760px; the month picker on a phone and a wide window; the theme and the currency in More. Runs as Linux too |
| `keep.e2e.cjs` | 0.58. The files of `tests/support/keep/` imported through the page on 3 February 2027, with the figures worked out by hand; a book from 2026 opened on 2 January 2027, every screen, phone and wide |
| `projects.e2e.cjs` | 0.61. Files of projects and beneficiaries imported from their screens; a project added, changed, closed, opened again and removed, at six widths; an account's and a payee's project filled in on a new transaction, changed to none, and found by the search; the page of a project at six widths, left by Escape and by Back; the reminder, and the No project list. Runs as Linux too |
| `explore.e2e.cjs` | 0.64. Explore from a row, the controls and a project's page; the way back by Escape, Back and a chip; six widths, plain and narrowed. |
| `budget-plan.e2e.cjs` | 1.20. Budget as one sum at four sizes, and a list that adds up to it; a target under its bill is said; Home's line under Safe to spend agrees with Forecast; the extra in the sum. |
| `budget.e2e.cjs` | 0.60. A budget file from **Import budget** to the targets on the screen, sent again with one amount changed; **Copy** the month before, once with something to copy and once without; both controls at 1280px and 375px. Notes on a target (0.62): typed, shown, kept, with the form and the bars at seven widths. |
| `home.e2e.cjs` | 0.56. On the sample files: every figure on Home pressed, and the total above the list that opens compared with it; a column's month, the chip, Back and the navigation; the keyboard; Alerts and the drawer at 1600px and on a phone. Runs as Linux too |
| `consistency.e2e.cjs` | 0.55. Every screen and every state below one, at 1280px and 1800px, held to the five layout rules (spans the body, shared form, one h1 with its trail, main action in the head, one toolbar); the allow-list with a reason for each entry; the trail's words and links, Back and Forward, deep links, Escape and the tab's name on Settings, Payees, Categories, Insights, Reconcile and Import; the single back link on a phone |
| `pages.e2e.cjs` | 0.55. Payees: what Show lists, the list's four columns and the opened row, each sum as a whole-width view, the choice kept, the form across the body in four columns (one on a phone), save and edit. Categories: one type at a time with its count, categories with their subcategories under them, fold one and all, by keyboard, the search across types, a phone. New transaction: Kind the width of the form, equal segments with icon, name and hint |
| `beneficiaries.e2e.cjs` | 0.54. Beneficiaries in the main menu after Payees, one word, and `settings:people` opening it; at 1280px and 1800px the server's line, figures and columns across the whole body, on a phone two-line rows; an open row's recent spending and **See in Transactions**; a person added, edited, removed while unused, retired once used, restored; the search. Insights → By beneficiary from its link: ring, legend and table agreeing with each other and with Budget's By beneficiary, opened by keyboard down to transactions. Settings → Rates in pounds and in gold at three widths, with no "Per £1", and a date with no rate as its own row with Fetch beside it. Run as Linux draws the page too. |
| `quotes.e2e.cjs` | 1.8. The quotes on Home in five sizes, light and dark, readable in every theme; they move by themselves and wait, the arrows, the arrow keys, a swipe and a touch turn them, less motion keeps them still. Settings, My quotes: added, changed, deleted, off. |
| `settings.e2e.cjs` | Settings as one page (1.7). At 1280px and 1800px the server's groups and rows stand at the left and what is open at the right; at 820px, 375px and 320px a row brings a sheet up from the bottom, and its cross, Escape, Back and a press beside it shut it. One of a list is saved by one press, the two switches, mode and colour, `settings:<key>` and the old links, the keyboard alone, and that choosing a row asks the server nothing. |
| `session.e2e.cjs` | Lock now leaves no figure anywhere in the page and ends the session on the server. A second tab has no session; locking one tab leaves the other. A newer version: the banner while signed in, the quiet reload at the lock screen, and no loop. An error thrown in the page reaches the server scrubbed and is listed under Settings → App problems after a reload |
| `keyboard.e2e.cjs` | Keys only: Tab reaches the skip link first and it goes to the main region; a transaction is added from Transactions' New transaction button and saved without the mouse; Escape closes the picker, the bell's list, a form and the More sheet, and the focus goes back to what opened each |
| `insights.e2e.cjs` | Insights on the sample book put in through Import: the dropdown's eight insights, one request each and none for one already seen; changing the period; the tooltip on pointing (no request); click to open and back by breadcrumb, Back and Escape; the keyboard alone (arrows, Enter, Escape, sorting by a heading); selection both ways between chart and table; a phone (order, chart height, no sideways scroll, tap then tap); less motion; redraw on resize; the choice kept through a reload; an empty book at three widths. |
| `insights-money.e2e.cjs` | Every figure of every insight against the same figure worked out from the sample CSV files alone (`support/samples-book.cjs`): categories, subcategories and transactions; each month's income, spending and left over; payees; net worth, owned and owed, by kind of account; debt owed, repaid and its cost; last month against the month before. |
| `v043.e2e.cjs` | What 0.43 added: Transactions in columns under the server's words at 1280px and 2000px (cells under their words, also while selecting) and stacked on a phone; another currency said under the amount, and search by amount and account; Escape on an open row and in the form; focus after a save (Insights range, Budget target, a setting); Undo (of Not this one) one Tab away; Tab kept inside the bell's list; waiting transactions in the list and Edit while offline; an import's reason under its row at 375px; Not this one with Undo, and Show Transactions; the month kept through a reload; Categories groups and Home at 2000px. |
| `chaos.e2e.cjs` | Things going wrong (0.51): a new transaction whose answer is lost waits, says so and is sent again by itself as one row; an edit and a delete whose answers are lost; a seen screen kept when the server sends HTML; Lock now while offline; a cell damaged by hand named under the bell and on Home, with no `NaN` on any screen; a UTF-16 statement and a file that is not text; a clock seven hours fast; the browser's storage blocked |
| `phone.e2e.cjs` | A phone (0.50), on the sample book: every screen, every insight, the form of every kind of transaction, an open row of every list, the forms opened from a list, a selection, Export, the More sheet and the bell's list at 320px and 375px: no wider than the window, 44px targets, 16px fields with a label, and nothing under the dock with the page scrolled to its end; 8px between neighbours in a bar; the month whole at 280px; a phone on its side (568x320). Runs a second time as Linux draws the page. |
| `keys.e2e.cjs` | A keyboard (0.50), on the sample book: on every screen Tab reaches every control, navigation first, each with a ring; on a phone none of them ends up under the dock or the bar at the top, with Tab or Shift+Tab; Escape on Export; a transaction deleted; Recurring's fold, a recurring transaction edited and stopped; Payees sorted from its headings; a debt repayment that is due confirmed through its form to the save; a question in a row or a form. Runs a second time as Linux draws the page. |

**Not covered here** (and why): the real Apps Script backend, Google Sheets and real
sign-in (never used by a test); Sync now and the local job (the stand-in is not
"local"); Safari and Firefox (only Chrome is driven); installing the app to a home
screen; colour contrast (worked out from the tokens in `contrast-frontend.cjs`).

**Running part of it.** `make ledger-e2e FILES=offline` runs the files whose name
contains the word; `node codebase/ledger/tests/e2e/offline.e2e.cjs` runs one file
with the full report. `CHROME_BIN=/path/to/chrome` chooses the browser; without it
the usual macOS and Linux places are tried. With no browser the suite is skipped and
exits well, unless `LEDGER_E2E_REQUIRED=1` (set in CI), which makes a missing browser
or a skipped test a failure.

**When a test fails** it prints a line naming two files under
`tests/e2e/artifacts/` (git-ignored; CI uploads the folder): a `.png` of the screen
at the moment it failed and a `.log` with the error, everything the page's console
said and every call the backend had. To see how it got there, run the file with
`LEDGER_E2E_TRACE=1`: every click, key press and wait is printed with how long it
took. To look at the same screen yourself, `make ledger-stand-in` serves the same
data (on today's date instead of the fixed one).

## Deploy

| Part | How |
|---|---|
| Backend (`api/`) | `make ledger-deploy DESC="ledger: what changed"`. Pushes the `.gs` files and publishes a new version of the same deployment, so the address does not change. `make ledger-logs` opens the executions page |
| Page (`app/`, `_shared/`) | Commit and push `main`: GitHub Pages serves it. Raise `LEDGER_VERSION` in `app/index.html` together with `APP_VERSION` in `api/app-config.gs` on every release (a test fails if they differ); see *Releasing a new version of the page* in the runbook |
| Job (`jobs/`) | Nothing to deploy: it runs from this folder. `make ledger-serve` and `make ledger-sync` apply any new migration when they start |

## Sync

Press **Sync now** in Settings (page opened on this computer, `make ledger-serve`
running), or run `make ledger-sync`. A sync has six steps, Pull, Verify, Rates,
Checkpoint, Prune and Reports; a step that fails stops the run and the steps after it
do not run. What each step reads and writes is in the runbook under *The three-month
window* and *Reports*.

### Every night, by itself (0.81)

    make ledger-nightly-on        # and ledger-nightly-off, ledger-nightly-status

The Mac then does one sync a day at 02:30 and writes every table to
`jobs/backups/nightly-<date>-<time>` (CSV files, never committed; the last 30 are
kept, and the copies a factory reset makes are never touched). When the Mac was
asleep, or Postgres was closed, it tries again at 08:30, 12:30 and 18:30 until one run
has worked. A Mac that is switched off does nothing.

- It never runs code that is not finished: with changes in `jobs/` that are not
  committed, or off the `main` branch, that night is skipped and says so.
- A sign-in that is refused is asked once. The nightly run then waits until
  `make ledger-nightly-on` is given again, since three refusals lock the address.
- One sync at a time, however it was started: a second one stops at once and changes
  nothing.
- The Sync card says how the last night went, and **Alerts** says when no sync has
  finished for more than three days.
- The copies are on the same Mac as the database. They help against a mistake or a
  damaged database, not against losing the Mac.

**What a copy is, and back (row 62).** Each is a folder in `jobs/backups`: `ledger.dump` (the whole
database, its rules and migration history included, by `pg_dump` inside the database's container),
`manifest.json` (rows per table and every balance, to compare with) and each table as CSV, to read.

- `make ledger-backup` makes one now; those are never removed by the job.
- `make ledger-backup-check` puts the latest back into a database of its own, compares every count and
  balance, and removes it again. `FROM=<folder>` checks another. Nothing in use is touched.
- `LEDGER_DATABASE_RESTORE=yes make ledger-restore-database FROM=<folder> CONFIRM='REPLACE LEDGER DATABASE'`
  does the same and then gives that database the real one's name. The one that was there is renamed
  and kept, never emptied. Stop `make ledger-serve` first, and run a sync after it.
- Copies from before 2 January 2027 have only the CSV files and cannot be put back this way.

### Year in review (0.87)

A view of **Insights** (`api/insight-year.gs`) over one calendar year: income, spending, debt
cleared, interest and fees, and the change in net worth, with the year month by month. Every
year that has records can be chosen; in January it opens on the year just ended. A year that
is over can be chosen for the other views too.

- Months that have left the sheet come from the reports, as everywhere in Insights.
- Debt and net worth are measured from the end of the December before, or, in the first year,
  from the end of the first month with a figure: an opening balance is no gain.
- Debt cleared is how much less is owed, so new borrowing and interest added take away from it.

### Price rises, and what subscriptions cost in a year (0.86)

`api/recurring-costs.gs`; nothing is stored.

- **Alerts** names recurring spending whose last payment was dearer than the one before, for
  30 days: from what, to what, on which day, and how much more in a year. The price must have
  stood still before, so a bill that differs every month is not named. When the payment
  before has left the sheet, the expected amount stands in for it.
- **Recurring** ends with *Subscriptions in a year*: streaming, apps, gym, internet, phone and
  TV licence (`SUBSCRIPTION_KEYS`) over the next twelve months, dearest first, each at what was
  paid last, with all recurring spending beside them. End dates and skipped days count.

### Owed to you (0.85)

**Owed** in the menu keeps count of what other people have to pay back (tab `owed`,
`api/owed-*.gs`, `app/sections/owed.js`). *New* adds one by hand; **To be paid back** on a
spending row of Transactions opens the same form filled in from that payment.

- Money that came back is a row of its own (tab `owed_repayments` since 1.11: `owed_id`,
  `amount` in the currency of what it repays, `repaid_on`). Part of it can come back at a
  time, never more than is left.
- It is a count beside the books. Spending, income, balances and net worth do not change,
  and money that reaches an account is added on Transactions as well.
- What is owed is an amount of its own: changing or deleting the payment leaves it.
- Deleting (with Undo) takes its paybacks out of the count too.
- Neither tab is pruned. Both are copied to Postgres (migrations 0015 and 0019), restored
  and cleared with the rest.

### The debt plan on Debts (0.91)

Every debt in one plan, month by month (`view_debts`'s `plan`; `api/plan-core.gs` works it
out, `plan-view.gs` says it, `plan-settings.gs` keeps what was chosen; `sections/debts-plan.js`
draws it). It replaced 0.84's *What if you paid more?*, which answered each debt as if the
whole extra went to it alone.

- Each debt goes on being paid what its recurring repayments pay, from the month each starts.
  The extra goes to the first in the order, and a cleared debt's repayment moves to the next.
- Five orders, each worked out and shown with its month and interest: highest interest, frees
  up cash soonest (least owed for its repayment), smallest debt, family and friends (once a
  debt has the type *Family & Friends*), and my own order (First, Up and Down in a row's menu).
- A debt can have a month to be paid by: the same is set aside for it each month, whatever
  the order. If that misses, the debts with a date are paid first; only then is it said
  that it cannot be met.
- Any debt can be left out. A mortgage starts out. One that is out neither gives nor gets.
- This month counts only what is still to come: repayments not recorded yet, the part of the
  extra not paid yet (a repayment beside the recurring ones, or more than three days before
  one is due, is extra), and the rest of the
  month's interest.
- An estimate, in the display currency at today's rate. What is never cleared says so.
- The choices are one hidden row of `settings`, `debt_plan`, written one change at a time by
  `save_debt_plan`. They name accounts by id, so a factory reset clears them for good.
- Safe to spend sets this month's remaining extra aside as far as it fits.

### Forecast (0.83)

What each bank and cash account is expected to hold over the next 30, 60 or 90 days
(`view_forecast`, `api/forecast-core.gs`, `app/sections/forecast.js`). It starts from
what the account holds now and adds:

- every day of a recurring transaction that is still expected: not one that is
  confirmed, recorded or skipped. One whose day has passed counts today;
- a transaction already entered with a later date, on its own day.

A transfer or a repayment moves both of its accounts. What arrives in another currency
is at the latest rate. Spending on a card counts when the card is paid. Everyday
spending is not in it, and the screen says so.

An account is short when a **day ends** below zero. The screen names it with the day
and the most it is short by, and **Alerts** does the same for the next 30 days.

A recurring transaction that may be recorded already (same category, account and
month, another amount) is left out for that day and named, so it is not counted twice.

### Every month in one list (0.82)

**One month / All months** on Transactions decides how far the list, its search and its
filters look. All months works on the phone too, although the sheet holds only this
month and the three before it: each sync writes every older transaction to a tab of its
own, `transactions_archive` (until 1.16 `older_transactions`, renamed as it stands by `renameArchive_`; `api/archive-core.gs`, `jobs/reports/archive.py`), just before
the reports, and a small report (`older-transactions`) says how many there are.

- Only this list reads the tab (`view_all_transactions`). No figure is made from it.
- An older row can be read, found and exported. It has no Edit, Delete or tick.
- Rows name their account, category, payee and project by id, so a new name shows on old
  rows at once. The amount in the display currency is the one of its own day, worked out
  by the job; after a change of display currency it is missing until the next sync.
- When the last sync did not finish, the list says that older months may be missing.
- A restore writes the tab again, and a factory reset empties it.

## First-time setup

Needed only if the sheet, the Apps Script project or the database is ever made again.
The steps are in the runbook (*First-time setup*, *First sync*). Values are never
written in this repository; these are the names.

**Script Properties** (Apps Script editor, Project Settings):

| Name | What it is |
|---|---|
| `MERIDIAN_FULCRUM_PIN` | The PIN (the old name `PIN_SECRET` is still read) |
| `MERIDIAN_FULCRUM_SECRET` | The authenticator secret (the old name `TOTP_SECRET` is still read) |
| `TOTP_ENABLED` | `true` makes the authenticator code required |
| `LEDGER_JOB_SECRET` | Proves a request comes from the local job; the same text as in the environment file |
| `LEDGER_DEV_KEY` | Optional. The developer's read-only key: lets `make ledger-dev-read` read from the backend without a sign-in. It reaches no action that writes. Made by `make ledger-dev-key` (kept in `codebase/ledger/.dev-key`, which git ignores). Delete the property to switch it off |
| `LEDGER_RESET_ALLOWED` | Set to `yes` only to arm one reset (see *Going live*); the reset removes it |
| `LEDGER_RESTORE_ALLOWED` | Set to `yes` only to arm one restore of the sheet from Postgres (see *Recovery*); the restore removes it |
| `DATA_VERSION`, `RATES_TRIGGER_INSTALLED`, `LEDGER_LAST_RESET`, `LEDGER_FACTORY_RESET`, `LEDGER_COLUMN_ORDER` | Written by the backend itself. Do not set them by hand |

**Environment variables** of the job (`infrastructure/.env.prod`, read by `jobs/cicd/start-up.sh`):

| Name | What it is |
|---|---|
| `LEDGER_DB_CONTAINER` | The container the database runs in, where its backups are made; `start-up.sh` takes it from `infrastructure/envs.json` |
| `LEDGER_DATABASE_RESTORE` | The switch of `make ledger-restore-database`, given on the command line only |
| `LEDGER_DB_HOST`, `LEDGER_DB_PORT`, `LEDGER_DB_USER`, `LEDGER_DB_PASSWORD`, `LEDGER_DB_NAME` | The Postgres database |
| `LEDGER_SERVICE_ACCOUNT_FILE` | Path to the Google service-account key that may read the sheet (Viewer) |
| `LEDGER_JOB_SECRET` | The same text as the Script Property |
| `MERIDIAN_LOG_ROOT` | Logs go to `<root>/ledger-jobs/` |
| `MERIDIAN_FULCRUM_PIN`, `MERIDIAN_FULCRUM_SECRET` | Only for `make ledger-sync`, `make reset` and `make ledger-restore`, which sign in from the terminal |
| `LEDGER_SPREADSHEET_ID`, `LEDGER_SCRIPT_URL` | Not in the file: `start-up.sh` sets them from `cicd/envs.json` |
| `LEDGER_RESET` | Never in the file. Given on the command line, for one `make reset` only |
| `LEDGER_RESTORE` | Never in the file. Given on the command line, for one `make ledger-restore` only |

The ids in `cicd/envs.json` and `SCRIPT_URL` in `app/config.js` are not secrets.

The lookup tabs (account types, account scopes, categories, currencies, beneficiaries)
are written by the backend's `seed_lookups` action from `api/lookups-seed.gs`;
Categories shows **Set up the lists** when they are missing.

## Recovery

### One list of rules (1.9, row 63)

What a row may hold is written once, in `jobs/database/rules.py`, for every tab that is copied: what is
never empty, what a value may be, what it has to name, what may be there only once. The sheet has no
rules of its own, so the same list, word for word, is in `api/sheet-rules.gs`; a test holds the two
together by breaking every rule once and comparing what each side says.

- **A sync** looks at every row before it writes one. Everything wrong is named at once, by tab, row and
  column, never by value. A row PostgreSQL would refuse stops the sync with nothing copied; any other (a
  spending with no beneficiary row, a name there twice) is said on the Pull step and the sync goes on.
- **The app** says the same under the bell and on Home (`api/sheet-check.gs`), deleted rows included,
  since they are copied too.
- History that has left the sheet counts: a row may name it, and may not repeat it.

PostgreSQL refuses the same things itself (migration 0016, rows 64 to 66): `NOT NULL`, a check
`ck_<table>_<rule>`, or `ex_<table>_<rule>` for what may be there only once among the rows not deleted.
Those last are looked at when the sync commits, so a budget can be shortened and the next one begun in
any order. Two things are left out because the app repeats them on purpose: `transactions.request_id`
(**Confirm all** and an import write several with one id) and `transactions.import_ref` (a Ref is free
to use again once the transaction that had it has left the sheet). Names of payees, projects and open
accounts are compared only by the app and the sync, which both ignore accents and capitals.

A new rule goes in both files and in a migration; `tests/integration/test_rules.py` breaks it in all
three places.

### What a row was before it changed (1.10, row 71)

When a sync overwrites a row in PostgreSQL, or takes one away, the same transaction adds a line to
`change_log`: when, the table, the row's id, and the whole row before and after. A new row has no line,
and neither has one that only got a later `updated_at`. So what a row once said is its first line's
`before`, or the row itself when it has none. Changes made between two syncs arrive as one. The log is
kept until a reset, and is in every backup.

```sql
SELECT changed_at, before->>'from_amount', after->>'from_amount'
FROM change_log WHERE table_name = 'transactions' AND row_id = '…' ORDER BY id;
```

### Who may do what in Postgres (row 74)

The job signs in as the server's administrator, as the migrations and a restore need, and then takes on
the role `ledger_app` (`as_app`, `jobs/database/roles.py`): it reads and writes rows, and cannot drop or
change a table, change a line of `change_log`, or reach another database. `ledger_owner` has the tables,
and `ledger_reader` only reads. None of the three can sign in. To look around without being able to break
anything, run `SET ROLE ledger_reader;` first.

The rights are given by `give_ledger_rights()`, a function in the database (migration `0023_roles.py`),
since a backup carries none: a restore calls it. **A migration that makes a table or a view ends with
`SELECT give_ledger_rights()`**, and describes it with `COMMENT ON` (row 76, migration
`0024_descriptions.py`; `0026` for the kinds of Ref): what one row is, and every column whose name does not say its unit, its sign or
what empty means. Tests hold both.

### What the tables hold since 1.11

A deleted transaction keeps its splits, so that undoing brings them back. What counts or adds up splits
reads `live_transaction_beneficiaries` (row 75, migration `0022_live_splits_view.py`), which leaves those
out. Only what copies, replaces or removes rows names `transaction_beneficiaries` itself.

Since 1.14 the columns stand in one order in both stores (row 77): `id`; what the row belongs to or is called; its
main facts, days, links and notes; the order of a list and whether it is in use; what marks a repeated save; then
`created_at`, `updated_at` and `deleted_at`. The order of a tab is its `..._COLUMNS` in `api/`, of a table `TABLES`
in `jobs/database/tables.py`; `tests/column-order-backend.cjs`, `test_rows.py` and `test_sync.py` hold the tab, that
list and the table to each other. Nothing reads or writes by position. In the sheet a change moves whole columns
(`orderColumns_`), once for every tab and then whenever one it opens is out of order; a tab whose columns cannot be
moved still works. In Postgres, migration `0025` makes each table again. `make ledger-dev-read READ=check_columns`
names every tab that is out of order: run it after a release that changes a column. The logs (`audit_access`,
`client_errors`) and `transactions_archive` keep the order they have.

Since 1.13 an account's terms keep their history (row 70). A set of terms is in force from `valid_from` up to,
not including, `valid_until` (empty: still in force), and Postgres refuses two sets of one account at once
(migration `0021_terms_over_time.py`). Editing an account corrects the set in force; filling in **Changed on**
ends it that day and begins a new one, and the form says what was different before. Whoever needs a rate or a
limit asks for the terms on a day (`termsOn_`, `api/accounts-terms.gs`); every screen asks for today's. What
the sheet needs once after such a release is in `upgradeSheet_` (`api/app-upgrade.gs`).

Since 1.12 each name is in one row (row 69). What the lists belong to has a tab of its own:
`category_kinds` (Spending, Income), `category_groups` (a category: its name, kind and icon),
`account_type_groups` and `scopes` (the groups of accounts a category can use). The rows of `categories`,
`account_types` and `account_scopes` hold the key. To rename a category, change its one row in
`category_groups`. Readers are given the names with each row (`withParents_`, `api/lookups-parents.gs`), and
Postgres ties every key to its list (migration `0020_parent_lists.py`).

Since 1.11 no cell holds a list (rows 67 and 68): each skipped day, each transaction said not to be a
recurring one and each payback is a row, tied to what it belongs to. The columns they were packed in leave
the sheet with the next change to that tab, if nothing is in them (`RETIRED_COLUMNS_`, `api/app-sheets.gs`).

Also in 1.10: **Tracking from** is stored as a day (`DATE`; it was a date-time that was always 00:00),
and a goal or a checked statement is tied to its account's currency, so an account with either, even a
deleted one, keeps its type and currency (rows 72 and 73).

### A sync failed halfway

Read the step the Sync card stopped at, fix what it names, and press **Sync now**
again. Every step can be run again safely. Until a run completes, the card keeps
**Last synced** at the last run that passed every step and shows a red
**Last attempt** row with the step the newer run stopped at.

- Pull, Verify, Rates and Reports change nothing that a second run does not put right.
- Checkpoint replaces every checkpoint row in one write, then reads them back.
- Prune is the only step that removes anything, and only from the sheet. It removes
  transactions first, then their beneficiary rows, then rates. If it stops part-way,
  balances are still right and the next sync finishes it.
- If the page lost its connection during a sync, the card keeps asking the job and
  then shows the real result.

To stop all pruning without undoing anything, delete the `LEDGER_JOB_SECRET` Script
Property: Pull and Verify still run and the later steps are refused. The cases, one by
one, are in the runbook under *If it goes wrong*.

### Restoring the sheet from Postgres

Two ways, in this order.

**1. Google's version history, whenever a version can be restored.** File → Version
history → restore a version. It brings back everything, the sign-in log included, and
needs no command. Name a version before the first real sync and before any reset.
What to do with Postgres afterwards depends on whether that version is from before
the first prune; the runbook says which (*If it goes wrong*, the entry that starts
*To put the sheet back exactly*).

**2. `make ledger-restore`, when the sheet is lost or damaged and no version will
do.** It writes the sheet's tabs again from Postgres, through the backend:

    LEDGER_RESTORE=yes make ledger-restore CONFIRM='RESTORE LEDGER SHEET'

What it writes is what the sheet holds between syncs, not the whole history:

- `transactions` from the current cut-off on, the `transaction_beneficiaries` rows of
  those transactions, and `exchange_rates` from the cut-off on plus each currency's
  latest rate before it;
- `account_checkpoints` at the cut-off, so every balance is right;
- every other tab whole: the five lists, `settings`, `accounts`, `account_terms`,
  `account_valuations`, `payees`, `recurring_transactions`, `budgets`,
  `reconciliations`, `goals`;
- `reports`, as the last sync made them.

Every row comes back with the `id`, `created_at`, `updated_at` and `deleted_at` it
had, soft-deleted rows included, so the sync that follows finds nothing to copy and
Verify passes. Older months stay in Postgres only, as they were.

What does not come back: anything entered in the sheet after the last sync (it was
never in Postgres), and `audit_access`, the sign-in log, which starts again.

It cannot write over anything. It is refused unless all of these hold:

- `LEDGER_RESTORE=yes` and the exact words in `CONFIRM` are on the command line;
- the Script Property `LEDGER_RESTORE_ALLOWED` is `yes` (the backend deletes it after
  one restore that succeeds);
- every tab it would write is empty under its header row, or does not exist yet.
  One tab that holds rows refuses the whole run and is named in the message.

It only reads Postgres: nothing there is changed, and no migration is applied. The
app has no button for it.

Steps:

1. Decide where it goes. **The same sheet**, damaged: in every tab except
   `audit_access`, delete all the rows under row 1 (or delete the tabs). **A new
   sheet**: make it and deploy to it as in the runbook (*First-time setup*): the
   Script Properties above, the ids in `cicd/envs.json`, the service account as a
   Viewer. Do not press **Set up the lists**: the lists come back from Postgres with
   the ids the transactions point at. If they were set up already, delete those rows.
2. In the Apps Script editor, Project Settings, add the Script Property
   `LEDGER_RESTORE_ALLOWED` with the value `yes`.
3. Run the command above from the repository root. It prints the rows written per
   tab, then compares every account's balance in the sheet with Postgres.
4. Run `make ledger-sync`. Pull should say *Nothing new to copy* and Verify should
   pass. Then open the app and look at Home, Accounts and Transactions.

If it goes wrong:

- *These hold rows: …*: nothing was written. Empty the tabs it names and run the
  same command again.
- It stopped part-way (the connection dropped, or Apps Script ran out of time): each
  tab is written in one write, so a tab is either complete or still empty. Run the
  same command again: it leaves the complete tabs as they are and writes the rest.
  The Script Property stays until a run has succeeded.
- *Restoring the sheet is switched off*: the Script Property is missing or was
  already used. Set it again.
- The rows were written but a balance differs: do not use the sheet. Run
  `make ledger-sync` to see which account, and compare that account's rows.
- You gave up before a run succeeded: delete `LEDGER_RESTORE_ALLOWED` yourself.

Every tab's rows come back in the order they had at the last sync (the job keeps each
row's position, table `sheet_positions`). One thing is not the same as before, and it
matters neither to the app nor to a sync: the rows of `reports` get new ids. A database
last synced before version 0.23 has no positions yet: sync once before relying on the
order, or rows written in the same instant (a seeded list, one day's rates) may sit in
a different order within their tab.

The command is covered by the automated tests (a sync, a prune, the sheet emptied,
the restore, then a sync that finds nothing to copy) on a stand-in sheet and a
throwaway Postgres. It has not been run against the real sheet.

### Unlocking sign-in

- **Locked** (three wrong attempts from one address): open the sheet, tab
  `audit_access`, find the row with that address in `ip`, set `is_locked` to `FALSE`
  or delete the row.
- **Paused** (five wrong attempts in 15 minutes, from anywhere): nothing to clear. It
  ends by itself 15 minutes after the last failure that counted.
- Someone keeps hammering the address: move to a new deployment address. The steps are
  in the runbook under *If sign-in is paused or locked*.

### Restoring a soft-deleted row

Nothing is removed when you delete in the app: the row gets a time in `deleted_at`
and every screen then ignores it. There is no button to bring one back.

1. Open the sheet and find the row in its tab (`transactions`, `accounts`, `payees`,
   `recurring_transactions`, `budgets`, …).
2. Clear its `deleted_at` cell.
3. Set its `updated_at` to the time now in UTC (London time in winter, one hour
   behind it in summer), in exactly the form the other rows have
   (`2026-12-22T09:30:00.000Z`). Without this the next sync does not copy the change
   to Postgres.
4. A transaction's rows in `transaction_beneficiaries` need nothing: deleting a
   transaction leaves them as they were.
5. Reload the app. Balances follow at once, because they are worked out from the rows.

Bringing back an account, payee or recurring item this way also brings back
everything that still points at it. A retired category or beneficiary is a different
thing: that is `is_active` in its lookup tab.

A transaction dated before the cut-off is no longer in the sheet at all; it is in
Postgres and can be read (month picker, *… (Postgres)*, page opened locally) but not
brought back into the sheet.

## Standards

The coding and design standards are the `building-standards` submodule at the
repository root, under `building-standards/documents/standards/`: `backend/GOOGLE-SCRIPT.md`,
`backend/PYTHON.md`, `frontend/VANILLA-JS.md`, `security/AUTH-PIN-TOTP.md`, `deployment/PATTERNS.md`,
`deployment/PYTHON-JOBS.md`, `design/FULCRUM.md`, `common/CONVENTIONS.md`,
`common/LOGGING.md`, `common/SHARED-CODE.md`, `database/README.md`. What the product must do, screen by
screen, is in `specification/tasks/`, and what was built and decided is in
`specification/progress.md`.

## Going live

For the owner, in this order. Until step 6 the sheet holds only test data.

1. **Rates.** Open Settings and tap **Fetch today's rates**. Check that
   `exchange_rates` has a row for each currency for today.
2. **Daily fetch.** The daily trigger needs one more Google permission. Deploy, then
   in the Apps Script editor run the function `authorize` and approve; then tap
   **Update rates every day** on in Settings. Check the editor's Triggers page shows
   exactly one daily trigger for `dailyRates`.
3. **Database, service account and job secret.** Create the database, create the
   service account and share the sheet with it as a Viewer, and put the names from
   *First-time setup* in `infrastructure/.env.prod`. Make a new random text for
   `LEDGER_JOB_SECRET` and put the same text in Script Properties. (Runbook, *First sync*.)
4. **Name a version of the sheet.** File → Version history → Name current version.
5. **First sync.** `make ledger-start`, `make ledger-serve`, open the page locally,
   Settings → **Sync now**. Every step should pass. This is also the last sync before
   the reset, so Postgres and the sheet agree.
6. **Clear the test data.** This empties both sides and cannot be undone except from
   the version named in step 4.
   1. Deploy the final backend: `make ledger-deploy DESC="ledger: first release"`.
   2. Arm it: in Script Properties add `LEDGER_RESET_ALLOWED` with the value `yes`.
   3. Run it:

      ```
      cd codebase/ledger/jobs
      LEDGER_RESET=yes make reset CONFIRM='CLEAR ALL LEDGER DATA'
      ```

   It refuses, changing nothing, unless all three are present: the Script Property,
   `LEDGER_RESET=yes` on the command line, and the confirmation text exactly as
   written. In the sheet it empties `accounts`, `account_terms`,
   `account_valuations`, `payees`, `transactions`, `transaction_beneficiaries`,
   `recurring_transactions`, `budgets`, `account_checkpoints`, `reconciliations`,
   `goals` and `reports` (header
   rows stay), puts the five lookup tabs back to the seed, and keeps
   `exchange_rates`, `settings` and `audit_access`. In Postgres it empties every
   Ledger table, `sync_state`, `sync_checks`, `reports`, `sheet_positions` and `change_log` in one transaction (the
   schema and the migration history stay), and only if the sheet side succeeded;
   the next sync copies the lists, rates and settings back. On success the backend
   removes `LEDGER_RESET_ALLOWED` itself, so a second run is refused. The
   button in the app is another way (see *Factory reset* below).

   If the command ends with *could not be reached* the sheet may have been cleared
   although no answer came back. Run the same command again, without arming anything
   again: the backend recognises the reset it already carried out and says so, and
   Postgres is cleared then. If the sheet had not been cleared, the second run clears
   both.
   4. Check: every data tab has only its header row; Categories lists the categories
      (if it shows **Set up the lists**, tap it); Settings shows today's rates; the
      Triggers page still shows one daily trigger. Then **Sync now** once more: every
      step passes and the row counts agree.
7. **Publish.** Commit and push `main`, open the app on the phone and sign in.
8. **Acceptance pass.** Lines 1 to 18 of the table in
   `specification/tasks/18-release/task.md`, on the phone, with small invented
   amounts; then its clean-up. Line 18 is the next day: the daily trigger has added a
   rate set.

Then enter the real accounts with their opening balances.
