"""Negated selections (sclab 0.5.0.dev112, the selection's "not") through the rpc, as the app sends an inverted
selection: a lasso, several filters and a nested inversion, in the count, the Genes tab's and Guided Pseudotime's cells,
Label, Keep, History (saved .h5ad and read back), a replay and the code; a Keep / Drop slot that holds one; and sclab's
words for a selection, which the app writes itself (tests/describe-selection-cases.json). Synthetic data only."""

from __future__ import annotations

import json
from pathlib import Path

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 200, 20

# a rectangle drawn as a lasso: the left half of the plane
LASSO = {"type": "lasso", "basis": "X_umap", "dims": [0, 1], "polygon": [[-1.0, -1.0], [0.5, -1.0], [0.5, 2.0], [-1.0, 2.0]]}

TOML = """sclab_workflow = 1
name = "Keep / Drop not"

[[steps]]
step = "filter_rows"
id = "early"
label = "Keep the rest"
defaults = { filters = { phase = { notna = true } }, not = { filters = { leiden = { isin = ["0"] } } } }
"""


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


def open_file(path, name):
    call("dataset.open", path=str(path), name=name, roles={"X": "lognorm", "counts": "counts"}, analyze="X")


@pytest.fixture()
def data(tmp_path):
    rng = np.random.default_rng(0)
    c = rng.poisson(1.0, (N, G)).astype(np.float32)
    a = ad.AnnData(sp.csr_matrix(np.log1p(c)), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"Gene{i:03d}" for i in range(G)]))
    a.layers["counts"] = sp.csr_matrix(c)
    a.obsm["X_umap"] = rng.random((N, 2)).astype(np.float32)
    a.obs["leiden"] = pd.Categorical([str(i % 4) for i in range(N)])
    a.obs["phase"] = pd.Categorical([None if i % 5 == 0 else "G1" for i in range(N)])
    # a nullable number with missing values: they pass no filter, so "not" selects them
    a.obs["score"] = pd.array([None if i % 7 == 0 else i % 10 for i in range(N)], dtype="Int64")
    a.write_h5ad(tmp_path / "syn.h5ad")
    a.write_h5ad(tmp_path / "source.h5ad")  # opening may move the file: the replay's and the code's input
    open_file(tmp_path / "syn.h5ad", "syn.h5ad")
    yield tmp_path, a
    rpc.S.__init__()


def cells(a):
    left = a.obsm["X_umap"][:, 0] < 0.5
    leiden = a.obs["leiden"].isin(["0", "1"]).to_numpy()
    high = (a.obs["score"] >= 5).to_numpy(dtype=bool, na_value=False)
    return left, leiden, high


MULTI = {"leiden": {"isin": ["0", "1"]}, "score": {"ge": 5}}

CASES = {
    "an inverted lasso": ({"not": {"shape": LASSO}}, lambda left, leiden, high: ~left),
    "an inverted multi-filter": ({"not": {"filters": MULTI}}, lambda left, leiden, high: ~(leiden & high)),
    # (a lasso inverted, filters ticked on it, inverted again)
    "a nested inversion": ({"not": {"filters": MULTI, "not": {"shape": LASSO}}},
                           lambda left, leiden, high: ~(leiden & high & ~left)),
    "a negation beside filters": ({"filters": {"leiden": {"not_in": ["3"]}}, "not": {"shape": LASSO, "filters": {"score": {"le": 4}}}},
                                  None),
}


@pytest.mark.parametrize("name", CASES)
def test_round_trip(data, name):
    tmp_path, a = data
    selection, rule = CASES[name]
    left, leiden, high = cells(a)
    if rule is None:
        low = (a.obs["score"] <= 4).to_numpy(dtype=bool, na_value=False)
        want = (a.obs["leiden"] != "3").to_numpy() & ~(left & low)
    else:
        want = rule(left, leiden, high)
    n = int(want.sum())
    assert 0 < n < N

    count = call("selection.count", **selection)
    assert (count["selected"], count["reason"]) == (n, None)
    result = call("genes.by_group", gene="Gene000", groupby="leiden", cells="selection", selection=selection)
    assert sum(g["n"] for g in result["groups"]) == n
    assert "~(" in result["code"]
    assert np.array_equal(rpc._gp_cells(rpc.S.adata.obs, None, None, selection), want)

    labelled = call("step.run", step="apply_label", params={"column": "tag", "label": "rest", **selection, "n": n})
    assert labelled["entry"]["params"]["not"] == selection["not"]
    assert np.array_equal((rpc.S.adata.obs["tag"] == "rest").to_numpy(), want)
    kept = call("step.run", step="filter_rows", params={**selection, "n": n})
    assert kept["entry"]["params"]["not"] == selection["not"]
    assert list(rpc.S.adata.obs_names) == list(a.obs_names[want])

    # the code, from the steps' part, on the data as it was
    script = call("session.code")["code"]
    assert "~(" in script
    ns = {"adata": ad.read_h5ad(tmp_path / "source.h5ad")}
    exec("import numpy as np\nimport pandas as pd\nimport sclab\n" + script[script.index("# apply_label"):], ns)
    assert list(ns["adata"].obs_names) == list(a.obs_names[want])

    # History in the saved file, then replayed on the data as it was
    saved = tmp_path / "saved.h5ad"
    call("dataset.export_h5ad", path=str(saved))
    rpc.S.__init__()
    open_file(saved, "saved.h5ad")
    history = call("dataset.summary")["history"]
    assert [e["step"] for e in history] == ["apply_label", "filter_rows"]
    assert [e["params"]["not"] for e in history] == [selection["not"]] * 2
    rpc.S.__init__()
    open_file(tmp_path / "source.h5ad", "source.h5ad")
    call("session.replay", entries=history)
    assert list(rpc.S.adata.obs_names) == list(a.obs_names[want])
    assert (rpc.S.adata.obs["tag"] == "rest").all()


def test_slot_keeps_not(data):
    _, a = data
    held = {"filters": {"leiden": {"isin": ["0"]}}}
    want = (a.obs["phase"].notna() & (a.obs["leiden"] != "0")).to_numpy()
    call("workflow.set", toml=TOML)
    panel = call("step.panel_state", step="filter_rows", slot="early")
    assert panel["selected"] == want.sum() and panel["params"]["not"]["value"] == held
    mask = call("plot.keep_mask", slot="early")
    assert mask["kept"] == want.sum()
    # the panel's edit sends the filters alone (state/keepDrop.editedFilters): the slot's "not" stays
    panel = call("step.panel_state", step="filter_rows", slot="early", params={"filters": {"phase": {"isna": True}}})
    assert panel["params"]["not"]["value"] == held
    edited = (a.obs["phase"].isna() & (a.obs["leiden"] != "0")).to_numpy()
    assert panel["selected"] == edited.sum()
    out = call("step.run", step="filter_rows", params={}, slot="early")
    assert out["entry"]["params"]["not"] == held
    assert list(rpc.S.adata.obs_names) == list(a.obs_names[edited])


@pytest.mark.parametrize("bad", [{}, {"filters": {}}, {"n": 3}, {"drop": True}, "leiden"])
def test_bad_negations_refused(data, bad):
    assert call("selection.count", **{"not": bad})["reason"].startswith("not: takes a selection")


def test_describe_selection_matches_the_app():
    from sclab.dataset.processor._selection_code import describe_selection

    for selection, text in json.loads((Path(__file__).parents[1] / "describe-selection-cases.json").read_text()):
        assert describe_selection(selection) == text
