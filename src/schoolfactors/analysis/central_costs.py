"""Estimate each campus's share of LAUSD's central costs.

LAUSD reports nearly the same central amount per student at every school (CDE's ESSA
per-pupil file, 2024-25), so the reported figure says nothing about which schools the
services reach. This divides the same total by what plausibly drives each cost. It is an
estimate: the district does not publish what the central amount contains.
"""

from __future__ import annotations

# Part → what divides it among schools.
PARTS = {
    "admin": "students",
    "support": "students",
    "buildings": "seats",
    "busing": "magnet",
    "sped_busing": "sped",
    "sped_support": "sped",
}


def part_sizes(gl: dict[tuple[str, bool], float], held: dict[str, float]) -> dict[str, float]:
    """District spending ($) outside school budgets, by part.

    gl: (SACS function, is special education) → General Fund spending, objects 1000-5999.
    held: what school budgets already hold for custodians, coordinators and special
    education coordinators; it is taken out so it is not counted twice.
    """

    def total(functions: tuple[str, ...], sped: bool | None = None) -> float:
        return sum(
            v for (f, s), v in gl.items() if f.startswith(functions) and sped in (None, s)
        )

    return {
        "admin": total(("7",)),
        "support": total(("2100",), False) - held["coordinators"],
        "buildings": total(("8100",)) - held["custodians"],
        "busing": total(("3600",), False),
        "sped_busing": total(("3600",), True),
        "sped_support": total(("2100", "2490"), True) - held["sped_coordinators"],
    }


def allocate(
    schools: dict[str, dict[str, float]], sizes: dict[str, float], pool: float
) -> dict[str, dict[str, float]]:
    """Divide pool ($) among schools: parts in proportion to sizes, each by its driver."""
    whole = sum(sizes.values())
    driven = {d: sum(s[d] for s in schools.values()) for d in set(PARTS.values())}
    return {
        key: {p: pool * sizes[p] / whole * s[d] / driven[d] for p, d in PARTS.items()}
        for key, s in schools.items()
    }
