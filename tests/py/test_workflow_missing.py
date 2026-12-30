"""A workflow the app chose that isn't installed here (a plugin's, picked on a kernel that has the plugin) never stops
a dataset from opening: dataset.open, a browser copy or restore point (snapshot.read), dataset.view / dataset.load and
dataset.activate fall back to Standard, workflow.list names the missing key, and History stays as it was."""

from __future__ import annotations

import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 120, 25
FAKE = "fakeplugin_review"


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


@pytest.fixture(autouse=True)
def clean():
    call("dataset.close")
    yield
    call("dataset.close")


def _adata():
    rng = np.random.default_rng(1)
    c = sp.random(N, G, density=0.3, format="csr", dtype=np.float32, random_state=1)
    c.data = np.ceil(c.data * 20)
    obs = pd.DataFrame({"grp": pd.Categorical(rng.choice(["A", "B"], N))}, index=[f"c{i}" for i in range(N)])
    return ad.AnnData(X=c.copy(), obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(G)]), layers={"counts": c})


@pytest.fixture
def h5ad(tmp_path):
    p = tmp_path / "syn.h5ad"
    _adata().write_h5ad(p)
    return str(p)


def _fell_back():
    wl = call("workflow.list")
    assert wl["missing"] == FAKE
    assert wl["active"]["key"] == "standard"
    return wl


def test_open_falls_back_to_standard(h5ad):
    s = call("dataset.open", path=h5ad, name="syn.h5ad", workflow=FAKE)
    assert (s["n_obs"], s["n_vars"]) == (N, G)
    _fell_back()
    # the app picks a workflow: nothing missing any more
    call("workflow.set", key="standard")
    assert call("workflow.list")["missing"] is None


def test_known_workflow_is_not_missing(h5ad):
    call("dataset.open", path=h5ad, name="syn.h5ad", workflow="transfer_metadata")
    wl = call("workflow.list")
    assert (wl["missing"], wl["active"]["key"]) == (None, "transfer_metadata")


def test_bad_toml_still_fails(h5ad):
    r = json.loads(rpc.dispatch_sync("dataset.open", json.dumps({"path": h5ad, "workflow": "name = [oops\n"})))
    assert not r["ok"]


def test_restore_keeps_history_with_a_missing_plugin_step(h5ad, tmp_path):
    """A copy written where the plugin ran (its step in History, its workflow chosen) reads back here: History intact,
    the plugin's step among its entries, Standard in place of the workflow."""
    call("dataset.open", path=h5ad, name="syn.h5ad", workflow="standard")
    call("step.run", step="qc", params={})
    # the plugin's run, as History records it where the plugin is installed
    rpc.S.session.processor.append_to_step_history("fakeplugin_score", {"n": 3}, "success", None, (N, G))
    before = [e["step"] for e in rpc.summary()["history"]]
    assert "fakeplugin_score" in before
    snap = str(tmp_path / "copy.h5ad")
    call("snapshot.write", path=snap)
    call("dataset.close")

    s = call("snapshot.read", path=snap, workflow=FAKE, name="syn", source="syn.h5ad", max_barcodes=None)
    assert [e["step"] for e in s["history"]] == before
    _fell_back()
    steps = {st["name"] for st in call("steps.list")}
    assert "fakeplugin_score" not in steps  # not a step here: History keeps its run, the row doesn't list it


def test_view_and_load(tmp_path):
    from sclab.io import write_web_zarr

    path = str(tmp_path / "store.zarr")
    write_web_zarr(_adata(), path)
    call("dataset.view", path=path, name="store.zarr", workflow=FAKE)
    _fell_back()
    s = call("dataset.load", workflow=FAKE)
    assert not s["lazy"]
    _fell_back()


def test_activate_on_a_kernel(h5ad):
    env = rpc.S.environment
    rpc.S.environment = "kernel"
    try:
        call("dataset.open", path=h5ad, name="a.h5ad", workflow="transfer_metadata")
        first = rpc.S.active
        call("dataset.open", path=h5ad, name="b.h5ad", workflow="standard")
        call("dataset.activate", id=first, workflow=FAKE)
        wl = call("workflow.list")
        # the dataset keeps its own workflow; the key asked for is named missing
        assert (wl["missing"], wl["active"]["key"]) == (FAKE, "transfer_metadata")
        call("dataset.activate", id=first, workflow="standard")
        wl = call("workflow.list")
        assert (wl["missing"], wl["active"]["key"]) == (None, "standard")
    finally:
        call("dataset.unload", ids=list(rpc.S.datasets))
        rpc.S.environment = env


def test_list_without_a_dataset():
    """No dataset open: the built-ins (sclab's and the plugins'), none active, nothing missing. The app reads them
    before it sends a workflow, so a choice this backend lacks goes as Standard."""
    wl = call("workflow.list")
    keys = [w["key"] for w in wl["builtin"]]
    assert "standard" in keys and FAKE not in keys
    assert (wl["active"], wl["missing"]) == (None, None)
    assert all(w["toml"] and w["name"] for w in wl["builtin"])


def test_editor_without_a_dataset():
    """No dataset open: the Workflows page's steps come from the registry (labels, params), and a draft is checked
    against them, so a built-in reads without "not installed" warnings."""
    steps = {st["name"]: st for st in call("workflow.extra")}
    assert {"qc", "pca", "umap"} <= set(steps)
    assert steps["qc"]["label"] != "qc" and steps["qc"]["params"]
    c = call("workflow.draft", key="standard")
    assert not [q for q in c["issues"] if "not installed" in q["message"]]
