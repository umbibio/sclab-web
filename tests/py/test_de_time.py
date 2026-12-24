"""DE's time estimate (rpc._de_seconds): replaces sclab's in step.panel_state for the cell-level tests. Held against
measurements on synthetic data (25,674 cells x 2,000 genes, 17.2 M values, native, one thread, sclab dev89)."""

from __future__ import annotations

import json
import sys
from types import SimpleNamespace

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc


def _shape(groups: int, n: int = 25_674, genes: int = 2_000, nnz: int = 17_191_692):
    """What the model reads: obs, the shape and X's stored values. ``grp``: equal groups; ``phase``: 3 identities."""
    i = np.arange(n)
    obs = pd.DataFrame({"grp": pd.Categorical([f"g{k:02d}" for k in i % groups]),
                        "phase": pd.Categorical([f"p{k}" for k in (i // groups) % 3])})
    return SimpleNamespace(obs=obs, n_obs=n, n_vars=genes, X=SimpleNamespace(nnz=nnz, shape=(n, genes)), layers={})


def _p(**kw):
    return {"method": "wilcoxon", "groupby": "grp", "groups": "all", "reference": "rest", "cell_identity": None,
            "layer": "X", **kw}


@pytest.mark.parametrize("groups, params, measured", [
    (27, _p(), 80.0),
    (6, _p(), 17.9),
    (6, _p(groups=["g01", "g02"], reference="g00"), 2.5),
    (27, _p(cell_identity="phase"), 86.6),
    (6, _p(cell_identity="phase"), 20.6),
    (6, _p(groups=["g01"], reference="g00", cell_identity="phase"), 1.4),  # sclab's: 16 s
])
def test_matches_measurements(groups, params, measured):
    assert rpc._de_seconds(_shape(groups), params) == pytest.approx(measured, rel=0.25)


def test_contrasts():
    a = _shape(6)
    all_rest = rpc._de_seconds(a, _p())
    assert rpc._de_seconds(a, _p(groups=[])) == all_rest  # none chosen: all
    assert rpc._de_seconds(a, _p(groups=["g01", "g02"])) == pytest.approx(all_rest / 3, rel=0.1)
    # the reference is not a contrast against itself
    assert rpc._de_seconds(a, _p(reference="g00")) == rpc._de_seconds(a, _p(groups=[f"g0{k}" for k in range(1, 6)], reference="g00"))
    # groups of one cell: sclab skips them, only the base is left
    assert rpc._de_seconds(_shape(6, n=6), _p()) == 0.1


def test_methods_and_platform(monkeypatch):
    a = _shape(6)
    wilcoxon = rpc._de_seconds(a, _p())
    assert rpc._de_seconds(a, _p(method="t-test")) == pytest.approx(0.5 * wilcoxon, abs=0.1)
    assert rpc._de_seconds(a, _p(method="logreg")) == pytest.approx(2.5 * wilcoxon, abs=0.1)
    monkeypatch.setattr(sys, "platform", "emscripten")
    assert rpc._de_seconds(a, _p()) == pytest.approx(3.5 * wilcoxon, abs=0.2)


@pytest.mark.parametrize("params", [
    _p(method="pseudobulk_deseq2"),  # sclab's estimate stands
    _p(groupby=None),
    _p(cell_identity="gone"),
    _p(layer="gone"),
])
def test_no_model(params):
    assert rpc._de_seconds(_shape(6), params) is None


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def test_panel_state_carries_it(tmp_path):
    rng = np.random.default_rng(0)
    counts = rng.poisson(1.0, (300, 50)).astype(np.float32)
    x = np.log1p(counts / counts.sum(1, keepdims=True) * 1e4)
    a = ad.AnnData(X=sp.csr_matrix(x), obs=pd.DataFrame({"grp": pd.Categorical(["a", "b", "c"] * 100)},
                                                        index=[f"c{i}" for i in range(300)]))
    a.var_names = [f"g{i}" for i in range(50)]
    path = str(tmp_path / "f.h5ad")
    a.write_h5ad(path)
    call("dataset.close")
    try:
        call("dataset.open", path=path, name="f.h5ad", roles={"X": "lognorm"}, analyze="X")
        state = call("step.panel_state", step="differential_expression", params={"groupby": "grp", "reference": "a"})
        values = {k: v["value"] for k, v in state["params"].items()}
        assert state["estimate"]["seconds_hint"] == rpc._de_seconds(rpc.S.adata, values) < 1
        assert state["estimate"]["memory_bytes"] > 0  # sclab's
    finally:
        call("dataset.close")
