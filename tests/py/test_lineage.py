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


# ---------------------------------------------------------------- sclab dev97


def test_save_as_steps_from_sclab(tmp_path):
    """save_as fills its "processed" entry's steps (sclab dev97): the History entries run under the previous id, from
    the one after its first content_history entry to the last, with the whole History's hash; the app adds nothing."""
    a = _adata()
    p = tmp_path / "a.h5ad"
    a.write_h5ad(p)
    call("dataset.open", path=str(p), name="a.h5ad")
    first = call("lineage.read")["record"]
    assert first["content_history"][0]["step"] is None, "read from a raw file: made before any step"
    assert call("lineage.save_as", name="a")["record"]["derived_from"][0]["steps"] is None, "no step since: none"
    call("step.run", step="qc", params={"min_genes": 0, "min_cells": 0, "min_counts": 0, "max_rank": 0})
    call("step.run", step="subsample_cells", params={"n": 30})
    n = len(call("dataset.summary")["history"])
    s = call("lineage.save_as", name="a (QC)")["record"]
    steps = s["derived_from"][0]["steps"]
    assert (steps["from"], steps["to"]) == (n - 2, n - 1) and steps["history_hash"] == s["content_history"][-1]["history_hash"]


def test_unsigned_lazy_open_then_refresh(tmp_path, monkeypatch):
    """A lazy open of a large store is not signed (read_adata(sign=False), threshold lineage.SIGN_MAX_BYTES): no
    content signature and no file hash; loaded, lineage.read(refresh=True) signs it in place with the signature a
    signed read of the same data has (a raw entry is matched by it)."""
    from sclab_web import lineage

    a = _adata()
    z = tmp_path / "big.zarr"
    a.write_zarr(z)
    h = tmp_path / "small.h5ad"
    a.write_h5ad(h)
    call("dataset.open", path=str(h), name="small.h5ad")
    signed = call("lineage.read")["record"]
    assert signed["content_signature"] and signed["sources"][0]["file_sha256"]
    assert lineage.sign_lazy(str(z)) and lineage.sign_lazy("https://example.org/x.zarr")
    monkeypatch.setattr(lineage, "SIGN_MAX_BYTES", 1)
    assert not lineage.sign_lazy(str(z))
    call("dataset.view", path=str(z), name="big.zarr")
    rec = call("lineage.read")["record"]
    assert rec["id"] and rec["content_signature"] is None and rec["sources"][0]["file_sha256"] is None
    assert call("lineage.read", refresh=True)["record"]["content_signature"] is None, "view only: not signed here"
    call("dataset.load")
    assert call("lineage.read")["record"]["content_signature"] is None, "load_x leaves it unsigned"
    got = call("lineage.read", refresh=True)["record"]
    assert got["id"] == rec["id"] and got["content_signature"] == signed["content_signature"]
    assert got["sources"][0]["content_signature"] == signed["content_signature"] and len(got["content_history"]) == 1


def test_merge_lineage_ids(tmp_path):
    """merge.create's lineage_ids (sclab dev97 merge_datasets): each input's merge_input entry names the input's entry
    (id, display name) instead of the fresh id it got when read from its file; a malformed id is refused."""
    a, b = _adata(seed=0), _adata(seed=1)
    pa, pb = tmp_path / "a.h5ad", tmp_path / "b.h5ad"
    a.write_h5ad(pa)
    b.write_h5ad(pb)
    ids = {"A": {"id": "urn:uuid:00000000-0000-4000-8000-0000000000a1", "name": "a (QC)"},
           "B": {"id": "urn:uuid:00000000-0000-4000-8000-0000000000b1"}}
    inputs = [{"key": "current", "value": "A", "name": "a"}, {"key": "b", "value": "B", "name": "b"}]

    def merge(lineage_ids):
        call("dataset.open", path=str(pa), name="a.h5ad")
        call("merge.add_input", key="b", path=str(pb))
        return call("merge.create", inputs=inputs, name="merged", label="sample", lineage_ids=lineage_ids)

    merge(ids)
    rec = call("lineage.read")["record"]
    assert rec["activity"]["type"] == "merge"
    got = [(d["id"], d["name"], d["relation"], d["cells"]["value"]) for d in rec["derived_from"]]
    assert got == [(ids["A"]["id"], "a (QC)", "merge_input", "A"), (ids["B"]["id"], "B", "merge_input", "B")]
    assert all(d["content_signature"].startswith("cs1:") for d in rec["derived_from"])
    with pytest.raises(ValueError, match="urn:uuid"):
        merge({"A": {"id": "session:d1"}})


def test_merge_keeps_input_records(tmp_path):
    """merge.create without lineage_ids: each part carries its parent's lineage record (rpc._merge_part), so sclab's
    merge_input keeps the input's own id and signature and the merge's sources are the inputs' files; an input whose
    record was changed after it was read is signed again first (its refreshed signature, its id kept)."""
    a, b = _adata(seed=0), _adata(seed=1)
    pa, pb = tmp_path / "a.h5ad", tmp_path / "b.h5ad"
    a.write_h5ad(pa)
    b.write_h5ad(pb)
    call("dataset.open", path=str(pa), name="a.h5ad")
    rec_a = call("lineage.read")["record"]
    call("merge.add_input", key="b", path=str(pb))
    part_b = rpc._MERGE["b"]
    rec_b = rpc.lineage.read(part_b)
    # B's record left unsigned (as a large lazy open's): signed before the merge, its id kept
    unsigned = {**rec_b, "content_signature": None}
    rpc.lineage.write(part_b, unsigned, refresh=False)
    inputs = [{"key": "current", "value": "A", "name": "a"}, {"key": "b", "value": "B", "name": "b"}]
    call("merge.create", inputs=inputs, name="merged", label="sample")
    rec = call("lineage.read")["record"]
    got = [(d["id"], d["content_signature"], d["relation"], d["cells"]["value"]) for d in rec["derived_from"]]
    assert got == [(rec_a["id"], rec_a["content_signature"], "merge_input", "A"), (rec_b["id"], rec_b["content_signature"], "merge_input", "B")]
    assert sorted(s["file_name"] for s in rec["sources"]) == ["a.h5ad", "b.h5ad"]
    assert {s["file_sha256"] for s in rec["sources"]} == {hashlib.sha256(p.read_bytes()).hexdigest() for p in (pa, pb)}
