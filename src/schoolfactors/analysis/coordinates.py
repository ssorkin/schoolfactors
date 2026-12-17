"""Named correction: school map points that CDE's directory gets wrong."""

from __future__ import annotations

import yaml

from schoolfactors.paths import REPO_ROOT

CURATED = REPO_ROOT / "curated" / "school_coordinates.yaml"


def corrected_points() -> dict[str, tuple[float, float]]:
    """cds → (lat, lng) from the cited list; see known_issues/cde-directory-wrong-coordinates."""
    return {e["cds"]: tuple(e["ll"]) for e in yaml.safe_load(CURATED.read_text())}
