"""`/lausd/budget` payloads: the district baseline and plan, and per-school budgets.

budget.json          curated First Interim figures plus constants derived from the per-school
                     budget files (position pools, average and entry-level cost per position)
budget_schools.json  one row per campus: positions by job on unrestricted funds, forecast
                     enrollment, capacity, location, student makeup, 2027-28 SENI

A campus is an ECAST "home school": magnet and dual-language centers are folded into the
school whose site they share, since a site closes as a whole.
"""

from __future__ import annotations

import json

import duckdb
import polars as pl
import yaml

from schoolfactors.analysis.central_costs import allocate, part_sizes
from schoolfactors.analysis.coordinates import corrected_points
from schoolfactors.analysis.lausd_export import SITE_DATA, _capacity, _index_rows, _write
from schoolfactors.paths import DUCKDB_PATH, PARQUET_DIR, REPO_ROOT

CURATED = REPO_ROOT / "curated" / "lausd_budget.yaml"
JOBS = {
    "teachers": "Teachers and coaches",
    "administrators": "Principals and assistant principals",
    "clerical": "Office staff",
    "counseling": "Counselors, psychologists, social workers",
    "custodians": "Custodians",
    "health": "Nurses and therapists",
    "aides": "Instructional aides",
    "librarian": "Librarians",
    "coordinators": "Coordinators and deans",
    "other_classified": "Campus aides and community reps",
    "teacher_assistants": "Teacher assistants",
    "teacher_auxiliary": "Auxiliary teaching periods",
    "roc_rop": "Career advisors",
}
# Lowest step on the 2027-28 rate sheet for jobs where layoffs run in reverse seniority
# and a single schedule applies: job title pattern → job. Others use the average cost.
ENTRY_RATE = {
    "counseling": "Couns, Secondary School",
    "administrators": "ASST PRIN, SEC COUNS SVCS",
    "librarian": "TEACHER LIBRARIAN",
    "clerical": "Office Technician",
}
# SENI, BSAP and HEET are unrestricted money, so their positions count as unrestricted.
UNRESTRICTED = ("gf_unres", "seni", "bsap_heet")
REGIONS = ("North", "East", "South", "West")


def _table(name: str) -> pl.DataFrame:
    return pl.read_parquet(PARQUET_DIR / f"lausd_budget_{name}" / f"file={name}" / "data.parquet")


def _crosswalk() -> dict[str, str]:
    """Cost center → 14-digit CDS, from the LAUSD location file and the SENI open data."""
    locx = pl.read_parquet(
        PARQUET_DIR / "lausd_locx" / "**" / "*.parquet",
        columns=["cost_center_code", "cde_cds_code"],
    ).drop_nulls()
    out = dict(locx.iter_rows())
    for path in sorted((PARQUET_DIR / "lausd_seni").glob("file=SENI_20*/data.parquet")):
        df = pl.read_parquet(path)
        if {"cost_center_code", "cds"} <= set(df.columns):
            out |= dict(df.select("cost_center_code", "cds").drop_nulls().iter_rows())
    return out


def _race(con) -> dict[str, dict]:
    """cds → Black, Latino and English-learner counts, latest year; suppressed stays null."""
    rows = con.execute(
        """
        SELECT lpad(countycode, 2, '0') || lpad(districtcode, 5, '0')
                 || lpad(schoolcode, 7, '0') AS cds,
               max(CASE WHEN reportingcategory = 'TA' THEN TRY_CAST(total_enr AS DOUBLE) END),
               max(CASE WHEN reportingcategory = 'RE_B' THEN TRY_CAST(total_enr AS DOUBLE) END),
               max(CASE WHEN reportingcategory = 'RE_H' THEN TRY_CAST(total_enr AS DOUBLE) END),
               max(CASE WHEN reportingcategory = 'SG_EL' THEN TRY_CAST(total_enr AS DOUBLE) END)
        FROM enrollment_raw
        WHERE districtcode = '64733' AND aggregatelevel = 'S'
          AND academicyear = (SELECT max(academicyear) FROM enrollment_raw)
        GROUP BY 1
        """
    ).fetchall()
    return {c: {"n": t, "blk": b, "his": h, "el": e} for c, t, b, h, e in rows if t}


def _level(kind: str) -> str:
    k = kind.lower()
    if "elem" in k or "primary" in k:
        return "e"
    if "middle" in k or k.endswith("- ms"):
        return "m"
    if "high" in k or k.endswith("- shs"):
        return "h"
    return "span"


def _scores(cds: str | None) -> dict | None:
    """Latest CAASPP year for one school, from its exported page data.

    Mean scale score, as points above or below the state mean for the same grade, averaged
    over grades by students tested; and the share who met the standard.
    """
    path = SITE_DATA / "schools" / f"{cds}.json"
    if not cds or not path.exists():
        return None
    page = json.loads(path.read_text())
    rows = [r for r in page.get("cohort_scores") or [] if r.get("mean") and r.get("state_mean")]
    if not rows:
        return None
    year = max(r["year"] for r in rows)

    def gap(subject: str, y: int) -> int | None:
        now = [r for r in rows if r["year"] == y and r["subject"] == subject and r["n"]]
        n = sum(r["n"] for r in now)
        return round(sum((r["mean"] - r["state_mean"]) * r["n"] for r in now) / n) if n else None

    years = sorted({r["year"] for r in rows})
    out: dict = {"year": year, "trend": [[y, gap("ela", y), gap("math", y)] for y in years]}
    for subject in ("ela", "math"):
        met = page.get(f"pass_{subject}") if page.get("pass_year") == year else None
        out[subject] = [gap(subject, year), met]
    return out


def _reported(con) -> dict[str, list[int]]:
    """cds → [spent at the school, share of central costs], dollars per student, 2024-25.

    CDE's ESSA per-pupil file, the source of the spending figure on school pages.
    """
    rows = con.execute("""
        SELECT cds,
               TRY_CAST(school_expenditures_federal AS DOUBLE)
                 + TRY_CAST(school_expenditures_state_local AS DOUBLE),
               TRY_CAST(central_expenditures_federal AS DOUBLE)
                 + TRY_CAST(central_expenditures_state_local AS DOUBLE)
        FROM ppe_raw
        WHERE lea_cds_code = '19647330000000' AND file = 'essappe2425data'
    """).fetchall()
    return {cds: [round(a), round(b)] for cds, a, b in rows if a and b is not None}


def campuses(con) -> list[dict]:
    ecast = _table("ecast")
    budget = _table("school_budget")
    xwalk = _crosswalk()
    sites = {
        cds: [round(lat, 5), round(lng, 5)]
        for cds, lat, lng in con.execute(
            """
            SELECT lpad(cdscode, 14, '0'), TRY_CAST(latitude AS DOUBLE),
                   TRY_CAST(longitude AS DOUBLE)
            FROM lausd_capacity_raw WHERE TRY_CAST(latitude AS DOUBLE) > 30 ORDER BY year
            """
        ).fetchall()
    }
    index, capacity, race = _index_rows(), _capacity(con), _race(con)
    proj = ecast.filter(pl.col("kind") == "ecast_2728")
    home = dict(zip(proj["cost_center"], proj["home_school"], strict=True))
    enr28 = dict(proj.group_by("home_school").agg(pl.col("enrollment").sum()).iter_rows())
    grade_cols = ["k", *(f"g{i}" for i in range(1, 13))]
    grades = {
        r[0]: [round(v) for v in r[1:]]
        for r in proj.group_by("home_school").agg(pl.col(grade_cols).sum()).iter_rows()
    }
    now = ecast.filter(pl.col("kind") == "norm_day_2627")
    enr27 = dict(now.group_by("home_school").agg(pl.col("enrollment").sum()).iter_rows())
    region = dict(_table("school_header").select("cost_center", "region").iter_rows())

    def by_home(df: pl.DataFrame, value: str) -> dict[str, int]:
        key = pl.col("cost_center").replace_strict(home, default=pl.col("cost_center"))
        return dict(df.group_by(key.alias("home")).agg(pl.col(value).sum()).iter_rows())

    seni27, seni28 = (
        by_home(_table("seni").filter(pl.col("year") == y), "allocation") for y in (2027, 2028)
    )
    bsap27 = by_home(
        budget.filter((pl.col("fund") == "bsap_heet") & (pl.col("line") == "total")), "budget"
    )
    quintile = dict(
        _table("seni").filter(pl.col("year") == 2028).select("cost_center", "quintile").iter_rows()
    )
    jobs = (
        budget.filter(pl.col("line").is_in(list(JOBS)) & pl.col("fund").is_in(["gf_unres", "sped"]))
        .with_columns(
            pl.col("cost_center").replace_strict(home, default=pl.col("cost_center")).alias("home")
        )
        .group_by("home", "fund", "line")
        .agg(pl.col("fte").sum(), pl.col("budget").sum())
    )
    staff: dict[str, dict] = {}
    for h, fund, line, fte, dollars in jobs.iter_rows():
        if fte or dollars:
            staff.setdefault(h, {}).setdefault(fund, {})[line] = [round(fte, 2), round(dollars)]
    total = dict(
        budget.filter((pl.col("line") == "total") & (pl.col("fund") == "total"))
        .with_columns(
            pl.col("cost_center").replace_strict(home, default=pl.col("cost_center")).alias("home")
        )
        .group_by("home")
        .agg(pl.col("budget").sum())
        .iter_rows()
    )
    sources: dict[str, dict[str, int]] = {}
    for h, fund, dollars in (
        budget.filter((pl.col("line") == "total") & (pl.col("fund") != "total"))
        .with_columns(
            pl.col("cost_center").replace_strict(home, default=pl.col("cost_center")).alias("home"),
            pl.col("fund").replace({"title1_family": "title1"}),
        )
        .group_by("home", "fund")
        .agg(pl.col("budget").sum())
        .iter_rows()
    ):
        if dollars:
            sources.setdefault(h, {})[fund] = round(dollars)
    reported = _reported(con)
    fixed = {cds: list(ll) for cds, ll in corrected_points().items()}
    out = []
    for r in proj.filter(pl.col("cost_center") == pl.col("home_school")).iter_rows(named=True):
        cc = r["cost_center"]
        cds = xwalk.get(cc)
        idx = index.get(cds, {})
        cap = next((c for c in reversed(capacity.get(cds, [])) if c[1]), None)
        mix = race.get(cds)
        out.append(
            {
                "id": cc,
                "cds": cds,
                "name": idx.get("name") or r["school"],
                "level": _level(r["school_type"]),
                "special": r["school_type"] == "Special Education School",
                "charter": r["affiliated_charter"],
                "region": region.get(cc),
                "ll": fixed.get(cds) or idx.get("ll") or sites.get(cds),
                "enr27": round(enr27.get(cc, 0)) or None,
                "enr28": round(enr28[cc]),
                "grades": grades[cc],  # K, 1 … 12; special day classes are not by grade
                "cap": [cap[0], cap[1]] if cap else None,
                "econ": idx.get("econ"),
                "race": mix,
                "quintile": quintile.get(cc),
                "seni27": seni27.get(cc, 0),
                "seni28": seni28.get(cc, 0),
                "bsap27": round(bsap27.get(cc, 0)),
                "total": round(total.get(cc, 0)) or None,
                "sources": sources.get(cc, {}),
                "reported": reported.get(cds),
                "scores": _scores(cds),
                "staff": staff.get(cc, {}).get("gf_unres", {}),
                "sped_fte": round(sum(v[0] for v in staff.get(cc, {}).get("sped", {}).values()), 1),
            }
        )
    return sorted(out, key=lambda s: s["name"])


def pools() -> dict:
    """Positions and average cost by job × funding source, districtwide and by region."""
    df = _table("school_budget").join(
        _table("school_header").select("cost_center", "region"), on="cost_center"
    )
    df = df.with_columns(
        pl.when(pl.col("fund").is_in(UNRESTRICTED))
        .then(pl.lit("gf_unres"))
        .otherwise(pl.col("fund"))
        .alias("fund")
    ).filter(pl.col("line").is_in(list(JOBS)) & pl.col("fund").is_in(["gf_unres", "sped", "title1"]))
    rates = _table("rates").filter(
        (pl.col("budget_line_type") == "1POSITN") & (pl.col("health_ben") > 0)
    )
    out: dict[str, dict] = {}
    for job, label in JOBS.items():
        entry = None
        if job in ENTRY_RATE:
            full = rates.filter(
                (pl.col("job_title") == ENTRY_RATE[job])
                & ((pl.col("salary_amt") > 70000) | (pl.col("h_d") == 8))
            )
            entry = full["total_cost"].min()
        rec = {"label": label, "entry_cost": entry, "funds": {}}
        for fund in ("gf_unres", "sped", "title1"):
            sub = df.filter((pl.col("line") == job) & (pl.col("fund") == fund))
            fte = sub["fte"].sum()
            if fte < 1:
                continue
            by = dict(sub.group_by("region").agg(pl.col("fte").sum()).iter_rows())
            rec["funds"][fund] = {
                "fte": round(fte, 1),
                "avg_cost": round(sub["budget"].sum() / fte),
                "regions": {g: round(by.get(g, 0), 1) for g in REGIONS},
            }
        out[job] = rec
    return out


def plan_positions(cur: dict) -> dict[str, dict[str, float]]:
    """Estimated positions by job per $1M of each plan line that closes positions.

    SENI, BSAP and HEET use what schools bought with that money in 2026-27, so the part
    spent on supplies and contracts counts as no positions. Norm positions use the average
    school position. The charter grant uses the mix of all core school spending.
    Central office and police use the district's own figure (400 positions, $73.5M).
    """
    df = _table("school_budget")

    def mix(fund: str, jobs_only: bool = False) -> dict[str, float]:
        sub = df.filter(pl.col("fund") == fund)
        spent = pl.col("line").is_in(list(JOBS)) if jobs_only else pl.col("line") == "total"
        dollars = sub.filter(spent)["budget"].sum() / 1e6
        fte = dict(sub.group_by("line").agg(pl.col("fte").sum()).iter_rows())
        return {j: round(fte[j] / dollars, 4) for j in JOBS if fte.get(j)}

    c = cur["assumptions"]["central_position"]
    central = round(c["positions"] / c["savings"], 3)
    out = {
        "seni1": mix("seni"),
        "seni2": mix("seni"),
        "bsap": mix("bsap_heet"),
        "heet": mix("bsap_heet"),
        "norm": mix("gf_unres", jobs_only=True),
        "charter_grant": mix("gf_unres"),
        "central_positions": {"central": central},
        "police": {"police": central},
    }
    need = {line["id"] for line in cur["plan"] if line["auth"] == "layoff"} | {"seni1"}
    if need != set(out):
        raise ValueError(f"layoff plan lines without a position estimate: {need ^ set(out)}")
    return out


def school_funds() -> dict[str, int]:
    """District totals of the per-school funding the cuts map draws on."""
    seni = dict(_table("seni").group_by("year").agg(pl.col("allocation").sum()).iter_rows())
    bsap = _table("school_budget").filter(
        (pl.col("fund") == "bsap_heet") & (pl.col("line") == "total")
    )
    return {"seni27": seni[2027], "seni28": seni[2028], "bsap27": round(bsap["budget"].sum())}


def history() -> list[dict]:
    """LAUSD General Fund actuals by year ($M), from CDE's SACS files.

    District rows only (school code 0000000). Resources below 2000 are unrestricted;
    objects 8980-8999 are transfers between unrestricted and restricted programs.
    """
    gl = (
        pl.scan_parquet(PARQUET_DIR / "sacs_gl" / "file=*" / "data.parquet")
        .filter(
            (pl.col("county") == "19")
            & (pl.col("district") == "64733")
            & (pl.col("school_code") == "0000000")
            & (pl.col("fund") == "01")
        )
        .collect()
    )
    restricted = pl.col("resource") >= "2000"
    obj = pl.col("object")

    def total(cond: pl.Expr) -> pl.Expr:
        return (pl.col("value").filter(cond).sum() / 1e6).round(1)

    return (
        gl.group_by("year")
        .agg(
            total(restricted & obj.is_between(pl.lit("1000"), pl.lit("7499"))).alias("spending"),
            total(restricted & obj.is_between(pl.lit("1000"), pl.lit("2999"))).alias("salaries"),
            total(restricted & obj.is_between(pl.lit("3000"), pl.lit("3999"))).alias("benefits"),
            total(restricted & obj.is_between(pl.lit("8980"), pl.lit("8999"))).alias("transfers"),
            total(
                (pl.col("resource") == "6500") & obj.is_between(pl.lit("8980"), pl.lit("8999"))
            ).alias("sped"),
        )
        .sort("year")
        .to_dicts()
    )


def teacher_steps() -> dict:
    """Cost of each teacher salary step relative to the average, least senior first.

    Headcount by step comes from the latest J-90; prices are the 2027-28 rate sheet. Steps
    match one to one. The J-90's eight education columns became six pay groups, so columns
    are placed by relative position (a spread of about 8% within a step). Steps stand in
    for seniority: they follow years of service but credit some outside experience.
    """
    newest = max((PARQUET_DIR / "j90_salary").glob("file=j90*"))  # j901112 … j902425
    sal = pl.read_parquet(newest / "data.parquet").filter(
        (pl.col("CDS") == "1964733") & (pl.col("TS3_FTE") > 0)
    )
    rates = _table("rates").filter(
        (pl.col("job_title") == "ELEMENTARY TEACHER")
        & (pl.col("budget_line_type") == "1POSITN")
        & (pl.col("health_ben") > 0)
        & (pl.col("h_d") == 6)
    )
    price = {
        (g, int(lv)): c
        for g, lv, c in rates.group_by("ps_group", "lv")
        .agg(pl.col("total_cost").min())
        .iter_rows()
    }
    steps: dict[int, list[float]] = {}
    for col, step, fte in sal.select("TS3_COL", "TS3_STEP", "TS3_FTE").iter_rows():
        step = int(step)
        band = round((int(col) - 1) % 8 * 5 / 7)  # 24 columns = 8 education levels × 3 types
        group = "C1" if 15 <= step < 20 else "C2" if 20 <= step < 25 else None
        group = group or ("C3" if 25 <= step < 30 else "C4" if step >= 30 else str(20 + band))
        # the rate sheet prints no step 13; the step below prices it
        cost = price.get((group, step)) or price[(group, step - 1)]
        got = steps.setdefault(step, [0.0, 0.0])
        got[0] += fte
        got[1] += fte * cost
    total = sum(f for f, _ in steps.values())
    avg = sum(c for _, c in steps.values()) / total
    return {
        "year": sal["year"][0],
        "fte": round(total),
        "steps": [
            {"step": s, "share": round(f / total, 5), "ratio": round(c / f / avg, 4)}
            for s, (f, c) in sorted(steps.items())
        ],
    }


def teaching() -> dict:
    """Norm teachers by grade band and the unrestricted teaching cost per student."""
    now = _table("ecast").filter(pl.col("kind") == "norm_day_2627")
    school = now["enrollment"].sum()
    t = _table("school_budget").filter(
        (pl.col("line") == "teachers") & (pl.col("fund") == "gf_unres")
    )
    return {
        "norm_teachers": round(now["norm_teachers"].sum()),
        "bands": {
            b: round(now[c].sum())
            for b, c in (
                ("k3", "norm_k3"), ("g46", "norm_g46"), ("g68", "norm_g68"), ("g912", "norm_g912")
            )
        },
        "enrollment_2027": round(school),
        "enrollment_2028": round(
            _table("ecast").filter(pl.col("kind") == "ecast_2728")["enrollment"].sum()
        ),
        "cost_per_student": round(t["budget"].sum() / school),
    }


def add_central_estimate(con, schools: list[dict]) -> dict:
    """Set each campus's `central` ($ per student by part); return the method's numbers."""
    gl = {
        (f, sped): v
        for f, sped, v in con.execute("""
            SELECT function, goal LIKE '5%', sum(TRY_CAST(value AS DOUBLE))
            FROM sacs_gl_raw
            WHERE county = '19' AND district = '64733' AND school_code = '0000000'
              AND year = '2025' AND column_code = 'BA' AND fund = '01'
              AND TRY_CAST(object AS INT) BETWEEN 1000 AND 5999
            GROUP BY 1, 2
        """).fetchall()
    }
    lines = _table("school_budget")

    def held(line: str, fund: pl.Expr) -> float:
        return lines.filter((pl.col("line") == line) & fund)["budget"].sum()

    sped = pl.col("fund") == "sped"
    sizes = part_sizes(
        gl,
        {
            "custodians": held("custodians", pl.col("fund") == "total"),
            "coordinators": held("coordinators", pl.col("fund") == "total")
            - held("coordinators", sped),
            "sped_coordinators": held("coordinators", sped),
        },
    )
    magnet = dict(
        _table("ecast")
        .filter((pl.col("kind") == "norm_day_2627") & pl.col("school_type").str.contains("Magnet"))
        .group_by("home_school")
        .agg(pl.col("enrollment").sum())
        .iter_rows()
    )
    members = dict(
        con.execute("""
            SELECT cds, TRY_CAST(student_membership AS DOUBLE) FROM ppe_raw
            WHERE lea_cds_code = '19647330000000' AND file = 'essappe2425data'
        """).fetchall()
    )
    known = [s for s in schools if s["cap"]]
    per_student = sum(s["cap"][1] for s in known) / sum(members[s["cds"]] for s in known)
    drivers = {
        s["id"]: {
            "students": members[s["cds"]],
            # No seat count: assume the district's average number of seats per student.
            "seats": s["cap"][1] if s["cap"] else members[s["cds"]] * per_student,
            "magnet": magnet.get(s["id"], 0),
            "sped": s["sources"].get("sped", 0),
        }
        for s in schools
    }
    pool = sum(s["reported"][1] * members[s["cds"]] for s in schools)
    for s in schools:
        s["central"] = None
    for key, parts in allocate(drivers, sizes, pool).items():
        row = next(s for s in schools if s["id"] == key)
        n = drivers[key]["students"]
        row["central"] = {
            "admin": round(parts["admin"] / n),
            "support": round(parts["support"] / n),
            "buildings": round(parts["buildings"] / n),
            "busing": round(parts["busing"] / n),
            "sped": round((parts["sped_busing"] + parts["sped_support"]) / n),
        }
    return {
        "sizes": {k: round(v / 1e6) for k, v in sizes.items()},
        "pool": round(pool / 1e6),
        "students": round(sum(d["students"] for d in drivers.values())),
    }


def export_lausd_budget() -> None:
    if not (PARQUET_DIR / "lausd_budget_school_budget").exists():
        print("  LAUSD budget documents not ingested — skipping /lausd/budget export")
        return
    cur = yaml.safe_load(CURATED.read_text())
    con = duckdb.connect(str(DUCKDB_PATH), read_only=True)
    try:
        schools = campuses(con)
        central = add_central_estimate(con, schools)
    finally:
        con.close()
    norms: dict[str, list] = {}
    for table, lo, hi, fte in _table("norms").iter_rows():
        norms.setdefault(table, []).append([lo, hi, fte])
    cur |= {"jobs": pools(), "norms": norms, "teaching": teaching()}
    cur["teacher_steps"] = teacher_steps()
    cur["plan_positions"] = plan_positions(cur)
    cur["school_funds"] = school_funds()
    cur["history"] = history()
    cur["central"] = central
    _write("budget.json", cur)
    _write("budget_schools.json", schools)
    missing = [s["name"] for s in schools if not (s["cds"] and s["ll"])]
    nocap = sum(1 for s in schools if not s["cap"])
    print(f"  {len(schools)} campuses; no location for {missing}; {nocap} without capacity data")
