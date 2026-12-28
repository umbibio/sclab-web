"""sclab dev101's write_web_zarr previews, opened through the app's RPC paths. ``x="csc"``: X is the gene-major matrix
itself (no X/csc), read gene by gene in view only (gene colour, Genes tab, a gene on an axis), the same once loaded
(sclab dev102: loaded as CSR with int32 indices). ``x="none"``: no X and no layers; it opens view only (obs, obsm, var),
and a gene's values are refused with sclab's reason (dev102: peek_sclab's ``x["reason"]``), as dataset.load and a whole
open are. Synthetic stores in tmp_path."""

from __future__ import annotations

import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 300, 40
# sclab dev102's reasons (peek_sclab's x["reason"], the KeyError of gene_values), passed on unchanged
NO_MATRIX_PREVIEW = "No expression matrix · preview written without one (write_web_zarr x='none')"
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


def test_gene_columns_as_peek_sclab_gene_major(tmp_path):
    # the app's metadata-only test agrees with sclab dev102's peek_sclab x entry on every kind of store
    from sclab.io import open_zarr, peek_sclab, write_web_zarr

    full = str(tmp_path / "full.zarr")
    write_web_zarr(_src(), full)
    plain = str(tmp_path / "plain.zarr")
    _src().write_zarr(plain)  # anndata's own: a CSR X, no gene-major copy
    bare = str(tmp_path / "bare.zarr")
    ad.AnnData(obs=pd.DataFrame(index=list("abcd")), var=pd.DataFrame(index=list("wxyz"))).write_zarr(bare)
    want = {
        full: {"kind": "csr", "gene_major": True, "reason": None},
        plain: {"kind": "csr", "gene_major": False, "reason": None},
        _preview(tmp_path, "csc")[0]: {"kind": "csc", "gene_major": True, "reason": None},
        _preview(tmp_path, "none")[0]: {"kind": "none", "gene_major": False, "reason": NO_MATRIX_PREVIEW},
        bare: {"kind": "none", "gene_major": False, "reason": NO_MATRIX},
    }
    for path, x in want.items():
        assert peek_sclab(path)["x"] == x, path
        g = open_zarr(path)
        assert peek_sclab(g)["x"] == x and rpc._gene_columns(g) is x["gene_major"], path
        assert rpc._no_matrix(g) == x["reason"], path
        assert call("dataset.inspect", path=path)["gene_columns"] is x["gene_major"], path


def test_inspect_none_preview_peeks_the_open_group(tmp_path, monkeypatch):
    # the shape of an x="none" store from peek_sclab on the group inspect opened: the store is not opened again
    import sclab._io as sio
    import sclab.io

    path, _a = _preview(tmp_path, "none")
    opens, peeked = [], []
    real_open, real_peek = sio.open_zarr, sio.peek_sclab

    def open_zarr(*a, **k):
        opens.append(a[0])
        return real_open(*a, **k)

    def peek_sclab(arg):
        peeked.append(arg)
        return real_peek(arg)

    for mod in (sio, sclab.io):
        monkeypatch.setattr(mod, "open_zarr", open_zarr)
        monkeypatch.setattr(mod, "peek_sclab", peek_sclab)
    info = call("dataset.inspect", path=path)
    assert (info["n_obs"], info["n_vars"]) == (N, G)
    assert len(opens) == 1 and len(peeked) == 1 and not isinstance(peeked[0], str)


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

    load_bytes = call("dataset.bytes")["bytes"]
    assert load_bytes == call("dataset.summary")["load_bytes"] == info["load_bytes"]
    s = call("dataset.load")
    assert s["lazy"] is False and rpc._lazy_store() is None
    X = rpc.S.adata.X
    # sclab dev102: a csc preview's X loads as CSR (int32 indices), as every other store's
    assert isinstance(X, sp.csr_matrix) and X.indices.dtype == np.int32 and X.indptr.dtype == np.int32
    assert abs(X - a.X).sum() == 0 and s["x_sparse"] is True
    # memory: the loaded X is what Load named, but for indptr (a row per cell now, not a column per gene)
    assert rpc._matrix_bytes(X) == load_bytes + 4 * (N - G)
    assert call("dataset.bytes")["bytes"] == rpc._adata_bytes(rpc.S.adata) > rpc._matrix_bytes(X)
    # row reads (each cell's totals and genes, as QC reads them) on the CSR fast path
    totals, genes = rpc._qc_stats(X)
    np.testing.assert_allclose(totals, np.asarray(a.X.sum(axis=1)).ravel(), rtol=1e-6)
    np.testing.assert_array_equal(genes, np.diff(a.X.indptr))
    np.testing.assert_allclose(X[7].toarray().ravel(), a.X[7].toarray().ravel())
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
    X = rpc.S.adata.X  # sclab dev102: read_adata returns it as CSR too
    assert isinstance(X, sp.csr_matrix) and X.indices.dtype == np.int32 and abs(X - a.X).sum() == 0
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
    # a gene's values: refused cleanly, with sclab's reason (the one a load gives), unquoted
    from sclab.io import gene_values, open_zarr, peek_sclab

    assert peek_sclab(path)["x"]["reason"] == NO_MATRIX_PREVIEW
    with pytest.raises(KeyError) as k:
        gene_values(open_zarr(path), 5)
    assert k.value.args[0] == NO_MATRIX_PREVIEW
    for method, params in (("plot.color", {"gene": "g5"}), ("plot.color", {"gene": "g5", "layer": "X"}),
                           ("plot.coords", {"data_key": "metadata", "x": "t", "y": "g5", "gene_y": True}),
                           ("genes.by_group", {"gene": "g5", "groupby": "grp"}),
                           ("genes.trend", {"gene": "g5", "x_key": "t"})):
        e = fail(method, **params)
        assert (e["type"], e["message"]) == ("LookupError", NO_MATRIX_PREVIEW), method
    e = fail("dataset.load")
    assert (e["type"], e["message"]) == ("ValueError", NO_MATRIX_PREVIEW)
    assert call("dataset.summary")["n_obs"] == N  # still open, view only
    # nothing claims a History for it: sclab's previews keep none (nor layer roles)
    assert call("dataset.summary")["history"] == [] and peek_sclab(path)["history_hash"] is None


def test_none_preview_open_whole_refused(tmp_path):
    path, _a = _preview(tmp_path, "none")
    e = fail("dataset.open", path=path, name="p_none.zarr")
    assert (e["type"], e["message"]) == ("ValueError", NO_MATRIX_PREVIEW)


def test_store_without_matrix_not_a_preview(tmp_path):
    # no X and no layers, not written as a preview: sclab's other reason, for a gene, a load and a whole open
    path = str(tmp_path / "bare.zarr")
    obs = pd.DataFrame({"grp": pd.Categorical(["A", "B"] * 2)}, index=list("abcd"))
    ad.AnnData(obs=obs, var=pd.DataFrame(index=list("wxyz"))).write_zarr(path)
    call("dataset.view", path=path, name="bare.zarr")
    assert (e := fail("plot.color", gene="x"))["message"] == NO_MATRIX and e["type"] == "LookupError"
    assert fail("dataset.load")["message"] == NO_MATRIX
    call("dataset.close")
    assert fail("dataset.open", path=path, name="bare.zarr")["message"] == NO_MATRIX
