"""Plugins (sclab_web.plugins): third-party distributions with a ``sclab_web.plugins`` entry point add steps that sclab
knows nothing about. The fake plugins here are real distributions on sys.path (a dist-info folder with
entry_points.txt, which importlib.metadata reads as for an installed package): one that works, one that fails on
import, one whose step takes a built-in's name, one whose step constructor raises. Synthetic data only."""

from __future__ import annotations

import contextlib
import json
import sys
import textwrap

import anndata as ad
import numpy as np
import pandas as pd
import pytest

from sclab_web import plugins, rpc

FAKE = '''
import pandas as pd

from sclab.dataset.processor import schema
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.methods import register_step, register_workflow
from sclab.workflows import Workflow


def label_columns(adata, column, prefix, upper):
    """The plugin's own library function (what the generated code calls)."""
    values = adata.obs[column].astype(str)
    adata.obs[f"{prefix}_label"] = pd.Categorical(values.str.upper() if upper else values)
    adata.obs[f"{prefix}_score"] = (values.str.len() / 10).astype(float).to_numpy()


@register_step("Annotation", short_label="Fake")
class FakeLabel(ProcessorStepBase):
    name = "fake_label"
    description = "Fake Label"
    params = [
        schema.Choice("column", "Column", schema.ObsColumns()),
        schema.Bool("upper", "Upper case", True),
        schema.Text("prefix", "Prefix", "fake"),
    ]

    def validate(self, params):
        if not params.get("column"):
            return "Choose a column"
        return None

    def tool(self, params):
        return "Python · fakeplug.label_columns"

    def to_code(self, params):
        args = ", ".join(f"{k}={params[k]!r}" for k in ("column", "prefix", "upper"))
        return f"import fakeplug\\nfakeplug.label_columns(adata, {args})"

    @staticmethod
    def outputs(params, adata):
        p = params.get("prefix", "fake")
        return [{"kind": "obs_columns", "location": {"obs": [f"{p}_label", f"{p}_score"]}, "title": "Fake labels"}]

    def function(self, column=None, upper=True, prefix="fake"):
        label_columns(self.parent.dataset.adata, column, prefix, upper)


@register_step("Annotation", short_label="Bins")
class FakeBins(ProcessorStepBase):
    """A plot-only step (as scBAMqc's violins): its action asks for a plot and records nothing (sclab dev75: the
    result is only {"plot": ...})."""

    name = "fake_bins"
    description = "Fake Bins"
    plot_only = True
    params = []
    actions = [schema.Action("show_bins", "Show bins")]

    def function(self):
        pass

    def show_bins(self):
        request = "ctrl_value_change_request"
        self.broker.publish(request, data_key="metadata", selected_axes_1="fk_label")
        self.broker.publish(request, selected_axes_2="fk_score")


# a workflow the plugin ships (sclab dev75: sclab.workflows.register; its plugin: this package)
register_workflow(Workflow.from_dict({
    "name": "Fake QC",
    "description": "Label, then keep the A cells",
    "steps": [
        {"step": "fake_label", "defaults": {"column": "group", "prefix": "fk"}},
        {"step": "filter_rows", "label": "Keep A", "defaults": {"filters": {"fk_label": {"isin": ["A"]}}}},
    ],
}), name="fake_qc")
'''

BROKEN = "raise ImportError('needs a package that is not there')\n"

DUP = '''
from sclab.dataset.processor import schema
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.methods import register_step


def register():
    @register_step("Processing")
    class MyOk(ProcessorStepBase):  # fine on its own: taken out again with the plugin
        name = "my_ok"
        description = "My Ok"
        params = [schema.Bool("x", "X")]

    @register_step("Processing")
    class MyQC(ProcessorStepBase):
        name = "my_qc"
        description = "QC"  # sclab's own QC's
        params = [schema.Bool("x", "X")]
'''

BADINIT = '''
from sclab.dataset.processor import schema
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.methods import register_step


@register_step("Annotation")
class BadInit(ProcessorStepBase):
    name = "bad_init"
    description = "Bad Init"
    params = [schema.Bool("x", "X")]

    def __init__(self, parent):
        raise ValueError("no model folder")
'''

NEEDPKG = '''
from sclab import Missing
from sclab.dataset.processor import schema
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.methods import register_step


@register_step("Annotation")
class NeedPkg(ProcessorStepBase):
    name = "need_pkg"
    description = "Need Pkg"
    params = [schema.Bool("x", "X")]

    def unavailable(self, params):
        return Missing("Needs notinstalledpkg", ["notinstalledpkg"])
'''

NONAME = '''
from sclab.dataset.processor import schema
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.methods import register_step


@register_step("Annotation")
class NoName(ProcessorStepBase):
    description = ""
    params = [schema.Bool("x", "X")]
'''

FILEPLUG = '''
import pandas as pd

from sclab.dataset.processor import schema
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.methods import register_step


@register_step("Annotation", short_label="Fake table")
class FakeTable(ProcessorStepBase):
    """A plugin step with a File param (sclab dev74 schema.File): a table of barcodes and a label, joined into obs."""

    name = "fake_table"
    description = "Fake Table"
    params = [schema.File("table_path", "Table", (".csv", ".csv.gz"), kind="table", what="Fake table")]

    def validate(self, params):
        return None if params.get("table_path") else "Choose a table"

    def to_code(self, params):
        return f"import pandas as pd\\nadata.obs['fake_tab'] = pd.read_csv({params['table_path']!r}, index_col=0)['label']"

    def function(self, table_path=None):
        t = pd.read_csv(table_path, index_col=0)
        adata = self.parent.dataset.adata
        adata.obs["fake_tab"] = t["label"].reindex(adata.obs_names).astype("category")
'''

READPLUG = '''
import anndata as ad
import numpy as np
import pandas as pd

from sclab.io import register_reader


def read_fakecsv(path):
    """A CSV of counts, a row per cell (its name first), a column per gene, as an AnnData."""
    df = pd.read_csv(path, index_col=0)
    return ad.AnnData(df.to_numpy(np.float32), obs=pd.DataFrame(index=df.index.astype(str)),
                      var=pd.DataFrame(index=df.columns.astype(str)))


register_reader(".fakecsv", read_fakecsv, label="Fake CSV")
'''

PLUGINS = {  # distribution -> (module, its source, entry point value)
    "fakeplug": ("fakeplug", FAKE, "fakeplug"),
    "brokenplug": ("brokenplug", BROKEN, "brokenplug"),
    "dupplug": ("dupplug", DUP, "dupplug:register"),
    "badplug": ("badplug", BADINIT, "badplug"),
    "needplug": ("needplug", NEEDPKG, "needplug"),
    "nonameplug": ("nonameplug", NONAME, "nonameplug"),
    "fileplug": ("fileplug", FILEPLUG, "fileplug"),
    "readplug": ("readplug", READPLUG, "readplug"),
}


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def fail(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert not r["ok"], r
    return r["error"]


@pytest.fixture(scope="module")
def site(tmp_path_factory):
    """The fake plugins, installed as a pip install would leave them (a module and its dist-info), on sys.path."""
    root = tmp_path_factory.mktemp("site")
    for dist, (module, source, value) in PLUGINS.items():
        (root / f"{module}.py").write_text(textwrap.dedent(source))
        info = root / f"{dist}-0.1.0.dist-info"
        info.mkdir()
        (info / "METADATA").write_text(f"Metadata-Version: 2.1\nName: {dist}\nVersion: 0.1.0\n")
        (info / "RECORD").write_text(f"{module}.py,,\n")  # what maps the module to its distribution
        (info / "entry_points.txt").write_text(f"[sclab_web.plugins]\n{dist.removesuffix('plug')} = {value}\n")
    sys.path.insert(0, str(root))
    call("dataset.close")
    plugins.reset()
    yield root
    call("dataset.close")
    plugins.reset()
    sys.path.remove(str(root))
    for _, (module, _, _) in PLUGINS.items():
        sys.modules.pop(module, None)
    from sclab import workflows

    workflows._registered.pop("fake_qc", None)  # sclab has no unregister: the other tests list sclab's own only
    from sclab.io import unregister_reader

    with contextlib.suppress(KeyError):
        unregister_reader(".fakecsv")
    plugins.load()  # the plugins installed here registered again, as before these tests


@pytest.fixture()
def data(tmp_path, site):
    rng = np.random.default_rng(0)
    counts = rng.poisson(1.0, (40, 15)).astype(np.float32)
    obs = pd.DataFrame({"group": pd.Categorical(rng.choice(["a", "bb", "ccc"], 40))}, index=[f"c{i}" for i in range(40)])
    a = ad.AnnData(X=counts, obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(15)]))
    path = str(tmp_path / "plug.h5ad")
    a.write_h5ad(path)
    # the full path as the name: the generated code reads it back
    call("dataset.open", path=path, name=path)
    yield path
    call("dataset.close")


def by_name(listed):
    return {p["name"]: p for p in listed}


def test_env_info_lists_plugins(site):
    got = by_name(call("env.info")["plugins"])
    assert set(got) >= {"fake", "broken", "dup", "bad", "need", "noname"}  # and any plugin installed here
    fake = got["fake"]
    assert fake["package"] == "fakeplug" and fake["version"] == "0.1.0" and fake["error"] is None
    assert fake["steps"] == [
        {"name": "fake_label", "title": "Fake Label", "category": "annotation"},
        {"name": "fake_bins", "title": "Fake Bins", "category": "annotation"},
    ]
    # packages.list (Settings) carries the same list
    assert by_name(call("packages.list")["plugins"]) == got


def test_broken_plugins_reported_not_fatal(site, data):
    got = by_name(call("env.info")["plugins"])
    assert got["broken"]["error"] == "ImportError: needs a package that is not there"
    assert got["broken"]["steps"] == []
    # a step named like sclab's own: refused, its class out of the registry (sclab would refuse to build any Session)
    assert got["dup"]["error"] == "ValueError: Step name already used · QC" and got["dup"]["steps"] == []
    assert got["noname"]["error"] == "ValueError: Step has no name or description" and got["noname"]["steps"] == []
    steps = {s["name"]: s for s in call("steps.list")}
    assert "my_qc" not in steps and "my_ok" not in steps and "qc" in steps
    # a constructor that raises: listed, unavailable with the error (sclab's "Type: message"); the others build
    bad = steps["bad_init"]
    assert bad["available"] is False and bad["unavailable"] == "ValueError: no model folder"
    assert steps["fake_label"]["available"] is True


def test_missing_package_links_to_packages(data):
    """A plugin step unavailable for a missing package (a sclab Missing): its reason ends with the words the app links
    to Settings → Packages, and keeps the pip names to install."""
    why = "Needs notinstalledpkg · install it in Settings → Packages"
    panel = call("step.panel_state", step="need_pkg", params={})
    assert panel["unavailable"] == why and panel["needs"] == ["notinstalledpkg"]
    assert panel["install"] is None  # not a feature the app bundles: no Install and run, the words link to Packages
    assert plugins.INSTALL_HINT in why
    got = by_name(call("env.info")["plugins"])  # and Settings → Packages lists what to install
    assert got["need"]["needs"] == ["notinstalledpkg"] and got["fake"]["needs"] == [] and got["bad"]["needs"] == []


def test_step_schema_and_panel(data):
    st = next(s for s in call("steps.list") if s["name"] == "fake_label")
    assert st["category"] == "annotation" and st["label"] == "Fake Label" and st["short_label"] == "Fake"
    assert [(p["type"], p["name"], p["default"]) for p in st["params"]] == [
        ("Choice", "column", None),
        ("Bool", "upper", True),
        ("Text", "prefix", "fake"),
    ]
    panel = call("step.panel_state", step="fake_label", params={})
    assert panel["reason"] == "Choose a column" and panel["unavailable"] is None
    assert ["group", "group"] in panel["params"]["column"]["options"]
    panel = call("step.panel_state", step="fake_label", params={"column": "group"})
    assert panel["reason"] is None and panel["tool"] == "Python · fakeplug.label_columns"
    # refused like a built-in step: nothing recorded
    call("step.panel_state", step="fake_label", unset=["column"])
    assert fail("step.run", step="fake_label", params={})["message"] == "Choose a column"
    assert call("dataset.summary")["history"] == []


def test_run_history_code_replay(data):
    out = call("step.run", step="fake_label", params={"column": "group", "prefix": "fk"})
    assert out["entry"]["step"] == "Fake Label" and out["entry"]["status"] == "success"
    assert out["entry"]["params"] == {"column": "group", "upper": True, "prefix": "fk"}
    assert out["entry"]["step_versions"] == {"fakeplug": "0.1.0"}  # the plugin's distribution, recorded by sclab
    obs = {o["name"]: o for o in out["summary"]["obs"]}
    assert obs["fk_label"]["kind"] == "categorical" and obs["fk_score"]["kind"] == "numeric"
    want = rpc.S.adata.obs[["fk_label", "fk_score"]].copy()
    assert set(want["fk_label"].cat.categories) == {"A", "BB", "CCC"}
    history = out["summary"]["history"]

    # the generated code runs in a plain namespace: the plugin's own import and call
    code = call("session.code")["code"]
    assert "# Fake Label\nfakeplug.label_columns(adata, column='group', prefix='fk', upper=True)" in code
    head = code.split("\n# Fake Label\n")[0]
    assert "fakeplug 0.1.0" in head.splitlines()[1] and "\nimport fakeplug\n" in head  # header versions, hoisted import
    ns: dict = {}
    exec(compile(code, "generated", "exec"), ns)
    pd.testing.assert_frame_equal(ns["adata"].obs[["fk_label", "fk_score"]], want)

    # History replays on a fresh copy of the data with the same params
    call("dataset.open", path=data, name=data)
    assert "fk_label" not in rpc.S.adata.obs
    call("session.replay", entries=history)
    pd.testing.assert_frame_equal(rpc.S.adata.obs[["fk_label", "fk_score"]], want)
    assert call("dataset.summary")["history"][0]["params"] == history[0]["params"]
    # the results registry knows what it wrote
    assert any(r.get("step") == "Fake Label" for r in rpc.S.session.results())


def test_no_plugins_switch(site, monkeypatch):
    monkeypatch.setenv("SCLAB_WEB_NO_PLUGINS", "1")
    plugins.reset()
    try:
        assert call("env.info")["plugins"] == []
    finally:
        monkeypatch.delenv("SCLAB_WEB_NO_PLUGINS")
        plugins.reset()
        for _, (module, _, _) in PLUGINS.items():  # imported once: so that the next load registers them again
            sys.modules.pop(module, None)
    assert {p["name"] for p in call("env.info")["plugins"]} >= {"fake", "broken", "dup", "bad"}


def test_imported_before_load(site):
    """A plugin module imported before sclab-web loads the entry points (e.g. in a notebook in the kernel): its steps
    are still attributed to it, not refused as taken."""
    plugins.reset()
    for _, (module, _, _) in PLUGINS.items():
        sys.modules.pop(module, None)
    import fakeplug  # noqa: F401 - registers FakeLabel now

    got = by_name(call("env.info")["plugins"])
    assert got["fake"]["error"] is None
    assert [s["name"] for s in got["fake"]["steps"]] == ["fake_label", "fake_bins"]


def test_file_param_from_the_schema(data, tmp_path):
    """A plugin step with a File param (sclab dev74 schema.File): steps.list gives its type, suffixes and kind (the app
    renders the Files picker for it), rpc.file_params finds it (the kernel's root guard), a run records the file's
    name, sha256 and size, and a replay refuses a changed file with sclab's words."""
    st = next(s for s in call("steps.list") if s["name"] == "fake_table")
    (p,) = st["params"]
    assert (p["type"], p["name"], p["accept"], p["kind"], p["default"], p["what"]) == (
        "File", "table_path", [".csv", ".csv.gz"], "table", None, "Fake table")
    assert [f.name for f in rpc.file_params("fake_table")] == ["table_path"]
    assert [f.name for f in rpc.file_params("Fake Table")] == ["table_path"]  # by its History description too
    assert [f.name for f in rpc.file_params("attach_metadata")] == ["path"]
    assert rpc.file_params("fake_label") == [] and rpc.file_params("no_such_step") == [] and rpc.file_params(None) == []
    assert call("step.panel_state", step="fake_table", params={})["params"]["table_path"]["value"] is None  # empty: null
    table = tmp_path / "labels.csv"
    table.write_text("barcode,label\n" + "\n".join(f"c{i},L{i % 2}" for i in range(40)) + "\n")
    out = call("step.run", step="fake_table", params={"table_path": str(table)})
    rec = out["entry"]["params"]
    assert rec["table_path"] == str(table) and rec["table_file"] == "labels.csv" and rec["table_size"] == table.stat().st_size
    assert len(rec["table_sha256"]) == 64
    history = out["summary"]["history"]
    # the same table: replays; a changed one: refused, nothing applied, sclab's words (the app maps them: fileRefusal)
    call("dataset.open", path=data, name=data)
    call("session.replay", entries=history)
    assert "fake_tab" in rpc.S.adata.obs
    call("dataset.open", path=data, name=data)
    table.write_text("barcode,label\nc0,X\n")
    err = fail("session.replay", entries=history)
    assert err["type"] == "ValueError" and "Fake table 'labels.csv' is missing or changed (sha256 differs)" in err["message"], err
    assert "fake_tab" not in rpc.S.adata.obs


def test_file_record_follows_a_renamed_library_file(data, tmp_path):
    """A library file renamed after the run (files.py: the path carries the new name, the same fingerprint): the replay
    sends the new path; rpc's _file_renamed makes the record follow it, so sclab sees the params it records."""
    import hashlib

    body = "barcode,label\n" + "\n".join(f"c{i},L{i % 3}" for i in range(40)) + "\n"
    sha = hashlib.sha256(body.encode()).hexdigest()
    folder = tmp_path / "files" / sha
    folder.mkdir(parents=True)
    (folder / "labels.csv").write_text(body)
    entry = call("step.run", step="fake_table", params={"table_path": str(folder / "labels.csv")})["entry"]
    assert entry["params"]["table_sha256"] == sha
    (folder / "labels.csv").rename(folder / "renamed.csv")
    call("dataset.open", path=data, name=data)
    moved = {**entry, "params": {**entry["params"], "table_path": str(folder / "renamed.csv")}}
    call("session.replay", entries=[moved])
    got = call("dataset.summary")["history"][0]["params"]
    assert got["table_file"] == "renamed.csv" and got["table_sha256"] == sha
    # another fingerprint in the path than recorded: not a rename, left to sclab
    other = {**entry, "params": {**entry["params"], "table_path": str(tmp_path / "files" / ("0" * 64) / "renamed.csv")}}
    assert rpc._file_renamed(other) is other


def test_plot_only_action_reports_its_plot(data):
    """A plot-only action (sclab dev75: run_action returns only {"plot": ...}): no History entry, the plot it asked for."""
    call("step.run", step="fake_label", params={"column": "group", "prefix": "fk"})
    out = call("step.action", step="fake_bins", action="show_bins")
    assert out["entry"] is None
    assert out["plot"] == {"data_key": "metadata", "selected_axes_1": "fk_label", "selected_axes_2": "fk_score"}
    assert [e["step"] for e in out["summary"]["history"]] == ["Fake Label"]  # nothing recorded
    # a run that records an entry: the entry without "plot", plot apart (None: the step asked for none)
    run = call("step.run", step="fake_label", params={"column": "group", "prefix": "fk2"})
    assert run["entry"]["step"] == "Fake Label" and "plot" not in run["entry"] and run["plot"] is None


def test_plugin_workflow_listed_and_set(data):
    """A workflow a plugin registered (sclab dev75): workflow.list lists it after sclab's with its plugin; workflow.set
    takes its key and the active workflow carries the plugin."""
    listed = call("workflow.list")
    keys = [w["key"] for w in listed["builtin"]]
    assert "fake_qc" in keys and keys.index("fake_qc") > keys.index("standard")
    fq = next(w for w in listed["builtin"] if w["key"] == "fake_qc")
    assert fq["plugin"] == "fakeplug" and fq["name"] == "Fake QC" and fq["n_steps"] == 2
    assert next(w for w in listed["builtin"] if w["key"] == "standard")["plugin"] is None
    out = call("workflow.set", key="fake_qc")
    assert out["workflow"]["key"] == "fake_qc" and out["workflow"]["plugin"] == "fakeplug"
    names = [s["name"] for s in out["steps"]]
    assert names.index("fake_label") < names.index("filter_rows")  # in the workflow's order, its Keep / Drop slot too
    assert call("workflow.list")["active"]["plugin"] == "fakeplug"
    # Session(workflow=key) takes it as well
    from sclab.session import Session

    assert Session(rpc.S.adata.copy(), workflow="fake_qc").workflow.name == "Fake QC"


def _fakecsv(path, n=30, g=12):
    rng = np.random.default_rng(3)
    counts = rng.poisson(2.0, (n, g))
    df = pd.DataFrame(counts, index=[f"cell{i}" for i in range(n)], columns=[f"gene{j}" for j in range(g)])
    df.to_csv(path)
    return counts


def test_plugin_dataset_reader_opens(site, tmp_path):
    """A plugin's dataset type (sclab dev77 ``register_reader``, kind "adata"): env.info lists its suffix and format
    name, dataset.inspect names it (the size check's Format), dataset.open reads it through sclab's read_adata in full
    (not view only), and the generated code reads the file by its name. sclab's own types win over a
    plugin's, and a type nobody reads stays refused."""
    r = call("env.info")["readers"]
    assert ".fakecsv" in r["adata"] and r["adata"][:3] == [".h5", ".h5ad", ".zarr"]
    assert r["labels"] == {".fakecsv": "Fake CSV .fakecsv · readplug"}
    path = tmp_path / "cells.fakecsv"
    counts = _fakecsv(path)
    info = call("dataset.inspect", path=str(path))
    assert (info["format"], info["format_label"], info["bytes"], info["can_cap_barcodes"], info["n_obs"]) == (
        "plugin", "Fake CSV .fakecsv · readplug", path.stat().st_size, False, None)
    s = call("dataset.open", path=str(path), name="cells.fakecsv")
    assert (s["n_obs"], s["n_vars"], s["name"], s.get("lazy")) == (30, 12, "cells.fakecsv", False)
    assert np.array_equal(np.asarray(rpc.S.adata.X), counts.astype(np.float32))
    assert call("step.panel_state", step="qc", params={}).get("needs_load") in (None, False)  # computable
    assert "cells.fakecsv" in call("session.code")["code"]
    # the reader, by name: case aside, longest suffix; sclab's own suffix first
    assert rpc.plugin_reader("A/B.FAKECSV")[1] == ".fakecsv"
    assert rpc.plugin_reader("https://h/x/cells.fakecsv?sig=1")[1] == ".fakecsv"
    assert rpc.plugin_reader("cells.fakecsv.h5ad") is None and rpc.plugin_reader("cells.h5ad") is None
    other = tmp_path / "cells.unknowncsv"
    other.write_text("x\n")
    assert call("dataset.inspect", path=str(other))["format"] == "other"
    err = fail("dataset.open", path=str(other), name="cells.unknowncsv")
    assert err["type"] == "ValueError" and ".fakecsv" in err["message"]
    call("dataset.close")
