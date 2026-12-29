# Sample files for Import

Six CSV files to try Ledger's Import screen with. Everything in them is made up: no bank, employer, person, place or balance is real, apart from the four names in the `For` column, which are the people a new Ledger sheet starts with.

Import them **in this order**. Each file names things the one before it created.

| # | File | What to choose under "What to import" | What you should see |
|---|---|---|---|
| 1 | `1-accounts.csv` | 1. Accounts, with opening balances | 7 rows, 7 OK. Seven accounts: a current account, a savings account, a credit card, a car loan, a rupee account, an investment account and a half-owned flat, each with its balance on 1 Oct 2026. |
| 2 | `2-payees.csv` | 2. Payees | 15 rows, 15 OK. The lender is tied to the car loan. |
| 3 | `3-recurring.csv` | 3. Recurring transactions | 8 rows, 8 OK: salary, rent, bills, two repayments, a weekly lesson and a yearly licence. |
| 4 | `4-transactions-all-accounts.csv` | 4. Transactions, several accounts in one file | 62 rows, 62 OK, and "2 new payees are added" (two names that are not in file 2). October to mid December 2026 across all accounts: transfers, card and loan repayments with the loan's interest, rupee spending, a transfer from pounds to rupees, and two rows that say who they were for. |
| 5 | `5-bank-statement-current-account.csv` | Bank statement, into one account → Everyday Current | 25 rows: 13 ready to import, 4 need a category, 8 already recorded (file 4 recorded them). |
| 6 | `6-with-mistakes.csv` | 4. Transactions, several accounts in one file | 13 rows, 13 refused, each for a different reason, said beside the row. Nothing can be imported. |

After files 1 to 4 the balances are: Everyday Current £1,600.55, Rainy Day Saver £6,631.10, Rupee Savings ₹2,21,190.00, Index Fund ISA £12,900.00, Flat on Example Street £240,000.00, Sample Rewards Card −£846.19, Car Loan −£6,676.05. Importing the 13 ready rows of file 5 brings Everyday Current to £1,323.05.

Importing any file a second time adds nothing: every row is shown as "Already there".

## Trying them without touching your own data

```
make ledger-stand-in SEED=empty
```

serves Ledger on this computer over an empty book (the lists and exchange rates a new sheet has, and no account). Open the address it prints, unlock with the PIN and code it prints, and go to Settings → Import from CSV. Nothing real is involved, and every start is a fresh, empty book.

The dates in the files end on 14 Dec 2026. A transaction dated more than a day ahead of today is refused, as it is in the form.

## Writing your own

Each kind of file has a **Download template** button on the Import screen: the column names and two example rows. The screen lists every column, whether it is needed, and what goes in it. See "Import from CSV" in `../../README.md` for the rules.
