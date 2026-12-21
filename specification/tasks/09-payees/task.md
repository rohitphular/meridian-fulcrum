# 09 · Payees

**Goal:** every income and spending transaction can name who was paid or who paid, from one clean list, and that list can be reported on, renamed and merged.

**Depends on:** 08.

**Mock:** [mock.html](mock.html).

- **Add transaction**, income or spending: a **Payee** field (labelled **Paid by** for income). Type `sainsburys`: the hint says it matches the existing payee *Sainsbury's*. Type a new name: the hint says saving will add it. Transfers and adjustments have no payee field.
- **Payees** tab: three summary cards (spending by payee type, by place, online and in-person), a search box, a **No type set** filter, and the payee table with **Edit** and **Merge into…**.
- **Edit** shows name, type, channel and area. Renaming to a name that matches another payee is refused with *Merge instead*.
- **Transactions** shows the payee as the main text of each row, and search covers it.

## What exists after this task

- The `payees` tab, and `payee_id` in use on transactions.
- Inline add from the form, with duplicate matching on the server.
- The Payees screen.

## Build

### Backend

| Action | Method | Notes |
|---|---|---|
| `create_transaction`, `update_transaction` | POST | Accept either `payee_id` or `payee_name`. With a name, the server matches it or creates the payee, in the same save |
| `match_payee` | GET | `name` → the matching payee or none, plus the subcategory, account and location last used with it. Drives the hint under the field |
| `update_payee` | POST | Name and attributes |
| `merge_payee` | POST | `from_id`, `into_id` |
| `retire_payee` | POST | `is_active = false` |
| `view_payees` | GET | The three summaries and the table, with `q` and `unset_only` |

`get_options` gains active payees (id, name), ordered so the most used with the current subcategory come first.

Rules:

- `normalise_(name)`: lowercase, then remove everything that is not a letter or digit. Two names are the same payee when their normalised forms are equal.
- Creating the payee and saving the transaction succeed or fail together. If the transaction is invalid, no payee is created.
- A payee is refused on a transfer or adjustment (validation rule 8).
- A payee created inline takes `area`, `city`, `country` from that transaction when they were given.
- Merge: every non-deleted transaction and recurring transaction that references `from_id` is repointed to `into_id`; then `from_id` gets `deleted_at` and `merged_into_id`. All inside one script lock. (Recurring transactions arrive in task 12; write the merge so it already handles that table when it exists.)
- `linked_account_id` must be an active liability account. `beneficiary_key` must be an active beneficiary.

| Error | When |
|---|---|
| `payee_not_allowed` | A payee on a transfer or adjustment |
| `payee_invalid` | Unknown or retired `payee_id` |
| `payee_name_required` | Empty name on update |
| `payee_name_taken` | Rename collides with another payee; the response names it |
| `payee_merge_invalid` | Merging into itself, or into a retired or deleted payee |
| `payee_link_invalid` | Bad `linked_account_id` or `beneficiary_key` |

`view_transactions` rows now carry the payee name, and `q` searches it too.

### Frontend

- The payee field is a text input with suggestions from `get_options`. As the user types (debounced), `match_payee` fills the hint: existing payee and what it was last used for, or *New payee*.
- Choosing a payee used before preselects the subcategory, account and location it was last used with, only when those fields are still untouched. Everything stays editable.
- The form sends `payee_name`; the server decides whether it is new.
- Payees section: renders `view_payees`. The type and channel lists come from the server.
- Merge shows how many transactions will move and needs a second, explicit press. It cannot be undone; say so.

## Specification

### Payees

**Answers:** who did I pay, who paid me, and what kind of payee are they?

The shops, companies and individuals on the other side of income and spending. A payee is a row, not typed text, so one payee always has one name, and each carries a few attributes that reports can group by.

#### Table: `payees`

| Column | Type | Required | Notes |
|---|---|---|---|
| `id` | uuid | yes | Identity. What transactions and recurring transactions reference |
| `name` | text | yes | Display name, as you typed it: `Sainsbury's`, `TfL`, `Vega Investments` |
| `payee_type_key` | text | no | One of the values below. Empty = not set yet |
| `channel` | text | no | `in-person` or `online`. Empty = not set yet |
| `area` | text | no | Where the payee is: `Isleworth`, `Paddington`. Empty for payees with no single place (TfL, Netflix) |
| `city` | text | no | `London` |
| `country` | text | no | `UK` |
| `linked_account_id` | uuid | no | → [accounts](../05-accounts/task.md). Set on a lender: the debt this payee's interest and fees belong to |
| `beneficiary_key` | text | no | → [beneficiaries](../03-lookups/task.md). Set when the payee is one of your beneficiaries, paid directly |
| `is_active` | boolean | yes | `false` hides the payee from the picker; history stays |
| `merged_into_id` | uuid | no | → `payees`. Set when this payee was merged into another |
| `notes` | text | no | Free text |

##### `payee_type_key` values

| Value | Means | Examples |
|---|---|---|
| `merchant` | A shop, restaurant or service you buy from | Sainsbury's, Wahaca, TfL |
| `employer` | Pays your salary | Vega Investments |
| `landlord` | You pay them rent | OakHill, Dexters |
| `tenant` | Pays you rent | DeviKrupa CHS - B2-501 |
| `lender` | Charges you interest or fees | Zilch, Axis Bank |
| `utility` | Energy, water, broadband, mobile | OVO Energy, Thames Water, BT Group |
| `government` | Council, tax office, licensing | Hounslow Council, TV License |
| `person` | An individual | Aryan |
| `other` | Anything else | |

Rules:

- **Names are unique after normalising.** Two names are the same when they match after lowercasing and removing everything except letters and digits. `Sainsbury's`, `sainsburys` and `SAINSBURYS ` are one payee; the second cannot be added.
- The first spelling entered is the one kept. Rename to change it.
- Every attribute except `name` is optional, so adding a payee never slows down entering a transaction. Reports group anything not set under "Not set".
- `linked_account_id` must be a liability account.
- A payee with transactions is retired (`is_active = false`). A payee with none may be removed. Removal sets `deleted_at`; no row is physically deleted.
- After a merge, sync repoints A's older transactions in Postgres to B, using the `merged_into_id` recorded on A.

#### Adding a payee

There is no separate step. On the transaction form, the payee field is a picker over the active payees:

| You type | The form does |
|---|---|
| A name that matches a payee (after normalising) | Selects that payee, and shows its stored spelling |
| A name that matches nothing | Offers **Add "Fred Bakery"**. Saving the transaction creates the payee and uses it |
| Nothing | Saves with no payee. It stays optional |

A payee added this way has only a name, and takes `area`, `city` and `country` from the transaction it was created with. Type and channel are set later on the Payees screen, which lists payees with nothing set first.

The server does the matching. Creating the payee and saving the transaction happen together or not at all.

#### Edit and merge

| Action | Effect |
|---|---|
| **Edit** | Changes the name or any attribute. Every transaction reflects it, because they reference the `id`. A new name that matches another payee is refused: merge instead |
| **Merge** A into B | Every transaction and recurring transaction inside the three-month window that references A now references B, and A is removed (`deleted_at` set). B keeps its own attributes. Cannot be undone |

Merge is what keeps reporting valid over time. Duplicates that normalising cannot catch (`Apple` and `Apple Store`) are repaired in one action instead of by editing each transaction.

#### Where a payee is used

| Kind | Payee |
|---|---|
| Income | Optional: who paid you |
| Spending | Optional: who you paid. For interest and fees, the lender |
| Transfer, adjustment | Not allowed. Both sides are your own accounts |

#### Location: payee and transaction

A transaction has its own `area`, `city` and `country`: where *you* were. A payee's are where *it* is. For a payee with a place, the form prefills the transaction's location from it. For one without (TfL, online shops) the transaction's location stands alone.

#### Derived

| Figure | Definition |
|---|---|
| **Spent at a payee**, **received from a payee** | Sum of spending, or income, transactions with that `payee_id` |
| **Times used**, **last used** | Count and latest date of its transactions |
| **Spending by payee type** | Spending grouped by `payee_type_key`: how much goes to lenders, to government, to merchants |
| **Online and in-person** | Spending grouped by `channel` |
| **Spending by place** | Spending grouped by the payee's `area` or `country`: near home, near the office, in India |
| **Full cost of a debt** | Cost-of-debt spending where the From account is the debt, **plus** where the payee's `linked_account_id` is the debt |
| **Paid directly to a beneficiary** | Spending where the payee's `beneficiary_key` is that beneficiary, alongside what was spent on them |
| **Suggested subcategory, account and split** | Those of the most recent transaction with that payee |

**Full cost of a debt** is why `linked_account_id` exists. Zilch takes its £3.50 fees from Lloyds, so those rows are spending from the bank, and nothing but the payee ties them to the Zilch debt. Axis Bank adds its interest to the card itself, so those rows are found through the account. The link makes both count.

#### Decisions

- **A table, not free text.** Free text drifts: one payee ends up under two spellings, and a wrong name has to be fixed on every transaction. With an id, a name is fixed once and applies everywhere.
- **Every attribute answers a named report** (the Derived table). None is there for completeness.
- **Type and channel values are fixed lists in this spec**, not more lookup tables.
- **No default subcategory is stored.** One payee can span many: a supermarket sells groceries, household goods, clothes and alcohol. The form suggests the last one used, from history.
- **Whether spending is essential is not a payee attribute.** It belongs to the subcategory (`categories.necessity`): rent is essential whoever the landlord is.
- **A payee is not an account and not a beneficiary**, but can point to either. Reena can be a payee (rent share paid to her), a [beneficiary](../03-lookups/task.md) (spending for her) and the institution on an [account](../05-accounts/task.md) (money owed to her).
- **No address, logo, website or contact details.** No report needs them.

### Screen: Payees

The list of payees, for reporting and for keeping names clean.

| Element | Calculation |
|---|---|
| **By type** | Spending grouped by `payee_type_key` |
| **By place** | Spending grouped by the payee's `area` |
| **Online / in-person** | Spending grouped by `channel` |
| Payee row | Name, type, channel, place, times used, spent, received, last used |
| Order | Most spent first; search by name. A filter shows payees with no type set |
| **Edit** | Changes the name or any attribute everywhere. A name that matches another payee is refused |
| **Merge into** | Moves every transaction and recurring transaction to the chosen payee and removes this one. Asks for confirmation; cannot be undone |
| Retire | Hides a payee from the picker; history stays |

The **Full cost of a debt** figure that uses `linked_account_id` is shown on the Debts screen in task 13. The **Paid directly to a beneficiary** figure uses task 10.

## Out of scope

- Reports of all-time payee totals (task 17). Until the three-month window exists (task 16), totals cover everything recorded.

## How to test

**Automated**

| Test | Expect |
|---|---|
| `normalise_` of `Sainsbury's`, `sainsburys`, ` SAINSBURYS ` | All equal |
| Spend with `payee_name: 'sainsburys'` when `Sainsbury's` exists | Uses the existing payee; no new row |
| Spend with a new name | One new payee, with only a name (and location if given); the transaction references it |
| Invalid spend with a new payee name | Nothing written to either tab |
| Transfer with a payee | `payee_not_allowed` |
| Rename `Apple Store` to `apple` when `Apple` exists | `payee_name_taken`, naming `Apple` |
| Rename with only a change of capitals in its own name | Allowed |
| Merge A (1 transaction) into B (5) | B has 6; A has `deleted_at` and `merged_into_id = B`; A absent from `get_options` |
| Merge A into A | `payee_merge_invalid` |
| Retire a payee | Absent from `get_options`; its transactions still show its name |
| `linked_account_id` pointing at a bank account | `payee_link_invalid` |
| `view_payees` summaries | Unset type, place and channel are grouped as `Not set`, never dropped |
| `view_transactions` search by payee name | Finds the row |

**Manual**

1. Add a spend, typing a brand-new payee. The hint says new; after saving it is on Payees with one use.
2. Add another, typing the same name in different capitals and without punctuation. The hint says existing; Payees still has one row, two uses.
3. Pick a payee used before on a fresh form: subcategory and account prefill.
4. On Payees, edit a payee: set type, channel, area. The three summary cards change.
5. Rename into a clash: refused with *Merge instead*.
6. Merge two payees: the count moves; Transactions shows the surviving name on the moved rows.
7. Transfer form: no payee field.
8. Phone width: the edit form and the table are usable.

## Done when

- [ ] No free-text payee exists anywhere; every one is a `payees` row.
- [ ] Inline add, rename and merge behave as specified.
- [ ] Automated tests pass, with all earlier ones.
- [ ] Manual checks 1–8 done.
- [ ] `progress.md` updated.
