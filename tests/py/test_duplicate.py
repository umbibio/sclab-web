"""Duplicate (docs/contracts/datasets-files-pages.md §1): dataset.duplicate deep-copies a live dataset in a kernel (its
AnnData, the History it carries, the layer roles, its source and cap) under a new live id; the active one stays active
and the two are independent. The browser holds one dataset at a time: refused there. Synthetic data only."""

from __future__ import annotations

import json

import numpy as np
import pytest

from sclab_web import kernel, rpc


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def fail(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert not r["ok"], r
    return r["error"]


def _h5ad(path, n_obs=120, n_vars=60, seed=1):
    import anndata as ad
    import pandas as pd
    import scipy.sparse as sp

    rng = np.random.default_rng(seed)
    X = sp.csr_matrix(rng.poisson(1.2, size=(n_obs, n_vars)).astype(np.float32))
    obs = pd.DataFrame({"group": pd.Categorical(["a", "b"] * (n_obs // 2))}, index=[f"c{i}" for i in range(n_obs)])
    a = ad.AnnData(X, obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(n_vars)]))
    a.layers["counts"] = X.copy()
    a.write_h5ad(path)
    return str(path)


@pytest.fixture()
def kernel_env():
    env = rpc.S.environment
    rpc.S.environment = "kernel"
    call("dataset.unload", ids=list(rpc.S.datasets))
    call("dataset.close")
    yield
    call("dataset.unload", ids=list(rpc.S.datasets))
    call("dataset.close")
    rpc.S.environment = env


@pytest.fixture()
def browser_env():
    env = rpc.S.environment
    rpc.S.environment = "browser"
    call("dataset.close")
    yield
    call("dataset.close")
    rpc.S.environment = env


def test_duplicate_copies_data_and_history(tmp_path, kernel_env):
    s = call("dataset.open", path=_h5ad(tmp_path / "pbmc.h5ad"), name="pbmc-12k")
    k1 = s["live_id"]
    sel = call("selection.store", indices=list(range(0, 120, 2)))["id"]
    call("step.run", step="filter_rows", params={"mask": sel})
    before = call("dataset.summary")
    assert before["n_obs"] == 60 and len(before["history"]) == 1

    d = call("dataset.duplicate", name="pbmc-12k copy")
    k2 = d["id"]
    assert k2 != k1 and d["name"] == "pbmc-12k copy" and d["bytes"] > 0
    # the active dataset stays active, as it was
    assert rpc.S.active == k1
    assert call("dataset.summary")["name"] == "pbmc-12k"
    live = call("dataset.live")
    assert [x["id"] for x in live["datasets"]] == [k1, k2] and live["active"] == k1

    # the copy: the same data and History, its own name, the source the code reads
    c = call("dataset.activate", id=k2)
    assert (c["name"], c["n_obs"], c["n_vars"]) == ("pbmc-12k copy", 60, 60)
    assert [e["step"] for e in c["history"]] == [e["step"] for e in before["history"]]
    assert call("dataset.origin")["source"] == "pbmc-12k"
    # independent: a step on the copy leaves the original alone
    sel = call("selection.store", indices=list(range(0, 60, 2)))["id"]
    call("step.run", step="filter_rows", params={"mask": sel})
    assert call("dataset.summary")["n_obs"] == 30
    o = call("dataset.activate", id=k1)
    assert o["n_obs"] == 60 and len(o["history"]) == 1
    assert rpc.S.datasets[k1].session.adata.X is not rpc.S.datasets[k2].session.adata.X

    # a named id; the Running kernels marks count it unsaved until exported
    d2 = call("dataset.duplicate", name="two", id=k2)
    assert rpc.S.active == k1
    kernel._track("dataset.duplicate")
    assert kernel._MARKS[d2["id"]][1] == -1


def test_duplicate_refusals(tmp_path, kernel_env):
    assert "not in memory" in fail("dataset.duplicate", name="x", id="nope")["message"]
    call("dataset.open", path=_h5ad(tmp_path / "a.h5ad"), name="a")
    assert fail("dataset.duplicate", name="  ")["message"] == "Name required"


def test_duplicate_refused_in_the_browser(tmp_path, browser_env):
    call("dataset.open", path=_h5ad(tmp_path / "a.h5ad"), name="a")
    assert "Jupyter kernel" in fail("dataset.duplicate", name="a copy")["message"]
