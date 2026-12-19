"""The server's files in the app's Files panel (its "Server" group; kernel only): the changes the Jupyter contents API
doesn't make with the app's rules, and the organism tags of server files.

The app lists folders and uploads files through the contents API (src/lib/backend/kernel/contents.ts) and downloads
through ``dataset.read_file``. Here, by contents path (``server_files.list``: the whole tree at once, with
fingerprints up to 64 MB cached in ``<root>/.sclab/fingerprints.json``, for the panel's groupings) (relative to the root, "/" separated; hidden paths refused):

- ``server_files.move``: into a folder; a name taken there gets a free one ("markers (2).csv", files.free_name);
- ``server_files.rename``: in place ("Name required", "Name already used");
- ``server_files.remove``: into ``<root>/.sclab/trash/<token>/`` (the last delete only) for Undo, ``server_files.restore``;
- ``server_files.tags`` / ``server_files.set_tags``: organism tags in the sidecar ``<root>/.sclab/organisms.json``::

      {"version": 1, "files": {"data/markers.csv": ["mouse"]}}

  keyed by contents path (a list, ``[]`` meaning none; no key: never set, the app shows its guess). Moves, renames and
  deletes carry the keys along (a folder's whole subtree). Tags made outside the app's moves (a file moved in a shell)
  are left behind: harmless, the file shows its guess again.
- ``server_files.notes`` / ``server_files.set_notes``: a file's notes (the Files page's "Notes") in the sidecar
  ``<root>/.sclab/notes.json`` (``{"version": 1, "files": {"data/markers.csv": "Barcodes from run 2"}}``), keyed and
  carried like the tags; empty notes remove the key.
"""

from __future__ import annotations

import json
import os
import shutil
import uuid
from typing import Any, Callable

from . import rpc
from .files import clean_tags, free_name

SIDECAR = ".sclab/organisms.json"
NOTES = ".sclab/notes.json"
NOTES_MAX = 10_000  # characters kept of a file's notes
TRASH = ".sclab/trash"
FINGERPRINTS = ".sclab/fingerprints.json"
TEMP_DIR = "sclab-web-tmp"  # the backend switch's temp folder (kernel.TEMP_DIR): not listed
HASH_MAX = 64 * 2**20  # files up to this size get a fingerprint (cached by path, size and time)
LIST_MAX = 5000  # the most files one listing returns


def _norm(path: Any) -> str:
    p = str(path or "").replace("\\", "/").strip("/")
    parts = [s for s in p.split("/") if s not in ("", ".")]
    if any(s == ".." or s.startswith(".") for s in parts):
        raise ValueError(f"Not a file on the server: {path}")
    return "/".join(parts)


def _read_json(p: str, empty: dict) -> dict:
    try:
        with open(p, encoding="utf-8") as f:
            v = json.load(f)
        return v if isinstance(v, dict) else dict(empty)
    except (OSError, ValueError):
        return dict(empty)


def _write_json(p: str, v: dict) -> None:
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = f"{p}.part"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(v, f)
    os.replace(tmp, p)


def _iso(t: float) -> str:
    import time

    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))


def _mtime(p: str) -> str:
    try:
        return _iso(os.stat(p).st_mtime)
    except OSError:
        return ""


def _sidecar(root: str) -> str:
    return os.path.join(os.path.abspath(root), SIDECAR)


def _tags(root: str) -> dict:
    v = _read_json(_sidecar(root), {})
    files = v.get("files")
    return {str(k): clean_tags(t) for k, t in files.items() if isinstance(t, list)} if isinstance(files, dict) else {}


def _save_tags(root: str, tags: dict) -> None:
    _write_json(_sidecar(root), {"version": 1, "files": tags})


def _notes(root: str) -> dict:
    v = _read_json(os.path.join(os.path.abspath(root), NOTES), {})
    files = v.get("files")
    return {str(k): t for k, t in files.items() if isinstance(t, str) and t} if isinstance(files, dict) else {}


def _save_notes(root: str, notes: dict) -> None:
    _write_json(os.path.join(os.path.abspath(root), NOTES), {"version": 1, "files": notes})


def tags_of(root: str, path: str) -> list | None:
    """A server file's tags (None: never set), for files.add of a server file into the kernel's library."""
    try:
        return _tags(root).get(_norm(path))
    except ValueError:
        return None


def _under(key: str, path: str) -> bool:
    return key == path or key.startswith(path + "/")


def _carry(tags: dict, old: str, new: str) -> dict:
    """The tags with every key at or under ``old`` moved to ``new``."""
    return {(new + k[len(old):] if _under(k, old) else k): t for k, t in tags.items()}


class ServerFiles:
    def __init__(self, root: Callable[[], str], inside_root: Callable[[str], str]):
        self._root = root
        self._inside = inside_root

    @property
    def root(self) -> str:
        return os.path.abspath(self._root())

    def _abs(self, path: str) -> str:
        rel = _norm(path)
        if not rel:
            return self.root
        return self._inside(rel)

    def _existing(self, path: str) -> tuple[str, str]:
        rel = _norm(path)
        if not rel:
            raise ValueError("Not a file on the server: /")
        p = self._abs(rel)
        if not os.path.lexists(p):
            raise FileNotFoundError(f"No such file on the server: {rel}")
        return rel, p

    # ------------------------------------------------------------ listing

    def list(self, max_files: int = LIST_MAX) -> dict:
        """Every folder and file under the root (hidden ones, the temp folder and what is inside a .zarr store left
        out; a .zarr store is one entry, ``store``), by contents path, with its size, time and, up to HASH_MAX, its
        sha256 (the Files panel matches a server file with a browser one by it). ``truncated`` past ``max_files``."""
        root = self.root
        fp_path = os.path.join(root, FINGERPRINTS)
        old = _read_json(fp_path, {})
        fps: dict = {}
        dirs: list = []
        out: list = []
        truncated = False
        for here, subdirs, names in os.walk(root):
            rel_here = os.path.relpath(here, root).replace(os.sep, "/")
            rel_here = "" if rel_here == "." else rel_here
            keep = []
            for d in sorted(subdirs):
                if d.startswith(".") or (not rel_here and d == TEMP_DIR):
                    continue
                rel = f"{rel_here}/{d}" if rel_here else d
                full = os.path.join(here, d)
                if os.path.islink(full):
                    continue
                if d.lower().endswith(".zarr"):
                    out.append({"path": rel, "name": d, "size": None, "modified": _mtime(full), "sha256": None,
                                "store": True})
                    continue
                dirs.append({"path": rel, "name": d, "modified": _mtime(full)})
                keep.append(d)
            subdirs[:] = keep
            for n in sorted(names):
                if n.startswith("."):
                    continue
                if len(out) >= max_files:
                    truncated = True
                    break
                full = os.path.join(here, n)
                rel = f"{rel_here}/{n}" if rel_here else n
                try:
                    st = os.stat(full)
                except OSError:
                    continue
                sha = None
                if st.st_size <= HASH_MAX:
                    prev = old.get(rel)
                    if isinstance(prev, list) and len(prev) == 3 and prev[0] == st.st_size and prev[1] == st.st_mtime_ns:
                        sha = prev[2]
                    else:
                        try:
                            from .files import _sha256

                            sha = _sha256(full)
                        except OSError:
                            sha = None
                    if sha:
                        fps[rel] = [st.st_size, st.st_mtime_ns, sha]
                out.append({"path": rel, "name": n, "size": int(st.st_size), "modified": _iso(st.st_mtime),
                            "sha256": sha, "store": False})
            if truncated:
                break
        if fps != old:
            try:
                _write_json(fp_path, fps)
            except OSError:
                pass  # a read-only root: fingerprints again next time
        return {"dirs": dirs, "files": out, "truncated": truncated}

    # ------------------------------------------------------------ tags

    def tags(self) -> dict:
        return {"tags": _tags(self.root)}

    def set_tags(self, path: str, organisms: list | None) -> dict:
        rel, _ = self._existing(path)
        tags = _tags(self.root)
        if organisms is None:
            tags.pop(rel, None)
        else:
            tags[rel] = clean_tags(organisms)
        _save_tags(self.root, tags)
        return {}

    # ------------------------------------------------------------ notes

    def notes(self) -> dict:
        return {"notes": _notes(self.root)}

    def set_notes(self, path: str, notes: str | None) -> dict:
        rel, _ = self._existing(path)
        text = str(notes or "").strip()[:NOTES_MAX]
        all_notes = _notes(self.root)
        if text:
            all_notes[rel] = text
        else:
            all_notes.pop(rel, None)
        _save_notes(self.root, all_notes)
        return {}

    # ------------------------------------------------------------ move, rename

    def move(self, path: str, dir: str = "") -> dict:
        rel, src = self._existing(path)
        drel = _norm(dir)
        dst_dir = self._abs(drel)
        if not os.path.isdir(dst_dir):
            raise NotADirectoryError(f"Not a folder on the server: {drel or '/'}")
        name = os.path.basename(rel)
        parent = rel.rsplit("/", 1)[0] if "/" in rel else ""
        if parent == drel:
            return {"path": rel, "name": name}
        if os.path.isdir(src) and _under(drel, rel):
            raise ValueError("Can't move a folder into itself")
        name = free_name(name, os.listdir(dst_dir))
        new = f"{drel}/{name}" if drel else name
        shutil.move(src, os.path.join(dst_dir, name))
        self._retag(rel, new)
        return {"path": new, "name": name}

    def rename(self, path: str, name: str) -> dict:
        rel, src = self._existing(path)
        name = str(name or "").strip()
        if not name:
            raise ValueError("Name required")
        if "/" in name or "\\" in name or name in (".", "..") or name.startswith("."):
            raise ValueError(f"Not a file name: {name}")
        if name == os.path.basename(rel):
            return {"path": rel, "name": name}
        dst = os.path.join(os.path.dirname(src), name)
        if os.path.lexists(dst):
            raise ValueError("Name already used")
        os.rename(src, dst)
        parent = rel.rsplit("/", 1)[0] if "/" in rel else ""
        new = f"{parent}/{name}" if parent else name
        self._retag(rel, new)
        return {"path": new, "name": name}

    def _retag(self, old: str, new: str) -> None:
        tags = _tags(self.root)
        if any(_under(k, old) for k in tags):
            _save_tags(self.root, _carry(tags, old, new))
        notes = _notes(self.root)
        if any(_under(k, old) for k in notes):
            _save_notes(self.root, _carry(notes, old, new))

    # ------------------------------------------------------------ delete, undo

    @property
    def _trash(self) -> str:
        return os.path.join(self.root, TRASH)

    def _purge(self) -> None:
        shutil.rmtree(self._trash, ignore_errors=True)

    def remove(self, path: str) -> dict:
        rel, src = self._existing(path)
        self._purge()
        token = uuid.uuid4().hex
        folder = os.path.join(self._trash, token)
        os.makedirs(folder, exist_ok=True)
        shutil.move(src, os.path.join(folder, os.path.basename(rel)))
        tags = _tags(self.root)
        kept = {k: t for k, t in tags.items() if _under(k, rel)}
        if kept:
            _save_tags(self.root, {k: t for k, t in tags.items() if not _under(k, rel)})
        notes = _notes(self.root)
        kept_notes = {k: t for k, t in notes.items() if _under(k, rel)}
        if kept_notes:
            _save_notes(self.root, {k: t for k, t in notes.items() if not _under(k, rel)})
        _write_json(os.path.join(self._trash, "index.json"), {token: {"path": rel, "tags": kept, "notes": kept_notes}})
        return {"token": token}

    def restore(self, token: str) -> dict:
        ix = _read_json(os.path.join(self._trash, "index.json"), {})
        e = ix.get(str(token))
        if not isinstance(e, dict):
            raise FileNotFoundError("Nothing to restore")
        rel = _norm(e.get("path"))
        dst = self._abs(rel)
        if os.path.lexists(dst):
            raise ValueError("Name already used")
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.move(os.path.join(self._trash, str(token), os.path.basename(rel)), dst)
        kept = e.get("tags") if isinstance(e.get("tags"), dict) else {}
        if kept:
            _save_tags(self.root, {**_tags(self.root), **{k: clean_tags(t) for k, t in kept.items()}})
        kept_notes = e.get("notes") if isinstance(e.get("notes"), dict) else {}
        if kept_notes:
            _save_notes(self.root, {**_notes(self.root), **{k: t for k, t in kept_notes.items() if isinstance(t, str) and t}})
        self._purge()
        return {"path": rel}


def install(root: Callable[[], str], inside_root: Callable[[str], str]) -> ServerFiles:
    """Serve server_files.* (sclab_web.kernel.register)."""
    sf = ServerFiles(root, inside_root)
    H = rpc.HANDLERS
    H["server_files.list"] = lambda max_files=LIST_MAX: sf.list(int(max_files))
    H["server_files.tags"] = lambda: sf.tags()
    H["server_files.set_tags"] = lambda path, organisms=None: sf.set_tags(path, organisms)
    H["server_files.notes"] = lambda: sf.notes()
    H["server_files.set_notes"] = lambda path, notes=None: sf.set_notes(path, notes)
    H["server_files.move"] = lambda path, dir="": sf.move(path, dir)
    H["server_files.rename"] = lambda path, name: sf.rename(path, name)
    H["server_files.remove"] = lambda path: sf.remove(path)
    H["server_files.restore"] = lambda token: sf.restore(token)
    return sf
