"""debug.umap_grid (sclab_web.umapgrid): the grid's shape and buffers, nothing written to the dataset (obsm, uns, obsp,
obs, History, the Neighbors panel), Cancel (an interrupt at any point leaves nothing), and each panel equal to the real
Neighbors + UMAP steps run with the same values (the BBKNN graph and the plain one). Then the kernel: the buffers
over the comm and the kernel's interrupt. Synthetic data only: a small AnnData with a made-up X_pca and a batch column."""

from __future__ import annotations

import json
import time

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc, umapgrid

N, G, D = 240, 30, 12


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


def synthetic(path):
    rng = np.random.default_rng(0)
    c = rng.poisson(1.0, (N, G)).astype(np.float32)
    log = np.log1p(c / np.maximum(c.sum(1, keepdims=True), 1) * 1e4).astype(np.float32)
    a = ad.AnnData(sp.csr_matrix(log), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"g{i}" for i in range(G)]))
    a.layers["counts"] = sp.csr_matrix(c)
    group = np.arange(N) % 3
    a.obs["group"] = pd.Categorical([f"g{k}" for k in group])
    a.obs["batch"] = pd.Categorical(np.array(["b1", "b2"])[(np.arange(N) // 3) % 2])
    centers = rng.normal(0, 6, (3, D))
    a.obsm["X_pca"] = (centers[group] + rng.normal(0, 1, (N, D))).astype(np.float32)
    a.write_h5ad(path)
    return path


@pytest.fixture()
def opened(tmp_path):
    path = synthetic(tmp_path / "syn.h5ad")
    call("dataset.open", path=str(path), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"}, analyze="X")
    yield rpc.S.adata
    rpc.S.__init__()
    rpc.S.progress = None
    rpc._BUFFERS.clear()


def taken():
    return dict(rpc.take_buffers())


def state(a):
    """What a run could change: the dataset's slots, History, the Neighbors panel's values."""
    panel = call("step.panel_state", step="neighbors")
    return (
        sorted(a.obsm), {k: a.obsm[k].copy() for k in a.obsm}, sorted(a.uns), json.dumps(a.uns.get("sclab", {}), default=str, sort_keys=True),
        sorted(a.obsp), list(a.obs.columns), a.shape, len(rpc.S.session.processor.step_history),
        {k: p["value"] for k, p in panel["params"].items()},
    )


def same(s1, s2):
    assert s1[0] == s2[0] and all(np.array_equal(s1[1][k], s2[1][k]) for k in s1[1])
    assert s1[2:] == s2[2:]


def test_grid_shape_and_order(opened):
    r = call("debug.umap_grid", n_neighbors=[5, 10], min_dist=[0.1, 0.5], spread=[0.5, 1.0], n_epochs=30)
    b = taken()
    assert [(p["n_neighbors"], p["min_dist"], p["spread"]) for p in r["panels"]] == [
        (5, 0.1, 0.5), (5, 0.1, 1.0), (5, 0.5, 0.5), (5, 0.5, 1.0), (10, 0.1, 0.5), (10, 0.1, 1.0), (10, 0.5, 0.5), (10, 0.5, 1.0)]
    assert set(b) == {"coords"} and b["coords"].dtype == np.float32 and b["coords"].shape == (8 * N * 2,)
    xy = b["coords"].reshape(8, N, 2)
    assert np.isfinite(xy).all() and not np.array_equal(xy[0], xy[1])
    assert (r["n"], r["n_obs"], r["n_epochs"], r["n_epochs_auto"], r["init"], r["seed"]) == (N, N, 30, False, "spectral", 0)
    assert all(p["seconds"] >= 0 and p["graph_seconds"] >= 0 and p["a"] > 0 and p["b"] > 0 for p in r["panels"])
    # the Neighbors step's panel values, and what its Run takes; the UMAP step's fixed values
    assert r["neighbors"] == {"dims": [1, 10], "metric": "euclidean", "batch_key": "batch"}
    assert r["neighbors_params"] == {"use_rep": "X_pca", "dims": [1, 10], "metric": "euclidean", "group_by_batch": True}
    assert r["umap_step"] == {"min_dist": 0.5, "spread": 1.0, "init": "spectral", "n_epochs": None, "seed": 0}
    json.dumps(r)  # JSON-clean


def test_cell_cap_and_pca_init(opened):
    r = call("debug.umap_grid", n_neighbors=[8], min_dist=[0.3], spread=[1], init="pca", seed=4, max_cells=100, n_epochs=20)
    b = taken()
    assert (r["n"], r["n_obs"], r["init"]) == (100, N, "pca")
    cells = b["cells"]
    assert cells.dtype == np.uint32 and len(cells) == 100 and (np.diff(cells.astype(int)) > 0).all() and cells.max() < N
    assert b["coords"].shape == (200,) and np.isfinite(b["coords"]).all()
    # the same cap and seed: the same cells; the port's spectral layout is back after a PCA init
    call("debug.umap_grid", n_neighbors=[8], min_dist=[0.3], spread=[1], seed=4, max_cells=100, n_epochs=5)
    assert np.array_equal(taken()["cells"], cells)
    from sclab.tools.embedding import _umap_port as port
    assert port.spectral_layout.__name__ == "spectral_layout"
    # a cap at or above the cells: all of them, no cells buffer
    call("debug.umap_grid", n_neighbors=[8], min_dist=[0.3], spread=[1], max_cells=N, n_epochs=5)
    assert set(taken()) == {"coords"}


def test_nothing_written(opened):
    s0 = state(opened)
    call("debug.umap_grid", n_neighbors=[5, 15], min_dist=[0.1], spread=[1.0, 2.0], n_epochs=20)
    taken()
    call("debug.umap_grid", n_neighbors=[6], min_dist=[0.2], spread=[1.0], init="pca", max_cells=50, n_epochs=10)
    taken()
    same(s0, state(opened))
    assert "neighbors" not in opened.uns and "umap" not in opened.uns and not opened.obsp


def test_refused(opened):
    for kw, msg in [
        ({"n_neighbors": []}, "n_neighbors: give at least one value"),
        ({"n_neighbors": [1]}, "n_neighbors: 1 must be at least 2"),
        ({"n_neighbors": [2.5]}, "not a whole number"),
        ({"spread": [0]}, "spread: 0.0 must be above 0"),
        ({"min_dist": [-0.1]}, "min_dist: -0.1 must be at least 0"),
        ({"init": "random"}, "init: 'random' is not one of spectral, pca"),
        ({"n_neighbors": list(range(2, 12)), "min_dist": [0.1, 0.2, 0.3], "spread": [1, 2, 3]}, "90 combinations · at most 64"),
        ({"max_cells": 3}, "cell cap: 3 must be at least 10"),
    ]:
        with pytest.raises(ValueError, match=msg):
            call("debug.umap_grid", **kw)
    with pytest.raises(LookupError, match="representation 'X_harmony' missing"):
        call("debug.umap_grid", use_rep="X_harmony")
    assert not rpc._BUFFERS


@pytest.mark.parametrize("at", [0, 1, 3])
def test_cancel(opened, at):
    """An interrupt (Cancel) before the graph, between layouts or in the second graph: KeyboardInterrupt, no buffers,
    the dataset as it was; through dispatch, the Cancelled error."""
    s0 = state(opened)
    seen = []

    def progress(label, done, total):
        seen.append((label, done, total))
        if done >= at and len(seen) > at:
            raise KeyboardInterrupt

    rpc.S.progress = progress
    with pytest.raises(KeyboardInterrupt):
        call("debug.umap_grid", n_neighbors=[5, 10], min_dist=[0.1, 0.5], n_epochs=10, init="pca")
    assert seen[0] == ("UMAP grid", 0, 4)
    assert not rpc._BUFFERS
    from sclab.tools.embedding import _umap_port as port
    assert port.spectral_layout.__name__ == "spectral_layout"
    seen.clear()
    out = json.loads(rpc.dispatch_sync("debug.umap_grid", json.dumps({"n_neighbors": [5, 10], "min_dist": [0.1, 0.5], "n_epochs": 10})))
    assert out["ok"] is False and out["error"]["type"] == "Cancelled"
    assert not rpc._BUFFERS
    rpc.S.progress = None
    same(s0, state(opened))


def test_progress(opened):
    seen = []
    rpc.S.progress = lambda label, done, total: seen.append((label, done, total))
    call("debug.umap_grid", n_neighbors=[5, 10], min_dist=[0.1], spread=[1.0], n_epochs=5)
    taken()
    assert seen == [("UMAP grid", 0, 2), ("UMAP grid", 0, 2), ("UMAP grid", 1, 2), ("UMAP grid", 1, 2), ("UMAP grid", 2, 2)]


@pytest.mark.parametrize("by_batch", [True, False])
def test_equals_the_steps(opened, by_batch):
    """A panel with the UMAP step's values (min_dist 0.5, spread 1, spectral, auto epochs, seed 0) and all cells is the
    real Neighbors + UMAP result to the bit, for the BBKNN graph (a batch key) and the plain one."""
    if not by_batch:
        call("step.panel_state", step="neighbors", params={"group_by_batch": False})
    r = call("debug.umap_grid", n_neighbors=[7, 12], min_dist=[0.1, 0.5], spread=[1.0], seed=0)
    xy = taken()["coords"].reshape(4, N, 2)
    assert r["neighbors"]["batch_key"] == ("batch" if by_batch else None)
    assert r["neighbors_params"].get("group_by_batch") is by_batch
    for i, k in ((1, 7), (3, 12)):
        assert (r["panels"][i]["n_neighbors"], r["panels"][i]["min_dist"]) == (k, 0.5)
        res = call("step.run", step="neighbors", params={**r["neighbors_params"], "n_neighbors": k})
        assert res["entry"]["status"] == "success" and res["entry"]["params"]["n_neighbors"] == k
        assert (res["entry"]["params"].get("batch_key") if by_batch else None) == r["neighbors"]["batch_key"]
        assert call("step.run", step="umap", params={})["entry"]["status"] == "success"
        assert np.array_equal(opened.obsm["X_2Dumap"], xy[i]), f"panel {i} differs from the steps' UMAP"
    # another seed or min_dist is not the step's
    assert not np.array_equal(xy[0], xy[1])


# ---------------------------------------------------------------- the kernel


def test_kernel_buffers_and_interrupt(tmp_path, kernel, comm):
    km, _ = kernel
    path = synthetic(tmp_path / "syn.h5ad")
    r = comm.call("dataset.open", {"path": str(path), "name": "syn.h5ad", "roles": {"X": "lognorm", "counts": "counts"}, "analyze": "X"}, timeout=120)
    assert r["ok"], r
    r = comm.call("debug.umap_grid", {"n_neighbors": [5, 10], "min_dist": [0.3], "spread": [1.0], "n_epochs": 20, "max_cells": 120}, timeout=120)
    assert r["ok"], r
    assert [b["name"] for b in r["buffers"]] == ["coords", "cells"]
    assert r["buffers"][0] == {"name": "coords", "dtype": "<f4", "n": 2 * 120 * 2}
    xy = np.frombuffer(r["_buffers"][0], dtype="<f4")
    assert len(xy) == 480 and np.isfinite(xy).all()
    assert any(e["event"]["type"] == "progress" and e["event"]["label"] == "UMAP grid" for e in comm.events)
    # Cancel: the kernel's interrupt stops a long grid; the dataset has no graph or embedding
    comm.events.clear()
    rid = comm.request("debug.umap_grid", {"n_neighbors": [5, 10, 15, 20], "min_dist": [0.1, 0.2, 0.3, 0.5], "spread": [0.5, 1, 2, 3], "n_epochs": 2000})
    comm.wait_event(lambda e: e["type"] == "progress" and e.get("label") == "UMAP grid" and (e.get("done") or 0) >= 1, timeout=60)
    assert comm.events[-1]["id"] == rid and rid not in comm.replies
    t0 = time.time()
    km.interrupt_kernel()
    out = comm.reply(rid, timeout=60)
    assert time.time() - t0 < 20
    assert out["ok"] is False and out["error"]["type"] == "Cancelled" and "buffers" not in out
    s = comm.call("dataset.summary")["result"]
    assert [o["key"] for o in s["obsm"]] == ["X_pca"]
