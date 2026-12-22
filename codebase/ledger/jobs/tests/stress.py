"""What the long-running tests share: a larger invented book written through the real backend actions,
failures injected into a run, and every screen read and compared. Nothing here reaches the real sheet,
the real backend or a configured database.
"""

from __future__ import annotations

import json
import random
import re
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import database.store as store
from sheets.backend import BackendError
from sync.run import Sources, run_sync
from tests.support import FakeRates

OCTOBER = datetime(2026, 10, 20, 12, 0, tzinfo=UTC)
NOVEMBER = datetime(2026, 11, 19, 12, 0, tzinfo=UTC)
ALL_DONE = ["done"] * 6
RATE_SET = {"GBP": Decimal("69.12345678"), "INR": Decimal("8001.5")}
# Tabs the job writes: the sheet gives their rows a new id and new stamps each time.
JOB_TABS = {"account_checkpoints", "reports"}

MONTH_VIEWS = ("view_home", "view_transactions", "view_budget", "view_recurring", "view_debts")
FLAT_VIEWS = ("view_accounts", "view_payees", "view_beneficiaries", "view_categories", "view_settings", "view_months", "get_options", "check_balances", "check_lookups")
REPORT_KEYS = ("monthly-summary", "payee-totals", "debt-cost", "net-worth", "beneficiary-totals", "recurring-use")
PAYEES = [
    "Tesco",
    "Tesco Metro",
    "Amazon",
    "Uber",
    "Landlord Ltd",
    "HMRC",
    "Caf\u00e9 Nero \u2615",
    "7/11",
    "March 2026",
    "007",
    "O'Neill & Sons",
    "=SUM(A1)",
    "\u0926\u0941\u0915\u093e\u0928",
    "TRUE",
]
_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def ok(answer: dict[str, Any], what: str = "") -> Any:
    assert answer.get("ok") is True, f"{what}: {answer}"
    return answer["data"]


def rates() -> FakeRates:
    return FakeRates({date(2026, 6, 2): RATE_SET, date(2026, 7, 3): RATE_SET, date(2026, 10, 20): RATE_SET, date(2026, 11, 19): RATE_SET})


def statuses(steps: list[dict[str, Any]]) -> list[str]:
    return [step["status"] for step in steps]


def unfinished(steps: list[dict[str, Any]]) -> list[tuple[str, str, str]]:
    return [(step["key"], step["status"], step["text"]) for step in steps if step["status"] != "done"]


class FlakyBackend:
    """The real SheetBackend, whose nth call of one method fails before it reaches the server, or
    after the server has done it (the answer lost on the way back)."""

    def __init__(self, real: Any, method: str, nth: int, when: str) -> None:
        self._real, self._method, self._nth, self._when = real, method, nth, when
        self.counts: dict[str, int] = {}
        self.fired = False

    def __getattr__(self, name: str) -> Any:
        target = getattr(self._real, name)

        def call(*args: Any, **kwargs: Any) -> Any:
            self.counts[name] = self.counts.get(name, 0) + 1
            hit = name == self._method and self.counts[name] == self._nth and not self.fired
            if hit and self._when == "before":
                self.fired = True
                raise BackendError("injected before")
            result = target(*args, **kwargs)
            if hit and self._when == "after":
                self.fired = True
                raise BackendError("injected after (answer lost)")
            return result

        return call


class FlakyConn:
    """A connection whose nth commit fails before it happens, or just after (the job killed there).
    `state` counts across every connection of the run."""

    def __init__(self, real: Any, state: dict[str, Any]) -> None:
        self._real, self._state = real, state

    def __getattr__(self, name: str) -> Any:
        return getattr(self._real, name)

    def commit(self) -> None:
        state = self._state
        state["commits"] += 1
        if state["commits"] == state["nth"] and not state["fired"]:
            state["fired"] = True
            if state["when"] == "after":
                self._real.commit()
            raise RuntimeError("injected at commit")
        self._real.commit()


def sync(live: Any, connect: Callable[[], Any], rate_source: Any = None, backend: Any = None, commits: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """One run of the job against the stand-in sheet, with a failure injected when asked."""
    real = live.backend()

    def opened() -> Any:
        connection = connect()
        return connection if commits is None else FlakyConn(connection, commits)

    return run_sync(Sources(connect=opened, sheet=live.sheet, backend=lambda: real if backend is None else backend, rates=rates() if rate_source is None else rate_source, now=lambda: live.now))


def tabs_without_stamps(live: Any) -> dict[str, list[dict[str, Any]]]:
    """Every tab's rows, sorted; the rows the job writes without the ids and stamps the sheet gives them."""
    out = {}
    for name, rows in live.tabs().items():
        cleaned = []
        for row in rows:
            row = {key: (str(value) if isinstance(value, Decimal) else value) for key, value in row.items()}
            if name in JOB_TABS or (name == "exchange_rates" and row.get("source") == "local"):
                row = {key: value for key, value in row.items() if key not in ("id", "created_at", "updated_at")}
            if all(value in ("", None) for value in row.values()):
                continue
            cleaned.append(row)
        out[name] = sorted(cleaned, key=lambda row: json.dumps(row, sort_keys=True, default=str))
    return out


def postgres_state(connect: Callable[[], Any]) -> dict[str, Any]:
    """What PostgreSQL holds that a run can change, without the moments it was written at."""
    conn = connect()
    try:
        with conn.cursor() as cursor:
            state: dict[str, Any] = {"balances": {key: str(value) for key, value in store.balances(cursor).items()}, "live": store.row_counts(cursor, live_only=True), "all": store.row_counts(cursor)}
            cursor.execute("SELECT id::text, updated_at, deleted_at, occurred_at, from_amount, to_amount, payee_id::text FROM transactions ORDER BY id")
            state["transactions"] = [tuple(str(value) for value in row) for row in cursor.fetchall()]
            cursor.execute("SELECT transaction_id::text, beneficiary_key, share_percent, deleted_at IS NULL FROM transaction_beneficiaries ORDER BY 1, 2, 3, 4")
            state["splits"] = [tuple(str(value) for value in row) for row in cursor.fetchall()]
            cursor.execute("SELECT report_key, period, payload FROM reports ORDER BY 1, 2")
            state["reports"] = [(key, period, json.dumps(payload, sort_keys=True)) for key, period, payload in cursor.fetchall()]
            cursor.execute("SELECT rate_on::text, currency_code, rate::text, source FROM exchange_rates ORDER BY 1, 2")
            state["rates"] = cursor.fetchall()
            cursor.execute("SELECT DISTINCT account_id::text, checkpoint_on::text, balance::text FROM account_checkpoints WHERE deleted_at IS NULL ORDER BY 1, 2")
            state["checkpoints"] = cursor.fetchall()
        return state
    finally:
        conn.rollback()
        conn.close()


def diff(a: Any, b: Any, path: str = "") -> list[str]:
    """Every place two JSON values differ, one line each."""
    out: list[str] = []
    if isinstance(a, dict) and isinstance(b, dict):
        for key in sorted(set(a) | set(b), key=str):
            if key not in a:
                out.append(f"{path}/{key}: only after = {json.dumps(b[key], default=str)[:160]}")
            elif key not in b:
                out.append(f"{path}/{key}: only before = {json.dumps(a[key], default=str)[:160]}")
            else:
                out += diff(a[key], b[key], f"{path}/{key}")
    elif isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            out.append(f"{path}: list length {len(a)} -> {len(b)}")
        for index, (x, y) in enumerate(zip(a, b, strict=False)):
            out += diff(x, y, f"{path}[{index}]")
    elif a != b:
        out.append(f"{path}: {json.dumps(a, default=str)[:140]} -> {json.dumps(b, default=str)[:140]}")
    return out


def without_ids(state: Any, names: dict[str, str] | None = None) -> Any:
    """Ids replaced by a name (or <id>) and every list sorted again: two stand-in sheets, whose ids are
    random, can then be compared, and no comparison can pass or fail by the luck of an id."""
    names = names or {}
    text = _UUID.sub(lambda match: names.get(match.group(0), "<id>"), json.dumps(state, sort_keys=True, default=str))

    def order(node: Any) -> Any:
        if isinstance(node, dict):
            return {key: order(value) for key, value in node.items()}
        if isinstance(node, list):
            return sorted((order(value) for value in node), key=lambda value: json.dumps(value, sort_keys=True))
        return node

    return order(json.loads(text))


def names_of(ids: dict[str, Any]) -> dict[str, str]:
    out: dict[str, str] = {}
    for key, value in ids.items():
        if isinstance(value, dict):
            out.update({inner: f"<{key}.{name}>" for name, inner in value.items()})
        else:
            out[value] = f"<{key}>"
    return out


def all_views(live: Any, months: list[str] | tuple[str, ...]) -> dict[str, Any]:
    """Every screen the app can ask the sheet's server for, and every report."""
    out: dict[str, Any] = {}
    for action in FLAT_VIEWS:
        out[action] = live.get(action=action)
    for action in MONTH_VIEWS:
        for month in months:
            out[f"{action}:{month}"] = live.get(action=action, month=month)
    for key in REPORT_KEYS:
        first = live.get(action="view_report", report_key=key)
        out[f"view_report:{key}"] = first
        for period in (first.get("data") or {}).get("periods", []):
            out[f"view_report:{key}:{period}"] = live.get(action="view_report", report_key=key, period=period)
    return out


def build_book(live: Any, seed: int = 7, count: int = 140, end: datetime = datetime(2026, 10, 19, 20, 0)) -> dict[str, Any]:
    """A book from 2 June to `end`: every kind of account, two currencies, a part-owned account, an
    investment with valuations, transactions of every category (many on the edges of months), deletes,
    edits, merged payees, recurring items with confirmations, and targets. Returns the ids by name."""
    rnd = random.Random(seed)
    ids = dict(live.ids)

    def account(**fields: Any) -> str:
        base = dict(action="create_account", institution="", subtype_key="current", currency_code="GBP", ownership_percent="100", tracking_from="2026-06-01", opening_balance="0")
        base.update(fields)
        return ok(live.post(**base), "create_account")["id"]

    ids["isa"] = account(name="Index ISA", subtype_key="stocks-shares", opening_balance="5000")
    ids["loan"] = account(name="Car Loan", subtype_key="personal-loan", opening_balance="-8000", terms={"interest_rate": "6.9", "original_principal": "10000", "term_months": "48"})
    ids["cash_inr"] = account(name="Rupee Cash", subtype_key="cash", currency_code="INR", opening_balance="12000.50")
    ids["joint"] = account(name="Joint Current", ownership_percent="50", opening_balance="800")
    ok(live.post(action="create_valuation", account_id=ids["isa"], valued_on="2026-07-31", value="5400", note=""), "valuation")
    ok(live.post(action="create_valuation", account_id=ids["isa"], valued_on="2026-09-30", value="5900.55", note=""), "valuation")

    form = ok(live.get(action="get_options"), "get_options")["add_form"]
    currency = {entry["id"]: entry["currency_code"] for entry in form["accounts"]}
    chips = [chip["beneficiary_key"] for chip in form["who_for"]["chips"]]
    start = datetime(2026, 6, 2, 8, 0)
    span = int((end - start).total_seconds() // 60)
    made: list[tuple[str, dict[str, Any]]] = []
    for n in range(count):
        category = rnd.choice(form["categories"])
        body: dict[str, Any] = {"action": "create_transaction", "subcategory_key": category["subcategory_key"]}
        when = start + timedelta(minutes=rnd.randrange(span))
        if n % 9 == 0:
            month = rnd.choice([6, 7, 8, 9])
            when = rnd.choice([datetime(2026, month, 1, 0, 0), datetime(2026, month + 1, 1, 0, 0) - timedelta(minutes=1), datetime(2026, month + 1, 1, 0, 0)])
        body["occurred_at"] = when.strftime("%Y-%m-%dT%H:%M")
        amount = rnd.choice(["0.01", "0.10", "9.99", "33.33", "100", "1234.56", "19.95", "250.5", "7", "66.67"]) if rnd.random() < 0.5 else f"{rnd.randrange(1, 300000) / 100:.2f}"
        source, target = category.get("from"), category.get("to")
        if (source and not source["account_ids"]) or (target and not target["account_ids"]):
            continue
        if source:
            body["from_account_id"], body["from_amount"] = rnd.choice(source["account_ids"]), amount
        if target:
            choices = [entry for entry in target["account_ids"] if entry != body.get("from_account_id")]
            if not choices:
                continue
            body["to_account_id"], body["to_amount"] = rnd.choice(choices), amount
        if source and target and currency[body["from_account_id"]] != currency[body["to_account_id"]]:
            factor = 117.3 if currency[body["from_account_id"]] == "GBP" else 1 / 117.3
            body["to_amount"] = f"{max(float(amount) * factor, 0.01):.2f}"
        if category["kind_key"] in ("spending", "income") and rnd.random() < 0.7:
            body["payee_name"] = rnd.choice(PAYEES)
        if category.get("who_for") and rnd.random() < 0.6:
            body["beneficiaries"] = rnd.sample(chips, rnd.randrange(1, len(chips) + 1))
        if rnd.random() < 0.4:
            body["description"] = rnd.choice(["weekly shop", "50%", "10:30", "  spaced  ", "\u00a320 back", "x" * 200, "-minus", "na\u00efve \U0001f600", "1e5"])
        answer = live.post(**body)
        if answer.get("ok") is True:
            made.append((answer["data"]["id"], body))

    def stamp(row_id: str) -> str:
        return ok(live.get(action="get_transaction", id=row_id), "get_transaction")["updated_at"]

    deleted = rnd.sample(made, max(1, len(made) // 9))
    for row_id, _ in deleted:
        ok(live.post(action="delete_transaction", id=row_id, expected_updated_at=stamp(row_id)), "delete")
    alive = [entry for entry in made if entry not in deleted]
    for row_id, body in rnd.sample(alive, len(alive) // 8):
        changed = {key: value for key, value in body.items() if key != "action"}
        if "from_amount" in changed and "to_amount" not in changed:
            changed["from_amount"] = "41.07"
        elif "to_amount" in changed and "from_amount" not in changed:
            changed["to_amount"] = "41.07"
        else:
            changed["description"] = "edited"
        live.post(action="update_transaction", id=row_id, expected_updated_at=stamp(row_id), **changed)
    payees = {row["name"]: row for row in live.tabs()["payees"] if row["deleted_at"] in ("", None)}
    for merged, into in (("Tesco Metro", "Tesco"), ("Corner Shop Express", "Corner Shop")):
        if merged in payees and into in payees:
            ok(live.post(action="merge_payee", from_id=payees[merged]["id"], into_id=payees[into]["id"], expected_updated_at=payees[merged]["updated_at"]), "merge")

    recurring = {
        "Salary": dict(subcategory_key="monthly-pay", to_account_id=ids["bank"], amount="2100.10", frequency="monthly", day_of_month="1", start_on="2026-06-01", payee_name="Acme Works"),
        "Rent": dict(subcategory_key="rent", from_account_id=ids["bank"], amount="950", frequency="monthly", day_of_month="3", start_on="2026-06-01", payee_name="Landlord Ltd"),
        "Loan": dict(
            subcategory_key="debt-repayment",
            from_account_id=ids["bank"],
            to_account_id=ids["loan"],
            amount="210.55",
            frequency="monthly",
            day_of_month="15",
            start_on="2026-06-01",
            end_on="2028-06-01",
        ),
    }
    made_recurring = {name: ok(live.post(action="create_recurring", name=name, **fields), name)["id"] for name, fields in recurring.items()}
    ids["recurring"] = made_recurring
    for month in range(6, end.month + 1):
        rent = dict(recurring_id=made_recurring["Rent"], subcategory_key="rent", from_account_id=ids["bank"], from_amount="950", payee_name="Landlord Ltd")
        loan = dict(recurring_id=made_recurring["Loan"], subcategory_key="debt-repayment", from_account_id=ids["bank"], from_amount="210.55", to_account_id=ids["loan"], to_amount="210.55")
        interest = dict(subcategory_key="interest-charged", from_account_id=ids["loan"], from_amount=f"{40 + month}.{month - 5}7", description="loan interest")
        for day, body in ((3, rent), (15, loan), (28, interest)):
            if datetime(2026, month, day, 9, 0) <= end:
                ok(live.post(action="create_transaction", occurred_at=f"2026-{month:02d}-{day:02d}T09:00", **body), f"month {month} day {day}")
    for key, amount, month in (("groceries", "300", "2026-06"), ("eating-out", "120.50", "2026-07"), ("groceries", "350", "2026-09"), ("rent", "950", "2026-06")):
        ok(live.post(action="set_budget", subcategory_key=key, amount=amount, month=month), "budget")

    # Debts things are bought on, and paying them off every month: a card, a card in rupees and buy now
    # pay later. What is bought is spending; paying it off is counted nowhere a second time. (Made last,
    # so that the random part of the book above is what it always was.)
    ids["later"] = account(name="Pay Later", subtype_key="bnpl")
    ids["card_inr"] = account(name="Rupee Card", subtype_key="credit-card", currency_code="INR", terms={"credit_limit": "200000"})
    ids["recurring"]["Card"] = ok(
        live.post(
            action="create_recurring",
            name="Card",
            subcategory_key="debt-repayment",
            from_account_id=ids["bank"],
            to_account_id=ids["card"],
            amount="75.25",
            frequency="monthly",
            day_of_month="20",
            start_on="2026-06-01",
        ),
        "Card",
    )["id"]
    for month in range(6, end.month + 1):
        entries = (
            (5, dict(subcategory_key="clothing", from_account_id=ids["later"], from_amount=f"{30 + month}.99")),
            (6, dict(subcategory_key="groceries", from_account_id=ids["card_inr"], from_amount=f"{2000 + month}.45")),
            (20, dict(recurring_id=ids["recurring"]["Card"], subcategory_key="debt-repayment", from_account_id=ids["bank"], from_amount="75.25", to_account_id=ids["card"], to_amount="75.25")),
            (21, dict(subcategory_key="debt-repayment", from_account_id=ids["bank"], from_amount=f"{30 + month}.99", to_account_id=ids["later"], to_amount=f"{30 + month}.99")),
            (22, dict(subcategory_key="debt-repayment", from_account_id=ids["bank"], from_amount=f"{17 + month}.07", to_account_id=ids["card_inr"], to_amount=f"{2000 + month}.45")),
            (23, dict(subcategory_key="debt-repayment", from_account_id=ids["cash_inr"], from_amount="1150.50", to_account_id=ids["card"], to_amount="10")),
        )
        for day, body in entries:
            if datetime(2026, month, day, 9, 0) <= end:
                ok(live.post(action="create_transaction", occurred_at=f"2026-{month:02d}-{day:02d}T09:00", **body), f"month {month} day {day}")
    # A payee added on the Payees screen and never used: it is in no transaction, total or report, and
    # is still copied, shown and restored like any other.
    ids["unused_payee"] = ok(live.post(action="create_payee", name="Kept For Later", payee_type_key="merchant", channel="in-person", area="Leeds"), "create_payee")["id"]
    return ids
