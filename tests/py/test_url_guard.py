"""Which URLs the kernel reads (kernel.py _open): public addresses only unless the user typed the URL (``trusted``),
every redirect hop checked, never https to http. Local servers only: one on 127.0.0.2 plays the public internet (the
names a.test and b.test resolve to it, and it is counted as public), one on 127.0.0.1 the private network."""

from __future__ import annotations

import http.server
import shutil
import socket
import ssl
import subprocess
import threading
from urllib.parse import parse_qs, urlsplit

import pytest

import sclab_web.kernel as k

PUBLIC = "127.0.0.2"
DATA = b"cells" * 100
SECRET = "sig=not-for-messages"
# the raw reason (the log's) → what the app shows
DETAILS = {
    "private address refused": "Private address blocked",
    "redirect to a private address refused": "Redirects to a blocked address",
    "redirect to a blocked address refused": "Redirects to a blocked address",
    "redirect from https to http refused": "Redirects to a blocked address",
    "redirect to a non-http(s) URL refused": "Redirects to a blocked address",
    "redirect refused · only some hosts may redirect": "Redirects elsewhere · use the direct address",
    "too many redirects": "Too many redirects",
}


class Server(http.server.ThreadingHTTPServer):
    """/r?to=URL redirects there, /loop redirects to itself, /hop/N redirects N times; anything else is DATA."""

    def __init__(self, host: str, context: ssl.SSLContext | None = None):
        super().__init__((host, 0), Handler)
        if context is not None:
            self.socket = context.wrap_socket(self.socket, server_side=True)
        self.seen: list[str] = []
        threading.Thread(target=self.serve_forever, daemon=True).start()

    @property
    def port(self) -> int:
        return self.server_address[1]


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        self.server.seen.append(self.path)
        u = urlsplit(self.path)
        to = None
        if u.path == "/r":
            to = parse_qs(u.query)["to"][0]
        elif u.path == "/loop":
            to = self.path
        elif u.path.startswith("/hop/") and int(u.path[5:]) > 0:
            to = f"/hop/{int(u.path[5:]) - 1}"
        if to is not None:
            self.send_response(302)
            self.send_header("Location", to)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Length", str(len(DATA)))
        self.end_headers()
        self.wfile.write(DATA)

    do_HEAD = do_GET


@pytest.fixture(autouse=True)
def network(monkeypatch):
    for name in ("http_proxy", "https_proxy", "all_proxy", "no_proxy"):
        monkeypatch.delenv(name, raising=False)
        monkeypatch.delenv(name.upper(), raising=False)
    resolve, public = socket.getaddrinfo, k._public_address
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, *a, **kw: resolve(PUBLIC if host in ("a.test", "b.test") else host, *a, **kw))
    monkeypatch.setattr(k, "_public_address", lambda ip: ip == PUBLIC or public(ip))
    # the redirect checks on plain local servers: without trusted, as from a listed host to a public name (which hosts
    # are listed and which names are blocked: test_url_redirects.py)
    monkeypatch.setattr(k, "_may_redirect", lambda url: True)
    monkeypatch.setattr(k, "_public_name", lambda url: True)


@pytest.fixture()
def servers():
    public, private = Server(PUBLIC), Server("127.0.0.1")
    yield public, private
    for s in (public, private):
        s.shutdown()
        s.server_close()


def get(url, tmp_path, trusted=False):
    part = tmp_path / "part"
    part.unlink(missing_ok=True)
    k._get(url, str(part), lambda *_: None, trusted)
    return part.read_bytes()


def refused(url, tmp_path, reason, trusted=False):
    with pytest.raises(k.HTTPError) as e:
        get(url, tmp_path, trusted)
    assert str(e.value) == f"Can't download {k._url_name(url)} · {DETAILS[reason]}"
    assert e.value.__notes__ == [f"Could not download {k._url_name(url)}: {reason}"]  # the log's
    assert SECRET not in str(e.value)


def test_public_addresses():
    for ip in (
        "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.100.100.200", "0.0.0.0", "224.0.0.1", "240.0.0.1", "255.255.255.255",
        "::1", "::", "fe80::1", "fe80::1%eth0", "fc00::1", "fd00:ec2::254", "ff02::1", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "::ffff:10.0.0.1",
        "64:ff9b::a9fe:a9fe", "64:ff9b:1::1", "2002:7f00:1::", "::127.0.0.1",
    ):  # fmt: skip
        assert not k._public_address(ip), ip
    for ip in ("8.8.8.8", "93.184.216.34", "2606:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808"):
        assert k._public_address(ip), ip


def test_public_redirect_allowed(servers, tmp_path):
    public, _ = servers
    url = f"http://a.test:{public.port}/r?to=http://b.test:{public.port}/d.h5ad"
    assert get(url, tmp_path) == DATA
    assert public.seen[-1] == "/d.h5ad"


@pytest.mark.parametrize("host", ["127.0.0.1", "localhost", "[::1]", "[::ffff:127.0.0.1]", "10.0.0.1", "192.168.0.1", "169.254.169.254", "2130706433"])
def test_strict_refuses_private(servers, tmp_path, host):
    public, private = servers
    target = f"http://{host}:{private.port}/d.h5ad?{SECRET}"
    refused(target, tmp_path, "private address refused")
    refused(f"http://a.test:{public.port}/r?to={target}", tmp_path, "redirect to a private address refused")
    assert private.seen == [] and len(public.seen) == 1


def test_strict_checks_the_connected_address(servers, tmp_path, monkeypatch):
    """DNS rebinding: public when checked, private when connected. Nothing is sent."""
    _, private = servers
    resolve, asked = socket.getaddrinfo, []

    def rebinding(host, *a, **kw):
        if host != "rebind.test":
            return resolve(host, *a, **kw)
        asked.append(host)
        return resolve(PUBLIC if len(asked) == 1 else "127.0.0.1", *a, **kw)

    monkeypatch.setattr(socket, "getaddrinfo", rebinding)
    refused(f"http://rebind.test:{private.port}/d.h5ad", tmp_path, "private address refused")
    assert len(asked) == 2 and private.seen == []


def test_redirect_limit(servers, tmp_path):
    public, _ = servers
    base = f"http://a.test:{public.port}"
    for trusted in (False, True):
        public.seen.clear()
        assert get(f"{base}/hop/5", tmp_path, trusted) == DATA
        refused(f"{base}/hop/6", tmp_path, "too many redirects", trusted)
        public.seen.clear()
        refused(f"{base}/loop", tmp_path, "too many redirects", trusted)
        assert len(public.seen) == 1 + k.MAX_REDIRECTS


def test_redirect_to_another_scheme(servers, tmp_path):
    public, _ = servers
    for trusted in (False, True):
        refused(f"http://a.test:{public.port}/r?to=ftp://b.test/d.h5ad", tmp_path, "redirect to a non-http(s) URL refused", trusted)


@pytest.mark.skipif(shutil.which("openssl") is None, reason="openssl makes the test certificate")
def test_https_is_never_downgraded(servers, tmp_path, monkeypatch):
    public, _ = servers
    crt, key = tmp_path / "test.crt", tmp_path / "test.key"
    subprocess.run(
        ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=a.test",
         "-addext", "subjectAltName=DNS:a.test,DNS:b.test", "-keyout", str(key), "-out", str(crt)],
        check=True, capture_output=True,
    )  # fmt: skip
    monkeypatch.setenv("SSL_CERT_FILE", str(crt))
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(crt, key)
    tls = Server(PUBLIC, context)
    try:
        base = f"https://a.test:{tls.port}"
        for trusted in (False, True):
            public.seen.clear()
            assert get(f"{base}/r?to=https://b.test:{tls.port}/d.h5ad", tmp_path, trusted) == DATA
            refused(f"{base}/r?to=http://b.test:{public.port}/d.h5ad", tmp_path, "redirect from https to http refused", trusted)
            assert public.seen == []
            # http to https is fine
            assert get(f"http://a.test:{public.port}/r?to={base}/d.h5ad", tmp_path, trusted) == DATA
    finally:
        tls.shutdown()
        tls.server_close()


def test_trusted(servers, tmp_path):
    public, private = servers
    local = f"http://127.0.0.1:{private.port}"
    assert get(f"{local}/d.h5ad", tmp_path, True) == DATA
    # a local URL may redirect on the local network, or out of it
    assert get(f"{local}/r?to=http://localhost:{private.port}/d.h5ad", tmp_path, True) == DATA
    assert get(f"{local}/r?to=http://a.test:{public.port}/d.h5ad", tmp_path, True) == DATA
    # a public one may not redirect into it, at any hop
    private.seen.clear()
    for host in ("127.0.0.1", "[::1]", "10.0.0.1", "169.254.169.254"):
        refused(f"http://a.test:{public.port}/r?to=http://{host}:{private.port}/d.h5ad", tmp_path, "redirect to a private address refused", True)
    refused(f"http://a.test:{public.port}/r?to=http://b.test:{public.port}/r?to={local}/d.h5ad", tmp_path, "redirect to a private address refused", True)
    assert private.seen == []


def test_probe_and_fetch_url(servers, tmp_path, monkeypatch):
    public, private = servers
    monkeypatch.setattr(k, "_ROOT", [str(tmp_path)])
    local = f"http://127.0.0.1:{private.port}/d.h5ad?{SECRET}"
    hop = f"http://a.test:{public.port}/r?to={local}"
    # strict is the default
    assert k.source_probe(local) == {"ok": False, "status": None, "bytes": None, "reason": "private address refused"}
    assert k.source_probe(hop)["reason"] == "redirect to a private address refused"
    assert k.source_probe(hop, trusted=True)["ok"] is False
    assert k.source_probe(local, trusted="false")["ok"] is False  # only true itself
    assert k.source_probe("file:///etc/hostname", trusted=True)["ok"] is False
    assert private.seen == []
    assert k.source_probe(local, trusted=True) == {"ok": True, "status": 200, "bytes": len(DATA), "reason": ""}
    for url, said in ((local, "Private address blocked"), (hop, "Redirects to a blocked address")):
        with pytest.raises(k.HTTPError, match=said):
            k.fetch_url(url, key="abcdef12")
    with pytest.raises(k.HTTPError, match="Private address blocked"):
        k.fetch_files([{"name": "matrix.mtx.gz", "url": local}], "mtx", key="abcdef34")
    assert list((tmp_path / k.TEMP_DIR).iterdir()) == []  # nothing kept
    st = k.fetch_url(local, key="abcdef12", trusted=True)
    assert (tmp_path / st["path"]).read_bytes() == DATA
    # a .zarr is read in place by zarr, which would follow redirects unchecked
    zarr = f"http://a.test:{public.port}/d.zarr"
    said = "Can't download d.zarr · Zarr links don't open on a Jupyter kernel"
    for params, message in (({}, f"{said} · use Python in this browser"), ({"browser": False}, said)):
        with pytest.raises(k.HTTPError) as err:
            k.fetch_url(zarr, **params)
        assert str(err.value) == message
    assert k.fetch_url(zarr, trusted=True)["path"] == zarr
