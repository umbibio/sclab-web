"""The step queue's promises and needs through the rpc (step.panel_state ``outputs`` and ``inputs``): sclab's Step.outputs and
Step.inputs (dev79) on the params the run would record, before the step ran; [] for steps that declare none. Records
without a ``kind`` are writes that are not results (Preprocess replaces X). Synthetic data only."""

from __future__ import annotations

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 150, 40


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


@pytest.fixture(autouse=True)
def _reset():
    yield
    rpc.S.__init__()


@pytest.fixture
def opened(tmp_path):
    rng = np.random.default_rng(0)
    c = rng.poisson(2.0, (N, G)).astype(np.float32)
    a = ad.AnnData(sp.csr_matrix(c), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"Gene{i:03d}" for i in range(G)]))
    a.layers["counts"] = sp.csr_matrix(c)
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    call("dataset.open", path=str(path), name="syn.h5ad")


def locs(state, slot):
    out = []
    for o in state["outputs"]:
        v = o["location"].get(slot)
        out += v if isinstance(v, list) else [v] if v else []
    return out


def test_pca_promises_x_pca_before_it_ran(opened):
    st = call("step.panel_state", step="pca")
    assert "X_pca" in locs(st, "obsm")
    assert st["outputs"][0]["kind"] == "embedding"
    assert locs(st, "X") == []
    assert st["inputs"] == [{"location": {"X": "X"}}]


def test_neighbors_umap_cluster(opened):
    nb = call("step.panel_state", step="neighbors")
    assert nb["reason"]  # no X_pca yet: the queue lets it wait for PCA's
    assert {"connectivities", "distances"} <= set(locs(nb, "obsp"))
    assert nb["outputs"][0]["kind"] == "graph"
    um = call("step.panel_state", step="umap", params={"n_components": 3})
    assert locs(um, "obsm") == ["X_3Dumap"]
    assert um["inputs"] == [{"location": {"obsp": ["connectivities"], "uns": "neighbors"}}]
    cl = call("step.panel_state", step="cluster")
    assert locs(cl, "obs") == ["leiden"]
    assert cl["inputs"] == um["inputs"]


def test_every_panel_has_the_keys(opened):
    for s in call("steps.list"):
        if not s["available"]:
            continue
        st = call("step.panel_state", step=s["name"])
        assert isinstance(st["outputs"], list), s["name"]
        assert isinstance(st["inputs"], list), s["name"]


def test_dependencies_come_from_declared_io(opened):
    # PCA reads X and Preprocess replaces it (a record without a kind: not a result)
    pre = call("step.panel_state", step="preprocess")
    assert locs(pre, "X") == ["X"] and any("kind" not in o and "X" in o["location"] for o in pre["outputs"])
    assert call("step.panel_state", step="pca")["inputs"] == [{"location": {"X": "X"}}]
    # Neighbors reads the obsm key its use_rep names (a key not in the data yet is a param value sclab doesn't resolve:
    # the queue's refs of the panel's values cover that until PCA ran)
    rpc.S.adata.obsm["X_pca"] = np.zeros((N, 5), dtype=np.float32)
    nb = call("step.panel_state", step="neighbors", params={"use_rep": "X_pca"})
    assert locs({"outputs": nb["inputs"]}, "obsm") == ["X_pca"]
    # the hardcoded implicit reads are gone
    assert "reads" not in call("step.panel_state", step="umap")


def test_declared_io_normalizes_sclab_records():
    assert rpc._declared_io(None) == [] and rpc._declared_io([]) == []  # unknown: a plugin that declares none
    got = rpc._declared_io([
        {"kind": "graph", "location": {"obsp": ["connectivities", None, ""], "uns": "neighbors", "obs": []}, "title": "G"},
        {"location": {"X": "X"}},
        {"location": {}},
        "junk",
    ])
    assert got == [{"kind": "graph", "location": {"obsp": ["connectivities"], "uns": "neighbors"}, "title": "G"}, {"location": {"X": "X"}}]
