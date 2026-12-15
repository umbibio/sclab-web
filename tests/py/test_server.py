"""The server extension in a real Jupyter Server (a subprocess of the sclab-web command)."""

from __future__ import annotations

import importlib.util
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

import pytest

from sclab_web.server import STATIC

TOKEN = "test-token-not-secret"

pytestmark = pytest.mark.skipif(not (STATIC / "index.html").is_file(), reason="run npm run build:kernel first")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def get(url: str, headers: dict | None = None):
    req = urllib.request.Request(url, headers=headers or {})
    try:
        with _opener.open(req, timeout=10) as r:
            return r.status, dict(r.headers), r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read().decode("utf-8", "replace")


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="module", params=["/", "/lab/prefix/"])
def server(request, tmp_path_factory):
    base = request.param
    tmp = tmp_path_factory.mktemp("jupyter")
    env = {
        **os.environ,
        "JUPYTER_CONFIG_DIR": str(tmp / "config"),
        "JUPYTER_DATA_DIR": str(tmp / "data"),
        "JUPYTER_RUNTIME_DIR": str(tmp / "runtime"),
        "JUPYTER_TOKEN": TOKEN,
    }
    port = _free_port()
    proc = subprocess.Popen(
        [sys.executable, "-m", "sclab_web.cli", "--no-browser", f"--port={port}", "--ip=127.0.0.1",
         f"--notebook-dir={tmp}", f"--ServerApp.base_url={base}", "--ServerApp.port_retries=0"],
        env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    url = f"http://127.0.0.1:{port}{base}"
    end = time.time() + 60
    while time.time() < end:
        if proc.poll() is not None:
            raise RuntimeError("server exited:\n" + (proc.stdout.read() or ""))
        try:
            socket.create_connection(("127.0.0.1", port), timeout=0.5).close()
            break
        except OSError:
            time.sleep(0.3)
    else:
        proc.kill()
        raise RuntimeError("server did not start")
    yield url, base
    proc.terminate()
    try:
        proc.wait(10)
    except subprocess.TimeoutExpired:
        proc.kill()


def test_requires_login(server):
    url, base = server
    for path in ("sclab/", "sclab/index.html", "sclab"):
        status, headers, _ = get(url + path)
        assert status == 302, path
        assert "login" in headers["Location"], path


def test_assets_public_page_not(server):
    # the build's files are public, as Jupyter's /static/ (a JupyterHub server can't authenticate a module script by
    # cookie); the page itself is not, and no other path serves it
    url, base = server
    status, headers, body = get(url + "sclab/favicon.svg")
    assert status == 200 and "svg" in headers["Content-Type"]
    for path in ("sclab/%69ndex.html", "sclab/./index.html", "sclab/assets/../index.html", "sclab/missing.js", "sclab/../sclab/index.html"):
        status, headers, body = get(url + path)
        assert status != 200, (path, status)  # a login redirect, 403 or 404: never the page


def test_index_with_profile(server):
    url, base = server
    status, headers, body = get(url + "sclab/", {"Authorization": f"token {TOKEN}"})
    assert status == 200 and headers["Content-Type"].startswith("text/html")
    m = re.search(r'<script id="sclab-kernel" type="application/json">(.*?)</script>', body)
    assert m, body[:500]
    # no hub: not a JupyterHub server; lab only where JupyterLab is installed (the lab extra), at {base_url}lab
    want = {"baseUrl": base, "sameOrigin": True}
    if importlib.util.find_spec("jupyterlab") is not None:
        want["lab"] = base + "lab"
    assert json.loads(m.group(1)) == want
    assert body.count('id="sclab-kernel"') == 1
    assert TOKEN not in body  # no token in the page


def test_index_sets_xsrf_cookie(server):
    # the app's cookie mode echoes _xsrf as X-XSRFToken on POST /api/kernels; no cookie, no kernel (403)
    url, base = server
    req = urllib.request.Request(url + "sclab/", headers={"Authorization": f"token {TOKEN}"})
    with _opener.open(req, timeout=10) as r:
        cookies = r.headers.get_all("Set-Cookie") or []
    xsrf = next((c for c in cookies if c.startswith("_xsrf=")), None)
    assert xsrf, cookies
    value = xsrf.split(";")[0].split("=", 1)[1]
    post = urllib.request.Request(
        url + "api/kernels", data=b"{}", method="POST",
        headers={"Authorization": f"token {TOKEN}", "Cookie": f"_xsrf={value}", "X-XSRFToken": value, "Content-Type": "application/json"},
    )
    with _opener.open(post, timeout=30) as r:
        kid = json.loads(r.read())["id"]
    urllib.request.urlopen(urllib.request.Request(url + f"api/kernels/{kid}", method="DELETE", headers={"Authorization": f"token {TOKEN}"}), timeout=30)


def test_token_query_logs_in_and_assets(server):
    url, base = server
    status, headers, body = get(url + f"sclab/?token={TOKEN}")
    assert status == 200 and "sclab-kernel" in body
    asset = re.search(r'src="\./(assets/[^"]+\.js)"', body).group(1)
    for headers in ({}, {"Authorization": f"token {TOKEN}"}):  # public, as Jupyter's /static/
        status, h, js = get(url + "sclab/" + asset, headers)
        assert status == 200 and "javascript" in h["Content-Type"]


def test_redirect_without_slash(server):
    url, base = server
    status, headers, _ = get(url + "sclab", {"Authorization": f"token {TOKEN}"})
    assert status == 302 and headers["Location"].endswith(base + "sclab/")


def test_bad_token_refused(server):
    url, _ = server
    status, headers, _ = get(url + "sclab/", {"Authorization": "token wrong"})
    assert status in (302, 403)
