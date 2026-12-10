"""JupyterHub (setup 4) without a Hub: the profile's hub fields and the memory limit from MEM_LIMIT. The real Hub:
scripts/check-hub.mjs."""

from __future__ import annotations

import json
import re
from types import SimpleNamespace

from sclab_web import kernel, server

SECRET = "hub-api-token-not-for-the-page"
ENV = {
    "JUPYTERHUB_USER": "alice",
    "JUPYTERHUB_SERVER_NAME": "",
    "JUPYTERHUB_API_TOKEN": SECRET,
    "JPY_API_TOKEN": SECRET,
    "JUPYTERHUB_BASE_URL": "/",
    "JUPYTERHUB_SERVICE_PREFIX": "/user/alice/",
}


def hub_provider(prefix="/hub/", host=""):
    # what jupyterhub-singleuser installs: an identity provider with hub_auth (and a token property: never read)
    class Provider:
        hub_auth = SimpleNamespace(hub_prefix=prefix, hub_host=host, api_token=SECRET)

        @property
        def token(self):
            raise AssertionError("the token must not be read")

    return Provider()


def test_not_a_hub():
    # a plain Jupyter server, even with the Hub's variables inherited (started by hand in a Hub terminal)
    assert server.hub_info(SimpleNamespace(), ENV) is None
    assert "hub" not in server.profile_tag("/", None)


def test_hub_fields():
    info = server.hub_info(hub_provider(), ENV)
    assert info == {"user": "alice", "server_name": "", "hub_prefix": "/hub/", "control_panel": "/hub/home", "login": "/hub/login"}
    named = server.hub_info(hub_provider("/jh/hub/"), {**ENV, "JUPYTERHUB_SERVER_NAME": "big"})
    assert named["server_name"] == "big" and named["control_panel"] == "/jh/hub/home" and named["login"] == "/jh/hub/login"
    sub = server.hub_info(hub_provider(host="https://hub.example.org"), ENV)
    assert sub["control_panel"] == "https://hub.example.org/hub/home"


def test_page_has_no_secret():
    html = server.inject("<html><head></head><body></body></html>", "/user/alice/", server.hub_info(hub_provider(), ENV))
    m = re.search(r'<script id="sclab-kernel" type="application/json">(.*?)</script>', html)
    data = json.loads(m.group(1))
    assert data["baseUrl"] == "/user/alice/" and data["sameOrigin"] is True and data["hub"]["user"] == "alice"
    assert SECRET not in html and "token" not in html.lower()


def test_hub_fields_cannot_close_the_tag():
    info = server.hub_info(hub_provider(), {**ENV, "JUPYTERHUB_USER": "</script><b>"})
    tag = server.profile_tag("/user/x/", info)
    assert tag.count("</script>") == 1 and "<b>" not in tag


def test_memory_limit_from_mem_limit(monkeypatch):
    monkeypatch.setattr(kernel, "_cgroup_limit", lambda: None)
    monkeypatch.setattr(kernel, "_host_memory", lambda: 64 * 2**30)
    monkeypatch.setenv("MEM_LIMIT", str(3 * 2**30))
    info = kernel.memory_info()
    assert info["limit"] == 3 * 2**30 and info["source"] == "cgroup"
    # a cgroup limit wins
    monkeypatch.setattr(kernel, "_cgroup_limit", lambda: 2 * 2**30)
    assert kernel.memory_info()["limit"] == 2 * 2**30
    # neither: the host's memory, shared
    monkeypatch.setattr(kernel, "_cgroup_limit", lambda: None)
    for bad in ("", "0", "abc", "-5"):
        monkeypatch.setenv("MEM_LIMIT", bad)
        info = kernel.memory_info()
        assert info["limit"] == 64 * 2**30 and info["source"] == "host", bad


def test_cgroup_files(monkeypatch, tmp_path):
    # inside a container the limit is the root cgroup's (v2 memory.max, v1 memory.limit_in_bytes); "max" / huge: none
    v2 = tmp_path / "memory.max"
    v1 = tmp_path / "memory.limit_in_bytes"
    real_open = open
    files = {"/sys/fs/cgroup/memory.max": v2, "/sys/fs/cgroup/memory/memory.limit_in_bytes": v1}

    def fake_open(path, *a, **k):
        if path in files:
            return real_open(files[path], *a, **k)  # a missing file: OSError, as on a host without it
        return real_open(path, *a, **k)

    monkeypatch.setattr("builtins.open", fake_open)
    v2.write_text("4294967296\n")
    assert kernel._cgroup_limit() == 4 * 2**30
    v2.write_text("max\n")
    assert kernel._cgroup_limit() is None
    v2.unlink()
    v1.write_text("2147483648\n")
    assert kernel._cgroup_limit() == 2 * 2**30
    v1.write_text("9223372036854771712\n")  # cgroup v1 without a limit
    assert kernel._cgroup_limit() is None
