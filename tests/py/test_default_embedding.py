"""The summary carries the dataset info field ``default_embedding`` (top-level uns, CELLxGENE's) on every open path:
an .h5ad opened, an .h5ad (Decide later) and a Zarr store opened view only (lazily), a Zarr loaded. The app shows that obsm key first
(plots.autoDataKey; scripts/test-url-args.mjs covers the pick). Synthetic data mirroring the portal's case: a 3D UMAP
key next to a ``2d_projection`` default. The kernel answers with the same rpc.summary."""

from __future__ import annotations

import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 120, 20


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


@pytest.fixture(autouse=True)
def clean():
    call("dataset.close")
    yield
    call("dataset.close")


def _adata(default="X_2d_projection"):
    rng = np.random.default_rng(0)
    c = sp.random(N, G, density=0.3, format="csr", dtype=np.float32, random_state=0)
    c.data = np.ceil(c.data * 20)
    obs = pd.DataFrame({"grp": pd.Categorical(rng.choice(["A", "B"], N))}, index=[f"c{i}" for i in range(N)])
    a = ad.AnnData(X=c, obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(G)]))
    a.obsm["X_3d_umap_harmony_integration"] = rng.normal(size=(N, 3)).astype(np.float32)
    a.obsm["X_2d_projection"] = rng.normal(size=(N, 2)).astype(np.float32)
    if default is not None:
        a.uns["default_embedding"] = default
    return a


def test_h5ad_open_and_view_only(tmp_path):
    p = str(tmp_path / "proj.h5ad")
    _adata().write_h5ad(p)
    assert call("dataset.open", path=p, name="proj")["default_embedding"] == "X_2d_projection"
    call("dataset.close")
    v = call("dataset.open", path=p, name="proj", roles={}, analyze=None)  # Decide later: opened lazily
    assert v["default_embedding"] == "X_2d_projection"


def test_zarr_view_and_load(tmp_path):
    from sclab.io import write_web_zarr

    p = str(tmp_path / "proj.zarr")
    write_web_zarr(_adata(), p)
    v = call("dataset.view", path=p, name="proj")
    assert v["lazy"] is True and v["default_embedding"] == "X_2d_projection"
    assert call("dataset.load")["default_embedding"] == "X_2d_projection"


@pytest.mark.parametrize("value", [None, "", "  "])
def test_absent_or_empty(tmp_path, value):
    p = str(tmp_path / "none.h5ad")
    _adata(value).write_h5ad(p)
    assert "default_embedding" not in call("dataset.open", path=p, name="none")


def test_bytes_and_0d_values():
    a = _adata(None)
    a.uns["default_embedding"] = np.array("X_2d_projection")  # a 0-d array, as some readers give a scalar
    assert rpc._default_embedding(a) == {"default_embedding": "X_2d_projection"}
    a.uns["default_embedding"] = b"X_2d_projection"
    assert rpc._default_embedding(a) == {"default_embedding": "X_2d_projection"}
    a.uns["default_embedding"] = ["X_umap"]  # not a string: left out
    assert rpc._default_embedding(a) == {}


def test_capped_at_256_characters():
    a = _adata(None)
    a.uns["default_embedding"] = "e" * 256
    assert rpc._default_embedding(a) == {"default_embedding": "e" * 256}
    a.uns["default_embedding"] = "e" * 257  # longer than any obsm key worth naming: left out
    assert rpc._default_embedding(a) == {}
