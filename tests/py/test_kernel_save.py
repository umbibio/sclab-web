"""Saving with a kernel (kernel.py "saving to the server's files"): dataset.save_server writes the open dataset to a
path under the server root (.h5ad or .zarr), refuses one outside it, asks before replacing, and leaves the old file as
it was when the write fails; result.xlsx_temp writes an Excel export to a temp file the browser downloads."""

from __future__ import annotations

import os

import numpy as np
import pytest

from conftest import run_code


@pytest.fixture()
def root(kernel, tmp_path):
    """The contents root set to a temp folder holding a synthetic h5ad, with a folder outside the root next to it."""
    import anndata as ad
    import pandas as pd
    import scipy.sparse as sp

    _, kc = kernel
    (tmp_path / "outside").mkdir()
    top = tmp_path / "root"
    (top / "data").mkdir(parents=True)
    rng = np.random.default_rng(1)
    X = sp.csr_matrix(rng.poisson(0.6, size=(80, 40)).astype(np.float32))
    obs = pd.DataFrame({"group": pd.Categorical(["a", "b"] * 40)}, index=[f"c{i}" for i in range(80)])
    ad.AnnData(X, obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(40)])).write_h5ad(top / "data" / "syn.h5ad")
    os.symlink(tmp_path / "outside", top / "linkdir")
    r = run_code(kc, f"import sclab_web.kernel as k; k._ROOT[0] = {str(top)!r}")
    assert r["status"] == "ok", r
    yield top
    run_code(kc, "import sclab_web.kernel as k; k._ROOT[0] = None")


def ok(r):
    assert r["ok"] is True, r
    return r["result"]


def err(r):
    assert r["ok"] is False, r
    return r["error"]


def opened(comm, root):
    ok(comm.call("dataset.open", {"path": str(root / "data/syn.h5ad"), "name": "syn.h5ad"}, timeout=120))
    sel = ok(comm.call("selection.store", {"indices": list(range(0, 80, 2))}))["id"]
    ok(comm.call("step.run", {"step": "filter_rows", "params": {"mask": sel, "n": 40}}, timeout=120))
    return ok(comm.call("dataset.summary"))


def hidden(folder):
    return [n for n in os.listdir(folder) if n.startswith(".")]


def test_save_h5ad_then_reopen(root, comm):
    before = opened(comm, root)
    res = ok(comm.call("dataset.save_server", {"path": "data/out/syn-saved.h5ad", "fmt": "h5ad"}, timeout=120))
    p = root / "data/out/syn-saved.h5ad"
    assert res["path"] == "data/out/syn-saved.h5ad" and p.is_file() and res["bytes"] == p.stat().st_size
    assert hidden(root / "data/out") == []  # the hidden part file took the name
    with open(p, "rb") as f:
        assert f.read(8) == b"\x89HDF\r\n\x1a\n"
    # reopened from the server: the filtered cells and the History come back
    s = ok(comm.call("dataset.open", {"path": "data/out/syn-saved.h5ad", "name": "syn-saved.h5ad"}, timeout=120))
    assert s["n_obs"] == 40 and [h["step"] for h in s["history"]] == [h["step"] for h in before["history"]]


def test_save_zarr_then_reopen(root, comm):
    opened(comm, root)
    res = ok(comm.call("dataset.save_server", {"path": "data/syn.zarr", "fmt": "zarr"}, timeout=120))
    p = root / "data/syn.zarr"
    assert res["path"] == "data/syn.zarr" and p.is_dir() and (p / "zarr.json").is_file() and res["bytes"] > 0
    assert hidden(root / "data") == []
    s = ok(comm.call("dataset.open", {"path": "data/syn.zarr", "name": "syn.zarr"}, timeout=120))
    assert s["n_obs"] == 40


def test_overwrite_needs_replace(root, comm):
    opened(comm, root)
    old = (root / "data/syn.h5ad").read_bytes()
    e = err(comm.call("dataset.save_server", {"path": "data/syn.h5ad", "fmt": "h5ad"}))
    assert e["type"] == "FileExistsError"
    assert (root / "data/syn.h5ad").read_bytes() == old
    ok(comm.call("dataset.save_server", {"path": "data/syn.h5ad", "fmt": "h5ad", "replace": True}, timeout=120))
    assert (root / "data/syn.h5ad").read_bytes() != old and hidden(root / "data") == []
    # a .zarr folder is replaced as a whole
    ok(comm.call("dataset.save_server", {"path": "data/z.zarr", "fmt": "zarr"}, timeout=120))
    (root / "data/z.zarr/stale").write_text("x")
    assert err(comm.call("dataset.save_server", {"path": "data/z.zarr", "fmt": "zarr"}))["type"] == "FileExistsError"
    ok(comm.call("dataset.save_server", {"path": "data/z.zarr", "fmt": "zarr", "replace": True}, timeout=120))
    assert not (root / "data/z.zarr/stale").exists() and (root / "data/z.zarr/zarr.json").is_file()
    assert hidden(root / "data") == []


@pytest.mark.parametrize("path", ["../outside/x.h5ad", "data/../../outside/x.h5ad", "linkdir/x.h5ad", "{abs_outside}", "/etc/x.h5ad", "https://example.org/x.h5ad"])
def test_paths_outside_the_root_are_refused(root, comm, path):
    opened(comm, root)
    path = path.replace("{abs_outside}", str(root.parent / "outside" / "x.h5ad"))
    e = err(comm.call("dataset.save_server", {"path": path, "fmt": "h5ad"}))
    assert e["type"] == "ValueError", (path, e)
    assert os.listdir(root.parent / "outside") == []


def test_name_must_match_the_format(root, comm):
    opened(comm, root)
    for path, fmt in (("data/x.zarr", "h5ad"), ("data/x.h5ad", "zarr"), ("data/x", "h5ad"), ("data/.h5ad", "h5ad")):
        assert err(comm.call("dataset.save_server", {"path": path, "fmt": fmt}))["type"] == "ValueError", (path, fmt)


def test_read_only_folder(root, comm):
    if os.geteuid() == 0:
        pytest.skip("root writes anywhere")
    opened(comm, root)
    ro = root / "ro"
    ro.mkdir()
    ro.chmod(0o555)
    try:
        e = err(comm.call("dataset.save_server", {"path": "ro/x.h5ad", "fmt": "h5ad"}))
        assert e["type"] == "PermissionError"
        e = err(comm.call("dataset.save_server", {"path": "ro/x.zarr", "fmt": "zarr"}))
        assert e["type"] == "PermissionError"
        assert os.listdir(ro) == []
    finally:
        ro.chmod(0o755)


def test_disk_full_keeps_the_old_file(root, kernel, comm):
    """A write that fails (here: the disk full, simulated) leaves the old file and no part file; the error is DiskFull."""
    _, kc = kernel
    opened(comm, root)
    old = (root / "data/syn.h5ad").read_bytes()
    r = run_code(
        kc,
        "import sclab_web.rpc as _r, errno as _e\n"
        "_cls = type(_r.S.adata)\n"
        "_orig = _cls.write_h5ad\n"
        "def _full(self, *a, **kw):\n"
        "    raise OSError(_e.ENOSPC, 'No space left on device')\n"
        "_cls.write_h5ad = _full\n",
    )
    assert r["status"] == "ok", r
    try:
        e = err(comm.call("dataset.save_server", {"path": "data/syn.h5ad", "fmt": "h5ad", "replace": True}))
        assert e["type"] == "DiskFull"
    finally:
        assert run_code(kc, "_cls.write_h5ad = _orig")["status"] == "ok"
    assert (root / "data/syn.h5ad").read_bytes() == old and hidden(root / "data") == []


def test_save_needs_a_dataset(root, comm):
    ok(comm.call("dataset.close"))
    assert err(comm.call("dataset.save_server", {"path": "data/x.h5ad", "fmt": "h5ad"}))["type"] == "RuntimeError"


def test_xlsx_temp(root, kernel, comm):
    _, kc = kernel
    opened(comm, root)
    e = err(comm.call("result.xlsx_temp", {"key": "nope"}))
    assert e["type"] == "KeyError"
    assert not (root / "sclab-web-tmp").exists() or os.listdir(root / "sclab-web-tmp") == []
    r = run_code(
        kc,
        "import sclab_web.rpc as _r\n"
        "_r.S.adata.uns['de_x'] = {'table': {}}\n"
        "_xb = _r._excel_bytes\n"
        "_r._excel_bytes = lambda: (lambda entry: b'PK-fake-xlsx')\n",
    )
    assert r["status"] == "ok", r
    try:
        t = ok(comm.call("result.xlsx_temp", {"key": "de_x"}))
    finally:
        assert run_code(kc, "_r._excel_bytes = _xb; del _r.S.adata.uns['de_x']")["status"] == "ok"
    assert t["path"].startswith("sclab-web-tmp/") and t["path"].endswith(".xlsx") and t["filename"] == "de_x.xlsx" and t["bytes"] == 12
    r = comm.call("dataset.read_file", {"path": t["path"], "offset": 0, "length": 100})
    assert bytes(r["_buffers"][0]) == b"PK-fake-xlsx"
    assert ok(comm.call("dataset.drop_temp", {"path": t["path"]})) == {"deleted": True}
