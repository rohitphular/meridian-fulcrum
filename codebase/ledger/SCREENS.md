# How every Ledger screen is built

The one standard for every screen and form, on a computer and on a phone. It adds to `design/FULCRUM.md` in
`building-standards`. The shared parts are in `_shared/components.js` and `app/style/`: change those, not one screen.

"Phone" is a window under 720 px wide. "Computer" is 1100 px and over; between them is a tablet, which follows the computer.

## A screen, from the top

The order never changes. A part a screen does not need is left out.

1. **Trail**, only below the top level.
2. **Title**, with one short line under it, and the screen's actions at its right. How the figures are worked out is behind a
   small "i" beside the title; it opens over the page and moves nothing. A figure that is worked out from others, leaves something out or can be taken
   for another has an "i" of its own beside its label (1.17, `api/figure-info.gs`); a count or a plain total has none, and nothing is said in both.
3. **What decides the figures** (Show, Group by, Period), only on Insights and Explore: there the figures answer those choices.
4. **Figures**: one strip, the first one leading. A label, a value and at most one short note each.
5. **Finding**: filter first, then search, in one row.
6. **The list**, or the screen's own content.

Home is the one page with its own order: it is a summary, not a list. On Budget the target form stands where finding does, above
the figures it changes. On Home the "i" is under its figures, as its title row is the month's.

## Actions

- One main action, filled: "New ...". The others are outlined, in this order: change what is here, then import, then export.
- **Computer:** icon and words.
- **Phone:** in the title's row, icons alone, at most two: the main action as a plus, and "..." for the rest. Each has a name
  for a screen reader. No import and no export. Transactions has no plus there: the dock's New is the same action.
- "..." opens a small list over the page, which moves nothing. Escape or a press elsewhere closes it.
- An empty screen on a phone keeps its main action with its words, beside the sentence that says it is empty.
- What deletes is outlined in red, stands apart, and asks first.

## Lists

- A row: icon, name with one quiet line under it, columns, amount at the right, then "..." or an arrow.
- The quiet line is one short fact, so a row is two lines at most on a phone. Pressing the row says the rest, each fact under its
  word; the "..." holds what can be done. Nothing is only on a computer.
- A badge is for what needs attention. What every row would say is not said on any.
- A long list starts as closed groups, each with its name, its count or total, and an arrow. Only what needs something done is open.
  A list in an order that matters shows its first five, then "Show all".
- On a computer the columns have headings, and a cell does not repeat its heading's word.
- On a phone there are no headings, so the quiet line says what is needed in words.
- A missing value is a dash in a column and "Not set" where a choice is missing.
- Bars that can be compared have tracks of one length.

## Forms

- The same grid everywhere: four columns on a computer, two on a tablet, one on a phone. Every row is full: the last field
  takes what is left.
- Label above, hint below. A hint says what the label and the list cannot; one that repeats them is left out.
- What is filled in already and seldom changed stands behind "More details", with a line that says what it is filled in with.
  It is open when something in it needs an answer, and on a change.
- An example in an empty field says what to do and never looks like an answer.
- A list to choose from opens over the form. Nothing moves.
- The buttons, left to right: save, then save and add another if there is one, then Cancel.
- Saving something new: "Add <thing>". Saving a change: "Save changes". Both have the tick.
- The month at the top is not shown on a form.

## On a phone

- Things of one group stand in equal columns across the whole width. An odd one out takes its whole row.
- Anything to press is at least 44 px high.
- The title row holds the title and at most two icons: a + for what the screen adds, and "..." for the rest, which opens over the page.
  An empty screen has the wide button with its words instead. New transaction is in the dock.
- The content starts as high as it can: one row of controls between the title and the figures or the list. Explore has four choices, two by
  two; Transactions has two side by side and then the search; Insights has its two one above the other, so a long name is read whole; Categories has its types and then the search.
- No Import and no Export: a file is on a computer.

## The menu

- One list, in one order, on every device (`MENU` in `app/sections/sections.js`): no tabs, no headings. A phone's bar has three of it and the +; the rest are boxes under More.
- A new screen gets its line in that list.
- A screen about a month says which months it shows: `back`, or `ahead` when it is for planning. Any other screen has no month.

## Colours

Every colour is a token, and a theme gives each token its value in light and in dark (`_shared/style-tokens.css`, `_shared/style-themes.css`).

| Token | For |
|---|---|
| `--ember` | The app's own colour: the main action, the current screen |
| `--accent` | What can be pressed or is chosen, and how far along a bar is |
| `--spend`, `--teal`, `--slate`, `--invest` | Spending, income, debt and transfers, investments: the same on every screen and in every chart |
| `--neg`, `--amber` | A warning or a figure below nothing; something to look at |
| `--muted` | A share of a whole, and quiet words |

## Words

- The server sends every label, message and hint.
- One word for one thing: account, category, category group, payee, beneficiary, project, transaction, recurring transaction, goal, target.

## Icons

An icon is drawn once, in `_shared/icons.js`, and has one meaning. Three lists are held to that by a test:

**Screens and what they hold**

| Thing | Icon |
|---|---|
| Home | home |
| Alerts | bell |
| Transactions | list |
| Accounts | wallet |
| Plan, Budget, a target | target |
| Debts, a liability | down |
| Owed | owed |
| Recurring | repeat |
| Forecast | ahead |
| Goals | flag |
| Insights | bars |
| Explore | compass |
| Payees, a payee | store |
| Beneficiaries | users |
| One beneficiary | user |
| Projects, a project | briefcase |
| Categories | tag |
| Manage, Settings | sliders |
| Net worth | layers |
| Exchange rates, a currency | coins |
| The database, data | db |
| Security, lock | lock |
| Unlock, sign in | unlock |
| The app on a phone, online | phone |
| Colours, light or dark | moon |
| Mode, light and dark together | sun |
| Colour, a theme | gem |
| Quotes | quote |
| The currency amounts are shown in | cash |

**Kinds of transaction, and what a month did**

| Thing | Icon |
|---|---|
| Income | in |
| Spending | out |
| Transfer, a change either way | swap |
| Adjustment | adjust |
| Debt repaid, a goal to pay off a debt | card |
| Invested, investing | chart |
| Saving up, a goal to save | safe |

**Actions**

| Action | Icon |
|---|---|
| New, add one more, open a form for a new one | plus |
| Save, add, confirm, yes to a change | check |
| Cancel, keep as it is, close, clear | x |
| Edit, change | pencil |
| Delete, remove | trash |
| Copy, repeat as a new one | copy |
| Import | upload |
| Export, download | download |
| Preview | eye |
| Select, select all | select |
| Reconcile, check against a statement | scales |
| Skip | skip |
| Up, in an order of your own | above |
| Down, in an order of your own | below |
| Restore (a beneficiary, a payee), undo, open again | undo |
| Close an account, retire, stop | stop |
| Merge | merge |
| Try again, load again, fetch, sync | sync |
| More | more |
| Back | left |
| Go to | right |
| Search | search |
| Choose a date | calendar |

**States**

| State | Icon |
|---|---|
| Done, nothing to do | check |
| Worth knowing | info |
| Wrong, failed, short | alert |
| None, nothing chosen | dot |

**The owner's own icons** are the fourth list and are not held to it: a category, a kind of account, a kind of payee and a
kind of project carry the icon stored for them (a mortgage and Housing both show a house). They come from one place,
`api/app-icons.gs`. What is held is that such a thing
shows the same icon everywhere. A payee or a project whose kind is not set shows the icon of its screen.
