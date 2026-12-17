"""The server's files in the app's Files panel (its "Server" group; kernel only): the changes the Jupyter contents API
doesn't make with the app's rules, and the organism tags of server files.

The app lists folders and uploads files through the contents API (src/lib/backend/kernel/contents.ts) and downloads
through ``dataset.read_file``. Here, by contents path (relative to the root, "/" separated; hidden paths refused):

- ``server_files.move``: into a folder; a name taken there gets a free one ("markers (2).csv", files.free_name);
- ``server_files.rename``: in place ("Name required", "Name already used");
- ``server_files.remove``: into ``<root>/.sclab/trash/<token>/`` (the last delete only) for Undo, ``server_files.restore``;
- ``server_files.tags`` / ``server_files.set_tags``: organism tags in the sidecar ``<root>/.sclab/organisms.json``::

      {"version": 1, "files": {"data/markers.csv": ["mouse"]}}

  keyed by contents path (a list, ``[]`` meaning none; no key: never set, the app shows its guess). Moves, renames and
  deletes carry the keys along (a folder's whole subtree). Tags made outside the app's moves (a file moved in a shell)
  are left behind: harmless, the file shows its guess again.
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
TRASH = ".sclab/trash"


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


def _sidecar(root: str) -> str:
    return os.path.join(os.path.abspath(root), SIDECAR)


def _tags(root: str) -> dict:
    v = _read_json(_sidecar(root), {})
    files = v.get("files")
    return {str(k): clean_tags(t) for k, t in files.items() if isinstance(t, list)} if isinstance(files, dict) else {}


def _save_tags(root: str, tags: dict) -> None:
    _write_json(_sidecar(root), {"version": 1, "files": tags})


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
        _write_json(os.path.join(self._trash, "index.json"), {token: {"path": rel, "tags": kept}})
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
        self._purge()
        return {"path": rel}


def install(root: Callable[[], str], inside_root: Callable[[str], str]) -> ServerFiles:
    """Serve server_files.* (sclab_web.kernel.register)."""
    sf = ServerFiles(root, inside_root)
    H = rpc.HANDLERS
    H["server_files.tags"] = lambda: sf.tags()
    H["server_files.set_tags"] = lambda path, organisms=None: sf.set_tags(path, organisms)
    H["server_files.move"] = lambda path, dir="": sf.move(path, dir)
    H["server_files.rename"] = lambda path, name: sf.rename(path, name)
    H["server_files.remove"] = lambda path: sf.remove(path)
    H["server_files.restore"] = lambda token: sf.restore(token)
    return sf
