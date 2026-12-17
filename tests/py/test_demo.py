"""The example dataset scripts/build-demo.mjs writes, through the app's open path (rpc, as the kernel and the worker
call it): it opens with its full size and QC runs. Skipped unless SCLAB_DEMO names the built file:

    node scripts/build-demo.mjs --out "$TMPDIR/demo-out"
    SCLAB_DEMO="$TMPDIR/demo-out/demo/pbmc3k.h5ad" .venv-kernel/bin/python -m pytest tests/py/test_demo.py
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from sclab_web import rpc

DEMO = os.environ.get("SCLAB_DEMO")
pytestmark = pytest.mark.skipif(not DEMO, reason="SCLAB_DEMO: the built example .h5ad")


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def test_demo_opens_and_qc_runs():
    path = Path(DEMO)
    index = json.loads((path.parent / "demo.json").read_text())
    entry = next(e for e in index if e["file"] == path.name)
    call("dataset.close")
    try:
        s = call("dataset.open", path=str(path), name=path.name)
        assert (s["n_obs"], s["n_vars"]) == (entry["cells"], entry["genes"])
        if path.name == "pbmc3k.h5ad":
            assert (s["n_obs"], s["n_vars"]) == (2700, 32738)
        assert call("step.panel_state", step="qc")["reason"] is None
        call("step.run", step="qc")
        obs = rpc.S.adata.obs.columns
        assert any("total_counts" in c for c in obs), list(obs)
    finally:
        call("dataset.close")
