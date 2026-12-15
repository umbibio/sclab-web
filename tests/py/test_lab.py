"""JupyterLab next to the app: the profile says where the server serves it (only when the jupyterlab extension is
enabled and linked), the command's help mentions /lab, the package has the ``lab`` extra."""

from __future__ import annotations

import json
import tomllib
from pathlib import Path
from types import SimpleNamespace

from sclab_web import cli, server

ROOT = Path(__file__).resolve().parents[2]


def _app(enabled=True, linked=True, app_url="/lab", base="/"):
    ext = SimpleNamespace(enabled=enabled)
    mgr = SimpleNamespace(
        extensions={"jupyterlab": ext},
        linked_extensions={"jupyterlab": linked},
        extension_apps={"jupyterlab": [SimpleNamespace(app_url=app_url)]},
    )
    return SimpleNamespace(extension_manager=mgr, base_url=base)


def _profile(tag: str) -> dict:
    return json.loads(tag.split(">", 1)[1].rsplit("<", 1)[0])


def test_lab_url():
    assert server.lab_url(_app()) == "/lab"
    assert server.lab_url(_app(base="/user/al/")) == "/user/al/lab"
    assert server.lab_url(_app(enabled=False)) is None
    assert server.lab_url(_app(linked=False)) is None
    assert server.lab_url(SimpleNamespace(extension_manager=SimpleNamespace(extensions={}, linked_extensions={}, extension_apps={}), base_url="/")) is None


def test_profile_carries_lab_only_when_served():
    assert _profile(server.profile_tag("/", None, "/lab"))["lab"] == "/lab"
    assert "lab" not in _profile(server.profile_tag("/", None, None))
    html = server.inject("<html><head></head></html>", "/", None, "/lab")
    assert '"lab": "/lab"' in html


def test_help_and_extra(capsys):
    cli.main(["--help"])
    assert "/lab" in capsys.readouterr().out
    meta = tomllib.loads((ROOT / "pyproject.toml").read_text())
    assert any(d.startswith("jupyterlab") for d in meta["project"]["optional-dependencies"]["lab"])
