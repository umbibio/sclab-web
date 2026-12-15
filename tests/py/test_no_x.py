"""A file with no X (made outside sclab, the data only in layers) opens: a layer stands in for X (rpc._ensure_x), the
summary warns, the generated code applies the same substitution, and the choice survives a snapshot. Synthetic files."""

from __future__ import annotations

import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

TEXT = "No X in the file · using layer logcounts as X"
CAVEAT = " · counts rebuilt from logcounts"  # log1p(counts) inverts exactly: counts are rebuilt (sclab_web.expression)


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def fail(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert not r["ok"], r
    return r["error"]


def _no_x(path, layers, fmt="h5ad"):
    rng = np.random.default_rng(0)
    counts = rng.poisson(1.0, (30, 12))
    a = ad.AnnData(obs=pd.DataFrame(index=[f"c{i}" for i in range(30)]), var=pd.DataFrame(index=[f"g{i}" for i in range(12)]))
    mats = {"counts": sp.csr_matrix(counts.astype(np.float32)), "logcounts": sp.csr_matrix(np.log1p(counts).astype(np.float32))}
    for k in layers:
        a.layers[k] = mats[k]
    assert a.X is None
    out = str(path / f"nox.{fmt}")
    a.write_h5ad(out) if fmt == "h5ad" else a.write_zarr(out)
    return out


@pytest.fixture(autouse=True)
def clean():
    call("dataset.close")
    yield
    call("dataset.close")


def test_one_float_layer(tmp_path):
    s = call("dataset.open", path=_no_x(tmp_path, ["logcounts"]), name="nox.h5ad")
    assert s["open_warnings"] == [TEXT + CAVEAT]
    assert s["n_obs"] == 30 and s["x_dtype"] == "float32"
    a = rpc.S.adata
    assert a.X is a.layers["logcounts"]  # a reference, no copy
    assert a.layers["counts"].dtype == np.int32  # rebuilt from logcounts, not sclab's copy of X
    assert np.array_equal(a.layers["counts"].toarray(), np.rint(np.expm1(a.layers["logcounts"].toarray())))


def test_log_layer_as_x_counts_layer_as_counts(tmp_path):
    # the designer's defaults: a log-normalized layer as X, the integer layer as counts
    s = call("dataset.open", path=_no_x(tmp_path, ["logcounts", "counts"]), name="nox.h5ad")
    assert s["open_warnings"] == [TEXT]
    assert rpc.S.adata.X is rpc.S.adata.layers["logcounts"]
    assert rpc.S.session.dataset.counts_layer == "counts"


def test_integer_layer_as_counts(tmp_path):
    a = ad.AnnData(obs=pd.DataFrame(index=list("abcd")), var=pd.DataFrame(index=list("wxyz")))
    a.layers["lognorm"] = sp.csr_matrix(np.full((4, 4), 0.5, dtype=np.float32))
    a.layers["raw"] = np.arange(16, dtype=np.int64).reshape(4, 4)  # dense integers
    a.write_h5ad(tmp_path / "f.h5ad")
    s = call("dataset.open", path=str(tmp_path / "f.h5ad"), name="f.h5ad")
    assert s["open_warnings"] == ["No X in the file · using layer lognorm as X"]
    assert rpc.S.session.dataset.counts_layer == "raw" and "counts" not in rpc.S.adata.layers


def test_no_x_no_layers(tmp_path):
    a = ad.AnnData(obs=pd.DataFrame(index=list("abcd")), var=pd.DataFrame(index=list("wxyz")))
    a.write_h5ad(tmp_path / "e.h5ad")
    err = fail("dataset.open", path=str(tmp_path / "e.h5ad"), name="e.h5ad")
    assert err["message"] == "No expression matrix · the file has no X and no layers"
    assert rpc.S.adata is None


def test_generated_code_has_the_substitution(tmp_path):
    call("dataset.open", path=_no_x(tmp_path, ["logcounts"]), name="nox.h5ad")
    code = call("session.code")["code"]
    lines = code.splitlines()
    i = next(k for k, ln in enumerate(lines) if ln.startswith("adata = sclab.io.read_adata("))
    assert lines[i + 1].startswith("def rebuild_counts(")  # the counts first, then X
    j = next(k for k, ln in enumerate(lines) if ln.startswith('adata.X = adata.layers["logcounts"]'))
    assert lines[j - 1].startswith('adata.layers["counts"], adata.obs["counts_rebuilt_exact"] = rebuild_counts(')
    compile(code, "code", "exec")


def test_normal_file_unchanged(tmp_path):
    a = ad.AnnData(sp.csr_matrix(np.ones((4, 4), dtype=np.float32)), obs=pd.DataFrame(index=list("abcd")), var=pd.DataFrame(index=list("wxyz")))
    a.write_h5ad(tmp_path / "n.h5ad")
    s = call("dataset.open", path=str(tmp_path / "n.h5ad"), name="n.h5ad")
    assert "open_warnings" not in s
    assert "adata.X = " not in call("session.code")["code"]


def test_snapshot_keeps_the_note(tmp_path):
    call("dataset.open", path=_no_x(tmp_path, ["logcounts"]), name="nox.h5ad")
    snap = str(tmp_path / "snap.h5ad")
    call("snapshot.write", path=snap)
    s = call("snapshot.read", path=snap)
    assert s["open_warnings"] == [TEXT + CAVEAT]
    assert 'adata.X = adata.layers["logcounts"]' in call("session.code")["code"]


def test_merge_input_without_x(tmp_path):
    p = _no_x(tmp_path, ["counts"])
    r = call("merge.add_input", key="k1", path=p)
    assert r["n_obs"] == 30 and rpc._MERGE["k1"].X is not None
    call("merge.release")


def test_zarr_inspect_and_load(tmp_path):
    p = _no_x(tmp_path, ["logcounts"], fmt="zarr")
    info = call("dataset.inspect", path=p)
    assert (info["n_obs"], info["n_vars"]) == (30, 12)
    v = call("dataset.view", path=p, name="nox.zarr")
    assert v["lazy"] is True and "open_warnings" not in v
    s = call("dataset.load")
    assert s["open_warnings"] == [TEXT + CAVEAT] and s["lazy"] is False
    assert rpc.S.adata.X is rpc.S.adata.layers["logcounts"]


def test_zarr_without_x_and_layers(tmp_path):
    a = ad.AnnData(obs=pd.DataFrame(index=list("abcd")), var=pd.DataFrame(index=list("wxyz")))
    a.write_zarr(tmp_path / "e.zarr")
    call("dataset.view", path=str(tmp_path / "e.zarr"), name="e.zarr")
    assert "no X and no layers" in fail("dataset.load")["message"]
    assert call("dataset.summary")["lazy"] is True  # still view only, nothing half loaded


def test_h5ad_inspect_shape_without_x(tmp_path):
    info = call("dataset.inspect", path=_no_x(tmp_path, ["logcounts"]))
    assert (info["n_obs"], info["n_vars"]) == (30, 12)
