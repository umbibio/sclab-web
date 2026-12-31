"""UMAP's presets and Keep alt-preset UMAPs (sclab dev123) and ``drop_embeddings`` on the rpc path: the panel's values
and the graph's neighbors, the keys and History of runs with the toggle off and on, one progress report per preset,
replay (also of an entry from before the presets), the drop's History, code and refusal, and the steps built on an
embedding. Synthetic data."""

from __future__ import annotations

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import sclab
import scipy.sparse as sp
from packaging.version import Version

from sclab_web import rpc

pytestmark = pytest.mark.skipif(Version(sclab.__version__) < Version("0.5.0.dev126"), reason="needs sclab >= 0.5.0.dev126")

N, G = 60, 30


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


def open_data(path):
    return call("dataset.open", path=str(path), name=path.name, roles={"X": "lognorm", "counts": "counts"}, analyze="X")


def run(step, params=None):
    r = call("step.run", step=step, params=params or {})
    assert r["entry"]["status"] == "success", r["entry"]
    return r["entry"]["params"]


def panel(params=None):
    return call("step.panel_state", step="umap", params=params or {})


@pytest.fixture()
def data(tmp_path):
    x = np.random.default_rng(0).poisson(2.0, (N, G)).astype(np.float32)
    a = ad.AnnData(sp.csr_matrix(np.log1p(x)), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"g{i}" for i in range(G)]))
    a.layers["counts"] = sp.csr_matrix(x)
    path = tmp_path / "cells.h5ad"
    a.write_h5ad(path)
    open_data(path)
    run("pca", {"n_comps": 5})
    yield path
    rpc.set_progress(None)
    rpc.S.__init__()


def graph():
    run("neighbors", {"n_neighbors": 10})


def keys():
    return [k for k in rpc.S.adata.obsm if "umap" in k]


def test_panel(data):
    assert "n_neighbors" not in panel()  # no graph yet: no hint
    graph()
    state = panel()
    assert state["n_neighbors"] == 10
    assert list(state["params"]["preset"]["value"]) == ["default"]
    assert state["params"]["keep_alt_presets"]["value"] is False
    state = panel({"preset": ["tight"]})
    assert (state["params"]["min_dist"]["value"], state["params"]["spread"]["value"]) == (0.2, 1.0)
    state = panel({"preset": ["custom"], "min_dist": 0.3, "spread": 1.0})
    assert (state["params"]["min_dist"]["value"], state["params"]["min_dist"]["enabled"]) == (0.3, True)
    assert panel({"preset": [], "keep_alt_presets": True})["reason"] == "Choose a preset"


def test_one_preset(data):
    graph()
    seen = []
    rpc.set_progress(lambda *a: seen.append(a))
    p = run("umap", {"preset": ["tight"]})
    assert (p["preset"], p["keep_alt_presets"], p["min_dist"], p["spread"]) == ("tight", False, 0.2, 1.0)
    assert keys() == ["X_2Dumap"] and not seen
    p = run("umap", {"preset": ["custom"], "min_dist": 0.3, "spread": 1.0})
    assert (p["preset"], p["min_dist"]) == ("custom", 0.3)


def test_alt_presets(data):
    graph()
    seen = []
    rpc.set_progress(lambda *a: seen.append(a))
    p = run("umap", {"preset": ["default", "tight", "loose"], "keep_alt_presets": True})
    assert seen == [("UMAP · tight", 1, 3), ("UMAP · loose", 2, 3), ("UMAP · default", 3, 3)]
    assert sorted(keys()) == ["X_2Dumap", "X_2Dumap_loose", "X_2Dumap_tight"]
    assert sorted(p["preset"]) == ["default", "loose", "tight"] and p["keep_alt_presets"] is True
    assert {r["name"]: (r["min_dist"], r["spread"], r["key"]) for r in p["presets"]} == {
        "default": (0.5, 1.0, "X_2Dumap"), "tight": (0.2, 1.0, "X_2Dumap_tight"), "loose": (0.8, 1.0, "X_2Dumap_loose")}
    assert not np.allclose(rpc.S.adata.obsm["X_2Dumap"], rpc.S.adata.obsm["X_2Dumap_tight"])
    assert "key_added=" in call("session.code")["code"]
    run("umap", {"preset": ["tight"], "keep_alt_presets": True, "n_components": 3})
    assert rpc.S.adata.obsm["X_3Dumap_tight"].shape == (N, 3)


def test_replay(data):
    graph()
    run("umap", {"preset": ["default", "tight"], "keep_alt_presets": True})
    history = rpc.summary()["history"]
    before = {k: np.asarray(rpc.S.adata.obsm[k]) for k in keys()}
    # an entry from before the presets: what ran is named
    old = {"step": "UMAP", "params": {"n_components": 3, "min_dist": 0.2, "spread": 1.0, "init": "spectral", "n_epochs": None, "random_state": 0, "zero_center": False}}
    open_data(data)
    call("session.replay", entries=[*history, old])
    assert sorted(keys()) == ["X_2Dumap", "X_2Dumap_tight", "X_3Dumap"]
    for k, v in before.items():
        np.testing.assert_allclose(rpc.S.adata.obsm[k], v, rtol=1e-4)
    assert rpc.summary()["history"][-1]["params"]["preset"] == "tight"


def test_drop_embeddings(data):
    graph()
    run("umap", {"preset": ["default", "tight"], "keep_alt_presets": True})
    assert call("columns.list", axis="obs")["support"]["drop_embeddings"] is True
    built = call("embeddings.dependants", keys=["X_pca", "X_2Dumap_tight"])
    assert built["X_pca"] == ["Neighbors", "UMAP"] and built["X_2Dumap_tight"] == []

    n = len(rpc.summary()["history"])
    with pytest.raises(ValueError, match="unknown embeddings: \\['X_nope'\\]"):
        call("step.run", step="drop_embeddings", params={"keys": ["X_2Dumap_tight", "X_nope"]})
    assert len(rpc.summary()["history"]) == n and "X_2Dumap_tight" in rpc.S.adata.obsm

    run("drop_embeddings", {"keys": ["X_2Dumap_tight"]})
    entry = rpc.summary()["history"][-1]
    assert (entry["step"], entry["params"]) == ("drop_embeddings", {"keys": ["X_2Dumap_tight"]})
    assert keys() == ["X_2Dumap"]
    assert 'del adata.obsm["X_2Dumap_tight"]' in call("session.code")["code"]

    history = rpc.summary()["history"]
    open_data(data)
    call("session.replay", entries=history)
    assert keys() == ["X_2Dumap"]


def test_history_names(data):
    """The names History shows for alt copies are recorded when a step runs (the app's note), sclab's params unchanged."""
    graph()

    def umap(n):
        run("umap", {"n_components": n, "preset": ["default", "tight"], "keep_alt_presets": True})

    def drops():
        return [e for e in call("dataset.summary")["history"] if e["step"] == "drop_embeddings"]

    umap(3)
    umap(2)
    run("drop_embeddings", {"keys": ["X_2Dumap_tight", "X_3Dumap_tight"]})
    both = {"X_2Dumap_tight": "UMAP 2D · tight", "X_3Dumap_tight": "UMAP 3D · tight"}
    assert drops()[-1]["names"] == both
    assert drops()[-1]["params"] == {"keys": ["X_2Dumap_tight", "X_3Dumap_tight"]}
    run("drop_embeddings", {"keys": ["X_3Dumap"]})
    assert drops()[0]["names"] == both  # no 3D UMAP left: as recorded
    umap(2)
    run("drop_embeddings", {"keys": ["X_2Dumap_tight"]})
    umap(3)
    assert drops()[-1]["names"] == {"X_2Dumap_tight": "UMAP · tight"}  # dropped without a 3D UMAP

