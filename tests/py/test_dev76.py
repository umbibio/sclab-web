"""sclab dev76 through the rpc: R methods (settings.r, the R_OFF reason in the app's words, a replay refused as UsesR),
the counts layer's caveat (panel warning and summary), results viewers (results.views, results.table), resources
(steps' File params, resources.list / info / get, the path a run records, replay), plot presets (plot.presets) and
the readers sclab lists (env.info). Plugins registered in this process (sclab's registries). Synthetic data only."""

from __future__ import annotations

import hashlib
import json
import math
import shutil
from pathlib import Path

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

import sclab
import sclab.methods  # noqa: F401 - the built-in steps, before the registries are saved
from sclab import _io, plot_presets, resources
from sclab._methods_registry import methods_registry, register_step
from sclab._readers import _readers as readers_registry
from sclab.dataset.processor import schema, viewers
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.io import register_reader
from sclab.methods import register_viewer

from sclab_web import rpc

N, G = 120, 30


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def fail(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert not r["ok"], r
    return r["error"]


def _write(path: Path, counts_float=False) -> str:
    rng = np.random.default_rng(0)
    c = rng.poisson(2.0, (N, G)).astype(np.float32)
    c[:, 0] = np.maximum(c[:, 0], 1)
    if counts_float:
        c = c + 0.25
    a = ad.AnnData(
        X=sp.csr_matrix(c),
        obs=pd.DataFrame({"grp": pd.Categorical(list("ABC") * (N // 3))}, index=[f"c{i}" for i in range(N)]),
        var=pd.DataFrame(index=[f"g{i}" for i in range(G)]),
    )
    a.layers["counts"] = sp.csr_matrix(c)
    a.obsm["X_spatial"] = rng.normal(size=(N, 2))
    a.uns["sclab"] = {"settings": {"counts_layer": "counts"}}  # stored: used as is (sclab dev76), with the caveat
    out = str(path / "d.h5ad")
    a.write_h5ad(out)
    return out


# ---------------------------------------------------------------- a plugin, registered in this process


def _scores(self):
    adata = self.parent.dataset.adata
    adata.obs["plug_score"] = np.arange(adata.n_obs, dtype=float)
    adata.obs.loc[adata.obs_names[0], "plug_score"] = np.nan


def _outputs(params, adata):
    return [{"kind": "obs_columns", "location": {"obs": ["plug_score"]}, "title": "Plug scores"}]


def _view(adata, result):
    df = adata.obs[result["location"]["obs"]]
    fig = {"data": [{"type": "histogram", "x": df["plug_score"].to_numpy()}], "layout": {"height": 300}}
    return viewers.Group([viewers.Table(df, title="Scores", download_name="scores"), viewers.Figure(fig),
                          viewers.Markdown("**done**")], title="Plug A")


class PlugTable(ProcessorStepBase):
    """A step whose File param offers resources of kind "plug_table"."""

    name = "plug_resource_table"
    description = "Plug Resource Table"
    params = [schema.File("path", "Table", ("table",), kind="plug_table")]

    def function(self, path: str):
        t = pd.read_csv(path)
        self.parent.dataset.adata.obs["plug_v"] = self.parent.dataset.adata.obs["grp"].astype(str).map(
            dict(zip(t["grp"], t["v"]))).astype(float).to_numpy()


@pytest.fixture(autouse=True)
def plugin(tmp_path, monkeypatch):
    saved_steps = {k: list(v) for k, v in methods_registry.items()}
    saved = (dict(viewers._registered), dict(resources._registry), dict(plot_presets._registry),
             {k: dict(v) for k, v in readers_registry.items()})
    use_r = sclab.settings.use_r
    monkeypatch.setenv("SCLAB_CACHE_DIR", str(tmp_path / "cache"))
    register_step("Plugin")(type("PlugA", (ProcessorStepBase,), {
        "name": "plug_a", "description": "Plug A", "params": [], "function": _scores,
        "outputs": staticmethod(_outputs)}))
    register_viewer("plug_a", _view, label="Score table", plugin="plugpkg")
    register_step("Plugin")(PlugTable)
    plot_presets.register("spatial", "Spatial (tissue)", plot={"data_key": "X_spatial"}, when="obsm:X_spatial",
                          plugin="plugpkg")
    plot_presets.register("nowhere", "Nowhere", plot={"data_key": "X_none"}, when="obsm:X_none", plugin="plugpkg")
    register_reader(".plugtab", lambda path, **kw: pd.read_csv(path), kind="table", plugin="plugpkg")
    call("dataset.close")
    yield
    call("dataset.close")
    sclab.settings.use_r = use_r
    rpc._R_PRESENT = None
    methods_registry.clear()
    methods_registry.update(saved_steps)
    for reg, old in zip((viewers._registered, resources._registry, plot_presets._registry), saved[:3]):
        reg.clear()
        reg.update(old)
    for k, v in saved[3].items():
        readers_registry[k].clear()
        readers_registry[k].update(v)


# ---------------------------------------------------------------- 1. R methods


def test_settings_r_browser_and_kernel(tmp_path, monkeypatch):
    call("dataset.open", path=_write(tmp_path), name="d.h5ad")
    monkeypatch.setattr(sclab.settings, "use_r", False)
    assert call("settings.r") == {"use_r": False, "available": False}  # the browser: no R
    assert fail("settings.r", use_r=True)["message"] == rpc.R_NONE
    assert call("settings.r", use_r=False) == {"use_r": False, "available": False}

    monkeypatch.setattr(rpc.S, "environment", "kernel")
    monkeypatch.setattr(rpc, "_R_PRESENT", True)  # a kernel whose machine has R
    refreshed = []
    monkeypatch.setattr(type(rpc.S.session), "refresh", lambda self: refreshed.append(self))
    assert call("settings.r", use_r=True) == {"use_r": True, "available": True}
    assert sclab.settings.use_r is True and refreshed == [rpc.S.session]
    assert call("settings.r", use_r=True)["use_r"] and len(refreshed) == 1  # unchanged: no refresh
    assert call("settings.r", use_r=False)["use_r"] is False and len(refreshed) == 2


def test_r_off_reason_in_app_words(tmp_path, monkeypatch):
    from sclab.examples.processor_steps import _doublet_detection as dd

    monkeypatch.setattr(dd, "_pyscdblfinder_available", lambda: True)
    call("dataset.open", path=_write(tmp_path), name="d.h5ad")
    monkeypatch.setattr(sclab.settings, "use_r", False)
    state = call("step.panel_state", step="doublet_detection", params={"flavor": "scDblFinder", "backend": "r"})
    assert state["reason"] == rpc.R_NONE and state["r_off"] is True  # the browser: R can't be turned on
    backend = state["params"]["backend"]
    assert "r" not in [o[1] for o in backend["options"]]
    monkeypatch.setattr(rpc.S, "environment", "kernel")
    monkeypatch.setattr(rpc, "_R_PRESENT", True)
    state = call("step.panel_state", step="doublet_detection", params={"flavor": "scDblFinder", "backend": "r"})
    assert state["reason"] == rpc.R_OFF == "Uses R · turn on R methods in Settings › Backend"
    assert rpc.SCLAB_R_OFF not in json.dumps(state)
    state = call("step.panel_state", step="doublet_detection", params={"flavor": "scrublet"})
    assert state["r_off"] is False


def test_r_history_refused_as_uses_r(tmp_path, monkeypatch):
    from sclab.examples.processor_steps import _doublet_detection as dd

    def fake_scdblfinder(adata, key_added, backend, **_):
        adata.obs[f"{key_added}_label"] = pd.Categorical(["singlet"] * adata.n_obs)
        adata.obs[f"{key_added}_score"] = np.zeros(adata.n_obs)

    monkeypatch.setattr(dd, "scdblfinder", fake_scdblfinder)
    monkeypatch.setattr(dd, "_r_available", lambda: True)
    monkeypatch.setattr(dd, "missing", lambda feature: None)
    monkeypatch.setattr(dd, "_pyscdblfinder_available", lambda: True)
    monkeypatch.setattr(rpc.S, "environment", "kernel")
    monkeypatch.setattr(rpc, "_R_PRESENT", True)
    path = _write(tmp_path)
    call("dataset.open", path=path, name="d.h5ad")
    call("settings.r", use_r=True)
    call("step.run", step="doublet_detection", params={"flavor": "scDblFinder", "backend": "r"})
    history = call("dataset.summary")["history"]
    entry = next(e for e in history if e["params"].get("backend") == "r")
    call("settings.r", use_r=False)
    call("dataset.open", path=path, name="d.h5ad")
    err = fail("session.replay", entries=[entry])
    assert err["type"] == "UsesR" and rpc.R_OFF in err["message"] and rpc.SCLAB_R_OFF not in err["message"]
    call("settings.r", use_r=True)  # "Turn on R methods": the replay goes on
    assert call("session.replay", entries=[entry])["history"][-1]["params"]["backend"] == "r"


# ---------------------------------------------------------------- 2. the counts layer's caveat


def test_counts_warning_panel_and_summary(tmp_path):
    s = call("dataset.open", path=_write(tmp_path, counts_float=True), name="d.h5ad")
    note = {"layer": "counts", "reason": "not whole numbers", "text": "Layer counts doesn't look like raw counts · not whole numbers"}
    assert s["counts_warning"] == note
    for step in ("qc", "preprocess"):
        state = call("step.panel_state", step=step)
        assert state["counts_warning"] == note, step
        assert state["warning"].endswith(note["text"]) and "does not look like" not in state["warning"]
    assert call("step.panel_state", step="pca")["counts_warning"] is None


def test_counts_warning_none_for_raw_counts(tmp_path):
    s = call("dataset.open", path=_write(tmp_path), name="d.h5ad")
    assert s["counts_warning"] is None and call("step.panel_state", step="qc")["counts_warning"] is None


def test_counts_note_texts():
    text = "Counts layer 'umi' does not look like raw counts (negative values, non-integer values, max 3): steps that need raw counts may give wrong results"
    assert rpc.counts_note(text)["reason"] == "negative values · not whole numbers"
    assert rpc.counts_note("Some other warning") is None and rpc.counts_note(None) is None


# ---------------------------------------------------------------- 3. results viewers


def test_results_views_and_full_table(tmp_path):
    call("dataset.open", path=_write(tmp_path), name="d.h5ad")
    assert call("results.views") == []
    entry = call("step.run", step="plug_a", params={})["entry"]
    views = call("results.views")
    assert len(views) == 1
    v = views[0]
    hist = call("dataset.summary")["history"]
    assert v["step"] == "Plug A" and v["viewer"] == "_view" and v["label"] == "Score table" and v["plugin"] == "plugpkg"
    assert hist[v["entry_index"]]["step"] == entry["step"]
    g = v["view"]
    assert g["type"] == "group" and g["title"] == "Plug A" and [x["type"] for x in g["views"]] == ["table", "figure", "markdown"]
    table = g["views"][0]
    assert table["total_rows"] == N and table["rows"][0][-1] is None  # NaN as null
    assert table["download_name"] == "scores"
    assert g["views"][1]["figure"]["layout"] == {"height": 300} and g["views"][1]["figure"]["data"][0]["x"][0] is None
    cut = call("results.views", step="plug_a", max_rows=5)[0]["view"]["views"][0]
    assert len(cut["rows"]) == 5 and cut["total_rows"] == N
    full = call("results.views", max_rows=None)[0]["view"]["views"][0]
    assert len(full["rows"]) == N

    csv = call("results.table", result=v["result"], viewer=v["viewer"], path=[0])
    assert csv["filename"] == "scores.csv" and csv["rows"] == N
    back = pd.read_csv(__import__("io").StringIO(csv["text"]))
    assert len(back) == N and math.isnan(back["plug_score"][0]) and back["plug_score"][N - 1] == N - 1
    assert len(call("results.table", result=v["result"], viewer=v["viewer"], path=[0], format="json")["rows"]) == N
    assert fail("results.table", result=v["result"], viewer=v["viewer"], path=[1])["type"] == "TypeError"
    assert fail("results.table", result="nope", viewer=v["viewer"], path=[0])["type"] == "KeyError"


# ---------------------------------------------------------------- 4. resources


@pytest.fixture
def served(tmp_path, monkeypatch):
    """A resource 'at' a URL: sclab's download copies a local file (no network)."""
    source = tmp_path / "served.csv"
    pd.DataFrame({"grp": list("ABC"), "v": [1, 2, 3]}).to_csv(source, index=False)
    sha = hashlib.sha256(source.read_bytes()).hexdigest()
    calls = []

    def fake_download(url, dest_dir, progress=None, suffixes=None):
        calls.append(url)
        if progress:
            progress(5, 10)
            progress(10, 10)
        path = Path(dest_dir) / Path(url).name
        shutil.copy(source, path)
        return path

    monkeypatch.setattr(_io, "download", fake_download)
    resources.register("plug_meta", "https://example.org/data/meta.csv", sha, kind="plug_table", license="CC BY 4.0",
                       citation="nobody2026", description="Plug metadata", size=source.stat().st_size, plugin="plugpkg")
    return source, sha, calls


def test_resources_list_get_run_and_record(tmp_path, served):
    source, sha, calls = served
    call("dataset.open", path=_write(tmp_path), name="d.h5ad")
    st = next(s for s in call("steps.list") if s["name"] == "plug_resource_table")
    p = st["params"][0]
    assert ".csv" in p["accept"] and ".plugtab" in p["accept"] and "table" not in p["accept"]  # expanded, plugins' too
    assert p["resources"] == [{"name": "plug_meta", "description": "Plug metadata", "size": source.stat().st_size,
                               "license": "CC BY 4.0", "citation": "nobody2026", "cached": False}]
    listed = call("resources.list", kind="plug_table")
    assert [r["name"] for r in listed] == ["plug_meta"] and listed[0]["cached"] is False and listed[0]["sha256"] == sha
    assert call("resources.list", kind="other") == []

    progress = []
    rpc.set_progress(lambda label, done=None, total=None: progress.append((label, done, total)))
    try:
        got = call("resources.get", name="plug_meta")
    finally:
        rpc.set_progress(None)
    assert got["downloaded"] is True and Path(got["path"]).read_bytes() == source.read_bytes()
    assert progress[-1] == ("Downloading plug_meta", 10, 10)
    again = call("resources.get", name="plug_meta")
    assert again["downloaded"] is False and again["path"] == got["path"] and len(calls) == 1
    assert call("resources.info", name="plug_meta")["cached"] is True
    state = call("step.panel_state", step="plug_resource_table", params={"path": got["path"]})
    assert state["params"]["path"]["resources"][0]["cached"] is True and state["reason"] is None

    entry = call("step.run", step="plug_resource_table", params={"path": got["path"]})["entry"]
    assert entry["params"]["path_resource"] == "plug_meta" and entry["params"]["path_sha256"] == sha
    assert fail("resources.get", name="nope")["type"] == "KeyError"


def test_resources_get_staged_checks_sha(tmp_path, served):
    source, sha, _ = served
    bad = tmp_path / "bad.csv"
    bad.write_text("grp,v\nA,9\n")
    err = fail("resources.get", name="plug_meta", staged=str(bad))
    assert err["type"] == "ValueError" and "sha256" in err["message"] and not bad.exists()
    assert call("resources.info", name="plug_meta")["cached"] is False
    good = tmp_path / "good.csv"
    shutil.copy(source, good)
    got = call("resources.get", name="plug_meta", staged=str(good))
    assert got["downloaded"] is True and not good.exists() and Path(got["path"]).read_bytes() == source.read_bytes()


def test_replay_uses_this_machines_copy(tmp_path, served, monkeypatch):
    source, sha, calls = served
    path = _write(tmp_path)
    call("dataset.open", path=path, name="d.h5ad")
    got = call("resources.get", name="plug_meta")
    entry = call("step.run", step="plug_resource_table", params={"path": got["path"]})["entry"]
    # another machine: another cache, the file not fetched yet; the entry names the first machine's path
    monkeypatch.setenv("SCLAB_CACHE_DIR", str(tmp_path / "other-cache"))
    call("dataset.open", path=path, name="d.h5ad")
    s = call("session.replay", entries=[entry])
    assert s["history"][-1]["params"]["path"].startswith(str(tmp_path / "other-cache")) and len(calls) == 2


def test_resource_path_only_registered_cached_files(tmp_path, served):
    got = call("resources.get", name="plug_meta")
    assert rpc.resource_path(got["path"]) == got["path"]
    other = Path(got["path"]).parent / "other.csv"
    other.write_text("x")
    for p in (str(other), str(Path(got["path"]).parent), "/etc/passwd", "", None, "https://example.org/data/meta.csv"):
        assert rpc.resource_path(p) is None, p


# ---------------------------------------------------------------- 5. readers, 6. plot presets


def test_env_info_readers():
    r = call("env.info")["readers"]
    assert r["adata"][:3] == [".h5", ".h5ad", ".zarr"] and ".plugtab" in r["table"] and ".csv.gz" in r["table"]


def test_plot_presets(tmp_path):
    call("dataset.open", path=_write(tmp_path), name="d.h5ad")
    assert call("plot.presets") == [{"name": "spatial", "label": "Spatial (tissue)", "plot": {"data_key": "X_spatial"},
                                     "when": "obsm:X_spatial", "plugin": "plugpkg"}]


# ---------------------------------------------------------------- 7. citations: a plugin's registered keys


def test_plugin_citation_keys_listed(tmp_path, monkeypatch):
    """A key a plugin registers (sclab.citations.register) shows in the Citations tab (citations.list) like sclab's:
    recorded by a run on a resource that names it, and by a plugin step that @cites it."""
    from sclab import citations
    from sclab._citations import cites

    cited = tmp_path / "cited.csv"  # another file: a resource is known by its sha256
    pd.DataFrame({"grp": list("ABC"), "v": [4, 5, 6]}).to_csv(cited, index=False)
    sha = hashlib.sha256(cited.read_bytes()).hexdigest()
    monkeypatch.setattr(_io, "download", lambda url, dest_dir, progress=None, suffixes=None: Path(
        shutil.copy(cited, Path(dest_dir) / Path(url).name)))
    citations.register("plugx2025", """@article{plugx2025, author = {Doe, Jane and Roe, Richard},
      title = {{PlugX}: a method}, journal = {Bioinformatics}, year = {2025}, doi = {10.1000/xyz}}""", plugin="plugpkg")
    citations.register("plugy2024", {"use": "PlugY", "kind": "software", "authors": [("Poe", "Ann")], "title": "PlugY",
                                     "journal": "Zenodo", "year": 2024, "url": "https://example.org/plugy"},
                       plugin="plugpkg")
    try:
        resources.register("plug_meta_cited", "https://example.org/data/cited.csv", sha, kind="plug_table",
                           citation="plugx2025", description="Plug metadata", plugin="plugpkg")

        @cites("plugy2024")
        def plug_method(adata):  # a plugin's method: cites records for its AnnData argument
            adata.obs["plug_c"] = 1.0

        def _cited(self):
            plug_method(self.parent.dataset.adata)

        register_step("Plugin")(type("PlugC", (ProcessorStepBase,), {
            "name": "plug_c", "description": "Plug C", "params": [], "function": _cited}))
        call("dataset.open", path=_write(tmp_path), name="d.h5ad")
        got = call("resources.get", name="plug_meta_cited")
        call("step.run", step="plug_resource_table", params={"path": got["path"]})
        call("step.run", step="plug_c", params={})
        listing = call("citations.list")
        by = {e["key"]: e for e in listing["entries"]}
        n = len(call("dataset.summary")["history"])
        assert by["plugx2025"]["section"] == "methods" and by["plugx2025"]["authors_short"] == "Doe"
        assert [u["index"] for u in by["plugx2025"]["used_by"]] == [n - 2]
        assert "PlugX: a method" in by["plugx2025"]["text"] and "@article{plugx2025" in by["plugx2025"]["bibtex"]
        assert by["plugy2024"]["section"] == "software" and [u["index"] for u in by["plugy2024"]["used_by"]] == [n - 1]
        assert "plugx2025" in call("citations.export", format="bibtex")
    finally:
        for k in ("plugx2025", "plugy2024"):
            citations.unregister(k)
