"""A file with no X (made outside sclab, the data only in layers): nothing is put in X for the user. Without layer roles
it opens view only (lazily: no Session on an X of None), every step says "Set layer roles first", and the step Layer
roles makes it analyzable. Synthetic files."""

from __future__ import annotations

import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import expression, rpc


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def fail(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert not r["ok"], r
    return r["error"]


def _no_x(path, layers, fmt="h5ad", names=None):
    """No X; the layers ``layers`` ("counts", "logcounts"), named by ``names`` (default: the same)."""
    rng = np.random.default_rng(0)
    counts = rng.poisson(1.0, (30, 12))
    counts[:, 0] += 1
    a = ad.AnnData(obs=pd.DataFrame(index=[f"c{i}" for i in range(30)]), var=pd.DataFrame(index=[f"g{i}" for i in range(12)]))
    a.obsm["X_umap"] = rng.normal(size=(30, 2))
    mats = {"counts": sp.csr_matrix(counts.astype(np.float32)), "logcounts": sp.csr_matrix(np.log1p(counts).astype(np.float32))}
    for k in layers:
        a.layers[(names or {}).get(k, k)] = mats[k]
    assert a.X is None
    out = str(path / f"nox.{fmt}")
    a.write_h5ad(out) if fmt == "h5ad" else a.write_zarr(out)
    return out


@pytest.fixture(autouse=True)
def clean():
    call("dataset.close")
    yield
    call("dataset.close")


UNKNOWN = {"logcounts": "lc", "counts": "c"}  # names that hint no role: nothing inferred


def test_opens_view_only_with_nothing_assigned(tmp_path):
    s = call("dataset.open", path=_no_x(tmp_path, ["logcounts", "counts"], names=UNKNOWN), name="nox.h5ad")
    assert s["roles_pending"] is True and s["lazy"] is False  # not a Zarr to load: the roles first
    assert s["open_warnings"] == [expression.SET_ROLES_FIRST]  # nothing was chosen: the toast
    assert s["expression"]["pending"] is True and s["expression"]["analyze"] is None
    a = rpc.S.adata
    assert a.X is None and len([k for k in a.layers.keys() if k is not None]) == 0  # still in the file
    assert set(s["layers"]) == {"lc", "c"}
    # browsing works: obs, obsm, plots of stored columns
    assert call("plot.coords", data_key="X_umap", x=0, y=1)
    assert call("obs.table", offset=0, limit=10)
    # every step but Layer roles: "Set layer roles first"
    for step in ("qc", "neighbors", "umap", expression.TRANSFORM_STEP):
        ps = call("step.panel_state", step=step)
        assert ps["reason"] == expression.SET_ROLES_FIRST and ps["needs_load"] is False, step
    assert fail("step.run", step="umap")["message"] == expression.SET_ROLES_FIRST
    ps = call("step.panel_state", step=expression.ROLES_STEP)
    assert ps["reason"] == expression.NO_ANALYZE  # nothing chosen yet
    assert ps["layer_roles"]["pending"] is True
    assert ps["params"]["roles"]["value"] == {}  # nothing inferred: every row "Choose a role"
    assert ps["params"]["analyze"]["value"] is None and ps["params"]["analyze"]["options"] == [["Decide later", None]]
    assert fail("snapshot.write", path=str(tmp_path / "s.h5ad"))["message"] == expression.SET_ROLES_FIRST
    assert call("dataset.live")["datasets"][0]["lazy"] is False


def test_no_dialog_confident_roles(tmp_path):
    # no dialog, nothing recorded: names and content agree, the roles are applied
    s = call("dataset.open", path=_no_x(tmp_path, ["logcounts", "counts"]), name="nox.h5ad")
    assert "roles_pending" not in s and "open_warnings" not in s
    assert s["expression"]["text"] == "analyze with logcounts · raw counts: counts"
    assert s["expression"]["open"]["roles"] == {"logcounts": "lognorm", "counts": "counts"}
    a = rpc.S.adata
    assert a.X is a.layers["logcounts"] and rpc.S.session.dataset.counts_layer == "counts"


def test_layer_roles_apply_after_view_only(tmp_path):
    call("dataset.open", path=_no_x(tmp_path, ["logcounts", "counts"], names=UNKNOWN), name="nox.h5ad")
    r = call("step.run", step=expression.ROLES_STEP, params={"roles": {"lc": "lognorm", "c": "counts"}, "analyze": "lc"})
    s = r["summary"]
    assert "roles_pending" not in s and s["lazy"] is False and "open_warnings" not in s
    assert s["expression"]["text"] == "analyze with lc · raw counts: c"
    a = rpc.S.adata
    assert a.X is a.layers["lc"]  # a reference, no copy
    assert rpc.S.session.dataset.counts_layer == "c" and rpc.S.store is None
    assert r["entry"]["step"] == expression.ROLES_STEP
    # 30 cells of ~12 counts: QC's default Min counts (50) would leave none (its "No cells left" reason)
    loose = {"min_counts": 0, "min_genes": 0}
    assert call("step.panel_state", step="qc", params=loose)["reason"] is None
    call("step.run", step="qc", params=loose)


def test_h5ad_view_only_is_sclabs_lazy_read(tmp_path):
    """sclab's read_adata(lazy=True) of a local .h5ad (dev66): the store is the h5py File sclab reads X and the layers
    from. Gene Expression and gene values say "Set layer roles first" (not sclab's "Load the data into memory first":
    the roles come first, the step Layer roles loads), without failing. Freeing the dataset closes the file."""
    call("dataset.open", path=_no_x(tmp_path, ["logcounts", "counts"], names=UNKNOWN), name="nox.h5ad")
    f = rpc.S.store
    assert type(f).__module__.startswith("h5py") and f is expression._lazy_group(rpc.S.adata) and f.id.valid
    ps = call("step.panel_state", step="gene_expression")
    assert ps["reason"] == expression.SET_ROLES_FIRST and ps["needs_load"] is False
    err = fail("plot.color", gene="g1")
    assert (err["type"], err["message"]) == ("LookupError", expression.SET_ROLES_FIRST)
    call("dataset.close")
    assert not f.id.valid  # closed with the dataset
    # an open that replaces a view-only .h5ad closes its file too
    call("dataset.open", path=_no_x(tmp_path, ["logcounts", "counts"], names=UNKNOWN), name="nox.h5ad")
    f = rpc.S.store
    (tmp_path / "b").mkdir()
    call("dataset.open", path=_no_x(tmp_path / "b", ["logcounts", "counts"]), name="nox.h5ad")
    assert not f.id.valid and rpc.S.store is None


def test_h5ad_load_cancel_then_retry(tmp_path, monkeypatch):
    """A Layer roles run cancelled while it loads X and the layers (Cancel's KeyboardInterrupt): nothing changes, the
    file stays open (sclab's load_x), Apply again loads it and sclab closes the file."""
    import sclab._io as sio

    call("dataset.open", path=_no_x(tmp_path, ["logcounts", "counts"], names=UNKNOWN), name="nox.h5ad")
    f = rpc.S.store
    read = sio._read_x_and_layers

    def cancel(*_args, **_kwargs):
        raise KeyboardInterrupt

    monkeypatch.setattr(sio, "_read_x_and_layers", cancel)
    params = {"roles": {"lc": "lognorm", "c": "counts"}, "analyze": "lc"}
    assert fail("step.run", step=expression.ROLES_STEP, params=params)["type"] == "Cancelled"
    assert f.id.valid and rpc.S.store is f and rpc.S.adata.X is None
    assert call("dataset.summary")["roles_pending"] is True
    monkeypatch.setattr(sio, "_read_x_and_layers", read)
    r = call("step.run", step=expression.ROLES_STEP, params=params)
    assert r["entry"]["status"] == "success" and rpc.S.adata.X is rpc.S.adata.layers["lc"]
    assert not f.id.valid and rpc.S.store is None


def test_session_guard():
    a = ad.AnnData(obs=pd.DataFrame(index=list("abcd")), var=pd.DataFrame(index=list("wxyz")))
    a.layers["l"] = np.ones((4, 4), dtype=np.float32)
    with pytest.raises(ValueError, match=expression.NO_ANALYZE):
        rpc._new_session(a)
    assert "l" in a.layers and a.X is None  # nothing assigned


def test_no_x_no_layers(tmp_path):
    a = ad.AnnData(obs=pd.DataFrame(index=list("abcd")), var=pd.DataFrame(index=list("wxyz")))
    a.write_h5ad(tmp_path / "e.h5ad")
    err = fail("dataset.open", path=str(tmp_path / "e.h5ad"), name="e.h5ad")
    assert err["message"] == "No expression matrix · the file has no X and no layers"
    assert rpc.S.adata is None


def test_normal_file_unchanged(tmp_path):
    a = ad.AnnData(sp.csr_matrix(np.ones((4, 4), dtype=np.float32)), obs=pd.DataFrame(index=list("abcd")), var=pd.DataFrame(index=list("wxyz")))
    a.write_h5ad(tmp_path / "n.h5ad")
    s = call("dataset.open", path=str(tmp_path / "n.h5ad"), name="n.h5ad")
    assert "open_warnings" not in s and "expression" not in s and "roles_pending" not in s
    assert "adata.X = " not in call("session.code")["code"]


def test_legacy_note_still_reads(tmp_path):
    # sclab-web 0.1.0-dev.31 recorded {"layer", "counts_like"} when a layer stood in for a missing X
    rng = np.random.default_rng(0)
    m = sp.csr_matrix(rng.poisson(1.0, (8, 5)).astype(np.float32))
    a = ad.AnnData(m, obs=pd.DataFrame(index=[f"c{i}" for i in range(8)]), var=pd.DataFrame(index=[f"g{i}" for i in range(5)]))
    a.layers["logcounts"] = m
    a.uns["sclab"] = {"web_x_layer": json.dumps({"layer": "logcounts", "counts_like": False})}
    a.write_h5ad(tmp_path / "old.h5ad")
    s = call("snapshot.read", path=str(tmp_path / "old.h5ad"))
    assert s["expression"]["analyze"] == "logcounts" and "roles_pending" not in s
    assert rpc.S.adata.X is rpc.S.adata.layers["logcounts"]  # relinked: one matrix again
    assert 'adata.X = adata.layers["logcounts"]' in call("session.code")["code"]


def test_merge_input_without_x(tmp_path):
    assert fail("merge.add_input", key="k1", path=_no_x(tmp_path, ["counts"]))["message"] == expression.SET_ROLES_FIRST
    call("merge.release")


def test_zarr_view_only_then_roles(tmp_path):
    p = _no_x(tmp_path, ["logcounts"], fmt="zarr", names={"logcounts": "lc"})
    info = call("dataset.inspect", path=p)
    assert (info["n_obs"], info["n_vars"]) == (30, 12)
    v = call("dataset.view", path=p, name="nox.zarr")
    assert v["roles_pending"] is True and v["lazy"] is False and v["open_warnings"] == [expression.SET_ROLES_FIRST]
    s = call("dataset.load")  # no roles: nothing loaded, never a layer picked
    assert s["roles_pending"] is True and rpc.S.adata.X is None
    r = call("step.run", step=expression.ROLES_STEP, params={"roles": {"lc": "lognorm"}, "analyze": "lc"})
    assert "roles_pending" not in r["summary"] and r["summary"]["lazy"] is False
    assert rpc.S.adata.X is rpc.S.adata.layers["lc"]
    assert call("step.panel_state", step="qc")["reason"] == expression.NEEDS_COUNTS


def test_zarr_no_dialog_confident_roles(tmp_path):
    # a Zarr opens with no dialog: Load applies the confident roles (a lone "logcounts" layer)
    p = _no_x(tmp_path, ["logcounts"], fmt="zarr")
    v = call("dataset.view", path=p, name="nox.zarr")
    assert "roles_pending" not in v and "open_warnings" not in v
    call("dataset.load")
    assert rpc.S.adata.X is rpc.S.adata.layers["logcounts"]
    assert call("step.panel_state", step="qc")["reason"] == expression.NEEDS_COUNTS


def test_zarr_without_x_and_layers(tmp_path):
    a = ad.AnnData(obs=pd.DataFrame(index=list("abcd")), var=pd.DataFrame(index=list("wxyz")))
    a.write_zarr(tmp_path / "e.zarr")
    call("dataset.view", path=str(tmp_path / "e.zarr"), name="e.zarr")
    assert "no X and no layers" in fail("dataset.load")["message"]


def test_h5ad_inspect_shape_without_x(tmp_path):
    info = call("dataset.inspect", path=_no_x(tmp_path, ["logcounts"]))
    assert (info["n_obs"], info["n_vars"]) == (30, 12)
    assert info["expression"]["has_x"] is False and info["expression"]["show"] is True
