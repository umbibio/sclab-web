"""The viewer tier's temporary analyses (viewer_temp.py): a DE of the selection vs rest and of a group, listed first by
results.list and read by result.table; a gene list score as a float32 buffer; nothing written to the dataset; a
lazily opened Zarr is loaded first. Synthetic data."""
from __future__ import annotations

import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc


def call(rpc_name, **params):
    r = json.loads(rpc.dispatch_sync(rpc_name, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def fail(rpc_name, **params):
    r = json.loads(rpc.dispatch_sync(rpc_name, json.dumps(params)))
    assert not r["ok"]
    return r["error"]["message"]


@pytest.fixture(autouse=True)
def clean():
    call("dataset.close")
    yield
    call("dataset.close")


def _adata(n=120):
    rng = np.random.default_rng(0)
    x = rng.poisson(1.0, (n, 12)).astype(np.float32)
    x[:30, 0] += 6  # g0 marks the first group
    return ad.AnnData(X=sp.csr_matrix(np.log1p(x)),
                      obs=pd.DataFrame({"grp": pd.Categorical([f"g{i // 30}" for i in range(n)])}, index=[f"c{i}" for i in range(n)]),
                      var=pd.DataFrame(index=[f"v{i}" for i in range(12)]))


@pytest.fixture
def h5ad(tmp_path):
    p = str(tmp_path / "d.h5ad")
    _adata().write_h5ad(p)
    return p


def test_de_selection_vs_rest_listed_first_and_readable(h5ad):
    call("dataset.open", path=h5ad, name="d.h5ad")
    uns_before = set(rpc.S.adata.uns.keys())
    r = call("viewer.temp_de", name="DE · selection vs rest", indices=list(range(30)))
    assert r["key"].startswith("temporary:") and r["n_cells"] == 30
    (info,) = call("results.list")
    assert info["key"] == r["key"] and info["temporary"] is True and info["name"] == "DE · selection vs rest"
    assert info["groups"] == ["Selection_vs_rest"]
    t = call("result.table", key=r["key"], group="Selection_vs_rest", sort="logFC", desc=True)
    assert t["rows"][0][0] == "v0"
    # nothing written to the dataset
    assert set(rpc.S.adata.uns.keys()) == uns_before and "Selection" not in rpc.S.adata.obs.columns
    call("viewer.temp_discard", key=r["key"])
    assert call("results.list") == []


def test_de_group_vs_rest_and_all_groups(h5ad):
    call("dataset.open", path=h5ad, name="d.h5ad")
    one = call("viewer.temp_de", name="one", group_key="grp", condition_group="g0", method="t-test")
    every = call("viewer.temp_de", name="all", group_key="grp", condition_group=None)
    infos = {i["key"]: i for i in call("results.list")}
    assert infos[one["key"]]["groups"] == ["g0_vs_rest"]
    assert infos[every["key"]]["groups"] == [f"g{i}_vs_rest" for i in range(4)]
    assert "missing" in fail("viewer.temp_de", name="x", group_key="nope")


def test_score_buffer_and_missing_genes(h5ad):
    call("dataset.open", path=h5ad, name="d.h5ad")
    r = call("viewer.temp_score", genes=["v0", "v1", "CD3X"], name="Score 1")
    (name, values), = rpc.take_buffers()
    assert name == "values" and values.dtype == np.float32 and values.size == 120 == r["n"]
    assert r["found"] == ["v0", "v1"] and r["missing"] == ["CD3X"]
    assert values[:30].mean() > values[30:].mean()
    assert "score" not in rpc.S.adata.obs.columns
    assert "No genes found" in fail("viewer.temp_score", genes=["CD3X"], name="Score 2")


def test_lazy_zarr_is_loaded_first(tmp_path):
    p = str(tmp_path / "d.zarr")
    _adata().write_zarr(p)
    s = call("dataset.view", path=p, name="d.zarr", format="zarr")
    assert s["lazy"] is True
    r = call("viewer.temp_de", name="sel", indices=list(range(30)))
    assert r["n_cells"] == 30 and call("dataset.summary")["lazy"] is False
