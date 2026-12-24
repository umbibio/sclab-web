"""genes.by_group / genes.trend (sclab_web.rpc) on a small in-memory AnnData: the compact summaries, the buffers, the miss
states, a selection as a mask, and no change to the dataset."""

from __future__ import annotations

import json
from types import MethodType, SimpleNamespace

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab.session import Session
from sclab_web import rpc


@pytest.fixture()
def adata():
    rng = np.random.default_rng(0)
    n, g = 240, 12
    counts = rng.poisson(0.8, (n, g)).astype(np.float32)
    leiden = np.repeat(["0", "1", "2"], n // 3)
    counts[leiden == "1", 0] += rng.poisson(3, (leiden == "1").sum())
    a = ad.AnnData(X=sp.csr_matrix(np.log1p(counts)), obs=pd.DataFrame(index=[f"c{i}" for i in range(n)]))
    a.var_names = [f"G{i}" for i in range(g)]
    a.layers["counts"] = sp.csr_matrix(counts)
    a.obs["leiden"] = pd.Categorical(leiden, categories=["0", "1", "2", "3"])
    a.obs["depth"] = counts.sum(axis=1)
    pt = np.linspace(0, 1, n)
    pt[::5] = np.nan
    pt[1] = np.inf
    a.obs["pt"] = pt
    a.obs["flag"] = counts[:, 1] > 1
    # all the handlers read of the session: its data, and Session's selection helpers (they read self.adata only)
    session = SimpleNamespace(adata=a, bytes_to_load=None)
    session.selection_mask = MethodType(Session.selection_mask, session)
    session.mask_lines = MethodType(Session.mask_lines, session)
    rpc.S.session = session
    yield a
    rpc.S.session = None
    rpc._BUFFERS.clear()


def taken():
    return {k: v for k, v in rpc.take_buffers()}


def test_by_group(adata):
    r = json.loads(json.dumps(rpc.genes_by_group("G0", "leiden", layer="X", n_points=60)))  # JSON-clean
    b = taken()
    assert r["state"] == "ok" and r["categories"] == ["0", "1", "2", "3"]
    assert [g["group"] for g in r["groups"]] == ["0", "1", "2"] and [g["cat"] for g in r["groups"]] == [0, 1, 2]  # "3" is empty
    assert r["n"] == r["n_cells"] == 240 and r["n_dropped"] == 0
    assert b["grid"].dtype == np.float32 and b["density"].shape == (3, r["n_grid"])
    assert b["points_group"].dtype == np.uint16 and b["points_cell"].dtype == np.uint32 and len(b["points_value"]) == r["points"]["n"] <= 60
    g1 = r["groups"][1]
    assert 0 <= g1["pct_expressing"] <= 100 and g1["zero_fraction"] == pytest.approx(1 - g1["pct_expressing"] / 100)
    assert g1["p5"] <= g1["median"] <= g1["p95"] and g1["whisker_low"] <= g1["q1"]
    area = np.trapezoid(b["density"][1], b["grid"])
    assert area == pytest.approx(g1["pct_expressing"] / 100, abs=2e-3)
    assert "expression_by_group" in r["code"] and compile(r["code"], "code", "exec")


def test_by_group_selection_and_no_side_effects(adata):
    uns0, obs0 = dict(adata.uns), adata.obs.copy()
    sel = {"filters": {"depth": {"ge": float(np.median(adata.obs["depth"]))}}}
    r = rpc.genes_by_group("G0", "flag", layer="counts", cells="selection", selection=sel, expr_threshold=1)
    taken()
    assert r["cells"] == "selection" and r["n"] == r["n_cells"] < 240 and r["categories"] == ["False", "True"]
    assert "mask = adata.obs[" in r["code"] and "mask=mask" in r["code"]
    with pytest.raises(KeyError):
        rpc.genes_by_group("G0", "leiden", cells="selection", selection={"mask": "sel9"})
    assert "sclab" not in adata.uns  # sclab's lookup of a stale id would have created uns["sclab"]["selections"]
    with pytest.raises(ValueError):
        rpc.genes_by_group("G0", "leiden", cells="selection")
    assert list(adata.uns) == list(uns0) and adata.obs.equals(obs0)


def test_miss_states(adata):
    def miss(r, reason):
        assert r["state"] == "miss" and r["reason"] == reason and r["message"]
        assert not rpc.take_buffers()

    miss(rpc.genes_by_group("NOPE", "leiden", layer="X"), "gene")
    miss(rpc.genes_by_group("G0", "leiden", layer="nope"), "layer")
    miss(rpc.genes_by_group("G0", "nope", layer="X"), "column")
    miss(rpc.genes_by_group("G0", "depth", layer="X"), "not_categorical")
    miss(rpc.genes_trend("G0", "leiden", layer="X"), "not_numeric")
    miss(rpc.genes_trend("G0", "flag", layer="X"), "not_numeric")
    miss(rpc.genes_trend("G0", "pt", layer="X", cells="selection", selection={"filters": {"depth": {"ge": 1e9}}}), "no_cells")
    r = rpc.genes_by_group("NOPE", "leiden", layer="X")
    assert r["hvg_only"] is False
    adata.var["highly_variable"] = True
    assert rpc.genes_by_group("NOPE", "leiden", layer="X")["hvg_only"] is True


def test_trend(adata):
    r = json.loads(json.dumps(rpc.genes_trend("G0", "pt", layer="X", bins=8, fit="loess", hist=[6, 4], n_points=100)))
    b = taken()
    nan = int((~np.isfinite(adata.obs["pt"].to_numpy())).sum())
    assert r["state"] == "ok" and r["n_dropped"] == nan and r["n"] == 240 - nan  # NaN and inf both
    assert sum(r["bins"]["n"]) == r["n"] and len(r["bins"]["center"]) == len(r["bins"]["mean"])
    assert r["fit"] and len(r["fit"]["x"]) == 100 and r["fit_note"] is None
    assert b["hist_counts"].shape == (6, 4) and b["hist_counts"].sum() == r["n"] and b["hist_counts"].dtype == np.uint32
    assert len(b["points_x"]) == len(b["points_y"]) == r["points"]["n"] == 100
    assert r["hist"]["max"] == b["hist_counts"].max() and len(r["hist"]["x_edges"]) == 7
    assert compile(r["code"], "code", "exec") and 'fit="loess"' in r["code"]


def test_trend_tied_x_is_finite(adata, recwarn):
    """sclab 0.5.0.dev60: a two-level or single-value x gives a fully finite fit (no null) and no RuntimeWarning."""
    adata.obs["two"] = np.repeat([1.0, 2.0], 120)
    adata.obs["one"] = 3.0
    for key in ("two", "one", "depth"):
        r = json.loads(json.dumps(rpc.genes_trend("G0", key, layer="X", bins=2, fit="loess", n_points=0)))
        taken()
        assert r["state"] == "ok" and r["fit"], key
        assert all(len(r["fit"][k]) == 100 and all(isinstance(v, float) for v in r["fit"][k]) for k in ("x", "y", "lo", "hi")), key
    assert not [w for w in recwarn if issubclass(w.category, RuntimeWarning)]


def test_trend_small_selection_has_no_fit(adata):
    r = rpc.genes_trend("G0", "pt", layer="X", cells="selection", selection={"filters": {"pt": {"ge": 0.87}}}, fit="loess")
    taken()
    assert 0 < r["n"] < 50 and r["fit"] is None and r["fit_note"] == "Fit needs 50+ cells" and r["bins"]["n"]
    assert "fit=" not in r["code"]
    assert rpc.genes_trend("G0", "depth", layer="X", fit=None)["fit_note"] is None
    rpc.take_buffers()
    with pytest.raises(ValueError):  # not a fit sclab has: raised as is, not a miss
        rpc.genes_trend("G0", "depth", layer="X", fit="nope")


def test_trend_spline(adata):
    """sclab 0.5.0.dev61: fit="spline" (roughness, seed) and a period; sclab's refusals of a fit are a miss (reason fit)."""
    r = json.loads(json.dumps(rpc.genes_trend("G0", "pt", layer="X", fit="spline", roughness=2, hist=[6, 4], n_points=50)))
    b = taken()
    f = r["fit"]
    assert r["state"] == "ok" and r["period"] is None and r["fit_note"] is None
    assert all(len(f[k]) == 100 for k in ("x", "y", "lo", "hi")) and f["roughness"] == 2.0
    assert isinstance(f["grid_size"], int) and f["grid_size"] >= 4 and f["lam"] == pytest.approx(1 / f["grid_size"] / 100)
    assert all(lo <= y <= hi for lo, y, hi in zip(f["lo"], f["y"], f["hi"]))
    assert 'fit="spline"' in r["code"] and "roughness=2.0" in r["code"] and compile(r["code"], "code", "exec")
    assert b["hist_counts"].sum() == r["n"]
    # the band's bootstrap is seeded: the same seed, the same band
    again = rpc.genes_trend("G0", "pt", layer="X", fit="spline", roughness=2, n_points=0)
    taken()
    assert again["fit"]["lo"] == f["lo"]

    # a period: x modulo it, everything over [0, period]
    adata.obs["phase"] = np.linspace(0, 3, adata.n_obs, endpoint=False)  # three cycles of period 1
    p = json.loads(json.dumps(rpc.genes_trend("G0", "phase", layer="X", fit="spline", period=1, hist=[5, 3], n_points=40, binning="width", bins=4)))
    b = taken()
    assert p["state"] == "ok" and p["period"] == 1.0 and p["x_range"] == [0.0, 1.0]
    assert p["fit"]["x"][0] == 0.0 and p["fit"]["x"][-1] == 1.0
    assert p["bins"]["left"][0] == 0.0 and p["bins"]["right"][-1] == 1.0 and sum(p["bins"]["n"]) == adata.n_obs
    assert b["points_x"].max() < 1 and p["hist"]["x_edges"][0] == 0.0 and p["hist"]["x_edges"][-1] == 1.0
    assert "period=1.0" in p["code"] and compile(p["code"], "code", "exec")

    def miss(r, message):
        assert r["state"] == "miss" and r["reason"] == "fit" and r["message"] == message and r["x_key"], r
        assert not rpc.take_buffers()

    miss(rpc.genes_trend("G0", "phase", layer="X", fit="loess", period=1), "LOESS is not periodic")
    # under the fit's minimum too (the fit is not computed there, the combination is still refused)
    miss(rpc.genes_trend("G0", "phase", layer="X", fit="loess", period=1, cells="selection", selection={"filters": {"phase": {"ge": 2.9}}}), "LOESS is not periodic")
    miss(rpc.genes_trend("G0", "phase", layer="X", fit="spline", period=0), "Period must be above 0")
    adata.obs["two"] = np.repeat([1.0, 2.0], 120)  # no grid of 4 intervals without an empty one
    r2 = rpc.genes_trend("G0", "two", layer="X", fit="spline")
    # only the spline is refused: the bins and points stay, the message is a note
    assert r2["state"] == "ok" and r2["fit"] is None and r2["fit_note"].startswith("No spline fit") and "LOESS" in r2["fit_note"], r2
    assert len(r2["bins"]["n"]) and sum(r2["bins"]["n"]) == 240
    taken()
    assert rpc.genes_trend("G0", "two", layer="X", fit="loess", n_points=0)["fit"]  # LOESS takes it
    taken()


def test_by_group_split(adata):
    """Split by (sclab 0.5.0.dev62 split_by): entries per non-empty (group, split) in group then split order, one shared
    grid, min / max on every entry, the splits with cells, sclab's colors or None; gated on sclab's signature."""
    if not rpc._genes_split_ok():
        with pytest.raises(ValueError, match="Split by needs sclab"):
            rpc.genes_by_group("G0", "leiden", split_by="flag")
        return
    adata.obs["cond"] = pd.Categorical(np.tile(["a", "b"], 120), categories=["a", "b", "c"])
    r = json.loads(json.dumps(rpc.genes_by_group("G0", "leiden", split_by="cond", n_points=60)))
    b = taken()
    assert r["state"] == "ok" and r["split_by"] == "cond" and r["splits"] == ["a", "b"]  # "c" has no cells
    assert [(g["group"], g["split"]) for g in r["groups"]] == [(x, s) for x in "012" for s in "ab"]
    assert [g["cat"] for g in r["groups"]] == [0, 0, 1, 1, 2, 2]
    assert b["density"].shape == (6, r["n_grid"]) and len(b["grid"]) == r["n_grid"]
    assert all(g["min"] <= g["median"] <= g["max"] for g in r["groups"])
    assert sum(g["n"] for g in r["groups"]) == r["n"] == 240
    assert r["split_colors"] is None or (len(r["split_colors"]) == 2 and all(isinstance(c, str) for c in r["split_colors"]))
    m = rpc.genes_by_group("G0", "leiden", split_by="nope")
    assert m["state"] == "miss" and m["reason"] == "column"
    plain = rpc.genes_by_group("G0", "leiden")
    taken()
    assert all("min" in g and "max" in g for g in plain["groups"]) and "split" not in plain["groups"][0]


def test_genes_code(adata):
    """A pinned Genes view's Code: the call genes.by_group / genes.trend write for the same params."""
    by = rpc.genes_by_group("G0", "leiden", layer="counts")
    taken()
    c = rpc.genes_code("by_group", {"gene": "G0", "groupby": "leiden", "layer": "counts"})["code"]
    assert c == by["code"] and compile(c, "code", "exec")
    s = rpc.genes_code("by_group", {"gene": "G0", "groupby": "leiden", "n_points": 200})["code"]
    assert "n_points=200" in s and "add_box" in s and compile(s, "code", "exec")
    tr = rpc.genes_trend("G0", "pt", fit="spline", roughness=2, period=1, bins=12, binning="quantile")
    taken()
    p = {"gene": "G0", "x_key": "pt", "fit": "spline", "roughness": 2, "period": 1, "bins": 12, "binning": "quantile"}
    c = rpc.genes_code("trend", p)["code"]
    assert c == tr["code"] and 'fit="spline"' in c and "roughness=2" in c and "period=1" in c and compile(c, "code", "exec")
    with pytest.raises(ValueError):
        rpc.genes_code("dot", {})


def test_views_genes_round_trip(adata):
    """Genes views are stored beside sclab's list (uns["sclab"]["genes_views"]) and come back in the Views order."""
    ctl = {"v": 3, "id": "a", "name": "View 1", "source": "controls", "controls": {"data_key": "X_umap", "color": "leiden"}, "n_obs": 240}
    gv = {
        "v": 3,
        "id": "b",
        "name": "View 2",
        "source": "genes",
        "controls": {},
        "n_obs": 240,
        "genes": {"gene": "G0", "layer": None, "x": "leiden", "split": "", "o": {"mark": "violin"}},
    }
    assert rpc.views_save([gv, ctl])["saved"] == 2
    assert "genes_views" in adata.uns["sclab"]
    back = rpc.views_load()["views"]
    assert [v["id"] for v in back] == ["b", "a"] and back[0]["genes"]["x"] == "leiden"
    assert rpc.views_save([ctl])["saved"] == 1 and [v["id"] for v in rpc.views_load()["views"]] == ["a"]
