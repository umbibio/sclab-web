"""Export cells table (sclab_web.cells_export): stripping the merge's "-<sample>" suffix back to each sample's own
barcodes (labels with "-", barcodes with "-1", one sample, not kept), and the round trip through the rpc: two
synthetic copies merged, a column added, the table exported with original barcodes and attached to the original
dataset with Attach Metadata. Synthetic data only."""

from __future__ import annotations

import io
import os

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import cells_export as ce
from sclab_web import rpc

SYN = "/tmp/claude-1001/synthetic_3k.h5ad"


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


# ---------------------------------------------------------------- original_barcodes (sclab's original_obs_names)


def _strip(names, labels):
    """What an older merge (no original_barcode column) gives back: the "-<label>" suffix stripped."""
    a = _merged(names, labels, record=False)
    out = ce.original_barcodes(a, "sample")
    return None if out is None else list(out)


def test_strip_labels_with_dash_and_barcodes_with_dash_one():
    names = ["AAAC-1-s-1", "AAAG-1-s-1", "AAAC-1-B", "x-B"]
    labels = ["s-1", "s-1", "B", "B"]
    assert _strip(names, labels) == ["AAAC-1", "AAAG-1", "AAAC-1", "x"]


def test_strip_single_sample():
    assert _strip(["c0-only", "c1-only"], ["only", "only"]) == ["c0", "c1"]


def test_strip_only_the_own_label():
    # "c-1-1": label "1" strips one "-1"; label "1-1" both
    assert _strip(["c-1-1"], ["1"]) == ["c-1"]
    assert _strip(["c-1-1"], ["1-1"]) == ["c"]


@pytest.mark.parametrize(
    "names,labels",
    [
        (["c0-A", "c1-B"], ["A", "A"]),  # the second doesn't end with its own label
        (["c0-A", "c1A"], ["A", "A"]),  # no separator
    ],
)
def test_strip_not_kept(names, labels):
    assert _strip(names, labels) is None


def test_the_column_wins_over_the_names():
    # sclab's merge keeps each cell's own name in obs["original_barcode"]: it holds after a rename or without the label column
    a = _merged(["c0-A", "renamed"], ["A", "B"])
    a.obs["original_barcode"] = ["c0", "c1"]
    assert list(ce.original_barcodes(a)) == ["c0", "c1"]
    assert ce.info(a)["original"] is True
    assert ce.table_csv(a, ["A", "B"], ["score"], "original")["text"].splitlines()[:3] == ["barcode,sample,score", "c0,A,0.0", "c1,B,1.0"]
    del a.obs["sample"]
    assert ce.info(a)["original"] is True
    assert ce.table_csv(a, None, ["score"], "original")["text"].splitlines()[1] == "c0,0.0"


def _merged(names, labels, record=True, label="sample"):
    a = ad.AnnData(np.zeros((len(names), 1), dtype=np.float32), obs=pd.DataFrame(index=names))
    a.obs[label] = pd.Categorical(labels)
    a.obs["score"] = np.arange(len(names), dtype=float)
    if record:
        from sclab.dataset.processor import _history  # test only: write the record sclab's merge writes

        e = _history.make_entry("merge", {"label": label, "keys": sorted(set(labels), reverse=True), "index_unique": "-"}, "success", None, None, a.shape)
        a.uns["sclab"] = {"history": _history.dumps_uns([e])}
    return a


def test_info_and_csv_not_kept_cases():
    a = _merged(["c0-A", "c1-B"], ["A", "B"])
    i = ce.info(a)
    assert i["merged"] and i["label"] == "sample" and i["original"] is True
    assert i["samples"] == [{"value": "B", "n": 1}, {"value": "A", "n": 1}]  # the record's keys order
    # no merge record: not merged, all rows, merged barcodes
    b = _merged(["c0-A", "c1-B"], ["A", "B"], record=False)
    assert ce.info(b) == {"merged": False, "label": None, "samples": [], "original": False, "columns": ["sample", "score"]}
    with pytest.raises(ValueError, match="weren't kept"):
        ce.table_csv(b, None, ["score"], "original")
    # label column dropped since the merge
    c = _merged(["c0-A", "c1-B"], ["A", "B"])
    del c.obs["sample"]
    assert ce.info(c)["merged"] is True and ce.info(c)["original"] is False
    with pytest.raises(ValueError, match="weren't kept"):
        ce.table_csv(c, None, ["score"], "original")
    # a renamed cell
    d = _merged(["c0-A", "c1-X"], ["A", "B"])
    assert ce.info(d)["original"] is False
    assert ce.table_csv(d, None, ["score"], "merged")["text"].splitlines()[2] == "c1-X,1.0"


def test_csv_forces_the_label_with_several_samples():
    a = _merged(["c0-A", "c0-B", "c1-B"], ["A", "B", "B"])
    t = ce.table_csv(a, ["A", "B"], ["score"], "original")
    assert t["rows"] == 3 and t["text"].splitlines() == ["barcode,sample,score", "c0,A,0.0", "c0,B,1.0", "c1,B,2.0"]
    one = ce.table_csv(a, ["B"], ["score"], "original")
    assert one["text"].splitlines() == ["barcode,score", "c0,1.0", "c1,2.0"]
    merged = ce.table_csv(a, ["A"], [], "merged")
    assert merged["text"].splitlines() == ["barcode", "c0-A"]


# ---------------------------------------------------------------- round trip through the rpc


@pytest.fixture()
def original(tmp_path):
    """A synthetic dataset whose barcodes end in "-1" (as 10x's do): the synthetic 3k file, else a small one."""
    if os.path.exists(SYN):
        a = ad.read_h5ad(SYN)
    else:
        rng = np.random.default_rng(0)
        a = ad.AnnData(sp.csr_matrix(rng.poisson(1.0, (300, 50)).astype(np.float32)),
                       obs=pd.DataFrame(index=[f"cell{i}" for i in range(300)]),
                       var=pd.DataFrame(index=[f"Gene{i}" for i in range(50)]))
    a.obs_names = [f"{n}-1" for n in a.obs_names]
    a.obs = a.obs.drop(columns=[c for c in a.obs.columns if c in ("sample", "batch")])
    path = tmp_path / "orig.h5ad"
    a.write_h5ad(path)
    yield path, a.obs_names.copy()
    rpc.S.__init__()
    rpc._MERGE.clear()


def test_round_trip_through_attach_metadata(original, tmp_path):
    path, names = original
    n = len(names)
    call("merge.add_input", key="b", path=str(path))
    call("dataset.open", path=str(path), name="orig.h5ad")
    inputs = [{"key": "current", "value": "s-1", "name": "orig.h5ad"}, {"key": "b", "value": "B", "name": "copy.h5ad"}]
    s = call("merge.create", inputs=inputs, name="merged", label="sample")
    assert s["n_obs"] == 2 * n
    obs = rpc.S.adata.obs
    assert obs_names_ok(rpc.S.adata.obs_names, names)
    # a column to carry back: different per sample, so a wrong match shows
    obs["mark"] = [f"{lab}:{i}" for i, lab in enumerate(obs["sample"].astype(str))]
    info = call("cells.export_info")
    assert info["merged"] and info["label"] == "sample" and info["original"] is True and info["name"] == "merged"
    assert info["samples"] == [{"value": "s-1", "n": n}, {"value": "B", "n": n}]

    one = call("cells.export_csv", samples=["s-1"], columns=["mark"], barcodes="original")
    assert one["rows"] == n
    t1 = tmp_path / "s-1_cells.csv"
    t1.write_text(one["text"])
    every = call("cells.export_csv", samples=None, columns=["mark"], barcodes="original")
    assert every["rows"] == 2 * n
    table = pd.read_csv(io.StringIO(every["text"]), dtype=str)
    assert list(table.columns) == ["barcode", "sample", "mark"]  # the sample column forced in
    tB = tmp_path / "B_cells.csv"
    table[table["sample"] == "B"].drop(columns=["sample"]).to_csv(tB, index=False)
    want = {s: dict(zip(obs.index.str.removesuffix(f"-{s}"), obs["mark"])) for s in ("s-1", "B")}
    want = {s: {k: v for k, v in d.items() if v.startswith(f"{s}:")} for s, d in want.items()}

    for sample, table_path in (("s-1", t1), ("B", tB)):
        call("dataset.open", path=str(path), name="orig.h5ad", replace=True)
        pv = call("table.preview", path=str(table_path))
        assert pv["on"] == "barcode" and pv["matched"] == n, pv
        call("step.run", step="attach_metadata", params={"path": str(table_path), "on": "barcode"})
        got = rpc.S.adata.obs["mark"].astype(str)
        assert list(rpc.S.adata.obs_names) == list(names)
        assert dict(zip(rpc.S.adata.obs_names, got)) == want[sample]


def obs_names_ok(merged, names) -> bool:
    return list(merged[: len(names)]) == [f"{x}-s-1" for x in names] and list(merged[len(names):]) == [f"{x}-B" for x in names]
