"""Gene aliases in Attach gene info (specs gene-aliases.md; sclab 0.5.0.dev114): a dropped file's role read from its
content (gene_info.sniff), the genes per genome by table membership (gene_info.members), the match line's dry run
(gene_info.check), and the step run once per genome with genome= (var gene_genome, status columns, provenance in
History, conflicts, a replay; refused when the alias table is gone). Synthetic data, invented IDs (XQ1_..., XQ0_..., YB2_...)."""

from __future__ import annotations

import gzip
import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import gene_info, rpc

# genome X: current ids XQ1_0001..XQ1_0006; the dataset has 3 current ids, 2 old ids (one renamed, one ambiguous) and
# one unknown. Genome Y: YB2_0001..YB2_0003. Plus a marker.
X_GENES = ["XQ1_0001", "XQ1_0002", "XQ1_0003", "XQ0_0004", "XQ0_0005", "XQ0_0099"]
Y_GENES = ["YB2_0001", "YB2_0002", "YB2_0003"]
GENES = [*X_GENES, *Y_GENES, "MRK-1"]


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


def gff(genes: list[tuple[str, str, str]]) -> str:
    lines = ["##gff-version 3"]
    for i, (g, name, desc) in enumerate(genes):
        lines.append(f"chr1\tsyn\tprotein_coding_gene\t{i * 1000 + 1}\t{i * 1000 + 900}\t.\t+\t.\tID={g};Name={name};description={desc}")
    return "\n".join(lines) + "\n"


@pytest.fixture()
def opened(tmp_path):
    rng = np.random.default_rng(0)
    c = rng.poisson(1.0, (20, len(GENES))).astype(np.float32)
    var = pd.DataFrame(index=GENES)
    var["is_x"] = [g in X_GENES for g in GENES]
    var["is_y"] = [g in Y_GENES for g in GENES]
    a = ad.AnnData(sp.csr_matrix(c), obs=pd.DataFrame(index=[f"c{i}" for i in range(20)]), var=var)
    a.layers["counts"] = sp.csr_matrix(c)
    a.write_h5ad(tmp_path / "syn.h5ad")
    call("dataset.open", path=str(tmp_path / "syn.h5ad"), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"},
         analyze="X")
    # genome X: a VEuPathDB-style GFF and _GeneAliases.txt (current id, then past ids; XQ0_0005 was split in two)
    (tmp_path / "ToyDB-72_Xspecies1.gff").write_text(gff([
        ("XQ1_0001", "Abc1", "first%20thing"), ("XQ1_0002", "Bcd2", "second"), ("XQ1_0003", "Cde3", "third"),
        ("XQ1_0006", "Fgh6", "sixth"), ("XQ1_0007", "Ghi7", "seventh")]))
    (tmp_path / "ToyDB-72_Xspecies1_GeneAliases.txt").write_text(
        "XQ1_0003\tXQ0_0004\nXQ1_0006\tXQ0_0005\nXQ1_0007\tXQ0_0005\nXQ1_0001\n")
    # genome Y: a hosted-style long alias table and gene table (gzipped)
    with gzip.open(tmp_path / "Toy-9_Yspecies2.aliases.tsv.gz", "wt") as f:
        f.write("alias\tgene_id\tkind\tsource\nYB1_0003\tYB2_0003\told_id\tToy\nYB2_0001\tYB2_0001\tsymbol\tToy\n")
    with gzip.open(tmp_path / "Toy-9_Yspecies2.genes.tsv.gz", "wt") as f:
        f.write("gene_id\tname\tdescription\tbiotype\nYB2_0001\tYy1\tone\tprotein_coding\n"
                "YB2_0002\tYy2\ttwo\tprotein_coding\nYB2_0003\tYy3\tthree\tncRNA\n")
    (tmp_path / "notes.txt").write_text("hello\tworld\n")
    gene_info._ALIASES.clear()
    yield tmp_path
    rpc.S.__init__()


def test_sniff_roles(opened):
    g = call("gene_info.sniff", path=str(opened / "ToyDB-72_Xspecies1.gff"))
    assert (g["role"], g["format"], g["n"], g["source"], g["release"], g["genome"]) == ("gene_info", "gff", 5, "ToyDB", "72", "Xspecies1")
    a = call("gene_info.sniff", path=str(opened / "ToyDB-72_Xspecies1_GeneAliases.txt"))
    assert (a["role"], a["format"], a["n"], a["genome"]) == ("aliases", "veupathdb", 2, "Xspecies1")
    lg = call("gene_info.sniff", path=str(opened / "Toy-9_Yspecies2.aliases.tsv.gz"))
    assert (lg["role"], lg["format"], lg["n"], lg["release"]) == ("aliases", "long", 1, "9")
    t = call("gene_info.sniff", path=str(opened / "Toy-9_Yspecies2.genes.tsv.gz"))
    assert (t["role"], t["format"], t["n"]) == ("gene_info", "table", 3)
    bad = call("gene_info.sniff", path=str(opened / "notes.txt"))
    assert bad["role"] is None and bad["error"] == "not gene info"


def test_check_dry_run(opened):
    r = call("gene_info.check", path=str(opened / "ToyDB-72_Xspecies1.gff"),
             aliases=str(opened / "ToyDB-72_Xspecies1_GeneAliases.txt"))
    # all genes: the 3 current, the renamed, the ambiguous, and 5 unknown (the ids of Y, the marker, XQ0_0099)
    assert r["status_counts"] == {"same": 3, "renamed": 1, "ambiguous": 1, "unknown": 5}
    assert r["matched"] == 4 and r["total"] == len(GENES)
    assert "is_x" not in rpc.S.adata.var.columns or rpc.S.adata.var["is_x"].dtype == bool  # nothing written
    assert "gene_id_status" not in rpc.S.adata.var


def test_step_per_genome(opened):
    """Two runs, each limited to its genome by its boolean var column; the second replaces (sclab dev113)."""
    x = {"path": str(opened / "ToyDB-72_Xspecies1.gff"), "aliases": str(opened / "ToyDB-72_Xspecies1_GeneAliases.txt"),
         "alignment_release": "68", "genes": "is_x", "columns": ["symbol", "description"], "on_conflict": "replace"}
    call("step.run", step=gene_info.STEP, params=x)
    var = rpc.S.adata.var
    assert var.loc["XQ0_0004", "gene_id_status"] == "renamed" and var.loc["XQ0_0004", "gene_id_current"] == "XQ1_0003"
    assert var.loc["XQ0_0004", "description"] == "third · now XQ1_0003"
    assert var.loc["XQ0_0005", "description"] == "now one of XQ1_0006, XQ1_0007"
    assert pd.isna(var.loc["YB2_0001", "gene_id_status"]) and pd.isna(var.loc["MRK-1", "gene_id_status"])
    y = {"path": str(opened / "Toy-9_Yspecies2.genes.tsv.gz"), "aliases": str(opened / "Toy-9_Yspecies2.aliases.tsv.gz"),
         "genes": "is_y", "columns": ["name", "description"], "id_column": "gene_id", "on_conflict": "replace"}
    call("step.run", step=gene_info.STEP, params=y)
    var = rpc.S.adata.var
    assert var.loc["XQ0_0004", "gene_id_status"] == "renamed"  # genome X's genes kept
    assert var.loc["YB2_0003", "gene_id_status"] == "same"
    hist = [h for h in call("dataset.summary")["history"] if h["step"] == "Attach Gene Info"]
    assert len(hist) == 2
    px = hist[0]["params"]["provenance"]
    assert px["genome"] == "Xspecies1" and px["alignment_release"] == "68"
    assert px["status_counts"] == {"same": 3, "renamed": 1, "ambiguous": 1, "unknown": 1}
    assert px["aliases"]["release"] == "72"
    py = hist[1]["params"]["provenance"]
    assert py["genome"] == "Yspecies2" and hist[1]["params"]["genes"] == "is_y"
    rec = json.loads(rpc.S.adata.uns["sclab"]["gene_info"])
    assert set(rec) == {"Xspecies1", "Yspecies2"}


def test_replay_refused_without_alias_table(opened):
    x = {"path": str(opened / "ToyDB-72_Xspecies1.gff"), "aliases": str(opened / "ToyDB-72_Xspecies1_GeneAliases.txt"),
         "columns": ["symbol"], "on_conflict": "replace"}
    call("step.run", step=gene_info.STEP, params=x)
    entry = [h for h in call("dataset.summary")["history"] if h["step"] == "Attach Gene Info"][-1]
    (opened / "ToyDB-72_Xspecies1_GeneAliases.txt").unlink()
    call("dataset.open", path=str(opened / "syn.h5ad"), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"},
         analyze="X")
    with pytest.raises(Exception, match="alias table"):
        call("session.replay", entries=[entry])


def _x(opened, **kw):
    return {"path": str(opened / "ToyDB-72_Xspecies1.gff"), "aliases": str(opened / "ToyDB-72_Xspecies1_GeneAliases.txt"),
            "alignment_release": "", "genes": None, "genome": "Xspecies1", "columns": ["symbol", "description"],
            "id_column": None, "on_conflict": "replace", **kw}


def _y(opened, **kw):
    return {"path": str(opened / "Toy-9_Yspecies2.genes.tsv.gz"), "aliases": "", "alignment_release": "", "genes": None,
            "genome": "Yspecies2", "columns": ["name", "description"], "id_column": "gene_id", "on_conflict": "replace",
            **kw}


def _members(opened, *more, key=None):
    x = {"genome": "Xspecies1", "path": str(opened / "ToyDB-72_Xspecies1.gff"),
         "aliases": str(opened / "ToyDB-72_Xspecies1_GeneAliases.txt")}
    y = {"genome": "Yspecies2", "path": str(opened / "Toy-9_Yspecies2.genes.tsv.gz"),
         "aliases": str(opened / "Toy-9_Yspecies2.aliases.tsv.gz"), "id_column": "gene_id"}
    return call("gene_info.members", blocks=[x, y, *more], key=key)


def test_members(opened):
    """Genes per genome by table membership (specs gene-aliases.md "Genes per genome"): a gene is a genome's when its
    table or aliases have it; the marker and an id no table has are in no genome."""
    r = _members(opened)
    assert [(b["genome"], b["n_genes"], b["n_conflict"]) for b in r["blocks"]] == [("Xspecies1", 5, 0), ("Yspecies2", 3, 0)]
    assert r["none"] == {"n": 2, "ids": ["XQ0_0099", "MRK-1"]} and r["multi"] == {"n": 0, "ids": []}
    # a hosted release read in the browser: its ids and alias rows instead of files
    y = {"genome": "Yspecies2", "gene_ids": ["YB2_0001", "YB2_0002"], "alias_rows": {"alias": ["YB1_0003"], "gene_id": ["YB2_0003"]}}
    r = call("gene_info.members", blocks=[y])
    assert r["blocks"][0]["n_genes"] == 3 and r["none"]["n"] == len(GENES) - 3
    # a version on one side matches; a `genes` mask narrows
    r = call("gene_info.members", blocks=[{**y, "gene_ids": ["YB2_0001.1", "YB2_0002.1"], "genes": "is_y"}])
    assert r["blocks"][0]["n_genes"] == 3
    assert call("gene_info.members", blocks=[{**y, "genes": "is_x"}])["blocks"][0]["n_genes"] == 0
    # a table that can't be read: its block's error, no count
    bad = call("gene_info.members", blocks=[{"genome": "Q", "path": str(opened / "missing.gff")}])
    assert bad["blocks"][0]["n_genes"] is None and bad["blocks"][0]["error"]


def test_members_conflicts(opened):
    """A gene in two genomes' tables is the first block's; the later block counts it as a conflict, so does a gene
    var gene_genome gives another genome."""
    z = {"genome": "Zspecies3", "gene_ids": ["XQ1_0001", "YB2_0002", "MRK-1"]}
    r = _members(opened, z)
    assert (r["blocks"][2]["n_genes"], r["blocks"][2]["n_conflict"]) == (1, 2)
    assert r["multi"] == {"n": 2, "ids": ["XQ1_0001", "YB2_0002"]}  # "2 genes in 2 genomes · skipped" (by Z)
    assert r["none"] == {"n": 1, "ids": ["XQ0_0099"]}
    # tagged by an earlier run: a block of another genome gets a conflict; its own genome does not
    call("step.run", step=gene_info.STEP, params=_x(opened))
    r = call("gene_info.members", blocks=[z])
    assert (r["blocks"][0]["n_genes"], r["blocks"][0]["n_conflict"]) == (2, 1)
    assert r["multi"] == {"n": 1, "ids": ["XQ1_0001"]}
    again = call("gene_info.members", blocks=[{"genome": "Xspecies1", "gene_ids": ["XQ1_0001"]}])
    assert (again["blocks"][0]["n_genes"], again["blocks"][0]["n_conflict"]) == (1, 0)


def test_two_genomes_run_and_replay(opened):
    """One run per genome with genome= (sclab 0.5.0.dev114): the genes tagged in var gene_genome, the second genome
    without aliases (aliases="" given: the session keeps the last run's values), a third genome's conflicts; a replay
    of the runs tags the same genes."""
    out = call("step.run", step=gene_info.STEP, params=_x(opened))
    px = out["entry"]["params"]["provenance"]
    assert (px["genome"], px["n_tagged"], px["n_conflict"]) == ("Xspecies1", 5, 0)
    assert px["status_counts"] == {"same": 3, "renamed": 1, "ambiguous": 1, "unknown": 0}
    var = rpc.S.adata.var
    assert var.loc["XQ0_0005", "gene_id_targets"] == "XQ1_0006;XQ1_0007" and var.loc["XQ0_0004", "gene_id_targets"] == "XQ1_0003"
    # the second genome, no alias table: aliases="" explicitly, not the first genome's
    out = call("step.run", step=gene_info.STEP, params=_y(opened))
    py = out["entry"]["params"]["provenance"]
    assert (py["genome"], py["aliases"], py["n_tagged"], py["n_conflict"]) == ("Yspecies2", None, 3, 0)
    assert "status_counts" not in py
    var = rpc.S.adata.var
    assert isinstance(var["gene_genome"].dtype, pd.CategoricalDtype)
    tags = var["gene_genome"].astype(object).where(var["gene_genome"].notna(), None).tolist()
    assert tags == ["Xspecies1"] * 5 + [None] + ["Yspecies2"] * 3 + [None]
    assert var.loc["YB2_0002", "symbol"] == "Yy2" and var.loc["XQ1_0002", "symbol"] == "Bcd2"  # name went to symbol
    assert var.loc["XQ0_0004", "gene_id_status"] == "renamed"  # the first genome's columns kept
    # a third genome sharing genes: the first keeps them, the rest counted as conflicts
    (opened / "Zz-1_Zspecies3.genes.tsv").write_text("gene_id\tname\nXQ1_0001\tz1\nYB2_0002\tz2\nMRK-1\tmk\n")
    out = call("step.run", step=gene_info.STEP,
               params=_y(opened, path=str(opened / "Zz-1_Zspecies3.genes.tsv"), genome="Zspecies3", columns=["name"]))
    pz = out["entry"]["params"]["provenance"]
    assert (pz["n_tagged"], pz["n_conflict"]) == (1, 2)
    assert rpc.S.adata.var.loc["MRK-1", "gene_genome"] == "Zspecies3" and rpc.S.adata.var.loc["XQ1_0001", "gene_genome"] == "Xspecies1"
    # re-running a genome needs replace
    with pytest.raises(Exception, match="already has the column"):
        call("step.run", step=gene_info.STEP, params=_x(opened, on_conflict="error"))
    entries = [h for h in call("dataset.summary")["history"] if h["step"] == "Attach Gene Info" and h.get("status", "success") == "success"]
    assert len(entries) == 3
    before = rpc.S.adata.var[["gene_genome", "gene_id_status", "symbol"]].astype(object).copy()
    call("dataset.open", path=str(opened / "syn.h5ad"), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"},
         analyze="X")
    assert "gene_genome" not in rpc.S.adata.var
    call("session.replay", entries=entries)
    after = rpc.S.adata.var[["gene_genome", "gene_id_status", "symbol"]].astype(object)
    pd.testing.assert_frame_equal(after, before)
    again = [h for h in call("dataset.summary")["history"] if h["step"] == "Attach Gene Info"]
    assert [h["params"]["provenance"]["n_tagged"] for h in again] == [5, 3, 1]


def test_check_by_genome(opened):
    """The match line's dry run on a genome's genes (its tables')."""
    c = call("gene_info.check", path=str(opened / "Toy-9_Yspecies2.genes.tsv.gz"),
             aliases=str(opened / "Toy-9_Yspecies2.aliases.tsv.gz"), id_column="gene_id", genome="Yspecies2")
    assert (c["matched"], c["total"], c["error"]) == (3, 3, None)
    assert c["status_counts"] == {"same": 3, "renamed": 0, "ambiguous": 0, "unknown": 0}
    assert "gene_genome" not in rpc.S.adata.var  # nothing written


def test_custom_table(opened):
    """A table of other columns is gene info too (its ID column picked in the panel); the dry run takes it."""
    (opened / "mine.tsv").write_text("locus\tnote\n" + "".join(f"{g}\tn{i}\n" for i, g in enumerate(X_GENES[:3])))
    s = call("gene_info.sniff", path=str(opened / "mine.tsv"))
    assert (s["role"], s["format"], s["n"]) == ("gene_info", "table", 3)
    c = call("gene_info.check", path=str(opened / "mine.tsv"), id_column="locus")
    assert (c["matched"], c["total"], c["error"]) == (3, len(GENES), None)
    (opened / "one.tsv").write_text("locus\n")
    assert call("gene_info.sniff", path=str(opened / "one.tsv"))["error"] == "not gene info"
