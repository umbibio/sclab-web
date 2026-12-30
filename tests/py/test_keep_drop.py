"""Keep / Drop as a workflow slot (sclab dev70's filter_rows slots) through the rpc: steps.list, the slot panels
(step.panel_state with ``slot``), the run (step.run with ``slot``), History (slot, slot_label), the preview mask
(plot.keep_mask) and replay. Synthetic data and a synthetic workflow only: a boolean column present in the data
(in_bam_qc) and one a step adds (QC's total_counts)."""

from __future__ import annotations

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 300, 40

TOML = """sclab_workflow = 1
name = "Keep / Drop test"

[[steps]]
step = "filter_rows"
label = "Keep barcodes in the BAM QC table"
defaults = { filters = { in_bam_qc = { isin = [true] } } }

[[steps]]
step = "qc"

[[steps]]
step = "filter_rows"
id = "keep_counts"
label = "Keep cells with counts"
defaults = { filters = { total_counts = { ge = 1 } } }

[[steps]]
step = "filter_rows"
id = "drop_c"
label = "Drop sample C"
defaults = { filters = { sample = { isin = ["C"] } }, drop = true }
"""


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


@pytest.fixture()
def opened(tmp_path):
    rng = np.random.default_rng(0)
    c = rng.poisson(1.0, (N, G)).astype(np.float32)
    log = np.log1p(c / np.maximum(c.sum(1, keepdims=True), 1) * 1e4).astype(np.float32)
    a = ad.AnnData(sp.csr_matrix(log), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"Gene{i:03d}" for i in range(G)]))
    a.layers["counts"] = sp.csr_matrix(c)
    a.obs["in_bam_qc"] = np.arange(N) % 4 != 0  # 225 of 300
    a.obs["sample"] = pd.Categorical(np.array(["A", "B", "C"])[np.arange(N) % 3])  # 100 each
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    call("dataset.open", path=str(path), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"}, analyze="X")
    yield path
    rpc.S.__init__()


def slots(steps):
    return next(st for st in steps if st["name"] == "filter_rows")["slots"]


def panel(sid):
    return call("step.panel_state", step="filter_rows", slot=sid)


def test_listed_only_with_a_slot(opened):
    assert "filter_rows" not in [st["name"] for st in call("steps.list")]
    out = call("workflow.set", toml=TOML)
    fr = next(st for st in out["steps"] if st["name"] == "filter_rows")
    assert (fr["label"], fr["run_label"], fr["background"], fr["category"]) == ("Keep / Drop", "Keep", False, "processing")
    assert [(s["id"], s["index"], s["label"], s["active"]) for s in fr["slots"]] == [
        ("filter_rows", 0, "Keep barcodes in the BAM QC table", True),
        ("keep_counts", 2, "Keep cells with counts", True),
        ("drop_c", 3, "Drop sample C", True),
    ]
    # the workflow's order: the first Keep / Drop slot leads
    assert [st["name"] for st in out["steps"]][:2] == ["filter_rows", "qc"]


def test_panels(opened):
    call("workflow.set", toml=TOML)
    p = panel("filter_rows")
    assert {k: p[k] for k in ("id", "label", "run_label", "selected", "kept", "n_obs", "count", "reason")} == {
        "id": "filter_rows", "label": "Keep barcodes in the BAM QC table", "run_label": "Keep", "selected": 225,
        "kept": 225, "n_obs": N, "count": "225 of 300 cells", "reason": None,
    }
    assert p["params"]["filters"]["value"] == {"in_bam_qc": {"isin": [True]}}
    # a column an earlier step adds: a reason until it ran
    assert panel("keep_counts")["reason"] == "Column 'total_counts' not found: run the earlier steps first"
    d = panel("drop_c")
    assert (d["run_label"], d["selected"], d["kept"], d["reason"]) == ("Drop", 100, 200, None)
    with pytest.raises(ValueError):
        call("step.panel_state", step="filter_rows", slot="qc")


def test_run_slots_history_and_replay(opened):
    call("workflow.set", toml=TOML)
    # refused up front: nothing changes, nothing recorded
    with pytest.raises(ValueError, match="Column 'total_counts' not found"):
        call("step.run", step="filter_rows", params={}, slot="keep_counts")
    assert rpc.S.adata.n_obs == N and call("dataset.summary")["history"] == []

    out = call("step.run", step="filter_rows", params={}, slot="filter_rows")
    e = out["entry"]
    assert e["params"] == {"filters": {"in_bam_qc": {"isin": [True]}}, "n": 225}
    assert (e["slot"], e["slot_label"], list(e["shape_before"]), list(e["shape_after"])) == (
        "filter_rows", "Keep barcodes in the BAM QC table", [N, G], [225, G])
    h = out["summary"]["history"][-1]
    assert (h["step"], h["slot"], h["slot_label"]) == ("filter_rows", "filter_rows", "Keep barcodes in the BAM QC table")
    # refreshed after the step: all left match now
    p = panel("filter_rows")
    assert (p["selected"], p["kept"], p["n_obs"], p["count"]) == (225, 225, 225, "225 of 225 cells")

    call("step.run", step="qc", params={})
    assert panel("keep_counts")["reason"] is None

    obs = rpc.S.adata.obs  # QC may have dropped cells
    n, c = len(obs), int((obs["sample"] == "C").sum())
    d = call("step.run", step="filter_rows", params={}, slot="drop_c")["entry"]
    assert d["params"]["drop"] is True and d["params"]["n"] == c and d["slot"] == "drop_c"
    assert d["slot_label"] == "Drop sample C" and list(d["shape_after"]) == [n - c, rpc.S.adata.n_vars]

    # the selection controls' Keep / Drop: no slot, as before
    a = int((rpc.S.adata.obs["sample"] == "A").sum())
    s = call("step.run", step="filter_rows", params={"filters": {"sample": {"isin": ["A"]}}, "n": a})["entry"]
    assert "slot" not in s and "slot_label" not in s and rpc.S.adata.n_obs == a

    # replay on the reopened file: the same cells
    history = call("dataset.summary")["history"]
    names = list(rpc.S.adata.obs_names)
    call("dataset.open", path=str(opened), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"}, analyze="X",
         workflow=TOML)
    out = call("session.replay", entries=history)
    assert out["n_obs"] == a and list(rpc.S.adata.obs_names) == names
    assert [h.get("slot") for h in out["history"]] == ["filter_rows", None, "drop_c", None]
    # and with another workflow active (the slots' entries replay from their params)
    call("dataset.open", path=str(opened), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"}, analyze="X")
    assert call("session.replay", entries=history)["n_obs"] == a and list(rpc.S.adata.obs_names) == names


def test_keep_mask(opened):
    call("workflow.set", toml=TOML)
    out = call("plot.keep_mask", slot="filter_rows")
    (name, mask), = rpc.take_buffers()
    assert name == "mask" and mask.dtype == np.uint8 and mask.size == N
    assert out == {"kept": 225, "n_obs": N, "id": "filter_rows"} and int(mask.sum()) == 225
    assert mask.tolist() == (np.arange(N) % 4 != 0).astype(int).tolist()
    out = call("plot.keep_mask", slot="drop_c")  # Drop: the cells left
    (_, mask), = rpc.take_buffers()
    assert out["kept"] == 200 and mask.tolist() == (np.arange(N) % 3 != 2).astype(int).tolist()
    with pytest.raises(KeyError):
        call("plot.keep_mask", slot="keep_counts")
    assert rpc.take_buffers() == []


def test_editor_drafts(opened):
    # the Workflows page checks a draft against the session's steps: a Keep / Drop slot is known even while the active
    # workflow has none
    c = call("workflow.draft", toml=TOML)
    assert [q for q in c["issues"] if q["slot"] in (0, 2, 3)] == []
    bad = TOML.replace("{ ge = 1 }", '{ ge = "x" }')
    c = call("workflow.draft", toml=bad)
    assert [(q["slot"], q["level"]) for q in c["issues"]] == [(2, "error")]
    e = call("workflow.edit", draft=c["draft"], ops=[{"op": "add", "step": "filter_rows"}])
    assert e["draft"]["steps"][-1]["label"] == "Keep / Drop · 2"


def test_editor_offers_keep_drop_without_a_slot(opened):
    # steps.list leaves Keep / Drop out while the active workflow has no slot of it; the editor's extras carry its
    # schema (sclab's step_schema), so Add step and the defaults form can offer it
    assert "filter_rows" not in [st["name"] for st in call("steps.list")]
    extra = call("workflow.extra")
    assert [st["name"] for st in extra] == ["filter_rows"]
    kd = extra[0]
    assert (kd["label"], kd["available"], kd["slots"], kd["install"]) == ("Keep / Drop", True, [], None)
    assert [(p["name"], p["type"]) for p in kd["params"]] == [("filters", "Data"), ("shape", "Data"), ("not", "Data"), ("drop", "Bool")]
    # the defaults form's extras: the schema alone is enough (nothing raises)
    assert isinstance(call("workflow.form", step="filter_rows")["params"], list)
    # an editable draft takes a Keep / Drop slot with filters and Drop as defaults, no issue
    d = call("workflow.draft", key="standard")["draft"]
    e = call("workflow.edit", draft=d, ops=[{"op": "add", "step": "filter_rows", "index": 1}])
    at = next(i for i, s in enumerate(e["draft"]["steps"]) if s["step"] == "filter_rows")
    e = call("workflow.edit", draft=e["draft"], ops=[{"op": "set", "slot": at, "fields": {
        "defaults": {"filters": {"sample": {"isin": ["A"]}, "total_counts": {"between": [500, 900]}}, "drop": True}}}])
    assert [q for q in e["issues"] if q["slot"] == at] == []
    assert 'filters = { sample = { isin = ["A"] }' in e["toml"] and "drop = true" in e["toml"]
    # with a slot, steps.list lists it and the extras leave it out
    call("workflow.set", toml=TOML)
    assert call("workflow.extra") == []


def test_size_check_with_slots(opened):
    # the size check after QC estimates the slots still to run: Keep / Drop has no model, nothing fails
    call("workflow.set", toml=TOML)
    call("step.run", step="qc", params={})
    est = call("estimate.pipeline", after="qc")
    assert [s["slot"] for s in est["steps"]] == ["keep_counts", "drop_c"]


EDIT_TOML = """sclab_workflow = 1
name = "Keep / Drop edits"

[[steps]]
step = "filter_rows"
id = "bins"
label = "Keep low bins"
defaults = { filters = { rank_bin = { isin = ["low"] }, in_bam_qc = { isin = [true] } } }

[[steps]]
step = "filter_rows"
id = "frac"
label = "Keep mid fractions"
defaults = { filters = { frac = { between = [0.2, 0.6] } } }

[[steps]]
step = "filter_rows"
id = "many"
label = "Keep some barcodes"
defaults = { filters = { barcode = { isin = ["c1", "c2"] } } }
"""


@pytest.fixture()
def editable(opened):
    obs = rpc.S.adata.obs
    obs["rank_bin"] = pd.Categorical(np.array(["low", "mid", "high"])[np.arange(N) % 3], categories=["low", "mid", "high"])
    obs["frac"] = (np.arange(N) / (N - 1)).astype(np.float64)  # 0..1
    obs["barcode"] = [f"c{i}" for i in range(N)]  # 300 values: too many to pick from
    call("workflow.set", toml=EDIT_TOML)
    return opened


def test_slot_columns(editable):
    """sclab dev75: a Keep / Drop slot's panel has ``columns``, a control per filtered column."""
    bins = panel("bins")["columns"]
    assert bins == [
        {"column": "rank_bin", "op": "isin", "value": ["low"], "default": ["low"], "options": ["low", "mid", "high"]},
        {"column": "in_bam_qc", "op": "isin", "value": [True], "default": [True], "options": [True, False]},
    ]
    (frac,) = panel("frac")["columns"]
    assert (frac["op"], frac["value"], frac["default"], frac["min"], frac["max"]) == ("between", [0.2, 0.6], [0.2, 0.6], 0.0, 1.0)
    (many,) = panel("many")["columns"]
    assert many["options"] is None and many["value"] == ["c1", "c2"]  # > 100 values: no control, shown read-only


def test_slot_edits_kept_run_and_reset(editable):
    """Edits go through step.panel_state (the whole ``filters``): kept per slot, recounted, used by the run and the
    preview mask; unset goes back to the slot's defaults; another workflow forgets them."""
    first = panel("bins")
    assert first["selected"] == int(((np.arange(N) % 3 == 0) & (np.arange(N) % 4 != 0)).sum())
    edit = {"rank_bin": {"isin": ["low", "mid"]}, "in_bam_qc": {"isin": [True]}}
    p = call("step.panel_state", step="filter_rows", params={"filters": edit}, slot="bins")
    want = int(((np.arange(N) % 3 != 2) & (np.arange(N) % 4 != 0)).sum())
    assert p["selected"] == want and p["columns"][0]["value"] == ["low", "mid"] and p["columns"][0]["default"] == ["low"]
    assert panel("bins")["selected"] == want  # kept: a plain refresh has it
    assert panel("frac")["columns"][0]["value"] == [0.2, 0.6]  # per slot
    call("plot.keep_mask", slot="bins")  # the preview follows the edit
    (_, mask), = rpc.take_buffers()
    assert int(mask.sum()) == want

    # reset: back to the slot's defaults
    p = call("step.panel_state", step="filter_rows", slot="bins", unset=["filters"])
    assert p["selected"] == first["selected"] and p["columns"][0]["value"] == ["low"]

    # the run takes the edited values and records them
    call("step.panel_state", step="filter_rows", params={"filters": edit}, slot="bins")
    e = call("step.run", step="filter_rows", params={}, slot="bins")["entry"]
    assert e["params"]["filters"] == edit and e["params"]["n"] == want and rpc.S.adata.n_obs == want

    # a range edit, then another workflow: the edits are forgotten
    call("step.panel_state", step="filter_rows", params={"filters": {"frac": {"between": [0.0, 0.3]}}}, slot="frac")
    assert panel("frac")["columns"][0]["value"] == [0.0, 0.3]
    call("workflow.set", toml=TOML)
    call("workflow.set", toml=EDIT_TOML)
    assert panel("frac")["columns"][0]["value"] == [0.2, 0.6]


def test_run_result_plot(opened):
    """sclab dev75: step.run's ``plot`` is the plot the run asked for (QC: its metadata view), apart from the entry."""
    out = call("step.run", step="qc", params={})
    assert out["entry"]["step"] == "QC" and "plot" not in out["entry"]
    assert out["plot"]["data_key"] == "metadata" and out["plot"]["selected_axes_1"] == "barcode_rank"


def test_embedding_dim_filter(opened):
    """sclab dev78: a filter key ``obsm:<key>:<dim>`` (between / ge / le) is a panel column with the embedding's min and
    max; the preview mask, the run and the count go through the same rpc as an obs column's."""
    a = rpc.S.adata
    a.obsm["X_umap"] = np.column_stack([np.linspace(-5, 5, N), np.zeros(N)]).astype(np.float32)
    call("workflow.set", toml=TOML.replace("{ in_bam_qc = { isin = [true] } }", '{ "obsm:X_umap:0" = { between = [-5.0, 0.0] } }'))
    p = panel("filter_rows")
    assert p["reason"] is None and p["selected"] == 150 and p["params"]["filters"]["value"] == {"obsm:X_umap:0": {"between": [-5.0, 0.0]}}
    (col,) = p["columns"]
    assert (col["column"], col["op"], col["value"], col.get("options")) == ("obsm:X_umap:0", "between", [-5.0, 0.0], None)
    assert (col["min"], col["max"]) == (-5.0, 5.0)
    out = call("step.run", step="filter_rows", params={}, slot="filter_rows")
    assert out["entry"]["params"]["filters"] == {"obsm:X_umap:0": {"between": [-5.0, 0.0]}} and rpc.S.adata.n_obs == 150
