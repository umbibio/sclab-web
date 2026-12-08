"""Version, CLI arguments, sync dispatch (no kernel)."""

from __future__ import annotations

import json
import re
from pathlib import Path

from sclab_web import _version, cli, rpc

ROOT = Path(__file__).resolve().parents[2]


def test_version_matches_package_json():
    npm = json.loads((ROOT / "package.json").read_text())["version"]
    assert _version.NPM_VERSION == npm
    assert _version.__version__ == re.sub(r"-dev\.(\d+)$", r".dev\1", npm)


def test_server_argv():
    a = cli.server_argv(["--port", "9000", "--no-browser", "--root-dir", "/data", "--ip=0.0.0.0"])
    assert "--ServerApp.default_url=/sclab/" in a
    assert "--ServerApp.root_dir=/data" in a
    assert a[-1] == "--ip=0.0.0.0" and "--port" in a and "--no-browser" in a
    assert "--ServerApp.root_dir=/x" in cli.server_argv(["--root-dir=/x"])


def test_dispatch_sync():
    ok = json.loads(rpc.dispatch_sync("env.info", "{}"))
    assert ok["ok"] and ok["result"]["pyodide"] is None
    bad = json.loads(rpc.dispatch_sync("nope", ""))
    assert bad["error"]["type"] == "NotImplementedError"


def test_dispatch_sync_keyboard_interrupt():
    @rpc.method("test.kbd")
    def kbd():
        raise KeyboardInterrupt

    try:
        out = json.loads(rpc.dispatch_sync("test.kbd", "{}"))
    finally:
        rpc.HANDLERS.pop("test.kbd")
    assert out == {"ok": False, "error": {"type": "Cancelled", "message": "Canceled"}}


def test_async_dispatch_same_body():
    import asyncio

    assert json.loads(asyncio.run(rpc.dispatch("env.info", "{}")))["ok"]
    out = json.loads(asyncio.run(rpc.dispatch("nope", "{}")))
    assert out["error"]["type"] == "NotImplementedError"
