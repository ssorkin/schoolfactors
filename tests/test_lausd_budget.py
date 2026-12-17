"""LAUSD School Budget Summary parsing and the checks that guard it."""

from __future__ import annotations

import json

import pytest

from schoolfactors.ingest.lausd_budget import FUNDS, number, page_ties, parse_budget_page
from schoolfactors.paths import REPO_ROOT


def _line(label: str, cells: list[tuple[str, str]]) -> str:
    return f"  {label}   " + "  ".join(f"{fte}  {usd}" for fte, usd in cells)


def _page(teacher_total: str = "$1,500") -> str:
    blank = [("-", "-")] * 5
    return "\n".join(
        [
            "  1234501    Example Elementary    Elementary    Regular    North    400    1 - HIGH",
            _line("Teacher & Instructional Coach", [("10.0", "$1,000"), ("5.0", "$500"), *blank,
                                                    ("15.0", teacher_total)]),
            _line("Clerical", [("2.0", "$200"), ("-", "-"), *blank, ("2.0", "$200")]),
            _line("Total", [("12.0", "$1,200"), ("5.0", "$500"), *blank, ("17.0", "$1,700")]),
        ]
    )


def test_number_reads_zero_and_negatives():
    assert (number("-"), number("$1,234"), number("($50)"), number("1.5")) == (0, 1234, -50, 1.5)


def test_page_parses_and_ties():
    head, rows = parse_budget_page(_page())
    assert (head["cost_center"], head["ecast"]) == ("1234501", 400)
    assert len(rows) == 3 * len(FUNDS)
    assert page_ties(rows)


def test_page_that_does_not_add_up_is_flagged():
    _, rows = parse_budget_page(_page(teacher_total="$1,900"))
    assert not page_ties(rows)


def test_page_without_a_total_is_flagged():
    _, rows = parse_budget_page("\n".join(_page().splitlines()[:-1]))
    assert not page_ties(rows)


def test_unknown_line_stops_the_parse():
    with pytest.raises(ValueError, match="unrecognized"):
        parse_budget_page(_page().replace("Clerical", "Mystery"))


def test_export_keeps_the_official_baseline():
    path = REPO_ROOT / "site/static/data/lausd/budget.json"
    if not path.exists():
        pytest.skip("run `sf export` first")
    u = json.loads(path.read_text())["baseline"]["unrestricted"]
    assert u["unassigned"] == pytest.approx([843.060, 717.920, -145.963], abs=0.001)
