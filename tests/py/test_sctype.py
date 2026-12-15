"""scType (sclab dev67's step "sctype") in the app: the panel's words and lines (rpc._adapt_sctype), the run's toast,
History's fingerprint and the outputs. Synthetic data and synthetic marker files only (long CSV, ambiguous CSV, GMT,
lowercase symbols)."""

from __future__ import annotations

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 300, 60
TYPES = {f"T{t}": [f"Gene{t * 10 + i:03d}" for i in range(6)] for t in range(3)}


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


@pytest.fixture()
def opened(tmp_path):
    rng = np.random.default_rng(0)
    group = np.repeat(np.arange(3), N // 3)
    c = rng.poisson(0.5, (N, G)).astype(np.float32)
    for t, genes in enumerate(TYPES.values()):  # each group expresses its markers
        idx = [int(g[4:]) for g in genes]
        c[np.ix_(group == t, idx)] += rng.poisson(6, ((group == t).sum(), len(idx)))
    log = np.log1p(c / c.sum(1, keepdims=True) * 1e4).astype(np.float32)
    a = ad.AnnData(sp.csr_matrix(log), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"Gene{i:03d}" for i in range(G)]))
    a.layers["counts"] = sp.csr_matrix(c)
    a.obs["leiden"] = pd.Categorical([str(g) for g in group])
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    call("dataset.open", path=str(path), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"}, analyze="X")
    d = tmp_path / "markers"
    d.mkdir()
    rows = [f"{g},{t},{1 - i * 0.1:.1f}" for t, gs in TYPES.items() for i, g in enumerate(gs)]
    (d / "long.csv").write_text("gene,cell_type,weight\n" + "\n".join(rows) + "\nNotAGene,T0,0.5\n")
    (d / "ambig.csv").write_text("symbol,gene,cell_type\n" + "\n".join(f"{g},{g},{t}" for t, gs in TYPES.items() for g in gs) + "\n")
    (d / "sets.gmt").write_text("".join(f"{t}\tsynthetic\t" + "\t".join(gs) + "\n" for t, gs in TYPES.items()))
    (d / "lower.csv").write_text("gene,cell_type\n" + "\n".join(f"{g.lower()},{t}" for t, gs in TYPES.items() for g in gs) + "\n")
    (d / "bad.csv").write_text("a,b\n1,2\n")
    yield d
    rpc.S.__init__()


def panel(d, file, **params):
    base = {"markers_path": str(d / file), "markers_format": "auto", "cluster_key": "leiden", "match_case": False,
            "key_added": "sctype", "tissue": None, "gene_col": None, "celltype_col": None, "weight_col": None}
    return call("step.panel_state", step="sctype", params={**base, **params})


def test_panel_words_and_lines(opened):
    st = panel(opened, "long.csv")
    p = st["params"]
    assert st["reason"] is None
    assert [p[k]["label"] for k in ("markers_path", "markers_format", "cluster_key", "threshold", "key_added")] == [
        "Markers", "Format", "Cluster column", "Score threshold", "Result column"]
    assert p["penalize_non_specific"]["label"] == "Penalize markers shared across cell types"
    assert [lab for lab, _ in p["markers_format"]["options"]] == [
        "Detected · Long table", "Long table", "Positive/negative", "scType DB", "Gene sets"]
    assert st["sctype"]["summary"] == "Long table · 19 markers · 3 cell types"
    assert st["sctype"]["match"] == "18 of 19 marker genes found" and not st["sctype"]["match_low"]
    assert not p["gene_col"]["visible"]  # sclab tells the columns: no selects
    assert p["cluster_key"]["options"] == [["leiden", "leiden"]] and st["sctype"]["default_cluster"] == "leiden"
    assert [v for _, v in p["layer"]["options"]] == ["X"]  # not the raw counts


def test_panel_columns_gmt_case(opened):
    st = panel(opened, "ambig.csv")
    assert st["reason"] == "Choose the gene and cell type columns" and st["params"]["gene_col"]["visible"]
    assert st["params"]["gene_col"]["options"][0] == ["Detected", None]
    assert panel(opened, "ambig.csv", gene_col="gene", celltype_col="cell_type")["reason"] is None
    st = panel(opened, "sets.gmt")
    assert st["sctype"]["summary"] == "Gene sets · 3 sets" and st["sctype"]["match"] == "18 of 18 marker genes found"
    assert panel(opened, "lower.csv")["sctype"]["match"] == "18 of 18 marker genes found"  # case ignored by default
    st = panel(opened, "lower.csv", match_case=True)
    assert st["sctype"]["match"] == "Only 0 of 18 marker genes found · check symbols vs Ensembl IDs" and st["sctype"]["match_low"]
    assert st["reason"] == "No marker genes found · check symbols vs Ensembl IDs"
    st = panel(opened, "bad.csv", markers_format="sctype_db")
    assert st["reason"] == "Choose the format"
    assert st["sctype"]["unreadable"].startswith("Can't read as scType DB · no column(s) "), st["sctype"]


def test_panel_reasons(opened):
    assert call("step.panel_state", step="sctype", params={"markers_path": ""})["reason"] == "Choose a markers file"
    assert panel(opened, "nope.csv")["reason"] == "Can't find nope.csv · choose another file"
    assert panel(opened, "long.csv", key_added="")["reason"] == "Column name required"
    assert panel(opened, "long.csv", key_added="a b")["reason"] == "Use letters, numbers, _ or -"
    assert panel(opened, "long.csv", cluster_key=None)["reason"] == "Needs neighbors · run Neighbors"
    assert panel(opened, "long.csv", layer="counts")["reason"] == "Needs log-normalized data · run Preprocess"


def test_run_toast_history_outputs(opened):
    r = call("step.run", step="sctype", params={"markers_path": str(opened / "long.csv"), "markers_format": "auto",
                                                 "cluster_key": "leiden", "key_added": "sctype", "match_case": False})
    assert r["done"].startswith("Labeled ") and " cell types · " in r["done"] and r["done"].endswith(" Unknown")
    p = r["entry"]["params"]
    assert p["markers_file"] == "long.csv" and len(p["markers_sha256"]) == 64 and p["markers_format"] == "long"
    obs = rpc.S.adata.obs
    assert "sctype" in obs and "sctype_noNA" in obs
    assert set(obs["sctype_noNA"].astype(str)) == {"T0", "T1", "T2"}
    assert panel(opened, "long.csv")["sctype"]["overwrites"] == "Overwrites sctype"
    code = call("session.code")["code"]
    assert "read_markers" in code and "match_case=False" in code
