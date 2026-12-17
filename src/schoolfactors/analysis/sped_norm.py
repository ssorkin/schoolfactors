"""Special education teachers the district's class size table calls for, as a range.

The district counts students in special day classes at each school but not by program, and
class size depends on the program. The state counts students by disability and setting, but
only districtwide. So the state's mix of disabilities sets the average class size, and the
range covers programs the data can't tell apart (autism classes have 6 or 9 students).
"""

from __future__ import annotations

import math


def average_size(mix: dict[str, float], sizes: dict[str, list[int]], which: int) -> float:
    """Students per teacher for a mix of disabilities: total students over total teachers."""
    return sum(mix.values()) / sum(n / sizes[d][which] for d, n in mix.items())


def teachers(schools: list[dict], mix: dict[str, float], speech: float, t: dict) -> dict:
    """Teachers by type: [every class full at the larger size, classes rounded up by school
    at the smaller size].

    `schools` rows have `day` (special day students by grade band), `pre` (special education
    preschool), `regular` (state count in regular classes 40% of the day or more) and `apart`
    (state count in other K-12 settings). `speech` is the share of `regular` whose disability
    is speech only; speech therapists serve them, not resource teachers.
    """
    small, large = (average_size(mix, t["day"], i) for i in (0, 1))
    # The district counts a student as special day at half the day, the state at 60%. The
    # difference comes out of the state's regular class count.
    n_day = sum(sum(s["day"]) for s in schools)
    overlap = n_day - sum(s["apart"] for s in schools)
    n_regular = sum(s["regular"] for s in schools)
    share = (n_regular - overlap) / n_regular * (1 - speech)
    n_pre = sum(s["pre"] for s in schools)

    def rounded(counts, size: float) -> int:
        return sum(math.ceil(n / size - 1e-9) for n in counts)

    out = {
        "day": [n_day / large, rounded((n for s in schools for n in s["day"]), small)],
        "preschool": [n_pre / t["preschool"][1],
                      rounded((s["pre"] for s in schools), t["preschool"][0])],
        "resource": [n_regular * share / t["resource"],
                     rounded((s["regular"] * share for s in schools), t["resource"])],
    }
    return {
        "teachers": {k: [round(v) for v in pair] for k, pair in out.items()},
        "total": [round(sum(pair[i] for pair in out.values())) for i in (0, 1)],
        "students": {"day": round(n_day), "preschool": round(n_pre),
                     "resource": round(n_regular * share)},
        "class_size": [round(small, 1), round(large, 1)],
    }
