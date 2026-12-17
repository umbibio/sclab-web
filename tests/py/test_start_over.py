"""Start over (docs/contracts/start-over.md): sclab_web.start_over (the Cell columns and their groups, the re-join by
barcode) and the rpc methods start_over.columns and dataset.start_over (read beside the open dataset, "Started over"
in History, the dataset unchanged on failure, the replay of the entry: from this process's stash, from the kept
columns' file after a restart of Python, a clear stop without either). Synthetic data only."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import textwrap
import warnings
from pathlib import Path

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc, start_over

N, G = 300, 40


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


# ---------------------------------------------------------------- rejoin


def _kept():
    idx = pd.Index(["a", "b", "c"])
    return pd.DataFrame(
        {
            "cat": pd.Categorical(["x", "y", "x"], categories=["y", "x"], ordered=True),
            "i32": np.array([1, 2, 3], dtype=np.int32),
            "u8": np.array([1, 2, 3], dtype=np.uint8),
            "flag": np.array([True, False, True]),
            "f32": np.array([0.5, 1.5, 2.5], dtype=np.float32),
            "text": pd.array(["p", "q", "r"], dtype="string"),
            "obj": np.array(["p", "q", "r"], dtype=object),
            "nint": pd.array([1, None, 3], dtype="Int64"),
        },
        index=idx,
    )


def test_rejoin_dropped_cells_are_missing():
    obs = pd.DataFrame(index=pd.Index(["a", "b", "c", "d", "e"]))
    n = start_over.rejoin(obs, _kept())
    assert n == 2
    assert list(obs.columns) == ["cat", "i32", "u8", "flag", "f32", "text", "obj", "nint"]
    # categoricals stay categorical with their categories and order: missing is NaN, no "NA" category
    assert isinstance(obs["cat"].dtype, pd.CategoricalDtype)
    assert list(obs["cat"].cat.categories) == ["y", "x"] and obs["cat"].cat.ordered
    assert obs["cat"].isna().tolist() == [False, False, False, True, True]
    assert "NA" not in obs["cat"].cat.categories and "nan" not in obs["cat"].cat.categories
    # integers and booleans: nullable of the same width
    assert str(obs["i32"].dtype) == "Int32" and str(obs["u8"].dtype) == "UInt8"
    assert str(obs["flag"].dtype) == "boolean"
    assert obs["i32"].tolist()[:3] == [1, 2, 3] and obs["i32"].isna().sum() == 2
    assert obs["flag"].tolist()[:3] == [True, False, True] and obs["flag"].isna().sum() == 2
    # floats: NaN in their own dtype; text: NA
    assert obs["f32"].dtype == np.float32 and obs["f32"].isna().sum() == 2
    assert str(obs["text"].dtype) == "string" and obs["text"].isna().sum() == 2
    assert obs["obj"].isna().sum() == 2
    assert str(obs["nint"].dtype) == "Int64" and obs["nint"].isna().sum() == 3


def test_rejoin_without_missing_keeps_dtypes_and_follows_the_order():
    obs = pd.DataFrame({"old": [1, 2, 3]}, index=pd.Index(["c", "a", "b"]))
    kept = _kept()
    assert start_over.rejoin(obs, kept) == 0
    for c in kept.columns:
        assert obs[c].dtype == kept[c].dtype, c
    assert obs["i32"].tolist() == [3, 1, 2]
    assert obs["cat"].tolist() == ["x", "x", "y"]
    assert obs["old"].tolist() == [1, 2, 3]


def test_rejoin_replaces_a_column_of_the_same_name():
    obs = pd.DataFrame({"cat": pd.Categorical(["u", "u", "u", "u"])}, index=pd.Index(["a", "b", "c", "z"]))
    start_over.rejoin(obs, _kept()[["cat"]])
    assert list(obs["cat"].cat.categories) == ["y", "x"]
    assert obs["cat"].tolist()[:3] == ["x", "y", "x"] and pd.isna(obs["cat"].iloc[3])


# ---------------------------------------------------------------- the columns and their groups


def test_columns_groups_from_history_and_registry():
    hist = [
        {"step": "QC", "params": {}, "status": "success"},  # 0: the file's own
        {"step": "Cluster", "params": {}, "status": "success"},  # 1
        {"step": "apply_label", "params": {"column": "lab"}, "status": "success"},  # 2
        {"step": "add_column", "params": {"axis": "var", "column": "gene_note"}, "status": "success"},  # 3
        {"step": "Attach Metadata", "params": {"target": "obs", "columns": ["cond", "batch"]}, "status": "success"},  # 4
        {"step": "set_categories", "params": {"axis": "obs", "column": "leiden"}, "status": "success"},  # 5
        {"step": "apply_label", "params": {"column": "failed_lab"}, "status": "failed"},  # 6
    ]
    records = [
        {"kind": "obs_columns", "step": "QC", "history": 0, "location": {"obs": ["total_counts"]}},
        {"kind": "obs_columns", "step": "Cluster", "history": 1, "location": {"obs": ["leiden"]}},
        {"kind": "obs_columns", "step": "Attach Metadata", "history": 4, "location": {"obs": ["cond", "batch"]}},
        {"kind": "obs_columns", "step": "Doublet Detection", "history": 1, "location": {"obs": ["scrublet_score"]}},
        {"kind": "embedding", "step": "UMAP", "history": 1, "location": {"obsm": "X_umap"}},
    ]
    obs = ["sample", "total_counts", "leiden", "scrublet_score", "lab", "cond", "batch", "failed_lab", "extra"]
    out = start_over.columns(obs, hist, records, since=1)
    assert out == [
        {"name": "leiden", "group": "yours"},  # edited after Cluster wrote it
        {"name": "scrublet_score", "group": "steps"},
        {"name": "lab", "group": "yours"},
        {"name": "cond", "group": "yours"},
        {"name": "batch", "group": "yours"},
    ]
    # the obs at open known: a column nobody claims that wasn't there is listed (a step's)
    out = start_over.columns(obs, hist, records, since=1, open_obs=["sample", "total_counts", "failed_lab"])
    assert {"name": "extra", "group": "steps"} in out
    # a change made outside the app since: the user's
    hist2 = hist + [{"step": "Changed outside the app", "params": {"changes": "obs +1 column (extra)"}, "status": "success"}]
    out = start_over.columns(obs, hist2, records, since=1, open_obs=["sample", "total_counts", "failed_lab"])
    assert {"name": "extra", "group": "yours"} in out


# ---------------------------------------------------------------- the rpc


@pytest.fixture(autouse=True)
def sidecars(tmp_path, monkeypatch):
    """The kept columns' files in this test's folder; no stash left from another test."""
    d = tmp_path / "start-over"
    monkeypatch.setenv("SCLAB_WEB_START_OVER_DIR", str(d))
    start_over._STASH.clear()
    yield d
    start_over._STASH.clear()


def test_the_sidecar_keeps_the_dtypes(sidecars):
    kept = _kept()
    params = {"kept": list(kept.columns), "id": "abc"}
    path = start_over.save(params, kept)
    assert path == sidecars / "abc.h5" and path.is_file()
    back = start_over.load("abc")
    assert list(back.index) == list(kept.index) and list(back.columns) == list(kept.columns)
    for c in kept.columns:
        if isinstance(kept[c].dtype, pd.CategoricalDtype):
            assert list(back[c].cat.categories) == list(kept[c].cat.categories)
        elif kept[c].dtype != object:
            assert back[c].dtype == kept[c].dtype, c
    assert start_over.save({"kept": [], "id": "x"}, None) is None and start_over.load("x") is None
    # an old file goes when another is written
    os.utime(path, (0, 0))
    start_over.save({"kept": list(kept.columns), "id": "def"}, kept)
    assert not path.exists() and (sidecars / "def.h5").is_file()


@pytest.fixture()
def opened(tmp_path):
    rng = np.random.default_rng(0)
    c = rng.poisson(10.0, (N, G)).astype(np.float32)
    a = ad.AnnData(sp.csr_matrix(c), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"G{i:03d}" for i in range(G)]))
    a.obs["sample"] = pd.Categorical(np.array(["A", "B", "C"])[np.arange(N) % 3])
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    s = call("dataset.open", path=str(path), name="syn.h5ad")
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        call("step.run", step="qc", params={})
        call("step.run", step="add_column", params={"axis": "obs", "column": "n", "dtype": "int", "value": 3})
        call("step.run", step="add_column", params={"axis": "obs", "column": "ok", "dtype": "bool", "value": True})
        call("step.run", step="filter_rows", params={"filters": {"sample": {"isin": ["C"]}}, "drop": True, "n": 100})
        call("step.run", step="apply_label", params={"column": "lab", "label": "L1", "filters": {"sample": {"isin": ["A"]}}, "n": 100})
    yield path, [o["name"] for o in s["obs"]]
    rpc.S.__init__()


def test_columns_rpc(opened):
    _, open_obs = opened
    cols = call("start_over.columns", since=0, open_obs=open_obs)["columns"]
    assert [c["name"] for c in cols if c["group"] == "yours"] == ["n", "ok", "lab"]
    assert {"total_counts", "n_genes_by_counts"} <= {c["name"] for c in cols if c["group"] == "steps"}
    assert "sample" not in [c["name"] for c in cols]


def test_start_over_keeps_columns_and_brings_dropped_cells_back(opened, tmp_path):
    path, _ = opened
    assert rpc.S.adata.n_obs == 200
    key = rpc.S.active
    s = call("dataset.start_over", path=str(path), keep=["lab", "n", "ok"])
    assert (s["n_obs"], s["n_vars"]) == (N, G)
    assert rpc.S.active == key  # the same slot
    hist = s["history"]
    assert [h["step"] for h in hist] == ["Started over"]
    assert hist[0]["params"]["kept"] == ["lab", "n", "ok"] and hist[0]["shape_before"] == [200, G]
    obs = rpc.S.adata.obs
    assert list(obs.columns) == ["sample", "lab", "n", "ok"]
    c_cells = obs["sample"] == "C"
    assert c_cells.sum() == 100
    assert obs.loc[c_cells, ["lab", "n", "ok"]].isna().all().all()
    assert str(obs["n"].dtype) == "Int64" and str(obs["ok"].dtype) == "boolean"
    assert list(obs["lab"].cat.categories) == ["L1"]
    # QC's columns are gone, the steps are not run
    assert "total_counts" not in obs.columns
    # saved: only the new History, the dtypes and the categories as they are
    out = tmp_path / "saved.h5ad"
    rpc.S.adata.write_h5ad(out)
    b = ad.read_h5ad(out)
    from sclab import read_step_history

    assert [e["step"] for e in read_step_history(b)] == ["Started over"]
    assert list(b.obs["lab"].cat.categories) == ["L1"]
    assert b.obs["n"].isna().sum() == 100 and str(b.obs["n"].dtype) == "Int64"
    assert b.obs["lab"].isna().sum() == 200  # B (never labelled) and C (dropped)


def test_clear_all(opened):
    path, _ = opened
    s = call("dataset.start_over", path=str(path), keep=[])
    assert s["history"][0]["params"]["kept"] == []
    assert list(rpc.S.adata.obs.columns) == ["sample"]


@pytest.mark.parametrize("boom", [OSError("source gone"), KeyboardInterrupt()])
def test_a_failure_leaves_the_dataset_as_it_was(opened, monkeypatch, boom):
    path, _ = opened
    before = call("dataset.summary")
    adata, session, key = rpc.S.adata, rpc.S.session, rpc.S.active

    def fail(*a, **k):
        raise boom

    monkeypatch.setattr(rpc, "_read_dataset", fail)
    with pytest.raises(type(boom)):
        call("dataset.start_over", path=str(path), keep=["lab"])
    assert rpc.S.adata is adata and rpc.S.session is session and rpc.S.active == key
    assert call("dataset.summary") == before


def test_a_failure_after_the_read_leaves_the_dataset_as_it_was(opened, monkeypatch):
    path, _ = opened
    before = call("dataset.summary")
    adata = rpc.S.adata

    def fail(obs, kept):
        raise MemoryError("out of memory")

    monkeypatch.setattr(start_over, "rejoin", fail)
    with pytest.raises(MemoryError):
        call("dataset.start_over", path=str(path), keep=["lab"])
    assert rpc.S.adata is adata
    assert call("dataset.summary") == before


def test_no_sidecar_written_no_start_over(opened, monkeypatch):
    path, _ = opened
    before = call("dataset.summary")
    adata = rpc.S.adata

    def fail(params, kept):
        raise OSError("disk full")

    monkeypatch.setattr(start_over, "save", fail)
    with pytest.raises(OSError, match="disk full"):
        call("dataset.start_over", path=str(path), keep=["lab"])
    assert rpc.S.adata is adata
    assert call("dataset.summary") == before


_RESTART = textwrap.dedent('''
    import json, sys, warnings
    warnings.simplefilter("ignore")
    from sclab_web import rpc
    call = lambda m, **kw: rpc.HANDLERS[m](**kw)
    path, phase = sys.argv[1], sys.argv[2]
    if phase == "1":
        call("dataset.open", path=path, name="syn.h5ad")
        call("step.run", step="apply_label", params={"column": "lab", "label": "L1", "filters": {"sample": {"isin": ["A"]}}, "n": 100})
        call("step.run", step="add_column", params={"axis": "obs", "column": "n", "dtype": "int", "value": 3})
        call("step.run", step="filter_rows", params={"filters": {"sample": {"isin": ["C"]}}, "drop": True, "n": 100})
        call("dataset.start_over", path=path, keep=["lab", "n"])
        call("step.run", step="add_column", params={"axis": "obs", "column": "m", "dtype": "float", "value": 1.5})
        print(json.dumps(call("dataset.summary")["history"]))
    else:
        hist = json.loads(sys.stdin.read())
        call("dataset.open", path=path, name="syn.h5ad")
        n = len(call("dataset.summary")["history"])
        for e in hist[n:]:
            out = call("session.replay", entries=[e])
        o = rpc.S.adata.obs
        print(json.dumps({"steps": [h["step"] for h in out["history"]], "obs": list(map(str, o.columns)),
                          "lab": int(o["lab"].notna().sum()), "n": int(o["n"].notna().sum()), "n_dtype": str(o["n"].dtype),
                          "m": int(o["m"].notna().sum()), "n_obs": int(o.shape[0])}))
''')


def test_a_python_restart_replays_from_the_sidecar(tmp_path, sidecars):
    """The kernel's case: start over keeping 2 columns, a step after it; a new Python process reopens the source and
    replays the History: the kept columns and the later step are both there."""
    rng = np.random.default_rng(0)
    a = ad.AnnData(sp.csr_matrix(rng.poisson(10.0, (N, G)).astype(np.float32)), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"G{i:03d}" for i in range(G)]))
    a.obs["sample"] = pd.Categorical(np.array(["A", "B", "C"])[np.arange(N) % 3])
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    env = {**os.environ, "SCLAB_WEB_START_OVER_DIR": str(sidecars),
           "PYTHONPATH": os.pathsep.join([str(Path(rpc.__file__).parents[1]), os.environ.get("PYTHONPATH", "")])}
    run = lambda phase, inp=None: subprocess.run([sys.executable, "-c", _RESTART, str(path), phase], input=inp, env=env,
                                                 capture_output=True, text=True, check=True).stdout.strip().splitlines()[-1]
    hist = run("1")
    out = json.loads(run("2", hist))
    assert out["steps"][-2] == "Started over" and len(out["steps"]) == 2, out["steps"]
    assert out["n_obs"] == N and out["lab"] == 100 and out["n"] == 200 and out["n_dtype"] == "Int64" and out["m"] == N
    assert {"lab", "n", "m"} <= set(out["obs"])


def test_unknown_column(opened):
    path, _ = opened
    with pytest.raises(ValueError, match="No column 'nope'"):
        call("dataset.start_over", path=str(path), keep=["nope"])
    assert rpc.S.adata.n_obs == 200


def test_replay_joins_the_kept_columns_again(opened):
    path, _ = opened
    s = call("dataset.start_over", path=str(path), keep=["lab", "n"])
    entry = s["history"][0]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        call("step.run", step="qc", params={})
    hist = call("dataset.summary")["history"]
    # a restore by replay: the source reopened, then the History from there
    call("dataset.open", path=str(path), name="syn.h5ad", replace=True)
    for e in hist:
        out = call("session.replay", entries=[e])
    assert [h["step"] for h in out["history"]] == ["Started over", "QC"]
    obs = rpc.S.adata.obs
    assert obs["lab"].notna().sum() == 100 and str(obs["n"].dtype) == "Int64"
    assert "total_counts" in obs.columns
    assert out["history"][0]["params"] == entry["params"]
    # not in this process any more (a restart): from their file
    start_over._STASH.clear()
    call("dataset.open", path=str(path), name="syn.h5ad", replace=True)
    call("session.replay", entries=[entry])
    obs = rpc.S.adata.obs
    assert obs["lab"].notna().sum() == 100 and str(obs["n"].dtype) == "Int64"
    # neither: the replay stops there, saying why
    start_over._STASH.clear()
    start_over.sidecar(entry["params"]["id"]).unlink()
    call("dataset.open", path=str(path), name="syn.h5ad", replace=True)
    with pytest.raises(start_over.KeptGone, match="^Can't replay Started over · its kept columns aren't stored any more$"):
        call("session.replay", entries=[entry])
    # a start over that kept nothing replays without them
    call("dataset.start_over", path=str(path), keep=[])
    e2 = call("dataset.summary")["history"][-1]
    call("dataset.open", path=str(path), name="syn.h5ad", replace=True)
    assert [h["step"] for h in call("session.replay", entries=[e2])["history"]] == ["Started over"]
