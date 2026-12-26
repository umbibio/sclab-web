"""The Files library: files steps can use (Attach Metadata's tables today; marker tables, gene sets, models later).

History convention. sclab records a step's params as set (its schema's only) and Attach Metadata reads ``path`` as a
file path, so a library file goes to a step as a content-addressed path that carries its fingerprint and its name::

    <files root>/<sha256>/<name>     browser: /files/<sha256>/<name> (the worker mounts it from OPFS on demand)
                                     kernel:  <root>/.sclab/files/<sha256>/<name>

``ref`` reads ``(sha256, name)`` back from any such path. Each backend maps it to its own copy by sha256 first (a rename
or a backend move never breaks a replay), then by name (status "changed"), else "missing" (``files.resolve``).
``code_names`` makes the generated code read the plain file name, with the sha256 in a comment.

The browser's library lives in OPFS (src/lib/storage/library.ts); this module keeps a kernel's (``install_kernel``,
called by sclab_web.kernel.register), under ``<root>/.sclab/files`` with ``index.json``::

    {"version": 1, "files": [{name, kind, size, sha256, added, used_by, stored}], "trash": [...]}

Both hosts use ``files.preview_path`` (a short preview of a table or a .gmt).
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import re
import shutil
import time
from typing import Any, Callable

from . import rpc

_REF = re.compile(r"(?:^|/)files/([0-9a-f]{64})/([^/]+)$")
_IN_CODE = re.compile(r"""(['"])((?:[^'"\n]*/)?files/([0-9a-f]{64})/([^/'"\n]+))\1""")
KINDS = ("table", "markers", "gene_sets", "model", "reference", "gene_table", "other")
FILES_DIR = ".sclab/files"
INDEX = "index.json"


def ref(path: Any) -> tuple[str, str] | None:
    """``(sha256, name)`` of a library path, else None."""
    if not isinstance(path, str):
        return None
    m = _REF.search(path)
    return (m.group(1), m.group(2)) if m else None


def code_names(code: str, names: dict | None = None) -> str:
    """The generated script with each library path as its plain file name (``names``: the current name by sha256;
    default: the kernel library's, else the name in the path), and ``# sha256 <hex>`` at the end of its line."""
    if names is None:
        names = _LIB[0].names() if _LIB[0] is not None else {}
    out = []
    for line in code.split("\n"):
        shas: list[str] = []

        def sub(m):
            sha = m.group(3)
            shas.append(sha)
            return f"{m.group(1)}{names.get(sha) or m.group(4)}{m.group(1)}"

        line = _IN_CODE.sub(sub, line)
        if shas:
            line += "  # " + " · ".join(f"sha256 {s}" for s in dict.fromkeys(shas))
        out.append(line)
    return "\n".join(out)


# ---------------------------------------------------------------- previews


def _table_suffix(path: str) -> str:
    p = path.lower()
    return p[:-3] if p.endswith(".gz") else p


def _open_text(path: str):
    import gzip

    if path.lower().endswith(".gz"):
        return gzip.open(path, "rt", encoding="utf-8", errors="replace", newline="")
    return open(path, encoding="utf-8", errors="replace", newline="")


#: a table's Description columns (docs/contracts/gene-names.md; the app's DESC_COLS), in the order one is picked
_DESC_COLS = ("description", "gene_description", "product")


def preview_columns(columns: list[str], n: int = 6) -> list[int]:
    """The columns a table preview shows: the first ``n``, but a Description column (the first header, any case, of
    _DESC_COLS' names) always and last (as the app's previewColumns)."""
    low = [c.lower() for c in columns]
    d = next((low.index(x) for x in _DESC_COLS if x in low), None)
    if d is None:
        return list(range(min(n, len(columns))))
    return [i for i in range(len(columns)) if i != d][: n - 1] + [d]


@rpc.method("files.preview_path")
def preview_path(path: str):
    """A short preview of a library file: a table's first 5 rows × 6 columns (a Description column last:
    :func:`preview_columns`), its row count and column count; a .gmt's
    gene set count, median set size and first 3 set names; ``{"kind": "none"}`` for any other file."""
    s = _table_suffix(str(path))
    try:
        if s.endswith((".gmt", ".gmx")):
            sizes, names = [], []
            with _open_text(path) as f:
                for line in f:
                    parts = line.rstrip("\r\n").split("\t")
                    if not parts or not parts[0].strip():
                        continue
                    sizes.append(sum(1 for g in parts[2:] if g.strip()))
                    if len(names) < 3:
                        names.append(parts[0])
            sizes.sort()
            return {"kind": "gene_sets", "n_sets": len(sizes), "median_genes": sizes[len(sizes) // 2] if sizes else 0,
                    "names": names}
        if s.endswith((".csv", ".tsv", ".txt", ".xlsx")):
            import pandas as pd

            if s.endswith(".xlsx"):
                df = pd.read_excel(path, dtype=str, keep_default_na=False)
                n_rows = int(len(df))
            else:
                sep = "," if s.endswith(".csv") else "\t"
                df = pd.read_csv(path, sep=sep, nrows=5, dtype=str, keep_default_na=False, index_col=False)
                with _open_text(path) as f:
                    n_rows = max(0, sum(1 for line in f if line.strip()) - 1)
            cols = [str(c) for c in df.columns]
            at = preview_columns(cols)
            rows = [[str(r[i]) for i in at] for r in df.head(5).itertuples(index=False, name=None)]
            return {"kind": "table", "columns": [cols[i] for i in at], "rows": rows, "n_rows": n_rows, "n_cols": len(cols)}
    except (OSError, ImportError, ValueError, UnicodeError) as e:
        raise ValueError(rpc._table_error(e, str(path))) from None
    return {"kind": "none"}


# ---------------------------------------------------------------- a kernel's library


class LibraryError(Exception):
    pass


class FileInUse(LibraryError):
    pass


def _sha256(p: str) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def _clean(name: Any) -> str:
    return re.sub(r"[/\\]", "_", str(name or "")).strip()


def free_name(name: str, taken: list[str]) -> str:
    """"markers (2).csv" when "markers.csv" is taken (as files.ts freeName)."""
    m = re.search(r"(\.(csv|tsv|txt)\.gz|\.[^.]+)$", name, re.I)
    ext = m.group(0) if m else ""
    stem = name[: len(name) - len(ext)]
    out, n = name, 1
    while out in taken:
        n += 1
        out = f"{stem} ({n}){ext}"
    return out


HEAD_BYTES = 64 * 1024


def clean_tags(tags: Any) -> list:
    """Genome tags as kept: trimmed, inner spaces single, case kept ("GRCh38"), unique, non-empty (as
    storage/library.ts cleanTags)."""
    out: list = []
    for t in tags or []:
        t = " ".join(str(t or "").split())
        if t and t not in out:
            out.append(t)
    return out


def read_head(path: str, n: int = HEAD_BYTES) -> str:
    """The first ``n`` bytes (at most HEAD_BYTES) of a file as text."""
    with open(path, "rb") as f:
        return f.read(max(0, min(int(n), HEAD_BYTES))).decode("utf-8", errors="replace")


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


class KernelLibrary:
    """The library under ``<root>/.sclab/files``: ``<sha256>/<name>`` per file and index.json (the module doc)."""

    def __init__(self, root: Callable[[], str]):
        self._root = root

    @property
    def folder(self) -> str:
        return os.path.join(os.path.abspath(self._root()), FILES_DIR)

    def dir_label(self) -> str:
        """Where the files are, as the Settings intro shows it: "<root's name>/.sclab/files"."""
        base = os.path.basename(os.path.abspath(self._root()).rstrip(os.sep))
        return f"{base}/{FILES_DIR}" if base else FILES_DIR

    def _read(self) -> dict:
        try:
            with open(os.path.join(self.folder, INDEX), encoding="utf-8") as f:
                ix = json.load(f)
            return {"version": 1, "files": list(ix.get("files") or []), "trash": list(ix.get("trash") or [])}
        except (OSError, ValueError):
            return {"version": 1, "files": [], "trash": []}

    def _write(self, ix: dict) -> None:
        os.makedirs(self.folder, exist_ok=True)
        tmp = os.path.join(self.folder, f".{INDEX}.part")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(ix, f)
        os.replace(tmp, os.path.join(self.folder, INDEX))

    def path(self, e: dict) -> str:
        return os.path.join(self.folder, e["sha256"], e["stored"])

    def _out(self, e: dict) -> dict:
        keys = ("name", "kind", "size", "sha256", "added")
        out = {**{k: e[k] for k in keys}, "used_by": [dict(u) for u in e.get("used_by") or []], "path": self.path(e)}
        if isinstance(e.get("organisms"), list):
            out["organisms"] = list(e["organisms"])
        if isinstance(e.get("meta"), dict):
            out["meta"] = dict(e["meta"])
        return out

    def _purge(self, ix: dict) -> None:
        for t in ix["trash"]:
            if not any(f["sha256"] == t["sha256"] for f in ix["files"]):
                shutil.rmtree(os.path.join(self.folder, t["sha256"]), ignore_errors=True)
        ix["trash"] = []

    def _find(self, ix: dict, sha256: str) -> dict:
        e = next((f for f in ix["files"] if f["sha256"] == sha256), None)
        if e is None:
            raise FileNotFoundError("Not in Files")
        return e

    def names(self) -> dict:
        return {f["sha256"]: f["name"] for f in self._read()["files"]}

    def list(self) -> dict:
        files = sorted(self._read()["files"], key=lambda f: f["added"], reverse=True)
        out = [self._out(f) for f in files]
        return {"files": out, "dir": self.dir_label(), "bytes": sum(f["size"] for f in out)}

    def add(self, src: str, name: str, kind: str, move: bool, replace: bool = False,
            organisms: list | None = None) -> dict:
        """Add file ``src`` (moved in when ``move``, else copied) as ``name``. Same fingerprint already there: nothing
        added (``existing``); a file of that name with other contents is never replaced silently: the new one gets a
        free name ("markers (2).csv"), unless ``replace`` (then ``replaced``)."""
        name = _clean(name)
        if not name:
            raise ValueError("Name required")
        kind = kind if kind in KINDS else "other"
        sha = _sha256(src)
        ix = self._read()
        same = next((f for f in ix["files"] if f["sha256"] == sha), None)
        if same is not None:
            if move:
                with contextlib.suppress(OSError):
                    os.remove(src)
            return {"file": self._out(same), "existing": True, "replaced": False}
        self._purge(ix)
        if not replace:
            name = free_name(name, [f["name"] for f in ix["files"]])
        old = next((f for f in ix["files"] if f["name"] == name), None)
        if old is not None:
            ix["files"].remove(old)
            shutil.rmtree(os.path.join(self.folder, old["sha256"]), ignore_errors=True)
        folder = os.path.join(self.folder, sha)
        os.makedirs(folder, exist_ok=True)
        dst = os.path.join(folder, name)
        if move:
            shutil.move(src, dst)
        else:
            shutil.copyfile(src, dst)
        e = {"name": name, "kind": kind, "size": int(os.path.getsize(dst)), "sha256": sha, "added": _now(),
             "used_by": [], "stored": name}
        if isinstance(organisms, list):
            e["organisms"] = clean_tags(organisms)
        ix["files"].append(e)
        self._write(ix)
        return {"file": self._out(e), "existing": False, "replaced": old is not None}

    def remove(self, sha256: str, force: bool = False) -> dict:
        ix = self._read()
        e = self._find(ix, sha256)
        n = len(e.get("used_by") or [])
        if n and not force:
            raise FileInUse(f"Used by {n} step{'' if n == 1 else 's'} in History")
        self._purge(ix)
        ix["files"].remove(e)
        ix["trash"] = [e]
        self._write(ix)
        return {"file": self._out(e)}

    def restore(self, sha256: str) -> dict:
        ix = self._read()
        e = next((f for f in ix["trash"] if f["sha256"] == sha256), None)
        if e is None:
            raise FileNotFoundError("Not in Files")
        if any(f["name"] == e["name"] for f in ix["files"]):
            raise ValueError("Name already used")
        ix["trash"].remove(e)
        ix["files"].append(e)
        self._write(ix)
        return {"file": self._out(e)}

    def rename(self, sha256: str, name: str) -> dict:
        name = _clean(name)
        if not name:
            raise ValueError("Name required")
        ix = self._read()
        e = self._find(ix, sha256)
        if any(f is not e and f["name"] == name for f in ix["files"]):
            raise ValueError("Name already used")
        if name != e["stored"]:
            os.replace(self.path(e), os.path.join(self.folder, sha256, name))
            e["stored"] = name
        e["name"] = name
        self._write(ix)
        return {"file": self._out(e)}

    def resolve(self, name: str, sha256: str) -> dict:
        files = self._read()["files"]
        e = next((f for f in files if f["sha256"] == sha256), None)
        if e is not None:
            return {"status": "ok", "path": self.path(e), "file": self._out(e)}
        e = next((f for f in files if f["name"] == name), None)
        if e is not None:
            return {"status": "changed", "path": self.path(e), "file": self._out(e)}
        return {"status": "missing", "path": None, "file": None}

    def use(self, sha256: str, use: dict) -> dict:
        ix = self._read()
        e = next((f for f in ix["files"] if f["sha256"] == sha256), None)
        if e is None:
            return {}
        u = {"dataset": str(use.get("dataset") or ""), "step": str(use.get("step") or ""), "slot": use.get("slot"),
             "label": str(use.get("label") or "")}
        key = lambda x: (x.get("dataset"), x.get("step"), x.get("slot"))  # noqa: E731
        if not any(key(x) == key(u) for x in e.setdefault("used_by", [])):
            e["used_by"].append(u)
            self._write(ix)
        return {}

    def set_organisms(self, sha256: str, organisms: list | None) -> dict:
        """A file's organism tags: a list ([] none), or None (never set: the app's guess shows)."""
        ix = self._read()
        e = self._find(ix, sha256)
        if organisms is None:
            e.pop("organisms", None)
        else:
            e["organisms"] = clean_tags(organisms)
        self._write(ix)
        return {"file": self._out(e)}

    def set_meta(self, sha256: str, meta: dict | None) -> dict:
        """A file's meta (docs/contracts/gene-info.md): what it was made from (``source``: a gene table's GFF / GTF, its
        fingerprint and options) or where it came from (``hosted``: a hosted table's name, license, citation); None
        removes it."""
        ix = self._read()
        e = self._find(ix, sha256)
        if isinstance(meta, dict) and meta:
            e["meta"] = json.loads(json.dumps(meta))
        else:
            e.pop("meta", None)
        self._write(ix)
        return {"file": self._out(e)}

    def head(self, sha256: str, n: int = HEAD_BYTES) -> dict:
        """A file's first bytes as text (the app's organism guess)."""
        e = self._find(self._read(), sha256)
        return {"text": read_head(self.path(e), n)}

    def localize(self, path: Any) -> Any:
        """A library path (this kernel's or the browser's) as this library's copy of the same fingerprint; anything
        else as it is."""
        r = ref(path)
        if r is None:
            return path
        e = next((f for f in self._read()["files"] if f["sha256"] == r[0]), None)
        return path if e is None else self.path(e)

    def locate(self, sha256: str) -> dict:
        """The file and its contents path (for dataset.read_file: a download, a backend move)."""
        e = self._find(self._read(), sha256)
        rel = os.path.relpath(self.path(e), os.path.abspath(self._root())).replace(os.sep, "/")
        return {"file": self._out(e), "rel": rel}


_LIB: list = [None]  # the kernel's library (install_kernel)


def localize(path: Any) -> Any:
    """``KernelLibrary.localize`` on a kernel; the path as it is elsewhere."""
    return path if _LIB[0] is None else _LIB[0].localize(path)


def install_kernel(root: Callable[[], str], temp_abs: Callable[[str], str], inside_root: Callable[[str], str]) -> None:
    """Serve files.* from the library under ``<root>/.sclab/files`` (sclab_web.kernel.register). ``temp_abs``: a temp
    file's absolute path (an upload's or a download's, moved in); ``inside_root``: a server file's (copied in), both
    refusing paths elsewhere."""
    lib = _LIB[0] = KernelLibrary(root)
    H = rpc.HANDLERS

    def add(kind: str = "other", name: str | None = None, temp: str | None = None, server: str | None = None,
            replace: bool = False, organisms: list | None = None):
        if temp:
            src, move = temp_abs(temp), True
        elif server:
            src, move = inside_root(server), False
        else:
            raise ValueError("Nothing to add")
        if not os.path.isfile(src):
            raise FileNotFoundError(f"No such file on the server: {server or temp}")
        if organisms is None and server:
            # a server file's tags (the Files panel's sidecar) come along
            from . import serverfiles

            organisms = serverfiles.tags_of(root(), str(server))
        return lib.add(src, name or os.path.basename(src), kind, move, bool(replace), organisms)

    def read_preview(sha256: str):
        e = lib._find(lib._read(), sha256)
        return preview_path(lib.path(e))

    H["files.list"] = lambda: lib.list()
    H["files.add"] = add
    H["files.remove"] = lambda sha256, force=False: lib.remove(sha256, bool(force))
    H["files.restore"] = lambda sha256: lib.restore(sha256)
    H["files.rename"] = lambda sha256, name: lib.rename(sha256, name)
    H["files.resolve"] = lambda name, sha256: lib.resolve(name, sha256)
    H["files.read_preview"] = read_preview
    H["files.locate"] = lambda sha256: lib.locate(sha256)
    H["files.use"] = lambda sha256, use: lib.use(sha256, use or {})
    H["files.set_organisms"] = lambda sha256, organisms=None: lib.set_organisms(sha256, organisms)
    H["files.set_meta"] = lambda sha256, meta=None: lib.set_meta(sha256, meta)
    H["files.head"] = lambda sha256, bytes=HEAD_BYTES: lib.head(sha256, bytes)
