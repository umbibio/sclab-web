"""Citation tracking (sclab_web.citations): which History row recorded each reference, the Citations tab's listing and
export, and the attribution note through snapshots, undo (restore and replay), merges, old files and the app's own
extra keys (Guided Pseudotime cites sclab). Synthetic data only."""

from __future__ import annotations

import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import citations, rpc

PIPELINE = ["qc", "preprocess", "pca", "neighbors", "umap", "cluster"]


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def _synthetic(path, n=300, g=200, seed=0):
    rng = np.random.default_rng(seed)
    lam = rng.gamma(0.6, 2.0, size=(4, g))
    grp = rng.integers(0, 4, n)
    X = rng.poisson(lam[grp]).astype(np.float32)
    obs = pd.DataFrame({"batch": np.where(np.arange(n) < n // 2, "a", "b")}, index=[f"c{seed}_{i}" for i in range(n)])
    a = ad.AnnData(X=sp.csr_matrix(X), obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(g)]))
    a.write_h5ad(path)
    return str(path)


@pytest.fixture(autouse=True)
def clean():
    call("dataset.close")
    yield
    call("dataset.close")


@pytest.fixture
def opened(tmp_path):
    call("dataset.open", path=_synthetic(tmp_path / "syn.h5ad"), name="syn.h5ad")
    return tmp_path


def _run(steps):
    for s in steps:
        params = {"hvg_methods": ["seurat_v3"]} if s == "preprocess" else {}
        call("step.run", step=s, params=params)


def _by_key(listing):
    return {e["key"]: e for e in listing["entries"]}


def _uses(listing, key):
    return [(u["index"], u["step"], u["option"]) for u in _by_key(listing)[key]["used_by"]]


def test_no_steps_lists_the_software_defaults(opened):
    r = call("citations.list")
    assert [e["key"] for e in r["entries"]] == ["sclab", "anndata", "scanpy"]
    assert {e["section"] for e in r["entries"]} == {"software"} and r["count"] == 3 and r["steps"] == 0
    assert all(e["used_by"] == [] for e in r["entries"])


def test_pipeline_attributes_each_row(opened):
    _run(PIPELINE)
    hist = rpc.summary()["history"]
    idx = {h["step"]: i for i, h in enumerate(hist)}
    r = call("citations.list")
    keys = [e["key"] for e in r["entries"]]
    # Methods in first-use order, then Software: sclab, anndata, scanpy, then the rest A-Z
    methods = [e["key"] for e in r["entries"] if e["section"] == "methods"]
    assert methods[:2] == ["stuart2019", "scikit-learn"]
    assert [e["key"] for e in r["entries"] if e["section"] == "software"] == ["sclab", "anndata", "scanpy", "arpack"]
    # the HVG flavor's paper -> Preprocess, with its option
    assert _uses(r, "stuart2019") == [(idx["Preprocess"], "Preprocess", "HVG seurat_v3")]
    assert _uses(r, "scikit-learn")[0] == (idx["PCA"], "PCA", None)
    # recorded again by UMAP after Neighbors: both rows (a before/after diff would miss UMAP)
    assert [u[0] for u in _uses(r, "umap-learn")] == [idx["Neighbors"], idx["UMAP"]]
    assert _uses(r, "leiden") == [(idx["Cluster"], "Cluster", None)]
    assert ("bbknn", "Neighbors") == ("bbknn", _uses(r, "bbknn")[0][1]) and _uses(r, "bbknn")[0][2] == "bbknn"
    # defaults: no Used by; preprint kind passes through
    assert all(_by_key(r)[k]["used_by"] == [] for k in citations.DEFAULTS)
    assert _by_key(r)["umap"]["kind"] == "preprint"
    assert r["steps"] == len({u["index"] for e in r["entries"] for u in e["used_by"]}) >= 5
    e = _by_key(r)["stuart2019"]
    assert e["authors_short"] == "Stuart" and e["year"] == 2019 and e["doi"] and e["text"].startswith("Stuart, T.")
    # sclab's own list is as sclab would have left it
    assert citations._keys(rpc.S.adata)[:3] == ["sclab", "anndata", "scanpy"]
    assert set(citations._keys(rpc.S.adata)) >= set(keys) - {"scanpy"}


def test_export(opened):
    _run(PIPELINE[:3])
    bib = call("citations.export", format="bibtex")
    assert "@article{stuart2019," in bib and "@misc{sclab," in bib
    for e in call("citations.list")["entries"]:
        if e["doi"]:
            assert f"doi = {{{e['doi']}}}" in bib
    assert bib.count("@") == call("citations.list")["count"]
    ris = call("citations.export", format="ris")
    assert ris.count("ER  - ") == call("citations.list")["count"] and "TY  - JOUR" in ris
    text = call("citations.export", format="text")
    assert text.split("\n\n")[0].startswith("Stuart")
    r = json.loads(rpc.dispatch_sync("citations.export", json.dumps({"format": "docx"})))
    assert not r["ok"]


def test_refused_step_changes_nothing(opened):
    _run(["qc", "preprocess"])
    before = call("citations.list")
    keys = citations._keys(rpc.S.adata)
    r = json.loads(rpc.dispatch_sync("step.run", json.dumps({"step": "cluster", "params": {}})))  # no neighbors yet
    assert not r["ok"] and "Neighbors" in r["error"]["message"]
    assert citations._keys(rpc.S.adata) == keys and call("citations.list") == before


def test_doublet_backend(opened):
    _run(["qc", "preprocess", "pca", "neighbors"])
    r = json.loads(rpc.dispatch_sync("step.run", json.dumps({"step": "doublet_detection", "params": {"flavor": "scrublet", "backend": "python"}})))
    if not r["ok"]:
        pytest.skip(r["error"]["message"])
    hist = rpc.summary()["history"]
    i = next(j for j, h in enumerate(hist) if h["step"] == "Doublet Detection")  # its own row, not the combine after it
    assert _uses(call("citations.list"), "scrublet") == [(i, "Doublet Detection", "scrublet")]


def test_snapshot_round_trip(opened):
    _run(PIPELINE)
    before = call("citations.list")
    snap = str(opened / "snap.h5ad")
    call("snapshot.write", path=snap)
    call("dataset.close")
    call("snapshot.read", path=snap)
    assert call("citations.list") == before


def test_undo_by_restore_point_and_replay(opened):
    """The app's undo: the restore point from before a step (or a reopen), then replay of what stays."""
    _run(["qc", "preprocess", "pca"])
    snap = str(opened / "rp.h5ad")
    call("snapshot.write", path=snap)
    entries = rpc.summary()["history"]
    _run(["neighbors", "umap", "cluster"])
    assert "leiden" in _by_key(call("citations.list"))
    # restore point: the later steps' references go
    call("snapshot.read", path=snap)
    r = call("citations.list")
    assert "leiden" not in _by_key(r) and "umap-learn" not in _by_key(r) and "stuart2019" in _by_key(r)
    # reopen the source and replay the first two: replayed rows are attributed again, PCA's references go
    call("dataset.open", path=str(opened / "syn.h5ad"), name="syn.h5ad", replace=True)
    for e in entries[:2]:
        call("session.replay", entries=[e])
    r = call("citations.list")
    idx = {h["step"]: i for i, h in enumerate(rpc.summary()["history"])}
    assert _uses(r, "stuart2019") == [(idx["Preprocess"], "Preprocess", "HVG seurat_v3")]
    assert "scikit-learn" not in _by_key(r)


def test_whole_history_replay(opened):
    _run(PIPELINE)
    entries = rpc.summary()["history"]
    want = call("citations.list")
    call("dataset.open", path=str(opened / "syn.h5ad"), name="syn.h5ad", replace=True)
    call("session.replay", entries=entries)
    got = call("citations.list")
    assert [(e["key"], [u["index"] for u in e["used_by"]]) for e in got["entries"]] == [
        (e["key"], [u["index"] for u in e["used_by"]]) for e in want["entries"]
    ]


def test_stale_note_entries_are_ignored(opened):
    _run(["qc", "preprocess"])
    a = rpc.S.adata
    note = citations.read_note(a)
    note["steps"]["7"] = {"step": "Cluster", "time": None, "keys": ["leiden"]}  # past the end of History
    note["steps"]["1"]["time"] = "1999-01-01T00:00:00"  # another run of Preprocess than the one in History
    citations.write_note(a, note)
    r = call("citations.list")
    assert "leiden" not in _by_key(r) and "stuart2019" not in _by_key(r)
    # the next step drops entries past its own index
    call("step.run", step="pca", params={})
    assert "7" not in citations.read_note(rpc.S.adata)["steps"]


def _with_history(steps, keys, note=None):
    from sclab.dataset.processor import _history

    a = ad.AnnData(X=np.zeros((3, 2), dtype=np.float32))
    hist = [_history.make_entry(s, {}, "success", None, None, (3, 2)) for s in steps]
    a.uns["sclab"] = {"history": _history.dumps_uns(hist), "citations": keys}
    if note is not None:
        a.uns["sclab"]["web_citations"] = json.dumps(note(hist))
    return a


def test_old_file_without_note():
    a = _with_history(["QC", "Preprocess"], ["sclab", "anndata", "scanpy", "satija2015"])
    r = citations.listing(a)
    assert _by_key(r)["satija2015"]["used_by"] == [] and _by_key(r)["satija2015"]["legacy"]
    assert [e["key"] for e in r["entries"]] == ["satija2015", "sclab", "anndata", "scanpy"]


def test_old_file_then_a_new_step(opened):
    """Keys recorded before the note (steps run by the dashboard or an older app) stay, with no step."""
    _run(["qc"])
    a = rpc.S.adata
    a.uns["sclab"] = {**{k: v for k, v in a.uns["sclab"].items() if k != citations.NOTE_KEY}, "citations": ["sclab", "anndata", "scanpy", "harmony"]}
    _run(["preprocess"])
    assert citations.read_note(rpc.S.adata)["legacy"] == ["sclab", "anndata", "scanpy", "harmony"]
    r = call("citations.list")
    assert _by_key(r)["harmony"]["used_by"] == [] and _by_key(r)["harmony"]["legacy"]
    assert [e["key"] for e in r["entries"] if e["section"] == "methods"] == ["stuart2019", "harmony"]


def test_fresh_file_has_no_legacy(opened):
    _run(["qc"])
    assert citations.read_note(rpc.S.adata)["legacy"] == []


def test_native_entry_citations_preferred():
    a = _with_history(["Preprocess"], ["sclab", "satija2015", "stuart2019"], note=lambda h: {"steps": {"0": {"step": "Preprocess", "time": h[0]["time"], "keys": ["satija2015"]}}, "legacy": []})
    r = citations.listing(a)
    assert "stuart2019" not in _by_key(r)
    from sclab.dataset.processor import _history

    hist = _history.loads_uns(a)
    hist[0]["citations"] = ["stuart2019"]
    a.uns["sclab"] = {**a.uns["sclab"], "history": json.dumps(hist)}
    r = citations.listing(a)
    assert [u["index"] for u in _by_key(r)["stuart2019"]["used_by"]] == [0] and "satija2015" not in _by_key(r)


def test_guided_pseudotime_cites_sclab():
    """The app's EXTRA map: Guided Pseudotime cites sclab (its own method), so sclab gets a Used by line."""
    assert citations.EXTRA["guided_pseudotime"] == ("sclab",)
    a = _with_history(
        ["QC", "Guided Pseudotime"],
        ["sclab", "anndata", "scanpy"],
        note=lambda h: {"steps": {str(i): {"step": e["step"], "time": e["time"], "keys": ["sclab", "anndata"]} for i, e in enumerate(h)}, "legacy": []},
    )
    r = citations.listing(a)
    assert [(u["index"], u["step"]) for u in _by_key(r)["sclab"]["used_by"]] == [(1, "Guided Pseudotime")]
    assert _by_key(r)["anndata"]["used_by"] == [] and r["steps"] == 1
    assert _by_key(r)["sclab"]["section"] == "software" and r["entries"][0]["key"] == "sclab"


def test_merge_carries_parents(tmp_path):
    p1 = _synthetic(tmp_path / "one.h5ad", seed=1)
    p2 = _synthetic(tmp_path / "two.h5ad", seed=2)
    call("dataset.open", path=p1, name="one.h5ad")
    _run(["qc", "preprocess"])
    call("merge.add_input", key="k2", path=p2)
    inputs = [{"key": "current", "value": "pbmc-a", "name": "one.h5ad"}, {"key": "k2", "value": "pbmc-b", "name": "two.h5ad"}]
    call("merge.create", inputs=inputs, name="merged", join="inner", label="sample")
    r = call("citations.list")
    used = _by_key(r)["stuart2019"]["used_by"]
    assert [(u["parent"], u["index"], u["step"], u["option"]) for u in used] == [("pbmc-a", None, "Preprocess", "HVG seurat_v3")]
    # the merged dataset's own steps after it
    _run(["qc", "preprocess", "pca"])
    r = call("citations.list")
    assert [u["parent"] for u in _by_key(r)["stuart2019"]["used_by"]] == ["pbmc-a", None]
    assert [e["key"] for e in r["entries"]][0] == "stuart2019"
    # survives a snapshot
    snap = str(tmp_path / "m.h5ad")
    call("snapshot.write", path=snap)
    call("snapshot.read", path=snap)
    assert call("citations.list") == r


def test_options():
    assert citations.option("Preprocess", {"hvg_methods": ["seurat", "seurat_v3"]}) == "HVG seurat + seurat_v3"
    assert citations.option("Doublet Detection", {"flavor": "scrublet"}) == "scrublet"
    assert citations.option("Integration", {"flavor": "harmony"}) == "harmony"
    assert citations.option("Differential Expression", {"method": "wilcoxon"}) == "wilcoxon"
    assert citations.option("Neighbors", {"group_by_batch": True, "batch_key": "batch"}) == "bbknn"
    assert citations.option("Neighbors", {"group_by_batch": True}) is None
    assert citations.option("UMAP", {}) is None


EXAMPLE = {
    "id": "pbmc3k",
    "name": "PBMC 3k",
    "source": "10x Genomics",
    "source_url": "https://example.test/pbmc3k.tar.gz",
    "license": "CC BY 4.0",
    "license_url": "https://creativecommons.org/licenses/by/4.0/",
    "citation": "3k PBMCs from a Healthy Donor, Single Cell Gene Expression Dataset by Cell Ranger 1.1.0, 10x Genomics, (2016, May 26).",
}


def test_example_mark_and_data_reference(opened):
    assert "example" not in rpc.summary()
    assert call("dataset.example", **EXAMPLE) == {"example": EXAMPLE}
    assert rpc.summary()["example"] == EXAMPLE
    r = call("citations.list")
    e = r["entries"][0]
    assert (e["key"], e["section"], e["kind"], e["text"], e["url"], e["year"]) == ("data-pbmc3k", "data", "dataset", EXAMPLE["citation"], EXAMPLE["source_url"], 2016)
    assert r["count"] == 4 and [x["key"] for x in r["entries"][1:]] == ["sclab", "anndata", "scanpy"]
    # marked again (a reopen): one reference
    call("dataset.example", **EXAMPLE)
    assert [x["key"] for x in call("citations.list")["entries"]].count("data-pbmc3k") == 1
    # steps keep it; it comes first in the exports
    _run(["qc"])
    assert rpc.summary()["example"] == EXAMPLE and call("citations.list")["entries"][0]["key"] == "data-pbmc3k"
    bib = call("citations.export", format="bibtex")
    assert bib.startswith("@misc{pbmc3k,") and "year = {2016}" in bib and bib.count("@") == call("citations.list")["count"]
    ris = call("citations.export", format="ris")
    assert ris.startswith("TY  - DATA") and ris.count("ER  - ") == call("citations.list")["count"]
    assert call("citations.export", format="text").startswith(EXAMPLE["citation"])
    # a missing field is refused
    r = json.loads(rpc.dispatch_sync("dataset.example", json.dumps({**EXAMPLE, "license": ""})))
    assert not r["ok"] and "license" in r["error"]["message"]


def test_example_mark_survives_a_snapshot(opened):
    call("dataset.example", **EXAMPLE)
    before = call("citations.list")
    snap = str(opened / "snap.h5ad")
    call("snapshot.write", path=snap)
    call("dataset.close")
    call("snapshot.read", path=snap)
    assert rpc.summary()["example"] == EXAMPLE and call("citations.list") == before
