"""merge.preview shows sclab's id_label (dev79: Ensembl IDs, IDs (locus tags), Symbols), and the mixed IDs / symbols error
is sclab's, worded as the app's fragment once."""

from __future__ import annotations

import json

import numpy as np
import pytest

from sclab_web import rpc


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def _h5ad(path, names, prefix):
    import anndata as ad
    import pandas as pd
    import scipy.sparse as sp

    rng = np.random.default_rng(1)
    X = sp.csr_matrix(rng.poisson(1.2, size=(40, len(names))).astype(np.float32))
    obs = pd.DataFrame({"group": pd.Categorical(["a", "b"] * 20)}, index=[f"{prefix}{i}" for i in range(40)])
    a = ad.AnnData(X, obs=obs, var=pd.DataFrame(index=names))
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


def _preview(tmp_path, a, b):
    k1 = call("dataset.open", path=_h5ad(tmp_path / "a.h5ad", a, "a"), name="a")["live_id"]
    k2 = call("dataset.open", path=_h5ad(tmp_path / "b.h5ad", b, "b"), name="b")["live_id"]
    inputs = [{"key": k1, "value": "A", "name": "a"}, {"key": k2, "value": "B", "name": "b"}]
    return call("merge.preview", inputs=inputs, join="outer", label="sample")


SYMBOLS = [f"GENE{i}" for i in range(30)]
ENSEMBL = [f"ENSG{i:011d}" for i in range(30)]
LOCUS = [f"TGME49_{200000 + i}" for i in range(30)]


def test_labels_from_sclab(tmp_path, kernel_env):
    pv = _preview(tmp_path, SYMBOLS, SYMBOLS)
    assert [r["id_kind"] for r in pv["datasets"]] == ["Symbols", "Symbols"] and not pv["errors"]
    pv = _preview(tmp_path, LOCUS, ENSEMBL)
    assert [r["id_kind"] for r in pv["datasets"]] == ["IDs (locus tags)", "Ensembl IDs"]
    assert not any("mixed" in e for e in pv["errors"])  # IDs of different kinds are not symbols mixed in


def test_mixed_ids_and_symbols_once(tmp_path, kernel_env):
    pv = _preview(tmp_path, ENSEMBL, SYMBOLS)
    assert pv["errors"].count("Ensembl IDs and symbols mixed · genes won't match") == 1
    pv = _preview(tmp_path, LOCUS, SYMBOLS)
    assert pv["errors"].count("IDs and symbols mixed · genes won't match") == 1
    assert sum("mixed" in e for e in pv["errors"]) == 1
