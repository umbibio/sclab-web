"""Split genomes (docs/contracts/split-genomes.md) on the rpc path with the app's params: detect the prefixes, the step
split_genomes, Attach gene info on gene_id by gene_genome tag, Split again, and replay from History; Gene Set Scores'
sets through History and replay. With sclab dev120: the name column, and gene lists matched on gene_id. Synthetic data,
made-up IDs (ENSG9..., PF3D7_99...)."""

from __future__ import annotations

import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import sclab
import scipy.sparse as sp
from packaging.version import Version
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


# split_genomes' name_column, the matching on gene_id, and validate knowing the hidden steps
DEV120 = Version(sclab.__version__) >= Version("0.5.0.dev120")
dev120 = pytest.mark.skipif(not DEV120, reason="needs sclab >= 0.5.0.dev120")
DEV122 = Version(sclab.__version__) >= Version("0.5.0.dev122")  # id_column
dev122 = pytest.mark.skipif(not DEV122, reason="needs sclab >= 0.5.0.dev122")
NAME_COLUMN = ["gene_name"] if DEV120 else []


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
    if DEV120:
        kw.setdefault("name_column", True)  # as the app sends it (an older sclab has no such parameter)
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
    # a hidden registered step is no "not installed" step (Session.steps() leaves it out; validate adds it, dev120)
    if not DEV120:
        pytest.skip("the warning check needs sclab >= 0.5.0.dev120")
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
    assert (p["n_unmapped"], p["n_extra"], p["duplicates"]) == (0, 2, {"n": 0, "examples": []})
    assert p["added"] == ["gene_id", "gene_genome", *NAME_COLUMN]
    assert set(p["genome_entries"]) == {t["genome"] for t in (p["prefixes"]["GRCh38_"], p["prefixes"]["Pf_"])}
    record = json.loads(rpc.S.adata.uns["sclab"]["split_genomes"])
    assert set(record) == {"prefixes", "genome_column", "rows", "counts", "n_unmapped", "n_extra", "duplicates",
                           *(["name_column", "added"] if DEV120 else []),
                           *(["id_column", "n_id_fallback", "name_source"] if DEV122 else [])}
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


# ---------------------------------------------------------------- sclab dev120: the name column


@dev120
def test_name_column(data):
    """Written without the prefix, said by detect before the run, written again by Split again, replayed."""
    open_file(data)
    assert call("genomes.detect_prefixes", registry=DOC)["name_column"] == "gene_name"
    assert "gene_name" not in rpc.S.adata.var  # asking wrote nothing
    p = split()["entry"]["params"]
    assert (p["name_column"], p["added"]) == (True, ["gene_id", "gene_genome", "gene_name"])  # History: the parameter
    assert var_text("gene_name") == HOST + PARA + EXTRAS
    # its own column, not the dataset's: a split again writes it
    assert call("genomes.detect_prefixes", registry=DOC)["name_column"] == "gene_name"
    r = split({"GRCh38_": HS, "Pf_": None, "": None}, on_conflict="replace")
    assert var_text("gene_name") == HOST + NAMES[20:]
    history = r["summary"]["history"]
    open_file(data)
    call("session.replay", entries=history)
    assert var_text("gene_name") == HOST + NAMES[20:]


@dev120
@pytest.mark.parametrize("column", ["symbol", "gene_name", "feature_name"])
def test_name_column_kept(tmp_path, column):
    """A name column the dataset has stays as it is, and detect says so."""
    mine = [f"mine{i}" for i in range(len(NAMES))]
    open_file(write(tmp_path / "named.h5ad", NAMES, {column: mine}))
    try:
        assert call("genomes.detect_prefixes", registry=DOC)["name_column"] == f"kept existing {column}"
        p = split()["entry"]["params"]
        assert p["added"] == ["gene_id", "gene_genome"]
        assert var_text(column) == mine
    finally:
        rpc.S.__init__()


@dev120
def test_replay_without_name_column(data):
    """An entry recorded before name_column (dev117 / dev118) replays writing none."""
    open_file(data)
    history = split()["summary"]["history"]
    for key in ("name_column", "added"):
        del history[-1]["params"][key]
    open_file(data)
    replayed = call("session.replay", entries=history)
    assert replayed["history"][-1]["status"] == "success"
    assert "gene_name" not in rpc.S.adata.var and var_text("gene_id") == HOST + PARA + EXTRAS


# ---------------------------------------------------------------- sclab dev120: gene lists matched on gene_id

LIST = [HOST[0], PARA[0], "NOPE1"]
SOURCE = {"kind": "custom"}


def syn_set(i, genes, kind="enrichment"):
    return {"id": f"gene_set:{i}", "name": i, "kind": kind, "component": None, "genes": genes, "source": SOURCE}


def pct_column():
    (column,) = [c for c in rpc.S.adata.obs.columns if c.startswith("pct_counts_")]
    return rpc.S.adata.obs[column].to_numpy().copy()


@dev120
def test_match_and_tags_on_gene_id(tmp_path):
    """The pasted list's count, and a gene tag's genes sent as the enrichment step matches a list."""
    tag = [True] * 2 + [False] * (len(NAMES) - 2)
    open_file(write(tmp_path / "tag.h5ad", NAMES, {"mine": tag}))
    try:
        r = call("gene_sets.match", genes=LIST)
        assert r["matched"] == [] and "key" not in r
        assert call("genes.tagged", column="mine")["genes"] == NAMES[:2]
        split()
        r = call("gene_sets.match", genes=LIST)
        assert (r["matched"], r["unmatched"], r["key"]) == ([NAMES[0], NAMES[20]], ["NOPE1"], "gene_id")
        assert call("genes.tagged", column="mine")["genes"] == HOST[:2]
        off = call("gene_sets.match", genes=LIST, by_gene_id=False)
        assert off["matched"] == [] and "key" not in off
        # a gene table's names, not the dataset's genes
        assert "key" not in call("gene_sets.match", genes=["a"], var_names=["a"])
    finally:
        rpc.S.__init__()


@dev120
def test_gene_set_scores_on_gene_id(data):
    """A set of plain IDs after a split: matched on var gene_id, History's gene_key, and its replay."""
    sets = [syn_set("Syn", HOST[:5], kind="qc")]
    open_file(data)
    split()
    r = call("step.run", step="gene_set_scores", params={"sets": sets})
    assert r["entry"]["status"] == "success" and r["entry"]["params"]["gene_key"] == "gene_id"
    first = pct_column()
    assert first.max() > 0
    history = r["summary"]["history"]
    assert 'key="gene_id"' in call("session.code")["code"]
    open_file(data)
    replayed = call("session.replay", entries=history)
    assert replayed["history"][-1]["params"]["gene_key"] == "gene_id"
    np.testing.assert_allclose(pct_column(), first)


@dev120
def test_gene_set_scores_recorded_without_gene_key(data):
    """An entry from before gene_key matched the var_names: it still does, after a split."""
    sets = [syn_set("Syn", NAMES[:5], kind="qc")]
    open_file(data)
    split()
    open_file(data)
    r = call("step.run", step="gene_set_scores", params={"sets": sets})
    assert r["entry"]["params"]["gene_key"] is None
    first = pct_column()
    history = split()["summary"]["history"]
    # as an older app recorded it: the scores run without gene_key, after the split
    scores, the_split = history[-2], history[-1]
    del scores["params"]["gene_key"]
    open_file(data)
    replayed = call("session.replay", entries=[the_split, scores])
    assert [e["status"] for e in replayed["history"]] == ["success", "success"]
    np.testing.assert_allclose(pct_column(), first)


@dev120
def test_enrichment_on_gene_id(data):
    """A pasted list and a collection of plain IDs after a split: matched, gene_key recorded, replayed."""
    collection = {"id": "collection:syn", "name": "Syn sets", "component": None, "source": SOURCE,
                  "sets": [syn_set("a", HOST[:6]), syn_set("b", PARA[:6])]}
    params = {"collections": [collection], "gene_lists": {"mine": HOST[:6]}, "min_size": 1}
    open_file(data)
    split()
    r = call("step.run", step="enrichment", params=params)
    assert r["entry"]["status"] == "success" and r["entry"]["params"]["gene_key"] == "gene_id"
    rows = call("enrichment.view", key="enrichment")["rows"]
    assert rows and any(row["genes"] for row in rows)
    history = r["summary"]["history"]
    open_file(data)
    replayed = call("session.replay", entries=history)
    assert replayed["history"][-1]["status"] == "success"
    assert replayed["history"][-1]["params"]["gene_key"] == "gene_id"
    assert call("enrichment.view", key="enrichment")["rows"] == rows


@dev120
def test_pc_enrichment_on_gene_id(tmp_path):
    """The app's own PCA enrichment step matches as sclab's steps do."""
    x = np.log1p(np.random.default_rng(0).poisson(1.0, (12, len(NAMES)))).astype(np.float32)
    data = tmp_path / "log.h5ad"
    ad.AnnData(sp.csr_matrix(x), obs=pd.DataFrame(index=[f"c{i}" for i in range(12)]),
               var=pd.DataFrame(index=NAMES)).write_h5ad(data)
    collection = {"id": "collection:syn", "name": "Syn sets", "component": None, "source": SOURCE,
                  "sets": [syn_set("a", HOST[:10]), syn_set("b", PARA)]}
    call("dataset.open", path=str(data), name=data.name, roles={"X": "lognorm"}, analyze="X")
    split()
    call("step.run", step="pca", params={"n_comps": 4})
    r = call("step.run", step="pc_enrichment", params={"collections": [collection], "n": 10})
    assert r["entry"]["status"] == "success" and r["entry"]["params"]["gene_key"] == "gene_id"
    assert 'key="gene_id"' in call("session.code")["code"]
    rows = call("enrichment.view", key="pc_enrichment")["rows"]
    assert rows and any(row["genes"] for row in rows)
    history = r["summary"]["history"]
    call("dataset.open", path=str(data), name=data.name, roles={"X": "lognorm"}, analyze="X")
    replayed = call("session.replay", entries=history)
    assert [e["status"] for e in replayed["history"]] == ["success"] * 3
    assert replayed["history"][-1]["params"]["gene_key"] == "gene_id"
    rpc.S.__init__()


@dev120
def test_sctype_match_line(data, tmp_path):
    """scType's marker match line: found on gene_id after a split, and says so."""
    markers = tmp_path / "markers.csv"
    markers.write_text("gene,cell_type\n" + "".join(f"{g},T\n" for g in HOST[:6]))
    params = {"markers_path": str(markers), "markers_format": "auto", "cluster_key": None, "match_case": False,
              "key_added": "sctype", "tissue": None, "gene_col": None, "celltype_col": None, "weight_col": None}
    open_file(data)
    before = call("step.panel_state", step="sctype", params=params)["sctype"]["match"]
    assert before == "Only 0 of 6 marker genes found · check symbols vs Ensembl IDs"
    split()
    after = call("step.panel_state", step="sctype", params=params)["sctype"]["match"]
    assert after == "6 of 6 marker genes found · matched on gene_id"


# ---- gene_id from a prefixed column (sclab dev122's id_column): read by symbols, the unique IDs in gene_ids

SYMBOL_NAMES = [f"GRCh38_SYN{i}" for i in range(20)] + [f"Pf_SYN{i}" for i in range(8)] + EXTRAS


def open_symbols(path):
    """Open the file, then give it gene_ids: read_adata would make a file's own gene_ids the var_names."""
    open_file(path)
    rpc.S.adata.var["gene_ids"] = prefixed_ids()


def prefixed_ids():
    """gene_ids as Cell Ranger's: the ID under the gene's prefix; two human genes without a usable one."""
    ids = [f"GRCh38_{g}" for g in HOST] + [f"Pf_{g}" for g in PARA] + EXTRAS
    ids[:2] = ["SYN0", "SYN1"]
    return ids


@dev122
def test_id_column_auto(tmp_path):
    path = write(tmp_path / "symbols.h5ad", SYMBOL_NAMES)
    open_symbols(path)
    try:
        preview = call("genomes.detect_prefixes", registry=DOC)
        r = split()  # the app sends no id_column: sclab's "auto"
        p = r["entry"]["params"]
        assert (p["id_column"], p["n_id_fallback"], p["name_source"]) == ("gene_ids", 2, None)
        if any(x["prefix"] for x in preview["rows"]):  # the line under the table, before the run
            assert (preview["name_column"], preview["id_column"]) == ("gene_name", "gene_ids")
        assert p["added"] == ["gene_id", "gene_genome", "gene_name"]
        assert var_text("gene_id") == ["SYN0", "SYN1", *HOST[2:], *PARA, *EXTRAS]
        assert var_text("gene_name") == [f"SYN{i}" for i in range(20)] + [f"SYN{i}" for i in range(8)] + EXTRAS
        history = r["summary"]["history"]
        # the recorded column replays
        open_symbols(path)
        again = call("session.replay", entries=history)["history"][-1]["params"]
        assert (again["id_column"], again["n_id_fallback"]) == ("gene_ids", 2)
        # an entry recorded before id_column replays on var_names, as it ran
        open_symbols(path)
        ran = split(id_column=None)["summary"]["history"]
        old = [{**e, "params": {k: v for k, v in e["params"].items()
                                if k not in ("id_column", "n_id_fallback", "name_source")}} for e in ran]
        open_symbols(path)
        again = call("session.replay", entries=old)["history"][-1]["params"]
        assert (again["id_column"], again["n_id_fallback"]) == (None, 0)
        assert var_text("gene_id")[2:4] == ["SYN2", "SYN3"]
    finally:
        rpc.S.__init__()


@dev122
def test_name_source(tmp_path):
    """IDs as var_names, prefixed names in gene_symbols: gene_name from them, the column kept."""
    path = write(tmp_path / "ids.h5ad", NAMES, {"gene_symbols": SYMBOL_NAMES})
    open_file(path)
    try:
        preview = call("genomes.detect_prefixes", registry=DOC)
        assert (preview["name_column"], preview["id_column"], preview["n_id_fallback"]) == ("gene_name", None, 0)
        p = split()["entry"]["params"]
        assert (p["id_column"], p["name_source"]) == (None, "gene_symbols")
        assert var_text("gene_name")[:3] == ["SYN0", "SYN1", "SYN2"]
        assert var_text("gene_symbols") == SYMBOL_NAMES
    finally:
        rpc.S.__init__()
