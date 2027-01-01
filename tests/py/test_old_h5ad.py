""".h5ad files of older anndata (no encoding-type on the root), written here with h5py. 0.7's layout (a group per
element, categories under __categories) is read lazily like today's (sclab dev129), 0.7 .zarr stores too; 0.6's (obs,
var and obsm compound datasets, h5sparse_format, raw.X) can't be, so a view-only open reads it whole and is view only
all the same. Synthetic data."""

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
def test_view_only(tmp_path, monkeypatch, environment, writer, sparse):
    """0.7: view only with the data left in the file; 0.6: the whole file read. Both: Layer roles, then analyses."""
    monkeypatch.setattr(rpc.S, "environment", environment)
    lazy = writer is write_07
    path = _write(tmp_path, writer, sparse)
    info = call("dataset.inspect", path=path)  # the size check: shape, matrices, embeddings from the old layout
    assert (info["format"], info["n_obs"], info["n_vars"], info["obsm"]) == ("h5ad", N, M, ["X_umap"])
    assert [m["name"] for m in info["matrices"]] == ["X"]

    s = _open_view(path)
    xs, counts, umap = _data()
    a = rpc.S.adata
    assert s["roles_pending"] is True and s["lazy"] is False  # "lazy" is a Zarr to Load: this waits for Layer roles
    assert a.shape == (N, M) and [k for k in a.layers.keys() if k is not None] == []  # nothing made by sclab
    assert s["x_sparse"] is sparse and [o["key"] for o in s["obsm"]] == ["X_umap"]
    assert {c["name"]: c["kind"] for c in s["obs"]}["group"] == "categorical"

    # browsing: coordinates and obs; a gene's values only from a file read whole (an .h5ad has no gene-major copy)
    assert call("plot.coords", data_key="X_umap", x=0, y=1)
    assert call("obs.table", offset=0, limit=10)
    if lazy:
        assert rpc.S.store is not None and a.X is None and rpc.S.session.bytes_to_load
        assert fail("plot.color", gene="g1")["message"] == expression.SET_ROLES_FIRST
    else:
        assert rpc.S.store is None and rpc.S.session.bytes_to_load is None
        np.testing.assert_array_equal(a.X.toarray() if sp.issparse(a.X) else a.X, xs)
        assert call("dataset.bytes")["bytes"] >= xs.size * 4 // (2 if sparse else 1)
        color = call("plot.color", gene="g1")
        np.testing.assert_allclose(rpc._BUFFERS["values"], xs[:, 1])
        assert color["layer"] == "X"
        assert call("genes.by_group", gene="g1", groupby="group")["groups"]

    # everything but Layer roles waits for it
    for step in ("qc", "preprocess", "neighbors"):
        assert call("step.panel_state", step=step)["reason"] == expression.SET_ROLES_FIRST, step
    assert fail("step.run", step="neighbors")["message"] == expression.SET_ROLES_FIRST

    # Layer roles, then analyze
    call("step.run", step=expression.ROLES_STEP, params=ROLES)
    a = rpc.S.adata
    assert rpc.S.store is None and rpc.S.session.dataset.counts_layer == "raw" and a.X is a.layers["raw"]
    np.testing.assert_array_equal(a.X.toarray() if sp.issparse(a.X) else a.X, counts)
    s = call("dataset.summary")
    assert not s.get("roles_pending") and s["expression"]["analyze"] == "raw" and s["lazy"] is False
    assert call("dataset.live")["datasets"][0]["lazy"] is False
    assert list(a.obs["group"].cat.categories) == ["a", "b"]
    call("step.run", step="preprocess", params={})
    call("step.run", step="pca", params={"n_comps": 5})
    assert rpc.S.adata.obsm["X_pca"].shape == (N, 5)


def test_cancelled_load_of_a_07_file(tmp_path, monkeypatch):
    """Cancel while Layer roles loads it: still view only, the file open; Apply again loads it."""
    import sclab._io as sio

    _open_view(_write(tmp_path, write_07, True))
    f = rpc.S.store
    read = sio._read_x_and_layers

    def cancel(*_args, **_kwargs):
        raise KeyboardInterrupt

    monkeypatch.setattr(sio, "_read_x_and_layers", cancel)
    assert fail("step.run", step=expression.ROLES_STEP, params=ROLES)["type"] == "Cancelled"
    assert f.id.valid and rpc.S.store is f and rpc.S.adata.X is None
    monkeypatch.setattr(sio, "_read_x_and_layers", read)
    call("step.run", step=expression.ROLES_STEP, params=ROLES)
    assert not f.id.valid and rpc.S.store is None and rpc.S.adata.X is not None


@pytest.mark.parametrize("sparse", [False, True], ids=["dense", "sparse"])
def test_07_zarr_view_only(tmp_path, sparse):
    zarr = pytest.importorskip("zarr")
    xs, counts, umap = _data()
    path = str(tmp_path / "old.zarr")
    new = ad.AnnData(X=sp.csr_matrix(xs) if sparse else xs, obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                     var=pd.DataFrame(index=[f"g{i}" for i in range(M)]))
    new.obsm["X_umap"] = umap
    new.write_zarr(path)
    g = zarr.open_group(path, mode="r+", use_consolidated=False)
    for node in (g, g["X"]) if not sparse else (g,):  # as 0.7: no encoding on the root, none on a dense array
        for k in ("encoding-type", "encoding-version"):
            del node.attrs[k]
    zarr.consolidate_metadata(path)

    info = call("dataset.inspect", path=path)
    assert (info["n_obs"], info["n_vars"], [m["name"] for m in info["matrices"]]) == (N, M, ["X"])
    assert info["load_bytes"] >= (N * M * 4 if not sparse else 1)
    s = _open_view(path)
    assert s["roles_pending"] is True and rpc.S.store is not None and rpc.S.adata.X is None
    call("step.run", step=expression.ROLES_STEP, params={"roles": {"X": "scaled"}, "analyze": "X"})
    a = rpc.S.adata
    np.testing.assert_array_equal(a.X.toarray() if sp.issparse(a.X) else a.X, xs)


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


@pytest.mark.parametrize("writer", [write_06, write_07], ids=["0.6", "0.7"])
def test_as_a_new_format_view_only_open(tmp_path, writer):
    """The same data written by today's anndata and by an old layout end up the same."""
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
    today = _state()
    call("dataset.close")
    _open_view(_write(tmp_path, writer, True))
    assert (rpc.S.store is None) is (writer is write_06)
    old = _state()
    assert old[0] == today[0]
    assert old[1] == today[1]
    assert old[2] == today[2]
    assert old[3].keys() == today[3].keys()
    for k in old[3]:
        np.testing.assert_allclose(old[3][k], today[3][k])
    np.testing.assert_allclose(old[4], today[4])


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
    assert s["roles_pending"] is True and rpc.S.store is not None
    assert rpc.S.adata.X is None and set(s["layers"]) == {"c", "lc"}
    assert fail("plot.color", gene="g1")["message"] == expression.SET_ROLES_FIRST
    if environment == "kernel":  # as a newer file: no copy of data still in the file
        assert fail("dataset.duplicate", name="copy")["message"] == "Load the data into memory first"
    call("step.run", step=expression.ROLES_STEP, params={"roles": {"c": "counts", "lc": "lognorm"}, "analyze": "lc"})
    a = rpc.S.adata
    assert a.X is a.layers["lc"] and rpc.S.session.dataset.counts_layer == "c"


@pytest.mark.parametrize("writer", [write_06, write_07])
def test_no_matrix_at_all_is_refused(tmp_path, writer):
    path = _write(tmp_path, writer, True, x=None, raw=False)
    assert fail("dataset.open", path=path, name="old.h5ad")["message"] == (
        "No expression matrix · the file has no X and no layers")
    assert rpc.S.session is None


@pytest.mark.parametrize("writer", [write_06, write_07], ids=["0.6", "0.7"])
def test_viewer_temporary_analyses(tmp_path, writer):
    """The viewer opens through dataset.open: view only, its analyses wait for layer roles; an X open runs them."""
    _open_view(_write(tmp_path, writer, True))
    assert fail("viewer.temp_de", name="de", indices=list(range(30)))["message"] == expression.SET_ROLES_FIRST
    if writer is write_07:  # a Layers pick: as a newer file, the run loads it and analyzes that matrix
        r = call("viewer.temp_score", genes=["g1", "g2"], name="s", layer="raw")
        assert r["n"] == N and r["found"] == ["g1", "g2"] and rpc.S.store is None and rpc.S.adata.X is not None
    call("dataset.close")
    call("dataset.open", path=_write(tmp_path, writer, True, name="counts.h5ad"), name="counts.h5ad")
    assert call("viewer.temp_de", name="de", indices=list(range(30)))["n_cells"] == 30
