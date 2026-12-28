# The embed's gene plots against sclab (scripts/test-embed-genes.mjs): a synthetic AnnData Zarr store and what sclab
# computes on it, as the app asks (src/py/sclab_web/rpc.py genes.by_group, genes.trend, result.dotplot). Random numbers
# only (a fixed seed), no real data; written outside the repo, by default to /tmp/claude-1001/zarr-fixtures/.
#
#   .venv-kernel/bin/python -I scripts/gen-genes-parity.py [--out DIR]
#
# genes-parity.zarr (sclab's write_web_zarr, x="csc"; 30,000 cells x 8 genes) and genes-parity.expected.json:
#   by_group   sclab.tools.expression_by_group, plus rpc.py's p5 / p95, categories and splits
#   trend      sclab.tools.expression_trend (the fit only from 50 cells, as rpc.py)
#   dots       sclab.tools.group_summary (mean, fraction nonzero per group and gene)
# The cases reach sclab's branches: a group of 17,000+ expressing cells (the binned KDE), one value in all cells (no
# grid step), no cell expressing, one cell, a group of one cell, empty and missing categories, Split by with missing
# values; x with NaN, heavy ties (the LOESS window's fallback), one value, fewer than 50 cells.
# Text columns (string-array and nullable-string-array, written after the store as anndata keeps them): t150 and
# t10k over the groups bound, t9 over the split values bound, t12 x t6 over the groups x values bound, t12 x t4 within.
import argparse
import json
import math
import os
import shutil
import sys

import anndata as ad
import numpy as np
import pandas as pd
import scipy.sparse as sp

from sclab.io import write_web_zarr
from sclab.tools import expression_by_group, expression_trend, group_summary

MIN_FIT = 50  # rpc.py _GENES_MIN_FIT


def make(n: int = 30000, seed: int = 7) -> ad.AnnData:
    rng = np.random.default_rng(seed)
    grp = np.array(["A"] * 20000 + ["B"] * 6000 + ["C"] * 3000 + ["E"] * 400 + [None] * 600, dtype=object)
    rng.shuffle(grp)
    cond = rng.choice(["ctl", "trt"], n).astype(object)
    cond[rng.random(n) < 0.01] = None
    tiny = np.array(["big"] * (n - 1) + ["solo"], dtype=object)
    xt = rng.random(n) * 10
    xt[rng.random(n) < 0.01] = np.nan
    xint = rng.integers(0, 10, n).astype(np.float64)
    xtie = np.where(rng.random(n) < 0.8, 0.0, rng.random(n))
    xfew = np.full(n, np.nan)
    xfew[rng.choice(n, 40, replace=False)] = rng.random(40)
    xconst = np.full(n, 5.0)
    obs = pd.DataFrame(
        {
            "grp": pd.Categorical(grp, categories=["A", "B", "C", "D", "E"]),
            "cond": pd.Categorical(cond, categories=["ctl", "trt"]),
            "tiny": pd.Categorical(tiny, categories=["big", "solo"]),
            # float32: the reader holds number columns as float32 (the app's float64 differs from them past 7 digits)
            "xt": xt.astype(np.float32),
            "xint": xint.astype(np.float32),
            "xtie": xtie.astype(np.float32),
            "xfew": xfew.astype(np.float32),
            "xconst": xconst.astype(np.float32),
        },
        index=[f"c{i}" for i in range(n)],
    )
    cols = {}
    shift = {"A": 0.0, "B": 0.8, "C": 1.6, "E": 0.4}
    base = np.array([shift.get(g, 0.0) if g is not None else 0.0 for g in grp])
    dense = np.log1p(rng.gamma(2.0, 1.0, n) * np.exp(base + 0.15 * np.nan_to_num(xt))) * (rng.random(n) < 0.85)
    cols["g_dense"] = dense
    cols["g_sparse"] = rng.gamma(1.5, 1.0, n) * (rng.random(n) < 0.03)
    cols["g_zero"] = np.zeros(n)
    cols["g_const"] = np.full(n, 2.0)
    cols["g_ties"] = rng.integers(0, 5, n).astype(np.float64)
    one = np.zeros(n)
    one[123] = 3.5
    cols["g_one"] = one
    cols["g_neg"] = rng.normal(0, 1, n)  # negative values: the violin only over the expressing (> 0) cells
    cols["g_trend"] = np.sin(np.nan_to_num(xt)) + 0.3 * rng.normal(0, 1, n) + 1.5
    genes = list(cols)
    X = sp.csr_matrix(np.column_stack([cols[g] for g in genes]).astype(np.float32))
    a = ad.AnnData(X=X, obs=obs, var=pd.DataFrame(index=genes))
    a.obsm["X_umap"] = rng.normal(0, 1, (n, 2)).astype(np.float32)
    return a


def text_columns(n: int, seed: int = 11) -> dict:
    """Text obs columns (names sort the same in Python and JS): string-array unless nullable (NA in 2%)."""
    rng = np.random.default_rng(seed)

    def col(k: int, prefix: str, nullable: bool):
        v = np.array([f"{prefix}{i:05d}" for i in rng.integers(0, k, n)], dtype=object)
        v[:k] = [f"{prefix}{i:05d}" for i in range(k)]  # every value has cells
        if not nullable:
            return v
        out = pd.array(v, dtype="string")
        out[rng.random(n) < 0.02] = pd.NA
        return out

    return {
        "t150": col(150, "t", False), "t10k": col(10000, "k", False), "t12": col(12, "g", False),
        "t9": col(9, "s", True), "t6": col(6, "u", False), "t4": col(4, "v", True),
    }


def add_text(path: str, a: ad.AnnData, cols: dict):
    """The text columns into the store's obs (not categorical: write_web_zarr would make them so) and a.obs."""
    import zarr
    from anndata.io import write_elem

    g = zarr.open_group(path, mode="a", use_consolidated=False)
    obs = g["obs"]
    with ad.settings.override(allow_write_nullable_strings=True):
        for name, v in cols.items():
            write_elem(obs, name, v)
            a.obs[name] = v
    obs.attrs["column-order"] = [c for c in obs.attrs["column-order"] if c not in cols] + list(cols)
    zarr.consolidate_metadata(path)


def clean(v):
    """JSON without NaN (null), numpy scalars as Python numbers."""
    if isinstance(v, dict):
        return {k: clean(x) for k, x in v.items()}
    if isinstance(v, (list, tuple, np.ndarray)):
        return [clean(x) for x in v]
    if isinstance(v, (np.floating, float)):
        return None if math.isnan(v) else float(v)
    if isinstance(v, np.integer):
        return int(v)
    return v


def by_group(a: ad.AnnData, gene: str, groupby: str, split_by: str | None) -> dict:
    res = expression_by_group(a, gene, groupby, **({"split_by": split_by} if split_by else {}))
    # rpc.py genes.by_group: the categories, each entry's category index, its 5th and 95th percentiles
    x = np.asarray(a[:, gene].X.todense()).ravel().astype(np.float64)
    codes = pd.Categorical(a.obs[groupby])
    cats = [str(c) for c in codes.categories]
    keep = codes.codes >= 0
    sc = None
    if split_by:
        sc = pd.Categorical(a.obs[split_by])
        keep &= sc.codes >= 0
    groups = []
    for g in res["groups"]:
        cat = cats.index(g["group"])
        inside = keep & (codes.codes == cat)
        e = {k: g[k] for k in g if k not in ("grid", "density")}
        e["cat"] = cat
        if split_by:
            e["split_cat"] = [str(c) for c in sc.categories].index(g["split"])
            inside &= sc.codes == e["split_cat"]
        e["p5"], e["p95"] = np.quantile(x[inside], [0.05, 0.95])
        e["density"] = g["density"]
        groups.append(e)
    grid = res["groups"][0]["grid"]
    return {
        "gene": gene, "groupby": groupby, "split_by": split_by, "categories": cats, "bandwidth": res["bandwidth"],
        "groups": groups, "splits": res.get("splits"), "grid": grid, "value_range": [grid[0], grid[-1]],
        "n": int(sum(g["n"] for g in groups)), "n_cells": int(a.n_obs),
    }


def trend(a: ad.AnnData, gene: str, x_key: str, binning: str, fit: str | None, bins: int = 20) -> dict:
    x = a.obs[x_key].to_numpy(dtype=np.float64, na_value=np.nan)
    n = int(np.isfinite(x).sum())
    res = expression_trend(a, gene, x_key, bins=bins, binning=binning, fit=fit if n >= MIN_FIT else None, frac=0.3)
    t = res["bins"]
    return {
        "gene": gene, "x_key": x_key, "binning": binning, "fit_asked": fit, "bins_n": bins, "n": res["n"],
        "n_dropped": res["n_dropped"], "bins": {c: t[c].tolist() for c in t.columns}, "fit": res["fit"],
    }


def dots(a: ad.AnnData, genes: list[str], groupby: str) -> dict:
    df = group_summary(a, genes, groupby)
    groups = [str(g) for g in df["group"].cat.categories if (df["group"] == g).any()]
    mean = {f"{r.gene}|{r.group}": r.mean for r in df.itertuples()}
    frac = {f"{r.gene}|{r.group}": r.fraction for r in df.itertuples()}
    cells = {str(r.group): r.n_cells for r in df.itertuples()}
    return {
        "genes": genes, "groupby": groupby, "groups": groups, "n_cells": [cells[g] for g in groups],
        "mean": [mean[f"{g}|{c}"] for g in genes for c in groups], "fraction": [frac[f"{g}|{c}"] for g in genes for c in groups],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="/tmp/claude-1001/zarr-fixtures")
    out = os.path.abspath(ap.parse_args().out)
    repo = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    if out == repo or out.startswith(repo + os.sep):
        sys.exit("fixtures are written outside the repo")
    os.makedirs(out, exist_ok=True)
    a = make()
    p = os.path.join(out, "genes-parity.zarr")
    shutil.rmtree(p, ignore_errors=True)
    write_web_zarr(a, p, x="csc")
    add_text(p, a, text_columns(a.n_obs))
    # sclab computes on what the store holds (float32 X)
    a.X = sp.csr_matrix(a.X, dtype=np.float32)
    exp = {"by_group": [], "trend": [], "dots": []}
    for gene, grp, split in [
        ("g_dense", "grp", None), ("g_dense", "grp", "cond"), ("g_sparse", "grp", None), ("g_zero", "grp", None),
        ("g_const", "grp", None), ("g_ties", "grp", "cond"), ("g_one", "grp", None), ("g_dense", "tiny", None),
        ("g_neg", "grp", "cond"), ("g_one", "tiny", "cond"), ("g_dense", "t12", "t4"), ("g_dense", "t9", None),
    ]:
        exp["by_group"].append(by_group(a, gene, grp, split))
    for gene, x, binning, fit in [
        ("g_dense", "xt", "width", "loess"), ("g_trend", "xt", "quantile", "loess"), ("g_ties", "xint", "width", "loess"),
        ("g_ties", "xint", "quantile", "loess"), ("g_sparse", "xtie", "width", "loess"), ("g_trend", "xtie", "quantile", "loess"),
        ("g_dense", "xconst", "width", "loess"), ("g_dense", "xconst", "quantile", None), ("g_one", "xt", "quantile", "loess"),
        ("g_zero", "xt", "width", "loess"), ("g_dense", "xfew", "width", "loess"), ("g_neg", "xt", "width", None),
    ]:
        exp["trend"].append(trend(a, gene, x, binning, fit))
    exp["dots"].append(dots(a, ["g_dense", "g_sparse", "g_zero", "g_const", "g_ties", "g_one", "g_neg"], "grp"))
    exp["dots"].append(dots(a, ["g_trend", "g_one"], "tiny"))
    exp["dots"].append(dots(a, ["g_dense", "g_sparse"], "t12"))
    with open(os.path.join(out, "genes-parity.expected.json"), "w") as f:
        json.dump(clean(exp), f)
    print("genes parity store:", p)


if __name__ == "__main__":
    main()
