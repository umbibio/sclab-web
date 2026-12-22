"""A DE result read back from a file (its params' lists are arrays) is listed, and its dot plot keeps its groups when
no gene passes the cut-off. Synthetic data."""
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


def test_reread_result_listed(path):
    call("dataset.open", path=path, name="d.h5ad")
    (r,) = call("results.list")
    assert r["params"]["condition_group"] == ["g0", "g1"]
    assert r["groups"] == ["g0_vs_rest", "g1_vs_rest"] and r["skipped"] == []


@pytest.mark.parametrize("identity, cells", [(None, [30, 30, 30, 30]), ("x", [30, 30, 30])])
def test_dotplot_keeps_the_groups_when_no_gene_passes(path, identity, cells):
    call("dataset.open", path=path, name="d.h5ad")
    d = call("result.dotplot", key="de", identity=identity, max_padj=0.01)
    rpc.take_buffers()
    assert d["genes"] == [] and d["n_cells"] == cells
    with_genes = call("result.dotplot", key="de", identity=identity)
    rpc.take_buffers()
    assert d["groups"] == with_genes["groups"]
