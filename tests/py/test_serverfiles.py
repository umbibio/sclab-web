"""The Files panel's Server group (sclab_web/serverfiles.py): move into a folder (free names, tags carried, a folder
not into itself), rename (Name required, Name already used), delete into the trash and Undo (tags back), the organism
tag sidecar, hidden paths and the root guard; through a real kernel: the handlers, the library's organism tags, a
server file's tags carried into the library, files.head. Synthetic data only."""

from __future__ import annotations

import json

import pytest

from conftest import run_code
from sclab_web import files, kernel, serverfiles


@pytest.fixture()
def sf(tmp_path):
    root = tmp_path / "data"
    (root / "tables").mkdir(parents=True)
    (root / "tables" / "deep").mkdir()
    (root / "markers.csv").write_text("gene,cell_type\nCD3E,T\n")
    (root / "tables" / "markers.csv").write_text("gene,cell_type\nMS4A1,B\n")
    (root / "tables" / "deep" / "x.csv").write_text("a\n1\n")
    (tmp_path / "outside.csv").write_text("x\n")
    old = kernel._ROOT[0]
    kernel._ROOT[0] = str(root)
    yield serverfiles.ServerFiles(lambda: str(root), kernel._inside_root), root
    kernel._ROOT[0] = old


def side(root):
    return json.loads((root / ".sclab" / "organisms.json").read_text())["files"]


def test_list_whole_tree_with_fingerprints(sf):
    import hashlib

    S, root = sf
    (root / ".hidden").mkdir()
    (root / ".hidden" / "x.csv").write_text("x\n")
    (root / "sclab-web-tmp").mkdir()
    (root / "sclab-web-tmp" / "t.h5ad").write_text("t")
    (root / "pbmc.zarr" / "X").mkdir(parents=True)
    (root / "pbmc.zarr" / "X" / "0.0").write_text("chunk")
    out = S.list()
    assert [d["path"] for d in out["dirs"]] == ["tables", "tables/deep"]
    paths = [f["path"] for f in out["files"]]
    assert paths == ["pbmc.zarr", "markers.csv", "tables/markers.csv", "tables/deep/x.csv"]
    z = out["files"][0]
    assert z["store"] is True and z["size"] is None and z["sha256"] is None
    m = out["files"][1]
    assert m["sha256"] == hashlib.sha256((root / "markers.csv").read_bytes()).hexdigest() and m["size"] == 22
    assert out["truncated"] is False
    cache = json.loads((root / ".sclab" / "fingerprints.json").read_text())
    assert cache["markers.csv"][2] == m["sha256"]
    # cached: the same answer; a changed file is hashed again
    assert S.list()["files"][1]["sha256"] == m["sha256"]
    (root / "markers.csv").write_text("other contents\n")
    assert S.list()["files"][1]["sha256"] != m["sha256"]
    assert S.list(max_files=2)["truncated"] is True


def test_tags_sidecar(sf):
    S, root = sf
    assert S.tags() == {"tags": {}}
    S.set_tags("markers.csv", ["GRCm39", " GRCm39 ", "Tg  ME49"])  # genomes: case kept, spaces single
    S.set_tags("tables/markers.csv", [])
    assert S.tags() == {"tags": {"markers.csv": ["GRCm39", "Tg ME49"], "tables/markers.csv": []}}
    assert side(root) == {"markers.csv": ["GRCm39", "Tg ME49"], "tables/markers.csv": []}
    S.set_tags("markers.csv", None)  # back to never set
    assert S.tags()["tags"] == {"tables/markers.csv": []}
    assert serverfiles.tags_of(str(root), "tables/markers.csv") == [] and serverfiles.tags_of(str(root), "markers.csv") is None
    with pytest.raises(FileNotFoundError):
        S.set_tags("nope.csv", ["human"])


def test_move_free_name_and_tags(sf):
    S, root = sf
    S.set_tags("markers.csv", ["mouse"])
    S.set_tags("tables/deep/x.csv", ["rat"])
    r = S.move("markers.csv", "tables")  # tables/markers.csv is taken
    assert r == {"path": "tables/markers (2).csv", "name": "markers (2).csv"}
    assert (root / "tables" / "markers (2).csv").read_text().startswith("gene,cell_type\nCD3E")
    assert not (root / "markers.csv").exists()
    assert S.tags()["tags"] == {"tables/markers (2).csv": ["mouse"], "tables/deep/x.csv": ["rat"]}
    # a folder moves with its tags
    assert S.move("tables/deep", "") == {"path": "deep", "name": "deep"}
    assert (root / "deep" / "x.csv").exists() and S.tags()["tags"]["deep/x.csv"] == ["rat"]
    # the same folder: nothing moves
    assert S.move("deep/x.csv", "deep") == {"path": "deep/x.csv", "name": "x.csv"}
    with pytest.raises(ValueError):
        S.move("tables", "tables")  # not into itself
    (root / "tables" / "sub").mkdir()
    with pytest.raises(ValueError):
        S.move("tables", "tables/sub")
    with pytest.raises(NotADirectoryError):
        S.move("deep/x.csv", "tables/markers.csv")
    with pytest.raises(FileNotFoundError):
        S.move("nope.csv", "")


def test_rename(sf):
    S, root = sf
    S.set_tags("tables/markers.csv", ["human"])
    assert S.rename("tables/markers.csv", "b.csv") == {"path": "tables/b.csv", "name": "b.csv"}
    assert S.tags()["tags"] == {"tables/b.csv": ["human"]}
    for bad, msg in (("", "Name required"), ("  ", "Name required"), ("markers.csv", None)):
        if msg:
            with pytest.raises(ValueError, match=msg):
                S.rename("tables/b.csv", bad)
    S.move("markers.csv", "tables")
    with pytest.raises(ValueError, match="Name already used"):
        S.rename("tables/b.csv", "markers.csv")
    for bad in ("a/b.csv", "..", ".hidden"):
        with pytest.raises(ValueError):
            S.rename("tables/b.csv", bad)
    assert S.rename("tables/b.csv", "b.csv")["path"] == "tables/b.csv"  # the same name: nothing to do


def test_remove_and_undo(sf):
    S, root = sf
    S.set_tags("tables/deep/x.csv", ["rat"])
    t = S.remove("tables")["token"]
    assert not (root / "tables").exists() and S.tags()["tags"] == {}
    assert (root / ".sclab" / "trash" / t / "tables" / "deep" / "x.csv").exists()
    assert S.restore(t) == {"path": "tables"}
    assert (root / "tables" / "deep" / "x.csv").exists() and S.tags()["tags"] == {"tables/deep/x.csv": ["rat"]}
    with pytest.raises(FileNotFoundError):
        S.restore(t)  # once
    # the next delete empties the trash
    t1 = S.remove("markers.csv")["token"]
    S.remove("tables/markers.csv")
    with pytest.raises(FileNotFoundError):
        S.restore(t1)
    # a name taken meanwhile: refused
    t2 = S.remove("tables/deep/x.csv")["token"]
    (root / "tables" / "deep" / "x.csv").write_text("new\n")
    with pytest.raises(ValueError, match="Name already used"):
        S.restore(t2)


def test_paths_stay_in_the_root_and_out_of_hidden_folders(sf):
    S, root = sf
    for bad in ("../outside.csv", ".sclab/organisms.json", "tables/../../outside.csv", ""):
        with pytest.raises(ValueError):
            S.remove(bad)
    with pytest.raises(ValueError):
        S.move("markers.csv", ".sclab")
    with pytest.raises(ValueError):
        S.move("markers.csv", "../")
    (root / "link").symlink_to(root.parent)
    with pytest.raises(ValueError):
        S.move("markers.csv", "link")


def test_library_organisms(tmp_path):
    root = tmp_path / "data"
    root.mkdir()
    L = files.KernelLibrary(lambda: str(root))
    src = tmp_path / "m.csv"
    src.write_text("gene\nENSMUSG00000000001\n")
    f = L.add(str(src), "m.csv", "markers", move=False)["file"]
    assert "organisms" not in f
    assert L.set_organisms(f["sha256"], ["GRCm39", " GRCm39"])["file"]["organisms"] == ["GRCm39"]
    assert L.list()["files"][0]["organisms"] == ["GRCm39"]
    assert "organisms" not in L.set_organisms(f["sha256"], None)["file"]
    assert L.head(f["sha256"], 4)["text"] == "gene"
    g = L.add(str(tmp_path / "m.csv"), "n.csv", "markers", move=False, organisms=["Rat"])  # same fingerprint: existing
    assert g["existing"] is True
    src.write_text("other\n")
    assert L.add(str(src), "o.csv", "table", move=False, organisms=["mRatBN7.2"])["file"]["organisms"] == ["mRatBN7.2"]


# ---------------------------------------------------------------- through a real kernel


def ok(r):
    assert r["ok"] is True, r
    return r["result"]


@pytest.fixture()
def kroot(kernel, tmp_path):
    _, kc = kernel
    top = tmp_path / "root"
    (top / "data").mkdir(parents=True)
    (top / "data" / "markers.csv").write_text("gene,cell_type\nENSMUSG00000000001,T\n")
    r = run_code(kc, f"import sclab_web.kernel as k; k._ROOT[0] = {str(top)!r}")
    assert r["status"] == "ok", r
    yield top
    run_code(kc, "import sclab_web.kernel as k; k._ROOT[0] = None")


def test_handlers_on_a_kernel(kroot, comm):
    assert "home" in ok(comm.call("hello"))
    assert [f["path"] for f in ok(comm.call("server_files.list"))["files"]] == ["data/markers.csv"]
    ok(comm.call("server_files.set_tags", {"path": "data/markers.csv", "organisms": ["mouse"]}))
    assert ok(comm.call("server_files.tags")) == {"tags": {"data/markers.csv": ["mouse"]}}
    # a server file copied into the library brings its tags; the library's tags and head
    f = ok(comm.call("files.add", {"server": "data/markers.csv", "kind": "markers"}))["file"]
    assert f["organisms"] == ["mouse"]
    assert ok(comm.call("files.set_organisms", {"sha256": f["sha256"], "organisms": ["human"]}))["file"]["organisms"] == ["human"]
    assert ok(comm.call("files.head", {"sha256": f["sha256"], "bytes": 4})) == {"text": "gene"}
    (kroot / "data" / "sub").mkdir()
    moved = ok(comm.call("server_files.move", {"path": "data/markers.csv", "dir": "data/sub"}))
    assert moved == {"path": "data/sub/markers.csv", "name": "markers.csv"}
    assert ok(comm.call("server_files.rename", {"path": moved["path"], "name": "m.csv"}))["path"] == "data/sub/m.csv"
    assert ok(comm.call("server_files.tags"))["tags"] == {"data/sub/m.csv": ["mouse"]}
    tok = ok(comm.call("server_files.remove", {"path": "data/sub/m.csv"}))["token"]
    assert not (kroot / "data" / "sub" / "m.csv").exists()
    assert ok(comm.call("server_files.restore", {"token": tok})) == {"path": "data/sub/m.csv"}
    r = comm.call("server_files.remove", {"path": "../outside"})
    assert r["ok"] is False and r["error"]["type"] == "ValueError"


def test_notes_sidecar_carried_by_rename_move_delete_undo(sf):
    """server_files.notes / set_notes (the Files page's Notes): a sidecar keyed by contents path, carried like the tags."""
    S, root = sf
    assert S.notes() == {"notes": {}}
    S.set_notes("markers.csv", "  Barcodes from run 2  ")
    notes = lambda: json.loads((root / ".sclab" / "notes.json").read_text())["files"]  # noqa: E731
    assert notes() == {"markers.csv": "Barcodes from run 2"}
    assert S.notes() == {"notes": {"markers.csv": "Barcodes from run 2"}}
    # rename and move carry them
    S.rename("markers.csv", "m.csv")
    assert notes() == {"m.csv": "Barcodes from run 2"}
    S.move("m.csv", "tables/deep")
    assert notes() == {"tables/deep/m.csv": "Barcodes from run 2"}
    # a folder's subtree too
    S.rename("tables/deep", "deeper")
    assert notes() == {"tables/deeper/m.csv": "Barcodes from run 2"}
    # delete takes them to the trash, Undo brings them back
    tok = S.remove("tables/deeper/m.csv")["token"]
    assert notes() == {}
    S.restore(tok)
    assert notes() == {"tables/deeper/m.csv": "Barcodes from run 2"}
    # empty notes remove the key; a missing file or a hidden path is refused
    S.set_notes("tables/deeper/m.csv", "")
    assert notes() == {}
    with pytest.raises(FileNotFoundError):
        S.set_notes("nope.csv", "x")
    with pytest.raises(ValueError):
        S.set_notes(".sclab/notes.json", "x")
    # long notes are cut
    S.set_notes("tables/markers.csv", "x" * (serverfiles.NOTES_MAX + 5))
    assert len(notes()["tables/markers.csv"]) == serverfiles.NOTES_MAX
