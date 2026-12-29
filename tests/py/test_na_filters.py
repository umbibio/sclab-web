"""Missing values as filters (sclab 0.5.0.dev111) through the rpc, as the app sends them: ``isna`` (the legend's NA row),
``isin`` with ``na`` (categories and NA), a category named "NA" (a value, not missing), in the count, the run, History,
the code, the Genes tab's cells and a Keep / Drop slot whose edit sends ``na`` back. Synthetic data only."""

from __future__ import annotations

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 120, 20

# 20 "1", 20 "3", 40 "NA" (a category of that name), 40 without a value
VALUES = (["1"] * 20) + (["3"] * 20) + (["NA"] * 40) + ([None] * 40)

TOML = """sclab_workflow = 1
name = "Keep / Drop NA"

[[steps]]
step = "filter_rows"
id = "early"
label = "Keep 1 or unlabelled"
defaults = { filters = { phase = { isin = ["1"], na = true }, other = { notna = true } } }
"""


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


@pytest.fixture()
def opened(tmp_path):
    rng = np.random.default_rng(0)
    c = rng.poisson(1.0, (N, G)).astype(np.float32)
    a = ad.AnnData(sp.csr_matrix(np.log1p(c)), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"Gene{i:03d}" for i in range(G)]))
    a.layers["counts"] = sp.csr_matrix(c)
    a.obs["phase"] = pd.Categorical(VALUES)
    a.obs["other"] = pd.Categorical(["x"] * N)
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    call("dataset.open", path=str(path), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"}, analyze="X")
    yield path
    rpc.S.__init__()


@pytest.mark.parametrize(("filters", "n", "code"), [
    ({"phase": {"isna": True}}, 40, 'adata.obs["phase"].isna()'),
    ({"phase": {"notna": True}}, 80, 'adata.obs["phase"].notna()'),
    ({"phase": {"isin": ["1", "3"], "na": True}}, 80, 'adata.obs["phase"].isin(["1", "3"]) | adata.obs["phase"].isna()'),
    ({"phase": {"isin": ["NA"]}}, 40, 'adata.obs["phase"].isin(["NA"])'),
])
def test_count_run_and_code(opened, filters, n, code):
    assert call("selection.count", filters=filters)["selected"] == n
    cells = call("genes.by_group", gene="Gene000", groupby="other", cells="selection", selection={"filters": filters})
    assert sum(g["n"] for g in cells["groups"]) == n
    out = call("step.run", step="filter_rows", params={"filters": filters, "n": n})
    assert out["entry"]["params"]["filters"] == filters
    assert out["entry"]["shape_after"][0] == n
    assert code in call("session.code")["code"]


def test_label_by_isna(opened):
    call("step.run", step="apply_label", params={"column": "tag", "label": "unlabelled", "filters": {"phase": {"isna": True}}})
    assert int((rpc.S.adata.obs["tag"] == "unlabelled").sum()) == 40


def test_slot_edit_keeps_na(opened):
    call("workflow.set", toml=TOML)
    panel = call("step.panel_state", step="filter_rows", slot="early")
    assert panel["selected"] == 60
    cols = {c["column"]: c for c in panel["columns"]}
    assert (cols["phase"]["op"], cols["phase"]["value"], cols["phase"]["na"]) == ("isin", ["1"], True)
    assert (cols["other"]["op"], cols["other"]["value"]) == ("notna", True) and "na" not in cols["other"]
    # the panel's edit: the whole filters, na with its column (state/keepDrop.editedFilters)
    edit = {"phase": {"isin": ["1", "3"], "na": True}, "other": {"notna": True}}
    panel = call("step.panel_state", step="filter_rows", slot="early", params={"filters": edit})
    assert panel["selected"] == 80 and panel["columns"][0]["na"] is True
    out = call("step.run", step="filter_rows", params={}, slot="early")
    assert out["entry"]["params"]["filters"] == edit
    assert out["entry"]["shape_after"][0] == 80
