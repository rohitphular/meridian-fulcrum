import json

from reports.history import history_pages


def _lines(count: int) -> dict:
    return {(f"20{20 + n // 120:02d}-{n % 12 + 1:02d}", "spent", "groceries", f"account-{n % 3}", f"payee-{n}", "" if n % 2 else "project-1", "me"): [n + 1, 1] for n in range(count)}


def _read(pages: list) -> dict:
    """The lines as the sheet reads them (historyLines_): each place back to its name."""
    found = {}
    for names, rows in pages:
        for month, *places, pence, count in rows:
            key = (month, *("" if place == -1 else names[place] for place in places))
            assert key not in found
            found[key] = [pence, count]
    return found


def test_every_line_is_on_one_page_with_the_names_it_needs_and_every_page_fits():
    lines = _lines(2000)
    pages = history_pages(lines, 9000)
    assert len(pages) > 3 and _read(pages) == lines
    assert all(len(json.dumps({"names": names, "rows": rows}, separators=(",", ":"))) <= 9200 for names, rows in pages)
    assert all(len(set(names)) == len(names) for names, _ in pages)


def test_no_lines_are_one_empty_page_and_a_line_with_nothing_but_a_month_and_a_flow_reads_back():
    assert history_pages({}, 9000) == [([], [])]
    bare = {("2026-07", "income", "salary", "bank", "", "", ""): [-5, 1]}
    assert history_pages(bare, 10) == [(["income", "salary", "bank"], [["2026-07", 0, 1, 2, -1, -1, -1, -5, 1]])]
