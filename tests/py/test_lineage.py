"""The Datasets page's lineage over sclab (sclab_web.lineage; docs/contracts/datasets-page.md): the record sclab makes
on open (the file's hash and the name shown), a re-saved file's same signature, refresh, an entry's record written into
the data, save as; the column picker's columns. Synthetic data only."""

from __future__ import annotations

import hashlib

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


def _adata(n=40, g=12, seed=0):
    rng = np.random.default_rng(seed)
    c = sp.csr_matrix(rng.poisson(2.0, (n, g)).astype(np.float32))
    a = ad.AnnData(c, obs=pd.DataFrame({"donor": ["d1"] * (n // 2) + ["d2"] * (n - n // 2)}, index=[f"AAAC-{i}" for i in range(n)]),
                   var=pd.DataFrame(index=[f"Gene{i:03d}" for i in range(g)]))
    a.layers["counts"] = c.copy()
    return a


@pytest.fixture(autouse=True)
def _reset():
    yield
    rpc.S.__init__()


def test_record_made_on_open(tmp_path):
    """sclab's read_adata makes the record of a raw file: its sha256 and the name the app shows (not the staged
    path's); a re-saved copy (other bytes, the same content) gets another id and file hash, the same signature."""
    a = _adata()
    p1, p2 = tmp_path / "staged-1.h5ad", tmp_path / "resaved.h5ad"
    a.write_h5ad(p1)
    b = a[np.random.default_rng(1).permutation(a.n_obs)].copy()  # another order, compressed: other bytes
    b.write_h5ad(p2, compression="gzip")
    call("dataset.open", path=str(p1), name="raw.h5ad")
    r1 = call("lineage.read")["record"]
    assert r1["schema"] == "sclab.lineage/1" and r1["activity"]["type"] == "load"
    (src,) = r1["sources"]
    assert src["file_name"] == "raw.h5ad" and src["file_sha256"] == hashlib.sha256(p1.read_bytes()).hexdigest()
    assert src["id"] == f"urn:sha256:{src['file_sha256']}" and src["content_signature"] == r1["content_signature"]
    assert r1["signature_layer"] == "counts" and len(r1["content_history"]) == 1
    call("dataset.open", path=str(p2), name="resaved.h5ad")
    r2 = call("lineage.read")["record"]
    assert r2["content_signature"] == r1["content_signature"]
    assert r2["id"] != r1["id"] and r2["sources"][0]["file_sha256"] != src["file_sha256"]


def test_refresh_write_and_save_as(tmp_path):
    a = _adata()
    p = tmp_path / "a.h5ad"
    a.write_h5ad(p)
    call("dataset.open", path=str(p), name="a.h5ad")
    first = call("lineage.read")["record"]
    assert call("lineage.read", refresh=True)["record"] == first, "same content: nothing appended"
    rpc.S.adata.layers["counts"] = rpc.S.adata.layers["counts"] * 2  # outside sclab's steps
    got = call("lineage.read", refresh=True)["record"]
    assert got["id"] == first["id"] and len(got["content_history"]) == 2 and got["content_signature"] != first["content_signature"]
    # an entry's record written into the data (a recognized file): its id, signed again
    entry = {**first, "id": "urn:uuid:00000000-0000-4000-8000-00000000000a"}
    w = call("lineage.write", record=entry)["record"]
    assert w["id"] == entry["id"] and w["content_signature"] == got["content_signature"] and len(w["content_history"]) == 2
    with pytest.raises(ValueError, match="Not a lineage record"):
        call("lineage.write", record={**entry, "id": "session:d1"})
    # save under a new name: a new id, processed from the old one
    s = call("lineage.save_as", name="a")["record"]
    assert s["id"] != entry["id"] and s["activity"]["type"] == "save_as"
    assert [(d["id"], d["relation"], d["name"]) for d in s["derived_from"]] == [(entry["id"], "processed", "a")]
    assert call("lineage.read")["record"] == s
    # saved and read again: the record travels with the file
    out = tmp_path / "b.h5ad"
    rpc.S.adata.write_h5ad(out)
    call("dataset.open", path=str(out), name="b.h5ad")
    assert call("lineage.read")["record"]["id"] == s["id"]


def test_table_columns(tmp_path):
    a = _adata()
    p = tmp_path / "a.h5ad"
    a.write_h5ad(p)
    call("dataset.open", path=str(p), name="a.h5ad")
    t = pd.DataFrame({"barcode": [f"AAAC-{i}" for i in range(30)] + ["zzz"], "cell_type": ["B"] * 31, "score": np.arange(31.0),
                      "donor": ["d1"] * 31})
    tp = tmp_path / "cells.csv"
    t.to_csv(tp, index=False)
    r = call("table.columns", path=str(tp))
    assert r["on"] == "barcode" and r["matched"] == 30 and r["total"] == 40 and r["n_rows"] == 31
    cols = {c["name"]: c for c in r["columns"]}
    assert cols["cell_type"]["type"] == "category" and cols["cell_type"]["samples"] == ["B"] and not cols["cell_type"]["in_dataset"]
    assert cols["score"]["type"] == "number"
    # donor: in the dataset, other values for cells 20..29
    assert cols["donor"]["in_dataset"] and cols["donor"]["differs"]
