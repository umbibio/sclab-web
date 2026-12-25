"""The reference library and gene sets over sclab (sclab_web/genomes.py; docs/contracts/genomes.md, "Reference
library"): references in the registry document (sidecar, load, refusals), assign_summary of the open dataset,
gtf_gene_ids, gene_sets validate / parse_gene_list / match, and GO collections from a GAF and an OBO with progress.
Synthetic data only."""

from __future__ import annotations

import gzip
import types

import anndata as ad
import numpy as np
import pandas as pd
import pytest

from sclab_web import genomes, rpc

TG = {"id": "organism:Tg", "name": "Toxoplasma lab", "taxon_id": "5811"}
LAB = {"id": "genome:LAB", "name": "LAB1", "organism": "organism:Tg", "id_patterns": [{"prefix": "LAB1_"}]}
REF = {
    "id": "reference:hs-lab",
    "name": "Human + lab",
    "components": [{"genome": "builtin:GRCh38", "annotation": None}, {"genome": "genome:LAB", "annotation": None}],
    "extras": [{"id": "extra:GFP", "name": "GFP", "flag": "marker", "genes": ["GFP"]}],
}


def doc(**kw):
    out = {"version": 2, "organisms": [], "strains": [], "genomes": [], "annotations": [], "references": [], "deleted": {}}
    out.update(kw)
    return out


def adata(names):
    return ad.AnnData(np.zeros((2, len(names)), dtype=np.float32), var=pd.DataFrame(index=pd.Index(names, dtype=object)))


# ---------------------------------------------------------------- references


def test_references_saved_merged_and_tombstoned(tmp_path):
    root = str(tmp_path)
    r = {**REF, "modified": 10}
    out = genomes.save(root, doc(organisms=[TG], genomes=[LAB], references=[r]))["doc"]
    assert out["references"] == [r]
    older = {**REF, "name": "old", "modified": 5}
    assert genomes.save(root, doc(references=[older]))["doc"]["references"][0]["name"] == "Human + lab", "the newer copy wins"
    gone = genomes.save(root, doc(deleted={REF["id"]: 20}))["doc"]
    assert gone["references"] == [] and genomes.saved(root)["doc"]["references"] == []


def test_load_takes_references_and_refuses_bad_ones():
    orphan = {"id": "reference:x", "name": "X", "components": [{"genome": "genome:none", "annotation": None}]}
    twice = {"id": "reference:t", "name": "T", "components": [{"genome": "genome:LAB"}, {"genome": "genome:LAB"}]}
    r = genomes.load(doc(organisms=[TG], genomes=[LAB], references=[{**REF, "modified": 1}, orphan, twice]))
    assert [(e["section"], e["id"]) for e in r["errors"]] == [("references", "reference:x"), ("references", "reference:t")]
    assert "twice" in r["errors"][1]["message"]
    (ref,) = r["registry"]["references"]
    assert ref["id"] == REF["id"] and ref["organisms"] == ["builtin:homo-sapiens", "organism:Tg"] and ref["source_kind"] == "user"
    assert genomes.clean(doc(references=[{**REF, "modified": 1}]))["references"] == [REF], "modified stripped"


def test_summary_of_the_open_dataset(monkeypatch):
    d = doc(organisms=[TG], genomes=[LAB], references=[REF])
    a = adata(["ENSG00000141510.5", "ENSG00000000003", "LAB1_001", "GFP", "other"])
    s = genomes.summary(d, REF["id"], a)
    assert s["available"] and s["total"] == 5
    assert [(x["component"], x["kind"], x["n_genes"]) for x in s["rows"]] == [
        ("builtin:GRCh38", "genome", 2), ("genome:LAB", "genome", 1), ("extra:GFP", "extra", 1), (None, None, 1)]
    assert s["rows"][-1]["fraction"] == pytest.approx(0.2)
    assert genomes.summary(d, REF["id"], None) == {"available": False}
    assert "reference:none" in genomes.summary(d, "reference:none", a)["error"]
    monkeypatch.setattr(rpc.S.live, "session", types.SimpleNamespace(adata=a))
    assert rpc.HANDLERS["genomes.summary"](doc=d, reference=REF["id"])["rows"][1]["n_genes"] == 1
    assert [x["method"] for x in s["rows"]] == ["pattern", "pattern", "list", None]


def test_summary_by_gene_table(monkeypatch):
    """sclab dev96: a component with a gene table (as the app sends it, {gene_id, gene_name}) matches by its ids and
    names, versions stripped; one without goes by its ID patterns; a table for no component of the reference: error."""
    d = doc(organisms=[TG], genomes=[LAB], references=[REF])
    a = adata(["TP53", "CD3E", "ENSG00000000003.2", "LAB1_001", "GFP", "other"])
    table = {"gene_id": ["ENSG00000141510", "ENSG00000000003", "ENSG00000198851"], "gene_name": ["TP53", None, "CD3E"]}
    s = genomes.summary(d, REF["id"], a, {"builtin:GRCh38": table})
    assert [(x["component"], x["n_genes"], x["method"], x["n_table"], x["ambiguous"]) for x in s["rows"]] == [
        ("builtin:GRCh38", 3, "table", 3, 0), ("genome:LAB", 1, "pattern", None, 0), ("extra:GFP", 1, "list", None, 0),
        (None, 1, None, None, 0)]
    assert "not component genomes" in genomes.summary(d, REF["id"], a, {"genome:none": ["x"]})["error"]
    assert "gene id column" in genomes.summary(d, REF["id"], a, {"builtin:GRCh38": {"x": ["TP53"]}})["error"]
    monkeypatch.setattr(rpc.S.live, "session", types.SimpleNamespace(adata=a))
    got = rpc.HANDLERS["genomes.summary"](doc=d, reference=REF["id"], gene_tables={"builtin:GRCh38": ["TP53"]})
    assert got["rows"][0]["n_genes"] == 1 and got["rows"][0]["n_table"] == 1


def test_gene_ids_of_a_construct(tmp_path):
    gtf = tmp_path / "c.gtf.gz"
    rows = ['c\tx\texon\t1\t9\t.\t+\t.\tgene_id "tdTomato"; transcript_id "t1";', 'c\tx\texon\t20\t29\t.\t+\t.\tgene_id "NeoR";',
            'c\tx\texon\t30\t39\t.\t+\t.\tgene_id "tdTomato";']
    gtf.write_bytes(gzip.compress("\n".join(rows).encode()))
    assert genomes.gene_ids(str(gtf)) == ["tdTomato", "NeoR"]
    assert rpc.HANDLERS["genomes.gene_ids"](path=str(gtf)) == {"ids": ["tdTomato", "NeoR"]}
    assert rpc.HANDLERS["genomes.gene_ids"](text="\n".join(rows))["ids"] == ["tdTomato", "NeoR"]
    with pytest.raises(ValueError):
        rpc.HANDLERS["genomes.gene_ids"](path=str(tmp_path / "none.gtf"))


# ---------------------------------------------------------------- gene sets

SET = {"id": "gene_set:ribo", "name": "Ribo", "kind": "qc", "component": None, "genes": ["RPL3"], "source": {"kind": "custom"}}


def test_validate_parse_match():
    bad = {**SET, "color": 1}
    col = {"id": "go:BP", "name": "GO", "source": {"kind": "gaf", "gaf": None, "go_release": None, "namespace": "BP"},
           "sets": [{**SET, "kind": "enrichment", "source": {"kind": "gaf", "gaf": None, "go_release": None, "namespace": "BP", "term": "GO:1"}}]}
    errs = rpc.HANDLERS["gene_sets.validate"](items=[SET, bad, col, {**col, "sets": [*col["sets"], *col["sets"]]}])["errors"]
    assert errs[0] is None and "unknown keys ['color']" in errs[1] and errs[2] is None and "repeated" in errs[3]
    assert rpc.HANDLERS["gene_sets.parse"](text="A, B;C\n# x\nA  # y\nD")["genes"] == ["A", "B", "C", "D"]
    m = rpc.HANDLERS["gene_sets.match"](genes=["ENSG1.2", "NOPE"], var_names=["X", "ENSG1"])
    assert m == {"matched": ["ENSG1"], "unmatched": ["NOPE"]}


OBO = """format-version: 1.2
data-version: releases/2026-01-01

[Term]
id: GO:0008150
name: biological_process
namespace: biological_process

[Term]
id: GO:0000001
name: parent process
namespace: biological_process
is_a: GO:0008150 ! biological_process

[Term]
id: GO:0000002
name: child process
namespace: biological_process
alt_id: GO:0000099
is_a: GO:0000001 ! parent process

[Term]
id: GO:0003674
name: molecular_function
namespace: molecular_function

[Term]
id: GO:0000010
name: a function
namespace: molecular_function
is_a: GO:0003674
relationship: part_of GO:0000001 ! parent process
"""


def gaf_row(gene, term, qualifier="", evidence="IDA"):
    return "\t".join(["DB", gene, gene.lower(), qualifier, term, "PMID:1", evidence, "", "P", "", "", "gene", "taxon:5811", "20260101", "DB"])


def test_go_sets(tmp_path):
    obo = tmp_path / "x.obo"
    obo.write_text(OBO)
    rows = [gaf_row("LAB1_1", "GO:0000002"), gaf_row("LAB1_2", "GO:0000099"), gaf_row("LAB1_3", "GO:0000010"),
            gaf_row("LAB1_4", "GO:0000002", qualifier="NOT"), gaf_row("LAB1_5", "GO:0000002", evidence="ND"),
            gaf_row("LAB1_6", "GO:0000002")]
    gaf = tmp_path / "lab.gaf.gz"
    gaf.write_bytes(gzip.compress(("!gaf-version: 2.2\n" + "\n".join(rows) + "\n").encode()))
    seen = []
    r = genomes.go_sets(str(gaf), str(obo), "genome:LAB", "lab.gaf", "go.obo", lambda *a: seen.append(a))
    assert r["genes"] == 4 and r["go_release"] == "releases/2026-01-01" and r["terms"] == {"BP": 2, "MF": 0, "CC": 0}
    bp = r["collections"][0]
    assert bp["id"] == "go:BP:lab.gaf" and bp["component"] == "genome:LAB"
    assert {s["id"]: s["genes"] for s in bp["sets"]} == {
        "GO:0000001": ["LAB1_1", "LAB1_2", "LAB1_3", "LAB1_6"],  # part_of from the function counts
        "GO:0000002": ["LAB1_1", "LAB1_2", "LAB1_6"],  # the alt_id mapped; NOT and ND rows dropped
    }
    assert genomes.set_errors(r["collections"]) == [None, None, None]
    assert {a[0] for a in seen} == {"Reading go.obo", "Reading lab.gaf"} and all(a[1] <= a[2] for a in seen)
    with pytest.raises(ValueError, match="No GO terms in lab.gaf"):
        genomes.go_sets(str(obo), str(gaf), obo_name="lab.gaf")
    empty = tmp_path / "e.gaf"
    empty.write_text("!gaf-version: 2.2\n")
    with pytest.raises(ValueError, match="No GO annotations in e.gaf"):
        genomes.go_sets(str(empty), str(obo))


def test_go_rpc_reports_progress(tmp_path, monkeypatch):
    obo = tmp_path / "go.obo"
    obo.write_text(OBO)
    gaf = tmp_path / "lab.gaf"
    gaf.write_text("\n".join(gaf_row(f"LAB1_{i}", "GO:0000002") for i in range(3)) + "\n")
    got = []
    monkeypatch.setattr(rpc.S, "progress", lambda label, done, total: got.append((label, done, total)))
    r = rpc.HANDLERS["gene_sets.go"](gaf=str(gaf), obo=str(obo), component="genome:LAB", gaf_name="lab.gaf", obo_name="go.obo")
    assert [c["id"] for c in r["collections"]] == ["go:BP:lab.gaf", "go:MF:lab.gaf", "go:CC:lab.gaf"]
    assert got and got[-1][1] == got[-1][2], "the last report of a file is its end"
