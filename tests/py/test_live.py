"""Several datasets live in a kernel (docs/contracts/kernel-backends.md "Several datasets in the kernel"): rpc's
registry of datasets in memory, the active one every method acts on, dataset.live / activate / unload, opens that add
(or replace the active one), Close, merge of live datasets, and the browser's one-at-a-time rule kept."""

from __future__ import annotations

import json

import numpy as np
import pytest

from sclab_web import rpc


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def fail(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert not r["ok"], r
    return r["error"]


def _h5ad(path, n_obs, n_vars, seed, prefix):
    import anndata as ad
    import pandas as pd
    import scipy.sparse as sp

    rng = np.random.default_rng(seed)
    X = sp.csr_matrix(rng.poisson(1.2, size=(n_obs, n_vars)).astype(np.float32))
    obs = pd.DataFrame({"group": pd.Categorical(["a", "b"] * (n_obs // 2))}, index=[f"{prefix}{i}" for i in range(n_obs)])
    a = ad.AnnData(X, obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(n_vars)]))
    a.layers["counts"] = X.copy()
    a.write_h5ad(path)
    return str(path)


@pytest.fixture()
def files(tmp_path):
    return _h5ad(tmp_path / "one.h5ad", 120, 60, 1, "a"), _h5ad(tmp_path / "two.h5ad", 80, 50, 2, "b")


@pytest.fixture()
def kernel_env():
    """rpc as a kernel runs it (environment "kernel"), a clean registry before and after."""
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


def test_two_live_isolated_switch_close(files, kernel_env):
    one, two = files
    s1 = call("dataset.open", path=one, name="one")
    k1 = s1["live_id"]
    assert (s1["n_obs"], k1) == (120, rpc.S.active)
    # a step on the first
    sel = call("selection.store", indices=list(range(0, 120, 2)))["id"]
    r = call("step.run", step="filter_rows", params={"mask": sel})
    assert r["summary"]["n_obs"] == 60
    # the second is added: the first stays live as it is
    s2 = call("dataset.open", path=two, name="two")
    k2 = s2["live_id"]
    assert k2 != k1 and s2["n_obs"] == 80 and s2["history"] == []
    live = call("dataset.live")
    assert live["active"] == k2
    assert [(d["id"], d["name"], d["lazy"]) for d in live["datasets"]] == [(k1, "one", False), (k2, "two", False)]
    assert all(d["bytes"] > 0 for d in live["datasets"])
    # state is per dataset: the active one's summary, selections, name, origin
    assert call("dataset.summary")["n_obs"] == 80
    assert call("selection.masks")["masks"] == {}
    assert call("dataset.origin")["name"] == "two"
    call("dataset.rename", name="two-b")
    # back to the first: its filtered cells, History and stored selection, as left
    a = call("dataset.activate", id=k1)
    assert (a["live_id"], a["name"], a["n_obs"]) == (k1, "one", 60)
    assert [h["step"] for h in a["history"]] == [h["step"] for h in r["summary"]["history"]]
    assert sel in call("selection.masks")["masks"]
    assert call("dataset.origin")["name"] == "one"
    # the second kept its rename
    assert call("dataset.activate", id=k2)["name"] == "two-b"
    assert call("dataset.activate", id=k1)["name"] == "one"
    # plot arrays come from the active dataset
    call("plot.color", column="group")
    assert len(rpc.take_buffers()[0][1]) == 60
    # unknown id
    assert fail("dataset.activate", id="k999")["type"] == "LookupError"
    # Close frees the active one only
    call("dataset.close")
    assert rpc.S.active is None and rpc.S.adata is None
    live = call("dataset.live")
    assert (live["active"], [d["id"] for d in live["datasets"]]) == (None, [k2])
    assert fail("dataset.summary")["message"] == "No dataset is open"
    assert call("dataset.activate", id=k2)["n_obs"] == 80


def test_open_without_activating(files, tmp_path, kernel_env):
    """activate=False (Undo of a Remove on a row that is not current): the slot is added and listed, the active dataset
    stays active and untouched (its History, stored selection, name), and the new slot activates like any other."""
    one, two = files
    k1 = call("dataset.open", path=one, name="one")["live_id"]
    sel = call("selection.store", indices=list(range(0, 120, 2)))["id"]
    r = call("step.run", step="filter_rows", params={"mask": sel})
    hist = [h["step"] for h in r["summary"]["history"]]
    s = call("dataset.open", path=two, name="two", activate=False)
    k2 = s["live_id"]
    assert k2 != k1 and s["n_obs"] == 80 and s["history"] == [] and s["bytes"] > 0
    # the active slot is unchanged; the new one is listed with the size the summary gave
    assert rpc.S.active == k1
    live = call("dataset.live")
    assert live["active"] == k1
    assert [(d["id"], d["name"]) for d in live["datasets"]] == [(k1, "one"), (k2, "two")]
    assert live["datasets"][1]["bytes"] == s["bytes"]
    cur = call("dataset.summary")
    assert (cur["name"], cur["n_obs"], cur["live_id"]) == ("one", 60, k1)
    assert [h["step"] for h in cur["history"]] == hist
    assert sel in call("selection.masks")["masks"]
    # switching to it later: its own summary and History
    a = call("dataset.activate", id=k2)
    assert (a["live_id"], a["name"], a["n_obs"], a["history"]) == (k2, "two", 80, [])
    assert call("selection.masks")["masks"] == {}
    # a read that fails leaves the active dataset active
    (tmp_path / "bad.h5ad").write_text("not hdf5")
    fail("dataset.open", path=str(tmp_path / "bad.h5ad"), name="bad", activate=False)
    assert rpc.S.active == k2 and [d["id"] for d in call("dataset.live")["datasets"]] == [k1, k2]
    # nothing active: the new slot is added, still none active
    call("dataset.close")
    s3 = call("dataset.open", path=one, name="one-again", activate=False)
    assert rpc.S.active is None and s3["live_id"] in [d["id"] for d in call("dataset.live")["datasets"]]


def test_unload_and_failed_open_keeps_active(files, tmp_path, kernel_env):
    one, two = files
    k1 = call("dataset.open", path=one, name="one")["live_id"]
    k2 = call("dataset.open", path=two, name="two")["live_id"]
    # a read that fails leaves the dataset that was active active
    (tmp_path / "bad.h5ad").write_text("not hdf5")
    fail("dataset.open", path=str(tmp_path / "bad.h5ad"), name="bad")
    assert rpc.S.active == k2 and call("dataset.summary")["name"] == "two"
    assert [d["id"] for d in call("dataset.live")["datasets"]] == [k1, k2]
    # unload a non-active one: freed, the active stays
    u = call("dataset.unload", ids=[k1, "nope"])
    assert u["unloaded"] == [k1] and u["bytes"] > 0
    assert rpc.S.active == k2 and [d["id"] for d in call("dataset.live")["datasets"]] == [k2]
    # replace: a reopen of the active dataset keeps its id
    s = call("dataset.open", path=two, name="two", replace=True)
    assert s["live_id"] == k2 and [d["id"] for d in call("dataset.live")["datasets"]] == [k2]
    # unload the active one: none active
    call("dataset.unload", ids=[k2])
    assert rpc.S.active is None and call("dataset.live") == {"active": None, "datasets": []}


def test_merge_two_live(files, kernel_env):
    one, two = files
    k1 = call("dataset.open", path=one, name="one")["live_id"]
    k2 = call("dataset.open", path=two, name="two")["live_id"]
    inputs = [{"key": k1, "value": "A", "name": "one"}, {"key": "current", "value": "B", "name": "two"}]
    pv = call("merge.preview", inputs=inputs, join="inner", label="sample")
    assert pv["n_obs"] == 200 and not pv["errors"]
    # nothing was staged: a live dataset is read where it is
    assert fail("merge.add_input", key=k1, path=one)["type"] == "ValueError"
    m = call("merge.create", inputs=inputs, name="merged", join="inner", label="sample")
    km = m["live_id"]
    assert (m["n_obs"], m["name"]) == (200, "merged") and km not in (k1, k2)
    assert [h["step"] for h in m["history"]] == ["merge"]
    # the inputs stay live and unchanged
    live = call("dataset.live")
    assert live["active"] == km and [d["id"] for d in live["datasets"]] == [k1, k2, km]
    assert call("dataset.activate", id=k1)["n_obs"] == 120
    assert call("dataset.activate", id=k2)["n_obs"] == 80


def test_browser_keeps_one_at_a_time(files, browser_env):
    one, two = files
    s1 = call("dataset.open", path=one, name="one")
    assert "live_id" not in s1
    call("dataset.open", path=two, name="two")
    assert len(rpc.S.datasets) == 1 and call("dataset.summary")["name"] == "two"
    call("dataset.close")
    assert rpc.S.datasets == {} and rpc.S.adata is None
