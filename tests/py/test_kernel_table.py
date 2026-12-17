"""Attach Metadata's tables on a kernel (kernel.py "Attach Metadata's tables"): a table picked in the server files is
read by its server path, nothing copied (table.server_file); one from the browser is kept under .sclab/uploads
(table.adopt); and no table call reads a path outside the server's root (.. and symlinks included)."""

from __future__ import annotations

import os
from pathlib import Path

import numpy as np
import pytest

from conftest import run_code


@pytest.fixture()
def root(kernel, tmp_path):
    """The contents root set to a temp folder holding a synthetic h5ad (cells c0..c79), a metadata csv for the cells, and,
    next to the root, a secret csv a symlink and a '..' try to reach."""
    import anndata as ad
    import pandas as pd
    import scipy.sparse as sp

    _, kc = kernel
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "secret.csv").write_text("barcode,x\nc1,1\n")
    top = tmp_path / "root"
    (top / "data").mkdir(parents=True)
    rng = np.random.default_rng(1)
    X = sp.csr_matrix(rng.poisson(0.6, size=(80, 40)).astype(np.float32))
    obs = pd.DataFrame({"group": pd.Categorical(["a", "b"] * 40)}, index=[f"c{i}" for i in range(80)])
    ad.AnnData(X, obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(40)])).write_h5ad(top / "data" / "syn.h5ad")
    rows = [f"c{i},{'T' if i % 3 else 'B'},D{i % 4}" for i in range(80)]
    (top / "data" / "meta.csv").write_text("barcode,cell_type,donor\n" + "\n".join(rows) + "\n")
    os.symlink(outside / "secret.csv", top / "data" / "link.csv")
    os.symlink(outside, top / "linkdir")
    os.symlink(top / "data" / "meta.csv", top / "data" / "inner.csv")  # a link inside the root is fine
    r = run_code(kc, f"import sclab_web.kernel as k; k._ROOT[0] = {str(top)!r}")
    assert r["status"] == "ok", r
    yield top
    run_code(kc, "import sclab_web.kernel as k; k._ROOT[0] = None")


def ok(r):
    assert r["ok"] is True, r
    return r["result"]


def test_hello_names_the_root(root, comm):
    assert ok(comm.call("hello"))["root"] == str(root)


def test_server_file_is_the_absolute_path(root, comm):
    st = ok(comm.call("table.server_file", {"path": "data/meta.csv"}))
    assert st == {"path": str(root / "data/meta.csv"), "rel": "data/meta.csv", "name": "meta.csv", "bytes": os.path.getsize(root / "data/meta.csv")}
    assert ok(comm.call("table.server_file", {"path": "data/inner.csv"}))["rel"] == "data/inner.csv"
    r = comm.call("table.server_file", {"path": "data/nope.csv"})
    assert r["ok"] is False and r["error"]["type"] == "FileNotFoundError"
    r = comm.call("table.server_file", {"path": "data"})  # a folder is not a table
    assert r["ok"] is False and r["error"]["type"] == "FileNotFoundError"


@pytest.mark.parametrize(
    "path",
    ["../outside/secret.csv", "data/../../outside/secret.csv", "data/link.csv", "linkdir/secret.csv", "{abs_outside}", "/etc/passwd", "https://example.org/a.csv"],
)
def test_paths_outside_the_root_are_refused(root, comm, path):
    path = path.replace("{abs_outside}", str(root.parent / "outside" / "secret.csv"))
    for method, params in (("table.server_file", {"path": path}), ("table.preview", {"path": path})):
        r = comm.call(method, params)
        assert r["ok"] is False, (method, path, r)
        assert r["error"]["type"] == "ValueError", (method, path, r)
        assert "secret" not in r["error"]["message"] or path in r["error"]["message"]


def test_read_by_server_path_and_attach(root, comm):
    ok(comm.call("dataset.open", {"path": str(root / "data/syn.h5ad"), "name": "syn.h5ad"}, timeout=120))
    path = ok(comm.call("table.server_file", {"path": "data/meta.csv"}))["path"]
    pv = ok(comm.call("table.preview", {"path": path}))
    assert pv["name"] == "meta.csv" and pv["on"] == "barcode" and pv["n_rows"] == 80 and pv["matched"] == 80 and pv["columns"] == ["barcode", "cell_type", "donor"]
    # the contents path reads too (relative to the root, as the kernel's working directory)
    assert ok(comm.call("table.preview", {"path": "data/meta.csv"}))["matched"] == 80
    # a symlink inside the root is read
    assert ok(comm.call("table.preview", {"path": str(root / "data/inner.csv")}))["matched"] == 80
    # the step's panel and run take the same path, and refuse one outside the root
    bad = str(root.parent / "outside" / "secret.csv")
    for call in (
        lambda p: comm.call("step.panel_state", {"step": "attach_metadata", "params": {"path": p}}),
        lambda p: comm.call("step.run", {"step": "attach_metadata", "params": {"path": p, "on": "barcode"}}, timeout=120),
        lambda p: comm.call("step.action", {"step": "attach_metadata", "action": "none", "params": {"path": p}}),
    ):
        r = call(bad)
        assert r["ok"] is False and r["error"]["type"] == "ValueError" and "Outside" in r["error"]["message"], r
        r = call("data/link.csv")
        assert r["ok"] is False and r["error"]["type"] == "ValueError", r
    run = ok(comm.call("step.run", {"step": "attach_metadata", "params": {"path": path, "on": "barcode"}}, timeout=120))
    assert run["entry"]["params"]["path"] == path  # what History and the code view record
    names = [c["name"] for c in ok(comm.call("columns.list", {"axis": "obs"}))["columns"]]
    assert "cell_type" in names and "donor" in names
    # the generated code reads the table by the path the kernel opened
    assert path in ok(comm.call("session.code"))["code"]


def test_adopt_keeps_a_table_under_uploads(root, comm):
    tmp = root / "sclab-web-tmp"
    tmp.mkdir()
    (tmp / "a1.csv").write_text("barcode,x\nc1,1\n")
    (tmp / "a2.csv").write_text("barcode,x\nc2,2\n")
    (tmp / "a3.csv.gz").write_bytes(b"x")
    (tmp / "a4.csv.gz").write_bytes(b"y")
    one = ok(comm.call("table.adopt", {"path": "sclab-web-tmp/a1.csv", "name": "meta.csv"}))
    assert one["rel"] == ".sclab/uploads/meta.csv" and one["path"] == str(root / ".sclab/uploads/meta.csv") and one["name"] == "meta.csv"
    assert not (tmp / "a1.csv").exists() and (root / ".sclab/uploads/meta.csv").read_text().startswith("barcode")
    two = ok(comm.call("table.adopt", {"path": "sclab-web-tmp/a2.csv", "name": "meta.csv"}))
    assert two["rel"] == ".sclab/uploads/meta (2).csv" and two["name"] == "meta (2).csv"
    g1 = ok(comm.call("table.adopt", {"path": "sclab-web-tmp/a3.csv.gz", "name": "t.csv.gz"}))
    g2 = ok(comm.call("table.adopt", {"path": "sclab-web-tmp/a4.csv.gz", "name": "t.csv.gz"}))
    assert [g1["name"], g2["name"]] == ["t.csv.gz", "t (2).csv.gz"]
    # only a temp file can be adopted, and the name never leaves the folder
    r = comm.call("table.adopt", {"path": "data/meta.csv", "name": "x.csv"})
    assert r["ok"] is False and r["error"]["type"] == "ValueError"
    (tmp / "b.csv").write_text("barcode\nc1\n")
    n = ok(comm.call("table.adopt", {"path": "sclab-web-tmp/b.csv", "name": "../../evil.csv"}))
    assert n["rel"] == ".sclab/uploads/evil.csv"
    # the uploaded table reads


def test_sctype_markers_path_inside_the_root(root, comm):
    # scType's markers file goes through the same guard (kernel._table_guard: its File params from the schema): a path outside the root is refused, a
    # contents path is read as the absolute one (synthetic markers on the synthetic genes g0..g39)
    (root / "data" / "markers.csv").write_text("gene,cell_type\n" + "\n".join(f"g{i},T{i % 2}" for i in range(8)) + "\n")
    ok(comm.call("dataset.open", {"path": str(root / "data/syn.h5ad"), "name": "syn.h5ad"}, timeout=120))
    bad = str(root.parent / "outside" / "secret.csv")
    r = comm.call("step.panel_state", {"step": "sctype", "params": {"markers_path": bad}})
    assert r["ok"] is False and r["error"]["type"] == "ValueError" and "Outside" in r["error"]["message"], r
    st = ok(comm.call("step.panel_state", {"step": "sctype", "params": {"markers_path": "data/markers.csv"}}))
    assert st["params"]["markers_path"]["value"] == str(root / "data/markers.csv")
    assert st["sctype"]["summary"] == "Long table · 8 markers · 2 cell types"
    # the other params pass the guard as they are: weight_col False (no weights) is not coerced to null or ""
    off = ok(comm.call("step.panel_state", {"step": "sctype", "params": {"markers_path": "data/markers.csv", "weight_col": False}}))
    assert off["params"]["weight_col"]["value"] is False and off["params"]["weight_col"]["visible"]


KFILE_STEP = '''
from sclab.dataset.processor import schema
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.methods import register_step


@register_step("Annotation")
class KFile(ProcessorStepBase):
    name = "kfile"
    description = "K File"
    params = [schema.File("table_path", "Table", (".csv",), kind="table"), schema.Text("note", "Note", "")]

    def function(self, table_path=None, note=""):
        self.parent.dataset.adata.uns["kfile_read"] = open(table_path).read()[:20]
'''


def test_any_file_param_inside_the_root(root, comm, kernel):
    """The guard takes a step's File params from its schema (rpc.file_params), not from a list: a step registered here
    (as a plugin's) gets it too: a path outside the root refused for its panel, run, action and replay, a contents path
    read as the absolute one; its other params pass as they are."""
    _, kc = kernel
    r = run_code(kc, KFILE_STEP)
    assert r["status"] == "ok", r
    try:
        ok(comm.call("dataset.open", {"path": str(root / "data/syn.h5ad"), "name": "syn.h5ad"}, timeout=120))
        bad = str(root.parent / "outside" / "secret.csv")
        for p in (bad, "data/link.csv", "../outside/secret.csv"):
            for method, params in (
                ("step.panel_state", {"step": "kfile", "params": {"table_path": p}}),
                ("step.run", {"step": "kfile", "params": {"table_path": p}}),
                ("step.action", {"step": "kfile", "action": "none", "params": {"table_path": p}}),
                ("session.replay", {"entries": [{"step": "K File", "params": {"table_path": p}, "status": "success"}]}),
            ):
                r = comm.call(method, params, timeout=120)
                assert r["ok"] is False and r["error"]["type"] == "ValueError", (method, p, r)
        assert ok(comm.call("dataset.summary"))["history"] == []  # nothing ran
        st = ok(comm.call("step.panel_state", {"step": "kfile", "params": {"table_path": "data/meta.csv", "note": "../x"}}))
        assert st["params"]["table_path"]["value"] == str(root / "data/meta.csv") and st["params"]["note"]["value"] == "../x"
        run = ok(comm.call("step.run", {"step": "kfile", "params": {"table_path": "data/meta.csv"}}, timeout=120))
        rec = run["entry"]["params"]
        assert rec["table_path"] == str(root / "data/meta.csv") and rec["table_file"] == "meta.csv" and len(rec["table_sha256"]) == 64
        # the recorded entry replays (its path inside the root, as recorded)
        ok(comm.call("dataset.open", {"path": str(root / "data/syn.h5ad"), "name": "syn.h5ad", "replace": True}, timeout=120))
        ok(comm.call("session.replay", {"entries": [run["entry"]]}, timeout=120))
    finally:
        r = run_code(kc, "from sclab.methods import unregister_step; unregister_step('kfile')")
        assert r["status"] == "ok", r


RESOURCE = """
import hashlib, os, shutil
from pathlib import Path
from sclab import _io, resources
os.environ["SCLAB_CACHE_DIR"] = {cache!r}
src = Path({src!r})
def _fake_download(url, dest_dir, progress=None, suffixes=None):
    if progress:
        progress(src.stat().st_size, src.stat().st_size)
    out = Path(dest_dir) / Path(url).name
    shutil.copy(src, out)
    return out
_io.download = _fake_download
resources._registry.pop("k_meta", None)
resources.register("k_meta", "https://example.org/k/meta.csv", hashlib.sha256(src.read_bytes()).hexdigest(), kind="table",
                   description="K metadata", plugin="kplug")
"""


def test_resource_files_pass_the_guard(root, comm, kernel, tmp_path):
    """sclab dev76 resources live in sclab's cache, outside the root: a registered resource's cached file passes the
    File params' guard (panel, run, replay), nothing else there does; resources.get downloads with progress, and its
    ``staged`` (the browser's) is refused on a kernel."""
    _, kc = kernel
    cache = tmp_path / "cache"
    src = root.parent / "outside" / "served.csv"
    src.write_text("barcode,x\nc1,1\n")
    r = run_code(kc, KFILE_STEP + RESOURCE.format(cache=str(cache), src=str(src)))
    assert r["status"] == "ok", r
    try:
        ok(comm.call("dataset.open", {"path": str(root / "data/syn.h5ad"), "name": "syn.h5ad"}, timeout=120))
        st = ok(comm.call("steps.list"))
        kf = next(s for s in st if s["name"] == "kfile")
        assert kf["params"][0]["resources"] == [{"name": "k_meta", "description": "K metadata", "size": None,
                                                 "license": None, "citation": None, "cached": False}]
        assert comm.call("resources.get", {"name": "k_meta", "staged": str(src)})["error"]["type"] == "ValueError"
        assert src.exists()
        got = ok(comm.call("resources.get", {"name": "k_meta"}, timeout=120))
        assert got["downloaded"] is True and got["path"].startswith(str(cache))
        assert any(e["event"].get("label") == "Downloading k_meta" for e in comm.events if "event" in e)
        st = ok(comm.call("step.panel_state", {"step": "kfile", "params": {"table_path": got["path"]}}))
        assert st["params"]["table_path"]["value"] == got["path"]
        other = Path(got["path"]).parent / "other.csv"
        other.write_text("barcode,x\n")
        r = comm.call("step.panel_state", {"step": "kfile", "params": {"table_path": str(other)}})
        assert r["ok"] is False and r["error"]["type"] == "ValueError"
        pv = ok(comm.call("table.preview", {"path": got["path"]}))  # the guard of a call's own path too
        assert pv["n_rows"] == 1
        r = comm.call("table.preview", {"path": str(other)})
        assert r["ok"] is False and r["error"]["type"] == "ValueError"
        run = ok(comm.call("step.run", {"step": "kfile", "params": {"table_path": got["path"]}}, timeout=120))
        assert run["entry"]["params"]["table_resource"] == "k_meta"
        # replayed after the cached copy is gone: fetched again, then read
        Path(got["path"]).unlink()
        ok(comm.call("dataset.open", {"path": str(root / "data/syn.h5ad"), "name": "syn.h5ad", "replace": True}, timeout=120))
        s = ok(comm.call("session.replay", {"entries": [run["entry"]]}, timeout=120))
        assert s["history"][-1]["params"]["table_path"] == got["path"] and Path(got["path"]).exists()
    finally:
        r = run_code(kc, "from sclab.methods import unregister_step; unregister_step('kfile'); "
                         "from sclab import resources; resources._registry.pop('k_meta', None)")
        assert r["status"] == "ok", r
