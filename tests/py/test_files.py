"""The Files library (sclab_web/files.py): a kernel's library under <root>/.sclab/files (add, list, resolve, rename,
remove and Undo; changed and missing), the content-addressed paths steps record and their replay, the generated code's
plain file names, previews, Attach Metadata through a library file on a real kernel, and the root guard. Synthetic
data only."""

from __future__ import annotations

import os
import re

import numpy as np
import pytest

from conftest import run_code
from sclab_web import files

SHA = "a" * 64


# ---------------------------------------------------------------- the path convention and the generated code


def test_ref_reads_fingerprint_and_name_from_any_library_path():
    assert files.ref(f"/files/{SHA}/meta.csv") == (SHA, "meta.csv")
    assert files.ref(f"/home/u/data/.sclab/files/{SHA}/meta.csv") == (SHA, "meta.csv")
    assert files.ref(f"files/{SHA}/m e.tsv.gz") == (SHA, "m e.tsv.gz")
    for other in ("uploads/meta.csv", f"/files/{SHA[:10]}/meta.csv", f"/files/{SHA}/sub/meta.csv", None, 3):
        assert files.ref(other) is None


def test_code_names_reads_the_plain_name_with_its_sha256():
    code = "\n".join([
        "import sclab.preprocess",
        f"sclab.preprocess.add_metadata(adata, '/files/{SHA}/meta.csv', on='barcode')",
        "sclab.preprocess.add_metadata(",
        "    adata,",
        f'    "/srv/root/.sclab/files/{"b" * 64}/old.csv",',
        ")",
    ])
    out = files.code_names(code, {"b" * 64: "renamed.csv"}).split("\n")
    assert out[1] == f"sclab.preprocess.add_metadata(adata, 'meta.csv', on='barcode')  # sha256 {SHA}"
    assert out[4] == f'    "renamed.csv",  # sha256 {"b" * 64}'
    assert out[0] == "import sclab.preprocess" and out[5] == ")"
    compile("\n".join(out).replace("adata", "a"), "<code>", "exec")  # still Python


def test_preview_of_a_table_and_of_gene_sets(tmp_path):
    t = tmp_path / "meta.csv"
    t.write_text("barcode,a,b,c,d,e,f,g\n" + "\n".join(f"c{i},1,2,3,4,5,6,7" for i in range(12)) + "\n")
    pv = files.preview_path(str(t))
    assert pv["kind"] == "table" and pv["n_rows"] == 12 and pv["n_cols"] == 8
    assert pv["columns"] == ["barcode", "a", "b", "c", "d", "e"] and len(pv["rows"]) == 5 and pv["rows"][0] == ["c0", "1", "2", "3", "4", "5"]
    g = tmp_path / "sets.gmt"
    g.write_text("SET_A\tdesc\tG1\tG2\tG3\nSET_B\tdesc\tG1\nSET_C\t\tG1\tG2\nSET_D\tx\tG1\tG2\tG3\tG4\n")
    assert files.preview_path(str(g)) == {"kind": "gene_sets", "n_sets": 4, "median_genes": 3, "names": ["SET_A", "SET_B", "SET_C"]}
    assert files.preview_path(str(tmp_path / "model.pkl")) == {"kind": "none"}
    with pytest.raises(ValueError):
        files.preview_path(str(tmp_path / "nope.csv"))


def test_preview_of_a_gene_table_keeps_the_description_last(tmp_path):
    """A gene table's Description column (as the app's previewColumns): shown, last, past the 6 columns; blank when
    empty."""
    t = tmp_path / "w_genes.tsv"
    t.write_text("ID\tdescription\ta\tb\tc\td\te\tf\nX1\tdesc 1\t1\t2\t3\t4\t5\t6\nX2\t\t1\t2\t3\t4\t5\t6\n")
    pv = files.preview_path(str(t))
    assert pv["columns"] == ["ID", "a", "b", "c", "d", "description"] and pv["n_cols"] == 8
    assert pv["rows"] == [["X1", "1", "2", "3", "4", "desc 1"], ["X2", "1", "2", "3", "4", ""]]
    assert files.preview_columns(["id", "Product"]) == [0, 1]
    assert files.preview_columns(["id", "gene_description", "description"]) == [0, 1, 2]
    assert files.preview_columns(list("abcdefg")) == [0, 1, 2, 3, 4, 5]


# ---------------------------------------------------------------- a kernel's library (KernelLibrary)


@pytest.fixture()
def lib(tmp_path):
    root = tmp_path / "data"
    root.mkdir()
    return files.KernelLibrary(lambda: str(root)), root


def _src(tmp_path, name, text):
    p = tmp_path / name
    p.write_text(text)
    return str(p)


def test_add_list_resolve_rename_remove(lib, tmp_path):
    L, root = lib
    a = L.add(_src(tmp_path, "m.csv", "gene,cell_type\nCD3E,T\n"), "markers.csv", "markers", move=False)
    assert a["existing"] is False and a["replaced"] is False
    f = a["file"]
    sha = f["sha256"]
    assert f["path"] == str(root / ".sclab/files" / sha / "markers.csv") and os.path.isfile(f["path"])
    assert f["kind"] == "markers" and f["size"] == len("gene,cell_type\nCD3E,T\n") and f["used_by"] == []
    lst = L.list()
    assert lst["dir"] == "data/.sclab/files" and lst["bytes"] == f["size"] and [x["name"] for x in lst["files"]] == ["markers.csv"]
    # the same fingerprint again: nothing added, the file that has it named
    again = L.add(_src(tmp_path, "copy.csv", "gene,cell_type\nCD3E,T\n"), "other.csv", "table", move=True)
    assert again["existing"] is True and again["file"]["name"] == "markers.csv" and len(L.list()["files"]) == 1
    assert not (tmp_path / "copy.csv").exists()  # a moved temp file goes either way
    # resolve: by fingerprint first (any name), then by name ("changed"), else "missing"
    assert L.resolve("whatever.csv", sha)["status"] == "ok"
    # rename: the file moves with its name; History's path still resolves (by fingerprint)
    with pytest.raises(ValueError, match="Name required"):
        L.rename(sha, "  ")
    L.add(_src(tmp_path, "t.csv", "barcode,x\nc1,1\n"), "cells.csv", "table", move=False)
    with pytest.raises(ValueError, match="Name already used"):
        L.rename(sha, "cells.csv")
    r = L.rename(sha, "pbmc_markers.csv")["file"]
    assert r["path"].endswith(f"/{sha}/pbmc_markers.csv") and os.path.isfile(r["path"])
    got = L.resolve("markers.csv", sha)
    assert got["status"] == "ok" and got["file"]["name"] == "pbmc_markers.csv"
    assert L.localize(f"/files/{sha}/markers.csv") == r["path"]  # the browser's path, after a move
    assert L.localize("data/meta.csv") == "data/meta.csv"
    # used: removal refused unless forced; then Undo brings it back
    L.use(sha, {"dataset": "pbmc", "step": "attach_metadata", "slot": None, "label": "Attach metadata"})
    L.use(sha, {"dataset": "pbmc", "step": "attach_metadata", "slot": None, "label": "Attach metadata"})
    assert len(L.resolve("", sha)["file"]["used_by"]) == 1
    with pytest.raises(files.FileInUse, match="Used by 1 step in History"):
        L.remove(sha)
    L.remove(sha, force=True)
    assert L.resolve("pbmc_markers.csv", sha) == {"status": "missing", "path": None, "file": None}
    assert os.path.isdir(root / ".sclab/files" / sha)  # kept for Undo
    assert L.restore(sha)["file"]["name"] == "pbmc_markers.csv" and L.resolve("x", sha)["status"] == "ok"
    # the next remove frees the previous one's folder
    L.remove(sha, force=True)
    other = L.list()["files"][0]["sha256"]
    L.remove(other)
    assert not os.path.isdir(root / ".sclab/files" / sha) and os.path.isdir(root / ".sclab/files" / other)


def test_free_name():
    taken = ["markers.csv", "markers (2).csv", "m.csv.gz", "sets"]
    assert files.free_name("markers.csv", taken) == "markers (3).csv"
    assert files.free_name("m.csv.gz", taken) == "m (2).csv.gz"
    assert files.free_name("sets", taken) == "sets (2)"
    assert files.free_name("new.gmt", taken) == "new.gmt"


def test_changed_and_missing(lib, tmp_path):
    L, _ = lib
    old = L.add(_src(tmp_path, "a.csv", "barcode,x\nc1,1\n"), "meta.csv", "table", move=False)["file"]
    # a file of the same name with other contents is never replaced silently: a free name
    free = L.add(_src(tmp_path, "c.csv", "barcode,x\nc1,3\n"), "meta.csv", "table", move=False)
    assert free["file"]["name"] == "meta (2).csv" and free["replaced"] is False
    assert L.resolve("meta.csv", old["sha256"])["status"] == "ok"
    # replace (Add file's "Replace"): History's fingerprint now finds "changed"
    new = L.add(_src(tmp_path, "b.csv", "barcode,x\nc1,2\n"), "meta.csv", "table", move=False, replace=True)
    assert new["replaced"] is True and new["existing"] is False and new["file"]["name"] == "meta.csv"
    got = L.resolve("meta.csv", old["sha256"])
    assert got["status"] == "changed" and got["file"]["sha256"] == new["file"]["sha256"] and got["path"] == new["file"]["path"]
    assert not os.path.exists(old["path"])
    assert L.resolve("gone.csv", old["sha256"])["status"] == "missing"


# ---------------------------------------------------------------- on a kernel: RPC, Attach Metadata, replay, guard


@pytest.fixture()
def root(kernel, tmp_path):
    import anndata as ad
    import pandas as pd
    import scipy.sparse as sp

    _, kc = kernel
    top = tmp_path / "root"
    (top / "data").mkdir(parents=True)
    rng = np.random.default_rng(2)
    X = sp.csr_matrix(rng.poisson(0.6, size=(60, 30)).astype(np.float32))
    obs = pd.DataFrame(index=[f"c{i}" for i in range(60)])
    ad.AnnData(X, obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(30)])).write_h5ad(top / "data" / "syn.h5ad")
    (top / "data" / "meta.csv").write_text("barcode,cell_type\n" + "\n".join(f"c{i},{'T' if i % 2 else 'B'}" for i in range(60)) + "\n")
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "secret.csv").write_text("barcode,x\nc1,1\n")
    r = run_code(kc, f"import sclab_web.kernel as k; k._ROOT[0] = {str(top)!r}")
    assert r["status"] == "ok", r
    yield top
    run_code(kc, "import sclab_web.kernel as k; k._ROOT[0] = None")


def ok(r):
    assert r["ok"] is True, r
    return r["result"]


def test_attach_metadata_from_a_library_file_and_its_replay(root, comm):
    ok(comm.call("dataset.open", {"path": str(root / "data/syn.h5ad"), "name": "syn.h5ad"}, timeout=120))
    added = ok(comm.call("files.add", {"server": "data/meta.csv", "kind": "table"}))
    f = added["file"]
    assert f["name"] == "meta.csv" and f["path"] == str(root / ".sclab/files" / f["sha256"] / "meta.csv")
    assert (root / "data/meta.csv").exists()  # a server file is copied in
    # an upload arrives as a temp file the kernel moves in
    (root / "sclab-web-tmp").mkdir(exist_ok=True)
    (root / "sclab-web-tmp" / "u.gmt").write_text("SET_A\t\tG1\tG2\n")
    up = ok(comm.call("files.add", {"temp": "sclab-web-tmp/u.gmt", "name": "sets.gmt", "kind": "gene_sets"}))["file"]
    assert not (root / "sclab-web-tmp" / "u.gmt").exists() and up["kind"] == "gene_sets"
    assert ok(comm.call("files.read_preview", {"sha256": up["sha256"]}))["n_sets"] == 1
    listed = ok(comm.call("files.list"))
    assert listed["dir"] == "root/.sclab/files" and {x["name"] for x in listed["files"]} == {"meta.csv", "sets.gmt"}
    assert ok(comm.call("files.locate", {"sha256": f["sha256"]}))["rel"] == f".sclab/files/{f['sha256']}/meta.csv"
    # the browser's path of the same file (after a move) reads this kernel's copy
    browser_path = f"/files/{f['sha256']}/meta.csv"
    pv = ok(comm.call("table.preview", {"path": browser_path}))
    assert pv["matched"] == 60 and pv["on"] == "barcode"
    run = ok(comm.call("step.run", {"step": "attach_metadata", "params": {"path": f["path"], "on": "barcode"}}, timeout=120))
    assert run["entry"]["params"]["path"] == f["path"]  # History records {name, sha256} in the path
    # and sclab (dev74, schema.File) its record: name, sha256 (the library's fingerprint) and size
    rec = run["entry"]["params"]
    assert (rec["path_file"], rec["path_sha256"], rec["path_size"]) == ("meta.csv", f["sha256"], f["size"])
    ok(comm.call("files.use", {"sha256": f["sha256"], "use": {"dataset": "syn.h5ad", "step": "attach_metadata", "label": "Attach metadata"}}))
    # the code reads the plain name, with the fingerprint; a rename shows in it
    ok(comm.call("files.rename", {"sha256": f["sha256"], "name": "cells.csv"}))
    code = ok(comm.call("session.code"))["code"]
    assert re.search(rf"""['"]cells\.csv['"],?.*  # sha256 {f['sha256']}$""", code, re.M), code
    assert ".sclab/files" not in code
    # replay after the rename: the recorded path resolves by fingerprint
    entry = run["entry"]
    res = ok(comm.call("files.resolve", {"name": "meta.csv", "sha256": f["sha256"]}))
    assert res["status"] == "ok" and res["path"].endswith("/cells.csv")
    ok(comm.call("dataset.open", {"path": str(root / "data/syn.h5ad"), "name": "syn.h5ad", "replace": True}, timeout=120))
    replayed = ok(comm.call("session.replay", {"entries": [{**entry, "params": {**entry["params"], "path": res["path"]}}]}, timeout=120))
    assert any(c["name"] == "cell_type" for c in replayed["obs"])
    assert replayed["history"][-1]["params"]["path_file"] == "cells.csv"  # the record follows the rename (rpc._file_renamed)
    # used: removal refused, then forced; the History's file is missing
    r = comm.call("files.remove", {"sha256": f["sha256"]})
    assert r["ok"] is False and r["error"]["type"] == "FileInUse"
    ok(comm.call("files.remove", {"sha256": f["sha256"], "force": True}))
    assert ok(comm.call("files.resolve", {"name": "meta.csv", "sha256": f["sha256"]}))["status"] == "missing"
    ok(comm.call("files.restore", {"sha256": f["sha256"]}))


def test_the_library_keeps_to_the_root(root, comm):
    for p in ("../outside/secret.csv", str(root.parent / "outside" / "secret.csv"), "/etc/passwd"):
        r = comm.call("files.add", {"server": p, "kind": "table"})
        assert r["ok"] is False and r["error"]["type"] == "ValueError", (p, r)
    r = comm.call("files.add", {"temp": "data/meta.csv", "kind": "table"})  # only a temp file is moved in
    assert r["ok"] is False and r["error"]["type"] == "ValueError"
    # a library path whose fingerprint this kernel lacks is checked as any path: refused outside the root
    r = comm.call("table.preview", {"path": f"/files/{SHA}/secret.csv"})
    assert r["ok"] is False and r["error"]["type"] == "ValueError"
