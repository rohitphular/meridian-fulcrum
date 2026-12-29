# Files to keep from 1 January 2027

Fill these in from 1 January, before you use Ledger every day. When you are ready, import them and the app has everything from that day on. The rows in them are made-up examples: replace them with your own.

**This repository is public. Copy the folder somewhere private first (for example `Documents/Ledger`) and fill in the copy.** Never save real names, accounts or amounts here.

| File | What to do with it |
|---|---|
| `1-accounts.csv` | Fill in once, on 1 January. One row for each account, card and loan. |
| `2-payees.csv` | Optional. A new payee named in a transaction is added by itself. |
| `3-recurring.csv` | Fill in once: pay, rent, bills, repayments. |
| `2027-01-transactions.csv` | January. One row each time money moves. |
| `blank-transactions.csv` | Copy it each month: `2027-02-transactions.csv`, and so on. |
| `names-to-use.csv` | A list to look names up in. It is not imported. |

## Accounts

- **Opening balance** is what the account held at the start of 1 January, before anything happened that day.
- Money you have is a plain number: `2500.00`. Money you owe is negative: `-850.00`.
- Each account is in one currency, `GBP` or `INR`.
- Everywhere else, write the account's name exactly as it is here.

## Transactions

| What happened | Account | Category | Amount | Other account | Other amount |
|---|---|---|---|---|---|
| You spent | where it was paid from | what it was for | negative | | |
| You bought something on a card | the card | what it was for | negative | | |
| You were paid | where it arrived | Monthly pay | positive | | |
| You got a refund | where it arrived | Purchase refund | positive | | |
| You moved money between accounts | where it left | Move money | negative | where it went | |
| You took out cash | the bank account | Move money | negative | your cash account | |
| You paid a card or a loan | the bank account | Debt repayment | negative | the card or the loan | |
| A card or a loan charged interest | the card or the loan | Interest charged | negative | | |
| You invested | the bank account | Invest | negative | the investment account | |
| You sent pounds to India | the UK account | Move money | negative, in pounds | the Indian account | the rupees that arrived, no minus sign |

- **Ref** is your own name for the row: `T2701-001`, `T2701-002` in January, `T2702-001` in February. Give every row one, and never use the same one twice in any file or give a row a different one later. Keep the `T` in front, or a spreadsheet may turn it into a date.
- **A card is counted once.** What you buy on it is spending, on the day you buy it. Paying the card off is not spending again.
- **Write a transfer once**, from the account the money left.
- **Amount** is always in the currency of the account in that row. No £ or ₹ sign.
- **Date** is `2027-01-31` or `31/01/2027`. Keep to one of the two in a file.
- **For** is who it was for: `Reena`, or `Rohit 50%, Reena 50%`. Leave it empty when it was for you.
- **Payee** and **Description** are optional, but a description helps you find the row later.

## Importing

Settings → Data → Import from CSV, in this order: accounts, payees, recurring, transactions (choose **4. Transactions, several accounts in one file**). You see every row before anything is saved.

- **Clear the sample data out of the app first**, or it is mixed with yours.
- A date more than a day ahead is refused, so January's files can be imported from January.
- One file holds up to 500 rows. That is why there is one for each month.
- **You can add rows and import the same file again.** Only the new rows are added.
- **You can correct a row and import the file again.** Because of its Ref the transaction is updated, not added a second time. The preview marks the row **Update** and says what changes, for example `Amount: −£48.35 → −£84.35.`
- **The file wins.** If you changed that transaction in the app, importing puts back what the file says. Make a correction in the file, or in both.
- A date can be corrected within its month. To move a row to another month, change the date in the app first, then in the file.
- **Deleting a row from the file does not delete it in the app.** Delete it in both.
- A row without a Ref still works, but correcting its date, amount, account or description adds a second transaction.
- Accounts, payees and recurring transactions have no Ref. They are known by name: once they are in, change them in the app.
- Excel and Numbers are fine. Save as CSV, not as a workbook.

## What these files cannot hold

Budgets, goals and what a property or an investment is worth over time. Set those in the app after the import.
