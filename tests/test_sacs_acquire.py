"""CDE finance downloads: link discovery and refusal to mistake a block page for data."""

from __future__ import annotations

import httpx
import pytest

from schoolfactors.acquire import sacs
from schoolfactors.acquire.base import WafBlocked


def _client(handler):
    return httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=True)


def test_links_are_scraped_with_whatever_name_cde_uses():
    html = """<a href="https://www3.cde.ca.gov/x/sacs2425-v2.exe">a</a>
              <a href="/x/sacs1819.exe">b</a> <a href="/x/sacs1415.exe">too old</a>
              <a href="/x/alt2425data.exe">other data</a> <a href="sacsreadme2425.asp">c</a>"""
    http = _client(lambda req: httpx.Response(200, text=html))
    assert sacs.find_links(http, "sacs") == {
        2025: "https://www3.cde.ca.gov/x/sacs2425-v2.exe",
        2019: "https://www.cde.ca.gov/x/sacs1819.exe",
    }


def test_captcha_redirect_is_a_block():
    def handler(req):
        if "perfdrive" in req.url.host:
            return httpx.Response(200, text="Radware Captcha Page")
        return httpx.Response(302, headers={"location": "https://validate.perfdrive.com/?x=1"})

    with pytest.raises(WafBlocked):
        sacs.find_links(_client(handler), "sacs")


def test_empty_listing_is_an_error():
    with pytest.raises(RuntimeError, match="no j90 archives"):
        sacs.find_links(_client(lambda req: httpx.Response(200, text="<p>hi</p>")), "j90")


def test_hand_saved_archives_are_registered_and_web_pages_are_not(tmp_path, monkeypatch):
    saved = {}
    monkeypatch.setattr(sacs, "RAW_DIR", tmp_path)
    monkeypatch.setattr(sacs, "load_manifest", lambda d: {})
    monkeypatch.setattr(sacs, "save_manifest", lambda d, m: saved.update(m))
    (tmp_path / "sacs").mkdir()
    (tmp_path / "sacs" / "sacs2425.exe").write_bytes(b"MZ data")
    (tmp_path / "sacs" / "sacs2324.exe").write_bytes(b"<html>blocked")
    assert sacs.register_saved("sacs") == ["sacs2425.exe"]
    assert list(saved) == ["sacs2425.exe"]
