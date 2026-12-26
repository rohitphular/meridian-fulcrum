"""A repayment to a card is counted once (version 0.24): the mirror of tests/count-once-backend.cjs.

What is bought on a card is spending on the day it is bought, so paying the card off is not debt repaid
and is not taken off what is left over. Which debts are cards is read from the lookups: a liability
subtype in an account group that a spending category, other than the cost of a debt itself, may be
paid from."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal

from views.figures import Book, month_figures
from views.screens import home_view

GBP, INR = 68.42, 7868.30  # grams of gold; one pound is 115 rupees
NOTE = " paid to credit card accounts is not counted here: what was bought on them is already in Spending."
NOTE_BOTH = " paid to credit card and buy now pay later accounts is not counted here: what was bought on them is already in Spending."
# Each subtype's label, in list order, as the seed has them.
_LABELS = {"current": "Current", "savings": "Savings", "credit-card": "Credit Card", "personal-loan": "Personal Loan", "mortgage": "Mortgage", "bnpl": "Buy Now Pay Later"}

_SUBTYPES = {"current": "cash-bank", "savings": "cash-bank", "credit-card": "liability", "bnpl": "liability", "personal-loan": "liability", "mortgage": "liability"}
_SCOPES = {
    "bank": ["current", "savings"],
    "payment": ["current", "savings", "credit-card", "bnpl"],
    "liability": ["credit-card", "personal-loan", "mortgage", "bnpl"],
    "bank-or-liability": ["current", "savings", "credit-card", "personal-loan", "mortgage", "bnpl"],
}
_ACCOUNTS = {
    "bank": ("current", "GBP"),
    "rupees": ("savings", "INR"),
    "card": ("credit-card", "GBP"),
    "later": ("bnpl", "GBP"),
    "icici": ("credit-card", "INR"),
    "loan": ("personal-loan", "GBP"),
    "home": ("mortgage", "GBP"),
}


def _category(kind: str, category: str, key: str, source: str, necessity: str = "") -> dict:
    return {
        "kind_key": kind,
        "kind_value": kind.title(),
        "category_key": category,
        "category_value": category.title(),
        "subcategory_key": key,
        "from_scope_key": source,
        "necessity": necessity,
        "icon": "",
    }


def _book(display: str = "GBP", scopes: dict[str, list[str]] | None = None) -> Book:
    categories = [
        _category("income", "salary", "monthly-pay", ""),
        _category("spending", "food", "groceries", "payment", "essential"),
        _category("spending", "shopping", "clothing", "payment", "discretionary"),
        # Interest and fees can be added to any debt: that is not buying something with it.
        _category("spending", "cost-of-debt", "interest-charged", "bank-or-liability", "essential"),
        _category("transfer", "debt", "debt-repayment", "bank"),
    ]
    return Book(
        display=display,
        today=date(2026, 12, 21),
        symbols={"GBP": "\u00a3", "INR": "\u20b9"},
        categories={row["subcategory_key"]: row for row in categories},
        subtype_types=dict(_SUBTYPES),
        subtype_labels=dict(_LABELS),
        scopes=_SCOPES if scopes is None else scopes,
        accounts=[{"id": name, "name": name, "subtype_key": subtype, "currency_code": code, "ownership_percent": 100, "is_active": True} for name, (subtype, code) in _ACCOUNTS.items()],
        rates={"GBP": [(date(2026, 11, 1), GBP)], "INR": [(date(2026, 11, 1), INR)]},
    )


def _add(book: Book, key: str, day: int, source: str | None = None, amount: str | None = None, target: str | None = None, to_amount: str | None = None) -> None:
    at = datetime(2026, 11, day, 12, 0)
    book.transactions.append(
        {
            "id": str(len(book.transactions)),
            "occurred_at": at,
            "at": at.isoformat(timespec="seconds"),
            "subcategory_key": key,
            "from_account_id": source,
            "from_amount": None if source is None else Decimal(amount),
            "to_account_id": target,
            "to_amount": None if target is None else Decimal(to_amount if to_amount is not None else amount),
        }
    )


def _pay(book: Book, amount: str = "3000") -> None:
    _add(book, "monthly-pay", 1, target="bank", to_amount=amount)


def _repay(book: Book, source: str, target: str, amount: str, day: int, to_amount: str | None = None) -> None:
    _add(book, "debt-repayment", day, source, amount, target, to_amount)


def _tiles(home: dict) -> dict[str, str]:
    return {tile["key"]: tile["amount"] for tile in home["tiles"]}


def _adds_up(home: dict) -> None:
    tiles = _tiles(home)
    assert Decimal(home["left_over"]["amount"]) == Decimal(tiles["income"]) - Decimal(tiles["spending"]) - Decimal(tiles["debt"]) - Decimal(tiles["invest"])


def _first_case(display: str) -> dict:
    book = _book(display)
    _pay(book)
    _add(book, "groceries", 3, "card", "100")
    _repay(book, "bank", "card", "100", 20)
    _repay(book, "bank", "loan", "50", 21)
    return home_view(book, "2026-11")


def test_a_card_spend_a_card_repayment_and_a_loan_repayment():
    home = _first_case("GBP")
    assert _tiles(home) == {"income": "3000.00", "spending": "100.00", "debt": "50.00", "invest": "0.00"}
    assert (home["left_over"]["amount"], home["left_over"]["text"]) == ("2850.00", "\u00a32,850")
    _adds_up(home)
    assert home["cards_paid"] == {"amount": "100.00", "text": "\u00a3100", "show": True, "note": "\u00a3100" + NOTE}
    assert [(part["key"], part["amount"]) for part in home["bar"]["parts"]] == [("spending", "100.00"), ("debt", "50.00"), ("invest", "0.00"), ("left", "2850.00")]
    assert [(row["label"], row["amount"]) for row in home["where"]["rows"]] == [("Food", "100.00"), ("Debt repaid", "50.00")]
    assert home["count"] == 4


def test_the_same_month_in_rupees():
    home = _first_case("INR")
    assert _tiles(home) == {"income": "345000.00", "spending": "11500.00", "debt": "5750.00", "invest": "0.00"}
    assert home["left_over"]["amount"] == "327750.00"
    _adds_up(home)
    assert home["cards_paid"] == {"amount": "11500.00", "text": "\u20b911,500", "show": True, "note": "\u20b911,500" + NOTE}


def test_buy_now_pay_later_is_a_card_a_loan_and_a_mortgage_are_not():
    book = _book()
    _pay(book)
    _repay(book, "bank", "loan", "50", 5)
    _repay(book, "bank", "home", "700", 6)
    home = home_view(book, "2026-11")
    assert (_tiles(home)["debt"], home["left_over"]["amount"]) == ("750.00", "2250.00")
    assert home["cards_paid"] == {"amount": "0.00", "text": "\u00a30", "show": False, "note": ""}
    _add(book, "clothing", 7, "later", "40")
    _repay(book, "bank", "later", "40", 8)
    _repay(book, "bank", "card", "60.50", 9)
    home = home_view(book, "2026-11")
    assert (_tiles(home)["spending"], _tiles(home)["debt"], home["left_over"]["amount"]) == ("40.00", "750.00", "2210.00")
    _adds_up(home)
    assert (home["cards_paid"]["amount"], home["cards_paid"]["note"]) == ("100.50", "\u00a3101" + NOTE_BOTH)


def test_a_card_in_another_currency_and_a_card_paid_from_another_currency():
    book = _book()
    _pay(book)
    _add(book, "groceries", 3, "icici", "2300")
    _repay(book, "bank", "icici", "20", 10, "2300")
    _repay(book, "rupees", "card", "11500", 11, "100")
    _repay(book, "rupees", "loan", "5750", 12, "50")
    home = home_view(book, "2026-11")
    assert (_tiles(home)["spending"], _tiles(home)["debt"], home["left_over"]["amount"]) == ("20.00", "50.00", "2930.00")
    _adds_up(home)
    assert (home["cards_paid"]["amount"], home["cards_paid"]["note"]) == ("120.00", "\u00a3120" + NOTE)


def test_which_debts_are_cards_comes_from_the_lookups():
    assert _book().spendable_debts() == {"credit-card", "bnpl"}
    # The sheet stops letting a credit card pay for spending, and lets a personal loan.
    changed = {**_SCOPES, "payment": ["current", "savings", "personal-loan", "bnpl"]}
    book = _book(scopes=changed)
    assert book.spendable_debts() == {"personal-loan", "bnpl"}
    _pay(book)
    _repay(book, "bank", "card", "100", 5)
    _repay(book, "bank", "loan", "50", 6)
    figures = month_figures(book, "2026-11")
    assert (figures["repaid"], figures["cards"], figures["left"]) == (100.0, 50.0, 2900.0)
    # No groups at all (a book read before they were copied): every repayment is debt repaid, as it was.
    assert _book(scopes={}).spendable_debts() == set()


def test_a_repayment_to_an_account_that_is_not_there_is_debt_repaid_as_before():
    book = _book()
    _pay(book)
    _repay(book, "bank", "gone", "30", 5)
    figures = month_figures(book, "2026-11")
    assert (figures["repaid"], figures["cards"]) == (30.0, 0.0)


def test_the_sentence_names_the_kinds_of_account_that_were_paid_by_their_labels_in_list_order():
    # Only buy now pay later was paid: the sentence does not say "cards".
    book = _book()
    _pay(book)
    _repay(book, "bank", "later", "40", 8)
    assert home_view(book, "2026-11")["cards_paid"]["note"] == "\u00a340 paid to buy now pay later accounts is not counted here: what was bought on them is already in Spending."
    # The words are the labels the sheet holds, whatever the keys are, in the order of the list.
    assert book.subtype_words({"bnpl", "credit-card"}) == "credit card and buy now pay later accounts"
    assert book.subtype_words({"bnpl", "credit-card", "personal-loan"}) == "credit card, personal loan and buy now pay later accounts"
    book.subtype_labels = {"bnpl": "Pay in 3", "credit-card": "Store card"}
    assert book.subtype_words({"bnpl", "credit-card"}) == "pay in 3 and store card accounts"
    assert home_view(book, "2026-11")["cards_paid"]["note"].startswith("\u00a340 paid to pay in 3 accounts is not counted here")
    # A subtype with no label reads by its key; none at all is no words.
    assert (book.subtype_words({"mystery"}), book.subtype_words(set())) == ("mystery accounts", "")


# ── 0.38: interest added to a loan is counted once (the mirror of tests/decisions-backend.cjs) ──

COST = " of the repayments paid interest and fees that were added to the debt. That is already in Spending, so it is not in Debt repaid as well."


def test_interest_added_to_a_loan_and_a_repayment_to_it():
    book = _book()
    _pay(book)
    _add(book, "interest-charged", 5, "loan", "100")
    _repay(book, "bank", "loan", "500", 20)
    home = home_view(book, "2026-11")
    assert _tiles(home) == {"income": "3000.00", "spending": "100.00", "debt": "400.00", "invest": "0.00"}
    # Only 500 left the bank.
    assert (home["left_over"]["amount"], home["left_over"]["text"]) == ("2500.00", "\u00a32,500")
    _adds_up(home)
    assert home["cost_repaid"] == {"amount": "100.00", "text": "\u00a3100", "show": True, "note": "\u00a3100" + COST}
    figures = month_figures(book, "2026-11")
    assert (figures["repaid"], figures["cost_repaid"], figures["left"]) == (400.0, 100.0, 2500.0)


def test_the_sentence_about_interest_repaid_is_a_line_of_how_as_view_home_sends_it():
    """Review round 5: Home draws it behind the disclosure under the tiles (home-core.gs `how`)."""
    book = _book()
    _pay(book)
    _add(book, "interest-charged", 5, "loan", "100")
    _repay(book, "bank", "loan", "500", 20)
    home = home_view(book, "2026-11")
    assert home["how"] == {"label": "How this is worked out", "lines": ["\u00a3100" + COST]}
    assert home["how"]["lines"] == [home["cost_repaid"]["note"]]
    # Nothing repaid interest: no line, and so no disclosure.
    plain = _book()
    _pay(plain)
    assert home_view(plain, "2026-11")["how"] == {"label": "How this is worked out", "lines": []}


def test_interest_paid_from_the_bank_changes_nothing():
    book = _book()
    _pay(book)
    _add(book, "interest-charged", 5, "bank", "100")
    _repay(book, "bank", "loan", "500", 20)
    home = home_view(book, "2026-11")
    assert _tiles(home) == {"income": "3000.00", "spending": "100.00", "debt": "500.00", "invest": "0.00"}
    assert home["cost_repaid"] == {"amount": "0.00", "text": "\u00a30", "show": False, "note": ""}


def test_debt_by_debt_never_more_than_was_repaid_and_a_card_is_unchanged():
    book = _book()
    _pay(book)
    _add(book, "interest-charged", 5, "loan", "115")
    _repay(book, "bank", "loan", "60", 20)
    _repay(book, "bank", "home", "700", 21)
    # Interest added to a card: its repayment is in no figure, so nothing is taken off anything.
    _add(book, "interest-charged", 6, "card", "25")
    _repay(book, "bank", "card", "200", 22)
    figures = month_figures(book, "2026-11")
    assert (figures["spending"], figures["repaid"], figures["cost_repaid"], figures["cards"], figures["left"]) == (140.0, 700.0, 60.0, 200.0, 2160.0)


def test_gold_keeps_two_places_in_a_total():
    book = _book()
    book.symbols["XAU"] = "g"
    assert (book.money(0.44, "XAU", 0), book.money(43.85, "XAU", 0), book.money(30, "GBP", 0)) == ("0.44\u00a0g", "43.85\u00a0g", "\u00a330")


def test_whole_pound_figures_that_are_one_apart_come_with_the_sum_to_the_penny():
    """The mirror of homeRounding_ (api/home-core.gs, 0.49): £100 less £51 is not the £50 the screen says is left over."""
    book = _book()
    _pay(book, "100.40")
    _add(book, "groceries", 3, "bank", "50.50")
    home = home_view(book, "2026-11")
    assert (_tiles(home)["income"], _tiles(home)["spending"], home["left_over"]["text"]) == ("100.40", "50.50", "\u00a350")
    assert home["rounding"] == {
        "show": True,
        "note": "Each figure above is rounded on its own, so together they can be one away from Left over. "
        "To the penny: \u00a3100.40 \u2212 \u00a350.50 \u2212 \u00a30.00 \u2212 \u00a30.00 = \u00a349.90.",
    }


def test_whole_pound_figures_that_add_up_come_with_nothing():
    assert _first_case("GBP")["rounding"] == {"show": False, "note": ""}


def test_home_of_a_book_with_no_account_offers_the_account_first():
    """As the app's own view_home since 0.52: a transaction needs an account to be recorded in."""
    book = _book()
    bar = home_view(book, "2026-11")["bar"]
    assert (bar["add_label"], bar["add_section"]) == ("New transaction", "add")
    assert bar["empty_text"].startswith("Nothing recorded in November 2026 yet.")
    book.accounts = []
    bar = home_view(book, "2026-11")["bar"]
    assert (bar["add_label"], bar["add_section"]) == ("New account", "accounts")
    assert bar["empty_text"] == "There is no account yet. Add your first account, then record what comes in and goes out."
