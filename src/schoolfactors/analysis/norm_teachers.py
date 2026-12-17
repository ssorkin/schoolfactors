"""Teachers a school earns from its enrollment, by the district's own norm tables.

Follows the "Simulator Norming" sheet of the 2027-28 ECAST position simulator, so the same
formula can be run on this fall's Norm Day enrollment and on next year's forecast.
"""

from __future__ import annotations

import math

GROUP = {
    "PHBAO": "phbao", "Desegregated/Receiver": "receiver", "Magnet 1": "mag1", "Magnet 2": "mag2",
}


def look_up(table: list, n: float) -> float:
    """Positions for `n` students: the last band that starts at or below n."""
    got = 0.0
    for lo, _, fte in table:
        if lo > n:
            break
        got = fte
    return got


def norm_teachers(row: dict, tables: dict[str, list]) -> dict[str, float]:
    """Teachers by grade band for one cost center's enrollment by grade."""
    g = GROUP[row["norm_category"]]
    magnet = g.startswith("mag")
    primary = row["tk"] + row["k"] + row["g1"] + row["g2"] + row["g3"]
    seats = min(math.ceil(row["tk"] / 20) * 20, primary)  # spare TK seats take other grades
    k3 = primary - seats
    sixth = row["g6"] if row["sixth_elem"] else 0
    g46 = row["g4"] + row["g5"] + sixth
    g68 = row["g6"] - sixth + row["g7"] + row["g8"]
    g910, g1112 = row["g9"] + row["g10"], row["g11"] + row["g12"]
    out = {
        "tk": math.ceil(seats / 20),
        # The state's class size money sets the K-3 allotment at every school.
        "k3": look_up(tables["k3_state"], k3),
        "g46": look_up(tables[f"g45_{g}"], g46),
        "g68": look_up(tables[f"g68_{g}"], g68),
    }
    if magnet:
        out["g912"] = look_up(tables[f"g912_{g}"], g910 + g1112)
    else:
        out["g912"] = (
            look_up(tables["g910_district"], g910)
            + look_up(tables["g1112_district"], g1112)
            + look_up(tables[f"g910_csr_{g}"], g910)
        )
    return out
