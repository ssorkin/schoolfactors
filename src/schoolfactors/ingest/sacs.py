"""SACS unaudited actuals (CDE) → `sacs_gl` and `sacs_lea` parquet, one file per year.

Each archive is a self-extracting zip holding one Access database. It is unpacked as data
and never executed; tables are read with `mdb-export` (package `mdbtools`).

`sacs_gl` is the UserGL table: one row per LEA (or charter school) and account string.
Values are dollars. Charter schools that report through a district carry the district code
with their own `school_code`; the district itself is school code 0000000, and only those
rows may be added up as the district. UserGL_Totals repeats the same dollars by county and
is used for a tie-out here, never stored.
"""

from __future__ import annotations

import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

import polars as pl

from schoolfactors.acquire.sacs import fiscal_year, register_saved
from schoolfactors.paths import PARQUET_DIR, RAW_DIR

KEEP = {
    "Ccode": "county",
    "Dcode": "district",
    "SchoolCode": "school_code",
    "Period": "period",
    "Colcode": "column_code",
    "Fund": "fund",
    "Resource": "resource",
    "Goal": "goal",
    "Function": "function",
    "Object": "object",
    "Value": "value",
}


def export_table(mdb: Path, table: str, work: Path) -> pl.DataFrame:
    """One Access table, every column as trimmed text."""
    out = work / f"{table}.csv"
    with out.open("wb") as f:
        subprocess.run(["mdb-export", str(mdb), table], stdout=f, check=True)
    df = pl.read_csv(out, infer_schema=False)
    out.unlink()
    return df.with_columns(pl.all().str.strip_chars())


def unpack(archive: Path, work: Path) -> Path:
    """The archive's single .mdb member, written under a name of our choosing."""
    with zipfile.ZipFile(archive) as z:
        members = [m for m in z.infolist() if m.filename.lower().endswith(".mdb")]
        if len(members) != 1:
            raise ValueError(f"{archive.name}: expected one .mdb, found {len(members)}")
        dest = work / "data.mdb"
        with z.open(members[0]) as src, dest.open("wb") as f:
            shutil.copyfileobj(src, f)
    return dest


def county_gaps(gl: pl.DataFrame, totals: pl.DataFrame) -> pl.DataFrame:
    """County × fund × object sums that differ from CDE's own totals table by over $1."""
    keys = ["county", "fund", "object"]
    a = gl.group_by(keys).agg(pl.col("value").sum().alias("rows"))
    counties = totals.filter(pl.col("county") != "99")  # 99 is the statewide total
    b = counties.group_by(keys).agg(pl.col("value").sum().alias("printed"))
    return (
        a.join(b, on=keys, how="full", coalesce=True)
        .with_columns(pl.col("rows", "printed").fill_null(0))
        .filter((pl.col("rows") - pl.col("printed")).abs() > 1)
    )


def _typed(df: pl.DataFrame) -> pl.DataFrame:
    names = {k: v for k, v in KEEP.items() if k in df.columns}
    return df.select(list(names)).rename(names).with_columns(pl.col("value").cast(pl.Float64))


def ingest_year(archive: Path, year: int) -> None:
    with tempfile.TemporaryDirectory(prefix="sacs_") as tmp:
        work = Path(tmp)
        mdb = unpack(archive, work)
        raw = export_table(mdb, "UserGL", work)
        years = raw["Fiscalyear"].unique().to_list()
        if years != [str(year - 1)]:
            raise ValueError(f"{archive.name}: fiscal years {years}, expected {year - 1}")
        gl = _typed(raw)
        totals = _typed(export_table(mdb, "UserGL_Totals", work))
        leas = export_table(mdb, "LEAs", work)
    gaps = county_gaps(gl, totals)
    for name, df in (("sacs_gl", gl), ("sacs_lea", leas)):
        out = PARQUET_DIR / name / f"file={archive.stem.lower()}"
        out.mkdir(parents=True, exist_ok=True)
        df.with_columns(pl.lit(year).alias("year")).write_parquet(out / "data.parquet")
    print(f"  {archive.name}: {len(gl):,} rows, {len(leas):,} LEAs; "
          f"{len(gaps)} county totals off by over $1", flush=True)


def ingest_all() -> None:
    if not (RAW_DIR / "sacs").exists():
        return
    if shutil.which("mdb-export") is None:
        print("  skipping SACS: install mdbtools to read the Access files")
        return
    register_saved("sacs")
    for archive in sorted((RAW_DIR / "sacs").glob("sacs*.exe")):
        year = fiscal_year(archive.name)
        if year:
            ingest_year(archive, year)
