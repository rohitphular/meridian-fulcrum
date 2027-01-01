# Release test

Runs the whole of Ledger the way a person uses it, from an empty app, first at desktop size and then at phone size: every entry, change and delete, every screen, the figures against sums worked out by hand, the database, and how each screen looks in light and dark. Run it before a release.

## Run it

From the repository's root, in a terminal:

```bash
caffeinate -i node e2e-testing/run.cjs
```

`caffeinate` keeps the Mac awake. On the live app allow two hours for both sizes (an estimate from `--slow`, which takes about half an hour for each). Finish before midnight: a run that passes into another day looks for the wrong month's figures.

It tests **the live app and clears its Google sheet and database, more than once**. That is agreed only while they hold sample data. **Once real data goes in (planned for 1 January 2027) do not run it like this**: use `--copy`, below.

Before it clears anything it checks that the live app is the version in this folder and that PostgreSQL is running with its tables up to date (`make ledger-sync` brings them up to date after a new version). Then it asks for the PIN, once. The PIN is kept in memory only: it is not in the report, the pictures or any file. The authenticator code has to be switched off, because the run signs in more than once.

Leave the app alone in other windows while it runs. It ends with an empty sheet and an empty database. If it stops half way, some made-up data stays: run it again, or press Factory reset. If it stops while figures are in rupees, the next run puts them back in pounds; Factory reset does not.

| Option | What it does |
|---|---|
| `--copy` | A made-up copy on this computer, with a sheet and a database of its own. No PIN, nothing real is touched. Only the app’s font comes from the internet, so a screen is measured as it will look. About four minutes for each size |
| `--size=desktop`, `--size=phone` | One size only |
| `--part=accounts,plans` | Those parts, and the steps they build on |
| `--today=2027-03-01` | On the copy: the day it is |
| `--slow` | On the copy: answers take two seconds, about as Google's do. About half an hour for each size |
| `--rough` | On the copy: every seventh change gets no answer, some of them saved all the same. The steps have to cope as a person would |
| `--list` | Lists the steps and runs none |

## The report

Each run has a folder of its own in `reports/` (never committed). `report.html` lists every step as passed, failed (with what was expected, what the screen said and a picture) or not run (with the step it builds on). `pictures/` has every screen in light and dark. The command ends with 0 only when everything passed. On the live app a dropped connection is written beside the step and does not fail it, as long as the step’s own checks pass: the app has to cope with one. A save the app says it cannot vouch for, or that has to wait for another one, is pressed again for up to eight minutes, and that is written beside the step too: Google sometimes holds one save for as long as six.

## The parts

| Part | What it covers |
|---|---|
| 1 reset | Unlock, factory reset, every screen with nothing in it |
| 2 lists | Projects, beneficiaries, payees, categories: add, change, merge, remove |
| 3 accounts | Seven accounts of five kinds, one half owned; rename, close, reopen |
| 4 transactions | The twenty-eight transactions, over six months, that every figure comes from |
| 5 changes | Edit, repeat, delete for good, an account's own list, several at once, search and filters |
| 6 figures | Accounts, Home, Debts, Payees, Beneficiaries, Projects; the links from each of these to what was recorded, and back |
| 7 plans | Recurring, budget, goals |
| 8 ahead | Forecast and its warning, the debt plan, Safe to spend and debt progress on Home, what others owe you, a price that went up and subscriptions in a year, two recurring ones recorded with Confirm all |
| 9 looking | Every insight and the year in review, Explore in every grouping, custom dates; one figure on five screens |
| 10 database | A sync, the comparison, the same figures once the two oldest months have left the sheet, and a search through every month |
| 11 money | Exchange rates, rupees, display currency, a valuation, reconciling, what is refused |
| 12 retiring | Closing, retiring and merging what has been used |
| 13 files | Desktop: all eight imports, each file twice, and exports. Phone: neither is offered |
| 14 app | Alerts, light and dark, the menu and its tabs, every screen in every theme, no connection, problems, lock and sign-in |
| 15 end | The database compared again, then everything cleared on both sides |

Not here: the nightly run itself. A schedule on this Mac starts the same sync and a backup; the tests of `jobs/` cover it, and Alerts says when no sync has come for some days.

A step uses the app only through its page. After the steps the run checks that every change the server can make was asked for at least once; the few that are not the page's to ask for are listed with their reasons in `support/coverage.cjs`. One of them is on Settings: turning on the daily rates fetch, which the app cannot turn off again.

## The figures

"Now" is the month of the run. All in pounds.

| Account | Opening | Moves | Now |
|---|---|---|---|
| Test Current | 100.00 | + 5 × 2,500 pay − 5 × 800 rent − 45 − 60 − 70 − 80 − 1,070 − 3 × 1,000 − 60 − 300 − 250 − 200 − 100 − 30 − 4 | 3,331.00 |
| Test Saver | 5,000.00 | + 300 | 5,300.00 |
| Test Shares | 0.00 | + 3 × 1,000 + 200 | 3,200.00 |
| Test House, half owned | 200,000.00 | | 100,000.00 yours |
| Test Card | −50.00 | − 120.40 + 100 | −70.40 |
| Test Loan | −6,000.00 | − 50 interest + 250 | −5,800.00 |
| Test Wallet | 0.00 | + 10 | 10.00 |

Net worth: 3,331 + 5,300 + 3,200 + 100,000 − 70.40 − 5,800 + 10 = **105,970.60**, shown as £105,971.

| Month | Income | Spending | Left over |
|---|---|---|---|
| Five back | 2,500 | 800 + 45 = 845 | 2,500 − 845 − 1,000 invested = 655 |
| Four back | 2,500 | 800 + 60 = 860 | 2,500 − 860 − 1,000 invested = 640 |
| Three back | 2,500 | 800 + 70 + 1,070 = 1,940 | 2,500 − 1,940 − 1,000 invested = −440 |
| Two back | 2,500 | 800 + 80 = 880 | 1,620 |
| Last | 2,500 | 800 + 120.40 + 60 + 50 = 1,030.40 | 2,500 − 1,030.40 − 200 repaid − 200 invested = 1,069.60 |
| Now | 0 | 30 + 4 = 34 | −34 |
| All six | 12,500 | 5,589.40 | 12,500 − 5,589.40 − 200 repaid − 3,200 invested = 3,510.60 |

| At the end of the month | Five back | Four | Three | Two | Last | Now |
|---|---|---|---|---|---|---|
| Net worth | 100,705.00 | 102,345.00 | 102,905.00 | 104,525.00 | 105,994.60 | 105,970.60 |
| Owed | 6,050.00 | 6,050.00 | 6,050.00 | 6,050.00 | 5,870.40 | 5,870.40 |

Of the 5,589.40: rent 4,000, the flight 1,070, food 469.40 (405.40 of it groceries), interest 50. The sheet keeps this month and the three before, so after a sync the first two months (eight transactions) are only in the database and in what it wrote back.

Of the 250 paid to the loan, 50 was its interest (spending) and 200 repaid the debt. The 100 paid to the card is neither: what was bought on it is already in spending. The 120.40 was for two people, 60.20 each. What a friend owes (30, of which 10 came back) is beside the books and moves none of these. Rupee figures depend on the day's rate, so they are worked out from the rate Settings shows, to the pound.

## Changing it

A new screen or button gets a step in the part it belongs to, `parts/<number>-<name>.cjs`: `steps.add('what it proves', { needs: [the steps it builds on] }, async () => { … })`. What a step can do with the page is in `support/hands.cjs`; `me.look('name')` checks how the screen looks and keeps its picture. Work an expected figure out by hand, never by copying it from the screen.
