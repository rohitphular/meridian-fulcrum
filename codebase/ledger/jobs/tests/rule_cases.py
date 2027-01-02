"""For every rule of database/rules.py, the change to a good row that breaks it."""

from __future__ import annotations

from typing import Any

from database.rules import RULES, needs

Change = dict[str, Any]


def breaking(rule: list[Any], row: dict[str, Any]) -> Change:
    kind, column = rule[1], rule[2]
    if kind == "above":
        return {column: rule[3]}
    if kind == "above_for":
        return {column: rule[3], rule[4]: rule[5]}
    if kind == "at_least":
        return {column: rule[3] - 1}
    if kind == "at_most":
        return {column: rule[3] + 1}
    if kind == "whole":
        return {column: 2.5}
    if kind == "places":
        return {column: 33.333}
    if kind == "word":
        return {column: "no-such-word"}
    if kind == "first_day":
        return {column: "2026-12-02"}
    if kind == "not_before":
        return {column: "2026-01-01", rule[3]: "2026-02-01"}
    if kind == "after":
        return {column: "2026-02-01", rule[3]: "2026-02-01"}
    if kind == "together":
        # Whichever is filled loses its partner.
        return {column: None} if row[column] not in (None, "") else {rule[3]: None} if row[rule[3]] not in (None, "") else {column: 5}
    if kind == "some":
        return {column: None, rule[3]: None}
    if kind == "differ":
        return {column: row[column] or row[rule[3]], rule[3]: row[column] or row[rule[3]]}
    if kind == "only_for":
        return {column: None, rule[3]: rule[4][0]} if row[column] not in (None, "") else {rule[3]: rule[4][0]}
    raise AssertionError(f"no case for a rule of kind {kind}")


def cases() -> list[tuple[str, str, list[Any] | None]]:
    """(table, what is broken, the check or None for a column left empty)."""
    return [(table, column, None) for table in RULES for column in needs(table)] + [(table, rule[0], rule) for table in RULES for rule in RULES[table].get("checks", [])]
