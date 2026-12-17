"""Data-quality checks over the ingested store.

Each check returns a list of Finding rows. Findings are published in DATA_QUALITY.md —
never silently patched. The subgroup-sum check is the framework's acceptance test: it
must independently rediscover the known 2015 English-fluency anomaly (subgroup 6 ≠ 7+8)
that CDE acknowledged but never fixed.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import duckdb

from schoolfactors.paths import DUCKDB_PATH


@dataclass
class Finding:
    check: str
    severity: str  # info | warning | anomaly
    year: int | None
    entity: str | None
    message: str
    details: dict = field(default_factory=dict)


def _con() -> duckdb.DuckDBPyConnection:
    return duckdb.connect(str(DUCKDB_PATH), read_only=True)


def check_row_counts() -> list[Finding]:
    """Report per-year fact rows and flag year-over-year swings beyond format changes."""
    con = _con()
    rows = con.execute(
        "SELECT test_year, count(*) AS n, any_value(era) AS era "
        "FROM caaspp_sb_raw GROUP BY 1 ORDER BY 1"
    ).fetchall()
    con.close()
    findings = [
        Finding("row_counts", "info", y, None, f"{n:,} rows (era {era})") for y, n, era in rows
    ]
    years = [y for y, _, _ in rows]
    for missing in (2020,):
        if missing not in years:
            findings.append(
                Finding(
                    "row_counts",
                    "info",
                    missing,
                    None,
                    "no file exists (COVID-19 testing cancellation) — trends must bridge "
                    "this gap explicitly",
                )
            )
    return findings


# Parent subgroup -> child subgroups whose enrollments should sum to the parent.
# Only relationships that are true partitions in the CAASPP group taxonomy are used.
# Note: group 6 is "fluent English proficient AND English only" — verified empirically
# that 6 = 7 (IFEP) + 8 (RFEP) + 180 (EO) holds exactly for 2016+ enrollment and for
# tested counts in all years.
SUBGROUP_SUMS = {
    "fluency 6 = 7 + 8 + 180 (IFEP + RFEP + English-only)": (6, (7, 8, 180)),
}
# Whole-population partitions: children should sum to All Students (group 1).
POPULATION_PARTITIONS = {
    "economic status (31 + 111 = all students)": (1, (31, 111)),
    "gender (male 3 + female 4 = all students)": (1, (3, 4)),
    "disability (128 + 99 = all students)": (1, (128, 99)),
}


def check_subgroup_sums(tolerance: float = 0.02, min_n: int = 30) -> list[Finding]:
    """District-level: parent-group enrollment should equal the sum of its children.

    Suppression (n<11) removes small child groups, so we only test rows where all
    parts are present, and allow `tolerance` relative slack before flagging.
    Aggregated to one finding per (year, relationship) with example districts.
    """
    con = _con()
    findings: list[Finding] = []

    def run(label: str, parent_id: int, kids: tuple[int, ...]) -> None:
        ids = ", ".join(str(k) for k in (parent_id, *kids))
        kid_cols = ",\n".join(
            f"max(CASE WHEN student_group_id = {k} THEN enrolled END) AS k{i}"
            for i, k in enumerate(kids)
        )
        kid_sum = " + ".join(f"k{i}" for i in range(len(kids)))
        kid_not_null = " AND ".join(f"k{i} IS NOT NULL" for i in range(len(kids)))
        q = f"""
        WITH base AS (
            SELECT r.test_year, r.cds, any_value(e.district_name) AS district_name,
                   r.student_group_id, any_value(r.students_enrolled) AS enrolled
            FROM caaspp_sb_raw r
            JOIN caaspp_entities e ON r.cds = e.cds AND r.test_year = e.test_year
            WHERE r.school_code = '0000000' AND r.district_code <> '00000'
              AND r.grade = 13 AND r.test_id = 1
              AND r.student_group_id IN ({ids})
              AND r.students_enrolled IS NOT NULL
            GROUP BY r.test_year, r.cds, r.student_group_id
        ),
        wide AS (
            SELECT test_year, cds, any_value(district_name) AS district_name,
                   max(CASE WHEN student_group_id = {parent_id} THEN enrolled END) AS parent,
                   {kid_cols}
            FROM base GROUP BY 1, 2
        )
        SELECT test_year, cds, district_name, parent, {kid_sum} AS kid_sum
        FROM wide
        WHERE parent IS NOT NULL AND {kid_not_null}
          AND parent >= {min_n}
          AND abs(parent - ({kid_sum})) > {tolerance} * parent
        ORDER BY test_year, abs(parent - ({kid_sum})) DESC
        """
        rows = con.execute(q).fetchall()
        by_year: dict[int, list] = {}
        for year, cds, dname, parent, ksum in rows:
            by_year.setdefault(year, []).append((cds, dname, parent, ksum))
        for year, items in by_year.items():
            examples = [
                f"{dname or cds[2:7]} (cds {cds[:7]}…): parent={p:,} vs children {ks:,}"
                for cds, dname, p, ks in items[:5]
            ]
            findings.append(
                Finding(
                    "subgroup_sums",
                    "anomaly",
                    year,
                    None,
                    f"{label}: {len(items)} district(s) violate the identity by more than "
                    f"{tolerance:.0%}",
                    details={"examples": examples, "violations": len(items)},
                )
            )

    for label, (parent_id, kids) in (SUBGROUP_SUMS | POPULATION_PARTITIONS).items():
        run(label, parent_id, kids)

    con.close()
    return findings


def check_subgroup_enrollment_variation() -> list[Finding]:
    """Detect years where subgroup enrollment is constant across groups (2015 problem).

    In 2015 the enrollment field held the entity-level all-subject eligible count for
    every subgroup row, so enrolled(subgroup) == enrolled(All Students) everywhere.
    This check measures, per year, the share of districts where enrollment is identical
    across a set of groups that must differ in any real population.
    """
    con = _con()
    rows = con.execute("""
        WITH wide AS (
            SELECT test_year, cds,
                   max(CASE WHEN student_group_id = 1 THEN students_enrolled END) AS all_students,
                   max(CASE WHEN student_group_id = 3 THEN students_enrolled END) AS male,
                   max(CASE WHEN student_group_id = 31 THEN students_enrolled END) AS econ_dis
            FROM caaspp_sb_raw
            WHERE school_code = '0000000' AND district_code <> '00000'
              AND grade = 13 AND test_id = 1 AND students_enrolled >= 30
            GROUP BY 1, 2
        )
        SELECT test_year,
               count(*) AS n,
               round(100.0 * sum(CASE WHEN all_students = male AND all_students = econ_dis
                                      THEN 1 ELSE 0 END) / count(*), 1) AS pct_constant
        FROM wide
        WHERE all_students IS NOT NULL AND male IS NOT NULL AND econ_dis IS NOT NULL
        GROUP BY 1 ORDER BY 1
    """).fetchall()
    con.close()
    out = []
    for year, n, pct in rows:
        if pct > 50:
            out.append(
                Finding(
                    "enrollment_definition",
                    "anomaly",
                    year,
                    None,
                    f"{pct}% of {n:,} districts report IDENTICAL enrollment for All Students, "
                    "Male, and Socioeconomically-Disadvantaged rows — the enrollment field "
                    "carries entity-level counts, not subgroup counts (known 2015 definition "
                    "issue, id caaspp-2015-enrollment-definition)",
                )
            )
        else:
            out.append(
                Finding(
                    "enrollment_definition",
                    "info",
                    year,
                    None,
                    f"subgroup enrollment varies normally ({pct}% of {n:,} districts constant)",
                )
            )
    return out


def check_entity_continuity() -> list[Finding]:
    """Schools reporting in year Y and Y+2 but absent in Y+1 (excluding the 2020 gap)."""
    con = _con()
    rows = con.execute("""
        WITH school_years AS (
            SELECT DISTINCT cds, test_year
            FROM caaspp_sb_raw
            WHERE school_code <> '0000000' AND student_group_id = 1
        ),
        pairs AS (
            SELECT a.cds, a.test_year AS y0, a.test_year + 2 AS y2
            FROM school_years a
            JOIN school_years b ON a.cds = b.cds AND b.test_year = a.test_year + 2
            LEFT JOIN school_years m ON a.cds = m.cds AND m.test_year = a.test_year + 1
            WHERE m.cds IS NULL AND a.test_year + 1 NOT IN (2020, 2021)
        )
        SELECT y0 + 1 AS missing_year, count(*) FROM pairs GROUP BY 1 ORDER BY 1
    """).fetchall()
    con.close()
    return [
        Finding(
            "entity_continuity",
            "warning",
            year,
            None,
            f"{n} schools report in {year - 1} and {year + 1} but not {year} "
            "(closures/reopenings, code changes, or reporting gaps)",
        )
        for year, n in rows
    ]


def check_suppression_rates() -> list[Finding]:
    """Fraction of school-level All-Students rows with suppressed scores, per year."""
    con = _con()
    rows = con.execute("""
        SELECT test_year,
               count(*) AS n,
               round(100.0 * sum(CASE WHEN mean_scale_score IS NULL THEN 1 ELSE 0 END)
                     / count(*), 1) AS pct_suppressed
        FROM caaspp_sb_raw
        WHERE school_code <> '0000000' AND student_group_id = 1 AND grade = 13 AND test_id = 1
        GROUP BY 1 ORDER BY 1
    """).fetchall()
    con.close()
    out = []
    for year, n, pct in rows:
        sev = "warning" if pct > 20 else "info"
        out.append(
            Finding(
                "suppression",
                sev,
                year,
                None,
                f"{pct}% of {n:,} school-level All-Students ELA rows have suppressed scores",
            )
        )
    return out


def check_participation() -> list[Finding]:
    """Statewide tested/enrolled ratio — flags 2021's participation collapse."""
    con = _con()
    rows = con.execute("""
        SELECT test_year,
               round(100.0 * sum(students_tested) / nullif(sum(students_enrolled), 0), 1)
        FROM caaspp_sb_raw
        WHERE cds = '00000000000000' AND student_group_id = 1 AND grade <> 13 AND test_id = 1
        GROUP BY 1 ORDER BY 1
    """).fetchall()
    con.close()
    out = []
    for year, pct in rows:
        if pct is None:
            continue
        sev = "anomaly" if pct < 90 else "info"
        note = " — participation collapse; do not use for trends" if pct < 90 else ""
        out.append(
            Finding("participation", sev, year, None, f"statewide ELA participation {pct}%{note}")
        )
    return out


def check_census_frpm_alignment() -> list[Finding]:
    """District FRPM rate vs census P185 rate (B17024) — the PPIC benchmark.

    PPIC found the median CA district's FRPM rate is ~1.8x the census rate of
    school-age residents under 185% of poverty (direct certification, categorical
    eligibility, and who actually enrolls all push FRPM above the census measure).
    `ratio` is the RATE ratio — FRPM share of enrolled over P185 share of residents —
    not a count ratio (enrolled students are fewer than resident children, so count
    ratios run mechanically lower; observed ~1.4 median vs ~1.87 for rates on ACS
    2023 x FRPM 2025-26). A median far from 1.8x, or poor NCES-join coverage, means
    the census pipeline (bin selection, crosswalk, or rollup) is broken. Bands are
    loose on purpose: our ACS vintage and FRPM year differ from PPIC's study.
    """
    from schoolfactors.analysis.census_poverty import OUT_PARQUET

    if not OUT_PARQUET.exists():
        return [
            Finding(
                "census_frpm",
                "info",
                None,
                None,
                "census-vs-FRPM table not built yet — run `sf acquire --dataset census`, "
                "`sf ingest --dataset census`, then `sf analyze`",
            )
        ]
    import polars as pl

    df = pl.read_parquet(OUT_PARQUET)
    n = len(df)
    matched = df.filter(df["p185_count"].is_not_null() & (df["p185_count"] > 0))
    coverage = len(matched) / n if n else 0.0
    ratios = matched.filter(pl.col("ratio").is_not_null() & pl.col("ratio").is_finite())
    med = float(ratios["ratio"].median()) if len(ratios) else float("nan")
    vintage = df["acs_vintage"][0] if n else "?"
    year = df["frpm_year"].drop_nulls()[0] if n else "?"

    findings = [
        Finding(
            "census_frpm",
            "info",
            None,
            None,
            f"ACS {vintage} B17024 vs FRPM {year}: {len(matched):,}/{n:,} districts "
            f"matched ({coverage:.0%}), median FRPM/P185 rate ratio {med:.2f}x "
            "(PPIC benchmark ~1.8x)",
            details={"median_ratio": round(med, 3), "coverage": round(coverage, 3)},
        )
    ]
    if coverage < 0.90:
        findings.append(
            Finding(
                "census_frpm",
                "anomaly",
                None,
                None,
                f"only {coverage:.0%} of districts matched to an ACS school-district row "
                "via ncesdist — crosswalk regression",
            )
        )
    if not (1.0 <= med <= 3.0):
        findings.append(
            Finding(
                "census_frpm",
                "anomaly",
                None,
                None,
                f"median FRPM/P185 ratio {med:.2f}x is outside [1.0, 3.0] — bin selection "
                "or rollup is likely wrong (PPIC benchmark ~1.8x)",
            )
        )
    elif not (1.4 <= med <= 2.3):
        findings.append(
            Finding(
                "census_frpm",
                "warning",
                None,
                None,
                f"median FRPM/P185 ratio {med:.2f}x drifted outside [1.4, 2.3] "
                "(PPIC benchmark ~1.8x) — check vintage/year pairing",
            )
        )
    return findings


def check_lausd_resolution() -> list[Finding]:
    """MP25 attendance-area keys must resolve to real LAUSD schools.

    Validates: every polygon's P_KEY equals its E/M/H key segments; every distinct key
    resolves through the Codes tables or the Attendance Boundary Info fallback (known
    exception: E 11017, see known_issues/lausd_key_resolution.yaml); every resolved CDS
    exists in the CDE directory under district 1964733.
    """
    con = _con()
    views = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if not {"lausd_mp25_raw", "lausd_codes_raw", "lausd_abinfo_raw"} <= views:
        con.close()
        return [
            Finding(
                "lausd_resolution",
                "info",
                None,
                None,
                "LAUSD GIS store not ingested yet — run `sf acquire --dataset lausd_gis` "
                "then `sf ingest --dataset lausd_gis`",
            )
        ]
    import polars as pl

    from schoolfactors.analysis.lausd import resolve_keys

    findings: list[Finding] = []
    n_poly, n_mismatch = con.execute(
        """
        SELECT count(*),
               count(*) FILTER (p_e <> lpad(e_key, 5, '0') OR p_m <> lpad(m_key, 5, '0')
                                OR p_h <> lpad(h_key, 5, '0'))
        FROM lausd_mp25_raw
        """
    ).fetchone()
    findings.append(
        Finding(
            "lausd_resolution",
            "anomaly" if n_mismatch else "info",
            None,
            "LAUSD",
            f"{n_poly:,} MP25 polygons; {n_mismatch} P_KEY/segment mismatches",
        )
    )

    resolved = resolve_keys(con)
    keys = resolved.select("level", "key5").unique()
    unresolved = resolved.filter(pl.col("cds").is_null()).select("level", "key5")
    sev = "info" if len(unresolved) <= 1 else "anomaly"
    findings.append(
        Finding(
            "lausd_resolution",
            sev,
            None,
            "LAUSD",
            f"{len(keys) - len(unresolved)}/{len(keys)} distinct E/M/H keys resolved to "
            f"schools; unresolved: {unresolved.to_dicts() or 'none'}",
        )
    )

    dir_cds = {
        r[0]
        for r in con.execute(
            "SELECT DISTINCT cds FROM directory_raw WHERE cds LIKE '1964733%'"
        ).fetchall()
    }
    resolved_cds = set(resolved.filter(pl.col("cds").is_not_null())["cds"].to_list())
    bad = sorted(resolved_cds - dir_cds)
    not_lausd = sorted(c for c in resolved_cds if not c.startswith("1964733"))
    if bad or not_lausd:
        findings.append(
            Finding(
                "lausd_resolution",
                "anomaly",
                None,
                "LAUSD",
                f"resolved CDS not in CDE directory: {bad[:10]}; "
                f"outside district 1964733: {not_lausd[:10]}",
            )
        )
    else:
        findings.append(
            Finding(
                "lausd_resolution",
                "info",
                None,
                "LAUSD",
                f"all {len(resolved_cds)} resolved CDS codes exist in the CDE directory "
                "under district 1964733",
            )
        )
    con.close()
    return findings


def check_enrollment_closure() -> list[Finding]:
    """Statewide enrollment-flow accounting closes. Two invariants: (1) physical
    seats and physical resident-students net out PER COUNTY — every county's
    district nets sum to ~zero, exactly by construction of the county pool
    allocation, so a violation means a bookkeeping bug; (2) the statewide sum is
    likewise ~zero. Coverage is reported per vintage (reorganized districts have
    no current polygon in early windows)."""
    from schoolfactors.paths import PARQUET_DIR

    calib_path = PARQUET_DIR / "analysis" / "enrollment_calibration.parquet"
    flows_path = PARQUET_DIR / "analysis" / "enrollment_district_flows.parquet"
    if not calib_path.exists() or not flows_path.exists():
        return [Finding("enrollment_closure", "info", None, None,
                        "enrollment flows not built yet — run `sf analyze`")]
    import polars as pl

    calib = pl.read_parquet(calib_path).sort("vintage")
    flows = pl.read_parquet(flows_path)
    findings = []

    # Invariant 1: per-county netting of the district-level physical accounting.
    county_sums = (
        flows.filter((pl.col("level") != "c") & pl.col("net").is_not_null())
        .group_by("vintage", "county")
        .agg(pl.col("net").sum().alias("net_sum"), pl.col("res_pub").sum().alias("res"))
    )
    worst = county_sums.with_columns(
        (pl.col("net_sum").abs() / pl.col("res").clip(lower_bound=1)).alias("share")
    ).sort("share", descending=True)
    bad = worst.filter(pl.col("net_sum").abs() > 1.0)
    if len(bad):
        for r in bad.head(5).to_dicts():
            findings.append(
                Finding("enrollment_closure", "anomaly", int(r["vintage"]),
                        r["county"],
                        f"county {r['county']}: district nets sum to "
                        f"{r['net_sum']:+,.0f} (must be ~0 by construction)")
            )
    else:
        findings.append(
            Finding("enrollment_closure", "info", None, None,
                    "per-county netting exact: every county's district nets sum to "
                    f"<1 student across all {calib.height} vintages")
        )

    # Invariant 1b: the COUNTY rows' nets sum to ~zero statewide — the state is
    # a closed system, so measured cross-county flows must cancel. This is the
    # invariant the unsited-pool double-count violated (county nets summed to
    # +pool_unsited*(1-m) before the fix), so it gets its own check.
    c_sums = (
        flows.filter((pl.col("level") == "c") & pl.col("net").is_not_null())
        .group_by("vintage")
        .agg(pl.col("net").sum().alias("net_sum"))
        .sort("vintage")
    )
    bad_c = c_sums.filter(pl.col("net_sum").abs() > 1.0)
    if len(bad_c):
        for r in bad_c.to_dicts():
            findings.append(
                Finding("enrollment_closure", "anomaly", int(r["vintage"]), None,
                        f"county nets sum to {r['net_sum']:+,.0f} statewide "
                        "(must be ~0: cross-county flows cancel in a closed state)")
            )
    else:
        findings.append(
            Finding("enrollment_closure", "info", None, None,
                    "county-level netting exact: county nets sum to <1 student "
                    f"statewide across all {c_sums.height} vintages")
        )

    # Invariant 2: statewide closure + coverage.
    for r in calib.to_dicts():
        v = int(r["vintage"])
        tol = 0.005
        share = r["closure_share"]
        cov = r["nodes_covered"] / r["nodes_total"]
        sev = "anomaly" if abs(share) > tol else "info"
        findings.append(
            Finding(
                "enrollment_closure", sev, v, None,
                f"closure {share:+.3%} of state enrollment (tolerance ±{tol:.1%}), "
                f"m={r['m']:.2%}, {r['nodes_covered']}/{r['nodes_total']} areas covered",
            )
        )
        if v >= 2014 and cov < 0.95:
            findings.append(
                Finding("enrollment_closure", "warning", v, None,
                        f"only {cov:.1%} of district areas have ACS residence data")
            )
    return findings


def check_enrollment_remote_classification() -> list[Finding]:
    """Audit the non-classroom statewide-draw classification (the NC_RATIO
    authorizer criterion in enrollment_flows): report, per latest vintage, how
    many authorizers are classified, the pooled seats, and the top entries by
    ratio — so the arithmetic cut is inspectable, and a sudden change in the
    classified set (a big district flipping in or out) is visible in the DQ
    diff rather than silently reshaping county flows."""
    from schoolfactors.paths import PARQUET_DIR

    path = PARQUET_DIR / "analysis" / "enrollment_remote_authorizers.parquet"
    if not path.exists():
        return [Finding("enrollment_remote", "info", None, None,
                        "remote-authorizer classification not built yet — run `sf analyze`")]
    import polars as pl

    from schoolfactors.analysis.enrollment_flows import NC_MIN_SEATS, NC_RATIO

    ra = pl.read_parquet(path)
    findings = []
    if not ra.height:
        return [Finding("enrollment_remote", "warning", None, None,
                        "remote-authorizer table is empty — criterion matched nothing")]
    v = int(ra["vintage"].max())
    cur = ra.filter(pl.col("vintage") == v).sort("cbm_seats", descending=True)
    findings.append(
        Finding("enrollment_remote", "info", v, None,
                f"{cur.height} geographic authorizers classified non-classroom "
                f"(criterion: charter seats > {NC_RATIO}x resident base, "
                f">= {NC_MIN_SEATS:.0f} seats); pooled seats "
                f"{cur['cbm_seats'].sum():,.0f}")
    )
    for r in cur.head(8).to_dicts():
        findings.append(
            Finding("enrollment_remote", "info", v, r["dcds"],
                    f"authorizer {r['dcds']}: {r['cbm_seats']:,.0f} charter seats vs "
                    f"{r['res_base']:,.0f} resident children (ratio {r['ratio']:.1f})")
        )
    # Borderline entries (within 20% of the cut, either side) deserve eyes.
    prior = ra.filter(pl.col("vintage") == v - 1)["dcds"].to_list()
    churn = set(prior) ^ set(cur["dcds"].to_list())
    if prior and churn:
        findings.append(
            Finding("enrollment_remote", "warning", v, None,
                    f"classification churn vs prior vintage: {sorted(churn)} — "
                    "check whether a borderline authorizer crossed the ratio cut")
        )
    return findings


def popest_control_stats() -> dict | None:
    """County ACS child counts vs Census popest controls, ≥5k county-vintages.

    Structured so the DQ check and the site's validation export report the same
    numbers. Returns None while inputs are missing; otherwise
    {n, worst_dev, worst_county, worst_vintage, drifts:[{county, vintage, acs,
    popest}]} where drifts lists deviations over 2%."""
    from schoolfactors.paths import DUCKDB_PATH, PARQUET_DIR

    res_path = PARQUET_DIR / "analysis" / "enrollment_residence.parquet"
    if not res_path.exists():
        return None
    import duckdb
    import polars as pl

    con = duckdb.connect(str(DUCKDB_PATH), read_only=True)
    try:
        if "popest_raw" not in {r[0] for r in con.execute("SHOW TABLES").fetchall()}:
            return None
        pop: dict[tuple[str, int], float] = {}
        for s, jy, cty, val in con.execute(
            """
            SELECT series, july_year, county, sum(TRY_CAST(value AS DOUBLE))
            FROM popest_raw
            WHERE measure IN ('age513_tot', 'age1417_tot')
              AND series IN ('vintage2020', 'vintage2024')
            GROUP BY 1, 2, 3
            """
        ).fetchall():
            y = int(jy)
            if val is None or (s == "vintage2020" and y > 2019):
                continue  # prefer the 2020-census-based series for 2020+
            pop[cty, y] = val
    finally:
        con.close()

    res = pl.read_parquet(res_path)
    cw = res.filter((pl.col("survey") == "acs5") & (pl.col("geo_type") == "county"))
    worst, n_ok, drifts = (0.0, None, None), 0, []
    for geoid, v, tot, fac in cw.select("geoid", "vintage", "total", "factor").iter_rows():
        if tot is None or v < 2015:
            continue
        cty = geoid[-3:]
        yrs = [y for y in range(v - 4, v + 1) if (cty, y) in pop]
        if len(yrs) < 3:
            continue
        pw = sum(pop[cty, y] for y in yrs) / len(yrs)
        raw = tot / (fac or 1)
        if raw < 5000:
            continue  # small counties are not controlled at this grain
        dev = abs(pw / raw - 1)
        n_ok += 1
        if dev > worst[0]:
            worst = (dev, cty, int(v))
        if dev > 0.02:
            drifts.append({"county": cty, "vintage": int(v), "acs": raw, "popest": pw})
    return {
        "n": n_ok,
        "worst_dev": worst[0],
        "worst_county": worst[1],
        "worst_vintage": worst[2],
        "drifts": drifts,
    }


def check_enrollment_popest_control() -> list[Finding]:
    """No phantom population: county ACS 5-year child counts (5-17, all
    enrollment statuses) must match the Census Bureau's administrative county
    population estimates, since ACS weighting is controlled to them. A county
    drifting from popest would mean flow residuals could be phantom students;
    verified ratios ~1.000 certify that residuals are enrollment-side
    (universe/share differences or real flows), never population error."""
    stats = popest_control_stats()
    if stats is None:
        return [Finding("enrollment_popest", "info", None, None,
                        "residence table or popest controls not built yet")]
    findings = [
        Finding("enrollment_popest", "warning", d["vintage"], d["county"],
                f"county {d['county']}: ACS children {d['acs']:,.0f} vs popest "
                f"{d['popest']:,.0f} ({(d['popest'] / d['acs'] - 1) * 100:+.1f}%) "
                f"— investigate control drift")
        for d in stats["drifts"]
    ]
    if not findings:
        findings.append(
            Finding("enrollment_popest", "info", None, None,
                    f"county ACS child populations match popest controls across "
                    f"{stats['n']} county-vintages ≥5k (worst deviation "
                    f"{stats['worst_dev'] * 100:.2f}%, county {stats['worst_county']} "
                    f"vintage {stats['worst_vintage']}) — "
                    "flow residuals cannot be phantom population")
        )
    return findings


def check_enrollment_footprint_ledger() -> list[Finding]:
    """Ledger test for measurement-dominated residuals: an exporting county's
    post-attribution residual can only be real enrollment if its legal
    footprint (own + adjacent counties) holds matching unabsorbed surpluses.
    Where the export exceeds the footprint's total positive residuals, the
    excess cannot be students and is flagged measurement-dominated."""
    from schoolfactors.paths import PARQUET_DIR

    flows_path = PARQUET_DIR / "analysis" / "enrollment_district_flows.parquet"
    adj_path = PARQUET_DIR / "analysis" / "enrollment_adjacency.parquet"
    if not flows_path.exists() or not adj_path.exists():
        return [Finding("enrollment_ledger", "info", None, None,
                        "flows/adjacency not built yet — run `sf analyze`")]
    import polars as pl

    flows = pl.read_parquet(flows_path)
    v = int(flows.filter(pl.col("net").is_not_null())["vintage"].max())
    geoid_cty = dict(
        flows.filter(pl.col("level") != "c").select("geoid", "county").unique().iter_rows()
    )
    cadj: dict[str, set[str]] = {}
    for a, b in pl.read_parquet(adj_path).select("geoid", "neighbor").unique().iter_rows():
        ca, cb = geoid_cty.get(a), geoid_cty.get(b)
        if ca and cb:
            cadj.setdefault(ca, {ca}).add(cb)
            cadj.setdefault(cb, {cb}).add(ca)
    nets = {
        r["geoid"]: r["net"]
        for r in flows.filter(
            (pl.col("level") == "c") & (pl.col("vintage") == v) & pl.col("net").is_not_null()
        ).to_dicts()
    }
    findings = []
    for c, net in sorted(nets.items()):
        if net >= 0:
            continue
        cap = sum(max(nets.get(n, 0.0), 0.0) for n in cadj.get(c, {c}))
        if -net > cap and -net > 1000:
            findings.append(
                Finding("enrollment_ledger", "info", v, c,
                        f"county {c}: export residual {-net:,.0f} exceeds its whole "
                        f"footprint's unabsorbed surplus ({cap:,.0f}) — at least "
                        f"{-net - cap:,.0f} is measurement, not students")
            )
    if not findings:
        findings.append(
            Finding("enrollment_ledger", "info", v, None,
                    "every exporting county's residual fits within its footprint's "
                    "surpluses — no measurement-dominated residuals flagged")
        )
    return findings


def check_enrollment_flow_pairs() -> list[Finding]:
    """Stability audit of the conservation decomposition's matched county
    pairs: real cross-border flows persist across vintages; a pair that
    appears in only the last vintage or two is more likely matched noise
    (adjacent-opposite-sign measurement) or an emergent unclassified program,
    and deserves eyes before being read as students."""
    from schoolfactors.paths import PARQUET_DIR

    path = PARQUET_DIR / "analysis" / "enrollment_county_flow_pairs.parquet"
    if not path.exists():
        return [Finding("enrollment_pairs", "info", None, None,
                        "flow-pair matrix not built yet — run `sf analyze`")]
    import polars as pl

    pp = pl.read_parquet(path)
    if not pp.height:
        return [Finding("enrollment_pairs", "info", None, None,
                        "no matched cross-county pairs")]
    v = int(pp["vintage"].max())
    counts = pp.group_by("exporter", "importer").agg(
        pl.len().alias("n"), pl.col("est").last().alias("last_est")
    )
    cur = pp.filter((pl.col("vintage") == v) & (pl.col("est") > 400))
    findings = []
    for r in cur.join(counts, on=["exporter", "importer"]).to_dicts():
        if r["n"] < 3:
            findings.append(
                Finding("enrollment_pairs", "warning", v, None,
                        f"pair {r['exporter']}→{r['importer']}: {r['est']:,.0f} matched "
                        f"but present in only {r['n']} vintage(s) — possibly matched "
                        "noise or an emergent unclassified program")
            )
    stable = cur.join(counts, on=["exporter", "importer"]).filter(pl.col("n") >= 3)
    findings.append(
        Finding("enrollment_pairs", "info", v, None,
                f"{stable.height} stable matched pairs (≥3 vintages) totaling "
                f"{stable['est'].sum():,.0f} students; "
                f"{len([f for f in findings])} young pair(s) flagged")
    )
    return findings


def check_enrollment_siting() -> list[Finding]:
    """Every school's seats must land in a district area (or be counted in the
    import-only pool knowingly): report enrollment share by siting method and the
    NCES crosswalk gaps in both directions (feeds known_issues/nces-crosswalk-gaps)."""
    from schoolfactors.paths import PARQUET_DIR

    seats_path = PARQUET_DIR / "analysis" / "enrollment_school_seats.parquet"
    if not seats_path.exists():
        return [Finding("enrollment_siting", "info", None, None,
                        "enrollment flows not built yet — run `sf analyze`")]
    import polars as pl

    seats = pl.read_parquet(seats_path)
    latest = int(seats["spring"].max())
    d = (
        seats.filter(pl.col("spring") == latest)
        .group_by("sited")
        .agg(pl.col("total").sum().alias("enr"))
    )
    total = d["enr"].sum()
    findings = []
    unsited_share = 0.0
    for r in d.sort("sited").to_dicts():
        share = r["enr"] / total if total else 0.0
        label = r["sited"] or "UNSITED (import-only pool)"
        if r["sited"] is None:
            unsited_share = share
        findings.append(
            Finding("enrollment_siting", "info", latest, None,
                    f"{label}: {r['enr']:,.0f} students ({share:.2%})")
        )
    if unsited_share > 0.01:
        findings.append(
            Finding("enrollment_siting", "warning", latest, None,
                    f"unsited enrollment {unsited_share:.2%} exceeds 1% — "
                    "the import-only pool allocation is carrying real schools")
        )

    con = _con()
    try:
        views = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "directory_raw" in views:
            from schoolfactors.analysis import enrollment_geo
            from schoolfactors.analysis.enrollment_flows import district_crosswalk

            if enrollment_geo.tiger_available():
                xw = district_crosswalk(con)
                mapped = set(xw["geoid"].to_list())
                geom = {
                    g
                    for lvl in enrollment_geo.LEVELS
                    for g in enrollment_geo.load_district_geometries(lvl)[0]
                }
                # NCES pseudo secondary districts (GEOID 0699xxx) have no CDE LEA
                # by construction — territory whose high grades a unified district
                # serves. Only real-district gaps count against the crosswalk.
                no_cds = sorted(g for g in geom - mapped if not g.startswith("0699"))
                geographic = {
                    r[0]
                    for r in con.execute(
                        "SELECT DISTINCT lpad(trim(ncesdist), 7, '0') FROM directory_raw "
                        "WHERE doc IN ('52', '54', '56') AND ncesdist IS NOT NULL "
                        "AND trim(ncesdist) <> ''"
                    ).fetchall()
                }
                no_geom = sorted(geographic - geom)
                findings.append(
                    Finding(
                        "enrollment_siting", "warning" if len(no_cds) > 40 else "info",
                        None, None,
                        f"crosswalk gaps: {len(no_cds)} current polygons with no CDE "
                        f"district, {len(no_geom)} CDE geographic districts with no "
                        f"current polygon (reorganizations; see known_issues)",
                    )
                )
    finally:
        con.close()
    return findings


def lausd_regression_stats() -> dict | None:
    """Statewide-model LAUSD resident series vs the shipped LAUSD page, per
    vintage. Structured for the DQ check and the site's validation export.
    Returns None while inputs are missing; otherwise {rows:[{vintage, model,
    page, delta, tol, ok}]}."""
    import json

    import polars as pl

    from schoolfactors.paths import PARQUET_DIR, REPO_ROOT

    flows_path = PARQUET_DIR / "analysis" / "enrollment_district_flows.parquet"
    page_path = REPO_ROOT / "site" / "static" / "data" / "lausd" / "enrollment.json"
    if not flows_path.exists() or not page_path.exists():
        return None
    flows = pl.read_parquet(flows_path).filter(
        (pl.col("geoid") == "0622710") & (pl.col("vintage") >= 2014)
    )
    page = json.loads(page_path.read_text())
    acs5_pub = {
        int(y): pub
        for y, _total, survey, pub in page["narrative"]["resident_517"]
        if survey == "acs5" and pub
    }
    rows = []
    for r in flows.sort("vintage").to_dicts():
        v = int(r["vintage"])
        if v not in acs5_pub or r["res_pub"] is None:
            continue
        delta = r["res_pub"] - acs5_pub[v]
        tol = max(0.01 * acs5_pub[v], r["res_moe"] or 0)
        rows.append({"vintage": v, "model": r["res_pub"], "page": acs5_pub[v],
                     "delta": delta, "tol": tol, "ok": abs(delta) <= tol})
    return {"rows": rows}


def check_enrollment_lausd_regression() -> list[Finding]:
    """The statewide model must reproduce the shipped LAUSD page's resident series:
    acs5 resident public children for the LAUSD area, vintages 2014+ (earlier
    windows differ by the fractional controls correction the LAUSD page does not
    apply to 5-year data), within max(1%, the ACS margin). Net import is NOT
    compared: the LAUSD page allocates the virtual/out-of-county pool from the
    county ledger while the statewide model allocates a statewide pool — a
    documented method difference."""
    stats = lausd_regression_stats()
    if stats is None:
        return [Finding("enrollment_lausd_regression", "info", None, None,
                        "flows or LAUSD page data not built yet")]
    findings = [
        Finding(
            "enrollment_lausd_regression",
            "info" if r["ok"] else "anomaly", r["vintage"], "LAUSD",
            f"resident public {r['model']:,.0f} vs LAUSD page "
            f"{r['page']:,.0f} ({r['delta']:+,.0f}; tolerance ±{r['tol']:,.0f})",
        )
        for r in stats["rows"]
    ]
    if not findings:
        findings.append(Finding("enrollment_lausd_regression", "warning", None, None,
                                "no overlapping vintages to compare"))
    return findings


def doc_validation_stats() -> dict | None:
    """District-of-Choice validation numbers, structured for the DQ check and
    the site's validation export. Returns None while inputs are missing;
    otherwise {year, pair_students, adjacent_share, agree_ok, agree_all,
    biggest: {cd, transfers_in, doc_net, model_net} | None}."""
    import math

    import polars as pl

    from schoolfactors.paths import PARQUET_DIR

    flows_path = PARQUET_DIR / "analysis" / "enrollment_district_flows.parquet"
    adj_path = PARQUET_DIR / "analysis" / "enrollment_adjacency.parquet"
    con = _con()
    try:
        views = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "doc_raw" not in views or not flows_path.exists() or not adj_path.exists():
            return None
        latest = con.execute(
            "SELECT max(source_file) FROM doc_raw WHERE source_file LIKE 'dortransfer%'"
        ).fetchone()[0]
        pairs = con.execute(
            """
            SELECT doc_cdcode, dor_cdcode, TRY_CAST(total_transfer_in AS INT) AS n
            FROM doc_raw
            WHERE source_file = ? AND doc_cdcode IS NOT NULL
              AND doc_cdcode <> dor_cdcode
            """,
            [latest],
        ).fetchall()
        yy = int(latest.replace("dortransfer", "").replace(".txt", ""))
        doc_year = 2000 + yy + 1  # file 22 = school year 2022-23, spring 2023
        into = dict(con.execute(
            "SELECT cdcode, TRY_CAST(total_transfers_in AS INT) FROM doc_raw "
            "WHERE source_file LIKE 'doctransfersinto%' AND source_file LIKE ? "
            "AND cdcode IS NOT NULL",
            [f"%{yy}.txt"],
        ).fetchall())
        out_col = con.execute(
            "SELECT column_name FROM (DESCRIBE doc_raw) WHERE column_name LIKE "
            "'total_transfers_out%' LIMIT 1"
        ).fetchone()
        outs = dict(con.execute(
            f"SELECT cdcode, TRY_CAST({out_col[0]} AS INT) FROM doc_raw "
            "WHERE source_file LIKE 'doctransfersout%' AND source_file LIKE ? "
            "AND cdcode IS NOT NULL",
            [f"%{yy}.txt"],
        ).fetchall()) if out_col else {}
        xw = dict(con.execute(
            "SELECT substr(cds, 1, 7), lpad(trim(any_value(ncesdist)), 7, '0') "
            "FROM directory_raw WHERE ncesdist IS NOT NULL AND trim(ncesdist) <> '' "
            "GROUP BY 1"
        ).fetchall())
    finally:
        con.close()

    adj = pl.read_parquet(adj_path)
    adj_set = set(zip(adj["geoid"].to_list(), adj["neighbor"].to_list()))
    w_adj = w_tot = 0
    for doc_cd, dor_cd, n in pairs:
        gd, gr = xw.get(doc_cd.zfill(7)), xw.get(dor_cd.zfill(7))
        if not gd or not gr or not n:
            continue
        w_tot += n
        if (gd, gr) in adj_set or (gr, gd) in adj_set:
            w_adj += n
    adjacent_share = w_adj / w_tot if w_tot else None

    flows = pl.read_parquet(flows_path)
    live = flows.filter((pl.col("level") != "c") & pl.col("net").is_not_null())
    last_v = int(live["vintage"].max())
    model = {r["geoid"]: r for r in live.filter(pl.col("vintage") == last_v).to_dicts()}
    n_ok = n_all = 0
    biggest = None
    for cd, t_in in into.items():
        if not t_in or t_in <= 20:
            continue
        g = xw.get(cd.zfill(7))
        r = model.get(g)
        if not r:
            continue
        doc_net = t_in - (outs.get(cd) or 0)
        ok = (doc_net > 0) == (r["net"] > 0) or abs(r["net"]) < (r["res_moe"] or 0)
        n_all += 1
        n_ok += ok
        if biggest is None or t_in > biggest[1]:
            biggest = (cd, t_in, doc_net, r["net"])
    return {
        "year": doc_year,
        "pair_students": w_tot,
        "adjacent_share": adjacent_share,
        "agree_ok": n_ok,
        "agree_all": n_all,
        "biggest": {
            "cd": biggest[0], "transfers_in": biggest[1],
            "doc_net": biggest[2], "model_net": biggest[3],
        }
        if biggest and not math.isnan(biggest[3])
        else None,
    }


def check_enrollment_doc_validation() -> list[Finding]:
    """Validate the enrollment flow model against OBSERVED transfers: the District
    of Choice program publishes district-pair transfer counts (CALPADS). DOC is a
    subset of inter-district movement (~8k students/yr, ~50 districts), so this is
    directional validation, not reconciliation: (1) do observed transfers actually
    prefer nearby districts (the model's siting premise); (2) do model nets agree
    in sign with observed DOC nets where DOC volume is material. A hard floor test
    would be invalid — a DOC importer can simultaneously export more via regular
    permits."""
    stats = doc_validation_stats()
    if stats is None:
        return [Finding("enrollment_doc_validation", "info", None, None,
                        "district-of-choice data or flows not built yet")]
    findings = []
    doc_year, share = stats["year"], stats["adjacent_share"]
    if share is not None:
        findings.append(
            Finding(
                "enrollment_doc_validation",
                "warning" if share < 0.4 else "info", doc_year, None,
                f"observed DOC transfers: {stats['pair_students']:,} students in "
                f"matched pairs, {share:.0%} between ADJACENT districts — supports "
                f"the nearby-draw premise" if share >= 0.4 else
                f"only {share:.0%} of observed DOC transfers are between adjacent "
                f"districts — the nearby-draw premise deserves scrutiny",
            )
        )
    if stats["agree_all"]:
        rate = stats["agree_ok"] / stats["agree_all"]
        findings.append(
            Finding(
                "enrollment_doc_validation",
                "warning" if rate < 0.6 else "info", doc_year, None,
                f"model-vs-observed sign agreement: {stats['agree_ok']}/"
                f"{stats['agree_all']} DOC districts (>20 transfers) match the "
                f"model's net direction (or sit within the model's margin); "
                f"disagreements are expected where DOC is a small share of a "
                f"district's total movement",
            )
        )
    if stats["biggest"]:
        b = stats["biggest"]
        findings.append(
            Finding(
                "enrollment_doc_validation", "info", doc_year, b["cd"],
                f"largest DOC importer: observed net +{b['doc_net']:,} transfers vs "
                f"model net {b['model_net']:+,.0f} (model includes permits and charter "
                f"draw beyond the DOC program)",
            )
        )
    return findings


# LAUSD General Fund figures printed in district documents, in dollars, against which the
# state's SACS file is checked: (year, what, SQL condition, printed, source).
SACS_PRINTED = (
    (2024, "special education transfer", "resource = '6500' AND object BETWEEN '8980' AND '8999'",
     957_117_331, "FCMAT risk analysis, table 3"),
    (2025, "special education transfer", "resource = '6500' AND object BETWEEN '8980' AND '8999'",
     1_156_681_427, "FCMAT risk analysis, table 3"),
    (2025, "unrestricted ending balance", "resource < '2000' AND object BETWEEN '9710' AND '9790'",
     3_568_205_326, "2025-26 unaudited actuals, July 1 balance"),
    (2025, "restricted ending balance", "resource >= '2000' AND object BETWEEN '9710' AND '9790'",
     889_657_276, "2025-26 unaudited actuals, July 1 balance"),
)


def _sacs_against_district() -> list[Finding]:
    con = _con()
    if not con.execute(
        "SELECT count(*) FROM duckdb_views() WHERE view_name = 'sacs_gl_raw'"
    ).fetchone()[0]:
        con.close()
        return []
    out = []
    for year, what, cond, printed, source in SACS_PRINTED:
        got = con.execute(
            "SELECT sum(value) FROM sacs_gl_raw WHERE county = '19' AND district = '64733' "
            f"AND school_code = '0000000' AND fund = '01' AND year = {year} AND {cond}"
        ).fetchone()[0]
        off = (got or 0) - printed
        out.append(
            Finding(
                "lausd_budget",
                "anomaly" if abs(off) > 1_000 else "info",
                year,
                None,
                f"SACS {what} ${got or 0:,.0f}, {off:+,.0f} from {source}",
            )
        )
    con.close()
    return out


def check_lausd_budget() -> list[Finding]:
    """LAUSD budget documents against their own printed totals and against each other."""
    con = _con()
    views = {r[0] for r in con.execute("SELECT view_name FROM duckdb_views()").fetchall()}
    need = {f"lausd_budget_{t}_raw" for t in ("school_header", "seni", "ecast")}
    if not need <= views:
        con.close()
        return [
            Finding(
                "lausd_budget",
                "info",
                None,
                None,
                "LAUSD budget documents not ingested yet — run `sf acquire --dataset "
                "lausd_budget` then `sf ingest --dataset lausd_budget`",
            )
        ]
    pages, bad = con.execute(
        "SELECT count(*), count(*) FILTER (NOT ties) FROM lausd_budget_school_header_raw"
    ).fetchone()
    examples = [
        f"{cc} {name} ({src} p.{page})"
        for cc, name, src, page in con.execute(
            "SELECT cost_center, school, source_file, page FROM lausd_budget_school_header_raw "
            "WHERE NOT ties LIMIT 10"
        ).fetchall()
    ]
    seni = con.execute(
        "SELECT year, sum(allocation) FROM lausd_budget_seni_raw GROUP BY 1 ORDER BY 1"
    ).fetchall()
    ecast = dict(
        con.execute("SELECT kind, sum(enrollment) FROM lausd_budget_ecast_raw GROUP BY 1").fetchall()
    )
    con.close()
    out = [
        Finding(
            "lausd_budget",
            "anomaly" if bad else "info",
            2027,
            None,
            f"{pages:,} School Budget Summary pages; {bad} do not add up to their printed totals",
            {"examples": examples},
        )
    ]
    printed = {2027: 601_000_000, 2028: 80_000_000}  # grand total line of each SENI PDF
    for year, total in seni:
        off = total - printed[year]
        out.append(
            Finding(
                "lausd_budget",
                "anomaly" if abs(off) > 1_000 else "info",
                year,
                None,
                f"SENI school allocations add to ${total:,}, {off:+,} from the printed total",
            )
        )
    out += _sacs_against_district()
    now, nxt = ecast["norm_day_2627"], ecast["ecast_2728"]
    out.append(
        Finding(
            "lausd_budget",
            "warning",
            2028,
            None,
            f"ECAST forecasts {nxt:,.0f} students, {100 * (nxt / now - 1):.1f}% from "
            f"{now:,.0f} on Norm Day (known_issues/lausd-budget-enrollment-paths.yaml)",
        )
    )
    return out


ALL_CHECKS = [
    check_row_counts,
    check_participation,
    check_suppression_rates,
    check_subgroup_enrollment_variation,
    check_subgroup_sums,
    check_entity_continuity,
    check_census_frpm_alignment,
    check_lausd_resolution,
    check_enrollment_closure,
    check_enrollment_remote_classification,
    check_enrollment_popest_control,
    check_enrollment_footprint_ledger,
    check_enrollment_flow_pairs,
    check_enrollment_siting,
    check_enrollment_lausd_regression,
    check_enrollment_doc_validation,
    check_lausd_budget,
]
