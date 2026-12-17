"""LAUSD budget documents → parquet families `lausd_budget_<table>`.

Tables:
  school_budget   one row per school × job/spending line × funding source, from the four
                  regional School Budget Summary PDFs (one page per school)
  school_header   one row per school page: type, norm category, region, ECAST, SENI quintile
  seni            per-school SENI allocations, both years
  ecast           2027-28 enrollment forecast and 2026-27 Norm Day enrollment by cost
                  center, with norm staffing, from the ECAST position simulator
  norms           norm staffing tables in the simulator (enrollment band → positions)
  itinerant       nurse / PSA / PSW / psychologist FTE by school
  rates           position rates from the Estimated Rate Sheet (2027-28)

Each School Budget Summary page is checked: rows must add to the printed total of every
column, and funding sources must add to the printed total of every row. Failures are kept
in the table with `ties = false`, and listed, never dropped.
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path

import openpyxl
import polars as pl

from schoolfactors.paths import PARQUET_DIR, RAW_DIR

FAMILY = "lausd_budget"
REGIONS = ("north", "east", "south", "west")
FUNDS = ("gf_unres", "gf_res", "seni", "sped", "bsap_heet", "title1", "title1_family", "total")
# Printed label prefix → key. Order matters only for readability; labels are distinct.
LINES = {
    "Available": "carry_available",
    "On Hold 20%": "carry_hold",
    "Administrators": "administrators",
    "Clerical": "clerical",
    "Counseling Services": "counseling",
    "Custodians": "custodians",
    "Health Services": "health",
    "Instructional Aides": "aides",
    "Librarian": "librarian",
    "Non-Classroom Coordinators": "coordinators",
    "Other Classified": "other_classified",
    "ROC/ROP Advisor": "roc_rop",
    "Teacher & Instructional Coach": "teachers",
    "Teacher Assistant": "teacher_assistants",
    "Teacher Auxiliary": "teacher_auxiliary",
    "Benefits": "benefit_adjustment",
    "Supplemental Salaries": "supplemental",
    "Capitalized Equipment": "equipment",
    "Contract Services": "contracts",
    "Instructional Materials": "materials",
    "Pending Distribution": "pending",
    "Indirect Support": "indirect",
    "Total": "total",
}
TOKEN = r"(?:-|\(?-?\$?\(?[\d,]+(?:\.\d+)?\)?)"
ROW = re.compile(rf"^\s*(.+?)\s+((?:{TOKEN}\s+){{15}}{TOKEN})\s*$")
HEADER = re.compile(
    r"^\s*(\d{7})\s{2,}(.+?)\s{2,}(.+?)\s{2,}(\S.*?)\s{2,}(\S+)\s{2,}([\d,]+|-|NA)\s{2,}(.+?)\s*$"
)


def pdf_text(path: Path) -> str:
    return subprocess.run(
        ["pdftotext", "-layout", str(path), "-"], capture_output=True, text=True, check=True
    ).stdout


def number(tok: str) -> float:
    """A printed cell. `-` is the document's own zero; parentheses are negative."""
    if tok == "-":
        return 0.0
    neg = "(" in tok or tok.startswith("-")
    value = float(re.sub(r"[^\d.]", "", tok))
    return -value if neg else value


def parse_budget_page(page: str) -> tuple[dict, list[dict]] | None:
    """One school's page → (header, rows). None when the page has no school header."""
    head = None
    rows: list[dict] = []
    for line in page.splitlines():
        if head is None and (m := HEADER.match(line)):
            keys = ("cost_center", "school", "school_type", "norm_category", "region")
            head = dict(zip(keys, m.groups(), strict=False))
            ecast = m.group(6).replace(",", "")
            head["ecast"] = int(ecast) if ecast.isdigit() else None
            head["seni_quintile"] = m.group(7)
            continue
        if not (m := ROW.match(line)):
            continue
        key = next((k for lab, k in LINES.items() if m.group(1).startswith(lab)), None)
        if key is None:
            raise ValueError(f"unrecognized budget line: {m.group(1)!r}")
        vals = [number(t) for t in m.group(2).split()]
        for i, fund in enumerate(FUNDS):
            rows.append({"line": key, "fund": fund, "fte": vals[2 * i], "budget": vals[2 * i + 1]})
    if head is None:
        return None
    return head, rows


def page_ties(rows: list[dict], *, dollars: float = 12, fte: float = 0.15) -> bool:
    """Rows add to column totals and funds add to row totals, within printed rounding."""
    cells = {(r["line"], r["fund"]): r for r in rows}
    lines = {r["line"] for r in rows} - {"total"}
    if ("total", "total") not in cells:
        return False
    for f in FUNDS:
        for field, tol in (("budget", dollars), ("fte", fte)):
            got = sum(cells[(ln, f)][field] for ln in lines)
            if abs(got - cells[("total", f)][field]) > tol:
                return False
    for ln in lines | {"total"}:
        for field, tol in (("budget", dollars), ("fte", fte)):
            got = sum(cells[(ln, f)][field] for f in FUNDS[:-1])
            if abs(got - cells[(ln, "total")][field]) > tol:
                return False
    return True


def school_budgets(raw: Path) -> tuple[pl.DataFrame, pl.DataFrame]:
    heads, out = [], []
    for region in REGIONS:
        name = f"school_budget_2627_{region}.pdf"
        for n, page in enumerate(pdf_text(raw / name).split("\f"), 1):
            if not page.strip():
                continue
            parsed = parse_budget_page(page)
            if parsed is None:
                print(f"    no school header: {name} p.{n}")
                continue
            head, rows = parsed
            head |= {"ties": page_ties(rows), "source_file": name, "page": n}
            heads.append(head)
            out += [{"cost_center": head["cost_center"], **r, "source_file": name} for r in rows]
    return pl.DataFrame(heads, infer_schema_length=None), pl.DataFrame(out)


SENI_ROW = re.compile(
    r"(\d{7})\s+(.+?)\s+(\d)\s+([\d.]+|NA|-)\s+(\d+\*?|NA|-)\s+(\d)\s-\s([A-Z]+)(?:\s\(1\)\*)?\s+([\d,]+)\s+"
    r"\$\s*([\d,.]+)\s+\$\s*([\d,]+)\s*$"
)


def seni(raw: Path) -> pl.DataFrame:
    out = []
    for year, name in ((2027, "seni_2627.pdf"), (2028, "seni_2728.pdf")):
        text = pdf_text(raw / name).replace("\u2010", "-")
        total = None
        for line in text.splitlines():
            if m := SENI_ROW.search(line):
                cc, kind, bd, score, rank, q, qname, count, rate, alloc = m.groups()
                out.append(
                    {
                        "year": year,
                        "cost_center": cc,
                        "school_type": kind,
                        "board_district": int(bd),
                        "score": None if score in ("NA", "-") else float(score),
                        "rank": None if rank in ("NA", "-") else int(rank.strip("*")),
                        "quintile": int(q),
                        "quintile_name": qname.strip(),
                        "unduplicated": int(count.replace(",", "")),
                        "rate": float(rate.replace(",", "")),
                        "allocation": int(alloc.replace(",", "")),
                        "source_file": name,
                    }
                )
            elif "Grand Total" in line:
                total = int(re.sub(r"\D", "", line.split("$")[-1]))
        got = sum(r["allocation"] for r in out if r["year"] == year)
        print(f"    SENI {year}: schools add to {got:,}; printed total {total:,}")
    return pl.DataFrame(out, infer_schema_length=None)


GRADES = ("TE", "TK", "K", *(f"G{i}" for i in range(1, 13)))
SDC = ("SDC K-5(6)", "SDC 6-8", "SDC 9-12", "Pre-K SP ED", "ST_PRE_SCH_PROG")
NORM_FTE = {
    "Total TE to 12 Tchrs": "norm_teachers",
    "Total  K-3 FTEs": "norm_k3",
    "Total  4-6 FTEs": "norm_g46",
    "Total  6-8 FTEs": "norm_g68",
    "Total  9-12 FTEs": "norm_g912",
    "Admin FTEs": "norm_admin",
    "Counselor FTEs": "norm_counselors",
    "Clerical FTEs": "norm_clerical",
    "TK Aide": "tk_aides",
    "Magnet Crd": "magnet_coordinators",
}


def _snake(s: str) -> str:
    return re.sub(r"_+", "_", re.sub(r"\W+", "_", s)).strip("_").lower()


def ecast(book: openpyxl.Workbook) -> pl.DataFrame:
    frames = []
    for sheet, kind in (("ECAST Enroll", "ecast_2728"), ("ND Enroll & FTEs", "norm_day_2627")):
        rows = list(book[sheet].iter_rows(values_only=True))
        at = next(i for i, r in enumerate(rows) if "Cost Center" in r)
        col = {name: i for i, name in enumerate(rows[at]) if name is not None}
        for r in rows[at + 1 :]:
            cc = r[col["Cost Center"]]
            if not (isinstance(cc, str) and re.fullmatch(r"\d{7}", cc)):
                continue
            rec = {
                "kind": kind,
                "home_school": r[col["Home School"]],
                "cost_center": cc,
                "school": r[col["School Name"]],
                "school_type": r[col["School Type"]],
                "norm_category": r[col["Norm Category (for norming)"]],
                "sixth_elem": str(r[col["6th Grade Elem"]]).lower() == "t",
                "affiliated_charter": r[col["Affiliated (Official)"]] == "t",
                "enrollment": float(r[col["Grand Total"]] or 0),
            }
            # blank grade cells in the workbook mean the school does not serve the grade
            rec |= {_snake(g): float(r[col[g]] or 0) for g in (*GRADES, *SDC)}
            for src, dst in NORM_FTE.items():
                rec[dst] = float(r[col[src]] or 0) if src in col else None
            frames.append(rec)
    return pl.DataFrame(frames, infer_schema_length=None)


# (label, column of the band's lower bound, column of total positions)
NORM_TABLES = (
    ("k3_phbao", 8, 10),
    ("k3_mag2", 12, 14),
    ("k3_mag1", 16, 18),
    ("k3_district", 0, 2),
    ("k3_state", 4, 6),
    ("g45_phbao", 24, 26),
    ("g45_receiver", 28, 30),
    ("g45_mag2", 32, 34),
    ("g45_mag1", 36, 38),
    ("g68_phbao", 44, 46),
    ("g68_receiver", 48, 50),
    ("g68_mag2", 52, 54),
    ("g68_mag1", 56, 58),
    ("g910_csr_phbao", 64, 66),
    ("g910_csr_receiver", 68, 70),
    ("g912_mag2", 72, 74),
    ("g912_mag1", 76, 78),
    ("g910_district", 135, 137),
    ("g1112_district", 139, 141),
    ("clerical_elementary", 88, 94),
    ("clerical_middle", 96, 102),
    ("clerical_high", 104, 110),
    ("admin_elementary", 112, 117),
    ("admin_secondary", 119, 125),
    ("counselor_middle", 127, 129),
    ("counselor_high", 131, 133),
    ("magnet_elementary", 143, 145),
    ("magnet_middle", 147, 149),
    ("magnet_high", 151, 153),
)


def norms(book: openpyxl.Workbook) -> pl.DataFrame:
    rows = list(book["6 Periods"].iter_rows(values_only=True))
    out = []
    for name, lo_col, fte_col in NORM_TABLES:
        # teacher tables print only the band's first student count and the positions
        teacher = name[0] in "kg"
        hi_col = lo_col + (2 if 88 <= lo_col < 127 else 1)
        for r in rows[2:]:
            lo, hi, fte = r[lo_col], r[hi_col], r[fte_col]
            if teacher and not isinstance(hi, int | float):
                hi = lo
            if all(isinstance(v, int | float) for v in (lo, hi, fte)) and lo > 0:
                out.append({"table": name, "lo": int(lo), "hi": int(hi), "fte": float(fte)})
    return pl.DataFrame(out)


def itinerant(raw: Path) -> pl.DataFrame:
    out = []
    for role in ("nurse", "psa", "psw", "psych"):
        for line in pdf_text(raw / f"{role}_2728.pdf").splitlines():
            if m := re.match(r"^\s*(\d{7})\s+(.+?)\s+((?:\d+\.\d+\s*)+)$", line):
                out.append(
                    {"role": role, "cost_center": m[1], "fte": float(m[3].split()[-1])}
                )
    return pl.DataFrame(out)


def rates(raw: Path) -> pl.DataFrame:
    book = openpyxl.load_workbook(raw / "rate_sheet_2728.xlsx", read_only=True, data_only=True)
    rows = list(book.worksheets[0].iter_rows(values_only=True))
    at = next(i for i, r in enumerate(rows) if "Bud Item" in r)
    cols = [_snake(str(c)) for c in rows[at]]
    num = {"salary_amt", "totbenefit", "health_ben", "total_cost", "rate", "h_d", "d_wk"}
    out = [
        {
            c: (float(v or 0) if c in num else (None if v is None else str(v)))
            for c, v in zip(cols, r, strict=False)
        }
        for r in rows[at + 1 :]
        if r[1]
    ]
    return pl.DataFrame(out, infer_schema_length=None)


def ingest_all() -> None:
    raw = RAW_DIR / FAMILY
    if not raw.exists():
        return
    heads, budgets = school_budgets(raw)
    bad = heads.filter(~pl.col("ties"))
    print(f"    school budgets: {len(heads)} schools, {len(bad)} pages do not tie out")
    for r in bad.iter_rows(named=True):
        print(f"      {r['cost_center']} {r['school']} ({r['source_file']} p.{r['page']})")
    book = openpyxl.load_workbook(raw / "ecast_2728.xlsx", read_only=True, data_only=True)
    tables = {
        "school_header": heads,
        "school_budget": budgets,
        "seni": seni(raw),
        "ecast": ecast(book),
        "norms": norms(book),
        "itinerant": itinerant(raw),
        "rates": rates(raw),
    }
    for name, df in tables.items():
        out = PARQUET_DIR / f"{FAMILY}_{name}" / f"file={name}"
        out.mkdir(parents=True, exist_ok=True)
        df.write_parquet(out / "data.parquet")
        print(f"  {FAMILY}_{name}: {len(df):,} rows, {len(df.columns)} cols")
