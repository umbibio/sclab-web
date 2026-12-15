"""The example plugin (examples/plugins/sclab-celltypist) end to end through the RPC layer: discovered by its entry
point, listed, its panel, runs (counts and a log1p layer, majority voting), the generated code run in a plain
namespace gives the same columns, History replays. Needs celltypist and the plugin installed (a throwaway venv, see
docs/contracts/plugins.md "Testing a plugin"); skipped otherwise.

The model: CellTypist's Immune_All_Low.pkl (downloaded once into $CELLTYPIST_FOLDER: set it to keep the download
between runs; default a temporary folder); offline, a small model trained here on synthetic data. Synthetic cells
whose genes are the model's features, Poisson counts."""

from __future__ import annotations

import json
import os

import pytest

pytest.importorskip("sclab_celltypist")

import anndata as ad  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import scipy.sparse as sp  # noqa: E402

from sclab_web import plugins, rpc  # noqa: E402

REAL = "Immune_All_Low.pkl"
TINY = "sclab_web_test.pkl"


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


@pytest.fixture(scope="module")
def model(tmp_path_factory):
    """A model in celltypist's models folder: the real default one, else (offline) one trained here."""
    if "CELLTYPIST_FOLDER" not in os.environ:
        os.environ["CELLTYPIST_FOLDER"] = str(tmp_path_factory.mktemp("celltypist"))
    from celltypist import models

    try:
        models.download_models(model=REAL)
        assert os.path.isfile(models.get_model_path(REAL))
        name = REAL
    except Exception as e:  # noqa: BLE001 - offline
        print(f"Model download failed ({type(e).__name__}: {e}): a model trained on synthetic data")
        name = TINY
        _train_tiny(models.get_model_path(TINY))
    plugins.reset()
    yield name, list(models.Model.load(name).features)
    call("dataset.close")


def _train_tiny(path):
    import celltypist

    rng = np.random.default_rng(1)
    genes = [f"G{i}" for i in range(200)]
    lam = rng.gamma(1.0, 1.0, (3, 200))
    labels = rng.integers(0, 3, 300)
    counts = rng.poisson(lam[labels])
    a = ad.AnnData(counts.astype(np.float32), var=pd.DataFrame(index=genes))
    a.X = np.log1p(a.X / a.X.sum(1, keepdims=True) * 1e4)
    m = celltypist.train(a, labels=[f"type{i}" for i in labels], feature_selection=False, use_SGD=True, max_iter=50)
    m.write(path)


@pytest.fixture()
def data(tmp_path, model):
    _, genes = model
    rng = np.random.default_rng(0)
    n = 300
    counts = rng.poisson(0.3, (n, len(genes))).astype(np.float32)
    counts[:, 0] += 1  # no empty cell
    obs = pd.DataFrame({"group": pd.Categorical(rng.choice(["a", "b", "c"], n))}, index=[f"c{i}" for i in range(n)])
    a = ad.AnnData(X=sp.csr_matrix(counts), obs=obs, var=pd.DataFrame(index=genes))
    path = str(tmp_path / "ct.h5ad")
    a.write_h5ad(path)
    call("dataset.open", path=path, name=path)
    yield path
    call("dataset.close")


def test_discovered(model):
    got = {p["name"]: p for p in call("env.info")["plugins"]}
    ct = got["celltypist"]
    assert ct["package"] == "sclab-celltypist" and ct["version"] == "0.1.0" and ct["error"] is None
    assert ct["steps"] == [{"name": "celltypist", "title": "CellTypist", "category": "Annotation"}]


def test_panel(data, model):
    name, _ = model
    st = next(s for s in call("steps.list") if s["name"] == "celltypist")
    assert st["available"] and st["category"] == "Annotation" and st["short_label"] == "CellTypist"
    assert [p["name"] for p in st["params"]] == ["model", "layer", "majority_voting", "over_clustering", "key_added"]
    panel = call("step.panel_state", step="celltypist", params={})
    ps = panel["params"]
    assert panel["reason"] is None and panel["unavailable"] is None and panel["tool"] == "Python · celltypist.annotate"
    assert ps["model"]["value"] == name and [name, name] in ps["model"]["options"]  # downloaded: no " · downloads on first run"
    assert ps["layer"]["value"] == "counts" and ps["layer"]["options"] == [["counts · normalized for this step", "counts"]]
    assert ps["over_clustering"]["enabled"] is False and ["Auto", None] in ps["over_clustering"]["options"]
    assert call("step.panel_state", step="celltypist", params={"majority_voting": True})["params"]["over_clustering"]["enabled"]
    # a log1p layer that is not 10,000 per cell: why it can't run
    counts = rpc.S.adata.layers["counts"]
    rpc.S.adata.layers["raw_log1p"] = counts.log1p()
    panel = call("step.panel_state", step="celltypist", params={"layer": "raw_log1p"})
    assert panel["reason"] == "raw_log1p isn't log1p of 10,000 counts per cell · choose raw counts instead"
    good = counts.multiply(1e4 / counts.sum(axis=1)).tocsr().log1p()
    rpc.S.adata.layers["norm_log1p"] = good
    assert call("step.panel_state", step="celltypist", params={"layer": "norm_log1p"})["reason"] is None
    # the same layer with genes zeroed (the highly variable ones only): it has only some genes
    some = good.tolil()
    some[:, : good.shape[1] // 2] = 0
    rpc.S.adata.layers["hvg_log1p"] = some.tocsr()
    panel = call("step.panel_state", step="celltypist", params={"layer": "hvg_log1p"})
    assert panel["reason"] == "hvg_log1p has only some genes · CellTypist needs all genes"
    del rpc.S.adata.layers["hvg_log1p"]
    # no input at all
    del rpc.S.adata.layers["raw_log1p"], rpc.S.adata.layers["norm_log1p"]


def test_reasons_offline_and_no_input(data, tmp_path, monkeypatch):
    from sclab_celltypist import _step

    import requests

    def offline(*a, **k):
        raise requests.ConnectionError("offline")

    monkeypatch.setattr(_step, "models_dir", lambda: tmp_path / "empty")  # nothing downloaded
    monkeypatch.setattr(requests, "get", offline)
    monkeypatch.setattr(_step, "_index_failed", 0.0)
    panel = call("step.panel_state", step="celltypist", params={})
    assert panel["params"]["model"]["options"] == [] and panel["reason"] == "No model downloaded · connect to the internet to get one"
    monkeypatch.undo()
    rpc.S.session.dataset.counts_layer = "nope"  # neither counts nor a log1p layer
    try:
        assert call("step.panel_state", step="celltypist", params={})["reason"] == "Needs raw counts or log-normalized data · see Layer roles"
    finally:
        rpc.S.session.dataset.counts_layer = "counts"


def test_run_code_replay(data, model):
    name, _ = model
    out = call("step.run", step="celltypist", params={})
    entry = out["entry"]
    assert entry["step"] == "CellTypist" and entry["status"] == "success"
    assert entry["params"] == {"model": name, "layer": "counts", "majority_voting": False, "over_clustering": None,
                               "key_added": "celltypist", "normalize": True}
    out = call("step.run", step="celltypist", params={"majority_voting": True, "over_clustering": "group", "key_added": "ct2"})
    obs = {o["name"]: o for o in out["summary"]["obs"]}
    for col, kind in [("celltypist_label", "categorical"), ("celltypist_conf", "numeric"), ("ct2_label", "categorical"),
                      ("ct2_conf", "numeric"), ("ct2_majority", "categorical")]:
        assert obs[col]["kind"] == kind, col
    assert "celltypist_majority" not in obs
    cols = ["celltypist_label", "celltypist_conf", "ct2_label", "ct2_conf", "ct2_majority"]
    want = rpc.S.adata.obs[cols].copy()
    assert want["celltypist_conf"].between(0, 1).all()
    # majority voting: one label per group
    assert (want.groupby("ct2_majority", observed=True).size() > 0).all()
    assert rpc.S.adata.obs.groupby("group", observed=True)["ct2_majority"].nunique().max() == 1
    history = out["summary"]["history"]

    # the generated code, in a plain namespace (no sclab-web, no plugin): the same columns
    code = call("session.code")["code"]
    assert "import celltypist" in code and "sclab_celltypist" not in code
    ns: dict = {}
    exec(compile(code, "generated", "exec"), ns)
    got = ns["adata"].obs[cols]
    for c in cols:
        if c.endswith("_conf"):
            np.testing.assert_allclose(got[c].to_numpy(), want[c].to_numpy(), rtol=1e-5)
        else:
            assert got[c].astype(str).tolist() == want[c].astype(str).tolist(), c

    # History replays the same params on a fresh copy
    call("dataset.open", path=data, name=data)
    call("session.replay", entries=history)
    replayed = call("dataset.summary")["history"]
    assert [e["params"] for e in replayed] == [e["params"] for e in history]
    for c in cols:
        assert rpc.S.adata.obs[c].astype(str).tolist() == want[c].astype(str).tolist(), c


def test_auto_over_clustering(data):
    call("step.run", step="celltypist", params={"majority_voting": True, "key_added": "auto"})
    obs = rpc.S.adata.obs
    assert isinstance(obs["auto_majority"].dtype, pd.CategoricalDtype) and obs["auto_majority"].notna().all()
    assert call("dataset.summary")["history"][-1]["params"]["over_clustering"] is None
