# Fulcrum

Personal finance management system. Tracks expenses, debts, investments, and life organisation across a unified interface.

**Fulcrum** — the balance point of a lever. Personal finance is about finding the point where small, deliberate effort produces the greatest change. The name reflects balance, leverage, and control.

---

## Structure

| Folder | What it is |
|---|---|
| `codebase/ledger` | Ledger: the money app. Accounts, transactions, recurring payments, budget, debts, goals, forecast, in several currencies. Its page (`app/`), its Apps Script backend (`api/`) and its Python jobs (`jobs/`). Start with its `README.md` |
| `e2e-testing` | The release test pack of Ledger, run on a copy |
| `infrastructure` | The local PostgreSQL service and its settings |
| `specification` | How Ledger was planned and built |
| `building-standards` | Shared standards (git submodule) |

---

## Planned Modules

| Module | What it covers |
|---|---|
| Expenses | Day-to-day spending, categories, monthly budgets |
| Debts | Loans, credit cards, informal debts — payoff planning |
| Investments | Portfolio tracking, returns, allocation |
| Reminders | Financial and personal reminders |
| Events | Calendar of important dates |
| Contacts | Personal contact management |
| Wishlist | Tracked items and purchase goals |
