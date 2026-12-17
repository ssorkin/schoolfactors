"""Schools that share one site, for the LAUSD budget game's closures.

The list is curated (curated/lausd_campuses.yaml); addresses only check that it is complete.
"""

from __future__ import annotations

import re
from itertools import combinations

import yaml

from schoolfactors.paths import REPO_ROOT

CURATED = REPO_ROOT / "curated" / "lausd_campuses.yaml"
DIRECTIONS = {"N", "S", "E", "W", "NORTH", "SOUTH", "EAST", "WEST"}


def shared_campuses() -> dict[str, str]:
    """cds → name of the campus it shares with another school."""
    out: dict[str, str] = {}
    for entry in yaml.safe_load(CURATED.read_text()):
        for cds in entry["schools"]:
            if cds in out:
                raise ValueError(f"{cds} is listed on two campuses")
            out[cds] = entry["name"]
    return out


def address_key(street: str | None, zipcode: str | None) -> tuple[str, str, str] | None:
    """House number, first word of the street name and ZIP, so that "24300 S Western Ave"
    and "24300 Western Avenue" match."""
    words = re.sub(r"[^A-Z0-9 ]", " ", (street or "").upper()).split()
    if len(words) < 2 or not words[0][0].isdigit():
        return None
    name = [w for w in words[1:] if w not in DIRECTIONS]
    return (words[0], name[0], (zipcode or "")[:5]) if name else None


def check_complete(addresses: dict[str, set], campus: dict[str, str]) -> None:
    """Stop if two schools share an address but aren't listed as one campus."""
    missed = [
        (a, b)
        for a, b in combinations(sorted(addresses), 2)
        if addresses[a] & addresses[b]
        and (campus.get(a) is None or campus.get(a) != campus.get(b))
    ]
    if missed:
        raise ValueError(f"schools share an address but not a campus in {CURATED.name}: {missed}")


def add_campuses(con, schools: list[dict]) -> None:
    """Set `campus` (shared site's name) and `also` (other schools there, not in the game)."""
    campus = shared_campuses()
    ours = {s["cds"] for s in schools if s["cds"]}
    if unknown := set(campus) - ours:
        raise ValueError(f"campus list names schools the game doesn't have: {unknown}")
    addresses: dict[str, set] = {cds: set() for cds in ours}
    for cds, street, zipcode in con.execute(
        "SELECT cde_cds_code, street_address, zip_code FROM lausd_locx_raw"
    ).fetchall():
        if cds in ours and (key := address_key(street, zipcode)):
            addresses[cds].add(key)
    others: dict[tuple, list[str]] = {}
    for cds, name, street, zipcode, virtual in con.execute(
        """
        SELECT cdscode, school, street, zip, virtual FROM directory_raw
        WHERE statustype = 'Active' AND county = 'Los Angeles' AND school IS NOT NULL
        ORDER BY school
        """
    ).fetchall():
        key = address_key(street, zipcode)
        if key and cds in ours:
            addresses[cds].add(key)
        elif key and virtual != "V" and "Virtual" not in name:
            others.setdefault(key, []).append(name)
    check_complete(addresses, campus)
    for s in schools:
        s["campus"] = campus.get(s["cds"])
        s["also"] = sorted({n for key in addresses.get(s["cds"], ()) for n in others.get(key, [])})
