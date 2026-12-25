"""The Datasets page's identity stand-in (sclab_web.lineage; docs/contracts/datasets-page.md): the content signature
of a re-saved file is the same, another file's differs; the count total; the column picker's columns. Synthetic data
only."""

from __future__ import annotations

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import lineage, rpc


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


def test_signature_survives_a_resave(tmp_path):
    a = _adata()
    p1, p2 = tmp_path / "raw.h5ad", tmp_path / "resaved.h5ad"
    a.write_h5ad(p1)
    b = a[np.random.default_rng(1).permutation(a.n_obs)].copy()  # another order, compressed: other bytes
    b.write_h5ad(p2, compression="gzip")
    assert p1.read_bytes() != p2.read_bytes()
    call("dataset.open", path=str(p1), name="raw.h5ad")
    s1 = call("lineage.signature")
    call("dataset.open", path=str(p2), name="resaved.h5ad")
    s2 = call("lineage.signature")
    assert s1["content_signature"] == s2["content_signature"]
    assert s1["content_signature"].startswith("cs1:") and len(s1["content_signature"]) == 4 + 64
    assert s1["signature_layer"] == "counts"
    assert len(s1["history_hash"]) == 64


def test_signature_changes_with_content():
    a = _adata()
    b = a[:-1].copy()
    assert lineage.content_signature(a)[0] != lineage.content_signature(b)[0]
    c = a.copy()
    c.layers["counts"] = c.layers["counts"] * 2
    assert lineage.content_signature(a)[0] != lineage.content_signature(c)[0]


def test_count_total():
    a = _adata()
    layer, total = lineage.count_total(a)
    assert layer == "counts" and total == str(int(a.layers["counts"].sum()))
    del a.layers["counts"]
    a.X = sp.csr_matrix(a.X.toarray() / 3.0)
    layer, total = lineage.count_total(a)
    assert layer == "X"
    import math

    assert total == repr(math.fsum(a.X.data.astype(np.float64).tolist()))


def test_history_hash_follows_steps():
    h0 = lineage.history_hash([])
    h1 = lineage.history_hash([{"step": "qc", "params": {"min_genes": 1}}])
    h2 = lineage.history_hash([{"step": "qc", "params": {"min_genes": 1}}, {"step": "pca", "params": {}, "status": "failed"}])
    assert h0 != h1 and h1 == h2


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


def test_cs1_matches_sclab():
    """Byte-compatible with sclab.lineage.content_signature (sclab >= 0.5.0.dev95); skipped on an older sclab."""
    import anndata as ad
    import numpy as np
    import pytest
    import scipy.sparse as sp

    L = pytest.importorskip("sclab.lineage")
    rng = np.random.default_rng(1)
    a = ad.AnnData(sp.csr_matrix(rng.poisson(1, (30, 20)).astype(np.float32)))
    a.obs_names = [f"c{i}" for i in range(30)]
    a.var_names = [f"g{i}" for i in range(20)]
    b = a.copy()
    b.layers["counts"] = b.X.copy()
    b.X = sp.csr_matrix(np.log1p(b.X.toarray()))
    for x in (a, b, ad.AnnData(rng.normal(size=(5, 4))), a[::-1].copy()):
        assert lineage.content_signature(x)[0] == L.content_signature(x)
