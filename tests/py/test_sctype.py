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
    # sclab dev121 (Match on): the run that would find none says so as every gene list step does
    assert st["reason"] == ("0 of 18 genes found · try another Match on column" if "gene_key" in st["params"]
                            else "No marker genes found · check symbols vs Ensembl IDs")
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


def test_needs_lognorm_without_raw_counts(opened):
    # no layer has the Raw counts role: Preprocess can't make log-normalized data, Layer roles can
    h5ad = opened.parent / "syn.h5ad"
    call("dataset.open", path=str(h5ad), name="syn.h5ad", roles={"X": "lognorm"}, analyze="X")
    assert panel(opened, "long.csv", layer="counts")["reason"] == "Needs log-normalized data · see Layer roles"
    assert panel(opened, "long.csv", layer="X")["reason"] is None


def test_weight_column_none(opened):
    """sclab dev69: weight_col=False is "None" (no weights); it survives the panel, the run, History and the code."""
    p = panel(opened, "long.csv")["params"]["weight_col"]
    assert p["visible"] and p["value"] is None  # the picker is there for a table, to choose None
    assert p["options"][:2] == [["Detected", None], ["None", False]]
    off = panel(opened, "long.csv", weight_col=False)
    assert off["params"]["weight_col"]["value"] is False and off["params"]["weight_col"]["visible"]
    assert off["reason"] is None and off["sctype"]["summary"] == "Long table · 19 markers · 3 cell types"
    # a column literally named None shadows sclab's label: told apart, and the choice is that column
    (opened / "none.csv").write_text("gene,cell_type,None\n" + "\n".join(f"{g},{t},1" for t, gs in TYPES.items() for g in gs) + "\n")
    named = panel(opened, "none.csv", weight_col="None")
    assert [lab for lab, v in named["params"]["weight_col"]["options"] if v == "None"] == ["None (column)"]
    assert named["params"]["weight_col"]["value"] == "None" and named["reason"] is None
    assert all(v is not False for _, v in named["params"]["weight_col"]["options"])
    # a run without weights: History records False (not null, not ""), the code passes weight_col=False
    r = call("step.run", step="sctype", params={"markers_path": str(opened / "long.csv"), "cluster_key": "leiden",
                                                 "key_added": "nw", "weight_col": False, "match_case": False})
    assert r["entry"]["params"]["weight_col"] is False
    assert "weight_col=False" in call("session.code")["code"]
    # gene and cell type columns can't be off: sclab refuses (the app never offers it)
    assert panel(opened, "long.csv", gene_col=False)["reason"]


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


def test_results_table(opened):
    call("step.run", step="sctype", params={"markers_path": str(opened / "long.csv"), "cluster_key": "leiden",
                                             "key_added": "sctype", "save_scores": True, "match_case": False})
    obs = rpc.S.adata.obs
    labels = obs["sctype"].astype(object).copy()
    labels.iloc[:7] = None  # 7 cells below the threshold: Unknown
    obs["sctype"] = pd.Categorical(labels)
    res = [r for r in call("results.list") if r["kind"] == "sctype"]
    assert len(res) == 1
    r = res[0]
    assert (r["key"], r["name"], r["history_id"], r["n_rows"]) == ("sctype", "scType · sctype", 0, 4)
    assert [c["name"] for c in r["columns"]] == ["cell_type", "cells", "median_score"]
    assert r["columns"][0]["kind"] == "category" and r["params"]["cluster_key"] == "leiden"
    t = call("result.table", key="sctype", group="")
    assert t["columns"] == ["cell_type", "cells", "median_score"] and t["total"] == 4
    names, cells = [x[0] for x in t["rows"]], [x[1] for x in t["rows"]]
    assert names[-1] == "Unknown" and cells[-1] == 7 and sum(cells) == N
    assert cells[:-1] == sorted(cells[:-1], reverse=True)  # by cells, Unknown last
    want = obs["sctype_score"][obs["sctype"].astype(str) == names[0]].median()
    assert t["rows"][0][2] == pytest.approx(want)
    up = call("result.table", key="sctype", group="", sort="cells", desc=False)
    assert [x[0] for x in up["rows"]][-1] == "Unknown"  # also when sorted
    q = call("result.table", key="sctype", group="", query="t1")
    assert [x[0] for x in q["rows"]] == ["T1"]
    # without saved scores: no Median score
    call("step.run", step="sctype", params={"markers_path": str(opened / "long.csv"), "cluster_key": "leiden",
                                             "key_added": "sct2", "save_scores": False, "match_case": False})
    r2 = next(r for r in call("results.list") if r["key"] == "sct2")
    assert [c["name"] for c in r2["columns"]] == ["cell_type", "cells"] and r2["history_id"] == 1
    t2 = call("result.table", key="sct2", group="")  # the column is absent from the table too, not empty
    assert t2["columns"] == ["cell_type", "cells"] and all(len(x) == 2 for x in t2["rows"]) and t2["total"] == 3
    assert call("result.table", key="sct2", group="", sort="median_score")["columns"] == ["cell_type", "cells"]
