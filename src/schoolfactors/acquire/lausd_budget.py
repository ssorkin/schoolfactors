"""LAUSD budget documents: interim reports, board decks, per-school budgets, rate sheets.

lausd.org pages refuse scripted requests, so file links are collected in a browser into
`curated/lausd_budget_links.yaml`; the files themselves sit on public file hosts that
serve ordinary downloads. Two board documents could only be saved by hand and are listed
under `manual:`; they get manifest entries pointing at their original address.

Uses its own HTTP client with a generic User-Agent (no contact address).
"""

from __future__ import annotations

import time
from datetime import UTC, datetime

import httpx
import yaml

from schoolfactors.acquire.base import (
    ManifestEntry,
    load_manifest,
    save_manifest,
    sha256_file,
)
from schoolfactors.paths import RAW_DIR, REPO_ROOT

DATASET = "lausd_budget"
LINKS = REPO_ROOT / "curated" / "lausd_budget_links.yaml"
USER_AGENT = "SchoolFactors/0.1 (open-source education data project)"
# First bytes every real file of the type must carry; a block page has neither.
MAGIC = {".pdf": b"%PDF", ".xlsx": b"PK"}


def _record(manifest: dict, name: str, url: str, note: str) -> None:
    path = RAW_DIR / DATASET / name
    manifest[name] = ManifestEntry(
        dataset=DATASET,
        filename=name,
        url=url,
        sha256=sha256_file(path),
        size=path.stat().st_size,
        downloaded_at=datetime.now(UTC).isoformat(timespec="seconds"),
        note=note,
    ).__dict__
    save_manifest(DATASET, manifest)


def acquire() -> None:
    raw = RAW_DIR / DATASET
    raw.mkdir(parents=True, exist_ok=True)
    spec = yaml.safe_load(LINKS.read_text())
    manifest = load_manifest(DATASET)
    with httpx.Client(
        headers={"User-Agent": USER_AGENT}, follow_redirects=True, timeout=180
    ) as http:
        for src in spec["sources"]:
            for name, tail in src["files"].items():
                url = src["base"] + tail
                dest = raw / name
                entry = manifest.get(name)
                if (
                    entry
                    and entry["url"] == url
                    and dest.exists()
                    and dest.stat().st_size == entry["size"]
                ):
                    continue
                try:
                    resp = http.get(url)
                    resp.raise_for_status()
                except httpx.HTTPError as exc:
                    print(f"  FAILED {name}: {exc}")
                    continue
                if not resp.content.startswith(MAGIC[dest.suffix]):
                    print(f"  FAILED {name}: response is not a {dest.suffix} file")
                    continue
                dest.write_bytes(resp.content)
                _record(manifest, name, url, f"linked from {src['page']}")
                print(f"  ok {name} ({dest.stat().st_size:,} bytes)")
                time.sleep(1.5)
    for name, url in spec["manual"].items():
        dest = raw / name
        if not dest.exists():
            print(f"  MISSING (save from a browser): {name}\n    {url}")
        elif manifest.get(name, {}).get("size") != dest.stat().st_size:
            _record(manifest, name, url, "saved by hand from a browser; host refuses scripts")
            print(f"  registered {name}")
