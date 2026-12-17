import pytest

from schoolfactors.analysis.sped_norm import average_size, teachers

SIZES = {"day": {"AUT": [6, 9], "SLD": [9, 12]}, "preschool": [8, 10], "resource": 28}


def test_average_size_divides_totals_instead_of_averaging_sizes():
    assert average_size({"AUT": 60, "SLD": 90}, SIZES["day"], 0) == pytest.approx(150 / 20)


def test_range_runs_from_full_classes_to_classes_rounded_up_by_school():
    schools = [
        {"day": (7, 0, 0), "pre": 4, "regular": 60, "apart": 5},
        {"day": (0, 11, 0), "pre": 0, "regular": 60, "apart": 5},
    ]
    out = teachers(schools, {"AUT": 1}, 0.1, SIZES)
    assert out["teachers"]["day"] == [2, 4]  # 18/9; then 7/6 and 11/6 rounded up
    assert out["teachers"]["preschool"] == [0, 1]
    # 18 special day students, 10 of them apart by the state's count: 8 leave the 120.
    assert out["students"]["resource"] == round((120 - 8) * 0.9)
    assert out["total"][0] < out["total"][1]
