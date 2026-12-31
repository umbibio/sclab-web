"""var.labels' gene ID fields (specs gene-aliases.md §4): after sclab's Attach gene info with an alias table, per gene
the status (same, renamed, ambiguous, unknown; none outside a run's genes), a renamed gene's current id, an ambiguous
gene's candidates (var gene_id_targets) and the release its gene info came from (History; a genome run's genes by var
gene_genome);
and the Genes table's status filter (var.table, Export table). Synthetic data, made-up IDs (SYN_0001...)."""

from __future__ import annotations

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import gene_info, rpc

GENES = [f"SYN_{i:04d}" for i in range(1, 9)]


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


@pytest.fixture()
def opened(tmp_path):
    rng = np.random.default_rng(0)
    c = rng.poisson(1.0, (20, len(GENES))).astype(np.float32)
    var = pd.DataFrame(index=GENES)
    var["half"] = [True] * 4 + [False] * 4
    a = ad.AnnData(sp.csr_matrix(c), obs=pd.DataFrame(index=[f"c{i}" for i in range(20)]), var=var)
    a.layers["counts"] = sp.csr_matrix(c)
    a.write_h5ad(tmp_path / "syn.h5ad")
    # the current release: SYN_0001, SYN_0002 and SYN_0008 kept their ids; SYN_0003 is SYN_0103 now, SYN_0007 is
    # SYN_0107 (no description), SYN_0004 split into SYN_0104 and SYN_0105; SYN_0005 and SYN_0006 are gone
    genes = pd.DataFrame(
        {
            "gene_id": ["SYN_0001", "SYN_0002", "SYN_0103", "SYN_0104", "SYN_0105", "SYN_0107", "SYN_0008"],
            "symbol": ["AAA1", "BBB1", "CCC1", "DDD1", "DDD2", "GGG1", "HHH1"],
            "description": ["alpha protein", "beta protein", "gamma protein", "delta 1", "delta 2", None, "eta protein"],
        }
    )
    genes.to_csv(tmp_path / "PlasmoDB-72_Psynthetic.genes.tsv", sep="\t", index=False)
    # a long alias table: the symbols name every current gene (a plain gene table's ids don't count as current)
    rows = [(s, g, "symbol") for g, s in zip(genes["gene_id"], genes["symbol"])]
    rows += [("SYN_0003", "SYN_0103", "old_id"), ("SYN_0004", "SYN_0104", "old_id"), ("SYN_0004", "SYN_0105", "old_id"),
             ("SYN_0007", "SYN_0107", "old_id")]
    pd.DataFrame(rows, columns=["alias", "gene_id", "kind"]).to_csv(tmp_path / "PlasmoDB-72_Psynthetic.aliases.tsv", sep="\t", index=False)
    call("dataset.open", path=str(tmp_path / "syn.h5ad"), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"}, analyze="X")
    yield tmp_path
    rpc.S.__init__()


def run(d, **kw):
    params = {
        "path": str(d / "PlasmoDB-72_Psynthetic.genes.tsv"),
        "aliases": str(d / "PlasmoDB-72_Psynthetic.aliases.tsv"),
        "id_column": "gene_id",
        "columns": ["symbol", "description"],
        "on_conflict": "replace",
        **kw,
    }
    return call("step.run", step=gene_info.STEP, params=params)


def labels():
    return call("var.labels", names="symbol", descs="description", alt=None)


def test_no_status_no_fields(opened):
    r = labels()
    assert r["id_status"] is None and r["id_current"] is None and r["id_targets"] is None and r["id_release"] is None


def test_status_current_targets_release(opened):
    run(opened)
    var = rpc.S.adata.var
    assert {"gene_id_current", "gene_id_status"} <= set(var.columns)
    r = labels()
    assert r["id_status"] == ["same", "same", "renamed", "ambiguous", "unknown", "unknown", "renamed", "same"]
    assert r["id_current"] == [None, None, "SYN_0103", None, None, None, "SYN_0107", None]
    assert r["id_targets"] == [None, None, None, ["SYN_0104", "SYN_0105"], None, None, None, None]
    rel = r["id_release"]
    assert rel["values"] == ["PlasmoDB 72"] and rel["codes"] == [0] * len(GENES)
    # sclab's description notes, shown unchanged (SYN_0107 has no description: "now SYN_0107"; sclab dev113 writes
    # "nan · now SYN_0107" for a missing value read from a TSV)
    d = r["descriptions"]
    desc = [d["values"][k] if k >= 0 else None for k in d["codes"]]
    assert desc[2] == "gamma protein · now SYN_0103" and desc[6].endswith("now SYN_0107") and desc[3] == "now one of SYN_0104, SYN_0105"
    assert r["names"][3] is None  # an ambiguous gene gets no name


def test_targets_from_gene_id_targets(opened):
    """The candidates come from var["gene_id_targets"], not from a description (here a Keep both description_2)."""
    rpc.S.adata.var["description"] = ["mine"] * len(GENES)  # exists: Keep both writes description_2
    run(opened, on_conflict="keep_both")
    var = rpc.S.adata.var
    assert "description_2" in var.columns and var["gene_id_targets"].iloc[3] == "SYN_0104;SYN_0105"
    r = call("var.labels", names=None, descs="description", alt=None)
    assert r["id_targets"][3] == ["SYN_0104", "SYN_0105"]
    # no description note at all: still the column's candidates
    del rpc.S.adata.var["description_2"]
    assert labels()["id_targets"][3] == ["SYN_0104", "SYN_0105"]
    # no gene_id_targets column: none recorded
    del rpc.S.adata.var["gene_id_targets"]
    assert labels()["id_targets"] == [None] * len(GENES)


def test_release_per_genome(opened):
    """A genome run (sclab dev114) sets the release of the genes var["gene_genome"] tags with its genome; an earlier
    run on all genes keeps the others."""
    run(opened)  # all genes, PlasmoDB 72
    (opened / "ToxoDB-68_Psynthetic.genes.tsv").write_bytes((opened / "PlasmoDB-72_Psynthetic.genes.tsv").read_bytes())
    var = rpc.S.adata.var
    # another genome already holds SYN_0001 and SYN_0002 (its own run, of the same release): this genome's run skips
    # them as conflicts. Set by hand, gene_genome would read as the file's (sclab dev117: it then selects the genes)
    pd.DataFrame({"gene_id": GENES[:2], "symbol": ["AAA1", "BBB1"]}).to_csv(
        opened / "PlasmoDB-72_Other.genes.tsv", sep="\t", index=False)
    run(opened, path=str(opened / "PlasmoDB-72_Other.genes.tsv"), aliases="", genome="Other", columns=["symbol"])
    run(opened, path=str(opened / "ToxoDB-68_Psynthetic.genes.tsv"), genome="Psynthetic")
    var = rpc.S.adata.var
    tags = var["gene_genome"].astype(object).tolist()
    assert tags[:2] == ["Other", "Other"] and tags[2] == "Psynthetic"
    rel = labels()["id_release"]
    got = [rel["values"][k] if k >= 0 else None for k in rel["codes"]]
    want = ["ToxoDB 68" if t == "Psynthetic" else "PlasmoDB 72" for t in tags]
    assert got == want and "ToxoDB 68" in got and got[:2] == ["PlasmoDB 72", "PlasmoDB 72"]


def test_release_per_run_genes(opened):
    """Each run sets the release of its own genes (a true/false var column), later runs over earlier ones."""
    run(opened)
    (opened / "ToxoDB-68_Psynthetic.genes.tsv").write_bytes((opened / "PlasmoDB-72_Psynthetic.genes.tsv").read_bytes())
    run(opened, path=str(opened / "ToxoDB-68_Psynthetic.genes.tsv"), genes="half")
    rel = labels()["id_release"]
    assert [rel["values"][k] for k in rel["codes"]] == ["ToxoDB 68"] * 4 + ["PlasmoDB 72"] * 4


def test_genes_table_status_filter(opened):
    run(opened)
    t = call("var.table", status="renamed", limit=50)
    assert [r[0] for r in t["rows"]] == ["SYN_0003", "SYN_0007"] and t["total"] == 2
    assert call("var.table", status="unknown")["total"] == 2
    assert call("var.table", status="ambiguous", query="SYN_0003")["total"] == 0
    # Search rows matches the two columns
    hit = call("var.table", query="syn_0103")
    assert [r[0] for r in hit["rows"]] == ["SYN_0003"]
    assert call("table.export_info", table="var", query=None, scope=None, status="unknown")["shown"] == 2
    csv = call("table.export_csv", table="var", rows="shown", query=None, sort=None, desc=False, scope=None,
               samples=None, columns=["gene_id_current", "gene_id_status"], status="renamed")
    assert csv["rows"] == 2 and csv["text"].splitlines()[1:] == ["SYN_0003,SYN_0103,renamed", "SYN_0007,SYN_0107,renamed"]


def test_no_status_column_filters_all_out(opened):
    assert call("var.table", status="renamed")["total"] == 0

