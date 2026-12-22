"""The dot plot's Rows choice (rpc result.dot_rows): kept in the dataset with the result, no History entry.
Synthetic data."""
from __future__ import annotations

import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    monkeypatch.setattr(rpc, "_registry_tables", lambda: None)  # a made-up result: found by the scan of uns
    call("dataset.close")
    yield
    call("dataset.close")


@pytest.fixture
def path(tmp_path):
    n = 120
    a = ad.AnnData(X=sp.csr_matrix(np.random.default_rng(0).poisson(1.0, (n, 10)).astype(np.float32)),
                   obs=pd.DataFrame({"grp": pd.Categorical([f"g{i % 4}" for i in range(n)]),
                                     "ident": pd.Categorical(["x" if i % 4 else "y" for i in range(n)])},
                                    index=[f"c{i}" for i in range(n)]),
                   var=pd.DataFrame(index=[f"v{i}" for i in range(10)]))
    t = pd.DataFrame([(f"g{g}_vs_rest", f"v{k}", 1.0, 5.0, 0.2, 0.5, i) for g in range(2) for k in range(3) for i in "xy"],
                     columns=["contrast", "gene", "logFC", "score", "pval", "padj", "cell_identity"])
    a.uns["de"] = {"params": {"method": "wilcoxon", "layer": "X", "group_key": "grp", "condition_group": ["g0", "g1"],
                              "reference_group": "rest", "cell_identity_key": "ident"}, "table": t}
    p = str(tmp_path / "d.h5ad")
    a.write_h5ad(p)
    return p


def rows_of(key="de"):
    return next(r for r in call("results.list") if r["key"] == key)["dot_rows"]


def test_dot_rows_saved_with_the_dataset(path, tmp_path):
    call("dataset.open", path=path, name="d.h5ad")
    history = call("dataset.summary")["history"]
    assert rows_of() == {}
    choice = {"grp": {"mode": "custom", "groups": ["g0", "g3"]}, "ident": {"mode": "compared"}}
    assert call("result.dot_rows", key="de", rows=choice) == {"saved": True}
    assert rows_of() == choice
    assert call("dataset.summary")["history"] == history  # not a History step
    out = str(tmp_path / "saved.h5ad")
    rpc.S.adata.write_h5ad(out)
    call("dataset.close")
    call("dataset.open", path=out, name="saved.h5ad")
    assert rows_of() == choice
    assert call("result.dot_rows", key="de", rows={}) == {"saved": True}
    assert rows_of() == {} and "dot_rows" not in rpc.S.adata.uns.get("sclab", {})


def test_dot_rows_of_a_result_gone(path):
    call("dataset.open", path=path, name="d.h5ad")
    assert call("result.dot_rows", key="nope", rows={"grp": {"mode": "compared"}}) == {"saved": False}
    call("result.dot_rows", key="de", rows={"grp": {"mode": "compared"}})
    call("result.delete", key="de")
    assert "dot_rows" not in rpc.S.adata.uns.get("sclab", {})
