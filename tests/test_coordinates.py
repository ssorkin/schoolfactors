import yaml

from schoolfactors.analysis.coordinates import CURATED, corrected_points


def test_corrections_are_cited_and_in_california():
    entries = yaml.safe_load(CURATED.read_text())
    assert len({e["cds"] for e in entries}) == len(entries)
    for e in entries:
        assert len(e["cds"]) == 14 and e["source"].startswith("https://") and e["note"]
    for lat, lng in corrected_points().values():
        assert 32 < lat < 42.1 and -124.5 < lng < -114


def test_twentieth_street_is_not_in_pasadena():
    lat, _ = corrected_points()["19647336019582"]
    assert lat < 34.03
