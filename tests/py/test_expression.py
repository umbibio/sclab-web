"""Expression data (sclab_web.expression): what X and the layers hold, read from a sample of rows before the open;
the choice of X and counts at open (dataset.open / view / load); the step "Expression data" after. Synthetic data."""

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
    assert e["show"] and e["headline"] == "No counts layer found"
    assert e["default_x"] is None and e["default_counts"] == {"none": True}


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
    exec(expression._HELPER, ns)
    assert not expression.rebuild_counts(frac)[1].any()
    assert not ns["rebuild_counts"](frac)[1].any()
    # ordinary integer counts still are exact
    whole = sp.csr_matrix(_lognorm(_counts()).astype(np.float32))
    assert expression.rebuild_counts(whole)[1].all() and ns["rebuild_counts"](whole)[1].all()


def test_section_defaults(mixed):
    path, _, _ = mixed
    e = call("dataset.inspect", path=path)["expression"]
    assert e["has_x"] is False and e["show"] and e["headline"] == "No X in the file"
    assert e["default_x"] == "logcounts" and e["default_counts"] == {"layer": "raw"}


def test_section_rebuild_default(tmp_path):
    c = _counts()
    e = call("dataset.inspect", path=_write(tmp_path, {"scaled": _scaled(c)}, x=_lognorm(c)))["expression"]
    assert e["headline"] == "No counts layer found" and e["default_x"] is None
    assert e["default_counts"] == {"rebuild": "X"}
    e = call("dataset.inspect", path=_write(tmp_path, {"logcounts": _lognorm(c)}))["expression"]
    assert e["headline"] == "No X and no counts layer in the file"
    assert e["default_x"] == "logcounts" and e["default_counts"] == {"rebuild": "logcounts"}


def test_no_section_for_x_counts(tmp_path):
    c = _counts()
    e = call("dataset.inspect", path=_write(tmp_path, {"logcounts": _lognorm(c)}, x=c))["expression"]
    assert e["show"] is False and e["headline"] is None
    s = call("dataset.open", path=_write(tmp_path, {"logcounts": _lognorm(c)}, x=c), name="f.h5ad")
    assert "expression" not in s and "open_warnings" not in s
    assert "counts" in rpc.S.adata.layers  # sclab's copy of the integer X, as before


# ---------------------------------------------------------------- the choice at open


def test_open_counts_layer(mixed):
    path, c, _ = mixed
    s = call("dataset.open", path=path, name="f.h5ad", x_layer="logcounts", counts={"layer": "raw"})
    assert "open_warnings" not in s  # chosen in the size check: no toast
    assert s["expression"]["counts_layer"] == "raw" and s["expression"]["auto"] is False
    assert s["expression"]["text"] == "X ← logcounts · counts ← raw"
    assert s["expression"]["open"]["text"] == "X ← logcounts · counts ← raw"
    a = rpc.S.adata
    assert a.X is a.layers["logcounts"] and rpc.S.session.dataset.counts_layer == "raw"
    assert "counts" not in a.layers


def test_open_rebuild_partial(mixed):
    path, c, rows = mixed
    s = call("dataset.open", path=path, name="f.h5ad", x_layer="partial", counts={"rebuild": "partial"})
    a = rpc.S.adata
    m = a.layers["counts"]
    assert m.dtype == np.int32 and sp.issparse(m)
    exact = a.obs["counts_rebuilt_exact"].to_numpy()
    assert np.array_equal(exact, ~rows)
    assert np.array_equal(m.toarray()[~rows], c[~rows])  # whole numbers back, the cells that invert
    f, _ = _fractional(c)
    lo = np.where(f[rows] > 0, f[rows], np.inf).min(1, keepdims=True)
    approx = np.rint(f[rows] / lo)  # the others: in units of their smallest value, rounded
    assert np.abs(m.toarray()[rows] - approx).max() <= 1
    e = s["expression"]
    assert (e["n_exact"], e["n_cells"]) == (N - rows.sum(), N)
    assert e["text"] == f"X ← partial · counts rebuilt ({N - rows.sum():,} exact)"
    assert rpc.S.session.dataset.counts_layer == "counts"


def test_open_rebuild_keep_exact(mixed):
    path, c, rows = mixed
    s = call("dataset.open", path=path, name="f.h5ad", x_layer="partial", counts={"rebuild": "partial", "keep_exact": True})
    assert s["n_obs"] == N - rows.sum()
    assert rpc.S.adata.obs["counts_rebuilt_exact"].all()
    assert s["expression"]["text"].endswith(f"({N - rows.sum():,} exact, rest dropped)")


def test_open_none(tmp_path):
    c = _counts()
    path = _write(tmp_path, {"scaled": _scaled(c)}, x=_lognorm(c))
    s = call("dataset.open", path=path, name="f.h5ad", x_layer=None, counts={"none": True})
    a = rpc.S.adata
    assert "counts" not in a.layers  # sclab did not copy X into it
    assert s["expression"]["counts_layer"] is None and s["expression"]["text"] == "X kept · no counts"
    for step in ("qc", "preprocess", "doublet_detection"):
        assert call("step.panel_state", step=step)["reason"] == "Needs counts · set them in Expression data", step
    assert call("step.panel_state", step="pca")["reason"] != "Needs counts · set them in Expression data"
    err = fail("step.run", step="qc")
    assert err["message"] == "Needs counts · set them in Expression data"
    assert not rpc.S.session.processor.step_history


def test_default_open_rebuilds_or_none(tmp_path):
    c = _counts()
    s = call("dataset.open", path=_write(tmp_path, {"logcounts": _lognorm(c)}), name="f.h5ad")
    assert s["open_warnings"] == ["No X in the file · using layer logcounts as X · counts rebuilt from logcounts"]
    assert s["expression"]["auto"] is True
    call("dataset.close")
    s = call("dataset.open", path=_write(tmp_path, {}, x=_scaled(c)), name="f.h5ad")
    assert s["open_warnings"] == ["No counts layer found · steps that need counts are off"]
    assert "counts" not in rpc.S.adata.layers


def test_workaround_feature_detected(tmp_path, monkeypatch):
    # the pinned sclab (dev64) copies only raw counts into a missing counts layer: the probe sees it, so with a log X
    # the workaround does nothing; an older sclab that copies any X turns it on
    assert expression.sclab_copies_x() is False
    c = _counts()
    call("dataset.open", path=_write(tmp_path, {}, x=_scaled(c)), name="f.h5ad", counts={"none": True})
    a = rpc.S.adata
    assert "counts" not in a.layers  # sclab did not copy X, no workaround needed
    assert expression.no_copy(a, "counts").on is False
    monkeypatch.setattr(expression, "_COPIES", True)
    assert expression.no_copy(a, "counts").on is True


def test_counts_none_with_integer_x(tmp_path):
    # dev64 still copies an X of raw counts: counts none keeps it from doing so, here and in the generated script
    c = _counts()
    path = _write(tmp_path, {"raw": c, "logcounts": _lognorm(c)}, x=c)
    s = call("dataset.open", path=path, name="f.h5ad", x_layer=None, counts={"none": True})
    assert s["expression"]["counts_layer"] is None and "counts" not in rpc.S.adata.layers
    assert call("step.panel_state", step="qc")["reason"] == "Needs counts · set them in Expression data"
    # counts set later, then a step on them: the script's header has no ensure call (the open had none)
    call("step.run", step="set_expression", params={"x_layer": "X", "counts": "layer:raw"})
    call("step.run", step="qc", params={"min_counts": 1, "min_genes": 1})
    code = call("session.code")["code"]
    assert "counts_layer = " in code and expression.ENSURE_CALL not in code
    assert "counts" not in rpc.S.adata.layers
    _same(_run_code(code, tmp_path, str(tmp_path / "out.npz")), rpc.S.adata)


def test_sclab_reason_mapped():
    for reason in ("Needs a counts layer", "Needs a counts layer: tick 'Override layer' to choose one",
                   "Needs a counts layer: reference batch HVGs are recomputed from it"):
        st = {"reason": reason, "params": {}}
        assert expression.counts_reason(None, "qc", st) == "Needs counts · set them in Expression data", reason


def test_sclab_reason_mapped_per_step(tmp_path, monkeypatch):
    # sclab dev64's "Needs a counts layer" (with a tail for some steps) from each step that reads raw counts
    c = _counts()
    path = _write(tmp_path, {}, x=_lognorm(c))
    a = ad.read_h5ad(path)
    a.obs["batch"] = pd.Categorical(["a", "b"] * (N // 2))
    a.obs["grp"] = pd.Categorical(["x", "y", "z", "w"] * (N // 4))
    a.var["highly_variable"] = np.arange(G) < G // 2
    a.write_h5ad(path)
    call("dataset.open", path=path, name="f.h5ad", x_layer=None, counts={"none": True})
    steps = rpc.S.session.processor.steps
    for name in ("Doublet Detection", "Differential Expression"):  # their optional packages: not in the test env
        monkeypatch.setattr(type(steps[name]), "unavailable", lambda self, params: None)
    cases = [
        ("qc", {}),
        ("preprocess", {}),
        ("doublet_detection", {}),
        ("differential_expression", {"groupby": "grp", "sample_key": "batch", "method": "pseudobulk_limma"}),
        ("pca", {"reference_batch": "a", "mask_var": "highly_variable"}),
    ]
    for step, params in cases:
        assert call("step.panel_state", step=step, params=params)["reason"] == "Needs counts · set them in Expression data", step
    assert call("step.panel_state", step="pca", params={"reference_batch": None})["reason"] is None


def test_check_x():
    a = ad.AnnData(obs=pd.DataFrame(index=["c0", "c1"]), var=pd.DataFrame(index=["g0"]))
    with pytest.raises(ValueError, match="No X in the file"):
        expression.check_x(a, False)
    expression.check_x(a, True)  # lazy: X is in its store


def test_bad_choice(mixed):
    path, _, _ = mixed
    assert "No layer nope" in fail("dataset.open", path=path, name="f.h5ad", x_layer="nope")["message"]
    assert "choose a layer" in fail("dataset.open", path=path, name="f.h5ad", x_layer=None)["message"]


def test_snapshot_keeps_the_choice(mixed, tmp_path):
    path, _, rows = mixed
    call("dataset.open", path=path, name="f.h5ad", x_layer="logcounts", counts={"none": True})
    snap = str(tmp_path / "snap.h5ad")
    call("snapshot.write", path=snap)
    s = call("snapshot.read", path=snap)
    assert s["expression"]["counts_layer"] is None and "counts" not in rpc.S.adata.layers
    assert call("step.panel_state", step="qc")["reason"] == "Needs counts · set them in Expression data"
    # a dataset moved between backends: the choice sent again is already applied, not applied twice
    s = call("dataset.open", path=snap, name="f.h5ad", x_layer="logcounts", counts={"rebuild": "logcounts"})
    assert s["expression"]["counts"] == {"none": True} and "counts" not in rpc.S.adata.layers


def test_zarr_view_then_load(tmp_path):
    c = _counts()
    path = _write(tmp_path, {"logcounts": _lognorm(c), "scaled": _scaled(c)}, fmt="zarr")
    v = call("dataset.view", path=path, name="f.zarr", x_layer="logcounts", counts={"rebuild": "logcounts"})
    assert v["lazy"] is True
    s = call("dataset.load")
    assert "open_warnings" not in s and s["expression"]["counts_layer"] == "counts"
    a = rpc.S.adata
    assert a.X is a.layers["logcounts"] and np.array_equal(a.layers["counts"].toarray(), c)


def test_zarr_load_none(tmp_path):
    c = _counts()
    path = _write(tmp_path, {"scaled": _scaled(c)}, x=_lognorm(c) + 0.0, fmt="zarr")
    call("dataset.view", path=path, name="f.zarr")
    s = call("dataset.load", x_layer=None, counts={"none": True})
    assert "counts" not in rpc.S.adata.layers and s["expression"]["counts_layer"] is None


# ---------------------------------------------------------------- the generated code


def _run_code(code: str, cwd, out: str):
    """Run the generated script in a fresh interpreter in ``cwd`` (the file is read by its name), then save X and the
    layers to ``out`` (.npz)."""
    tail = f"""
import numpy as np, scipy.sparse as sp
d = {{"X": sp.csr_matrix(adata.X).toarray(), "obs_names": np.asarray(adata.obs_names, dtype=str)}}
for k in adata.layers:
    if k is None:  # anndata 0.13: X
        continue
    d["L_" + k] = sp.csr_matrix(adata.layers[k]).toarray()
if "counts_rebuilt_exact" in adata.obs:
    d["exact"] = adata.obs["counts_rebuilt_exact"].to_numpy()
np.savez({json.dumps(out)}, **d)
"""
    env = {**os.environ, "PYTHONPATH": os.pathsep.join(sys.path), "MPLCONFIGDIR": str(cwd)}
    r = subprocess.run([sys.executable, "-c", code + tail], cwd=cwd, env=env, capture_output=True, text=True, timeout=300)
    assert r.returncode == 0, r.stderr[-3000:]
    return np.load(out)


def _same(saved, a):
    assert np.array_equal(saved["obs_names"], np.asarray(a.obs_names, dtype=str))
    assert np.allclose(saved["X"], sp.csr_matrix(a.X).toarray())
    layers = sorted(k[2:] for k in saved.files if k.startswith("L_"))
    assert layers == sorted(k for k in a.layers.keys() if k is not None)
    for k in layers:
        assert np.array_equal(saved["L_" + k], sp.csr_matrix(a.layers[k]).toarray()), k
    if "exact" in saved.files:
        assert np.array_equal(saved["exact"], a.obs["counts_rebuilt_exact"].to_numpy())


@pytest.mark.parametrize(
    "choice",
    [
        {"x_layer": "logcounts", "counts": {"layer": "raw"}},
        {"x_layer": "partial", "counts": {"rebuild": "partial"}},
        {"x_layer": "logcounts", "counts": {"rebuild": "partial", "keep_exact": True}},
        {"x_layer": "scaled", "counts": {"none": True}},
        {},
    ],
)
def test_code_reproduces_the_open(mixed, tmp_path, choice):
    path, _, _ = mixed
    call("dataset.open", path=path, name="f.h5ad", **choice)
    code = call("session.code")["code"]
    _same(_run_code(code, tmp_path, str(tmp_path / "out.npz")), rpc.S.adata)


@pytest.mark.parametrize(
    "choice",
    [
        {"x_layer": "logcounts", "counts": {"layer": "raw"}},
        {"x_layer": "partial", "counts": {"rebuild": "partial"}},
        {"x_layer": "logcounts", "counts": {"rebuild": "partial", "keep_exact": True}},
    ],
)
def test_code_choice_before_sclab_ensure(mixed, tmp_path, choice):
    # a step that uses the counts layer: sclab's script calls ensure_x_and_counts after its load line; X and the
    # counts are in place before it, so it does nothing
    path, _, _ = mixed
    call("dataset.open", path=path, name="f.h5ad", **choice)
    call("step.run", step="qc", params={"min_counts": 1, "min_genes": 1})
    code = call("session.code")["code"]
    lines = code.split("\n")
    at = lines.index(expression.ENSURE_CALL)
    assert max(k for k, ln in enumerate(lines) if ln.startswith("adata.X = ") or ln.startswith("adata.layers[")) < at
    assert next(k for k, ln in enumerate(lines) if ln.startswith("adata = ")) < at
    assert "warnings.simplefilter" not in code
    strict = code.replace(expression.ENSURE_CALL, "import warnings\nwith warnings.catch_warnings():\n"
                          "    warnings.simplefilter('error')\n    " + expression.ENSURE_CALL)
    _same(_run_code(strict, tmp_path, str(tmp_path / "out.npz")), rpc.S.adata)


def test_helper_matches_rebuild_counts(mixed):
    _, c, _ = mixed
    f, _ = _fractional(c)
    m = sp.csr_matrix(_lognorm(f).astype(np.float32))
    ns = {}
    exec(expression._HELPER, ns)
    a, ea = ns["rebuild_counts"](m)
    b, eb = expression.rebuild_counts(m)
    assert np.array_equal(a.toarray(), b.toarray()) and np.array_equal(ea, eb)


# ---------------------------------------------------------------- the step "Expression data"


def test_step_listed(mixed):
    path, _, _ = mixed
    call("dataset.open", path=path, name="f.h5ad", x_layer="logcounts", counts={"none": True})
    st = next(s for s in call("steps.list") if s["name"] == "set_expression")
    assert st["label"] == "Expression data" and st["run_label"] == "Apply" and st["category"] == "processing"
    p = call("step.panel_state", step="set_expression")
    assert p["params"]["x_layer"]["value"] == "logcounts"
    assert p["params"]["counts"]["value"] == "none"
    assert ["raw · Integer counts", "layer:raw"] in p["params"]["counts"]["options"]
    assert ["Rebuild from partial", "rebuild:partial"] in p["params"]["counts"]["options"]
    assert ["logcounts · Log-normalized · reversible", "logcounts"] in p["params"]["x_layer"]["options"]
    assert p["expression"]["counts_note"] == "Steps that need counts are off"
    assert p["params"]["keep_exact"]["visible"] is False
    p = call("step.panel_state", step="set_expression", params={"counts": "rebuild:partial"})
    assert p["expression"]["counts_note"].endswith("cells exact · the rest rounded")
    assert p["params"]["keep_exact"]["visible"] is True
    assert p["params"]["keep_exact"]["label"].startswith("Keep only the ")


def test_step_apply_and_code(mixed, tmp_path):
    path, c, rows = mixed
    call("dataset.open", path=path, name="f.h5ad", x_layer="logcounts", counts={"none": True})
    assert call("step.panel_state", step="qc")["reason"] == "Needs counts · set them in Expression data"
    r = call("step.run", step="set_expression", params={"x_layer": "partial", "counts": "rebuild:partial"})
    e = r["entry"]
    assert e["step"] == "set_expression" and e["params"]["counts"] == "rebuild:partial"
    assert (e["params"]["n_exact"], e["params"]["n_cells"]) == (N - rows.sum(), N)
    s = r["summary"]
    assert s["expression"]["text"] == f"X ← partial · counts rebuilt ({N - rows.sum():,} exact)"
    assert s["expression"]["open"]["text"] == "X ← logcounts · no counts"  # the load row keeps the open's
    a = rpc.S.adata
    assert a.X is a.layers["partial"] and rpc.S.session.dataset.counts_layer == "counts"
    assert call("step.panel_state", step="qc")["reason"] != "Needs counts · set them in Expression data"
    code = call("session.code")["code"]
    assert "# set_expression" in code
    _same(_run_code(code, tmp_path, str(tmp_path / "out.npz")), a)
    # then a QC on the rebuilt counts, and back to none
    call("step.run", step="qc", params={"min_counts": 1, "min_genes": 1})
    r = call("step.run", step="set_expression", params={"x_layer": "logcounts", "counts": "none"})
    assert r["summary"]["expression"]["text"] == "X ← logcounts · no counts"
    assert call("step.panel_state", step="preprocess")["reason"] == "Needs counts · set them in Expression data"
    code = call("session.code")["code"]
    compile(code, "code", "exec")


def test_step_keep_exact_and_replay(mixed, tmp_path):
    path, _, rows = mixed
    call("dataset.open", path=path, name="f.h5ad", x_layer="logcounts", counts={"layer": "raw"})
    r = call("step.run", step="set_expression", params={"x_layer": "logcounts", "counts": "rebuild:partial", "keep_exact": True})
    assert r["summary"]["n_obs"] == N - rows.sum()
    assert r["entry"]["shape_after"][0] == N - rows.sum()
    _same(_run_code(call("session.code")["code"], tmp_path, str(tmp_path / "out.npz")), rpc.S.adata)
    hist = rpc.S.session.processor.step_history
    # a replay on the reopened file (Stop): the same data
    call("dataset.open", path=path, name="f.h5ad", x_layer="logcounts", counts={"layer": "raw"}, replace=True)
    call("session.replay", entries=json.loads(json.dumps(hist, default=str)))
    assert rpc.S.adata.n_obs == N - rows.sum() and rpc.S.session.dataset.counts_layer == "counts"


def test_step_on_a_file_with_nothing_chosen(tmp_path):
    # X and a counts layer: no choice at open, so the script's only expression code is the step's own
    c = _counts()
    path = _write(tmp_path, {"counts": c}, x=_lognorm(c))
    s = call("dataset.open", path=path, name="f.h5ad")
    assert "expression" not in s
    r = call("step.run", step="set_expression", params={"x_layer": "X", "counts": "rebuild:X"})
    assert r["summary"]["expression"]["text"] == f"X kept · counts rebuilt ({N:,} exact)"
    assert "open" not in r["summary"]["expression"]
    a = rpc.S.adata
    assert rpc.S.session.dataset.counts_layer == "counts_rebuilt" and np.array_equal(a.layers["counts_rebuilt"].toarray(), c)
    code = call("session.code")["code"]
    assert code.count("def rebuild_counts(") == 1
    _same(_run_code(code, tmp_path, str(tmp_path / "out.npz")), a)


def test_view_only_keeps_the_load_reason(tmp_path):
    c = _counts()
    path = _write(tmp_path, {"scaled": _scaled(c)}, x=_lognorm(c), fmt="zarr")
    call("dataset.view", path=path, name="f.zarr", counts={"none": True})
    assert call("step.panel_state", step="qc")["reason"] != "Needs counts · set them in Expression data"
