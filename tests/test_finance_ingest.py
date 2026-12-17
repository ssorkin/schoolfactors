"""SACS and J-90 readers: archives are data, totals tie, years are what the name says."""

from __future__ import annotations

import zipfile

import polars as pl
import pytest

from schoolfactors.acquire.sacs import fiscal_year
from schoolfactors.ingest import j90, sacs


def _gl(rows):
    return pl.DataFrame(rows, schema=["county", "fund", "object", "value"], orient="row")


def test_fiscal_year_from_both_naming_styles():
    assert fiscal_year("sacs2425.exe") == 2025
    assert fiscal_year("https://x/sacs2425-v2.exe") == 2025
    assert fiscal_year("j901112.exe") == 2012
    assert fiscal_year("sacsreadme.asp") is None


def test_county_gaps_finds_missing_and_changed_totals():
    gl = _gl([("19", "01", "8011", 100.0), ("19", "01", "8011", 50.0), ("19", "01", "1100", 5.0)])
    assert sacs.county_gaps(
        gl, _gl([("19", "01", "8011", 150.4), ("19", "01", "1100", 5.0)])
    ).is_empty()
    gaps = sacs.county_gaps(gl, _gl([("19", "01", "8011", 900.0), ("30", "01", "1100", 7.0)]))
    assert len(gaps) == 3


def test_unpack_ignores_member_paths_and_wants_one_database(tmp_path):
    archive = tmp_path / "sacs2425.exe"
    with zipfile.ZipFile(archive, "w") as z:
        z.writestr("../../evil.mdb", b"db")
        z.writestr("readme.docx", b"doc")
    work = tmp_path / "work"
    work.mkdir()
    assert sacs.unpack(archive, work) == work / "data.mdb"
    assert [p.name for p in work.iterdir()] == ["data.mdb"]
    with zipfile.ZipFile(archive, "a") as z:
        z.writestr("second.mdb", b"db")
    with pytest.raises(ValueError, match="found 2"):
        sacs.unpack(archive, work)


def test_j90_text_years_parse(tmp_path):
    archive = tmp_path / "j901112.exe"
    head = '"CDS","TS3_COL","TS3_STEP","TS3_SALARY","TS3_FTE"\n'
    with zipfile.ZipFile(archive, "w") as z:
        z.writestr("fixdinfo.txt", '"CDS","TS1_DNAME"\n"1964733","LOS ANGELES UNIFIED  "\n')
        z.writestr("colmhdgs.txt", '"CDS","TS2_COL1"\n"1964733","BA"\n')
        z.writestr("salxstep.txt", head + '"1964733",1.00,2.00,45637.00,12.5\n')
    out = j90.read_archive(archive)
    assert out["district"]["TS1_DNAME"].to_list() == ["LOS ANGELES UNIFIED"]
    assert out["salary"]["TS3_SALARY"].to_list() == ["45637.00"]


def test_county_gaps_skips_the_statewide_total():
    gl = _gl([("19", "01", "8011", 100.0)])
    totals = _gl([("19", "01", "8011", 100.0), ("99", "01", "8011", 100.0)])
    assert sacs.county_gaps(gl, totals).is_empty()
