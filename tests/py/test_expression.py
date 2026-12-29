"""Layer roles (sclab_web.expression): what X and the layers hold, read from a sample of rows before the open; the
roles and Analyze with at open (dataset.open / view / load); the steps Layer roles and Transform layer after; the
generated code. Synthetic data."""

from __future__ import annotations

import json
import os
import subprocess
import sys

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import expression, rpc

N, G = 400, 60


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def fail(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert not r["ok"], r
    return r["error"]


def _counts(seed=0):
    rng = np.random.default_rng(seed)
    c = rng.poisson(2.0, (N, G)).astype(np.float64)
    c[:, 0] = np.maximum(c[:, 0], 1)  # no empty cell
    return c


def _lognorm(c, target=1e4):
    return np.log1p(c / c.sum(1, keepdims=True) * target)


def _fractional(c, frac=0.2, seed=1):
    """``frac`` of the cells with non-integer values before normalization (ambient-corrected, say)."""
    rng = np.random.default_rng(seed)
    f = c.copy()
    rows = rng.random(N) < frac
    f[rows] = f[rows] * rng.uniform(0.31, 0.93, (rows.sum(), G))
    return f, rows


def _scaled(c):
    x = _lognorm(c)
    return (x - x.mean(0)) / (x.std(0) + 1e-9)


def _write(path, layers: dict, x=None, fmt="h5ad", sparse=True):
    a = ad.AnnData(
        X=None if x is None else (sp.csr_matrix(x.astype(np.float32)) if sparse else x.astype(np.float32)),
        obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
        var=pd.DataFrame(index=[f"g{i}" for i in range(G)]),
    )
    for k, m in layers.items():
        a.layers[k] = sp.csr_matrix(m.astype(np.float32)) if sparse else m.astype(np.float32)
    out = str(path / f"f.{fmt}")
    a.write_h5ad(out) if fmt == "h5ad" else a.write_zarr(out)
    return out


@pytest.fixture(autouse=True)
def clean():
    call("dataset.close")
    yield
    call("dataset.close")


@pytest.fixture
def mixed(tmp_path):
    """No X; an integer layer, a reversible one, one 20% fractional, a scaled one."""
    c = _counts()
    f, rows = _fractional(c)
    path = _write(tmp_path, {"raw": c, "logcounts": _lognorm(c), "partial": _lognorm(f), "scaled": _scaled(c)})
    return path, c, rows


def _kinds(info):
    return {e["name"]: e for e in info["expression"]["layers"]}


# ---------------------------------------------------------------- detection


@pytest.mark.parametrize("fmt", ["h5ad", "zarr"])
@pytest.mark.parametrize("sparse", [True, False])
def test_detection_kinds(tmp_path, fmt, sparse):
    c = _counts()
    f, rows = _fractional(c)
    path = _write(tmp_path, {"raw": c, "logcounts": _lognorm(c), "partial": _lognorm(f), "scaled": _scaled(c)},
                  fmt=fmt, sparse=sparse)
    k = _kinds(call("dataset.inspect", path=path))
    assert set(k) == {"raw", "logcounts", "partial", "scaled"}  # no X: none listed
    assert k["raw"]["kind"] == "counts" and k["raw"]["label"] == "Integer counts"
    lc = k["logcounts"]
    assert lc["kind"] == "lognorm_reversible" and lc["label"] == "Log-normalized · reversible"
    assert lc["reversible_fraction"] == 1.0 and lc["target_sum"] == 10000.0
    assert (lc["n_exact"], lc["n_cells"]) == (N, N) and "exact_estimated" not in lc
    p = k["partial"]
    assert p["kind"] == "lognorm_reversible" and abs(p["reversible_fraction"] - 0.8) < 0.06
    assert p["n_exact"] == N - rows.sum()  # every cell read: exact
    assert k["scaled"]["kind"] == "other" and k["scaled"]["label"] == "Scaled or other"


def test_lognorm_not_reversible(tmp_path):
    rng = np.random.default_rng(3)
    v = rng.gamma(2.0, 1.0, (N, G)) * (rng.random((N, G)) < 0.5)  # continuous, no counts behind it
    path = _write(tmp_path, {"ln": _lognorm(v + 1e-3)}, x=_lognorm(v + 1e-3))
    e = call("dataset.inspect", path=path)["expression"]
    assert e["layers"][0]["name"] == "X" and e["layers"][0]["kind"] == "lognorm"
    assert e["layers"][0]["label"] == "Log-normalized" and e["layers"][0]["target_sum"] == 10000.0
    # X next to another matrix and an unknown name: nothing inferred, Decide later
    assert e["show"] and e["roles"] == {} and e["analyze"] is None


def test_k_counts_smallest_value(tmp_path):
    # cells whose smallest count is 2..5 invert with that k
    c = _counts() + 2  # every count >= 2; odd and even ones, so k = 1 does not fit
    k = _kinds(call("dataset.inspect", path=_write(tmp_path, {"ln": _lognorm(c)})))
    assert k["ln"]["kind"] == "lognorm_reversible" and k["ln"]["reversible_fraction"] == 1.0
    m, exact = expression.rebuild_counts(sp.csr_matrix(_lognorm(c).astype(np.float32)))
    assert exact.all() and np.array_equal(m.toarray(), c)


def test_fractional_counts_not_exact():
    # multi-mapped style: counts in thirds (the smallest a whole count) over a ~4M library; float32 log data can't
    # resolve a third there, so the relative tolerance (2e-6 * q, ~0.04 at the top) must not pass them as exact
    rng = np.random.default_rng(7)
    thirds = (np.exp(rng.normal(6.5, 2.0, (20, 3000))).astype(int) + 4) * (rng.random((20, 3000)) < 0.9)
    thirds[:, 0] = 3
    frac = sp.csr_matrix(_lognorm(thirds / 3.0).astype(np.float32))
    assert (thirds / 3.0).sum(1).min() > 1e6
    ns = {}
    exec(expression.HELPERS["rebuild"], ns)
    assert not expression.rebuild_counts(frac)[1].any()
    assert not ns["rebuild_counts"](frac)[1].any()
    whole = sp.csr_matrix(_lognorm(_counts()).astype(np.float32))
    assert expression.rebuild_counts(whole)[1].all() and ns["rebuild_counts"](whole)[1].all()


def test_helper_matches_rebuild_counts(mixed):
    path, _, _ = mixed
    m = ad.read_h5ad(path).layers["partial"]
    ns = {}
    exec(expression.HELPERS["rebuild"], ns)
    a, ea = expression.rebuild_counts(m)
    b, eb = ns["rebuild_counts"](m)
    assert np.array_equal(a.toarray(), b.toarray()) and np.array_equal(ea, eb)


# ---------------------------------------------------------------- the suggested roles


def test_suggested_roles(mixed):
    path, _, _ = mixed
    e = call("dataset.inspect", path=path)["expression"]
    assert e["has_x"] is False and e["show"] and e["from_sclab"] is False
    # name and content agree: raw, logcounts, scaled; "partial" (an unknown name) unset
    assert e["roles"] == {"raw": "counts", "logcounts": "lognorm", "scaled": "scaled"}
    assert e["analyze"] == "logcounts"  # the inferred Log-normalized layer
    assert {l["name"]: l.get("hint") for l in e["layers"]} == {"raw": "name", "logcounts": "name", "partial": None,
                                                                "scaled": "name"}


def test_suggestions_one_raw_counts(tmp_path):
    c = _counts()
    # X integer counts next to layers: the section; the layer named "counts" is Raw counts, X and "other" unset
    e = call("dataset.inspect", path=_write(tmp_path, {"counts": c, "other": c}, x=c))["expression"]
    assert e["show"] is True
    assert e["roles"] == {"counts": "counts"} and e["analyze"] == "counts"
    # only a scaled X: nothing to analyze by default (Decide later)
    e = call("dataset.inspect", path=_write(tmp_path, {}, x=_scaled(c)))["expression"]
    assert e["show"] and e["roles"] == {} and e["analyze"] is None


# ---------------------------------------------------------------- the inference matrix (names and content)


def _infer(tmp_path, layers: dict, x=None, raw=None):
    """dataset.inspect's expression of a file with ``layers``, ``x`` and an adata.raw (``raw``: (matrix, gene names))."""
    a = ad.AnnData(
        X=None if x is None else sp.csr_matrix(x.astype(np.float32)),
        obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
        var=pd.DataFrame(index=[f"g{i}" for i in range(G)]),
    )
    for k, m in layers.items():
        a.layers[k] = sp.csr_matrix(m.astype(np.float32))
    if raw is not None:
        m, genes = raw
        r = ad.AnnData(sp.csr_matrix(m.astype(np.float32)), obs=a.obs.copy(), var=pd.DataFrame(index=genes))
        a.raw = r
    out = tmp_path / f"i{len(list(tmp_path.iterdir()))}.h5ad"
    a.write_h5ad(out)
    return str(out), call("dataset.inspect", path=str(out))["expression"]


def _rows(e):
    return {l["name"]: (l.get("hint"), l.get("conflict")) for l in e["layers"]}


def test_infer_x_alone(tmp_path):
    c = _counts()
    _, e = _infer(tmp_path, {}, x=c)
    assert e["roles"] == {"X": "counts"} and e["analyze"] == "X" and _rows(e) == {"X": ("content", None)}
    assert e["show"] is False  # integer X alone: no section, as before
    _, e = _infer(tmp_path, {}, x=_lognorm(c))
    assert e["roles"] == {"X": "lognorm"} and e["analyze"] == "X" and e["show"] and _rows(e)["X"] == ("content", None)


def test_infer_counts_and_logcounts(tmp_path):
    c = _counts()
    _, e = _infer(tmp_path, {"counts": c, "logcounts": _lognorm(c)})
    assert e["roles"] == {"counts": "counts", "logcounts": "lognorm"} and e["analyze"] == "logcounts"
    assert _rows(e) == {"counts": ("name", None), "logcounts": ("name", None)}


def test_infer_seurat(tmp_path):
    c = _counts()
    _, e = _infer(tmp_path, {"counts": c, "data": _lognorm(c), "scale.data": _scaled(c)}, x=_lognorm(c))
    assert e["roles"] == {"counts": "counts", "data": "lognorm", "scale.data": "scaled"} and e["analyze"] == "data"
    assert _rows(e)["X"] == (None, None)  # X never inferred next to other matrices


def test_infer_names_case_and_separators(tmp_path):
    c = _counts()
    _, e = _infer(tmp_path, {"Raw-Counts": c, "Log.Norm": _lognorm(c), "Z_Score": _scaled(c)})
    assert e["roles"] == {"Raw-Counts": "counts", "Log.Norm": "lognorm", "Z_Score": "scaled"}


def test_infer_velocity_never_counts(tmp_path):
    c = _counts()
    _, e = _infer(tmp_path, {"spliced": c, "unspliced": _counts(1), "ambiguous": _counts(2)}, x=c)
    # the velocity layers never; X, the one other integer matrix, Raw counts from its content (scVelo's layout)
    assert e["roles"] == {"X": "counts"} and e["analyze"] == "X"
    assert _rows(e) == {"X": ("content", None), "spliced": (None, None), "unspliced": (None, None),
                        "ambiguous": (None, None)}
    _, e = _infer(tmp_path, {"spliced": c, "unspliced": _counts(1), "logcounts": _lognorm(c)}, x=c)
    assert e["roles"] == {"logcounts": "lognorm"} and e["analyze"] == "logcounts"


def test_infer_counts_not_whole(tmp_path):
    c = _counts()
    _, e = _infer(tmp_path, {"counts": _lognorm(c), "lognorm": c})
    assert e["roles"] == {} and e["analyze"] is None
    assert _rows(e) == {"counts": (None, "Named counts · not whole numbers"), "lognorm": (None, "Named lognorm · whole numbers")}
    _, e = _infer(tmp_path, {"scaled": _lognorm(c), "logcounts": _scaled(c)})
    assert _rows(e) == {"scaled": (None, "Named scaled · no negative values"),
                        "logcounts": (None, "Named logcounts · negative values")}


def test_infer_two_named_counts(tmp_path):
    c = _counts()
    _, e = _infer(tmp_path, {"counts": c, "umi": _counts(1), "logcounts": _lognorm(c)})
    assert e["roles"] == {"logcounts": "lognorm"} and e["analyze"] == "logcounts"
    assert _rows(e)["counts"] == (None, None) and _rows(e)["umi"] == (None, None)


def test_infer_x_int_and_a_lognorm_layer(tmp_path):
    c = _counts()
    for name in ("logcounts", "log1p"):
        _, e = _infer(tmp_path, {name: _lognorm(c)}, x=c)
        assert e["show"] and e["roles"] == {name: "lognorm"} and e["analyze"] == name  # X unset
        assert _rows(e) == {"X": (None, None), name: ("name", None)}
    _, e = _infer(tmp_path, {"counts": c}, x=c)  # integer X + integer "counts": counts the layer, X unset
    assert e["roles"] == {"counts": "counts"} and e["analyze"] == "counts" and _rows(e)["X"] == (None, None)


def test_infer_unknown_names(tmp_path):
    c = _counts()
    _, e = _infer(tmp_path, {"foo": c, "bar": _lognorm(c)})
    assert e["roles"] == {} and e["analyze"] is None and e["show"]


# ---------------------------------------------------------------- roles from content next to other matrices


GENES = [f"g{i}" for i in range(G)]


def _cxg_x(c, dropped=5, seed=11):
    """CELLxGENE-style X that neither inverts exactly nor sums to a constant: counts made non-integer (ambient-corrected),
    normalized to 1e4 per cell with ``dropped`` low-expression genes, then those genes dropped (as CELLxGENE keeps only
    its reference genes): the expm1 row sums sit at or just under 1e4."""
    rng = np.random.default_rng(seed)
    full = np.hstack([c, rng.poisson(0.02, (N, dropped)).astype(np.float64)])
    full = full * rng.uniform(0.31, 0.93, full.shape)
    return _lognorm(full)[:, :G]


def test_kind_under_ceiling():
    c = _counts()
    m = sp.csr_matrix(_cxg_x(c).astype(np.float32))
    sums = np.expm1(m.toarray().astype(np.float64)).sum(1)
    assert sums.max() <= 1e4 * 1.001 and sums.min() < 1e4 * 0.99  # not constant: the old rule said "other"
    assert expression._classify_csr(m.data, m.indptr) == {"kind": "lognorm", "target_sum": None}


def test_kind_log2():
    # scater's logNormCounts: log2(counts / size factor + 1)
    c = _counts()
    x = np.log2(1 + c / (c.sum(1, keepdims=True) / c.sum(1).mean()))
    m = sp.csr_matrix(x.astype(np.float32))
    assert expression._classify_csr(m.data, m.indptr) == {"kind": "lognorm", "target_sum": None, "log_base": 2}


@pytest.mark.parametrize("what", ["cpm", "cp10k", "sqrt", "fractional"])
def test_kind_not_log(what):
    # scaled but not logged (expm1 overflowed and passed as reversible before), sqrt counts, non-integer counts
    c = _counts()
    rng = np.random.default_rng(2)
    x = {"cpm": c / c.sum(1, keepdims=True) * 1e6, "cp10k": c / c.sum(1, keepdims=True) * 1e4, "sqrt": np.sqrt(c),
         "fractional": c * rng.uniform(0.31, 0.93, c.shape)}[what]
    m = sp.csr_matrix(x.astype(np.float32))
    assert expression._classify_csr(m.data, m.indptr)["kind"] == "other"


@pytest.mark.parametrize("what", ["proportions", "proportions_trimmed", "proportions_f64", "minmax"])
def test_kind_normalized_not_logged(what):
    # counts / total with no log (row sums 1), the same with genes dropped after (no value past 1), data in [0, 1]:
    # never Log-normalized (the near-constant expm1 sums passed them before)
    c = _counts()
    p = c / c.sum(1, keepdims=True)
    x = {"proportions": p, "proportions_trimmed": p[:, : G - 5], "proportions_f64": p, "minmax": c / c.max()}[what]
    m = sp.csr_matrix(x if what == "proportions_f64" else x.astype(np.float32))
    assert expression._classify_csr(m.data, m.indptr) == {"kind": "other"}


def test_kind_log_data_still_log():
    # the other way: log data keeps its kind next to the guard (log1p of proportions inverts exactly: a log signature)
    c = _counts()
    for x, kind in ((_lognorm(c), "lognorm_reversible"), (_lognorm(c, target=1.0), "lognorm_reversible"), (_cxg_x(c), "lognorm")):
        m = sp.csr_matrix(x.astype(np.float32))
        assert expression._classify_csr(m.data, m.indptr)["kind"] == kind
    x = np.log2(1 + c / (c.sum(1, keepdims=True) / c.sum(1).mean()))
    m = sp.csr_matrix(x.astype(np.float32))
    assert expression._classify_csr(m.data, m.indptr)["kind"] == "lognorm"


def test_infer_cellxgene(tmp_path):
    # adata.raw integer counts, X log-normalized (reversible, or under a ceiling): raw Raw counts, X Log-normalized
    c = _counts()
    for x, kind in ((_lognorm(c), "lognorm_reversible"), (_cxg_x(c), "lognorm")):
        _, e = _infer(tmp_path, {}, x=x, raw=(c, GENES))
        assert e["layers"][0]["kind"] == kind
        assert e["roles"] == {"raw": "counts", "X": "lognorm"} and e["analyze"] == "X" and e["show"]
        assert _rows(e) == {"X": ("content", None), "raw": ("content", None)}
    # a layer Log-normalized by name: X stays unset, raw still Raw counts
    _, e = _infer(tmp_path, {"logcounts": _lognorm(c)}, x=_cxg_x(c), raw=(c, GENES))
    assert e["roles"] == {"logcounts": "lognorm", "raw": "counts"} and e["analyze"] == "logcounts"
    assert _rows(e)["X"] == (None, None)
    # X not log data (CPM, proportions, scaled), or X integer too: nothing from content
    for x in (c / c.sum(1, keepdims=True) * 1e6, c / c.sum(1, keepdims=True), _scaled(c), c):
        _, e = _infer(tmp_path, {}, x=x, raw=(c, GENES))
        assert e["roles"] == {} and e["analyze"] is None


def test_open_cellxgene_no_dialog(tmp_path):
    # an open with no dialog applies them: adata.raw becomes the counts layer (a reference), X analyzed
    c = _counts()
    path, _ = _infer(tmp_path, {}, x=_cxg_x(c), raw=(c, GENES))
    s = call("dataset.open", path=path, name=os.path.basename(path))
    assert s["expression"]["roles"] == {"raw": "counts", "X": "lognorm"} and s["expression"]["analyze"] == "X"
    a = rpc.S.adata
    assert a.layers["raw"] is a.raw.X and rpc.S.session.dataset.counts_layer == "raw"
    assert call("step.panel_state", step="qc")["reason"] is None


def test_infer_x_counts_next_to_velocity(tmp_path):
    # scVelo's layout: X integer, spliced / unspliced integer (velocity, never Raw counts): X Raw counts
    c = _counts()
    path, e = _infer(tmp_path, {"spliced": _counts(1), "unspliced": _counts(2)}, x=c)
    assert e["roles"] == {"X": "counts"} and e["analyze"] == "X" and _rows(e)["X"] == ("content", None)
    s = call("dataset.open", path=path, name=os.path.basename(path))
    assert "open_warnings" not in s and s["expression"]["counts_layer"] == "counts"
    assert call("step.panel_state", step="qc")["reason"] is None
    # another integer matrix that isn't velocity, or adata.raw with counts: two candidates, X unset
    for layers, raw in (({"foo": _counts(1)}, None), ({"spliced": _counts(1)}, (c, GENES))):
        _, e = _infer(tmp_path, layers, x=c, raw=raw)
        assert e["roles"] == {} and e["analyze"] is None and _rows(e)["X"] == (None, None)


def test_content_roles_not_for_files_saved_by_sclab(tmp_path):
    # saved by sclab: no section and nothing applied at open, as before
    c = _counts()
    for layers, x, raw in (({}, _cxg_x(c), (c, GENES)), ({"spliced": _counts(1)}, c, None)):
        path, _ = _infer(tmp_path, layers, x=x, raw=raw)
        a = ad.read_h5ad(path)
        a.uns["sclab"] = {"history": "[]"}
        a.write_h5ad(path)
        e = call("dataset.inspect", path=path)["expression"]
        assert e["from_sclab"] is True and e["show"] is False
        s = call("dataset.open", path=path, name=os.path.basename(path))
        assert "expression" not in s
        call("dataset.close")


# ---------------------------------------------------------------- adata.raw


def test_raw_same_genes_a_row(tmp_path):
    c = _counts()
    path, e = _infer(tmp_path, {}, x=_lognorm(c), raw=(c, GENES))
    assert [(l["name"], l.get("raw", False), l["kind"]) for l in e["layers"]] == [("X", False, "lognorm_reversible"),
                                                                                  ("raw", True, "counts")]
    # CELLxGENE's layout, from content: adata.raw Raw counts, X Log-normalized
    assert e["roles"] == {"raw": "counts", "X": "lognorm"} and e["analyze"] == "X" and "raw_other" not in e
    assert _rows(e) == {"X": ("content", None), "raw": ("content", None)}
    s = call("dataset.open", path=path, name=os.path.basename(path), roles={"X": "lognorm", "raw": "counts"}, analyze="X")
    a = rpc.S.adata
    assert "raw" in a.layers and a.layers["raw"] is a.raw.X  # adata.raw as a layer, by reference
    assert s["expression"]["counts_layer"] == "raw" and rpc.S.session.dataset.counts_layer == "raw"
    code = call("session.code")["code"]
    assert 'adata.layers["raw"] = adata.raw.X' in code
    _same(_run_code(code, tmp_path, str(tmp_path / "out.npz")), a)
    # the step lists it as the layer now, once
    ps = call("step.panel_state", step=expression.ROLES_STEP)
    assert [m["name"] for m in ps["layer_roles"]["matrices"]] == ["X", "raw"]


def test_roles_panel_for_link_roles(tmp_path):
    # a link's roles are checked against the step's matrices (a Zarr at an address: inspect reads none): each with its
    # negative flag, the panel with has_x and recorded (urlArgs stepInfo)
    c = _counts()
    path, _ = _infer(tmp_path, {"scaled": _scaled(c)}, x=_lognorm(c))
    from sclab.io import write_web_zarr

    store = str(tmp_path / "link.zarr")
    write_web_zarr(ad.read_h5ad(path), store)
    call("dataset.view", path=store, name="link")  # view only, nothing recorded
    lr = call("step.panel_state", step=expression.ROLES_STEP)["layer_roles"]
    neg = {m["name"]: m.get("negative") for m in lr["matrices"]}
    assert neg["scaled"] is True and not neg["X"]
    assert lr["has_x"] is True and lr["recorded"] is False  # write_web_zarr's store: saved by sclab, no roles recorded
    call("dataset.close")
    call("dataset.open", path=path, name=os.path.basename(path), roles={"X": "lognorm", "scaled": "scaled"}, analyze="X")
    lr = call("step.panel_state", step=expression.ROLES_STEP)["layer_roles"]
    assert lr["recorded"] is True  # roles recorded: a link's are not used


def test_raw_analyzed(tmp_path):
    c = _counts()
    path, _ = _infer(tmp_path, {}, x=_scaled(c), raw=(_lognorm(c), GENES))
    call("dataset.open", path=path, name=os.path.basename(path), roles={"X": "scaled", "raw": "lognorm"}, analyze="raw")
    a = rpc.S.adata
    assert a.X is a.layers["raw"] and expression.X_FILE in a.layers


def test_raw_ignored_not_a_layer(tmp_path):
    c = _counts()
    path, _ = _infer(tmp_path, {"counts": c}, x=_lognorm(c), raw=(c, GENES))
    call("dataset.open", path=path, name=os.path.basename(path), roles={"X": "lognorm", "counts": "counts"}, analyze="X")
    assert "raw" not in rpc.S.adata.layers
    ps = call("step.panel_state", step=expression.ROLES_STEP)
    assert [m["name"] for m in ps["layer_roles"]["matrices"]] == ["X", "counts", "raw"]
    r = call("step.run", step=expression.ROLES_STEP, params={"roles": {"X": "lognorm", "raw": "counts"}, "analyze": "X"})
    assert rpc.S.adata.layers["raw"] is rpc.S.adata.raw.X and r["entry"]["params"]["raw_layer"] == "raw"


def test_raw_named_layer_and_adata_raw(tmp_path):
    c = _counts()
    _, e = _infer(tmp_path, {"raw": c}, x=_lognorm(c), raw=(_counts(3), GENES))
    assert [l["name"] for l in e["layers"]] == ["X", "raw", "raw_2"] and e["roles"] == {"raw": "counts"}


def test_raw_other_genes_not_usable(tmp_path):
    c = _counts()
    big = np.hstack([c, _counts(4)])
    path, e = _infer(tmp_path, {}, x=_lognorm(c), raw=(big, [f"h{i}" for i in range(2 * G)]))
    assert [l["name"] for l in e["layers"]] == ["X"] and e["raw_other"] == {"name": "raw", "n_vars": 2 * G}
    assert "Unknown" not in str(fail("dataset.open", path=path, name=os.path.basename(path), roles={"raw": "counts"}, analyze="X"))
    call("dataset.open", path=path, name=os.path.basename(path), roles={"X": "lognorm"}, analyze="X")
    assert call("step.panel_state", step=expression.ROLES_STEP)["layer_roles"]["raw_other"] == {"name": "raw",
                                                                                                "n_vars": 2 * G}


def test_no_section_for_files_saved_by_sclab(tmp_path):
    c = _counts()
    path = _write(tmp_path, {"logcounts": _lognorm(c)}, x=_lognorm(c))
    a = ad.read_h5ad(path)
    a.uns["sclab"] = {"history": "[]"}
    a.write_h5ad(path)
    e = call("dataset.inspect", path=path)["expression"]
    assert e["from_sclab"] is True and e["show"] is False


def test_x_counts_as_before(tmp_path):
    c = _counts()
    path = _write(tmp_path, {}, x=c)  # X alone: no roles (sclab's way)
    s = call("dataset.open", path=path, name="f.h5ad")
    assert "expression" not in s and "open_warnings" not in s
    assert "counts" in rpc.S.adata.layers  # sclab's copy of the integer X, as before


def test_no_dialog_applies_only_confident_roles(tmp_path):
    # integer X + "logcounts", opened with no dialog: logcounts Log-normalized and analyzed; X (no name) unset, kept
    c = _counts()
    s = call("dataset.open", path=_write(tmp_path, {"logcounts": _lognorm(c)}, x=c), name="f.h5ad")
    assert "open_warnings" not in s and "roles_pending" not in s
    assert s["expression"]["roles"] == {"logcounts": "lognorm"} and s["expression"]["counts_layer"] is None
    a = rpc.S.adata
    assert a.X is a.layers["logcounts"] and expression.X_FILE in a.layers and "counts" not in a.layers
    assert call("step.panel_state", step="qc")["reason"] == expression.NEEDS_COUNTS  # the existing reason
    # a file saved by sclab: never inferred
    call("dataset.close")
    a = ad.read_h5ad(_write(tmp_path, {"logcounts": _lognorm(c)}, x=c))
    a.uns["sclab"] = {"history": "[]"}
    a.write_h5ad(tmp_path / "s.h5ad")
    s = call("dataset.open", path=str(tmp_path / "s.h5ad"), name="s.h5ad")
    assert "expression" not in s and rpc.S.adata.layers["logcounts"] is not rpc.S.adata.X


# ---------------------------------------------------------------- the roles at open


ROLES = {"raw": "counts", "logcounts": "lognorm", "partial": "lognorm", "scaled": "ignore"}


def test_open_with_roles(mixed):
    path, c, _ = mixed
    s = call("dataset.open", path=path, name="f.h5ad", roles=ROLES, analyze="logcounts")
    assert "open_warnings" not in s and "roles_pending" not in s  # chosen in the size check: no toast
    e = s["expression"]
    assert e["roles"] == ROLES and e["analyze"] == "logcounts" and e["counts_layer"] == "raw"
    assert e["text"] == "analyze with logcounts · raw counts: raw" and e["open"]["text"] == e["text"]
    assert e["open"]["roles"] == ROLES and e["open"]["analyze"] == "logcounts"
    a = rpc.S.adata
    assert a.X is a.layers["logcounts"]  # a reference, no copy
    assert rpc.S.session.dataset.counts_layer == "raw" and "counts" not in a.layers  # nothing made up


def test_open_keeps_the_file_x(tmp_path):
    c = _counts()
    path = _write(tmp_path, {"lognorm": _lognorm(c)}, x=_scaled(c))
    s = call("dataset.open", path=path, name="f.h5ad", roles={"X": "scaled", "lognorm": "lognorm"}, analyze="lognorm")
    a = rpc.S.adata
    assert a.X is a.layers["lognorm"] and expression.X_FILE in a.layers  # the file's X, by reference
    assert s["expression"]["roles"] == {"X_file": "scaled", "lognorm": "lognorm"}
    assert s["expression"]["counts_layer"] is None
    assert call("step.panel_state", step="qc")["reason"] == expression.NEEDS_COUNTS
    assert "counts" not in a.layers  # sclab didn't copy the log data into a counts layer


def test_open_x_raw_counts_role(tmp_path):
    c = _counts()
    path = _write(tmp_path, {"lognorm": _lognorm(c)}, x=c + 0.25)  # not whole numbers: the user's word goes
    s = call("dataset.open", path=path, name="f.h5ad", roles={"X": "counts", "lognorm": "lognorm"}, analyze="X")
    assert s["expression"]["counts_layer"] == "counts"
    assert np.allclose(rpc.S.adata.layers["counts"].toarray(), c + 0.25)


def test_open_decide_later(tmp_path):
    c = _counts()
    path = _write(tmp_path, {"lognorm": _lognorm(c)}, x=_scaled(c))
    s = call("dataset.open", path=path, name="f.h5ad", roles={"X": "ignore", "lognorm": "lognorm"}, analyze=None)
    assert s["roles_pending"] is True and "open_warnings" not in s  # chosen: no toast
    assert rpc.S.adata.X is None and s["expression"]["open"]["analyze"] is None
    ps = call("step.panel_state", step=expression.ROLES_STEP)
    assert ps["params"]["roles"]["value"] == {"X": "ignore", "lognorm": "lognorm"}
    assert [v for _, v in ps["params"]["analyze"]["options"]] == ["X", "lognorm"]


def test_bad_roles(mixed):
    path, _, _ = mixed
    assert "No layer nope" in fail("dataset.open", path=path, name="f.h5ad", roles={"nope": "counts"}, analyze="raw")["message"]
    two = {"raw": "counts", "partial": "counts"}
    assert fail("dataset.open", path=path, name="f.h5ad", roles=two, analyze="raw")["message"] == expression.ONE_COUNTS
    bad = {"scaled": "scaled"}
    assert fail("dataset.open", path=path, name="f.h5ad", roles=bad, analyze="scaled")["message"] == expression.ANALYZE_ROLE
    assert rpc.S.adata is None


def test_no_roles_x_not_counts(tmp_path):
    # X log data, no roles chosen (no dialog): "scaled" Scaled, X (unset) stays analyzed, no counts layer made from it
    c = _counts()
    s = call("dataset.open", path=_write(tmp_path, {"scaled": _scaled(c)}, x=_lognorm(c)), name="f.h5ad")
    assert s["expression"]["roles"] == {"scaled": "scaled"} and s["expression"]["analyze"] == "X"
    assert "counts" not in rpc.S.adata.layers
    assert call("step.panel_state", step="qc")["reason"] == expression.NEEDS_COUNTS
    assert fail("step.run", step="qc")["message"] == expression.NEEDS_COUNTS


def test_no_raw_counts_is_none(tmp_path):
    # roles without Raw counts: the Session's counts layer is None (sclab dev67), not a stand-in name; sclab neither
    # copies an integer X nor takes the integer "raw" layer the user ignored
    c = _counts()
    path = _write(tmp_path, {"raw": c, "logcounts": _lognorm(c)}, x=c)
    call("dataset.open", path=path, name="f.h5ad", roles={"X": "lognorm", "raw": "ignore", "logcounts": "ignore"},
         analyze="X")
    assert rpc.S.session.dataset.counts_layer is None and "counts" not in rpc.S.adata.layers
    assert expression.session_counts(rpc.S.adata) is None


def test_sclab_finds_the_counts_layer(tmp_path):
    # no roles (a file saved by sclab: no dialog, sclab's own rule): sclab dev67 takes the one layer whose name and
    # content say raw counts ("umi"), not copied; the Layer roles panel shows it as Raw counts
    c = _counts()
    a = ad.AnnData(sp.csr_matrix(_lognorm(c)), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"g{i}" for i in range(G)]))
    a.layers["umi"] = sp.csr_matrix(c)
    a.uns["sclab"] = {"settings": {"batch_key": ""}}  # saved by sclab: no inferred roles at open
    path = str(tmp_path / "umi.h5ad")
    a.write_h5ad(path)
    s = call("dataset.open", path=path, name="umi.h5ad")
    assert rpc.S.session.dataset.counts_layer == "umi" and "counts" not in rpc.S.adata.layers
    assert "open_warnings" not in s
    ps = call("step.panel_state", step=expression.ROLES_STEP)
    assert ps["params"]["roles"]["value"].get("umi") == "counts"
    assert call("step.panel_state", step="qc")["reason"] is None


def test_sclab_no_raw_warning_toast(tmp_path):
    # several matrices, none clearly raw counts, no roles: sclab dev67 warns; the open's toast says so in the app's words
    c = _counts()
    a = ad.AnnData(sp.csr_matrix(_lognorm(c)), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"g{i}" for i in range(G)]))
    a.layers["spliced"] = sp.csr_matrix(c)
    a.uns["sclab"] = {"settings": {"batch_key": ""}}
    path = str(tmp_path / "vel.h5ad")
    a.write_h5ad(path)
    s = call("dataset.open", path=path, name="vel.h5ad")
    assert s["open_warnings"] == [expression.NO_RAW]
    assert call("step.panel_state", step="qc")["reason"] == expression.NEEDS_COUNTS
    call("step.run", step=expression.ROLES_STEP, params={"roles": {"spliced": "counts"}, "analyze": "X"})
    assert "open_warnings" not in call("dataset.summary") and rpc.S.session.dataset.counts_layer == "spliced"


def test_sclab_cant_tell_mapped():
    a = ad.AnnData(obs=pd.DataFrame(index=list("abcd")), var=pd.DataFrame(index=list("wxyz")))
    a.layers["one"] = np.ones((4, 4), dtype=np.float32)
    a.layers["two"] = np.ones((4, 4), dtype=np.float32) * 2
    with pytest.raises(ValueError, match="^" + expression.CANT_TELL.split(" · ")[0]):
        with rpc._sclab_counts_warnings():
            from sclab.dataset import ensure_x_and_counts

            ensure_x_and_counts(a, "counts")


def test_sclab_reason_mapped():
    for reason in ("Needs a counts layer", "Needs a counts layer: tick 'Override layer' to choose one",
                   "Needs a counts layer: reference batch HVGs are recomputed from it"):
        st = {"reason": reason, "params": {}}
        assert expression.counts_reason(None, "qc", st) == expression.NEEDS_COUNTS, reason


def test_sclab_reason_mapped_per_step(tmp_path, monkeypatch):
    # sclab's "Needs a counts layer" (with a tail for some steps) from each step that reads raw counts
    c = _counts()
    path = _write(tmp_path, {}, x=_lognorm(c))
    a = ad.read_h5ad(path)
    a.obs["batch"] = pd.Categorical(["a", "b"] * (N // 2))
    a.obs["grp"] = pd.Categorical(["x", "y", "z", "w"] * (N // 4))
    a.var["highly_variable"] = np.arange(G) < G // 2
    a.write_h5ad(path)
    call("dataset.open", path=path, name="f.h5ad", roles={"X": "lognorm"}, analyze="X")
    steps = rpc.S.session.processor.steps
    for name in ("Doublet Detection", "Differential Expression"):  # their optional packages: not in the test env
        monkeypatch.setattr(type(steps[name]), "unavailable", lambda self, params, **kw: None)
    cases = [
        ("qc", {}),
        ("preprocess", {}),
        ("doublet_detection", {}),
        ("differential_expression", {"groupby": "grp", "sample_key": "batch", "method": "pseudobulk_limma"}),
        ("pca", {"reference_batch": "a", "mask_var": "highly_variable"}),
    ]
    for step, params in cases:
        assert call("step.panel_state", step=step, params=params)["reason"] == expression.NEEDS_COUNTS, step
    assert call("step.panel_state", step="pca", params={"reference_batch": None})["reason"] is None


def test_no_raw_counts_with_integer_x(tmp_path):
    # roles without Raw counts: no counts layer (sclab dev67's None), here and in the script
    c = _counts()
    path = _write(tmp_path, {"raw": c, "logcounts": _lognorm(c)}, x=c)
    s = call("dataset.open", path=path, name="f.h5ad", roles={"X": "lognorm", "raw": "ignore", "logcounts": "ignore"},
             analyze="X")
    assert s["expression"]["counts_layer"] is None and "counts" not in rpc.S.adata.layers
    assert call("step.panel_state", step="qc")["reason"] == expression.NEEDS_COUNTS
    # Raw counts set later, then a step on them: the script keeps sclab's ensure call, after "counts_layer = None"
    call("step.run", step=expression.ROLES_STEP,
         params={"roles": {"X": "lognorm", "raw": "counts", "logcounts": "ignore"}, "analyze": "X"})
    call("step.run", step="qc", params={"min_counts": 1, "min_genes": 1})
    code = call("session.code")["code"]
    lines = code.split("\n")
    at = lines.index(expression.ENSURE_CALL)
    assert lines[at - 1].startswith("counts_layer = None")
    assert "counts" not in rpc.S.adata.layers
    _same(_run_code(code, tmp_path, str(tmp_path / "out.npz")), rpc.S.adata)


def test_check_x():
    a = ad.AnnData(obs=pd.DataFrame(index=["c0", "c1"]), var=pd.DataFrame(index=["g0"]))
    with pytest.raises(ValueError, match=expression.NO_ANALYZE):
        expression.check_x(a, False)
    expression.check_x(a, True)  # lazy: X is in its store


def test_needs_lognorm(mixed):
    # Analyze with raw data called Log-normalized, no Raw counts: PCA can't run, Preprocess can't make log data
    path, _, _ = mixed
    call("dataset.open", path=path, name="f.h5ad", roles={"raw": "lognorm"}, analyze="raw")
    assert call("step.panel_state", step="pca")["reason"] == expression.NEEDS_LOGNORM
    assert call("step.panel_state", step="qc")["reason"] == expression.NEEDS_COUNTS


def test_snapshot_keeps_the_roles(mixed, tmp_path):
    path, _, _ = mixed
    call("dataset.open", path=path, name="f.h5ad", roles=ROLES, analyze="logcounts")
    snap = str(tmp_path / "snap.h5ad")
    call("snapshot.write", path=snap)
    s = call("snapshot.read", path=snap)
    assert s["expression"]["roles"] == ROLES and s["expression"]["counts_layer"] == "raw"
    a = rpc.S.adata
    assert a.X is a.layers["logcounts"]  # one matrix again, not two copies
    assert rpc.S.session.dataset.counts_layer == "raw"
    # a dataset moved between backends: the choice sent again is applied in it already, not twice
    s = call("dataset.open", path=snap, name="f.h5ad", roles={"raw": "ignore", "partial": "counts"}, analyze="partial")
    assert s["expression"]["roles"] == ROLES and rpc.S.session.dataset.counts_layer == "raw"


def test_zarr_view_then_load_with_roles(tmp_path):
    c = _counts()
    path = _write(tmp_path, {"logcounts": _lognorm(c), "raw": c}, fmt="zarr")
    v = call("dataset.view", path=path, name="f.zarr", roles={"logcounts": "lognorm", "raw": "counts"}, analyze="logcounts")
    assert v["lazy"] is True and "roles_pending" not in v
    s = call("dataset.load")
    assert "open_warnings" not in s and s["expression"]["counts_layer"] == "raw"
    a = rpc.S.adata
    assert a.X is a.layers["logcounts"] and rpc.S.session.dataset.counts_layer == "raw"


def _web_zarr(tmp_path):
    """A web Zarr (gene-major copies of X and both layers): X and "counts" raw counts, "lognorm" log-normalized; a
    group column and a DE result on layer "X" (made up)."""
    from sclab.io import write_web_zarr

    c = _counts()
    a = ad.AnnData(X=sp.csr_matrix(c.astype(np.float32)),
                   obs=pd.DataFrame({"grp": pd.Categorical(np.where(np.arange(N) % 3 == 0, "A", "B"))},
                                    index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"g{i}" for i in range(G)]),
                   layers={"counts": sp.csr_matrix(c.astype(np.float32)),
                           "lognorm": sp.csr_matrix(_lognorm(c).astype(np.float32))})
    t = pd.DataFrame([(f"{g}_vs_rest", f"g{k}", 1.0, 5.0, 1e-6, 1e-5) for g in "AB" for k in range(3)],
                     columns=["contrast", "gene", "logFC", "score", "pval", "padj"])
    a.uns["de_grp"] = {"params": {"method": "wilcoxon", "layer": "X", "group_key": "grp", "condition_group": ["A", "B"],
                                  "reference_group": "rest"}, "table": t}
    path = str(tmp_path / "w.zarr")
    write_web_zarr(a, path, csc_layers=["counts", "lognorm"])
    return path, a


@pytest.mark.parametrize("sent", [None, {"roles": {"counts": "counts", "lognorm": "lognorm"}, "analyze": "lognorm"},
                                  {"roles": {"counts": "counts", "lognorm": "lognorm"}, "analyze": "X"}])
def test_zarr_view_reads_as_loaded(tmp_path, sent):
    # view only reads by the names Load gives: X the analyzed matrix (inferred roles, nothing sent: lognorm), the
    # file's X as "X_file"; a layer by its name. Gene color, Genes tab, dot plot: the same values before and after Load
    path, src = _web_zarr(tmp_path)
    v = call("dataset.view", path=path, name="w.zarr", **(sent or {}))
    analyze = (sent or {}).get("analyze", "lognorm")
    assert v["lazy"] is True
    assert ("X_file" in v["layers"]) == (analyze != "X")
    want = {"X": src.layers[analyze] if analyze != "X" else src.X, "counts": src.layers["counts"],
            "lognorm": src.layers["lognorm"], **({"X_file": src.X} if analyze != "X" else {})}

    def reads():
        out = {}
        for lay in want:
            r = call("plot.color", gene="g4", layer=lay)
            out[lay] = (r["layer"], rpc._BUFFERS["values"].copy())
        call("plot.color", gene="g4")
        out["default"] = rpc._BUFFERS["values"].copy()
        g = call("genes.by_group", gene="g4", groupby="grp")
        out["genes"] = (g["layer"], [(x["group"], x["mean"]) for x in g["groups"]])
        d = call("result.dotplot", key="de_grp")
        out["dot"] = (d["layer"], d["genes"], rpc._BUFFERS["mean"].copy(), rpc._BUFFERS["fraction"].copy())
        return out

    before = reads()
    for lay, m in want.items():
        assert before[lay][0] == lay
        np.testing.assert_allclose(before[lay][1], m[:, 4].toarray().ravel(), rtol=1e-6)
    np.testing.assert_allclose(before["default"], want["X"][:, 4].toarray().ravel(), rtol=1e-6)
    call("dataset.load")
    assert rpc._lazy_store() is None
    after = reads()
    for k in want:
        assert before[k][0] == after[k][0]
        np.testing.assert_allclose(before[k][1], after[k][1], rtol=1e-6)
    np.testing.assert_allclose(before["default"], after["default"], rtol=1e-6)
    assert before["genes"][0] == after["genes"][0] == "X"
    np.testing.assert_allclose([m for _, m in before["genes"][1]], [m for _, m in after["genes"][1]], rtol=1e-5)
    assert before["dot"][:2] == after["dot"][:2]
    np.testing.assert_allclose(before["dot"][2], after["dot"][2], rtol=1e-5)
    np.testing.assert_allclose(before["dot"][3], after["dot"][3], rtol=1e-5)


def test_view_names():
    plan = {"roles": {"counts": "counts", "lognorm": "lognorm"}, "analyze": "lognorm", "explicit": True, "warn": False}
    assert expression.view_names(plan, True, ["counts", "lognorm"]) == {"X": "lognorm", "X_file": "X"}
    assert expression.view_names(plan, True, ["X_file", "lognorm"]) == {"X": "lognorm", "X_file_2": "X"}
    assert expression.view_names(plan, False, ["counts", "lognorm"]) == {"X": "lognorm"}
    # X analyzed: as it is, unless it is Raw counts (Load copies it to a counts layer)
    assert expression.view_names({**plan, "analyze": "X"}, True, ["lognorm"]) == {}
    assert expression.view_names({**plan, "roles": {"X": "counts"}, "analyze": "X"}, True, ["lognorm"]) == {"counts": "X"}
    assert expression.view_names({**plan, "roles": {"X": "counts"}, "analyze": "X"}, True, ["counts"]) == {"counts_X": "X"}
    # nothing to apply at Load: recorded roles (a file saved with them), sclab's way, view only for want of roles
    assert expression.view_names({**plan, "explicit": False}, True, ["lognorm"]) == {}
    assert expression.view_names({"roles": None, "analyze": "X", "explicit": False, "warn": False}, True, []) == {}
    assert expression.view_names({**plan, "analyze": None}, True, ["lognorm"]) == {}
    assert expression.view_names(None, True, []) == {}


def test_zarr_with_x_loads_without_roles(tmp_path):
    c = _counts()
    path = _write(tmp_path, {"scaled": _scaled(c)}, x=_lognorm(c), fmt="zarr")
    call("dataset.view", path=path, name="f.zarr")
    s = call("dataset.load")
    assert "roles_pending" not in s and "counts" not in rpc.S.adata.layers  # nothing faked from the log X


# ---------------------------------------------------------------- the step Layer roles


def test_roles_step_listed(mixed):
    path, _, _ = mixed
    call("dataset.open", path=path, name="f.h5ad", roles=ROLES, analyze="logcounts")
    steps = {s["name"]: s for s in call("steps.list")}
    st = steps[expression.ROLES_STEP]
    assert st["label"] == "Layer roles" and st["run_label"] == "Apply"
    assert steps[expression.TRANSFORM_STEP]["run_label"] == "Create layer"
    ps = call("step.panel_state", step=expression.ROLES_STEP)
    assert ps["params"]["roles"]["value"] == ROLES and ps["params"]["analyze"]["value"] == "logcounts"
    assert sorted(v for _, v in ps["params"]["analyze"]["options"]) == ["logcounts", "partial", "raw"]
    assert sorted(m["name"] for m in ps["layer_roles"]["matrices"]) == ["logcounts", "partial", "raw", "scaled"]
    # options follow the roles being edited; nothing qualifies: Decide later, and Apply says why not
    ps = call("step.panel_state", step=expression.ROLES_STEP, params={"roles": {k: "ignore" for k in ROLES}})
    assert ps["params"]["analyze"]["options"] == [["Decide later", None]] and ps["reason"] == expression.NO_ANALYZE


def test_roles_step_apply(mixed, tmp_path):
    path, c, _ = mixed
    call("dataset.open", path=path, name="f.h5ad", roles=ROLES, analyze="logcounts")
    call("step.run", step="qc")
    new = {"raw": "ignore", "logcounts": "lognorm", "partial": "counts", "scaled": "scaled"}
    r = call("step.run", step=expression.ROLES_STEP, params={"roles": new, "analyze": "partial"})
    assert r["summary"]["expression"]["text"] == "analyze with partial · raw counts: partial"
    a = rpc.S.adata
    assert a.X is a.layers["partial"] and rpc.S.session.dataset.counts_layer == "partial"
    assert r["entry"]["params"]["roles"] == new
    _same(_run_code(call("session.code")["code"], tmp_path, str(tmp_path / "out.npz")), a)


# ---------------------------------------------------------------- the step Transform layer


def _panel(**values):
    return call("step.panel_state", step=expression.TRANSFORM_STEP, params=values)


def test_transform_panel(mixed):
    path, _, rows = mixed
    call("dataset.open", path=path, name="f.h5ad", roles=ROLES, analyze="logcounts")
    ps = _panel()
    v = {k: s["value"] for k, s in ps["params"].items()}
    assert v["source"] == "logcounts" and v["operation"] == "rebuild" and v["new_name"] == "counts" and v["role"] == "counts"
    assert ["logcounts · Log-normalized", "logcounts"] in ps["params"]["source"]["options"]
    assert ps["transform"]["exact_note"] == f"All {N} cells exact" and ps["transform"]["rebuild_reason"] is None
    assert ps["transform"]["adds"].startswith("Adds about ") and ps["transform"]["adds"].endswith(" MB")
    ps = _panel(source="partial", operation="rebuild")
    assert ps["transform"]["exact_note"] == f"{N - rows.sum()} of {N} cells exact · the rest rounded"
    assert ps["params"]["keep_exact"]["visible"] and ps["params"]["keep_exact"]["label"] == f"Keep only the {N - rows.sum()} exact cells"
    ps = _panel(source="raw", operation="rebuild")
    assert ps["reason"] == expression.NEEDS_REVERSIBLE and ps["transform"]["rebuild_reason"] == expression.NEEDS_REVERSIBLE
    ps = _panel(source="logcounts", operation="normalize")
    assert ps["params"]["new_name"]["value"] == "lognorm" and ps["params"]["role"]["value"] == "lognorm"
    assert ps["transform"]["source_note"] == expression.SOURCE_NOT_COUNTS
    ps = _panel(source="raw", operation="normalize")
    assert ps["transform"]["source_note"] is None and ps["params"]["target_sum"]["visible"]
    ps = _panel(source="raw", operation="copy")
    assert ps["params"]["new_name"]["value"] == "raw_copy" and ps["params"]["role"]["value"] == "counts"
    assert _panel(source="raw", operation="copy", new_name="logcounts")["reason"] == expression.NAME_USED
    assert _panel(source="raw", operation="copy", new_name=" ")["reason"] == expression.NAME_REQUIRED
    assert _panel(source="raw", operation="copy", new_name="a b")["reason"] == expression.NAME_CHARS


def test_transform_rebuild_keep_exact(mixed, tmp_path):
    path, c, rows = mixed
    call("dataset.open", path=path, name="f.h5ad", roles=ROLES, analyze="logcounts")
    r = call("step.run", step=expression.TRANSFORM_STEP,
             params={"source": "partial", "operation": "rebuild", "new_name": "rebuilt", "role": "counts", "keep_exact": True})
    p = r["entry"]["params"]
    assert (p["n_exact"], p["n_cells"]) == (N - rows.sum(), N) and r["summary"]["n_obs"] == N - rows.sum()
    a = rpc.S.adata
    assert a.layers["rebuilt"].dtype == np.int32 and sp.issparse(a.layers["rebuilt"])
    assert a.obs["rebuilt_exact"].all()
    assert np.array_equal(a.layers["rebuilt"].toarray(), c[~rows])
    assert rpc.S.session.dataset.counts_layer == "rebuilt"
    assert r["summary"]["expression"]["roles"]["raw"] == "ignore"  # one Raw counts
    _same(_run_code(call("session.code")["code"], tmp_path, str(tmp_path / "out.npz")), a)


def test_transform_normalize_scale_copy(mixed, tmp_path):
    path, c, _ = mixed
    call("dataset.open", path=path, name="f.h5ad", roles=ROLES, analyze="logcounts")
    call("step.run", step=expression.TRANSFORM_STEP,
         params={"source": "raw", "operation": "normalize", "new_name": "ln2", "role": "lognorm", "target_sum": 10000.0})
    a = rpc.S.adata
    assert np.allclose(a.layers["ln2"].toarray(), _lognorm(c), atol=1e-5)
    call("step.run", step=expression.TRANSFORM_STEP,
         params={"source": "ln2", "operation": "scale", "new_name": "sc", "role": "scaled", "zero_center": True, "clip": 2.0})
    x = _lognorm(c)
    want = np.clip((x - x.mean(0)) / x.std(0, ddof=1), -2, 2)
    assert np.allclose(a.layers["sc"], want, atol=1e-4)
    call("step.run", step=expression.TRANSFORM_STEP,
         params={"source": "ln2", "operation": "scale", "new_name": "sc2", "role": "scaled", "zero_center": False, "clip": None})
    assert sp.issparse(a.layers["sc2"]) and np.allclose(a.layers["sc2"].toarray(), x / x.std(0, ddof=1), atol=1e-4)
    r = call("step.run", step=expression.TRANSFORM_STEP,
             params={"source": "scaled", "operation": "copy", "new_name": "scaled_copy", "role": "ignore"})
    assert a.layers["scaled_copy"] is not a.layers["scaled"]
    assert r["summary"]["expression"]["roles"]["scaled_copy"] == "ignore"
    _same(_run_code(call("session.code")["code"], tmp_path, str(tmp_path / "out.npz")), a)


def test_transform_analyze_with(tmp_path):
    c = _counts()
    path = _write(tmp_path, {"c1": c}, x=_scaled(c))  # "c1": no name hint
    call("dataset.open", path=path, name="f.h5ad", roles={"X": "scaled", "c1": "counts"}, analyze="c1")
    call("dataset.close")
    # X kept as the analyzed matrix (no roles): the new layer becomes X, the file's X kept
    call("dataset.open", path=path, name="f.h5ad")
    assert _panel(source="c1", operation="normalize", new_name="ln", role="scaled", analyze=True)["reason"] == expression.ANALYZE_ROLE
    r = call("step.run", step=expression.TRANSFORM_STEP,
             params={"source": "c1", "operation": "normalize", "new_name": "ln", "role": "lognorm", "analyze": True})
    a = rpc.S.adata
    assert a.X is a.layers["ln"] and expression.X_FILE in a.layers
    assert r["summary"]["expression"]["analyze"] == "ln" and r["entry"]["params"]["x_kept"] == expression.X_FILE
    _same(_run_code(call("session.code")["code"], tmp_path, str(tmp_path / "out.npz")), a)


def test_replay_on_the_reopened_file(mixed):
    path, c, rows = mixed
    call("dataset.open", path=path, name="f.h5ad", roles=ROLES, analyze="logcounts")
    call("step.run", step=expression.TRANSFORM_STEP,
         params={"source": "partial", "operation": "rebuild", "new_name": "rebuilt", "role": "counts", "keep_exact": True})
    call("step.run", step=expression.ROLES_STEP,
         params={"roles": {**ROLES, "raw": "ignore", "rebuilt": "counts"}, "analyze": "partial"})
    hist = json.loads(json.dumps(rpc.S.session.processor.step_history, default=str))
    o = call("dataset.summary")["expression"]["open"]
    call("dataset.open", path=path, name="f.h5ad", roles=o["roles"], analyze=o["analyze"], replace=True)
    call("session.replay", entries=hist)
    a = rpc.S.adata
    assert a.n_obs == N - rows.sum() and a.X is a.layers["partial"]
    assert rpc.S.session.dataset.counts_layer == "rebuilt"


def test_replay_after_view_only(tmp_path):
    c = _counts()
    path = _write(tmp_path, {"lc": _lognorm(c)})  # "lc": no name hint, nothing inferred
    call("dataset.open", path=path, name="f.h5ad")
    call("step.run", step=expression.ROLES_STEP, params={"roles": {"lc": "lognorm"}, "analyze": "lc"})
    hist = json.loads(json.dumps(rpc.S.session.processor.step_history, default=str))
    s = call("dataset.open", path=path, name="f.h5ad", replace=True)
    assert s["roles_pending"] is True
    s = call("session.replay", entries=hist)
    assert "roles_pending" not in s and rpc.S.adata.X is rpc.S.adata.layers["lc"]


# ---------------------------------------------------------------- the generated code


def _run_code(code: str, cwd, out: str):
    """Run the generated script in a fresh interpreter in ``cwd`` (the file is read by its name), then save X, the
    layers and the boolean obs columns to ``out`` (.npz)."""
    tail = f"""
import numpy as np, scipy.sparse as sp
d = {{"X": sp.csr_matrix(adata.X).toarray(), "obs_names": np.asarray(adata.obs_names, dtype=str)}}
for k in adata.layers:
    if k is None:  # anndata 0.13: X
        continue
    d["L_" + k] = sp.csr_matrix(adata.layers[k]).toarray()
for k in adata.obs.columns:
    if k.endswith("_exact"):
        d["O_" + k] = adata.obs[k].to_numpy()
d["counts_layer"] = np.asarray(str(globals().get("counts_layer")))
np.savez({json.dumps(out)}, **d)
"""
    env = {**os.environ, "PYTHONPATH": os.pathsep.join(sys.path), "MPLCONFIGDIR": str(cwd)}
    r = subprocess.run([sys.executable, "-c", code + tail], cwd=cwd, env=env, capture_output=True, text=True, timeout=300)
    assert r.returncode == 0, r.stderr[-3000:] + "\n" + code
    return np.load(out)


def _same(saved, a):
    assert np.array_equal(saved["obs_names"], np.asarray(a.obs_names, dtype=str))
    assert np.allclose(saved["X"], sp.csr_matrix(a.X).toarray())
    layers = sorted(k[2:] for k in saved.files if k.startswith("L_"))
    assert layers == sorted(k for k in a.layers.keys() if k is not None)
    for k in layers:
        assert np.allclose(saved["L_" + k], sp.csr_matrix(a.layers[k]).toarray(), atol=1e-6), k
    for k in (k[2:] for k in saved.files if k.startswith("O_")):
        assert np.array_equal(saved["O_" + k], a.obs[k].to_numpy()), k
    if rpc.S.session.dataset.counts_layer is not None and rpc.S.session.dataset.counts_layer in a.layers:
        assert str(saved["counts_layer"]) == rpc.S.session.dataset.counts_layer


@pytest.mark.parametrize(
    "choice",
    [
        {"roles": ROLES, "analyze": "logcounts"},
        {"roles": {**ROLES, "raw": "ignore"}, "analyze": "partial"},
        {},
    ],
)
def test_code_reproduces_the_open(mixed, tmp_path, choice):
    path, _, _ = mixed
    call("dataset.open", path=path, name="f.h5ad", **choice)
    if not choice:  # view only at open: the step sets the roles
        call("step.run", step=expression.ROLES_STEP, params={"roles": ROLES, "analyze": "logcounts"})
    _same(_run_code(call("session.code")["code"], tmp_path, str(tmp_path / "out.npz")), rpc.S.adata)


def test_code_file_x_kept(tmp_path):
    c = _counts()
    path = _write(tmp_path, {"lognorm": _lognorm(c)}, x=c + 0.5)
    call("dataset.open", path=path, name="f.h5ad", roles={"X": "counts", "lognorm": "lognorm"}, analyze="lognorm")
    a = rpc.S.adata
    assert rpc.S.session.dataset.counts_layer == expression.X_FILE and a.X is a.layers["lognorm"]
    _same(_run_code(call("session.code")["code"], tmp_path, str(tmp_path / "out.npz")), a)



@pytest.mark.parametrize(
    "choice",
    [
        {"roles": ROLES, "analyze": "logcounts"},
        {"roles": {**ROLES, "raw": "ignore", "partial": "counts"}, "analyze": "logcounts"},
    ],
)
def test_code_roles_before_sclab_ensure(mixed, tmp_path, choice):
    # a step that uses the counts layer: sclab's script calls ensure_x_and_counts after its load line; X and the
    # counts are in place before it, so it does nothing
    path, _, _ = mixed
    call("dataset.open", path=path, name="f.h5ad", **choice)
    call("step.run", step="qc", params={"min_counts": 1, "min_genes": 1})
    code = call("session.code")["code"]
    lines = code.split("\n")
    at = lines.index(expression.ENSURE_CALL)
    assert max(k for k, ln in enumerate(lines) if ln.startswith("adata.X = ") or ln.startswith("counts_layer = ")) < at
    assert next(k for k, ln in enumerate(lines) if ln.startswith("adata = ")) < at
    # sclab dev76: a chosen counts layer that isn't whole numbers ("partial") warns that it doesn't look like raw counts
    strict = code.replace(expression.ENSURE_CALL, "import warnings\nwith warnings.catch_warnings():\n"
                          "    warnings.simplefilter('error')\n"
                          "    warnings.filterwarnings('ignore', 'Counts layer .* does not look like raw counts')\n    "
                          + expression.ENSURE_CALL)
    _same(_run_code(strict, tmp_path, str(tmp_path / "out.npz")), rpc.S.adata)


def test_code_view_only_then_roles(mixed, tmp_path):
    # view only at open: the header's ensure call would pick a layer as X before the step Layer roles; it goes
    path, _, _ = mixed
    call("dataset.open", path=path, name="f.h5ad", roles={}, analyze=None)
    call("step.run", step=expression.ROLES_STEP, params={"roles": ROLES, "analyze": "logcounts"})
    call("step.run", step="qc", params={"min_counts": 1, "min_genes": 1})
    code = call("session.code")["code"]
    assert expression.ENSURE_CALL not in code
    _same(_run_code(code, tmp_path, str(tmp_path / "out.npz")), rpc.S.adata)


@pytest.mark.parametrize(
    "layers",
    [
        {"counts": "c", "logcounts": "l"},
        {"umi": "c", "data": "l"},
        {"raw_counts": "c", "log1p": "l", "spliced": "c"},
        {"counts": "l", "logcounts": "l"},  # a conflict: "counts" holding log data
        {"counts": "c", "umi": "c"},  # two candidates
        {"spliced": "c", "unspliced": "c"},  # velocity: never Raw counts
        {"mine": "c", "other": "l"},  # names that say nothing
    ],
)
def test_inference_agrees_with_sclab(layers):
    """The app's cautious inference (several matrices) agrees with sclab dev67's strict rule on sclab's names: the
    layer sclab takes as raw counts is the one the app infers Raw counts, and none when sclab finds none. (The app's
    names are a superset: raw.counts, count, rawdata, norm, ...; it passes its choice to sclab, which trusts it.)"""
    import warnings

    from sclab.dataset import ensure_x_and_counts

    c = _counts()
    mats = {"c": sp.csr_matrix(c), "l": sp.csr_matrix(_lognorm(c))}
    a = ad.AnnData(sp.csr_matrix(_lognorm(c)), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"g{i}" for i in range(G)]))
    for k, v in layers.items():
        a.layers[k] = mats[v]
    roles = expression.adata_info(a)["roles"]
    app = next((k for k, r in roles.items() if r == "counts"), None)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        found = ensure_x_and_counts(a.copy(), "absent_name_for_the_test", trust=False)
    assert app == (None if found == "absent_name_for_the_test" else found)
