import pytest

from schoolfactors.analysis.central_costs import PARTS, allocate, part_sizes

SIZES = {"admin": 4.0, "support": 2.0, "buildings": 2.0, "busing": 1.0, "sped_busing": 0.5,
         "sped_support": 0.5}


def test_allocation_keeps_the_total_and_follows_the_drivers():
    schools = {
        "full": {"students": 1000, "seats": 1000, "magnet": 0, "sped": 10},
        "half_empty": {"students": 500, "seats": 1000, "magnet": 500, "sped": 10},
    }
    out = allocate(schools, SIZES, 1e6)
    assert sum(sum(v.values()) for v in out.values()) == pytest.approx(1e6)
    assert out["full"]["buildings"] == out["half_empty"]["buildings"]
    assert out["full"]["admin"] == pytest.approx(2 * out["half_empty"]["admin"])
    assert out["full"]["busing"] == 0


def test_money_already_in_school_budgets_is_not_counted_again():
    gl = {("7200", False): 5.0, ("2100", False): 9.0, ("2100", True): 3.0, ("8100", False): 10.0,
          ("3600", True): 1.0, ("3600", False): 2.0, ("1000", False): 99.0}
    held = {"custodians": 4.0, "coordinators": 3.0, "sped_coordinators": 1.0}
    sizes = part_sizes(gl, held)
    assert set(sizes) == set(PARTS)
    assert (sizes["buildings"], sizes["support"], sizes["sped_support"]) == (6.0, 6.0, 2.0)
    assert sum(sizes.values()) == 22.0
