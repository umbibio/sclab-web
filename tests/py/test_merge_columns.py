"""merge keeps the obs columns only some inputs have (sclab dev87), with either join: NA for the other cells, and
merge.preview lists them in columns_partial."""

from __future__ import annotations

import json

import numpy as np
import pytest

from sclab_web import rpc


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


PARTIAL = ["kind_cat", "kind_int", "kind_bool", "kind_float", "kind_str"]


def _h5ad(path, prefix, genes, extra):
    import anndata as ad
    import pandas as pd
    import scipy.sparse as sp

    rng = np.random.default_rng(1)
    X = sp.csr_matrix(rng.poisson(1.2, size=(20, len(genes))).astype(np.float32))
    obs = pd.DataFrame({"group": pd.Categorical(["a", "b"] * 10)}, index=[f"{prefix}{i}" for i in range(20)])
    if extra:
        obs["kind_cat"] = pd.Categorical(["T", "B"] * 10)
        obs["kind_int"] = np.arange(20)
        obs["kind_bool"] = np.arange(20) % 2 == 0
        obs["kind_float"] = np.arange(20) / 4
        obs["kind_str"] = [f"note {i}" for i in range(20)]  # all distinct: stays text in the file
    a = ad.AnnData(X, obs=obs, var=pd.DataFrame(index=genes))
    a.layers["counts"] = X.copy()
    a.write_h5ad(path)
    return str(path)


@pytest.fixture()
def kernel_env():
    env = rpc.S.environment
    rpc.S.environment = "kernel"
    call("dataset.unload", ids=list(rpc.S.datasets))
    call("dataset.close")
    yield
    call("dataset.unload", ids=list(rpc.S.datasets))
    call("dataset.close")
    rpc.S.environment = env


def _inputs(tmp_path):
    # KO first and without the columns: columns_partial names the inputs that have them, not the first one
    ko = call("dataset.open", path=_h5ad(tmp_path / "ko.h5ad", "k", [f"GENE{i}" for i in range(5, 35)], False), name="ko")["live_id"]
    wt = call("dataset.open", path=_h5ad(tmp_path / "wt.h5ad", "w", [f"GENE{i}" for i in range(30)], True), name="wt")["live_id"]
    return [{"key": ko, "value": "KO", "name": "ko"}, {"key": wt, "value": "WT", "name": "wt"}]


@pytest.mark.parametrize("join", ["inner", "outer"])
def test_partial_columns_survive(tmp_path, kernel_env, join):
    import anndata as ad
    import pandas as pd

    inputs = _inputs(tmp_path)
    pv = call("merge.preview", inputs=inputs, join=join, label="sample")
    assert not pv["errors"]
    assert pv["columns_partial"] == {c: ["WT"] for c in PARTIAL}

    summary = call("merge.create", inputs=inputs, name="merged", join=join)
    obs = rpc.S.adata.obs
    assert set(PARTIAL) <= set(obs.columns) and len(obs) == 40
    lacking = obs["sample"] == "KO"
    assert obs.loc[lacking, PARTIAL].isna().all().all() and not obs.loc[~lacking, PARTIAL].isna().any().any()
    assert isinstance(obs["kind_cat"].dtype, pd.CategoricalDtype) and list(obs["kind_cat"].cat.categories) == ["B", "T"]
    assert str(obs["kind_int"].dtype) == "Int64"
    assert str(obs["kind_bool"].dtype) == "boolean"
    assert obs["kind_float"].dtype == np.float64
    assert obs.loc[~lacking, "kind_str"].tolist() == [f"note {i}" for i in range(20)]
    kinds = {c["name"]: c["kind"] for c in summary["obs"] if c["name"] in PARTIAL}
    assert kinds == {"kind_cat": "categorical", "kind_int": "numeric", "kind_bool": "bool", "kind_float": "numeric", "kind_str": "text"}

    # the app reads them: the Cells table, the Select tab's filters, plot colors
    page = call("obs.table", offset=0, limit=40, columns=PARTIAL)
    assert page["rows"][0][1:] == [None] * 5 and page["rows"][-1][1:] == ["B", 19, "False", 4.75, "note 19"]
    described = {c["name"]: c for c in call("obs.describe")["columns"]}
    assert described["kind_int"]["range"] == [0.0, 19.0]
    for c in PARTIAL:
        call("plot.color", column=c)

    # to .h5ad and back
    out = tmp_path / "merged.h5ad"
    call("dataset.export_h5ad", path=str(out))
    back = ad.read_h5ad(out).obs
    assert str(back["kind_int"].dtype) == "Int64" and str(back["kind_bool"].dtype) == "boolean"
    for c in PARTIAL:
        assert back[c].isna().tolist() == lacking.tolist(), c


def test_no_partial_columns(tmp_path, kernel_env):
    genes = [f"GENE{i}" for i in range(30)]
    a = call("dataset.open", path=_h5ad(tmp_path / "a.h5ad", "a", genes, True), name="a")["live_id"]
    b = call("dataset.open", path=_h5ad(tmp_path / "b.h5ad", "b", genes, True), name="b")["live_id"]
    pv = call("merge.preview", inputs=[{"key": a, "value": "A", "name": "a"}, {"key": b, "value": "B", "name": "b"}], join="inner", label="sample")
    assert pv["columns_partial"] == {}
