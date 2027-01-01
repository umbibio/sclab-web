"""The viewer tier's temporary analyses (viewer_temp.py): a DE of the selection vs rest and of a group, listed first by
results.list and read by result.table; a gene list score as a float32 buffer; nothing written to the dataset; a
lazily opened Zarr is loaded first. Synthetic data."""
from __future__ import annotations

import json
import warnings

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc


def call(rpc_name, **params):
    r = json.loads(rpc.dispatch_sync(rpc_name, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def fail(rpc_name, **params):
    r = json.loads(rpc.dispatch_sync(rpc_name, json.dumps(params)))
    assert not r["ok"]
    return r["error"]["message"]


@pytest.fixture(autouse=True)
def clean():
    call("dataset.close")
    yield
    call("dataset.close")


def _adata(n=120):
    rng = np.random.default_rng(0)
    x = rng.poisson(1.0, (n, 12)).astype(np.float32)
    x[:30, 0] += 6  # g0 marks the first group
    return ad.AnnData(X=sp.csr_matrix(np.log1p(x)),
                      obs=pd.DataFrame({"grp": pd.Categorical([f"g{i // 30}" for i in range(n)])}, index=[f"c{i}" for i in range(n)]),
                      var=pd.DataFrame(index=[f"v{i}" for i in range(12)]))


@pytest.fixture
def h5ad(tmp_path):
    p = str(tmp_path / "d.h5ad")
    _adata().write_h5ad(p)
    return p


def test_de_selection_vs_rest_listed_first_and_readable(h5ad):
    call("dataset.open", path=h5ad, name="d.h5ad")
    uns_before = set(rpc.S.adata.uns.keys())
    r = call("viewer.temp_de", name="DE · selection vs rest", indices=list(range(30)))
    assert r["key"].startswith("temporary:") and r["n_cells"] == 30
    (info,) = call("results.list")
    assert info["key"] == r["key"] and info["temporary"] is True and info["name"] == "DE · selection vs rest"
    assert info["groups"] == ["Selection_vs_rest"]
    t = call("result.table", key=r["key"], group="Selection_vs_rest", sort="logFC", desc=True)
    assert t["rows"][0][0] == "v0"
    # nothing written to the dataset
    assert set(rpc.S.adata.uns.keys()) == uns_before and "Selection" not in rpc.S.adata.obs.columns
    call("viewer.temp_discard", key=r["key"])
    assert call("results.list") == []


def test_de_group_vs_rest_and_all_groups(h5ad):
    call("dataset.open", path=h5ad, name="d.h5ad")
    one = call("viewer.temp_de", name="one", group_key="grp", condition_group="g0", method="t-test")
    every = call("viewer.temp_de", name="all", group_key="grp", condition_group=None)
    infos = {i["key"]: i for i in call("results.list")}
    assert infos[one["key"]]["groups"] == ["g0_vs_rest"]
    assert infos[every["key"]]["groups"] == [f"g{i}_vs_rest" for i in range(4)]
    assert "missing" in fail("viewer.temp_de", name="x", group_key="nope")


def test_score_buffer_and_missing_genes(h5ad):
    call("dataset.open", path=h5ad, name="d.h5ad")
    r = call("viewer.temp_score", genes=["v0", "v1", "CD3X"], name="Score 1")
    (name, values), = rpc.take_buffers()
    assert name == "values" and values.dtype == np.float32 and values.size == 120 == r["n"]
    assert r["found"] == ["v0", "v1"] and r["missing"] == ["CD3X"]
    assert values[:30].mean() > values[30:].mean()
    assert "score" not in rpc.S.adata.obs.columns
    assert "No genes found" in fail("viewer.temp_score", genes=["CD3X"], name="Score 2")


def test_lazy_zarr_is_loaded_first(tmp_path):
    p = str(tmp_path / "d.zarr")
    _adata().write_zarr(p)
    s = call("dataset.view", path=p, name="d.zarr", format="zarr")
    assert s["lazy"] is True
    r = call("viewer.temp_de", name="sel", indices=list(range(30)))
    assert r["n_cells"] == 30 and call("dataset.summary")["lazy"] is False


@pytest.mark.parametrize("stored", ["csc_matrix layer", "csc copy"])
def test_no_x_store_reads_and_analyzes_a_layer_by_its_own_layout(tmp_path, stored):
    """A URL store with no X and no roles (nothing to analyze yet): a layer held by gene draws as it is; the default and
    X still ask for roles; an analysis loads the store with the layer it reads."""
    a = _adata()
    lognorm = a.X.tocsc()
    a.layers["lognorm"] = lognorm if stored == "csc_matrix layer" else a.X.tocsr()
    a.layers["rows"] = a.X.tocsr()  # by cell only: not read while view only
    a.obs["depth"] = np.arange(a.n_obs, dtype=float)
    a.X = None
    p = str(tmp_path / "nox.zarr")
    a.write_zarr(p)
    if stored == "csc copy":
        import zarr
        from anndata.io import write_elem

        write_elem(zarr.open_group(p, use_consolidated=False)["layers/lognorm"], "csc", lognorm)
        zarr.consolidate_metadata(p)
    call("dataset.view", path=p, name="nox.zarr", format="zarr", analyze=None)
    assert call("dataset.summary")["roles_pending"] is True
    assert call("plot.color", gene="v0", layer="lognorm")["layer"] == "lognorm"
    strips = call("genes.by_group", gene="v0", groupby="grp", layer="lognorm", n_points=20)
    assert strips["state"] == "ok" and strips["layer"] == "lognorm" and strips["groups"][0]["n"] == 30
    assert strips["groups"][0]["mean"] == pytest.approx(float(lognorm[:30, 0].toarray().mean()), rel=1e-5)
    assert call("genes.trend", gene="v0", x_key="depth", layer="lognorm")["state"] == "ok"
    for unread in ({}, {"layer": "X"}, {"layer": "rows"}):
        assert fail("plot.color", gene="v0", **unread) == "Set layer roles first"
    assert call("viewer.temp_score", name="s", genes=["v0", "v1"], layer="lognorm")["n"] == 120
    assert "roles_pending" not in call("dataset.summary")
    r = call("viewer.temp_de", name="sel", layer="lognorm", indices=list(range(30)))
    assert r["n_cells"] == 30


def test_viewer_reads_a_gene_of_a_dense_matrix_by_column(tmp_path, monkeypatch):
    """A dense X has no gene-major copy: view only, the full app asks to load; the viewer reads the gene's column (under
    a cap), for colors, violins and trends, and says which matrices it reads."""
    a = _adata()
    dense = a.X.toarray()
    a.layers["lognorm"] = a.X.tocsc()
    a.layers["rows"] = a.X.tocsr()
    a.obs["depth"] = np.arange(a.n_obs, dtype=float)
    a.X = dense
    p = str(tmp_path / "dense.zarr")
    a.write_zarr(p)
    # analyze="X": as a URL opens (a local path's roles are read from the matrices, and "X" may then name a layer)
    call("dataset.view", path=p, name="dense.zarr", format="zarr", analyze="X")  # the full app
    assert "can't be read in view only" in fail("plot.color", gene="v0", layer="X")
    assert call("viewer.layers")["by_gene"] == ["lognorm"]
    call("dataset.close")

    call("dataset.view", path=p, name="dense.zarr", format="zarr", analyze="X", dense_genes=True)
    assert call("viewer.layers")["by_gene"] == ["X", "lognorm"]
    color = call("plot.color", gene="v0", layer="X")
    assert color["layer"] == "X" and color["range"][1] == pytest.approx(float(dense[:, 0].max()), rel=1e-6)
    strips = call("genes.by_group", gene="v0", groupby="grp", layer="X", n_points=20)
    assert strips["state"] == "ok" and strips["groups"][0]["mean"] == pytest.approx(float(dense[:30, 0].mean()), rel=1e-5)
    assert call("genes.trend", gene="v0", x_key="depth", layer="X")["state"] == "ok"
    assert "can't be read in view only" in fail("plot.color", gene="v0", layer="rows")  # by cell only
    assert call("dataset.summary")["lazy"] is True

    monkeypatch.setattr(rpc, "_DENSE_GENE_MAX_BYTES", 100)  # a column of chunks over the cap
    assert call("viewer.layers")["by_gene"] == ["lognorm"]
    assert "can't be read in view only" in fail("plot.color", gene="v0", layer="X")


# ---------------------------------------------------------------- pseudobulk (the ports are installed in the browser build)

METHODS = {"limma": "pylimma", "edger": "edgepython", "deseq2": "pydeseq2"}


def _pb_adata():
    """4 donors; T in all, B in one donor only, Mast under 30 cells, NK in all; 5 cells without a donor; adata.raw the
    counts too."""
    rng = np.random.default_rng(0)
    n, m = 1200, 120
    counts = rng.poisson(1.0, (n, m)).astype(np.float32)
    cell = np.array(["T", "B", "NK", "Mast"])[np.r_[np.zeros(500, int), np.ones(400, int), np.full(280, 2), np.full(20, 3)]]
    donor = np.array([f"d{i % 4}" for i in range(n)], dtype=object)
    donor[500:900] = "d0"
    donor[:5] = None
    a = ad.AnnData(X=sp.csr_matrix(np.log1p(counts)), layers={"counts": sp.csr_matrix(counts)},
                   obs=pd.DataFrame({"cell_type": pd.Categorical(cell), "donor": pd.Categorical(donor)},
                                    index=[f"c{i}" for i in range(n)]),
                   var=pd.DataFrame(index=[f"v{i}" for i in range(m)]))
    a.raw = ad.AnnData(X=sp.csr_matrix(counts), var=pd.DataFrame(index=a.var_names))
    return a


@pytest.fixture
def pb(tmp_path):
    p = str(tmp_path / "pb.h5ad")
    _pb_adata().write_h5ad(p)
    call("dataset.open", path=p, name="pb.h5ad")
    return p


def test_layers_facts(pb):
    r = call("viewer.layers")
    kinds = {e["name"]: e["kind"] for e in r["layers"]}
    assert kinds["counts"] == "counts" and kinds["raw"] == "counts"
    assert next(e for e in r["layers"] if e["name"] == "raw")["raw"] is True
    assert r["no_matrix"] is None and "counts" in r["roles"]
    before = set(rpc.S.adata.layers.keys())
    call("viewer.layers")
    assert set(rpc.S.adata.layers.keys()) == before


def test_raw_row_is_read_for_genes(pb):
    v = call("plot.color", gene="v1", layer="raw")
    assert v["layer_label"] == "raw"


@pytest.mark.parametrize("method", list(METHODS))
def test_pseudobulk_contrasts_not_tested(pb, method):
    pytest.importorskip(METHODS[method])
    r = call("viewer.temp_de", name="DE", method=method, layer="counts", group_key="cell_type", sample_key="donor",
             condition_group=["NK", "T"],
             not_tested=[{"group": "B", "reason": "samples"}, {"group": "Mast", "reason": "cells"}])
    assert r["samples"] == {"NK_vs_rest": [4, 5], "T_vs_rest": [4, 5]}  # 4 donors, against T/NK and B's (1) pairs
    (info,) = call("results.list")
    assert info["temporary"] is True
    assert info["params"]["method"] == f"pseudobulk_{method}" and info["params"]["sample_key"] == "donor"
    assert info["params"]["layer"] == "counts"
    assert info["groups"] == ["B_vs_rest", "Mast_vs_rest", "NK_vs_rest", "T_vs_rest"]
    assert info["skipped"] == [{"group": "B_vs_rest", "reason": "samples"}, {"group": "Mast_vs_rest", "reason": "cells"}]
    assert info["samples"] == r["samples"]
    t = call("result.table", key=r["key"], group="T_vs_rest")
    assert t["total"] > 0
    cites = {e["key"]: e for e in call("citations.list")["entries"]}
    used = [u for e in cites.values() for u in e["used_by"]]
    assert used and all(u["temporary"] and u["step"] == "DE" for u in used)
    call("viewer.temp_discard", key=r["key"])
    assert not any(u for e in call("citations.list")["entries"] for u in e["used_by"])
    assert "temp" not in rpc.S.adata.uns and "differential_expression" not in rpc.S.adata.uns


def test_pseudobulk_selection_and_reference(pb):
    pytest.importorskip("pylimma")
    r = call("viewer.temp_de", name="sel", method="limma", layer="raw", indices=list(range(100, 700)), sample_key="donor")
    assert r["n_cells"] == 600 and list(r["samples"]) == ["Selection_vs_rest"]
    (info,) = call("results.list")  # adata.raw's row: the Code has to make the layer
    assert info["params"]["layer"] == "raw" and info["params"]["from_raw"] is True
    call("viewer.temp_discard", key=r["key"])
    r = call("viewer.temp_de", name="vs NK", method="limma", layer="counts", group_key="cell_type",
             reference_group="NK", sample_key="donor")
    assert r["samples"] == {"T_vs_NK": [4, 4]}
    assert r["not_tested"] == [{"group": "B_vs_NK", "reason": "samples"}, {"group": "Mast_vs_NK", "reason": "cells"}]


def test_pseudobulk_refusals(pb):
    base = dict(name="DE", method="limma", group_key="cell_type", condition_group="T")
    assert "raw counts layer" in fail("viewer.temp_de", sample_key="donor", **base)
    assert "Samples column" in fail("viewer.temp_de", layer="counts", **base)
    assert "missing" in fail("viewer.temp_de", layer="counts", sample_key="nope", **base)
    assert "can't be the Group by" in fail("viewer.temp_de", layer="counts", sample_key="cell_type", **base)
    assert "No contrast" in fail("viewer.temp_de", layer="counts", sample_key="donor", **{**base, "condition_group": "B"})
    assert call("results.list") == []


def test_pseudobulk_not_tested_agrees_with_sclab(pb, monkeypatch):
    """What the page and viewer_temp leave out is what sclab would; a contrast sent that sclab then leaves out is listed
    with its reason."""
    pytest.importorskip("pylimma")
    from sclab.tools.differential_expression import pseudobulk_pylimma

    from sclab_web import viewer_temp

    a = _pb_adata()
    a = a[a.obs["donor"].notna()]
    light = ad.AnnData(X=a.layers["counts"], obs=a.obs[["cell_type", "donor"]].copy(), var=pd.DataFrame(index=a.var_names))
    skipped: list = []
    tested = pseudobulk_pylimma(light, "cell_type", condition_group=["B", "Mast", "NK", "T"], layer="X",
                                sample_key="donor", skipped=skipped)
    assert set(tested) == {"NK_vs_rest", "T_vs_rest"}
    assert {s["contrast"] for s in skipped} == {"B_vs_rest", "Mast_vs_rest"}

    # viewer_temp's own count off (everything sent to sclab): sclab's reasons, in the page's words
    monkeypatch.setattr(viewer_temp, "_sides", lambda groups, samples, cond, ref: {c: (100, 4, 100, 4) for c in cond})
    r = call("viewer.temp_de", name="DE", method="limma", layer="counts", group_key="cell_type", sample_key="donor")
    assert r["not_tested"] == [{"group": "B_vs_rest", "reason": "samples"}, {"group": "Mast_vs_rest", "reason": "cells"}]
    assert call("results.list")[0]["skipped"] == r["not_tested"]


def test_pseudobulk_contrast_that_fails(pb, monkeypatch):
    """A contrast sclab can't test for another reason: its words."""
    pytest.importorskip("pylimma")
    from sclab.tools.differential_expression import _pseudobulk_pylimma as limma

    top = limma._top_table

    def failing(model, design, cnd, ref, genes):
        if cnd.endswith("NK"):
            raise ValueError("no residual degrees of freedom")
        return top(model, design, cnd, ref, genes)

    monkeypatch.setattr(limma, "_top_table", failing)
    r = call("viewer.temp_de", name="DE", method="limma", layer="counts", group_key="cell_type", sample_key="donor",
             condition_group=["NK", "T"])
    assert r["not_tested"] == [{"group": "NK_vs_rest", "reason": "test failed: no residual degrees of freedom"}]
    assert call("result.table", key=r["key"], group="T_vs_rest")["total"] > 0
    assert "No contrast could be tested" in fail("viewer.temp_de", name="NK", method="limma", layer="counts",
                                                 group_key="cell_type", sample_key="donor", condition_group="NK")


@pytest.mark.parametrize("method", ["wilcoxon", "t-test"])
def test_cell_level_contrast_with_one_cell(h5ad, method):
    """A cell-level test leaves out a side under 2 cells: listed with sclab's words, no warning."""
    call("dataset.open", path=h5ad, name="d.h5ad")
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        r = call("viewer.temp_de", name="one", method=method, indices=[0])
    assert not [w for w in caught if "Skipped contrasts" in str(w.message)]
    assert r["not_tested"] == [{"group": "Selection_vs_rest", "reason": "fewer than 2 cells on a side"}]
    (info,) = call("results.list")
    assert info["groups"] == ["Selection_vs_rest"] and info["skipped"] == r["not_tested"]
    assert call("result.table", key=r["key"], group="Selection_vs_rest")["total"] == 0


def test_pseudobulk_none_tested_logs_the_reasons(pb, monkeypatch, capsys):
    """Every contrast left out: no result to show the reasons on, so a Log line each, "group · reason"."""
    pytest.importorskip("pylimma")
    from sclab.tools.differential_expression import _pseudobulk_pylimma as limma

    def failing(model, design, cnd, ref, genes):
        raise ValueError("no residual degrees of freedom\nmore")

    monkeypatch.setattr(limma, "_top_table", failing)
    capsys.readouterr()
    message = fail("viewer.temp_de", name="DE", method="limma", layer="counts", group_key="cell_type",
                   sample_key="donor", condition_group=["NK", "T"],
                   not_tested=[{"group": "B", "reason": "samples"}, {"group": "Mast", "reason": "cells"}])
    assert message == "No contrast could be tested"
    assert [x for x in capsys.readouterr().err.splitlines() if " · " in x] == [
        "B · under 2 samples per side",
        "Mast · under 30 cells",
        "NK · test failed: no residual degrees of freedom",
        "T · test failed: no residual degrees of freedom",
    ]
    assert call("results.list") == []


def test_pseudobulk_model_fit_that_fails(pb, monkeypatch):
    """A model sclab can't fit: its words start with "model fit failed: " (the page's line goes by that)."""
    pytest.importorskip("pylimma")
    from sclab.tools.differential_expression import _pseudobulk_pylimma as limma

    fit = limma._fit_voom_model

    def failing(aggr, design, *args):
        if "NK" in design.columns:
            raise ValueError("singular matrix")
        return fit(aggr, design, *args)

    monkeypatch.setattr(limma, "_fit_voom_model", failing)
    r = call("viewer.temp_de", name="DE", method="limma", layer="counts", group_key="cell_type", sample_key="donor",
             condition_group=["NK", "T"])
    assert r["not_tested"] == [{"group": "NK_vs_rest", "reason": "model fit failed: singular matrix"}]


@pytest.mark.parametrize("groups,tested", [(["B", "T"], ["T_vs_rest"]), (["B"], [])], ids=["some", "all"])
def test_app_de_leaves_out_a_contrast_without_samples(pb, groups, tested):
    """The DE step with a sample column (sclab dev127): B has one sample, so it is left out, not an error."""
    pytest.importorskip("pylimma")
    with pytest.warns(UserWarning, match="Skipped contrasts: B_vs_rest"):
        call("step.run", step="differential_expression",
             params={"groupby": "cell_type", "method": "pseudobulk_limma", "groups": groups, "sample_key": "donor"})
    (info,) = call("results.list")
    assert info["groups"] == [f"{g}_vs_rest" for g in groups]
    assert info["skipped"] == [{"group": "B_vs_rest", "reason": None}]
    for g in tested:
        assert call("result.table", key=info["key"], group=g)["total"] > 0
    assert call("result.table", key=info["key"], group="B_vs_rest")["total"] == 0
