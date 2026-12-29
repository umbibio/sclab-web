"""Periodic genes (periodic.py) through the RPC layer: the summary's time records and gene tags, the panel's reasons and
bins hint, a run that tags planted cosine genes, History and Code, the result (table, profile, peak times), the stale
mark and the no-genes state. Synthetic data only."""

from __future__ import annotations

import dataclasses
import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import periodic, rpc

N_CELLS, N_GENES, PLANTED = 900, 60, 6
PEAKS = [(k + 0.5) / PLANTED for k in range(PLANTED)]
# the History params of a cosinor run with the defaults, as sclab's step records them
PARAMS = {"time_key": "pseudotime", "method": "cosinor", "n": 10, "layer": "counts", "n_harmonics": 1, "alpha": 0.05,
          "min_pct_power_below": None}
# the other method's options, recorded as None
UNUSED = {"cosinor": {"min_pct_power_below": None}, "periodogram": {"n_harmonics": None, "alpha": None}}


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


def make(planted=True, periodic_time=True, with_time=True, seed=0, n_cells=N_CELLS):
    """Counts of N_GENES over a pseudotime in [0, 1): the first PLANTED follow a cosine peaking at PEAKS, the rest
    (and all of them without ``planted``) are flat."""
    rng = np.random.default_rng(seed)
    t = rng.uniform(0, 1, n_cells)
    mu = np.tile(rng.uniform(3, 8, N_GENES), (n_cells, 1))
    if planted:
        for g, peak in enumerate(PEAKS):
            mu[:, g] *= 1 + 0.8 * np.cos(2 * np.pi * (t - peak))
    counts = sp.csr_matrix(rng.poisson(mu).astype(np.float32))
    adata = ad.AnnData(X=counts.copy(), obs=pd.DataFrame(index=[f"c{i}" for i in range(n_cells)]),
                       var=pd.DataFrame(index=[f"g{i}" for i in range(N_GENES)]))
    total = np.asarray(counts.sum(axis=1)).ravel()
    adata.X = sp.csr_matrix(np.log1p(counts.multiply(1e4 / total[:, None]).toarray()).astype(np.float32))
    adata.layers["counts"] = counts
    adata.var["highly_variable"] = [i % 3 == 0 for i in range(N_GENES)]
    if with_time:
        adata.obs["pseudotime"] = t
        adata.uns["pseudotime"] = {"t_range": [0.0, 1.0], "periodic": periodic_time, "snr": [1.5, 1.2]}
    return adata


def open_(adata, tmp_path, name="d.h5ad"):
    p = str(tmp_path / name)
    adata.write_h5ad(p)
    return call("dataset.open", path=p, name=name)


def panel(**params):
    return call("step.panel_state", step="periodic_genes", params=params)


def test_summary_has_time_records_and_gene_tags(tmp_path):
    a = make()
    a.obs["real_time"] = a.obs["pseudotime"] * 24
    a.uns["real_time"] = {"t_range": [0.0, 24.0], "periodic": True, "t_units": "h"}
    a.obs["other"] = a.obs["pseudotime"]
    a.uns["other"] = {"t_range": [0.0, 1.0], "periodic": False}
    a.obs["drawn_path"] = a.obs["pseudotime"]  # Preview order's column is not a time
    a.uns["drawn_path"] = {"t_range": [0.0, 1.0], "path_is_closed": True}
    a.var["mt"] = False
    s = open_(a, tmp_path)
    assert [t["column"] for t in s["times"]] == ["pseudotime", "real_time", "other"]
    assert s["times"][1] == {"column": "real_time", "t_range": [0.0, 24.0], "periodic": True, "t_units": "h"}
    assert s["times"][2]["periodic"] is False and s["times"][0]["t_units"] is None
    assert s["gene_tags"] == [{"column": "highly_variable", "n": 20}, {"column": "mt", "n": 0}]


def test_newest_periodic_time_is_the_default(tmp_path):
    a = make()
    a.obs["pseudotime_2"] = a.obs["pseudotime"]
    a.uns["pseudotime_2"] = dict(a.uns["pseudotime"])
    open_(a, tmp_path)
    st = panel()
    assert st["params"]["time_key"]["options"] == [["pseudotime", "pseudotime"], ["pseudotime_2", "pseudotime_2"]]
    assert st["params"]["time_key"]["value"] == "pseudotime_2"
    # the History entry that wrote a column makes it the newest
    hist = [{"step": "Guided Pseudotime", "params": {"key_added": "pseudotime"}, "status": "success"}]
    assert [t["column"] for t in periodic.time_records(rpc.S.adata, hist)] == ["pseudotime_2", "pseudotime"]


@pytest.mark.parametrize("make_args, reason", [
    ({"with_time": False}, periodic.NEEDS_TIME),
    ({"periodic_time": False}, periodic.NEEDS_PERIODIC),
])
def test_time_reasons(tmp_path, make_args, reason):
    open_(make(**make_args), tmp_path)
    assert panel()["reason"] == reason
    assert reason in fail("step.run", step="periodic_genes")


def test_time_reason_before_counts(tmp_path):
    a = make(with_time=False)
    a.X = a.layers["counts"] = a.X  # no raw counts anywhere
    open_(a, tmp_path)
    assert panel()["reason"] == periodic.NEEDS_TIME


def test_fields_and_bins(tmp_path):
    open_(make(), tmp_path)
    st = panel()
    assert st["reason"] is None and st["warning"] is None
    assert st["params"]["n"]["value"] == 10 and st["params"]["alpha"]["value"] == 0.05
    assert st["params"]["layer"]["value"] == "counts"
    assert st["periodic"]["bins"] == 10 and st["periodic"]["under"] == 0 and st["periodic"]["smallest"] > 30
    assert st["estimate"]["memory_bytes"] > 0
    assert panel(n=3)["reason"] == "Check Bins"
    assert panel(n=101)["reason"] == "Check Bins"
    assert panel(n="abc")["reason"] == "Check Bins"
    assert panel(n=10, alpha=0)["reason"] == "Check Adjusted p below"
    assert panel(alpha=0.05, n_harmonics=5)["reason"] == "Check Harmonics"  # (10 - 2) / 2 = 4
    assert panel(n_harmonics=4)["reason"] is None
    st = panel(n_harmonics=1, n=100)  # about 9 cells a bin
    assert st["reason"] == periodic.NO_BIN and st["periodic"]["under"] == 100


def test_too_few_bins_for_the_harmonics(tmp_path):
    a = make()
    t = a.obs["pseudotime"].to_numpy().copy()
    t = np.where(t < 0.5, t, t / 2)  # nothing above 0.5: half the bins stay empty
    a.obs["pseudotime"] = t
    open_(a, tmp_path)
    st = panel(n=10, n_harmonics=4)
    left = 10 - st["periodic"]["under"]
    assert st["reason"] == f"Too few bins for 4 harmonics · needs 10, has {left}"


def test_bin_counts_match_sclab(tmp_path):
    from sclab.tools.cellflow import periodic_genes
    from sclab.tools.cellflow.utils.periodic_genes import MIN_CELLS_PER_BIN

    assert MIN_CELLS_PER_BIN == periodic.MIN_CELLS
    a = make()
    a.obs.loc[a.obs.index[:400], "pseudotime"] = np.random.default_rng(1).uniform(0, 0.3, 400)
    for n in (4, 10, 17, 25, 33):
        counts = periodic.bin_counts(a.obs["pseudotime"], 0.0, 1.0, n)
        assert counts.sum() == a.n_obs
        periodic_genes(a, "pseudotime", n=n, layer="counts")
        assert a.varm["profile"].shape[1] == int((counts >= 30).sum()), n


def test_run_tags_the_planted_genes(tmp_path):
    open_(make(), tmp_path)
    out = call("step.run", step="periodic_genes", params={})
    assert out["entry"]["step"] == periodic.ENTRY and out["entry"]["status"] == "success"
    assert out["entry"]["params"] == PARAMS
    var = rpc.S.adata.var
    assert all(var["periodic"].iloc[:PLANTED])
    n = int(var["periodic"].sum())
    assert n <= PLANTED + 2
    assert out["done"] == f"Periodic genes · {n} of {N_GENES} genes"
    for key in ("profile", "cosinor_fit", "harmonic_amplitudes"):
        assert rpc.S.adata.varm[key].shape[0] == N_GENES
    assert {t["column"]: t["n"] for t in out["summary"]["gene_tags"]} == {"highly_variable": 20, "periodic": n}
    code = call("session.code")["code"]
    assert "import sclab.tools.cellflow" in code
    one_line = " ".join(line.strip() for line in code.split("\n"))
    assert "sclab.tools.cellflow.periodic_genes(" in one_line
    assert '"pseudotime"' in code and "n_harmonics=1" in one_line and "alpha=0.05" in one_line
    assert 'method="cosinor"' in one_line and "min_pct_power_below" not in one_line and "n_dims" not in one_line

    (info,) = [r for r in call("results.list") if r["kind"] == "periodic_genes"]
    assert info["key"] == "periodic_genes" and info["name"] == "Periodic genes · pseudotime"
    assert info["history_id"] == len(out["summary"]["history"]) - 1 and info["time"]
    p = info["periodic"]
    assert (p["n_periodic"], p["n_genes"], p["bins"], p["dropped"], p["stale"]) == (n, N_GENES, 10, 0, False)
    assert info["groups"] == ["periodic", "all"]

    table = call("result.table", key="periodic_genes", group="periodic")
    assert table["total"] == n and table["columns"] == [
        "gene", "cosinor_amplitude", "cosinor_curve_peak_time", "cosinor_padj", "cosinor_r_squared",
        "cosinor_pvalue", "cosinor_intercept"]
    assert [c["name"] for c in info["columns"]] == table["columns"]
    # the first harmonic's peak time and the phase stay in var
    assert {"cosinor_peak_time", "cosinor_phase"} <= set(rpc.S.adata.var.columns)
    padj = [r[table["columns"].index("cosinor_padj")] for r in table["rows"]]
    assert padj == sorted(padj)
    assert call("result.table", key="periodic_genes", group="all")["total"] == N_GENES
    at = table["columns"].index("cosinor_curve_peak_time")
    everything = call("result.table", key="periodic_genes", group="all", limit=1000)
    peak = {r[0]: r[at] for r in everything["rows"]}
    for g, want in enumerate(PEAKS):
        gap = abs(peak[f"g{g}"] - want)
        assert min(gap, 1 - gap) < 0.1, (g, peak[f"g{g}"], want)
    # a range, and one that wraps over the end
    within = call("result.table", key="periodic_genes", group="all", peak=[0.2, 0.4], limit=1000)
    assert within["total"] and all(0.2 <= r[at] <= 0.4 for r in within["rows"])
    wrapped = call("result.table", key="periodic_genes", group="all", peak=[0.9, 0.1], limit=1000)
    assert wrapped["total"] and all(r[at] >= 0.9 or r[at] <= 0.1 for r in wrapped["rows"])
    assert call("result.table", key="periodic_genes", group="all", query="g1")["total"] == 11  # g1, g10-g19

    pr = call("periodic.profile", gene="g0")
    assert len(pr["times"]) == len(pr["values"]) == 10 and len(pr["fit"]) == len(pr["fit_times"]) == 101
    assert abs(pr["fit_times"][int(np.argmax(pr["fit"]))] - pr["peak_time"]) < 0.02
    peaks = call("periodic.peaks", group="periodic")
    assert len(peaks["counts"]) == 50 and sum(peaks["counts"]) == n
    assert call("genes.tagged", column="periodic")["genes"][:PLANTED] == [f"g{i}" for i in range(PLANTED)]
    assert "No gene tag" in fail("genes.tagged", column="nope")


def test_more_harmonics_fit_line_passes_through_the_fitted_values(tmp_path):
    open_(make(), tmp_path)
    call("step.run", step="periodic_genes", params={"n_harmonics": 3})
    pr = call("periodic.profile", gene="g2")
    fitted = rpc.S.adata.varm["cosinor_fit"].loc["g2"].to_numpy()
    line = np.interp(pr["times"], pr["fit_times"], pr["fit"])
    assert np.allclose(line, fitted, atol=2e-3)


def test_stale_after_the_time_is_fitted_again_and_after_a_reload(tmp_path):
    open_(make(), tmp_path)
    call("step.run", step="periodic_genes", params={})
    path = str(tmp_path / "saved.h5ad")
    rpc.S.adata.write_h5ad(path)

    def stale():
        return next(r for r in call("results.list") if r["kind"] == "periodic_genes")["periodic"]["stale"]

    assert stale() is False
    rpc.S.adata.uns["pseudotime"] = {"t_range": [0.0, 1.0], "periodic": True, "snr": [2.5, 1.0]}
    assert stale() is True
    call("dataset.close")
    call("dataset.open", path=path, name="saved.h5ad")
    assert stale() is False  # read back: arrays for lists, numpy scalars


def test_no_genes_found(tmp_path):
    open_(make(planted=False), tmp_path)
    out = call("step.run", step="periodic_genes", params={"alpha": 1e-6})
    assert out["done"] == "Periodic genes · none at adj. p 1e-06"
    assert not rpc.S.adata.var["periodic"].any()
    assert call("result.table", key="periodic_genes", group="periodic")["total"] == 0
    assert {t["column"]: t["n"] for t in out["summary"]["gene_tags"]}["periodic"] == 0


def test_genes_table_and_export_limited_to_a_tag(tmp_path):
    open_(make(), tmp_path)
    call("step.run", step="periodic_genes", params={})
    tagged = call("genes.tagged", column="periodic")["genes"]
    page = call("var.table", tag="periodic", limit=1000)
    assert page["total"] == len(tagged) and [r[0] for r in page["rows"]] == tagged
    assert call("var.table", tag="periodic", query="g1", limit=1000)["total"] == len([g for g in tagged if "g1" in g])
    assert call("var.table", tag="nope")["total"] == N_GENES  # not a tag: limits nothing
    info = call("table.export_info", table="var", query=None, scope=None, tag="periodic")
    assert (info["rows"], info["shown"]) == (N_GENES, len(tagged))
    params = dict(table="var", query=None, sort=None, desc=False, scope=None, samples=None, columns=["periodic"],
                  barcodes="merged", tag="periodic")
    assert call("table.export_csv", rows="shown", **params)["rows"] == len(tagged)
    assert call("table.export_csv", rows="all", **params)["rows"] == N_GENES


def listed():
    return {r["kind"]: r for r in call("results.list")}


def test_stale_after_another_start(tmp_path):
    open_(make(), tmp_path)
    call("step.run", step="periodic_genes", params={})
    before = str(tmp_path / "before.h5ad")
    rpc.S.adata.write_h5ad(before)
    everything = rpc.S.adata
    # Keep / Drop: fewer cells, the same fit
    assert periodic.result_info(everything[:800].copy())["periodic"]["stale"] is False
    # only Start changed: the same record, every value shifted
    everything.obs["pseudotime"] = (everything.obs["pseudotime"] + 0.3) % 1
    assert listed()["periodic_genes"]["periodic"]["stale"] is True
    after = str(tmp_path / "after.h5ad")
    everything.write_h5ad(after)
    for path, stale in ((before, False), (after, True)):
        call("dataset.close")
        call("dataset.open", path=path, name="d.h5ad")
        assert listed()["periodic_genes"]["periodic"]["stale"] is stale, path


def test_malformed_time_records(tmp_path):
    a = make()
    records = {
        "array": {"t_range": [0.0, 1.0], "periodic": np.array([1, 2])},
        "text": {"t_range": [0.0, 1.0], "periodic": "False"},
        "no_range": {"periodic": True},
        "endless": {"t_range": [0.0, np.inf], "periodic": True},
    }
    for column, rec in records.items():
        a.obs[column] = a.obs["pseudotime"]
        a.uns[column] = rec
    s = open_(a, tmp_path)
    assert {t["column"]: t["periodic"] for t in s["times"]} == {"pseudotime": True, "array": False, "text": False}
    assert panel()["params"]["time_key"]["options"] == [["pseudotime", "pseudotime"]]


def test_a_malformed_entry_leaves_the_other_results(tmp_path):
    a = make()
    a.obs["grp"] = pd.Categorical(np.where(np.arange(N_CELLS) % 2, "a", "b"))
    open_(a, tmp_path)
    call("step.run", step="preprocess", params={})
    call("step.run", step="differential_expression", params={"groupby": "grp", "method": "wilcoxon"})
    call("step.run", step="periodic_genes", params={})
    assert set(listed()) == {"de", "periodic_genes"}
    params = rpc.S.adata.uns["periodic_genes"]["params"]
    good = dict(params)
    del params["tmin"]
    assert set(listed()) == {"de"}
    params.update(good, n="abc")
    assert set(listed()) == {"de"}
    params.update(good)
    assert set(listed()) == {"de", "periodic_genes"}
    # a periodogram run leaves the older cosinor columns: not this result
    params["method"] = "periodogram"
    assert set(listed()) == {"de"}


def test_fine_bins_over_a_short_range_run(tmp_path):
    a = make()
    a.obs["pseudotime"] *= 0.04
    a.uns["pseudotime"] = {"t_range": [0.0, 0.04], "periodic": True}
    open_(a, tmp_path)
    assert panel(n=20)["reason"] is None  # bins 0.002 wide: two would share a name of 2 decimals
    assert call("step.run", step="periodic_genes", params={"n": 20})["entry"]["status"] == "success"
    assert rpc.S.adata.varm["profile"].columns.is_unique


# ---------------------------------------------------------------- History: sclab's step and the app's


def plain_session(adata):
    """A Session as plain sclab builds it: sclab's own PeriodicGenes step, back in the registry while it is built."""
    from sclab.examples.processor_steps import PeriodicGenes
    from sclab.methods import register_step
    from sclab.session import Session

    register_step("Analysis", replace=True)(PeriodicGenes)
    try:
        session = Session(adata)
    finally:
        periodic.register()
    assert type(session.processor.steps[periodic.ENTRY]) is PeriodicGenes
    return session


def read(path):
    from sclab.io import read_adata

    return read_adata(path)


def test_the_app_takes_the_place_of_sclabs_step(tmp_path):
    from sclab.examples.processor_steps import PeriodicGenes

    open_(make(), tmp_path)
    steps = rpc.S.session.processor.steps
    assert type(steps[periodic.ENTRY]) is periodic.step_class()
    assert PeriodicGenes.description == periodic.ENTRY and PeriodicGenes.name == periodic.STEP
    listed = [s for s in call("steps.list") if s["name"] == "periodic_genes"]
    assert [(s["label"], s["description"]) for s in listed] == [("Periodic genes", "Periodic Genes")]
    # no Method field in the app (nor in the workflow editor)
    assert [p["name"] for p in listed[0]["params"]] == ["time_key", "n", "layer", "n_harmonics", "alpha"]
    assert listed[0]["category"] == "analysis"
    n, alpha = listed[0]["params"][1], listed[0]["params"][4]
    assert (n["default"], n["min"]) == (10, 4)
    # a number field in the workflow editor (no bounds: two would make it a slider)
    assert (alpha["label"], alpha["default"], alpha["min"], alpha["max"]) == ("Adjusted p below", 0.05, None, None)
    # its bounds are a new run's checks
    assert panel(alpha=0.0001)["reason"] is None
    assert panel(alpha=0)["reason"] == panel(alpha=1.5)["reason"] == "Check Adjusted p below"


def test_the_apps_step_is_sclabs_with_the_panels_checks(tmp_path):
    from sclab.examples.processor_steps import PeriodicGenes

    open_(make(), tmp_path)
    cls = periodic.step_class()
    assert issubclass(cls, PeriodicGenes)
    for name in ("to_code", "inputs", "outputs", "tool"):
        assert getattr(cls, name) == getattr(PeriodicGenes, name), name
    ours = {p.name: p for p in cls.params}
    assert list(ours) == [p.name for p in PeriodicGenes.params]
    for p in PeriodicGenes.params:
        if p.name == "alpha":
            assert dataclasses.replace(ours["alpha"], label=p.label, min=p.min, max=p.max) == p
        elif p.name != "time_key":  # the periodic times only: the app's
            assert ours[p.name] is p, p.name
    assert ours["layer"].options.name == PeriodicGenes.params[3].options.name


def test_registering_again_is_harmless(tmp_path):
    from sclab.methods import registered_steps

    def listed():
        return [(c, m) for c, ms in registered_steps().items() for m in ms if m.name == periodic.STEP]

    periodic.register()
    order = [m.name for m in registered_steps()["Analysis"]]
    periodic.register()
    assert listed() == [("Analysis", periodic.step_class())]
    assert [m.name for m in registered_steps()["Analysis"]] == order
    open_(make(), tmp_path)
    open_(make(), tmp_path, name="again.h5ad")
    assert [s["name"] for s in call("steps.list")].count(periodic.STEP) == 1


def test_a_run_on_a_layer_that_is_not_raw_counts(tmp_path):
    a = make()
    a.layers["halved"] = a.layers["counts"] * 0.5
    open_(a, tmp_path)
    assert periodic.NEEDS_COUNTS in fail("step.run", step="periodic_genes", params={"layer": "halved"})
    assert "periodic" not in rpc.S.adata.var


def test_one_periodic_step_on_the_event_broker(tmp_path):
    open_(make(), tmp_path)
    session = rpc.S.session
    step = session.processor.steps[periodic.ENTRY]
    assert [c for c in session.broker.clients if getattr(c, "name", None) == periodic.STEP] == [step]
    assert set(step.events) <= session.broker.available_events  # ours can still publish them


def test_the_layer_field_leaves_out_log_transformed_layers(tmp_path):
    a = make()
    a.layers["log1p"] = a.X.copy()
    open_(a, tmp_path)
    options = [v for _, v in panel()["params"]["layer"]["options"]]
    assert "counts" in options and "log1p" not in options  # sclab's filter


@pytest.mark.parametrize("method, options", [
    ("cosinor", {"n_harmonics": 2, "alpha": 0.1}),
    ("periodogram", {"min_pct_power_below": 0.6}),
])
def test_an_entry_of_sclabs_step_replays_here(tmp_path, method, options):
    session = plain_session(make())
    entry = session.run("periodic_genes", {"time_key": "pseudotime", "method": method, "n": 12, **options})
    entry.pop("plot", None)
    assert entry["status"] == "success", entry
    assert entry["params"] == {"time_key": "pseudotime", "method": method, "n": 12, "layer": "counts", **options,
                               **UNUSED[method]}
    open_(make(), tmp_path)
    call("session.replay", entries=[entry])
    (got,) = [e for e in call("dataset.summary")["history"] if e["step"] == periodic.ENTRY]
    assert got["status"] == "success" and got["params"] == entry["params"]
    assert list(rpc.S.adata.var["periodic"]) == list(session.adata.var["periodic"])
    # and back: the app's record of it replays with sclab
    (back,) = plain_session(make()).replay([got])
    assert back["status"] == "success" and back["params"] == entry["params"]
    # the results view lists cosinor only
    assert [r["kind"] for r in call("results.list")] == (["periodic_genes"] if method == "cosinor" else [])
    one_line = " ".join(line.strip() for line in call("session.code")["code"].split("\n"))
    assert f'method="{method}"' in one_line and all(f"{k}={v}" in one_line for k, v in options.items())


def test_the_apps_entry_replays_with_sclab(tmp_path):
    open_(make(), tmp_path)
    call("step.run", step="periodic_genes", params={"n": 12})
    path = str(tmp_path / "saved.h5ad")
    rpc.S.adata.write_h5ad(path)
    history = read_history(path)
    assert [(e["step"], e["params"]) for e in history] == [(periodic.ENTRY, {**PARAMS, "n": 12})]
    session = plain_session(make())
    (got,) = session.replay(history)
    assert got["status"] == "success" and got["params"] == history[0]["params"]
    assert list(session.adata.var["periodic"]) == list(rpc.S.adata.var["periodic"])


def read_history(path):
    from sclab import read_step_history

    return read_step_history(read(path))


def test_the_panel_runs_cosinor(tmp_path):
    open_(make(), tmp_path)
    out = call("step.run", step="periodic_genes", params={"method": "periodogram"})
    assert out["entry"]["params"] == PARAMS
    assert panel()["params"]["method"]["value"] == "cosinor"


def sclab_entry(adata, **params):
    session = plain_session(adata)
    entry = session.run("periodic_genes", {"time_key": "pseudotime", **params})
    entry.pop("plot", None)
    assert entry["status"] == "success", entry
    return session, entry


def test_replay_is_not_held_to_the_panels_checks(tmp_path):
    session, entry = sclab_entry(make(n_cells=6000), n=120, alpha=0)
    open_(make(n_cells=6000), tmp_path)
    assert panel(n=120)["reason"] == "Check Bins" and panel(n=10, alpha=0)["reason"] == "Check Adjusted p below"
    assert "Check Bins" in fail("step.run", step="periodic_genes", params={"n": 120, "alpha": 0})
    call("session.replay", entries=[entry])
    got = call("dataset.summary")["history"][-1]
    assert got["status"] == "success" and got["params"] == entry["params"]
    assert (got["params"]["n"], got["params"]["alpha"]) == (120, 0)
    assert list(rpc.S.adata.var["periodic"]) == list(session.adata.var["periodic"])
    assert listed()["periodic_genes"]["periodic"]["bins"] == 120
    # the panel's checks are back after the replay
    assert panel(n=120)["reason"] == "Check Bins"


def test_replay_of_a_time_with_no_record(tmp_path):
    def data():
        a = make()
        del a.uns["pseudotime"]
        return a

    session, entry = sclab_entry(data())
    open_(data(), tmp_path)
    assert panel()["reason"] == periodic.NEEDS_TIME
    call("session.replay", entries=[entry])
    assert call("dataset.summary")["history"][-1]["status"] == "success"
    assert list(rpc.S.adata.var["periodic"]) == list(session.adata.var["periodic"])
    info = listed()["periodic_genes"]["periodic"]
    assert info["stale"] is False and info["t_units"] is None
    assert len(call("periodic.profile", gene="g0")["times"]) == 10
    assert sum(call("periodic.peaks", group="all")["counts"]) == N_GENES
    path = str(tmp_path / "saved.h5ad")
    rpc.S.adata.write_h5ad(path)
    call("dataset.close")
    call("dataset.open", path=path, name="saved.h5ad")
    assert listed()["periodic_genes"]["periodic"]["stale"] is False
    rpc.S.adata.obs["pseudotime"] = (rpc.S.adata.obs["pseudotime"] + 0.3) % 1
    assert listed()["periodic_genes"]["periodic"]["stale"] is True


def test_replay_refuses_what_sclab_refuses(tmp_path):
    _, entry = sclab_entry(make())
    open_(make(periodic_time=False), tmp_path)
    assert periodic.NEEDS_PERIODIC in fail("session.replay", entries=[entry])


@pytest.mark.parametrize("params, reason", [
    ({"time_key": "gone"}, "No column 'gone' in this dataset"),
    ({"time_key": None}, periodic.NEEDS_TIME),
    ({"layer": "gone"}, periodic.NEEDS_COUNTS),
    ({"layer": "X"}, periodic.NEEDS_COUNTS),  # log-normalized: refused by the run, not by the step
])
def test_replay_refusals_in_the_apps_words(tmp_path, params, reason):
    open_(make(), tmp_path)
    entry = {"step": periodic.ENTRY, "status": "success", "params": {**PARAMS, **params}}
    message = fail("session.replay", entries=[entry])
    assert f"ValueError: {reason}." in message, message
    assert "periodic" not in rpc.S.adata.var


def test_replay_without_raw_counts(tmp_path):
    a = make()
    del a.layers["counts"]
    open_(a, tmp_path)
    entry = {"step": periodic.ENTRY, "status": "success", "params": PARAMS}
    message = fail("session.replay", entries=[entry])
    assert f"ValueError: {periodic.NEEDS_COUNTS}." in message, message


def test_a_refusal_without_the_apps_words_keeps_sclabs(tmp_path, monkeypatch):
    from sclab.examples.processor_steps import PeriodicGenes

    open_(make(), tmp_path)
    monkeypatch.setattr(PeriodicGenes, "validate", lambda self, params: "Something sclab adds later")
    entry = {"step": periodic.ENTRY, "status": "success", "params": PARAMS}
    assert "ValueError: Something sclab adds later." in fail("session.replay", entries=[entry])


# ---------------------------------------------------------------- sclab's errors, by code


def test_sclabs_errors_by_code(tmp_path):
    from sclab.tools.cellflow import NotPeriodicError, NotRawCountsError, TooFewBinsError, TooFewCellsPerBinError

    a = make()
    params = {"time_key": "pseudotime", "n": 10, "n_harmonics": 2}
    assert periodic.error_reason(NotPeriodicError("x"), a, params) == periodic.NEEDS_PERIODIC
    assert periodic.error_reason(TooFewCellsPerBinError("x"), a, params) == periodic.SOME_BINS
    assert periodic.error_reason(TooFewCellsPerBinError("x"), a, {**params, "n": 100}) == periodic.NO_BIN
    assert periodic.error_reason(TooFewBinsError("x"), a, params) == periodic.too_few_bins(2, 10)
    assert periodic.error_reason(TooFewBinsError("x"), a, {**params, "n": 120}) == periodic.too_few_bins(2, 0)
    assert periodic.error_reason(ValueError("is not periodic"), a, params) is None
    assert periodic.error_reason(NotRawCountsError("x"), a, params) == periodic.NEEDS_COUNTS
    assert periodic.error_reason(ValueError("layer 'X' does not look like raw counts"), a, params) is None


@pytest.mark.parametrize("n, reason", [(10, periodic.SOME_BINS), (100, periodic.NO_BIN)])
def test_an_error_of_the_run_reads_as_the_apps_reason(tmp_path, n, reason):
    # a periodogram needs every bin
    a = make()
    t = a.obs["pseudotime"].to_numpy()
    if n == 10:  # half the bins stay empty; at 100 bins of 9 cells none reaches 30
        a.obs["pseudotime"] = np.where(t < 0.5, t, t / 2)
    open_(a, tmp_path)
    entry = {"step": periodic.ENTRY, "status": "success",
             "params": {"time_key": "pseudotime", "method": "periodogram", "n": n, "layer": "counts",
                        "min_pct_power_below": 0.75}}
    assert reason in fail("session.replay", entries=[entry])
    assert call("dataset.summary")["history"][-1]["error"] == f"ValueError: {reason}"


# ---------------------------------------------------------------- the recorded bins


def test_recorded_bins_and_results_from_before_them(tmp_path):
    a = make()
    t = a.obs["pseudotime"].to_numpy()
    a.obs["pseudotime"] = np.where(t < 0.8, t, t - 0.2)  # the last bins stay empty
    open_(a, tmp_path)
    call("step.run", step="periodic_genes", params={"n": 10})
    path = str(tmp_path / "saved.h5ad")
    rpc.S.adata.write_h5ad(path)
    call("dataset.close")
    call("dataset.open", path=path, name="saved.h5ad")  # read back: arrays for lists
    bins = rpc.S.adata.uns["periodic_genes"]["bins"]
    dropped = len(bins["dropped"])
    assert dropped >= 1
    assert listed()["periodic_genes"]["periodic"]["dropped"] == dropped
    edges = np.asarray(bins["edges"])
    centres = np.delete((edges[:-1] + edges[1:]) / 2, np.asarray(bins["dropped"], dtype=int))
    assert call("periodic.profile", gene="g0")["times"] == pytest.approx(list(centres))
    # before sclab dev107: no record, the bins are the profile's columns
    del rpc.S.adata.uns["periodic_genes"]["bins"]
    assert listed()["periodic_genes"]["periodic"]["dropped"] == dropped
    columns = [float(c) for c in rpc.S.adata.varm["profile"].columns]
    assert call("periodic.profile", gene="g0")["times"] == columns
    # a record that does not fit the profile is not used
    rpc.S.adata.uns["periodic_genes"]["bins"] = {"edges": [0.0, 1.0], "dropped": []}
    assert call("periodic.profile", gene="g0")["times"] == columns
    assert listed()["periodic_genes"]["periodic"]["dropped"] == dropped


def test_curve_peak_columns_pass_through(tmp_path):
    open_(make(), tmp_path)
    call("step.run", step="periodic_genes", params={"n_harmonics": 2})
    page = call("var.table", limit=5)
    names = [c["name"] if isinstance(c, dict) else c for c in page["columns"]]
    assert {"cosinor_curve_peak_time", "cosinor_curve_peak_value"} <= set(names)


def test_integration_offers_periodic_and_other_tags(tmp_path):
    a = make()
    a.var["mt"] = [i % 5 == 0 for i in range(N_GENES)]
    a.obs["batch"] = pd.Categorical(np.where(np.arange(N_CELLS) % 2, "a", "b"))
    open_(a, tmp_path)
    call("step.run", step="periodic_genes", params={})
    st = call("step.panel_state", step="integration", params={"flavor": "cca", "group_by": "batch"})
    values = [v for _, v in st["params"]["mask_var"]["options"]]
    assert values[:2] == ["highly_variable", None] and {"periodic", "mt"} <= set(values[2:])
    assert len(values) == len(set(values))
    out = call("step.run", step="integration", params={"flavor": "cca", "group_by": "batch", "mask_var": "mt"})
    assert out["entry"]["status"] == "success" and out["entry"]["params"]["mask_var"] == "mt"


# ---------------------------------------------------------------- Peak time: the full curve's


def gap(a, b):
    d = np.abs(np.asarray(a, dtype=float) - np.asarray(b, dtype=float)) % 1
    return np.minimum(d, 1 - d)


def test_one_harmonic_gives_the_first_harmonics_peak_time(tmp_path):
    open_(make(), tmp_path)
    call("step.run", step="periodic_genes", params={})
    var = rpc.S.adata.var
    assert gap(var["cosinor_curve_peak_time"], var["cosinor_peak_time"]).max() <= 1e-3  # a grid of 1000 per cycle
    pr = call("periodic.profile", gene="g0")
    assert pr["peak_time"] == var["cosinor_curve_peak_time"].iloc[0] and pr["peak_value"] is None


def test_peak_time_is_the_full_curves(tmp_path):
    open_(make(), tmp_path)
    call("step.run", step="periodic_genes", params={"n_harmonics": 2})
    var = rpc.S.adata.var
    pr = call("periodic.profile", gene="g0")
    assert pr["peak_time"] == var["cosinor_curve_peak_time"].iloc[0]
    assert pr["peak_value"] == pytest.approx(var["cosinor_curve_peak_value"].iloc[0])
    assert pr["peak_value"] == pytest.approx(max(pr["fit"]), abs=1e-2)
    # set the two apart: table, range filter (also over the end) and histogram follow the curve's
    var["cosinor_curve_peak_time"] = np.where(np.arange(N_GENES) < 3, 0.95, 0.5)
    var["cosinor_peak_time"] = 0.25
    everything = call("result.table", key="periodic_genes", group="all", limit=1000)
    at = everything["columns"].index("cosinor_curve_peak_time")
    assert {r[at] for r in everything["rows"]} == {0.95, 0.5}
    wrapped = call("result.table", key="periodic_genes", group="all", peak=[0.9, 0.1], limit=1000)
    assert sorted(r[0] for r in wrapped["rows"]) == ["g0", "g1", "g2"]
    assert call("result.table", key="periodic_genes", group="all", peak=[0.2, 0.3])["total"] == 0
    counts = call("periodic.peaks", group="all")["counts"]
    assert (counts[47], counts[25], sum(counts)) == (3, N_GENES - 3, N_GENES)
    # a result from before sclab dev107: the first harmonic's
    del var["cosinor_curve_peak_time"], var["cosinor_curve_peak_value"]
    old = call("result.table", key="periodic_genes", group="all", peak=[0.2, 0.3], limit=1000)
    assert old["total"] == N_GENES and "cosinor_peak_time" in old["columns"]
    assert [c["name"] for c in listed()["periodic_genes"]["columns"]] == old["columns"]
    pr = call("periodic.profile", gene="g0")
    assert pr["peak_time"] == 0.25 and pr["peak_value"] is None
    assert call("periodic.peaks", group="all")["counts"][12] == N_GENES
