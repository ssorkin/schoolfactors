"""CDE district finance actuals (SACS) and certificated salary schedules (J-90).

Both are Access databases inside self-extracting archives. The archives are read as data
(never executed) by `ingest/sacs.py`. Links are scraped from the landing pages because CDE
reposts files under new names. Requests are widely spaced and stop at the first WAF block.

Uses its own HTTP client with a generic User-Agent (no contact address).
"""

from __future__ import annotations

import re
import time
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urljoin

import httpx
from bs4 import BeautifulSoup

from schoolfactors.acquire.base import (
    ManifestEntry,
    WafBlocked,
    load_manifest,
    save_manifest,
    sha256_file,
)
from schoolfactors.paths import RAW_DIR

USER_AGENT = "SchoolFactors/0.1 (open-source education data project)"
PAGES = {
    "sacs": "https://www.cde.ca.gov/ds/fd/fd/",
    "j90": "https://www.cde.ca.gov/ds/fd/cs/",
}
FIRST_FISCAL_YEAR = 2019  # spring year; 2018-19 onward, matching the per-pupil files
PAUSE_SECONDS = 20.0
MAGIC = (b"MZ", b"PK")  # self-extracting archive, zip; a block page has neither


def fiscal_year(url: str) -> int | None:
    """Spring year from the file name's four digits (`sacs2425.exe` → 2025)."""
    m = re.search(r"(\d{2})(\d{2})", url.rsplit("/", 1)[-1].lower().removeprefix("j90"))
    if not m or (int(m[1]) + 1) % 100 != int(m[2]):
        return None
    return 2000 + int(m[2])


def _check_block(resp: httpx.Response) -> None:
    """CDE's bot protection redirects to a block page or to a captcha, both served as 200."""
    for r in (*resp.history, resp):
        target = r.headers.get("location", "")
        if "wafalert" in target or "validate.perfdrive.com" in target:
            raise WafBlocked(f"CDE bot protection answered for {resp.history[0].url}")


def find_links(http: httpx.Client, dataset: str) -> dict[int, str]:
    page = PAGES[dataset]
    resp = http.get(page)
    _check_block(resp)
    resp.raise_for_status()
    out: dict[int, str] = {}
    for a in BeautifulSoup(resp.text, "lxml").select("a[href]"):
        url = urljoin(page, a["href"])
        name = url.rsplit("/", 1)[-1].lower()
        if not (name.startswith(dataset) and name.endswith((".exe", ".zip"))):
            continue
        year = fiscal_year(url)
        if year and year >= FIRST_FISCAL_YEAR:
            out.setdefault(year, url)
    if not out:
        raise RuntimeError(f"no {dataset} archives listed on {page}; has the page changed?")
    return out


def register_saved(dataset: str) -> list[str]:
    """Manifest entries for archives saved from a browser into data/raw/<dataset>/."""
    manifest = load_manifest(dataset)
    added = []
    for path in sorted((RAW_DIR / dataset).glob(f"{dataset}*")):
        if path.name in manifest or path.suffix.lower() not in (".exe", ".zip"):
            continue
        with path.open("rb") as f:
            if f.read(2) not in MAGIC:
                print(f"  SKIPPED {path.name}: not an archive")
                continue
        manifest[path.name] = _entry(
            dataset, path, PAGES[dataset], "saved by hand from a browser; linked from this page"
        )
        added.append(path.name)
        print(f"  registered {path.name}")
    if added:
        save_manifest(dataset, manifest)
    return added


def _entry(dataset: str, path: Path, url: str, note: str) -> dict:
    return ManifestEntry(
        dataset=dataset,
        filename=path.name,
        url=url,
        sha256=sha256_file(path),
        size=path.stat().st_size,
        downloaded_at=datetime.now(UTC).isoformat(timespec="seconds"),
        note=note,
    ).__dict__


def _fetch(http: httpx.Client, dataset: str, url: str, note: str) -> None:
    name = url.rsplit("/", 1)[-1]
    dest = RAW_DIR / dataset / name
    manifest = load_manifest(dataset)
    entry = manifest.get(name)
    if (
        entry
        and entry["url"] in (url, PAGES[dataset])
        and dest.exists()
        and dest.stat().st_size == entry["size"]
    ):
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    try:
        with http.stream("GET", url) as resp:
            _check_block(resp)
            resp.raise_for_status()
            with tmp.open("wb") as f:
                for chunk in resp.iter_bytes(1 << 20):
                    f.write(chunk)
        with tmp.open("rb") as f:
            if f.read(2) not in MAGIC:
                raise WafBlocked(f"not an archive (block page?) at {url}")
        tmp.rename(dest)
    finally:
        tmp.unlink(missing_ok=True)
    manifest[name] = _entry(dataset, dest, url, note)
    save_manifest(dataset, manifest)
    print(f"  ok {name} ({dest.stat().st_size:,} bytes)", flush=True)
    time.sleep(PAUSE_SECONDS)


def acquire(dataset: str) -> None:
    page = PAGES[dataset]
    register_saved(dataset)
    with httpx.Client(
        headers={"User-Agent": USER_AGENT},
        follow_redirects=True,
        timeout=httpx.Timeout(30.0, read=180.0),
    ) as http:
        try:
            found = find_links(http, dataset)
            print(f"  {dataset}: {len(found)} files listed since 2018-19", flush=True)
            time.sleep(PAUSE_SECONDS / 2)
            for year in sorted(found, reverse=True):
                note = f"fiscal year {year - 1}-{year % 100:02d}; linked from {page}"
                _fetch(http, dataset, found[year], note)
        except httpx.TooManyRedirects as exc:
            raise WafBlocked(f"redirect loop (WAF block) for {dataset}") from exc
