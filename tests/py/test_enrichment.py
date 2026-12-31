"""Gene Set Scores and Enrichment through the rpc (docs/contracts/enrichment.md): steps.list, staged gene sets, the
steps' toasts, QC's gene set filters, the enrichment result and its views. Synthetic data only."""

from __future__ import annotations

import json
import math

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import sclab
import scipy.sparse as sp
from packaging.version import Version

from sclab_web import rpc

N, G = 300, 100
TYPES = ("A", "B", "C")
MARKERS = {t: range(i * 10, (i + 1) * 10) for i, t in enumerate(TYPES)}  # gene0-9 up in A, 10-19 in B, 20-29 in C
CUSTOM = {"kind": "custom"}


def call(method, **kw):
    """as a host calls it: through dispatch, so the reply must be JSON"""
    res = json.loads(rpc.dispatch_sync(method, json.dumps(kw)), parse_constant=lambda x: pytest.fail(f"{x} in a reply"))
    assert res["ok"], res["error"]
    return res["result"]


def error(method, **kw) -> dict:
    res = json.loads(rpc.dispatch_sync(method, json.dumps(kw)))
    assert not res["ok"], res
    return res["error"]


def gene_set(i: str, genes, kind="enrichment", name=None, source=CUSTOM):
    return {"id": i, "name": name or i.split(":")[-1], "kind": kind, "component": None,
            "genes": [f"gene{j}" for j in genes], "source": source}


def collection(i="collection:smoke", name="Smoke sets", n=5):
    return {"id": i, "name": name, "component": None, "source": CUSTOM,
            "sets": [gene_set(f"gene_set:s{k}", range(k * 10, k * 10 + 10), name=f"Set {k}") for k in range(n)]}


def go_collection(ns="BP"):
    source = {"kind": "gaf", "gaf": "x.gaf", "go_release": "r1", "namespace": ns}
    return {"id": f"go:{ns}:x", "name": f"GO {ns} long", "component": "builtin:GRCh38", "source": source,
            "sets": [gene_set(f"GO:000000{k}", range(k * 10, k * 10 + 10), name=f"term {k}",
                              source={**source, "term": f"GO:000000{k}"}) for k in range(3)]}


def _write(tmp_path, a) -> str:
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    return str(path)


@pytest.fixture(scope="module")
def prepared(tmp_path_factory):
    """the synthetic data, Preprocess and Differential Expression by cell type run: the path of its saved file"""
    rng = np.random.default_rng(0)
    cell_type = np.repeat(TYPES, N // len(TYPES))
    c = rng.poisson(1.0, (N, G)).astype(np.float32)
    for t, genes in MARKERS.items():
        c[np.ix_(cell_type == t, genes)] += rng.poisson(8.0, (N // len(TYPES), len(genes)))
    a = ad.AnnData(sp.csr_matrix(c), obs=pd.DataFrame({"cell_type": pd.Categorical(cell_type)},
                                                      index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"gene{i}" for i in range(G)]))
    a.layers["counts"] = a.X.copy()
    tmp = tmp_path_factory.mktemp("enrich")
    call("dataset.open", path=_write(tmp, a), name="syn.h5ad")
    call("step.run", step="preprocess", params={})
    call("step.run", step="differential_expression", params={"groupby": "cell_type", "method": "wilcoxon"})
    path = str(tmp / "prepared.h5ad")
    rpc.S.adata.write_h5ad(path)
    rpc.S.__init__()
    return path


@pytest.fixture(autouse=True)
def _reset():
    yield
    rpc.S.__init__()
    rpc._QC_STATS.clear()
    rpc._STAGED.clear()


@pytest.fixture
def opened(prepared):
    call("dataset.open", path=prepared, name="syn.h5ad")


def stage(item, key=None) -> dict:
    key = key or item["id"]
    assert call("gene_sets.stage", key=key, item=item) == {"key": key}
    return {"$staged": key}


def enrich(*collections, **params) -> dict:
    return call("step.run", step="enrichment",
                params={"collections": [stage(c) for c in collections], **params})


def result(key="enrichment") -> dict:
    return next(r for r in call("results.list") if r["key"] == key)


# ---------------------------------------------------------------- steps, scores, staging


def test_steps_listed_with_the_apps_labels(opened):
    steps = {st["name"]: st for st in call("steps.list")}
    assert steps["gene_set_scores"]["label"] == "Gene sets"
    assert steps["enrichment"]["label"] == "Enrichment"
    assert steps["gene_set_scores"]["available"] and steps["enrichment"]["available"]


def test_scores_done_and_summary_columns(opened):
    assert "gene_set_columns" not in call("dataset.summary")
    qc = gene_set("gene_set:Smoke", [1, 2, 3], kind="qc", name="Smoke")
    other = gene_set("GO:0000001", [4, 5], kind="qc")
    r = call("step.run", step="gene_set_scores", params={"sets": [stage(qc)]})
    assert r["done"] == "Gene sets · 1 column added"
    assert r["summary"]["gene_set_columns"] == {"pct_counts_gene_set_Smoke": "gene_set:Smoke"}
    r = call("step.run", step="gene_set_scores", params={"sets": [stage(qc), stage(other)]})
    assert r["done"] == "Gene sets · 1 column added · 1 replaced"
    r = call("step.run", step="gene_set_scores", params={"sets": [stage(qc), stage(other)]})
    assert r["done"] == "Gene sets · 2 columns replaced"
    assert r["summary"]["gene_set_columns"]["pct_counts_GO_0000001"] == "GO:0000001"
    rpc.S.adata.obs.drop(columns=["pct_counts_GO_0000001"], inplace=True)
    assert list(call("dataset.summary")["gene_set_columns"]) == ["pct_counts_gene_set_Smoke"]


def test_scores_done_texts():
    entry = {"params": {"columns": {f"c{i}": "x" for i in range(7)}}}
    assert rpc._scores_done({"c0", "c1"}, entry) == "Gene sets · 5 columns added · 2 replaced"
    assert rpc._scores_done(set(), {"params": {"columns": {"a": 1, "b": 2, "c": 3}}}) == "Gene sets · 3 columns added"
    assert rpc._scores_done(set(entry["params"]["columns"]), entry) == "Gene sets · 7 columns replaced"
    assert rpc._scores_done({"c0"}, {"params": {"columns": {"c0": 1}}}) == "Gene sets · 1 column replaced"
    # a genome counts as skipped when none of its sets got a column (without sets: its "%" didn't)
    sets = [{"id": "h", "component": "genome:H"}, {"id": "x", "component": "genome:H"}, {"id": "t", "component": "genome:T"}]
    params = {"columns": {"a": 1}, "sets": sets,
              "skipped": [{"genome": "genome:H", "set": "x"}, {"genome": "genome:T", "set": "t"},
                          {"genome": "genome:T", "set": None}, {"genome": "genome:U", "set": None}]}
    assert rpc._scores_done(set(), {"params": params}) == "Gene sets · 1 column added · 2 genomes · 1 set skipped"
    # sets skipped of genomes that are written; a skipped "%" alone counts as neither
    params["skipped"] = [{"genome": "genome:H", "set": "x"}, {"genome": "genome:H", "set": None}]
    assert rpc._scores_done(set(), {"params": params}) == "Gene sets · 1 column added · 1 set skipped"
    params["sets"] = sets + [{"id": "y", "component": "genome:H"}]
    params["skipped"] = [{"genome": "genome:H", "set": "x"}, {"genome": "genome:H", "set": "y"}]
    assert rpc._scores_done(set(), {"params": params}) == "Gene sets · 1 column added · 2 sets skipped"


@pytest.mark.skipif(Version(sclab.__version__) < Version("0.5.0.dev126"), reason="needs sclab >= 0.5.0.dev126")
def test_scores_per_genome(opened, prepared):
    """``reference`` + ``registry`` (the Genomes page's document, one entry of it refused): a column per component"""
    lab = {"id": "genome:LAB", "name": "LAB1", "organism": "organism:Tg", "id_patterns": [{"prefix": "gene1"}]}
    reference = {"id": "reference:hs-lab", "name": "Human + lab",
                 "components": [{"genome": "builtin:GRCh38", "annotation": None}, {"genome": "genome:LAB", "annotation": None}],
                 "extras": [{"id": "extra:GFP", "name": "GFP", "flag": "marker", "genes": ["gene5"]}]}
    refused = {"id": "reference:x", "name": "X", "components": [{"genome": "genome:none", "annotation": None}]}
    doc = {"version": 2, "organisms": [{"id": "organism:Tg", "name": "Toxoplasma lab", "taxon_id": "5811"}], "strains": [],
           "genomes": [lab], "annotations": [], "references": [{**reference, "modified": 1}, refused], "deleted": {}}
    params = {"sets": [], "reference": "reference:hs-lab", "registry": doc}
    state = call("step.panel_state", step="gene_set_scores", params=params)
    assert not state["reason"] and state["params"]["registry"]["value"] == doc
    r = call("step.run", step="gene_set_scores", params=params)
    # none of these gene names is a human ID: that genome has zero matches and gets no column
    assert state["genome_skips"] == [{"genome": "builtin:GRCh38", "total": None, "sets": [], "column": True}]
    assert r["done"] == "Gene sets · 2 columns added · 1 genome skipped"
    assert r["summary"]["gene_set_columns"] == {"pct_counts_genome_LAB": "genome:LAB",
                                                "pct_counts_extra_GFP": "extra:GFP"}
    assert "pct_counts_builtin_GRCh38" not in rpc.S.adata.obs
    obs, counts = rpc.S.adata.obs, rpc.S.adata.layers["counts"].toarray()
    lab_genes = list(range(10, 20))  # a prefix takes a digit after it: gene10 ... gene19
    assert np.allclose(obs["pct_counts_genome_LAB"], counts[:, lab_genes].sum(1) / counts.sum(1) * 100)
    assert np.allclose(obs["pct_counts_extra_GFP"], counts[:, 5] / counts.sum(1) * 100)
    history = r["summary"]["history"]
    assert [x["id"] for x in history[-1]["params"]["registry"]["references"]] == ["reference:hs-lab"]
    assert "reference:hs-lab" in call("session.code")["code"]
    call("dataset.open", path=prepared, name="syn.h5ad")
    assert "pct_counts_extra_GFP" in call("session.replay", entries=history)["gene_set_columns"]
    # the switch off: both null
    call("step.run", step="gene_set_scores", params=params)
    r = call("step.run", step="gene_set_scores", params={"sets": [gene_set("gene_set:S", [1], kind="qc")],
                                                         "reference": None, "registry": None})
    assert r["done"] == "Gene sets · 1 column added"
    # sclab dev96: the app's gene table for a component (gene_tables) instead of its ID patterns; dev97 records it by
    # reference (no source here: none given, no annotation table)
    tables = {"genome:LAB": {"gene_id": ["X1", "X2"], "gene_name": ["gene3", "gene4"]}}
    r = call("step.run", step="gene_set_scores", params={**params, "gene_tables": tables})
    obs = rpc.S.adata.obs
    assert np.allclose(obs["pct_counts_genome_LAB"], counts[:, [3, 4]].sum(1) / counts.sum(1) * 100)
    from sclab.genomes import gene_table_sha

    assert r["entry"]["params"]["gene_tables"] == {"genome:LAB": {"source": None, "n": 2, "sha": gene_table_sha(tables["genome:LAB"])}}


GTF = """##gtf
1\tlab\tgene\t1\t100\t.\t+\t.\tgene_id "X1"; gene_name "gene3";
1\tlab\tgene\t200\t300\t.\t+\t.\tgene_id "X2"; gene_name "gene4";
"""
GFF3 = """##gff-version 3
1\tlab\tgene\t1\t100\t.\t+\t.\tID=gene:X1;Name=gene3;description=gene-rich%20region%20protein
1\tlab\tmRNA\t1\t100\t.\t+\t.\tID=transcript:T1;Parent=gene:X1
1\tlab\tgene\t200\t300\t.\t+\t.\tID=gene:X2;Name=gene4
"""
# a gene table as the app keeps it in Files (Make gene table's TSV, an upload): a header, the ID first
TSV = "gene_id\tgene_name\tdescription\nX1\tgene3\tkinase\nX2\tgene4\t\n"


def _pick(head: list, names: tuple):
    """geneIds.ts pickColumn (sclab dev99 genomes._pick): as written, else ignoring case, spaces and underscores."""
    exact = next((n for n in names if n in head), None)
    if exact is not None:
        return exact
    key = lambda c: c.lower().replace(" ", "").replace("_", "")  # noqa: E731
    keys = {}
    for c in head:
        keys.setdefault(key(c), c)
    return next((keys[key(n)] for n in names if key(n) in keys), None)


def _app_table(text: str) -> dict:
    """A TSV gene table as the app reads it and sends it (references.ts geneIndexOf + geneTableWire): the ID column
    the first of sclab's id aliases (else the first column; an id prefix stripped), the name column the first of its name
    aliases (not the first column taken as the ID)."""
    import re

    lines = [x for x in text.splitlines() if x]
    head = lines[0].split("\t")
    idc = _pick(head, ("gene_id", "id", "ID", "Gene stable ID"))
    ii = 0 if idc is None else head.index(idc)
    namec = _pick(head, ("gene_name", "name", "symbol", "Name", "gene_symbol", "Gene name"))
    ni = -1 if namec is None or head.index(namec) == ii else head.index(namec)
    rows = [x.split("\t") for x in lines[1:]]
    ids = [re.sub(r"^(gene:|gene-|transcript:|transcript-|rna-|cds-)", "", r[ii] if ii < len(r) else "") for r in rows]
    if ni >= 0 and any(r[ni] if ni < len(r) else "" for r in rows):
        return {"gene_id": ids, "gene_name": [(r[ni] if ni < len(r) else "") or None for r in rows]}
    return {"gene_id": ids}


@pytest.fixture
def lab_params():
    lab = {"id": "genome:LAB", "name": "LAB1", "organism": "organism:Tg", "id_patterns": [{"prefix": "gene1"}]}
    ref = {"id": "reference:lab", "name": "Lab", "components": [{"genome": "genome:LAB", "annotation": None}], "extras": []}
    doc = {"version": 2, "organisms": [{"id": "organism:Tg", "name": "Toxoplasma lab", "taxon_id": "5811"}], "strains": [],
           "genomes": [lab], "annotations": [], "references": [ref], "deleted": {}}
    return {"sets": [], "reference": "reference:lab", "registry": doc}


def test_gene_table_sources(opened, prepared, tmp_path, lab_params, monkeypatch, capsys):
    """sclab dev97+: gene tables recorded as {source, n, sha}. dev98+ reads a gene_table_sources entry before the run and
    raises when it doesn't hold the table; the app's gene_table_sources are kept where the file reads back
    (source_holds: read_gene_source, GTF / GFF3 or TSV) to the table sent, else dropped (source null, a log line why)
    and the run goes on. A replay re-reads the source; one without a source, or whose file changed, is refused before
    anything is applied, with sclab's reason. sclab dev99's gene_table_source_mismatch is never recorded."""
    from sclab.genomes import gene_table_sha

    from sclab_web import genomes

    gtf, gff, tsv = tmp_path / "lab.gtf", tmp_path / "lab.gff3", tmp_path / "lab_genes.tsv"
    gtf.write_text(GTF)
    gff.write_text(GFF3)
    tsv.write_text(TSV)
    table = _app_table(TSV)  # {gene_id: [X1, X2], gene_name: [gene3, gene4]}
    sha = gene_table_sha(table)
    params = {**lab_params, "gene_tables": {"genome:LAB": table}}

    def run(source, tables=None):
        p = {**params, **({"gene_tables": tables} if tables else {}), "gene_table_sources": {"genome:LAB": str(source)}}
        r = call("step.run", step="gene_set_scores", params=p)
        assert "gene_table_sources" not in r["entry"]["params"]
        assert "gene_table_source_mismatch" not in r["entry"]["params"]
        return r["entry"], r["entry"]["params"]["gene_tables"]["genome:LAB"]

    entry, rec = run(gtf)
    assert rec == {"source": str(gtf), "n": 2, "sha": sha}
    # the app's own TSV gene table as its source (dev98 read_gene_table): recorded, and replayed below
    tsv_entry, rec = run(tsv)
    assert rec == {"source": str(tsv), "n": 2, "sha": sha}
    assert genomes.table_sources({"genome:LAB": str(tsv)}, {"genome:LAB": table}) == {"genome:LAB": str(tsv)}
    # a GFF3 whose IDs carry gene: in the table and the file: ids are compared without it (dev98), the source kept
    gff_entry, rec = run(gff, {"genome:LAB": {"gene_id": ["gene:X1", "gene:X2"], "gene_name": ["gene3", "gene4"]}})
    assert rec["source"] == str(gff) and rec["sha"] == sha
    # a source that holds another table, or none that can be read: dropped, recorded without a source, the run goes on
    other = tmp_path / "other.tsv"
    other.write_text("gene_id\tgene_name\nX1\tgene3\n")
    rpc.S.adata.obs.drop(columns=["pct_counts_genome_LAB"], inplace=True)
    mismatched, rec = run(other)
    assert rec == {"source": None, "n": 2, "sha": sha} and mismatched["status"] == "success"
    assert "pct_counts_genome_LAB" in rpc.S.adata.obs
    assert f"another table (1 rows, {gene_table_sha({'gene_id': ['X1'], 'gene_name': ['gene3']})}; the table sent 2 rows, " \
        f"{sha}): recorded without a source" in capsys.readouterr().out
    _, rec = run(tmp_path / "missing.tsv")
    assert rec["source"] is None
    assert "missing.tsv" in capsys.readouterr().out  # why: sclab's source_holds error
    # BioMart's headers (sclab dev99 reads them; the app picks the same columns): recorded with the source
    biomart = tmp_path / "biomart.tsv"
    biomart.write_text("Gene stable ID\tGene name\tGene description\nX1\tgene3\tk\nX2\tgene4\t\n")
    assert _app_table(biomart.read_text()) == table
    _, rec = run(biomart, {"genome:LAB": _app_table(biomart.read_text())})
    assert rec == {"source": str(biomart), "n": 2, "sha": sha}
    nameless = tmp_path / "locus.tsv"  # no id column sclab knows: the app takes the first column, sclab the name
    nameless.write_text("locus_tag\tName\nX1\tgene3\nX2\tgene4\n")
    _, rec = run(nameless, {"genome:LAB": _app_table(nameless.read_text())})
    assert rec["source"] is None
    # without the app's check sclab refuses the run (nothing runs or is recorded): what the check avoids
    monkeypatch.setattr(genomes, "table_sources", lambda sources, tables: sources)
    n = len(call("dataset.summary")["history"])
    err = error("step.run", step="gene_set_scores", params={**params, "gene_table_sources": {"genome:LAB": str(other)}})
    assert "does not hold the table given" in err["message"]
    assert len(call("dataset.summary")["history"]) == n
    monkeypatch.undo()
    # sclab dev99 gene_table_source_mismatch="record_null" (the app checks first and doesn't send it): recorded as null
    # without the app's check, never recorded itself, nor in the script
    monkeypatch.setattr(genomes, "table_sources", lambda sources, tables: sources)
    with pytest.warns(UserWarning, match="record_null"):
        r = call("step.run", step="gene_set_scores", params={**params, "gene_table_sources": {"genome:LAB": str(other)},
                                                            "gene_table_source_mismatch": "record_null"})
    assert r["entry"]["params"]["gene_tables"]["genome:LAB"]["source"] is None
    assert "gene_table_source_mismatch" not in r["entry"]["params"]
    monkeypatch.undo()
    code = call("session.code")["code"]
    assert "gene_table_source_mismatch" not in code and "record_null" not in code
    # replay: the GTF, the TSV and the GFF3 read again and checked
    for e in (entry, tsv_entry, gff_entry):
        call("dataset.open", path=prepared, name="syn.h5ad")
        assert "pct_counts_genome_LAB" in call("session.replay", entries=[e])["gene_set_columns"]
    # recorded without a source: refused, nothing applied, sclab's reason
    call("dataset.open", path=prepared, name="syn.h5ad")
    err = error("session.replay", entries=[mismatched])
    assert err["message"].startswith("Cannot replay the loaded history here, nothing was applied:")
    assert "recorded without its source" in err["message"]
    assert "pct_counts_genome_LAB" not in rpc.S.adata.obs
    # the file changed since: refused
    tsv.write_text(TSV.replace("gene4", "gene9"))
    err = error("session.replay", entries=[tsv_entry])
    assert "does not match the recorded table" in err["message"] and "nothing was applied" in err["message"]


def test_dev98_gene_table_records_replay(opened, prepared, tmp_path, lab_params):
    """History recorded under sclab dev98 replays under dev100 when its source reads to the recorded sha today, as dev97
    read a GTF / GFF3, or as dev98 read a TSV (its exact aliases only): a TSV with a header only dev99+ reads (BioMart's
    "Gene name") gave dev98 its ids alone, and now replays with today's table. A source whose file really changed is
    refused, nothing applied, with sclab's reason naming the source, both shas and the sclab that recorded it."""
    from sclab.genomes import gene_table_sha, read_gene_source

    gtf, plain, biomart = tmp_path / "lab.gtf", tmp_path / "plain.tsv", tmp_path / "biomart_names.tsv"
    gtf.write_text(GTF)
    plain.write_text(TSV)
    biomart.write_text("gene_id\tGene name\nX1\tgene3\nX2\tgene4\n")
    # dev98's records: {source, n, sha} with dev98's sha (the same as today's for a GTF and for gene_id + gene_name)
    ids_only = gene_table_sha({"gene_id": ["X1", "X2"]})  # dev98 read biomart_names.tsv as its ids alone
    both = gene_table_sha({"gene_id": ["X1", "X2"], "gene_name": ["gene3", "gene4"]})
    assert gene_table_sha(read_gene_source(biomart)) == both  # today's reading: another sha than dev98's
    r = call("step.run", step="gene_set_scores", params={**lab_params, "gene_tables": {"genome:LAB": _app_table(TSV)},
                                                        "gene_table_sources": {"genome:LAB": str(plain)}})
    entry = r["entry"]

    def recorded(source, sha):
        return {**entry, "versions": {**(entry.get("versions") or {}), "sclab": "0.5.0.dev98"},
                "params": {**entry["params"], "gene_tables": {"genome:LAB": {"source": str(source), "n": 2, "sha": sha}}}}

    for source, sha in ((gtf, both), (plain, both), (biomart, ids_only)):
        call("dataset.open", path=prepared, name="syn.h5ad")
        assert "pct_counts_genome_LAB" in call("session.replay", entries=[recorded(source, sha)])["gene_set_columns"]
    # a file that changed since dev98 recorded it: no reading gives the recorded sha
    changed = tmp_path / "changed.tsv"
    changed.write_text("gene_id\tGene name\nX1\tgene3\nX3\tgene4\n")
    got = gene_table_sha(read_gene_source(changed))
    call("dataset.open", path=prepared, name="syn.h5ad")
    err = error("session.replay", entries=[recorded(changed, ids_only)])
    assert err["message"].startswith("Cannot replay the loaded history here, nothing was applied:")
    assert (f"The gene table of 'genome:LAB' (2 rows, {ids_only}) at '{changed}' does not match the recorded table: it "
            f"has 2 rows, sha {got}. The file changed, or this sclab version reads it differently (recorded with sclab "
            "0.5.0.dev98)") in err["message"]
    assert "pct_counts_genome_LAB" not in rpc.S.adata.obs


def test_gene_table_made_from_gff3_by_id_gets_a_source(opened, tmp_path, lab_params):
    """Make gene table from an Ensembl-style GFF3 with "ID from" ID (sclab strips gene: from an id-like id_attr): the
    table's TSV and the GFF3 itself both read back to the table the app sends, so either is recorded as its source; the
    description column is the attribute as written (no prefix stripped from "gene-rich ...")."""
    from sclab.genomes import gene_table_sha

    gff = tmp_path / "ens.gff3"
    gff.write_text(GFF3)
    made = call("gene_table.make", path=str(gff), feature="gene", id_from="ID", columns=["Name", "description"])
    lines = made["text"].splitlines()
    assert lines == ["ID\tName\tdescription", "X1\tgene3\tgene-rich region protein", "X2\tgene4\t"]
    tsv = tmp_path / "ens_genes.tsv"
    tsv.write_text(made["text"])
    table = _app_table(made["text"])
    # with a set that is found: a run that finds nothing in any genome is refused, and these IDs are in none
    found = {**lab_params, "sets": [gene_set("gene_set:S", [1], kind="qc")]}
    for source in (tsv, gff):
        r = call("step.run", step="gene_set_scores", params={**found, "gene_tables": {"genome:LAB": table},
                                                            "gene_table_sources": {"genome:LAB": str(source)}})
        assert r["entry"]["params"]["gene_tables"]["genome:LAB"] == {"source": str(source), "n": 2,
                                                                     "sha": gene_table_sha(table)}
    # only the ID: the GFF3 also has names (another sha), its own TSV still holds it
    only_id = call("gene_table.make", path=str(gff), feature="gene", id_from="ID")["text"]
    tsv.write_text(only_id)
    table = _app_table(only_id)
    got = {}
    for source in (tsv, gff):
        r = call("step.run", step="gene_set_scores", params={**found, "gene_tables": {"genome:LAB": table},
                                                            "gene_table_sources": {"genome:LAB": str(source)}})
        got[source.name] = r["entry"]["params"]["gene_tables"]["genome:LAB"]["source"]
    assert got == {"ens_genes.tsv": str(tsv), "ens.gff3": None}


def test_staged_in_panel_state_and_back_as_sent(opened):
    col = collection()
    stub = stage(col, "col@1")
    state = call("step.panel_state", step="enrichment", params={"collections": [stub]})
    assert state["params"]["collections"]["value"] == [stub]
    assert not state["reason"]
    r = call("step.run", step="enrichment", params={"collections": [stub]})
    assert r["entry"]["params"]["collections"] == [col], "sclab got the staged item"
    # plain items and stubs mixed: as sent
    sent = [stub, go_collection()]
    assert call("step.panel_state", step="enrichment", params={"collections": sent})["params"]["collections"]["value"] == sent


def test_staged_unknown_and_cap(opened):
    err = error("step.panel_state", step="enrichment", params={"collections": [{"$staged": "nope"}]})
    assert err["type"] == "KeyError" and "Gene sets not staged · nope" in err["message"]
    err = error("step.run", step="enrichment", params={"collections": [{"$staged": "nope"}]})
    assert "Gene sets not staged · nope" in err["message"]
    assert not any(h["step"] == "Enrichment" for h in call("dataset.summary")["history"])
    for i in range(rpc._STAGED_MAX + 3):
        call("gene_sets.stage", key=f"k{i}", item={})
    assert len(rpc._STAGED) == rpc._STAGED_MAX and "k2" not in rpc._STAGED and "k3" in rpc._STAGED


# ---------------------------------------------------------------- QC's filters


def test_qc_filters(opened):
    qc = gene_set("gene_set:Smoke", range(10), kind="qc", name="Smoke")  # A's markers: high in A only
    call("step.run", step="gene_set_scores", params={"sets": [qc]})
    pct = rpc.S.adata.obs["pct_counts_gene_set_Smoke"].to_numpy()
    limit = float(np.median(pct))
    loose = {"min_counts": 0, "min_genes": 0, "min_cells": 0, "max_rank": 0}
    r = call("step.run", step="qc", params=loose, qc_filters={"pct_counts_gene_set_Smoke": limit})
    removed = int((pct > limit).sum())
    assert removed > 0 and r["summary"]["n_obs"] == N - removed
    assert r["done"] == f"QC · {removed} cells removed"
    assert r["entry"]["step"] == "QC"
    last = r["summary"]["history"][-1]
    assert last["step"] == "filter_rows" and last["params"]["filters"] == {"pct_counts_gene_set_Smoke": {"le": limit}}
    assert r["summary"]["history"][-2]["step"] == "QC"
    r = call("step.run", step="qc", params=loose)
    assert "done" not in r


def test_qc_filters_that_leave_no_cells(opened):
    call("step.run", step="gene_set_scores", params={"sets": [gene_set("gene_set:Smoke", [1], kind="qc")]})
    err = error("step.run", step="qc", params={"min_counts": 0, "min_genes": 0, "max_rank": 0},
                qc_filters={"pct_counts_gene_set_Smoke": -1})
    assert err == {**err, "type": "ValueError", "message": rpc.QC_NO_CELLS}
    assert rpc.S.adata.n_obs == N


def test_filter_stats(opened):
    obs = rpc.S.adata.obs
    obs["low"] = np.r_[np.nan, -1.0, np.zeros(N - 3), 23.0]
    obs["high"] = np.r_[np.zeros(N - 1), 101.0]
    obs["zero"] = 0.0
    out = call("qc.filter_stats", columns=["low", "high", "zero", "cell_type", "none"],
               max={"low": 10, "high": None, "cell_type": 1})["columns"]
    low, high, zero, text, none = out
    assert low["present"] and low["top"] == 25 and len(low["bins"]) == 40 and sum(low["bins"]) == N - 1
    assert low["bins"][0] == N - 2 and low["bins"][36] == 1  # -1 in the first; 23 of 25
    assert low["over"] == 2  # 23 and NaN
    assert high["top"] == 110 and high["over"] is None
    assert zero["top"] == 1 and zero["over"] is None
    assert text == {"column": "cell_type", "present": False, "top": 1, "bins": [0] * 40, "over": None}
    assert not none["present"]
    assert call("qc.filter_stats", columns=["zero"])["columns"][0]["over"] is None


def test_match_defaults_to_the_dataset(opened):
    assert call("gene_sets.match", genes=["gene1", "nope"]) == {"matched": ["gene1"], "unmatched": ["nope"]}
    assert call("gene_sets.match", genes=["gene1"], var_names=["x"]) == {"matched": [], "unmatched": ["gene1"]}


# ---------------------------------------------------------------- enrichment


def test_ora_result(opened):
    r = enrich(collection())
    assert r["done"].startswith("Enrichment · ") and r["done"].endswith(" significant terms")
    res = result()
    assert res["kind"] == "enrichment" and res["name"] == "Enrichment · ORA · Smoke sets"
    assert res["history_id"] == 2 and res["time"]
    assert res["groups"] == res["skipped"] == res["identities"] == res["columns"] == []
    assert not {"collections", "registry", "gene_lists", "versions"} & set(res["params"])
    assert res["params"]["key_added"] == "enrichment" and res["params"]["de_key"] == "differential_expression"
    info = res["enrichment"]
    assert info["method"] == "ora" and info["alpha"] == 0.05 and info["n_tests"] == res["n_rows"] == 30
    assert r["done"] == f"Enrichment · {info['n_sig']} significant terms"
    assert [x["id"] for x in info["lists"]][:3] == ["A_vs_rest|up", "A_vs_rest|down", "B_vs_rest|up"]
    assert info["lists"][0] == {"id": "A_vs_rest|up", "list": "A_vs_rest", "direction": "up"}
    assert info["collections"] == [{"id": "collection:smoke", "name": "Smoke sets", "short": "Smoke sets", "component": None}]
    assert info["has_go"] is False
    assert info["de"] == {"key": "differential_expression", "group_key": "cell_type"}
    assert [x["kind"] for x in call("results.list")] == ["de", "enrichment"], "not listed as a DE result too"


def test_names_of_repeated_and_named_runs_and_go(opened):
    enrich(collection(), go_collection("BP"))
    enrich(collection(), go_collection("BP"))
    enrich(go_collection("MF"), name="mine")
    names = {r["key"]: r["name"] for r in call("results.list") if r["kind"] == "enrichment"}
    assert names == {"enrichment": "Enrichment · ORA · Smoke sets + GO BP",
                     "enrichment_2": "Enrichment · ORA · Smoke sets + GO BP (2)", "enrichment_mine": "mine"}
    info = result()["enrichment"]
    assert info["has_go"] and info["collections"][1] == {
        "id": "go:BP:x", "name": "GO BP long", "short": "GO BP", "component": "builtin:GRCh38"}
    # a table without a History entry (computed in a notebook): from the table's params
    from sclab.tools import enrichment

    enrichment.ora(rpc.S.adata, [collection()], de_key="differential_expression", key_added="enrichment_nb")
    res = result("enrichment_nb")
    assert res["name"] == "nb" and res["history_id"] is None and res["enrichment"]["collections"][0]["name"] == "Smoke sets"
    call("result.delete", key="enrichment_nb")
    assert "enrichment_nb" not in [r["key"] for r in call("results.list")]


def test_gene_lists_result_after_reopening(opened, tmp_path):
    r = enrich(collection(), gene_lists={"mine": [f"gene{j}" for j in range(12)], "other": ["gene45", "gene46"]},
               min_size=1)
    assert r["done"] == "Enrichment · 1 significant term"
    path = str(tmp_path / "out.h5ad")
    rpc.S.adata.write_h5ad(path)
    call("dataset.open", path=path, name="out.h5ad")
    res = result()
    assert res["params"]["gene_lists"] == ["mine", "other"] and res["enrichment"]["de"] is None
    assert [x for x in res["enrichment"]["lists"]] == [{"id": "mine", "list": "mine", "direction": None},
                                                      {"id": "other", "list": "other", "direction": None}]
    assert res["enrichment"]["collections"][0]["short"] == "Smoke sets"
    view = call("enrichment.view", key="enrichment")
    assert view["total"] == res["n_rows"] and view["rows"][0]["genes"]


def test_view(opened):
    enrich(collection(), go_collection("BP"))
    view = call("enrichment.view", key="enrichment")
    info = result()["enrichment"]
    assert view["total"] == view["base"] == info["n_tests"] == 48
    q = [r["q"] for r in view["rows"]]
    assert q == sorted(q)
    row = view["rows"][0]
    assert row["significant"] and row["k"] == 10 and row["K"] == 10 and row["size"] is None and row["n_le"] is None
    assert row["genes"] == [f"gene{j}" for j in range(int(row["genes"][0][4:]), int(row["genes"][0][4:]) + 10)]
    assert row["leading_edge"] == [] and row["leaf"] is None and row["NES"] is None

    dots = view["dots"]
    assert dots["lists"] == [x["id"] for x in info["lists"]]
    assert len(dots["terms"]) == 8 and len({(t["collection"], t["set_id"]) for t in dots["terms"]}) == 8
    assert len(dots["cells"]) == 8 and all(len(row) == 6 for row in dots["cells"])
    assert dots["cells"][0][dots["lists"].index(row["list"])] == {"k": 10, "q": row["q"], "significant": True}
    assert [b["list"] for b in view["bars"]] == dots["lists"]
    assert len(view["bars"][0]["rows"]) == 8
    assert view["k_max"] == 10 and view["q_max"] == math.ceil(-math.log10(q[0]))

    sig = call("enrichment.view", key="enrichment", significant_only=True)
    assert sig["total"] == info["n_sig"] < sig["base"] == 48
    assert all(r["significant"] for r in sig["rows"])
    assert sig["dots"] == view["dots"] and sig["bars"] == view["bars"] and sig["q_max"] == view["q_max"]

    one = call("enrichment.view", key="enrichment", list="B_vs_rest|up", collection="go:BP:x")
    assert one["total"] == 3 and one["dots"]["lists"] == ["B_vs_rest|up"] and len(one["bars"]) == 1
    assert len(one["dots"]["terms"]) == 3 and all(len(r) == 1 for r in one["dots"]["cells"])
    assert call("enrichment.view", key="enrichment", query="TERM 1")["total"] == 6
    assert call("enrichment.view", key="enrichment", query="go:0000001")["total"] == 6
    assert call("enrichment.view", key="enrichment", leaf_only=True)["total"] == 0  # no ontology
    none = call("enrichment.view", key="enrichment", query="nothing")
    assert none["total"] == 0 and none["dots"]["terms"] == [] and none["q_max"] == none["k_max"] == 1

    for sort, field in (("term", "set_name"), ("list", "list"), ("genes", "k"), ("effect", "odds_ratio"),
                        ("q", "q"), ("q_global", "q_global")):
        for desc in (False, True):
            rows = call("enrichment.view", key="enrichment", sort=sort, desc=desc)["rows"]
            values = [r[field] for r in rows]
            if sort == "effect":  # infinite ratios are sent as null: they sort as the largest
                values = [math.inf if r["odds_ratio"] is None and r["k"] else r["odds_ratio"] for r in rows]
                values = [v for v in values if v is not None]
            assert values == sorted(values, reverse=desc), (sort, desc)
            for a, b in zip(rows, rows[1:]):
                if a[field] is not None and a[field] == b[field]:
                    assert a["q"] <= b["q"], (sort, desc)

    page = call("enrichment.view", key="enrichment", offset=5, limit=3)
    assert page["rows"] == view["rows"][5:8] and page["total"] == 48
    assert "Cannot sort by" in error("enrichment.view", key="enrichment", sort="x")["message"]
    assert error("enrichment.view", key="differential_expression")["type"] == "KeyError"


def test_top_and_table(opened):
    from sclab.tools.enrichment import COLUMNS

    enrich(collection())
    top = call("enrichment.top", key="enrichment", n=2)["lists"]
    assert [x["id"] for x in top] == [x["id"] for x in result()["enrichment"]["lists"]]
    assert len(top[0]["rows"]) == 1 and len(top[1]["rows"]) == 2
    assert top[0]["rows"][0]["set_id"] == "gene_set:s0" and set(top[0]["rows"][0]) == {"collection", "set_id", "set_name", "q"}
    t = call("enrichment.table", key="enrichment")
    assert t["columns"] == COLUMNS and t["total"] == len(t["rows"]) == 30
    first = dict(zip(COLUMNS, t["rows"][0]))
    assert first["genes"] == ";".join(f"gene{j}" for j in range(10)) and first["leading_edge"] == ""
    assert first["size"] is None and first["NES"] is None and first["leaf"] is None and first["significant"] is True
    assert first["k"] == 10 and first["odds_ratio"] == "inf"
    page = call("enrichment.table", key="enrichment", offset=28, limit=5)
    assert page["rows"] == t["rows"][28:] and page["total"] == 30


def test_gsea(opened):
    r = enrich(collection(), method="gsea", nperm=200, min_size=5)
    res = result()
    assert res["name"] == "Enrichment · GSEA · Smoke sets" and res["params"]["nperm"] == 200
    info = res["enrichment"]
    assert info["method"] == "gsea" and info["lists"] == [
        {"id": f"{t}_vs_rest", "list": f"{t}_vs_rest", "direction": None} for t in TYPES]
    assert r["done"] == f"Enrichment · {info['n_sig']} significant terms"
    view = call("enrichment.view", key="enrichment", sort="genes", desc=True)
    row = view["rows"][0]
    assert row["k"] is None and row["K"] is None and row["odds_ratio"] is None and row["genes"] == []
    assert row["size"] == 10 and row["n_le"] == len(row["leading_edge"]) > 0 and row["NES"] is not None
    cell = next(c for line in view["dots"]["cells"] for c in line if c is not None)
    assert cell["k"] >= 1 and view["k_max"] == max(x["n_le"] for x in view["rows"])
    values = [x["NES"] for x in call("enrichment.view", key="enrichment", sort="effect")["rows"]]
    assert values == sorted(values)


def test_no_significant_terms(opened):
    r = enrich(collection(), gene_lists={"mine": ["gene0", "gene60", "gene61"]}, background="all", min_size=1)
    assert r["done"] == "Enrichment · no significant terms"
    assert call("enrichment.top", key="enrichment")["lists"] == [{"id": "mine", "rows": []}]
    # a list without an annotated gene is skipped by sclab: an empty table
    r = enrich(collection(), gene_lists={"none": ["gene60"]}, background="annotated", min_size=1)  # values are kept
    assert r["done"] == "Enrichment · no significant terms"
    assert result("enrichment_2")["enrichment"]["lists"] == []
    view = call("enrichment.view", key="enrichment_2")
    assert view["total"] == 0 and view["q_max"] == view["k_max"] == 1 and view["dots"]["cells"] == []
