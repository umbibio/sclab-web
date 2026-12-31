"""Keys with "/" (uns["spatial"]["lib/1"], an obsm key, an obs column "genes/UMI"): anndata refuses to write them, so
they are written renamed, the renames recorded in the file, and come back on read (slash_keys.py). Synthetic data."""

from __future__ import annotations

import json
import os

import anndata as ad
import h5py
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from conftest import run_code
from sclab_web import rpc, slash_keys, start_over

N, M = 60, 20


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


@pytest.fixture(autouse=True)
def clean():
    call("dataset.close")
    yield
    call("dataset.close")


def _plain(path):
    rng = np.random.default_rng(0)
    a = ad.AnnData(sp.csr_matrix(rng.poisson(1.0, (N, M)).astype(np.float32)),
                   obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"g{i}" for i in range(M)]))
    a.write_h5ad(path)
    return str(path)


# run in this process and (as a string) in a kernel
ADD_KEYS = """
def add_keys(a):
    import numpy as np, pandas as pd
    n, m = a.shape
    a.uns["spatial"] = {"lib/1": {"images": {"hires": np.ones((2, 2, 3))}, "scalefactors": {"spot": 1.5}},
                        "lib%2F1": {"spot": 2.0}}  # a key that looks renamed stays as it is
    a.uns["sets"] = {"PI3K/AKT": ["g1", "g2"], ".": 1.0}
    a.obsm["X/spatial"] = np.arange(n * 2, dtype=np.float32).reshape(n, 2)
    a.obsm["table"] = pd.DataFrame({"a/b": np.arange(n)}, index=a.obs_names)
    a.obs["genes/UMI"] = pd.Categorical(["u", "v"] * (n // 2))
    a.uns["genes/UMI_colors"] = np.array(["#000000", "#ffffff"])
    a.var["len/kb"] = np.arange(m)
    a.varm["w/x"] = np.ones((m, 2))
    a.obsp["d/e"] = np.eye(n)
    a.layers["l/1"] = a.X * 2
    raw = a.copy()
    a.raw = raw
"""
exec(ADD_KEYS)  # noqa: S102 - add_keys


def check(a):
    """Every key back under its own name, with its values."""
    assert set(a.uns["spatial"]) == {"lib/1", "lib%2F1"}
    lib = a.uns["spatial"]["lib/1"]
    np.testing.assert_array_equal(lib["images"]["hires"], np.ones((2, 2, 3)))
    assert lib["scalefactors"]["spot"] == 1.5 and a.uns["spatial"]["lib%2F1"]["spot"] == 2.0
    assert set(a.uns["sets"]) == {"PI3K/AKT", "."}
    assert list(a.uns["sets"]["PI3K/AKT"]) == ["g1", "g2"]
    np.testing.assert_array_equal(a.obsm["X/spatial"], np.arange(N * 2).reshape(N, 2))
    assert list(a.obsm["table"].columns) == ["a/b"]
    assert list(a.obs["genes/UMI"].astype(str)) == ["u", "v"] * (N // 2)
    assert list(a.uns["genes/UMI_colors"]) == ["#000000", "#ffffff"]
    np.testing.assert_array_equal(a.var["len/kb"], np.arange(M))
    assert a.varm["w/x"].shape == (M, 2) and a.obsp["d/e"].shape == (N, N)
    np.testing.assert_allclose(a.layers["l/1"].toarray(), a.X.toarray() * 2)
    assert "len/kb" in a.raw.var.columns
    assert slash_keys.RECORD not in a.uns.get("sclab", {})


def _opened(tmp_path):
    call("dataset.open", path=_plain(tmp_path / "v.h5ad"), name="visium.h5ad")
    add_keys(rpc.S.adata)  # noqa: F821
    return rpc.S.adata


def test_anndata_refuses_them(tmp_path):
    a = _opened(tmp_path)
    with pytest.raises(ValueError, match="Forward slashes"):
        a.write_h5ad(tmp_path / "no.h5ad")


def test_the_browser_copy(tmp_path):
    a = _opened(tmp_path)
    call("snapshot.write", path=str(tmp_path / "copy.h5ad"))
    check(a)  # the open dataset keeps its names
    with h5py.File(tmp_path / "copy.h5ad") as f:  # what was written, and the record of it
        assert set(f["uns/spatial"]) == {"lib%2F1", "lib%2F1~"}
        assert "X%2Fspatial" in f["obsm"] and "genes%2FUMI" in f["obs"]
        record = json.loads(f["uns/sclab/web_escaped_keys"].asstr()[()])
    assert [["obsm"], "X%2Fspatial", "X/spatial"] in record
    # exported compressed from the copy (a dataset that isn't open), then both read back
    call("snapshot.compress", src=str(tmp_path / "copy.h5ad"), dst=str(tmp_path / "gz.h5ad"))
    for name in ("copy.h5ad", "gz.h5ad"):
        call("snapshot.read", path=str(tmp_path / name))
        check(rpc.S.adata)
    call("snapshot.write", path=str(tmp_path / "again.h5ad"))  # and again: the same
    call("snapshot.read", path=str(tmp_path / "again.h5ad"))
    check(rpc.S.adata)


@pytest.mark.parametrize("fmt", ["h5ad", "zarr"])
def test_export_and_reopen(tmp_path, fmt):
    _opened(tmp_path)
    out = str(tmp_path / f"out.{fmt}")
    call(f"dataset.export_{fmt}", path=out)
    call("dataset.open", path=out, name=f"out.{fmt}")
    check(rpc.S.adata)
    assert {o["key"] for o in call("dataset.summary")["obsm"]} >= {"X/spatial", "table"}


def test_zarr_view_then_load(tmp_path):
    _opened(tmp_path)
    out = str(tmp_path / "out.zarr")
    call("dataset.export_zarr", path=out)
    s = call("dataset.view", path=out)
    assert "genes/UMI" in [o["name"] for o in s["obs"]] and "X/spatial" in [o["key"] for o in s["obsm"]]
    call("dataset.load")
    check(rpc.S.adata)


def test_as_it_is_without_them(tmp_path):
    call("dataset.open", path=_plain(tmp_path / "v.h5ad"), name="v.h5ad")
    a = rpc.S.adata
    assert slash_keys.writable(a) is a
    call("snapshot.write", path=str(tmp_path / "copy.h5ad"))
    with h5py.File(tmp_path / "copy.h5ad") as f:
        assert slash_keys.RECORD not in f["uns"].get("sclab", {})


def test_start_over_keeps_such_a_column(tmp_path, monkeypatch):
    monkeypatch.setenv("SCLAB_WEB_START_OVER_DIR", str(tmp_path / "kept"))
    kept = pd.DataFrame({"genes/UMI": [1.0, 2.0], "b": ["x", "y"]}, index=["c0", "c1"])
    start_over.save({"id": "s1"}, kept)
    pd.testing.assert_frame_equal(start_over.load("s1"), kept, check_dtype=False)


def test_kernel_saves(kernel, comm, tmp_path):
    """Save to a server file (h5ad and Zarr) and the temp file of a backend switch."""
    _, kc = kernel
    top = tmp_path / "root"
    top.mkdir()
    _plain(top / "v.h5ad")

    def ok(r):
        assert r["ok"] is True, r
        return r["result"]

    assert run_code(kc, f"import sclab_web.kernel as k; k._ROOT[0] = {str(top)!r}")["status"] == "ok"
    try:
        ok(comm.call("dataset.open", {"path": str(top / "v.h5ad"), "name": "visium.h5ad"}, timeout=120))
        r = run_code(kc, ADD_KEYS + "from sclab_web import rpc\nadd_keys(rpc.S.adata)\n")
        assert r["status"] == "ok", r
        for fmt in ("h5ad", "zarr"):
            ok(comm.call("dataset.save_server", {"path": f"saved.{fmt}", "fmt": fmt}, timeout=120))
        temp = ok(comm.call("dataset.save_temp", {}, timeout=120))
        for path in (top / "saved.h5ad", top / "saved.zarr", top / temp["path"]):
            assert os.path.exists(path)
            call("dataset.open", path=str(path), name="back.h5ad")
            check(rpc.S.adata)
        ok(comm.call("dataset.drop_temp", {"path": temp["path"]}))
    finally:
        ok(comm.call("dataset.close", {}))
        run_code(kc, "import sclab_web.kernel as k; k._ROOT[0] = None")
