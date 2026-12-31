"""An .h5ad written by anndata < 0.8 (no encoding-type on its root) can't be read lazily: a view-only open reads it
whole and is view only all the same. Both old layouts, written here with h5py: 0.7's (a group per element, categories
under __categories) and 0.6's (obs, var and obsm compound datasets, h5sparse_format, raw.X). Synthetic data."""

from __future__ import annotations

import json

import anndata as ad
import h5py
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import expression, rpc

STR = h5py.string_dtype()
N, M = 120, 40
ROLES = {"roles": {"X": "scaled", "raw": "counts"}, "analyze": "raw"}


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


def _data():
    """(X scaled, raw counts, UMAP): what an old Scanpy file held (X scaled, the counts in adata.raw)."""
    rng = np.random.default_rng(0)
    counts = rng.poisson(1.0, (N, M)).astype(np.float32)
    counts[:, 0] += 1
    x = ((counts - counts.mean(0)) / (counts.std(0) + 1e-6)).astype(np.float32)
    return x, counts, rng.normal(size=(N, 2)).astype(np.float32)


def _sparse_07(f, key, m):
    c = sp.csr_matrix(m)
    g = f.create_group(key)
    g.attrs["encoding-type"] = "csr_matrix"
    g.attrs["encoding-version"] = "0.1.0"
    g.attrs["shape"] = np.array(c.shape)
    for k in ("data", "indices", "indptr"):
        g.create_dataset(k, data=getattr(c, k))


def _frame_07(f, key, index, categories=()):
    g = f.create_group(key)
    g.attrs["encoding-type"] = "dataframe"
    g.attrs["encoding-version"] = "0.1.0"
    g.attrs["_index"] = "_index"
    g.attrs.create("column-order", [c[0] for c in categories], shape=(len(categories),), dtype=STR)
    g.create_dataset("_index", data=np.array(index, dtype=object), dtype=STR)
    for name, codes, values in categories:
        cats = g.create_dataset(f"__categories/{name}", data=np.array(values, dtype=object), dtype=STR)
        cats.attrs["ordered"] = False
        g.create_dataset(name, data=np.asarray(codes, dtype=np.int8)).attrs["categories"] = cats.ref


def write_07(path, x, raw, umap, sparse):
    """anndata 0.7: encoding-type on the elements, none on the root."""
    with h5py.File(path, "w") as f:
        if x is not None:
            _sparse_07(f, "X", x) if sparse else f.create_dataset("X", data=x)
        _frame_07(f, "obs", [f"c{i}" for i in range(N)], [("group", np.arange(N) % 2, ["a", "b"])])
        _frame_07(f, "var", [f"g{i}" for i in range(M)])
        f.create_dataset("obsm/X_umap", data=umap)
        f.create_group("uns")
        if raw is not None:
            _sparse_07(f, "raw/X", raw)
            _frame_07(f, "raw/var", [f"g{i}" for i in range(M)])


def write_06(path, x, raw, umap, sparse):
    """anndata 0.6: obs, var and obsm compound datasets, a sparse X with h5sparse_format, adata.raw as raw.X/raw.var."""
    var = np.zeros(M, dtype=[("index", "S8")])
    var["index"] = [f"g{i}".encode() for i in range(M)]
    obs = np.zeros(N, dtype=[("index", "S8"), ("group", "i1")])
    obs["index"] = [f"c{i}".encode() for i in range(N)]
    obs["group"] = np.arange(N) % 2
    obsm = np.zeros(N, dtype=[("X_umap", "f4", (2,))])
    obsm["X_umap"] = umap
    with h5py.File(path, "w") as f:
        if x is None:
            pass
        elif sparse:
            c = sp.csr_matrix(x)
            g = f.create_group("X")
            g.attrs["h5sparse_format"] = "csr"
            g.attrs["h5sparse_shape"] = np.array(c.shape)
            for k in ("data", "indices", "indptr"):
                g.create_dataset(k, data=getattr(c, k))
        else:
            f.create_dataset("X", data=x)
        f.create_dataset("obs", data=obs)
        f.create_dataset("var", data=var)
        f.create_dataset("obsm", data=obsm)
        f.create_group("uns").create_dataset("group_categories", data=np.array([b"a", b"b"]))
        if raw is not None:
            f.create_dataset("raw.X", data=raw)
            f.create_dataset("raw.var", data=var)


LAYOUTS = [(w, s) for w in (write_06, write_07) for s in (False, True)]
IDS = [f"{'0.6' if w is write_06 else '0.7'}-{'sparse' if s else 'dense'}" for w, s in LAYOUTS]


def _write(tmp_path, writer, sparse, name="old.h5ad", x="x", raw=True):
    xs, counts, umap = _data()
    out = str(tmp_path / name)
    writer(out, xs if x == "x" else None, counts if raw else None, umap, sparse)
    return out


def _open_view(path):
    return call("dataset.open", path=path, name="old.h5ad", roles={}, analyze=None)


@pytest.mark.parametrize("environment", ["browser", "kernel"])
@pytest.mark.parametrize("writer,sparse", LAYOUTS, ids=IDS)
def test_view_only_reads_the_whole_file(tmp_path, monkeypatch, environment, writer, sparse):
    monkeypatch.setattr(rpc.S, "environment", environment)
    path = _write(tmp_path, writer, sparse)
    assert expression.old_h5ad(path)
    info = call("dataset.inspect", path=path)  # the size check: shape, matrices, embeddings from the old layout
    assert (info["format"], info["n_obs"], info["n_vars"], info["obsm"]) == ("h5ad", N, M, ["X_umap"])
    assert [m["name"] for m in info["matrices"]] == ["X"]

    s = _open_view(path)
    assert s["roles_pending"] is True and s["lazy"] is False and "load_bytes" not in s
    assert rpc.S.store is None and rpc.S.session.bytes_to_load is None
    a = rpc.S.adata
    xs, counts, umap = _data()
    assert a.shape == (N, M) and [k for k in a.layers.keys() if k is not None] == []  # nothing made by sclab
    np.testing.assert_array_equal(a.X.toarray() if sp.issparse(a.X) else a.X, xs)
    assert s["x_sparse"] is sparse and [o["key"] for o in s["obsm"]] == ["X_umap"]
    assert call("dataset.live")["datasets"][0]["lazy"] is False
    assert call("dataset.bytes")["bytes"] >= xs.size * 4 // (2 if sparse else 1)

    # browsing: coordinates, obs, a gene's values from memory
    assert call("plot.coords", data_key="X_umap", x=0, y=1)
    assert call("obs.table", offset=0, limit=10)
    color = call("plot.color", gene="g1")
    np.testing.assert_allclose(rpc._BUFFERS["values"], xs[:, 1])
    assert color["layer"] == "X"
    assert call("genes.by_group", gene="g1", groupby="group")["groups"]

    # everything but Layer roles waits for it
    for step in ("qc", "preprocess", "neighbors"):
        assert call("step.panel_state", step=step)["reason"] == expression.SET_ROLES_FIRST, step
    assert fail("step.run", step="neighbors")["message"] == expression.SET_ROLES_FIRST
    assert fail("snapshot.write", path=str(tmp_path / "s.h5ad"))["message"] == expression.SET_ROLES_FIRST

    # Layer roles, then analyze
    call("step.run", step=expression.ROLES_STEP, params=ROLES)
    a = rpc.S.adata
    assert rpc.S.session.dataset.counts_layer == "raw" and a.X is a.layers["raw"]
    s = call("dataset.summary")
    assert not s.get("roles_pending") and s["expression"]["analyze"] == "raw"
    call("step.run", step="preprocess", params={})
    call("step.run", step="pca", params={"n_comps": 5})
    assert rpc.S.adata.obsm["X_pca"].shape == (N, 5)


def _state():
    """What a view-only open leads to: the summary's parts that don't name the file, then after Layer roles the
    History, the code and the matrices."""
    s = call("dataset.summary")
    before = {k: s.get(k) for k in ("n_obs", "n_vars", "x_dtype", "x_sparse", "layers", "roles_pending", "lazy",
                                    "expression")}
    call("step.run", step=expression.ROLES_STEP, params=ROLES)
    call("step.run", step="preprocess", params={})
    s = call("dataset.summary")
    code = call("session.code")["code"]
    a = rpc.S.adata
    dense = lambda m: m.toarray() if sp.issparse(m) else np.asarray(m)  # noqa: E731
    return (before, [(h["step"], h["params"]) for h in s["history"]], code,
            {k: dense(a.layers[k]) for k in a.layers.keys() if k is not None}, dense(a.X))


def test_as_a_new_format_view_only_open(tmp_path):
    """The same data written by today's anndata (read lazily) and by 0.7's layout (read whole) end up the same."""
    xs, counts, umap = _data()
    new = ad.AnnData(X=sp.csr_matrix(xs), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                     var=pd.DataFrame(index=[f"g{i}" for i in range(M)]))
    new.obs["group"] = pd.Categorical.from_codes(np.arange(N) % 2, ["a", "b"])
    new.obsm["X_umap"] = umap
    new.raw = ad.AnnData(X=sp.csr_matrix(counts), var=new.var.copy())
    (tmp_path / "new").mkdir()
    new.write_h5ad(tmp_path / "new" / "old.h5ad")
    _open_view(str(tmp_path / "new" / "old.h5ad"))
    assert rpc.S.store is not None
    lazy = _state()
    call("dataset.close")
    _open_view(_write(tmp_path, write_07, True))
    assert rpc.S.store is None
    whole = _state()
    assert whole[0] == lazy[0]
    assert whole[1] == lazy[1]
    assert whole[2] == lazy[2]
    assert whole[3].keys() == lazy[3].keys()
    for k in whole[3]:
        np.testing.assert_allclose(whole[3][k], lazy[3][k])
    np.testing.assert_allclose(whole[4], lazy[4])


def test_the_message_is_a_safety_net(tmp_path, monkeypatch):
    path = _write(tmp_path, write_07, True)
    monkeypatch.setattr(expression, "old_h5ad", lambda p: False)  # not told apart before: sclab refuses the lazy read
    assert _open_view(path)["roles_pending"] is True
    assert rpc.S.store is None


@pytest.mark.parametrize("writer,sparse", LAYOUTS, ids=IDS)
def test_an_open_that_analyzes_x(tmp_path, writer, sparse):
    s = call("dataset.open", path=_write(tmp_path, writer, sparse), name="old.h5ad")
    assert not s.get("roles_pending") and rpc.S.store is None and s["n_obs"] == N


@pytest.mark.parametrize("environment", ["browser", "kernel"])
def test_no_x_only_layers(tmp_path, monkeypatch, environment):
    """No X: sclab would fill it from a layer (or refuse, not knowing which); view only, it stays unfilled."""
    monkeypatch.setattr(rpc.S, "environment", environment)
    path = _write(tmp_path, write_07, True, x=None, raw=False)
    _, counts, _ = _data()
    with h5py.File(path, "r+") as f:
        _sparse_07(f, "layers/c", counts)
        _sparse_07(f, "layers/lc", np.log1p(counts))
    s = _open_view(path)
    assert s["roles_pending"] is True and s["x_dtype"] == "none"
    assert rpc.S.adata.X is None and set(s["layers"]) == {"c", "lc"}
    assert fail("plot.color", gene="g1")["message"] == expression.SET_ROLES_FIRST
    if environment == "kernel":  # a copy stays view only too
        call("dataset.duplicate", name="copy")
    call("step.run", step=expression.ROLES_STEP, params={"roles": {"c": "counts", "lc": "lognorm"}, "analyze": "lc"})
    a = rpc.S.adata
    assert a.X is a.layers["lc"] and rpc.S.session.dataset.counts_layer == "c"


@pytest.mark.parametrize("writer", [write_06, write_07])
def test_no_matrix_at_all_is_refused(tmp_path, writer):
    path = _write(tmp_path, writer, True, x=None, raw=False)
    assert fail("dataset.open", path=path, name="old.h5ad")["message"] == (
        "No expression matrix · the file has no X and no layers")
    assert rpc.S.session is None


def test_viewer_temporary_analyses(tmp_path):
    """The viewer opens through dataset.open: view only, its analyses wait for layer roles; an X open runs them."""
    _open_view(_write(tmp_path, write_07, True))
    assert fail("viewer.temp_de", name="de", indices=list(range(30)))["message"] == expression.SET_ROLES_FIRST
    call("dataset.close")
    call("dataset.open", path=_write(tmp_path, write_07, True, name="counts.h5ad"), name="counts.h5ad")
    assert call("viewer.temp_de", name="de", indices=list(range(30)))["n_cells"] == 30
