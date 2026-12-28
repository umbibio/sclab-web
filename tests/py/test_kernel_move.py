"""Kernel-only methods of the backend switch (docs/contracts/kernel-backends.md "Switching backend with a dataset
open"): the temp .h5ad (dataset.save_temp, dataset.drop_temp, deleted at shutdown), the dataset's origin carried to
the other side (dataset.origin, dataset.open's origin), the stored selections a replay carries (selection.masks), a
server file as a staged file, a URL downloaded on the kernel machine (dataset.fetch_url) and the source probe."""

from __future__ import annotations

import http.server
import os
import threading

import numpy as np
import pytest

from conftest import run_code


@pytest.fixture()
def root(kernel, tmp_path):
    """The kernel's contents root (the server's root_dir) set to a temp folder holding a small synthetic h5ad."""
    import anndata as ad
    import pandas as pd
    import scipy.sparse as sp

    _, kc = kernel
    rng = np.random.default_rng(1)
    X = sp.csr_matrix(rng.poisson(0.6, size=(80, 40)).astype(np.float32))
    obs = pd.DataFrame({"group": pd.Categorical(["a", "b"] * 40)}, index=[f"c{i}" for i in range(80)])
    a = ad.AnnData(X, obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(40)]))
    (tmp_path / "data").mkdir()
    a.write_h5ad(tmp_path / "data" / "syn.h5ad")
    r = run_code(kc, f"import sclab_web.kernel as k; k._ROOT[0] = {str(tmp_path)!r}")
    assert r["status"] == "ok", r
    yield tmp_path
    run_code(kc, "import sclab_web.kernel as k; k._ROOT[0] = None")


def ok(r):
    assert r["ok"] is True, r
    return r["result"]


def test_server_file_and_open_relative(root, comm):
    st = ok(comm.call("dataset.server_file", {"path": "data/syn.h5ad"}))
    assert st == {"path": "data/syn.h5ad", "name": "syn.h5ad", "bytes": os.path.getsize(root / "data/syn.h5ad")}
    r = comm.call("dataset.server_file", {"path": "data/nope.h5ad"})
    assert r["ok"] is False and r["error"]["type"] == "FileNotFoundError"
    # a contents path is read relative to the root (not the kernel's working directory)
    info = ok(comm.call("dataset.inspect", {"path": "data/syn.h5ad"}))
    assert info["n_obs"] == 80
    s = ok(comm.call("dataset.open", {"path": "data/syn.h5ad", "name": "syn.h5ad"}, timeout=120))
    assert s["n_obs"] == 80 and s["name"] == "syn.h5ad"
    # an absolute path stays as it is
    assert ok(comm.call("dataset.open", {"path": str(root / "data/syn.h5ad"), "name": "syn.h5ad"}, timeout=120))["n_obs"] == 80


def test_save_temp_roundtrip_keeps_history_selections_origin(root, comm):
    ok(comm.call("dataset.open", {"path": str(root / "data/syn.h5ad"), "name": "syn.h5ad", "max_barcodes": None}, timeout=120))
    sel = ok(comm.call("selection.store", {"indices": list(range(0, 80, 2))}))["id"]
    ok(comm.call("step.run", {"step": "filter_rows", "params": {"mask": sel, "n": 40}}, timeout=120))
    sel2 = ok(comm.call("selection.store", {"indices": [1, 3, 5]}))["id"]
    before = ok(comm.call("dataset.summary"))
    masks = ok(comm.call("selection.masks"))["masks"]
    assert masks[sel] == list(range(0, 80, 2)) and masks[sel2] == [1, 3, 5]
    assert ok(comm.call("dataset.origin")) == {"name": "syn.h5ad", "source": "syn.h5ad", "max_barcodes": None, "source_format": None}

    t = ok(comm.call("dataset.save_temp", timeout=120))
    assert t["path"].startswith("sclab-web-tmp/") and t["path"].endswith(".h5ad")
    p = root / t["path"]
    assert p.is_file() and t["bytes"] == p.stat().st_size
    assert (t["name"], t["source"], t["max_barcodes"]) == ("syn.h5ad", "syn.h5ad", None)

    # opened again as a moved dataset: its own name, the original's source; History and selections travel in the file
    s = ok(comm.call("dataset.open", {"path": str(p), "name": "renamed", "origin": {"source": "orig.h5ad", "max_barcodes": 500}}, timeout=120))
    assert s["name"] == "renamed" and s["n_obs"] == 40
    assert [h["step"] for h in s["history"]] == [h["step"] for h in before["history"]]
    assert [h["params"] for h in s["history"]] == [h["params"] for h in before["history"]]
    assert ok(comm.call("selection.masks"))["masks"] == masks
    assert ok(comm.call("dataset.origin")) == {"name": "renamed", "source": "orig.h5ad", "max_barcodes": 500, "source_format": None}
    assert "orig.h5ad" in ok(comm.call("session.code"))["code"]

    assert ok(comm.call("dataset.drop_temp", {"path": t["path"]})) == {"deleted": True}
    assert not p.exists()
    assert ok(comm.call("dataset.drop_temp", {"path": t["path"]})) == {"deleted": False}


def test_replay_refused_up_front_without_scikit_misc(root, kernel, comm):
    """sclab 0.5.0.dev61: a replay whose Preprocess HVG flavors need scikit-misc, where it is not installed (here: made
    unimportable in the kernel), is refused before anything is applied (it used to run Preprocess with other flavors,
    then stop). The backend switch then lands on the reopened data with nothing replayed."""
    import anndata as ad
    import pandas as pd
    import scipy.sparse as sp

    _, kc = kernel
    # big enough for Preprocess (HVGs): 400 cells, 300 genes with means spread over two orders of magnitude
    rng = np.random.default_rng(2)
    mu = np.exp(rng.uniform(-2, 2.5, 300)) * rng.uniform(0.5, 1.5, (400, 1))
    X = sp.csr_matrix(rng.poisson(mu).astype(np.float32))
    a = ad.AnnData(X, obs=pd.DataFrame(index=[f"c{i}" for i in range(400)]), var=pd.DataFrame(index=[f"g{i}" for i in range(300)]))
    path = str(root / "data" / "hvg.h5ad")
    a.write_h5ad(path)
    ok(comm.call("dataset.open", {"path": path, "name": "hvg.h5ad"}, timeout=120))
    ok(comm.call("step.run", {"step": "qc", "params": {}}, timeout=120))
    s = ok(comm.call("step.run", {"step": "preprocess", "params": {}}, timeout=300))["summary"]
    entries = s["history"]
    assert "seurat_v3_paper" in entries[1]["params"]["hvg_methods"], entries[1]["params"]
    ok(comm.call("dataset.open", {"path": path, "name": "hvg.h5ad"}, timeout=120))
    r = run_code(kc, "import sys\n_skmisc = sys.modules.get('skmisc')\nsys.modules['skmisc'] = None")
    assert r["status"] == "ok", r
    try:
        r = comm.call("session.replay", {"entries": entries}, timeout=300)
    finally:
        r2 = run_code(kc, "import sys\nif _skmisc is None: sys.modules.pop('skmisc', None)\nelse: sys.modules['skmisc'] = _skmisc")
        assert r2["status"] == "ok", r2
    assert r["ok"] is False and r["error"]["type"] == "ValueError", r
    msg = r["error"]["message"]
    assert "nothing was applied" in msg and "HVG flavors seurat_v3_paper need scikit-misc, which is not installed here" in msg, msg
    assert ok(comm.call("dataset.summary"))["history"] == []  # nothing applied, not even QC
    # with scikit-misc back, the same replay runs as recorded
    s = ok(comm.call("session.replay", {"entries": entries}, timeout=300))
    assert [(h["step"], h["status"]) for h in s["history"]] == [(h["step"], h["status"]) for h in entries]
    assert s["history"][1]["params"]["hvg_methods"] == entries[1]["params"]["hvg_methods"]


def test_drop_temp_refuses_other_paths(root, comm):
    for bad in ("data/syn.h5ad", "sclab-web-tmp/../data/syn.h5ad", "/etc/passwd", "sclab-web-tmp/x/../../data/syn.h5ad"):
        r = comm.call("dataset.drop_temp", {"path": bad})
        assert r["ok"] is False and r["error"]["type"] == "ValueError", bad
    assert (root / "data/syn.h5ad").exists()


def test_temp_files_deleted_at_shutdown(root, kernel, comm):
    """_cleanup (atexit) deletes what this kernel wrote and the uploads it opened; others' files stay."""
    _, kc = kernel
    ok(comm.call("dataset.open", {"path": str(root / "data/syn.h5ad"), "name": "syn.h5ad"}, timeout=120))
    t = ok(comm.call("dataset.save_temp", timeout=120))
    # an "upload" (a file the browser put there) opened by the kernel
    up = root / "sclab-web-tmp" / "upload1.h5ad"
    up.write_bytes((root / t["path"]).read_bytes())
    ok(comm.call("dataset.open", {"path": "sclab-web-tmp/upload1.h5ad", "name": "syn.h5ad"}, timeout=120))
    other = root / "sclab-web-tmp" / "another-kernel.h5ad"
    other.write_bytes(b"x")
    r = run_code(kc, "import sclab_web.kernel as k; k._cleanup()")
    assert r["status"] == "ok", r
    assert not (root / t["path"]).exists() and not up.exists()
    assert other.exists()  # not this kernel's
    other.unlink()
    run_code(kc, "import sclab_web.kernel as k; k._cleanup()")
    assert not (root / "sclab-web-tmp").exists()  # removed once empty


def test_read_file_in_pieces(root, comm):
    """dataset.read_file: the browser's download through the comm (no files/ URL, no token in it). Pieces of the asked
    length from the offset as the binary buffer ``data``; the file's size; nothing past the end."""
    raw = (root / "data/syn.h5ad").read_bytes()
    got, offset = b"", 0
    while True:
        r = comm.call("dataset.read_file", {"path": "data/syn.h5ad", "offset": offset, "length": 1000})
        res = r["result"]
        assert r["ok"] is True and res["size"] == len(raw) and res["offset"] == offset
        assert r.get("buffers", []) == ([{"name": "data", "dtype": "|u1", "n": res["n"]}] if res["n"] else [])
        if not res["n"]:
            break
        assert res["n"] <= 1000 and len(r["_buffers"]) == 1
        got += bytes(r["_buffers"][0])
        offset += res["n"]
    assert got == raw
    # past the end: nothing, no buffer
    r = comm.call("dataset.read_file", {"path": "data/syn.h5ad", "offset": len(raw) + 5, "length": 10})
    assert r["result"]["n"] == 0 and not r["_buffers"]
    # a temp file the kernel wrote reads the same way
    ok(comm.call("dataset.open", {"path": "data/syn.h5ad", "name": "syn.h5ad"}, timeout=120))
    t = ok(comm.call("dataset.save_temp", timeout=120))
    r = comm.call("dataset.read_file", {"path": t["path"], "offset": 0, "length": 2**30})
    assert r["result"]["n"] == t["bytes"] == r["result"]["size"]  # under the 64 MB cap: all of it
    ok(comm.call("dataset.drop_temp", {"path": t["path"]}))


def test_read_file_refuses_paths_outside_the_root(root, comm):
    for bad in ("../outside.txt", "/etc/passwd", "data/../../x", "http://example.org/a.h5ad"):
        r = comm.call("dataset.read_file", {"path": bad, "offset": 0, "length": 10})
        assert r["ok"] is False and r["error"]["type"] == "ValueError", (bad, r)
    r = comm.call("dataset.read_file", {"path": "data/nope.h5ad", "offset": 0, "length": 10})
    assert r["ok"] is False and r["error"]["type"] == "FileNotFoundError"
    r = comm.call("dataset.read_file", {"path": "data", "offset": 0, "length": 10})
    assert r["ok"] is False and r["error"]["type"] == "FileNotFoundError"  # a folder is not a file


def test_save_temp_needs_a_dataset(root, comm):
    ok(comm.call("dataset.close"))
    r = comm.call("dataset.save_temp")
    assert r["ok"] is False


@pytest.fixture()
def http_root(tmp_path):
    """A plain HTTP server on 127.0.0.1 serving tmp_path (the kernel reaches it in the same network)."""

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=str(tmp_path), **kw)

        def log_message(self, *a):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Quiet)
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    yield tmp_path, f"http://127.0.0.1:{srv.server_address[1]}/"
    srv.shutdown()


def test_fetch_url_and_probe(root, comm, http_root):
    served, base = http_root
    (served / "pbmc.h5ad").write_bytes((root / "data/syn.h5ad").read_bytes())
    pr = ok(comm.call("source.probe", {"trusted": True, "url": base + "pbmc.h5ad"}))
    assert pr["ok"] is True and pr["status"] == 200 and pr["bytes"] == (served / "pbmc.h5ad").stat().st_size
    miss = ok(comm.call("source.probe", {"trusted": True, "url": base + "missing.h5ad"}))
    assert miss["ok"] is False and miss["status"] == 404
    dead = ok(comm.call("source.probe", {"trusted": True, "url": "http://127.0.0.1:9/x.h5ad", "timeout": 1}))
    assert dead["ok"] is False and dead["status"] is None and dead["reason"]

    rid = comm.request("dataset.fetch_url", {"trusted": True, "url": base + "pbmc.h5ad"})
    st = ok(comm.reply(rid, timeout=60))
    assert st["name"] == "pbmc.h5ad" and st["path"].startswith("sclab-web-tmp/") and st["bytes"] == (served / "pbmc.h5ad").stat().st_size
    comm.drain(0.3)
    prog = [e["event"] for e in comm.events if e["id"] == rid and e["event"]["type"] == "progress"]
    assert prog and prog[-1]["label"] == "Downloading" and prog[-1]["done"] == st["bytes"]
    s = ok(comm.call("dataset.open", {"path": str(root / st["path"]), "name": st["name"]}, timeout=120))
    assert s["n_obs"] == 80
    assert ok(comm.call("dataset.drop_temp", {"path": st["path"]}))["deleted"] is True
    r = comm.call("dataset.fetch_url", {"trusted": True, "url": base + "missing.h5ad"})
    assert r["ok"] is False
    assert not [f for f in os.listdir(root / "sclab-web-tmp") if f.endswith(".h5ad")]


FAKECSV = '''
import anndata as ad, numpy as np, pandas as pd
from sclab.io import register_reader


def read_fakecsv(path):
    df = pd.read_csv(path, index_col=0)  # a .fakecsv.gz: gzip by its suffix
    return ad.AnnData(df.to_numpy(np.float32), obs=pd.DataFrame(index=df.index.astype(str)),
                      var=pd.DataFrame(index=df.columns.astype(str)))


register_reader((".fakecsv", ".fakecsv.gz"), read_fakecsv, label="Fake CSV", plugin="readplug")
'''


def test_plugin_dataset_type_server_file_and_url(kernel, root, comm, http_root):
    """sclab dev77: a plugin's dataset type on a kernel: a server file read in place and a URL downloaded to a temp file
    that keeps the whole suffix (".fakecsv.gz": sclab picks the reader by it, pandas the gzip), both opened in full."""
    import gzip

    _, kc = kernel
    assert run_code(kc, FAKECSV)["status"] == "ok"
    try:
        csv = "cell," + ",".join(f"g{j}" for j in range(6)) + "\n" + "".join(
            f"c{i}," + ",".join(str((i + j) % 4) for j in range(6)) + "\n" for i in range(25))
        (root / "data" / "cells.fakecsv").write_text(csv)
        st = ok(comm.call("dataset.server_file", {"path": "data/cells.fakecsv"}))
        info = ok(comm.call("dataset.inspect", {"path": st["path"]}))
        assert (info["format"], info["format_label"]) == ("plugin", "Fake CSV .fakecsv · readplug")
        s = ok(comm.call("dataset.open", {"path": st["path"], "name": st["name"]}, timeout=120))
        assert (s["n_obs"], s["n_vars"], s["lazy"]) == (25, 6, False)

        served, base = http_root
        (served / "cells.fakecsv.gz").write_bytes(gzip.compress(csv.encode()))
        got = ok(comm.call("dataset.fetch_url", {"trusted": True, "url": base + "cells.fakecsv.gz"}, timeout=60))
        assert got["name"] == "cells.fakecsv.gz" and got["path"].endswith(".fakecsv.gz")
        assert ok(comm.call("dataset.inspect", {"path": str(root / got["path"])}))["format"] == "plugin"
        s = ok(comm.call("dataset.open", {"path": str(root / got["path"]), "name": got["name"]}, timeout=120))
        assert (s["n_obs"], s["n_vars"]) == (25, 6)
        ok(comm.call("dataset.drop_temp", {"path": got["path"]}))
    finally:
        run_code(kc, "from sclab.io import unregister_reader; unregister_reader(('.fakecsv', '.fakecsv.gz'))")
