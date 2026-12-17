import pytest

from schoolfactors.analysis.campuses import address_key, check_complete, shared_campuses


def test_address_key_ignores_directions_and_street_types():
    assert address_key("24300 S WESTERN AVE", "90710") == address_key(
        "24300 Western Avenue", "90710-1742"
    )
    assert address_key("322 Lucas Ave", "90017") != address_key("309 Lucas Ave", "90017")
    assert address_key(None, None) is None


def test_schools_sharing_an_address_must_be_listed_together():
    here = {("1309", "WILTON", "90028")}
    check_complete({"a": here, "b": here}, {"a": "Bernstein", "b": "Bernstein"})
    with pytest.raises(ValueError, match="share an address"):
        check_complete({"a": here, "b": here}, {"a": "Bernstein"})


def test_every_listed_campus_has_at_least_two_schools():
    names = list(shared_campuses().values())
    assert all(names.count(n) > 1 for n in names)
