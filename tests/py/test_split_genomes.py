"""Split genomes (docs/contracts/split-genomes.md) on the rpc path with the app's params: detect the prefixes, the step
split_genomes, Attach gene info on gene_id by gene_genome tag, Split again, and replay from History; Gene Set Scores'
sets through History and replay. Synthetic data, made-up IDs (ENSG9..., PF3D7_99...)."""

from __future__ import annotations

import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp
from sclab.methods import list_steps

from sclab_web import rpc

HOST = [f"ENSG9{i:010d}" for i in range(20)]
PARA = [f"PF3D7_99{i:05d}" for i in range(8)]
EXTRAS = ["tdTomato", "GFP"]
NAMES = [f"GRCh38_{g}" for g in HOST] + [f"Pf_{g}" for g in PARA] + EXTRAS
HS, PF = "Homo_sapiens.GRCh38", "Pfalciparum3D7"
# the Genomes page's document with no user entries
DOC = {"version": 1, "organisms": [], "genomes": [], "annotations": []}
# as state/splitGenomes.svelte.ts params()
PREFIXES = {"GRCh38_": HS, "Pf_": PF, "": "extra"}


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


def open_file(path):
    return call("dataset.open", path=str(path), name=path.name, roles={"X": "lognorm", "counts": "counts"}, analyze="X")


def write(path, names, var_columns=None):
    n = 12
    x = np.random.default_rng(0).poisson(1.0, (n, len(names))).astype(np.float32)
    var = pd.DataFrame(var_columns or {}, index=names)
    a = ad.AnnData(sp.csr_matrix(x), obs=pd.DataFrame(index=[f"c{i}" for i in range(n)]), var=var)
    a.layers["counts"] = a.X.copy()
    a.write_h5ad(path)
    return path


@pytest.fixture()
def data(tmp_path):
    yield write(tmp_path / "mixed.h5ad", NAMES)
    rpc.S.__init__()


def split(prefixes=PREFIXES, **kw):
    return call("step.run", step="split_genomes", params={"prefixes": prefixes, "registry": DOC, **kw})


def attach(table, genome, **kw):
    """As state/geneInfoPanel.svelte.ts plan()."""
    params = {"path": str(table), "columns": ["name"], "on_conflict": "replace", "aliases": "", "alignment_release": "",
              "genes": None, "genome": genome, "id_column": "gene_id", **kw}
    return call("step.run", step="attach_gene_info", params=params)


def var_text(column):
    return [None if pd.isna(v) else str(v) for v in rpc.S.adata.var[column]]


def test_detect(data):
    open_file(data)
    rows = call("genomes.detect_prefixes", registry=DOC)["rows"]
    assert [(r["prefix"], r["n"], r["how"], r["needs_split"], r["column"]) for r in rows] == [
        ("GRCh38_", 20, "id pattern", True, None), ("Pf_", 8, "id pattern", True, None), ("", 2, "none", False, None)]
    assert rows[0]["genome"] and rows[1]["genome"] and rows[2]["genome"] is None
    assert set(rows[0]) == {"prefix", "genome", "n", "examples", "how", "needs_split", "column"}
    # a reference the registry lacks is left out, not an error
    assert call("genomes.detect_prefixes", registry=DOC, reference="reference:none")["rows"] == rows


def test_not_listed(data):
    """sclab's hidden steps (the catalog's ``hidden`` key; the app runs this one from Attach gene info): not in the step
    list, the editor's steps or the catalog, also when a workflow has a slot of one. Running and replaying it:
    test_split_attach_replay."""
    hidden = {s["name"] for s in list_steps() if s["hidden"]}
    assert "split_genomes" in hidden
    hidden.add("combine_doublets")  # not in the catalog: Doublet Detection's panel shows it
    assert not hidden & {s["name"] for s in call("workflow.extra", all=True)}
    open_file(data)
    assert not hidden & {s["name"] for s in [*call("steps.list"), *call("workflow.extra")]}
    wf = 'name = "w"\n' + "".join(f'[[steps]]\nstep = "{name}"\n' for name in sorted(hidden))
    r = call("workflow.set", toml=wf, keep=False)
    assert not hidden & {s["name"] for s in call("steps.list")}
    # a hidden registered step is no "not installed" step (Session.steps() leaves it out)
    assert not [w for w in r["warnings"] if "split_genomes" in w or "Split genomes" in w], r["warnings"]


def test_split_attach_replay(data, tmp_path):
    open_file(data)
    r = split()
    entry = r["entry"]
    assert entry["step"] == "Split Genomes" and entry["status"] == "success"
    p = entry["params"]
    assert {k: (v if v == "extra" else v["code"]) for k, v in p["prefixes"].items()} == PREFIXES
    assert p["prefixes"]["GRCh38_"]["genome"] and p["prefixes"]["Pf_"]["genome"]
    assert [(x["prefix"], x["n"]) for x in p["rows"]] == [("GRCh38_", 20), ("Pf_", 8), ("", 2)]
    assert p["counts"] == {HS: 20, PF: 8, "extra": 2}
    assert (p["n_unmapped"], p["n_extra"], p["duplicates"], p["added"]) == (0, 2, {"n": 0, "examples": []}, ["gene_id", "gene_genome"])
    assert set(p["genome_entries"]) == {t["genome"] for t in (p["prefixes"]["GRCh38_"], p["prefixes"]["Pf_"])}
    record = json.loads(rpc.S.adata.uns["sclab"]["split_genomes"])
    assert set(record) == {"prefixes", "genome_column", "rows", "counts", "n_unmapped", "n_extra", "duplicates"}
    assert var_text("gene_id") == HOST + PARA + EXTRAS
    assert var_text("gene_genome") == [HS] * 20 + [PF] * 8 + ["extra"] * 2
    assert list(rpc.S.adata.var_names) == NAMES

    hs = tmp_path / "hs.genes.tsv"
    hs.write_text("gene_id\tname\n" + "".join(f"{g}\tH{i}\n" for i, g in enumerate(HOST[:15])))
    pf = tmp_path / "pf.genes.tsv"
    pf.write_text("gene_id\tname\n" + "".join(f"{g}\tP{i}\n" for i, g in enumerate(PARA)))
    members = call("gene_info.members", blocks=[{"genome": HS, "path": str(hs)}, {"genome": PF, "path": str(pf)}], key="gene_id")
    assert [b["n_genes"] for b in members["blocks"]] == [15, 8]

    # tag mode: the genes gene_genome tags, found or not
    a = attach(hs, HS, key="gene_id")["entry"]["params"]
    assert a["key"] == "gene_id" and a["matched"] == 15 and a["n_extra"] == 2
    assert (a["provenance"]["n_selected"], a["provenance"]["selected_by"], a["provenance"]["n_extra"]) == (20, "tag", 2)
    assert "n_tagged" not in a["provenance"]
    # key left out: sclab's default is gene_id after a split, and History records it
    b = attach(pf, PF)
    assert b["entry"]["params"]["key"] == "gene_id" and b["entry"]["params"]["matched"] == 8
    assert var_text("symbol") == [f"H{i}" for i in range(15)] + [None] * 5 + [f"P{i}" for i in range(8)] + [None] * 2
    history = b["summary"]["history"]
    code = call("session.code")["code"]
    assert "sclab.tools.annotate.split_genomes(" in code and "attach_gene_info(" in code

    open_file(data)
    assert "gene_id" not in rpc.S.adata.var
    replayed = call("session.replay", entries=history)
    assert [e["step"] for e in replayed["history"]] == ["Split Genomes", "Attach Gene Info", "Attach Gene Info"]
    assert all(e["status"] == "success" for e in replayed["history"])
    assert var_text("gene_id") == HOST + PARA + EXTRAS
    assert var_text("symbol") == [f"H{i}" for i in range(15)] + [None] * 5 + [f"P{i}" for i in range(8)] + [None] * 2


def test_split_again(data):
    """Change → Split again: the extras the first split made follow the new mapping."""
    open_file(data)
    split()
    r = split({"GRCh38_": HS, "Pf_": None, "": None}, on_conflict="replace")
    p = r["entry"]["params"]
    assert (p["n_extra"], p["n_unmapped"], p["counts"]) == (0, 10, {HS: 20})
    assert var_text("gene_genome") == [HS] * 20 + [None] * 10
    assert var_text("gene_id") == HOST + NAMES[20:]
    history = r["summary"]["history"]
    open_file(data)
    call("session.replay", entries=history)
    assert var_text("gene_genome") == [HS] * 20 + [None] * 10


def test_file_extras_stay(tmp_path):
    """sclab-reads' extras (var gene_extra_flag) keep their tag and ID on a replacing split."""
    names = [f"GRCh38_{g}" for g in HOST] + ["GFP"]
    open_file(write(tmp_path / "reads.h5ad", names, {
        "gene_id": HOST + ["GFP"], "gene_genome": [HS] * 20 + ["extra"], "gene_extra_flag": [None] * 20 + ["marker"]}))
    try:
        p = split({"GRCh38_": HS, "": None}, on_conflict="replace")["entry"]["params"]
        assert p["n_extra"] == 1 and var_text("gene_genome")[-1] == "extra" and var_text("gene_id")[-1] == "GFP"
    finally:
        rpc.S.__init__()


def test_gene_set_scores_replay(tmp_path):
    """The app's set dicts (sclab dev115's schema.GeneSets): run, History with the sets in full, replay."""
    open_file(write(tmp_path / "s.h5ad", NAMES))
    try:
        sets = [{"id": "gene_set:Syn", "name": "Syn", "kind": "qc", "component": None, "genes": NAMES[:5],
                 "source": {"kind": "custom"}}]
        r = call("step.run", step="gene_set_scores", params={"sets": sets})
        assert r["entry"]["status"] == "success" and r["entry"]["params"]["sets"] == sets
        columns = [c for c in rpc.S.adata.obs.columns if c.startswith("pct_counts_")]
        assert len(columns) == 1
        first = rpc.S.adata.obs[columns[0]].to_numpy().copy()
        history = r["summary"]["history"]
        assert history[-1]["params"]["sets"] == sets  # in full, not by reference
        open_file(tmp_path / "s.h5ad")
        replayed = call("session.replay", entries=history)
        assert replayed["history"][-1]["status"] == "success"
        np.testing.assert_allclose(rpc.S.adata.obs[columns[0]].to_numpy(), first)
    finally:
        rpc.S.__init__()
