"""A link's redirects in the kernel (kernel.py _open without ``trusted``): followed only when the URL is https on a
listed host, each hop https to a public host the app's reader doesn't block; no hop's address (a signed query) in any
result or message. No network: urllib's transport is mocked, names resolve here."""

from __future__ import annotations

import io
import re
import socket
import traceback
import urllib.request
from email.message import Message
from pathlib import Path
from urllib.error import URLError
from urllib.response import addinfourl

import pytest

import sclab_web.kernel as k
from test_url_guard import DETAILS

ROOT = Path(__file__).resolve().parents[2]
DATA = b"cells" * 100
LINK = "https://huggingface.co/datasets/lab/atlas/resolve/main/atlas.h5ad"
SIG = "X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=0123secretsignature&X-Amz-Credential=secretcredential"
CDN = f"https://cdn.example.com/blobs/abc?{SIG}"
SECRETS = ("secretsignature", "secretcredential", "X-Amz", "cdn.example.com/blobs")
PRIVATE_NAMES = {"rebind.example.com": "10.0.0.7"}


class Web:
    """url → (status, Location or body) or an exception to raise; ``asked``: every URL requested."""

    def __init__(self):
        self.pages: dict = {}
        self.asked: list[str] = []

    def open(self, handler, http_class, req, **_kw):
        url = req.full_url
        self.asked.append(url)
        page = self.pages.get(url, (200, DATA))
        if isinstance(page, BaseException):
            raise page
        status, value = page
        headers = Message()
        body = b""
        if 300 <= status < 400:
            headers["Location"] = value
        else:
            body = value
            headers["Content-Length"] = str(len(body))
        r = addinfourl(io.BytesIO(body), headers, url, status)
        r.msg = "mocked"
        return r


@pytest.fixture()
def web(monkeypatch, tmp_path):
    for name in ("http_proxy", "https_proxy", "all_proxy", "no_proxy"):
        monkeypatch.delenv(name, raising=False)
        monkeypatch.delenv(name.upper(), raising=False)

    def resolve(host, port, *a, **kw):
        ip = PRIVATE_NAMES.get(host) or (host.strip("[]") if re.fullmatch(r"[0-9.]+|\[?[0-9a-f:]+\]?", host) else "93.184.216.34")
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port))]

    monkeypatch.setattr(socket, "getaddrinfo", resolve)
    w = Web()
    monkeypatch.setattr(urllib.request.AbstractHTTPHandler, "do_open", lambda handler, http_class, req, **kw: w.open(handler, http_class, req, **kw))
    monkeypatch.setattr(k, "_ROOT", [str(tmp_path)])
    return w


def get(url, tmp_path, trusted=False):
    part = tmp_path / "part"
    part.unlink(missing_ok=True)
    k._get(url, str(part), lambda *_: None, trusted)
    return part.read_bytes()


def clean(text: str):
    for s in SECRETS:
        assert s not in text, text


def refused(url, tmp_path, reason):
    with pytest.raises(k.HTTPError) as e:
        get(url, tmp_path)
    assert str(e.value) == f"Can't download {k._url_name(url)} · {DETAILS[reason]}"
    assert e.value.__notes__ == [f"Could not download {k._url_name(url)}: {reason}"]
    clean("".join(traceback.format_exception(e.value)))


@pytest.mark.parametrize(
    "url",
    [
        LINK,
        "https://ndownloader.figshare.com/files/1.h5ad",
        "https://figshare.com/ndownloader/files/1.h5ad",
        "https://zenodo.org/api/records/1/files/a.h5ad/content",
        "https://github.com/lab/data/releases/download/v1/a.h5ad",
        "https://HuggingFace.co/a.h5ad",
    ],
)
def test_listed_hosts_follow(web, tmp_path, url):
    web.pages[url] = (302, CDN)
    assert get(url, tmp_path) == DATA
    assert web.asked == [url, CDN]


@pytest.mark.parametrize(
    "url",
    [
        "https://data.example.org/a.h5ad",
        "https://huggingface.co.evil.example.com/a.h5ad",
        "https://evilhuggingface.co/a.h5ad",
        "https://huggingface.co@data.example.org/a.h5ad",
        "http://huggingface.co/a.h5ad",
    ],
)
def test_other_hosts_refuse_a_redirect(web, tmp_path, url):
    web.pages[url] = (302, "https://cdn.example.com/a.h5ad")
    if "@" in url:  # urllib connects to "huggingface.co@data.example.org" as written: whatever it does, no hop
        with pytest.raises(Exception):  # noqa: B017
            get(url, tmp_path)
    else:
        refused(url, tmp_path, "redirect refused · only some hosts may redirect")
    assert "https://cdn.example.com/a.h5ad" not in web.asked


@pytest.mark.parametrize(
    ("target", "reason"),
    [
        ("https://127.0.0.1/a", "redirect to a private address refused"),
        ("https://169.254.169.254/latest/meta-data/", "redirect to a private address refused"),
        ("https://[::1]/a", "redirect to a private address refused"),
        ("https://rebind.example.com/a", "redirect to a private address refused"),
        ("https://10.0.0.1.nip.io/a", "redirect to a blocked address refused"),
        ("https://data.internal/a", "redirect to a blocked address refused"),
        ("https://metadata/a", "redirect to a blocked address refused"),
        ("https://93.184.216.34/a", "redirect to a blocked address refused"),
        ("https://user:pw@cdn.example.com/a", "redirect to a blocked address refused"),
        ("http://cdn.example.com/a", "redirect from https to http refused"),
        ("ftp://cdn.example.com/a", "redirect to a non-http(s) URL refused"),
    ],
)
def test_every_hop_is_checked(web, tmp_path, target, reason):
    target = f"{target}?{SIG}"
    middle = "https://cdn.example.com/one"
    for pages, asked in (({LINK: (302, target)}, [LINK]), ({LINK: (302, middle), middle: (307, target)}, [LINK, middle])):
        web.pages, web.asked = dict(pages), []
        refused(LINK, tmp_path, reason)
        assert web.asked == asked  # the refused address was never asked
    assert list(tmp_path.glob("part*")) == []


def test_no_hop_address_in_errors(web, tmp_path):
    web.pages = {LINK: (302, CDN), CDN: (403, f"<Error><Code>AccessDenied</Code><Resource>{CDN}</Resource></Error>".encode())}
    with pytest.raises(k.HTTPError) as e:
        get(LINK, tmp_path)
    assert str(e.value) == "Can't download atlas.h5ad · HTTP 403"
    assert e.value.__notes__ == [f"Could not download {LINK}: HTTP 403"]
    clean("".join(traceback.format_exception(e.value)))
    for failure in (URLError(f"no route to {CDN}"), ValueError(f"URL can't contain control characters. '/blobs/abc?{SIG}'"), OSError(CDN)):
        web.pages = {LINK: (302, CDN), CDN: failure}
        with pytest.raises(k.Unreachable) as u:
            get(LINK, tmp_path)
        assert str(u.value) == "The kernel can't reach huggingface.co"
        assert u.value.__suppress_context__
        probe = k.source_probe(LINK)
        assert probe["ok"] is False
        clean(str(probe))


def test_fetch_url_probe_and_files(web, tmp_path):
    web.pages[LINK] = (302, CDN)
    assert k.source_probe(LINK) == {"ok": True, "status": 200, "bytes": len(DATA), "reason": ""}
    st = k.fetch_url(LINK, key="abcdef12")
    assert (tmp_path / st["path"]).read_bytes() == DATA and st["name"] == "atlas.h5ad"
    clean(str(st))
    files = k.fetch_files([{"name": "matrix.mtx.gz", "url": LINK}], "mtx", key="abcdef34")
    assert files["bytes"] == len(DATA)
    clean(str(files))
    other = "https://data.example.org/a.h5ad"
    web.pages[other] = (302, CDN)
    assert k.source_probe(other)["reason"] == "redirect refused · only some hosts may redirect"
    # the user's own address (typed in the app): as before
    assert k.source_probe(other, trusted=True)["ok"] is True


def _names(ts: str, const: str) -> list[str]:
    body = re.search(rf"const {const}\b[^=]*=\s*(?:Object\.freeze\()?\[(.*?)\]", ts, re.S)
    assert body, const
    return re.findall(r"'([^']*)'", body.group(1))


def test_same_lists_as_the_app():
    app = (ROOT / "src/lib/urlArgs.ts").read_text()
    address = (ROOT / "packages/anndata-zarr/src/address.ts").read_text()
    assert list(k.REDIRECT_HOSTS) == _names(app, "REDIRECT_HOSTS")
    assert list(k._PRIVATE_SUFFIXES) == _names(address, "PRIVATE_SUFFIXES")
    assert list(k._BLOCKED_HOSTS) == _names(address, "DEFAULT_BLOCKED")
