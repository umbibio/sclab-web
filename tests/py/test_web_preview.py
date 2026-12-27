"""sclab dev101's write_web_zarr previews, opened through the app's RPC paths. ``x="csc"``: X is the gene-major matrix
itself (no X/csc), read gene by gene in view only (gene colour, Genes tab, a gene on an axis), the same once loaded.
``x="none"``: no X and no layers; it opens view only (obs, obsm, var), and a gene's values are refused with the reason
dataset.load gives. Synthetic stores in tmp_path."""

from __future__ import annotations

import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 300, 40
NO_MATRIX = "No expression matrix · the file has no X and no layers"


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def fail(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert not r["ok"], r
    return r["error"]


@pytest.fixture(autouse=True)
def clean():
    call("dataset.close")
    yield
    call("dataset.close")


def _src():
    rng = np.random.default_rng(0)
    c = sp.random(N, G, density=0.3, format="csr", dtype=np.float32, random_state=0)
    c.data = np.ceil(c.data * 20)
    x = c.copy()
    x.data = np.log1p(x.data)
    obs = pd.DataFrame({"grp": pd.Categorical(rng.choice(["A", "B", "C"], N)), "t": rng.random(N)},
                       index=[f"c{i}" for i in range(N)])
    a = ad.AnnData(X=x, obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(G)]), layers={"counts": c})
    a.obsm["X_umap"] = rng.normal(size=(N, 2)).astype(np.float32)
    return a


def _preview(tmp_path, x):
    from sclab.io import open_zarr, write_web_zarr

    a = _src()
    path = str(tmp_path / f"p_{x}.zarr")
    write_web_zarr(a, path, x=x)
    g = open_zarr(path)
    assert dict(g.attrs)["sclab"] == {"preview": True, "x": x}  # sclab's flag
    assert "X/csc" not in g and "layers" not in g
    return path, a


def _col(a, j):
    return a.X[:, j].toarray().ravel()


def test_full_store_still_has_gene_columns(tmp_path):
    from sclab.io import write_web_zarr

    path = str(tmp_path / "full.zarr")
    write_web_zarr(_src(), path)  # x="both": X/csc as before
    assert call("dataset.inspect", path=path)["gene_columns"] is True


def test_csc_preview_view_only_and_loaded(tmp_path):
    path, a = _preview(tmp_path, "csc")
    info = call("dataset.inspect", path=path)
    assert (info["n_obs"], info["n_vars"], info["gene_columns"]) == (N, G, True)
    assert [m["name"] for m in info["matrices"]] == ["X"] and info["load_bytes"] > 0

    v = call("dataset.view", path=path, name="p_csc.zarr")
    assert v["lazy"] is True and not v.get("roles_pending")
    assert rpc._lazy_store() is not None

    def reads():
        out = {}
        r = call("plot.color", gene="g5")
        out["color"] = (r["layer"], rpc._BUFFERS["values"].copy())
        r = call("plot.color", gene="g5", layer="X")
        out["color_x"] = (r["layer"], rpc._BUFFERS["values"].copy())
        call("plot.coords", data_key="metadata", x="t", y="g5", gene_y=True)
        out["axis"] = rpc._BUFFERS["y"].copy()
        g = call("genes.by_group", gene="g5", groupby="grp")
        out["by_group"] = (g["layer"], [(x["group"], x["mean"]) for x in g["groups"]])
        t = call("genes.trend", gene="g5", x_key="t")
        out["trend"] = (t["layer"], t["n_cells"])
        return out

    before = reads()
    want = _col(a, 5)
    for k in ("color", "color_x"):
        assert before[k][0] == "X"
        np.testing.assert_allclose(before[k][1], want, rtol=1e-6)
    np.testing.assert_allclose(before["axis"], want, rtol=1e-6)
    means = {grp: float(want[(a.obs["grp"] == grp).to_numpy()].mean()) for grp in "ABC"}
    assert before["by_group"][0] == "X"
    for grp, m in before["by_group"][1]:
        assert m == pytest.approx(means[grp], rel=1e-5)
    assert before["trend"] == ("X", N)

    s = call("dataset.load")
    assert s["lazy"] is False and rpc._lazy_store() is None
    assert sp.issparse(rpc.S.adata.X) and abs(rpc.S.adata.X - a.X).sum() == 0
    after = reads()
    for k in ("color", "color_x"):
        assert after[k][0] == before[k][0]
        np.testing.assert_allclose(after[k][1], before[k][1], rtol=1e-6)
    np.testing.assert_allclose(after["axis"], before["axis"], rtol=1e-6)
    assert after["by_group"][0] == "X"
    for (g1, m1), (g2, m2) in zip(after["by_group"][1], before["by_group"][1]):
        assert g1 == g2 and m1 == pytest.approx(m2, rel=1e-5)
    assert after["trend"] == before["trend"]


def test_csc_preview_opens_whole(tmp_path):
    path, a = _preview(tmp_path, "csc")
    s = call("dataset.open", path=path, name="p_csc.zarr")
    assert s["lazy"] is False and (s["n_obs"], s["n_vars"]) == (N, G)
    call("plot.color", gene="g7")
    np.testing.assert_allclose(rpc._BUFFERS["values"], _col(a, 7), rtol=1e-6)


def test_none_preview_view_only_refuses_genes(tmp_path):
    path, _a = _preview(tmp_path, "none")
    info = call("dataset.inspect", path=path)
    # no matrix: the shape from obs and var (sclab's peek_sclab)
    assert (info["n_obs"], info["n_vars"], info["matrices"], info["gene_columns"]) == (N, G, [], False)
    assert info["load_bytes"] == 0 and "expression" not in info

    v = call("dataset.view", path=path, name="p_none.zarr")
    assert (v["n_obs"], v["n_vars"]) == (N, G) and v["lazy"] is False and v["roles_pending"] is True
    # what does not need a matrix works: embeddings, obs, var
    call("plot.coords", data_key="X_umap", x=0, y=1)
    assert rpc._BUFFERS["x"].shape == (N,)
    call("plot.color", column="grp")
    assert rpc._BUFFERS["codes"].shape == (N,)
    assert call("obs.table", offset=0, limit=5)
    assert [r[0] for r in call("var.table", offset=0, limit=3, columns=[])["rows"]] == ["g0", "g1", "g2"]
    # a gene's values: refused cleanly, with the reason a load gives
    for method, params in (("plot.color", {"gene": "g5"}), ("plot.color", {"gene": "g5", "layer": "X"}),
                           ("plot.coords", {"data_key": "metadata", "x": "t", "y": "g5", "gene_y": True}),
                           ("genes.by_group", {"gene": "g5", "groupby": "grp"}),
                           ("genes.trend", {"gene": "g5", "x_key": "t"})):
        e = fail(method, **params)
        assert (e["type"], e["message"]) == ("LookupError", NO_MATRIX), method
    e = fail("dataset.load")
    assert (e["type"], e["message"]) == ("ValueError", NO_MATRIX)
    assert call("dataset.summary")["n_obs"] == N  # still open, view only


def test_none_preview_open_whole_refused(tmp_path):
    path, _a = _preview(tmp_path, "none")
    e = fail("dataset.open", path=path, name="p_none.zarr")
    assert (e["type"], e["message"]) == ("ValueError", NO_MATRIX)
