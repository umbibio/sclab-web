"""Make categorical (docs/contracts/make-categorical.md) through the rpc, on synthetic data: columns.list's per-number
flags (`n_distinct`, `looks_categorical`) and `support.to_categorical`, step.run of sclab's to_categorical (the dtype, the
numeric category order, NA kept, one History entry, a refusal), and Attach Metadata's `looks_categorical` hint list."""

from __future__ import annotations

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 120, 30


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


@pytest.fixture()
def opened(tmp_path):
    rng = np.random.default_rng(1)
    a = ad.AnnData(
        sp.csr_matrix(rng.poisson(1.0, (N, G)).astype(np.float32)),
        obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
        var=pd.DataFrame(index=[f"Gene{i:03d}" for i in range(G)]),
    )
    cluster = np.arange(N) % 12 + 1  # 1..12: 12 distinct whole numbers
    a.obs["cluster"] = cluster.astype("int64")
    a.obs["cluster_na"] = pd.array(np.where(np.arange(N) % 10 == 0, None, cluster), dtype="Int64")
    a.obs["score"] = rng.normal(size=N)  # many distinct values, not whole numbers
    a.obs["whole_float"] = (cluster * 1.0).astype("float64")  # whole numbers, 12 distinct
    a.obs["many"] = np.arange(N, dtype="int64")  # whole but 120 distinct: not a label
    a.obs["flag"] = np.arange(N) % 2 == 0
    a.obs["sample"] = pd.Categorical(np.array(["A", "B", "C"])[np.arange(N) % 3])
    a.var["n_hits"] = (np.arange(G) % 4).astype("int64")
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    call("dataset.open", path=str(path), name="syn.h5ad", roles={"X": "counts"}, analyze="X")
    yield path


def items(axis="obs"):
    return {c["name"]: c for c in call("columns.list", axis=axis)["columns"]}


def test_list_flags(opened):
    lst = call("columns.list", axis="obs")
    assert lst["support"]["to_categorical"] is True
    cols = items()
    assert cols["cluster"]["n_distinct"] == 12 and cols["cluster"]["looks_categorical"] is True
    assert cols["cluster_na"]["looks_categorical"] is True and cols["cluster_na"]["n_distinct"] == 12
    assert cols["whole_float"]["looks_categorical"] is True
    assert cols["score"]["looks_categorical"] is False and cols["score"]["n_distinct"] == N
    assert cols["many"]["looks_categorical"] is False and cols["many"]["n_distinct"] == N
    for name in ("flag", "sample"):  # bool and categorical carry neither
        assert "looks_categorical" not in cols[name] and "n_distinct" not in cols[name]
    assert items("var")["n_hits"]["looks_categorical"] is True


def test_make_categorical(opened):
    n = len(call("dataset.summary")["history"])
    r = call("step.run", step="to_categorical", params={"axis": "obs", "column": "cluster"})
    assert r["entry"]["step"] == "to_categorical" and r["entry"]["params"] == {"axis": "obs", "column": "cluster"}
    assert len(r["summary"]["history"]) == n + 1
    s = rpc.S.adata.obs["cluster"]
    assert isinstance(s.dtype, pd.CategoricalDtype) and not s.cat.ordered
    assert list(s.cat.categories) == [str(i) for i in range(1, 13)]  # numeric order: "2" before "10"
    assert list(rpc.S.adata.obs.columns).index("cluster") == 0  # the column keeps its position
    now = items()["cluster"]
    assert now["dtype"] == "category" and now["n_categories"] == 12 and "looks_categorical" not in now
    # NA stays NA
    call("step.run", step="to_categorical", params={"axis": "obs", "column": "cluster_na"})
    t = rpc.S.adata.obs["cluster_na"]
    assert int(t.isna().sum()) == N // 10 and len(t.cat.categories) == 12
    # a float of whole numbers: no ".0"
    call("step.run", step="to_categorical", params={"axis": "obs", "column": "whole_float"})
    assert list(rpc.S.adata.obs["whole_float"].cat.categories)[:3] == ["1", "2", "3"]
    # var
    call("step.run", step="to_categorical", params={"axis": "var", "column": "n_hits"})
    assert list(rpc.S.adata.var["n_hits"].cat.categories) == ["0", "1", "2", "3"]


@pytest.mark.parametrize("column, text", [("flag", "not numeric"), ("sample", "not numeric"), ("nope", "")])
def test_refused(opened, column, text):
    n = len(call("dataset.summary")["history"])
    before = items()
    with pytest.raises(ValueError) as e:
        call("step.run", step="to_categorical", params={"axis": "obs", "column": column})
    assert text in str(e.value)
    assert len(call("dataset.summary")["history"]) == n and items() == before  # nothing recorded, nothing changed


def test_attach_metadata_hint(opened, tmp_path):
    table = tmp_path / "meta.csv"
    rows = ["barcode,cluster2,cluster3,score2,label"]
    for i in range(N):
        rows.append(f"c{i},{i % 5},{i % 3},{i * 0.37:.3f},t{i % 4}")
    table.write_text("\n".join(rows) + "\n")
    params = {"path": str(table), "on": "barcode", "key": None, "target": "obs", "columns": ["cluster2", "cluster3", "score2", "label"], "overwrite": False}
    r = call("step.run", step="attach_metadata", params=params)
    assert r["entry"]["status"] == "success"
    assert r["looks_categorical"] == ["cluster2", "cluster3"]  # whole numbers, few values; not the scores or the text
    # a second attach of the same names: suffixed columns, named as they are now
    r = call("step.run", step="attach_metadata", params=params)
    assert r["looks_categorical"] == ["cluster2_1", "cluster3_1"]
    # nothing else carries the hint
    assert "looks_categorical" not in call("step.run", step="to_categorical", params={"axis": "obs", "column": "cluster"})
