"""Gene aliases in Attach gene info (specs gene-aliases.md; sclab 0.5.0.dev113): a dropped file's role read from its
content (gene_info.sniff), the genes per genome by their rule (gene_info.genomes), the match line's dry
run (gene_info.check), and the step run once per genome with an alias table (status columns, provenance in History,
a replay refused when the alias table is gone). Synthetic data, invented IDs (XQ1_..., XQ0_..., YB2_...)."""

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


ORG = {"id": "organism:Xs", "name": "Xus species", "taxon_id": None}
ORG_Z = {"id": "organism:Zs", "name": "Zus other", "taxon_id": None}


def _doc(gx_patterns, gy_patterns=None, extra=True, more=()):
    gx = {"id": "genome:X", "name": "X1", "organism": "organism:Xs", "id_patterns": gx_patterns}
    gy = {"id": "genome:Y", "name": "Y2", "organism": "organism:Xs", "id_patterns": gy_patterns or []}
    comps = [{"genome": "genome:X", "annotation": None}, {"genome": "genome:Y", "annotation": None}]
    extras = [{"id": "extra:MRK", "name": "MRK", "flag": "marker", "genes": ["MRK-1"]}] if extra else []
    refs = [{"id": "reference:xy", "name": "X + Y", "components": comps, "extras": extras},
            {"id": "reference:x", "name": "X", "components": comps[:1], "extras": extras}]
    return {"version": 2, "organisms": [ORG, ORG_Z], "strains": [], "genomes": [gx, gy, *more], "annotations": [],
            "references": refs, "deleted": {}}


def test_genomes_by_pattern(opened):
    """Two genomes by their ID patterns: the genes, the rule, an existing exact boolean column; the marker in no
    genome; a gene two patterns match skipped (specs gene-aliases.md "Genes per genome")."""
    d = _doc([{"prefix": "XQ"}], [{"prefix": "YB2_"}])
    r = call("gene_info.genomes", doc=d, reference="reference:xy")
    rows = {c["component"]: c for c in r["components"]}
    assert list(rows) == ["genome:X", "genome:Y"]  # extras get no block
    assert (rows["genome:X"]["n_genes"], rows["genome:X"]["by"], rows["genome:X"]["mask_column"]) == (6, "column", "is_x")
    assert rows["genome:X"]["rule"] == {"genome": "genome:X", "by": "pattern", "patterns": [{"prefix": "XQ"}], "skip": [],
                                        "column": "genome_X"}
    assert (r["none"], r["multi"]) == (1, {"n": 0, "ids": []})
    c = call("gene_info.check", path=str(opened / "ToyDB-72_Xspecies1.gff"),
             aliases=str(opened / "ToyDB-72_Xspecies1_GeneAliases.txt"), rule=rows["genome:X"]["rule"])
    assert c["total"] == 6 and c["status_counts"] == {"same": 3, "renamed": 1, "ambiguous": 1, "unknown": 1}
    # Y's pattern also matches X's genes XQ1_*: those match 2 genomes, skipped
    d = _doc([{"prefix": "XQ"}], [{"prefix": "YB2_"}, {"regex": "XQ1_\\d+"}])
    r = call("gene_info.genomes", doc=d, reference="reference:xy")
    rows = {c["component"]: c for c in r["components"]}
    assert r["multi"] == {"n": 3, "ids": ["XQ1_0001", "XQ1_0002", "XQ1_0003"]}
    assert (rows["genome:X"]["n_genes"], rows["genome:X"]["by"], rows["genome:Y"]["n_genes"]) == (3, "pattern", 3)
    assert rows["genome:X"]["rule"]["skip"] == ["XQ1_0001", "XQ1_0002", "XQ1_0003"]
    whole = call("gene_info.genomes", doc=d, reference=None)
    assert whole["components"] == [{"component": None, "n_genes": len(GENES), "by": None, "mask_column": None, "rule": None}]


def test_genomes_by_table_and_none(opened):
    """A genome without ID patterns by its gene table; without either it gets 0 genes (Run blocked in the panel)."""
    d = _doc([{"prefix": "XQ"}], [])
    r = call("gene_info.genomes", doc=d, reference="reference:xy")
    y = r["components"][1]
    assert (y["n_genes"], y["by"], y["rule"]["by"]) == (0, None, None)
    r = call("gene_info.genomes", doc=d, reference="reference:xy", gene_tables={"genome:Y": {"gene_id": Y_GENES[:2]}})
    y = r["components"][1]
    assert (y["n_genes"], y["by"], y["rule"]["genes"]) == (2, "table", Y_GENES[:2])
    assert r["none"] == 2  # YB2_0003 and the marker


def test_one_genome(opened):
    """One genome: every gene but those another library genome's pattern matches (not its own) and the extras."""
    gz = {"id": "genome:Z", "name": "Z9", "organism": "organism:Zs", "id_patterns": [{"prefix": "YB"}]}
    d = _doc([{"prefix": "XQ"}], [], more=[gz])
    r = call("gene_info.genomes", doc=d, reference="reference:x")
    (x,) = r["components"]
    assert (x["n_genes"], x["by"], r["none"]) == (6, "column", 4)  # is_x: exactly the X genes
    assert x["rule"]["by"] == "all" and x["rule"]["skip"] == ["MRK-1"]
    assert {"prefix": "YB"} in x["rule"]["others"] and {"prefix": "XQ"} not in x["rule"]["others"]  # built-ins' too
    r = call("gene_info.genomes", doc=d, reference=None, genome="genome:X")
    (x,) = r["components"]
    assert (x["n_genes"], r["none"], x["rule"]["skip"]) == (7, 3, [])  # no reference: no extras; the marker is X's
    d = _doc([{"prefix": "XQ"}], [], extra=False)
    (x,) = call("gene_info.genomes", doc=d, reference=None, genome="genome:X")["components"]
    assert (x["n_genes"], x["rule"]) == (len(GENES), None)  # nothing another genome matches: all genes, no mask


def test_run_by_rule_replays(opened):
    """A run by a genome rule writes the rule's column, records the rule in History; a replay writes it again."""
    d = _doc([{"prefix": "XQ"}], [{"prefix": "YB2_"}], extra=True)
    rule = {**call("gene_info.genomes", doc=d, reference="reference:xy")["components"][1]["rule"], "column": "genome_Y"}
    y = {"path": str(opened / "Toy-9_Yspecies2.genes.tsv.gz"), "aliases": str(opened / "Toy-9_Yspecies2.aliases.tsv.gz"),
         "genome_rule": rule, "columns": ["name"], "id_column": "gene_id", "on_conflict": "replace"}
    out = call("step.run", step=gene_info.STEP, params=y)
    assert out["entry"]["params"]["genome_rule"] == rule and out["entry"]["params"]["genes"] == "genome_Y"
    var = rpc.S.adata.var
    assert var["genome_Y"].tolist() == [g in Y_GENES for g in GENES]
    assert pd.isna(var.loc["XQ1_0001", "gene_id_status"]) and var.loc["YB2_0003", "gene_id_status"] == "same"
    entry = [h for h in call("dataset.summary")["history"] if h["step"] == "Attach Gene Info"][-1]
    assert entry["params"]["genome_rule"] == rule  # in uns too
    call("dataset.open", path=str(opened / "syn.h5ad"), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"},
         analyze="X")
    assert "genome_Y" not in rpc.S.adata.var
    call("session.replay", entries=[entry])
    var = rpc.S.adata.var
    assert var["genome_Y"].tolist() == [g in Y_GENES for g in GENES] and var.loc["YB2_0003", "gene_id_status"] == "same"
    again = [h for h in call("dataset.summary")["history"] if h["step"] == "Attach Gene Info"][-1]
    assert again["params"]["genome_rule"] == rule


def test_custom_table(opened):
    """A table of other columns is gene info too (its ID column picked in the panel); the dry run takes it."""
    (opened / "mine.tsv").write_text("locus\tnote\n" + "".join(f"{g}\tn{i}\n" for i, g in enumerate(X_GENES[:3])))
    s = call("gene_info.sniff", path=str(opened / "mine.tsv"))
    assert (s["role"], s["format"], s["n"]) == ("gene_info", "table", 3)
    c = call("gene_info.check", path=str(opened / "mine.tsv"), id_column="locus")
    assert (c["matched"], c["total"], c["error"]) == (3, len(GENES), None)
    (opened / "one.tsv").write_text("locus\n")
    assert call("gene_info.sniff", path=str(opened / "one.tsv"))["error"] == "not gene info"
