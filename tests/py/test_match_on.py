"""The "Match on" param (``gene_key``, sclab dev121; docs/contracts/enrichment.md) on the rpc path: the panel's options,
counts and what Auto resolves to, the column recorded, replay (also of an entry from before it) and the zero-match
message, for Gene Set Scores, Enrichment, scType and PCA enrichment. Synthetic data, made-up IDs and symbols."""

from __future__ import annotations

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import sclab
import scipy.sparse as sp
from packaging.version import Version

from sclab_web import rpc

pytestmark = pytest.mark.skipif(Version(sclab.__version__) < Version("0.5.0.dev122"), reason="needs sclab >= 0.5.0.dev122")

N = 24
IDS = [f"ENSG9{i:010d}" for i in range(N)]
SYMBOLS = [f"SYN{i}" for i in range(N)]
SOURCE = {"kind": "custom"}
# five symbols the data has and one it lacks
LIST = [*SYMBOLS[:5], "NOPE1"]
NOWHERE = ["NOPE1", "NOPE2"]


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


def syn_set(i, genes, kind="enrichment"):
    return {"id": f"gene_set:{i}", "name": i, "kind": kind, "component": None, "genes": genes, "source": SOURCE}


def collection(genes):
    return {"id": "collection:syn", "name": "Syn sets", "component": None, "source": SOURCE,
            "sets": [syn_set("a", genes), syn_set("b", SYMBOLS[6:12])]}


def open_data(path):
    return call("dataset.open", path=str(path), name=path.name, roles={"X": "lognorm", "counts": "counts"}, analyze="X")


@pytest.fixture()
def data(tmp_path):
    x = np.random.default_rng(0).poisson(1.0, (16, N)).astype(np.float32)
    a = ad.AnnData(sp.csr_matrix(np.log1p(x)), obs=pd.DataFrame(index=[f"c{i}" for i in range(16)]),
                   var=pd.DataFrame({"symbol": SYMBOLS}, index=IDS))
    a.layers["counts"] = sp.csr_matrix(x)
    path = tmp_path / "symbols.h5ad"
    a.write_h5ad(path)
    open_data(path)
    yield path
    rpc.S.__init__()


def panel(step, **kw):
    return call("step.panel_state", step=step, **kw)


def run(step, params):
    r = call("step.run", step=step, params=params)
    assert r["entry"]["status"] == "success", r["entry"]
    return r


def replay(path, history):
    open_data(path)
    return call("session.replay", entries=history)


def counts(state):
    return dict(map(tuple, state["match_on"]["counts"]))


def check_options(state, total, auto, held=False):
    """The options are the var_names and the text columns, each with its count; Auto's column and whether one is held."""
    assert [v for _, v in state["params"]["gene_key"]["options"]] == [None, "symbol"]
    m = state["match_on"]
    assert (m["total"], m["auto"], m["set"]) == (total, auto, held)


def test_gene_set_scores(data):
    sets = [syn_set("Syn", LIST, kind="qc")]
    empty = panel("gene_set_scores")
    assert empty["match_on"]["total"] == 0 and empty["match_on"]["auto"] is None
    state = panel("gene_set_scores", params={"sets": sets})
    check_options(state, 6, "symbol")
    assert counts(state) == {None: 0, "symbol": 5} and state["params"]["gene_key"]["value"] == "symbol"
    # a column chosen: held, Auto still says what it resolves to; unset: the default again
    state = panel("gene_set_scores", params={"sets": sets, "gene_key": None})
    check_options(state, 6, "symbol", held=True)
    assert state["params"]["gene_key"]["value"] is None
    check_options(panel("gene_set_scores", params={"sets": sets}, unset=["gene_key"]), 6, "symbol")

    state = panel("gene_set_scores", params={"sets": sets, "gene_key": None})  # Run is off, saying why
    assert state["reason"] == state["no_match"] == "0 of 6 genes found · try another Match on column"
    with pytest.raises(ValueError, match="^0 of 6 genes found · try another Match on column$"):
        call("step.run", step="gene_set_scores", params={"sets": sets, "gene_key": None})
    assert not rpc.S.adata.obs.columns.str.startswith("pct_counts_").any()
    call("step.panel_state", step="gene_set_scores", unset=["gene_key"])
    with pytest.raises(ValueError, match="^0 of 2 genes found · try another Match on column$"):
        call("step.run", step="gene_set_scores", params={"sets": [syn_set("Syn", NOWHERE, kind="qc")]})
    r = run("gene_set_scores", {"sets": sets})
    assert [r["entry"]["params"][k] for k in ("gene_key", "n_listed", "n_matched")] == ["symbol", 6, 5]
    assert check_options(panel("gene_set_scores"), 6, "symbol") is None  # a run with Auto holds nothing

    history = r["summary"]["history"]
    replayed = replay(data, history)
    assert replayed["history"][-1]["params"]["gene_key"] == "symbol"
    state = panel("gene_set_scores")
    assert state["match_on"]["set"] and state["params"]["gene_key"]["value"] == "symbol"

    # an entry from before gene_key: the var_names, shown so
    old = [{**e, "params": {k: v for k, v in e["params"].items() if k not in ("gene_key", "n_listed", "n_matched")}}
           for e in history]
    old[-1]["params"]["sets"] = [syn_set("Syn", IDS[:4], kind="qc")]
    replayed = replay(data, old)
    assert replayed["history"][-1]["params"]["gene_key"] is None
    assert replayed["history"][-1]["params"]["n_matched"] == 4
    state = panel("gene_set_scores")
    assert state["match_on"]["set"] and state["params"]["gene_key"]["value"] is None
    # sent again whole, what ran is not run again (its counts are the dataset's)
    again = call("session.replay", entries=old)
    assert len(again["history"]) == len(replayed["history"])


def test_enrichment(data):
    params = {"collections": [collection(SYMBOLS[:6])], "gene_lists": {"mine": LIST}, "min_size": 1}
    state = panel("enrichment", params=params)
    check_options(state, 13, "symbol")  # the collection's sets and the list, each gene once
    assert counts(state) == {None: 0, "symbol": 12}
    state = panel("enrichment", params={**params, "gene_key": None})
    assert state["reason"] == state["no_match"] == "0 of 13 genes found · try another Match on column"
    with pytest.raises(ValueError, match="^0 of 13 genes found · try another Match on column$"):
        call("step.run", step="enrichment", params={**params, "gene_key": None})
    call("step.panel_state", step="enrichment", unset=["gene_key"])
    r = run("enrichment", params)
    assert r["entry"]["params"]["gene_key"] == "symbol"
    replayed = replay(data, r["summary"]["history"])
    assert replayed["history"][-1]["params"]["gene_key"] == "symbol"
    assert panel("enrichment")["match_on"]["set"]


def test_sctype(data, tmp_path):
    markers = tmp_path / "markers.csv"
    markers.write_text("gene,cell_type\n" + "".join(f"{g},T\n" for g in LIST))
    params = {"markers_path": str(markers), "markers_format": "auto", "cluster_key": None, "match_case": False,
              "key_added": "sctype", "tissue": None, "gene_col": None, "celltype_col": None, "weight_col": None}
    state = panel("sctype", params=params)
    check_options(state, 6, "symbol")
    assert counts(state) == {None: 0, "symbol": 5}
    assert state["sctype"]["match"] == "5 of 6 marker genes found · matched on symbol"
    state = panel("sctype", params={**params, "gene_key": None})
    assert state["reason"] == "0 of 6 genes found · try another Match on column"
    assert state["sctype"]["match"] == "Only 0 of 6 marker genes found"
    with pytest.raises(ValueError, match="^0 of 6 genes found · try another Match on column$"):
        call("step.run", step="sctype", params={**params, "gene_key": None})
    markers.write_text("gene,cell_type\nNOPE1,T\nNOPE2,T\n")
    state = panel("sctype", params={**params, "gene_key": "symbol"})
    assert state["reason"] == "0 of 2 genes found · matched on symbol · try another Match on column"

    # "Match case" on: that advice first, with what it would find when it is off
    markers.write_text("gene,cell_type\n" + "".join(f"{g.lower()},T\n" for g in LIST))
    case = {**params, "gene_key": "symbol", "match_case": True}
    none = "0 of 6 genes found · matched on symbol · 5 found with Match case off"
    assert panel("sctype", params=case)["reason"] == none
    with pytest.raises(ValueError, match=f"^{none}$"):
        call("step.run", step="sctype", params=case)
    markers.write_text("gene,cell_type\nnope1,T\n")  # none either way: no count
    assert panel("sctype", params=case)["reason"] == "0 of 1 genes found · matched on symbol · try Match case off"


def test_one_column_has_no_advice(tmp_path):
    """No var column to choose instead: the message ends with what was found."""
    a = ad.AnnData(sp.csr_matrix(np.ones((4, 3), np.float32)), obs=pd.DataFrame(index=[f"c{i}" for i in range(4)]),
                   var=pd.DataFrame(index=SYMBOLS[:3]))
    a.layers["counts"] = a.X.copy()
    path = tmp_path / "bare.h5ad"
    a.write_h5ad(path)
    open_data(path)
    sets = [syn_set("Syn", NOWHERE, kind="qc")]
    assert panel("gene_set_scores", params={"sets": sets})["reason"] == "0 of 2 genes found"
    with pytest.raises(ValueError, match="^0 of 2 genes found$"):
        call("step.run", step="gene_set_scores", params={"sets": sets})
    rpc.S.__init__()


def two_genomes(human_prefix="SYN", other_prefix="TG_"):
    """A reference of two genomes told apart by ID prefixes, and the registry it is in."""
    def genome(i, prefix):
        return {"id": f"genome:{i}", "name": i, "organism": "organism:Tg", "id_patterns": [{"prefix": prefix}]}

    ref = {"id": "reference:two", "name": "Two", "extras": [],
           "components": [{"genome": "genome:H", "annotation": None}, {"genome": "genome:T", "annotation": None}]}
    doc = {"version": 2, "organisms": [{"id": "organism:Tg", "name": "Toxoplasma lab", "taxon_id": "5811"}], "strains": [],
           "genomes": [genome("H", human_prefix), genome("T", other_prefix)], "annotations": [], "references": [ref],
           "deleted": {}}
    return {"reference": "reference:two", "registry": doc}


def genome_set(i, genome, genes):
    return {**syn_set(i, genes, kind="qc"), "component": f"genome:{genome}"}


def obs_scores():
    return [c for c in rpc.S.adata.obs.columns if c.startswith("pct_counts_")]


@pytest.mark.skipif(Version(sclab.__version__) < Version("0.5.0.dev126"), reason="needs sclab >= 0.5.0.dev126")
def test_score_each_genome_skips_a_genome(tmp_path):
    a = ad.AnnData(sp.csr_matrix(np.random.default_rng(0).poisson(2.0, (8, 6)).astype(np.float32)),
                   obs=pd.DataFrame(index=[f"c{i}" for i in range(8)]), var=pd.DataFrame(index=SYMBOLS[:6]))
    a.layers["counts"] = a.X.copy()
    path = tmp_path / "one.h5ad"
    a.write_h5ad(path)
    open_data(path)
    params = {"sets": [genome_set("h", "H", SYMBOLS[:2]), genome_set("t", "T", ["TG1", "TG2"])], **two_genomes()}
    state = panel("gene_set_scores", params=params)
    assert state["genome_skips"] == [{"genome": "genome:T", "total": 2, "sets": ["gene_set:t"], "column": True}]
    assert not state["reason"] and "no_match" not in state and not state["genome_no_tables"]
    r = run("gene_set_scores", params)
    assert r["done"] == "Gene sets · 2 columns added · 1 genome skipped"
    assert obs_scores() == list(r["summary"]["gene_set_columns"]) == ["pct_counts_gene_set_h", "pct_counts_genome_H"]
    assert len(r["entry"]["params"]["columns"]) == 2
    assert r["entry"]["params"]["skipped"] == [{"genome": "genome:T", "set": "gene_set:t"},
                                               {"genome": "genome:T", "set": None}]
    history = r["summary"]["history"]
    open_data(path)
    replayed = call("session.replay", entries=history)
    assert obs_scores() == list(replayed["gene_set_columns"]) == ["pct_counts_gene_set_h", "pct_counts_genome_H"]

    # an entry from before the skipping (no "skipped", sclab's four columns) replays without the empty ones
    old = {**history[-1], "params": {k: v for k, v in history[-1]["params"].items() if k != "skipped"}}
    open_data(path)
    replayed = call("session.replay", entries=[*history[:-1], old])
    assert obs_scores() == ["pct_counts_gene_set_h", "pct_counts_genome_H"]
    # what already ran differs from the host's record only in what depends on the data: not run twice
    n = len(rpc.summary()["history"])
    call("session.replay", entries=[*history[:-1], old])
    assert len(rpc.summary()["history"]) == n

    # a column of obs that no run wrote stays as it is
    open_data(path)
    rpc.S.adata.obs["pct_counts_genome_T"] = 7.0
    r = run("gene_set_scores", params)
    assert (rpc.S.adata.obs["pct_counts_genome_T"] == 7.0).all()
    assert r["done"] == "Gene sets · 2 columns added · 1 genome skipped"

    # a set of one genome whose genes are all the other's is skipped; the genome's other set is written
    open_data(path)
    two = {"sets": [genome_set("h", "H", SYMBOLS[:1]), genome_set("x", "H", SYMBOLS[4:6]),
                    genome_set("t", "T", SYMBOLS[4:6])], **two_genomes(),
           "gene_tables": {"genome:H": SYMBOLS[:1], "genome:T": SYMBOLS[1:6]}}
    state = panel("gene_set_scores", params=two)
    assert state["genome_skips"] == [{"genome": "genome:H", "total": 2, "sets": ["gene_set:x"], "column": False,
                                      "partial": True}]
    r = run("gene_set_scores", two)
    assert r["entry"]["params"]["skipped"] == [{"genome": "genome:H", "set": "gene_set:x"}]
    assert r["done"].endswith(" · 1 set skipped") and "pct_counts_gene_set_x" not in obs_scores()

    # the genome has genes but its sets none: the sets are left out, its own column stays
    open_data(path)
    other = {"sets": [genome_set("h", "H", ["NOPE1"]), genome_set("t", "T", SYMBOLS[4:6])],
             **two_genomes("SYN", "SYN5")}
    state = panel("gene_set_scores", params=other)
    # the other genome has no gene (the first pattern takes them): its "%" is skipped, its set, which matches, is not
    assert state["genome_skips"] == [{"genome": "genome:H", "total": 1, "sets": ["gene_set:h"], "column": False},
                                     {"genome": "genome:T", "total": None, "sets": [], "column": True,
                                      "partial": True}]
    assert not state["reason"]

    # nothing in any genome: Run is off
    nowhere = {"sets": [genome_set("t", "T", ["TG1", "TG2"])], **two_genomes("HUM_", "TG_")}
    state = panel("gene_set_scores", params=nowhere)
    assert state["reason"] == state["no_match"] == "0 of 2 genes found"
    with pytest.raises(ValueError, match="^0 of 2 genes found$"):
        call("step.run", step="gene_set_scores", params=nowhere)
    bare = {"sets": None, **two_genomes("HUM_", "TG_")}
    state = panel("gene_set_scores", params=bare)
    assert state["reason"] == "No genes found in any genome · check the gene IDs or the reference"
    assert state["genome_no_tables"]  # no gene table and no gene in either genome: no "%" column can be written
    assert not panel("gene_set_scores", params={**bare, "gene_tables": {"genome:H": ["x"]}})["genome_no_tables"]
    rpc.S.__init__()


def test_pc_enrichment(data):
    run("pca", {"n_comps": 4})
    params = {"collections": [collection(SYMBOLS[:6])], "n": 10}
    state = panel("pc_enrichment", params=params)
    check_options(state, 12, "symbol")
    with pytest.raises(ValueError, match="^0 of 12 genes found · try another Match on column$"):
        call("step.run", step="pc_enrichment", params={**params, "gene_key": None})
    call("step.panel_state", step="pc_enrichment", unset=["gene_key"])
    r = run("pc_enrichment", params)
    assert r["entry"]["params"]["gene_key"] == "symbol"
    assert 'key="symbol"' in call("session.code")["code"]
    rows = call("enrichment.view", key="pc_enrichment")["rows"]
    assert rows and any(row["genes"] for row in rows)
    history = r["summary"]["history"]
    replayed = replay(data, history)
    assert [e["status"] for e in replayed["history"]] == ["success"] * 2
    assert replayed["history"][-1]["params"]["gene_key"] == "symbol"
    state = panel("pc_enrichment", params=params)
    assert state["match_on"]["set"] and state["params"]["gene_key"]["value"] == "symbol"

    # an entry from before gene_key replays on the var_names
    old = [{**history[0]}, {**history[1], "params": {k: v for k, v in history[1]["params"].items() if k != "gene_key"}}]
    old[1]["params"]["collections"] = [collection(IDS[:6])]
    replayed = replay(data, old)
    assert replayed["history"][-1]["params"]["gene_key"] is None
    assert panel("pc_enrichment", params=params)["params"]["gene_key"]["value"] is None


def test_workflow_export_leaves_match_on_out(data):
    call("workflow.set", toml='name = "w"\n[[steps]]\nstep = "gene_set_scores"\n', keep=False)
    toml = call("workflow.export", name="mine", values={"gene_set_scores": {"gene_key": "symbol"}})["toml"]
    assert "gene_key" not in toml


def test_paste_and_tags_follow_match_on(data):
    """The pasted list's count and a gene tag's genes, on the column sent; not known yet: the one the list matches."""
    rpc.S.adata.var["mine"] = [True, True] + [False] * (N - 2)
    r = call("gene_sets.match", genes=LIST)
    assert (r["matched"], r["unmatched"], r["key"]) == (IDS[:5], ["NOPE1"], "symbol")
    r = call("gene_sets.match", genes=LIST, key=None)
    assert r["matched"] == [] and "key" not in r
    assert call("gene_sets.match", genes=LIST, key="symbol")["key"] == "symbol"
    assert call("genes.tagged", column="mine", key="symbol")["genes"] == SYMBOLS[:2]
    assert call("genes.tagged", column="mine", key=None)["genes"] == IDS[:2]
    assert call("genes.tagged", column="mine")["genes"] == IDS[:2]
