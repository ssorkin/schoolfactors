"""J-90 certificated salary data (CDE) → `j90_<table>` parquet, one file per year.

Tables:
  district  one row per reporting LEA: teaching days, FTE, minimum and maximum salary
  columns   names of each LEA's salary-schedule columns
  salary    LEA × schedule column × step: annual salary and the FTE paid at it

Archives are unpacked as data and never executed. 2015-16 onward hold an Access database;
earlier years hold comma-delimited text. All columns are kept as published, as text,
except the salary and FTE numbers.
"""

from __future__ import annotations

import io
import re
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

import polars as pl

from schoolfactors.acquire.sacs import fiscal_year, register_saved
from schoolfactors.paths import PARQUET_DIR, RAW_DIR

# our name → (section number in the Access tables, text file name)
TABLES = {
    "district": ("1", "fixdinfo.txt"),
    "columns": ("2", "colmhdgs.txt"),
    "salary": ("3", "salxstep.txt"),
}
NUMERIC = ("TS3_COL", "TS3_STEP", "TS3_SALARY", "TS3_FTE")


def _read_csv(data: bytes) -> pl.DataFrame:
    df = pl.read_csv(
        io.BytesIO(data), infer_schema=False, encoding="utf8-lossy", truncate_ragged_lines=True
    )
    df = df.rename({c: c.strip().upper() for c in df.columns})
    return df.with_columns(pl.all().str.strip_chars())


def read_archive(archive: Path) -> dict[str, pl.DataFrame]:
    with zipfile.ZipFile(archive) as z, tempfile.TemporaryDirectory(prefix="j90_") as tmp:
        names = {Path(n).name.lower(): n for n in z.namelist()}
        db = [n for low, n in names.items() if low.endswith((".mdb", ".accdb"))]
        if not db:
            return {t: _read_csv(z.read(names[txt])) for t, (_, txt) in TABLES.items()}
        mdb = Path(tmp) / "data.accdb"
        mdb.write_bytes(z.read(db[0]))
        listed = subprocess.run(
            ["mdb-tables", "-1", str(mdb)], capture_output=True, text=True, check=True
        ).stdout.split("\n")
        out = {}
        for name, (section, _) in TABLES.items():
            hits = [t for t in listed if re.fullmatch(rf"tsal{section}\d\d", t, re.IGNORECASE)]
            if len(hits) != 1:
                raise ValueError(f"{archive.name}: section {section} tables {hits} in {listed}")
            csv = subprocess.run(
                ["mdb-export", str(mdb), hits[0]], capture_output=True, check=True
            ).stdout
            out[name] = _read_csv(csv)
        return out


def ingest_all() -> None:
    if not (RAW_DIR / "j90").exists():
        return
    if shutil.which("mdb-export") is None:
        print("  skipping J-90: install mdbtools to read the Access files")
        return
    register_saved("j90")
    for archive in sorted((RAW_DIR / "j90").glob("j90*.exe")):
        year = fiscal_year(archive.name)
        if not year:
            continue
        tables = read_archive(archive)
        tables["salary"] = tables["salary"].with_columns(pl.col(NUMERIC).cast(pl.Float64))
        for name, df in tables.items():
            out = PARQUET_DIR / f"j90_{name}" / f"file={archive.stem.lower()}"
            out.mkdir(parents=True, exist_ok=True)
            df.with_columns(pl.lit(year).alias("year")).write_parquet(out / "data.parquet")
        sal = tables["salary"]
        print(f"  {archive.name}: {sal['CDS'].n_unique()} LEAs, {sal['TS3_FTE'].sum():,.0f} FTE")
