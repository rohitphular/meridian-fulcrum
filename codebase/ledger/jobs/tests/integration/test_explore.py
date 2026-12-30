"""Explore (0.64) before and after two months leave the sheet: whatever it is grouped by or narrowed to, the
rows and the figures are the same once the job has carried June and July away and sent them back added up.
Nothing here reaches the internet, the real sheet or the real backend.
"""

from __future__ import annotations

from decimal import Decimal

from tests.integration.test_all_time import _two_prunes
from tests.integration.test_project_page import OCTOBER, _ok, _seed_flat
from tests.integration.test_window import NOVEMBER

GROUPINGS = ("group", "sub", "payee", "person", "project", "type", "account", "month")


def _asked(live, **asked: str) -> dict:
    page = _ok(live.get(action="view_explore", **asked))
    return {key: page[key] for key in ("sub", "figures", "how", "note", "list", "filters", "narrow")}


def _everything(live, flat: str) -> dict:
    questions = [{"span": "all", "by": by, "measure": measure} for by in GROUPINGS for measure in ("spending", "in", "out", "cost")]
    questions += [{"span": "all", "by": by, "project": flat} for by in GROUPINGS]
    questions += [
        {"span": "all", "by": "group", "person": "reena"},
        {"span": "12m", "by": "sub"},
        {"span": "3m", "by": "sub"},
        {"span": "all", "by": "sub", "month": "2026-06"},
        {"span": "2026-05-01_2026-06-30", "by": "sub"},
        {"span": "2026-06-01_2026-09-12", "by": "group"},
    ]
    return {str(question): _asked(live, **question) for question in questions}


def test_every_question_has_the_same_answer_before_and_after_its_months_leave_the_sheet(live, connect, query):
    flat, _ = _seed_flat(live)
    # The same day before and after, so that nothing but the prunes can change what it says.
    live.clock(NOVEMBER)
    before = _everything(live, flat)
    for question, page in before.items():
        total = next(entry["amount"] for entry in page["figures"] if entry["key"] == "total")
        assert sum(Decimal(row["amount"]) for row in page["list"]["rows"]) == Decimal(total), question
        assert page["note"] == "", question
    live.clock(OCTOBER)
    _two_prunes(live, connect)
    assert not [row for row in live.tabs()["transactions"] if str(row["occurred_at"]) < "2026-08"]
    after = _everything(live, flat)
    for question, page in before.items():
        assert after[question] == page, question
