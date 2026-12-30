"""A long, random life of the book: a few hundred valid operations of every kind over eight months,
with a sync every so often, so that the cut-off moves and history leaves the sheet several times.

Fixed seeds, so a failure can be run again. After every sync:

- every step passed (Verify among them: each account's balance agrees to the penny);
- the sheet's balances are PostgreSQL's, compared here as well and not only by Verify;
- every screen answers for the months around today;
- net worth is one figure: Home's, Accounts', and the one the job works out from the whole history;
- a month's figures are one set: the sheet's Home and the monthly report the job writes from PostgreSQL,
  to the penny, repayments to cards (counted once, as the spending they paid for) and to loans included.

No operation may be answered with a failure of the server itself (request_failed), synced or not.
"""

from __future__ import annotations

import random
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest

import database.store as store
from tests.stress import ALL_DONE, MONTH_VIEWS, OCTOBER, PAYEES, ok, statuses, sync, unfinished
from tests.support import FakeRates

OPERATIONS = 260
SYNC_EVERY = 20


def _rates() -> FakeRates:
    """A set for every weekday from June 2026 to the end of 2027, moving a little each day."""
    sets = {}
    day = date(2026, 6, 1)
    while day <= date(2027, 12, 31):
        if day.weekday() < 5:
            n = day.toordinal()
            sets[day] = {"GBP": Decimal("68") + Decimal(n % 97) / 100, "INR": Decimal("7800") + Decimal(n % 389) / 10}
        day += timedelta(days=1)
    return FakeRates(sets)


class _Life:
    def __init__(self, live, seed: int) -> None:
        self.live, self.rnd = live, random.Random(seed)
        self.answers: dict[str, int] = {}
        self.refusals: dict[str, int] = {}
        self.display = "GBP"
        # Whether some month, at some sync, had a repayment to a card and one to another debt.
        self.paid_cards = self.repaid_debt = False
        self.loan = ""
        self.made_payees = 0

    # ── What the sheet has now ───────────────────────────────────────────────
    def form(self) -> dict:
        return ok(self.live.get(action="get_options"))["add_form"]

    def accounts(self) -> list[dict]:
        return [row for group in ok(self.live.get(action="view_accounts"))["groups"] for row in group["accounts"]]

    def rows(self, tab: str) -> list[dict]:
        return [row for row in self.live.tabs().get(tab, []) if row.get("id") and row["deleted_at"] in ("", None)]

    def post(self, kind: str, **body) -> dict:
        answer = self.live.post(**body)
        assert answer.get("error") != "request_failed", f"{kind}: the server failed on {body}"
        if answer.get("ok") is True:
            self.answers[kind] = self.answers.get(kind, 0) + 1
        else:
            assert answer.get("message"), f"{kind}: a refusal with no sentence: {answer}"
            self.refusals[answer["error"]] = self.refusals.get(answer["error"], 0) + 1
        return answer

    def when(self, earliest: str) -> str:
        """A moment in the last 40 days that is not in frozen history."""
        moment = self.live.now.replace(tzinfo=None) - timedelta(minutes=self.rnd.randrange(40 * 1440))
        if earliest and moment < datetime.fromisoformat(earliest):
            moment = datetime.fromisoformat(earliest) + timedelta(minutes=self.rnd.randrange(600))
        return min(moment, self.live.now.replace(tzinfo=None)).strftime("%Y-%m-%dT%H:%M")

    def amount(self) -> str:
        return self.rnd.choice(["0.01", "9.99", "33.33", "100", "1,234.56", "19.95", "250.5", "66.67"]) if self.rnd.random() < 0.4 else f"{self.rnd.randrange(1, 200000) / 100:.2f}"

    # ── The operations ───────────────────────────────────────────────────────
    def add_transaction(self) -> None:
        form = self.form()
        currency = {entry["id"]: entry["currency_code"] for entry in form["accounts"]}
        category = self.rnd.choice(form["categories"])
        body = {"subcategory_key": category["subcategory_key"], "occurred_at": self.when(form["earliest_at"])}
        amount = self.amount()
        source, target = category.get("from"), category.get("to")
        if (source and not source["account_ids"]) or (target and not target["account_ids"]):
            return
        if source:
            body["from_account_id"], body["from_amount"] = self.rnd.choice(source["account_ids"]), amount
        if target:
            choices = [entry for entry in target["account_ids"] if entry != body.get("from_account_id")]
            if not choices:
                return
            body["to_account_id"], body["to_amount"] = self.rnd.choice(choices), amount
        if source and target and currency[body["from_account_id"]] != currency[body["to_account_id"]]:
            factor = 115.5 if currency[body["from_account_id"]] == "GBP" else 1 / 115.5
            body["to_amount"] = f"{max(float(amount.replace(',', '')) * factor, 0.01):.2f}"
        if category["kind_key"] in ("spending", "income") and self.rnd.random() < 0.7:
            body["payee_name"] = self.rnd.choice(PAYEES)
        if category.get("who_for") and self.rnd.random() < 0.5:
            chips = [chip["beneficiary_key"] for chip in form["who_for"]["chips"]]
            body["beneficiaries"] = self.rnd.sample(chips, self.rnd.randrange(1, len(chips) + 1))
        if self.rnd.random() < 0.3:
            body["description"] = self.rnd.choice(["weekly shop", "50%", "  spaced  ", "\u00a320 back", "na\u00efve \U0001f600", "=1+1", "1e5"])
        self.post("create_transaction", action="create_transaction", **body)

    def _a_transaction(self) -> dict | None:
        rows = self.rows("transactions")
        return self.rnd.choice(rows) if rows else None

    def edit_transaction(self) -> None:
        row = self._a_transaction()
        if row is None:
            return
        current = ok(self.live.get(action="get_transaction", id=row["id"]))
        fields = {key: row[key] for key in ("subcategory_key", "from_account_id", "to_account_id", "description", "payee_id") if row.get(key) not in ("", None)}
        for side in ("from", "to"):
            if row.get(f"{side}_account_id"):
                fields[f"{side}_amount"] = str(row[f"{side}_amount"])
        fields["occurred_at"] = str(row["occurred_at"])[:16]
        change = self.rnd.choice(["amount", "amount", "description", "date"])
        if change == "amount":
            sides = [side for side in ("from", "to") if f"{side}_amount" in fields]
            if len(sides) == 1 or self.rnd.random() < 0.5:
                fields[f"{sides[0]}_amount"] = self.amount()
        elif change == "description":
            fields["description"] = self.rnd.choice(["edited", "", "twice \u2013 edited"])
        else:
            fields["occurred_at"] = self.when(self.form()["earliest_at"])
        self.post("update_transaction", action="update_transaction", id=row["id"], expected_updated_at=current["updated_at"], **fields)

    def delete_transaction(self) -> None:
        row = self._a_transaction()
        if row is not None:
            self.post("delete_transaction", action="delete_transaction", id=row["id"], expected_updated_at=row["updated_at"])

    def add_account(self) -> None:
        subtype = self.rnd.choice(["current", "savings", "cash", "credit-card", "bnpl", "personal-loan", "stocks-shares", "property", "pension"])
        debt = subtype in ("credit-card", "bnpl", "personal-loan")
        opening = self.rnd.choice(["0", "250.75", "1,000", "12,345.67"])
        self.post(
            "create_account",
            action="create_account",
            name=f"{subtype.title()} {self.rnd.randrange(1000)}",
            institution=self.rnd.choice(["", "Example Bank", "HDFC"]),
            subtype_key=subtype,
            currency_code=self.rnd.choice(["GBP", "GBP", "INR"]),
            ownership_percent=self.rnd.choice(["100", "100", "50", "33.33"]),
            tracking_from=(self.live.now.date() - timedelta(days=self.rnd.randrange(0, 20))).isoformat(),
            opening_balance=("-" + opening if debt and opening != "0" else opening),
        )

    def edit_account(self) -> None:
        row = self.rnd.choice(self.accounts())
        form = {key: value for key, value in row["form"].items() if key != "subtype_value"}
        form["name"] = f"{form['name'].split(' (')[0]} ({self.rnd.randrange(100)})"
        self.post("update_account", action="update_account", id=row["id"], updated_at=row["updated_at"], **form)

    def close_account(self) -> None:
        empty = [row for row in self.accounts() if row["balance"] == "0.00" and row["value"] == "0.00"]
        if len(empty) > 0 and len(self.accounts()) > 6:
            row = self.rnd.choice(empty)
            self.post("close_account", action="close_account", id=row["id"], updated_at=row["updated_at"])

    def value_account(self) -> None:
        investments = [row for row in self.accounts() if "valuation" in row["actions"] or row["gain"] != ""]
        if investments:
            row = self.rnd.choice(investments)
            on = (self.live.now.date() - timedelta(days=self.rnd.randrange(0, 12))).isoformat()
            self.post("create_valuation", action="create_valuation", account_id=row["id"], valued_on=on, value=self.amount(), note="")

    def change_payee(self) -> None:
        rows = [row for row in self.rows("payees") if row.get("merged_into_id") in ("", None)]
        if len(rows) < 2:
            return
        row, other = self.rnd.sample(rows, 2)
        choice = self.rnd.random()
        if choice < 0.15:
            # Added on the Payees screen, before any transaction names it. Later steps may rename it,
            # merge it away, remove it or use it; a name that is taken or was merged away is refused.
            self.made_payees += 1
            self.post("create_payee", action="create_payee", name=f"Kept For Later {self.made_payees % 7}", payee_type_key=self.rnd.choice(["", "merchant"]), area=self.rnd.choice(["", "Leeds"]))
        elif choice < 0.5:
            self.post(
                "update_payee", action="update_payee", id=row["id"], expected_updated_at=row["updated_at"], name=row["name"], city=self.rnd.choice(["Leeds", "Pune", ""]), notes="seen in the soak"
            )
        elif choice < 0.8:
            self.post("merge_payee", action="merge_payee", from_id=row["id"], into_id=other["id"], expected_updated_at=row["updated_at"])
        else:
            self.post("retire_payee", action="retire_payee", id=row["id"], expected_updated_at=row["updated_at"])

    def change_budget(self) -> None:
        month = (self.live.now.date().replace(day=1) + timedelta(days=self.rnd.choice([0, 0, 0, 32]))).strftime("%Y-%m")
        key = self.rnd.choice(["groceries", "eating-out", "rent", "coffee-snacks", "streaming", "gym"])
        self.post("set_budget", action="set_budget", subcategory_key=key, amount=self.rnd.choice(["", "50", "120.50", "300", "1,000"]), month=month)

    def change_recurring(self) -> None:
        form = self.form()
        items = self.rows("recurring_transactions")
        choice = self.rnd.random()
        if choice < 0.45 or not items:
            category = self.rnd.choice([entry for entry in form["categories"] if entry["kind_key"] in ("spending", "income")])
            side = "from" if category.get("from") else "to"
            if not category[side]["account_ids"]:
                return
            frequency = self.rnd.choice(["monthly", "monthly", "weekly", "yearly"])
            fields = {"day_of_month": str(self.rnd.randrange(1, 32)), "day_of_week": str(self.rnd.randrange(1, 8)), "month_of_year": str(self.rnd.randrange(1, 13))}
            start = self.live.now.date() - timedelta(days=self.rnd.randrange(-20, 40))
            self.post(
                "create_recurring",
                action="create_recurring",
                name=f"{category['subcategory_value']} {self.rnd.randrange(1000)}",
                subcategory_key=category["subcategory_key"],
                amount=self.amount(),
                frequency=frequency,
                start_on=start.isoformat(),
                **{f"{side}_account_id": self.rnd.choice(category[side]["account_ids"])},
                **fields,
            )
        elif choice < 0.6:
            row = self.rnd.choice(items)
            self.post("stop_recurring", action="stop_recurring", id=row["id"], expected_updated_at=row["updated_at"])
        else:
            month = self.live.now.strftime("%Y-%m")
            due = [row for row in ok(self.live.get(action="view_recurring", month=month))["rows"] if row["confirm"] is not None]
            if due:
                fill = self.rnd.choice(due)["confirm"]["prefill"]
                body = {"recurring_id": fill["recurring_id"], "subcategory_key": fill["subcategory_key"], "payee_name": fill["payee_name"]}
                for side in ("from", "to"):
                    if fill[f"{side}_account_id"]:
                        body[f"{side}_account_id"], body[f"{side}_amount"] = fill[f"{side}_account_id"], fill["amount"]
                body["occurred_at"] = fill["occurred_at"] or self.live.now.strftime("%Y-%m-%dT%H:%M")
                self.post("confirm_recurring", action="create_transaction", **body)

    def repay_debts(self) -> None:
        """Not random: before each sync, pay the card and pay the loan, so that every month that is
        compared has a repayment that is counted once (the card's) and one that is debt repaid."""
        ids, now = self.live.ids, self.live.now.strftime("%Y-%m-%dT%H:%M")
        if self.loan == "":
            answer = self.live.post(
                action="create_account",
                name="Soak Loan",
                institution="",
                subtype_key="personal-loan",
                currency_code="INR",
                ownership_percent="100",
                tracking_from="2026-06-01",
                opening_balance="-900000",
            )
            self.loan = ok(answer)["id"]
        self.post(
            "create_transaction",
            action="create_transaction",
            subcategory_key="debt-repayment",
            occurred_at=now,
            from_account_id=ids["bank"],
            from_amount="61.17",
            to_account_id=ids["card"],
            to_amount="61.17",
        )
        self.post(
            "create_transaction",
            action="create_transaction",
            subcategory_key="debt-repayment",
            occurred_at=now,
            from_account_id=ids["bank"],
            from_amount="43.21",
            to_account_id=self.loan,
            to_amount="4990.75",
        )

    def change_people(self) -> None:
        self.post("create_beneficiary", action="create_beneficiary", beneficiary_value=f"Person {self.rnd.randrange(10000)}")

    def change_display(self) -> None:
        self.display = "INR" if self.display == "GBP" else "GBP"
        ok(self.post("update_setting", action="update_setting", key="display_currency", value=self.display))

    def step(self) -> None:
        operations = [
            (self.add_transaction, 40),
            (self.edit_transaction, 12),
            (self.delete_transaction, 6),
            (self.add_account, 3),
            (self.edit_account, 3),
            (self.close_account, 2),
            (self.value_account, 4),
            (self.change_payee, 6),
            (self.change_budget, 8),
            (self.change_recurring, 12),
            (self.change_people, 1),
            (self.change_display, 2),
        ]
        self.rnd.choices([operation for operation, _ in operations], weights=[weight for _, weight in operations])[0]()
        self.live.clock(self.live.now + timedelta(minutes=self.rnd.randrange(30, 2 * 1440)))


def _check(life: _Life, connect, query, steps) -> None:
    live = life.live
    assert statuses(steps) == ALL_DONE, unfinished(steps)
    # Balances: the sheet's own sum from its checkpoint, PostgreSQL's from the whole history.
    connection = connect()
    try:
        with connection.cursor() as cursor:
            held = {account: f"{balance:.2f}" for account, balance in store.balances(cursor).items()}
    finally:
        connection.rollback()
        connection.close()
    assert live.balances() == held
    # Every screen answers, for last month, this month and next.
    first = live.now.date().replace(day=1)
    months = [(first - timedelta(days=1)).strftime("%Y-%m"), first.strftime("%Y-%m"), (first + timedelta(days=32)).strftime("%Y-%m")]
    for action in ("view_accounts", "view_payees", "view_beneficiaries", "view_categories", "view_settings", "view_months", "get_options", "check_lookups"):
        assert live.get(action=action)["ok"] is True, action
    for action in MONTH_VIEWS:
        for month in months:
            assert live.get(action=action, month=month)["ok"] is True, (action, month)
    # Net worth is one figure wherever it is shown or worked out.
    home, accounts = ok(live.get(action="view_home")), ok(live.get(action="view_accounts"))
    assert home["net_worth"]["amount"] == accounts["net_worth"]["amount"]
    period, payload = max(query("SELECT period, payload FROM reports WHERE report_key = 'net-worth' AND period <> 'all'"))
    assert (period, payload["display_currency"]) == (live.now.strftime("%Y-%m"), life.display)
    assert payload["net_worth"] == home["net_worth"]["amount"], f"the job says {payload['net_worth']}, the sheet {home['net_worth']['amount']}"
    # A month still in the sheet: Home there and the report from PostgreSQL say the same, and add up.
    for month in months[:2]:
        found = query("SELECT payload FROM reports WHERE report_key = 'monthly-summary' AND period = %s", (month,))
        if not found:
            continue
        report, shown = found[0][0], ok(live.get(action="view_home", month=month))
        tiles = {tile["key"]: tile["amount"] for tile in shown["tiles"]}
        sheet = {
            "income": tiles["income"],
            "spending": tiles["spending"],
            "debt_repaid": tiles["debt"],
            "paid_to_cards": shown["cards_paid"]["amount"],
            "invested": tiles["invest"],
            "left_over": shown["left_over"]["amount"],
        }
        assert {key: report[key] for key in sheet} == sheet, month
        assert Decimal(sheet["left_over"]) == Decimal(sheet["income"]) - Decimal(sheet["spending"]) - Decimal(sheet["debt_repaid"]) - Decimal(sheet["invested"]), month
        life.paid_cards = life.paid_cards or Decimal(sheet["paid_to_cards"]) > 0
        life.repaid_debt = life.repaid_debt or Decimal(sheet["debt_repaid"]) > 0
    # The groups on Accounts add up to the headline (each is shown to the penny, so to within a penny each).
    total = sum(Decimal(group["total"]) for group in accounts["groups"])
    assert abs(total - Decimal(accounts["net_worth"]["amount"])) <= Decimal("0.01") * len(accounts["groups"])


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_a_few_hundred_random_operations_with_syncs_and_prunes_between_them(live, connect, query, seed):
    life = _Life(live, seed)
    source = _rates()
    live.clock(OCTOBER)
    cutoffs = set()
    for count in range(1, OPERATIONS + 1):
        life.step()
        if count % SYNC_EVERY == 0:
            life.repay_debts()
            steps = sync(live, connect, rate_source=source)
            _check(life, connect, query, steps)
            cutoffs.add(life.form()["earliest_at"])
            # A second run straight after finds nothing to do and changes no figure.
            if count % (SYNC_EVERY * 4) == 0:
                worth = ok(live.get(action="view_home"))["net_worth"]["amount"]
                again = sync(live, connect, rate_source=source)
                assert statuses(again) == ALL_DONE and again[0]["text"] == "Nothing new to copy"
                assert ok(live.get(action="view_home"))["net_worth"]["amount"] == worth

    # The run was the life it claims to be: every kind of operation happened, most were accepted,
    # and the cut-off moved more than once.
    done = life.answers
    for kind in (
        "create_transaction",
        "update_transaction",
        "delete_transaction",
        "create_account",
        "update_account",
        "create_valuation",
        "set_budget",
        "create_recurring",
        "confirm_recurring",
        "update_setting",
    ):
        assert done.get(kind, 0) > 0, (kind, done, life.refusals)
    assert done.get("merge_payee", 0) + done.get("update_payee", 0) + done.get("retire_payee", 0) > 0
    assert done.get("create_payee", 0) > 0, (done, life.refusals)
    assert sum(done.values()) > OPERATIONS * 0.6, (done, life.refusals)
    assert len(cutoffs) >= 4, cutoffs
    assert life.paid_cards and life.repaid_debt, "the life had a repayment to a card and one to a loan"
