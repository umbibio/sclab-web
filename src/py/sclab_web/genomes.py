"""The Genomes page's Python side (docs/contracts/genomes.md): the registry of organisms, genomes and annotation
releases, over sclab's ``sclab.genomes`` when the installed sclab has it (feature-detected at run time: every function
here works without it, as "not available").

- :func:`features`: which of ``sclab.genomes``' functions exist (``load``, ``count_matches``, ``sniff_annotation``).
- :func:`registry`: the app's file document as sclab's registry (``sclab.genomes.load``), for the ``registry=`` keyword of
  ``guess_genomes``, ``dataset_info.check`` and ``Session.dataset_info`` (:func:`accepts_registry`); None without one.
- :func:`count`: how many of the open dataset's genes a genome's ID patterns match (``count_matches``).
- :func:`sniff`: the taxon, build and ID prefix of an annotation's head (``sniff_annotation``).
- Storage (kernel only, :func:`saved` / :func:`save`; installed by :func:`install`): the user's entries in the sidecar
  ``<root>/.sclab/genomes.json``::

      {"version": 1, "organisms": [...], "genomes": [...], "annotations": [...], "deleted": {"<id>": <ms>}}

  Every entry is a dict with a string ``id`` and a numeric ``modified`` (ms since the epoch; app-only: stripped before
  sclab sees an entry). ``save`` merges the app's document into the file per entry id: the newer ``modified`` wins (a
  tie: the incoming one); ``deleted`` holds tombstones (the time of the delete): an entry not newer than its tombstone
  is dropped, a newer one drops the tombstone. Pure Python: imports nothing of sclab at module level.
"""

from __future__ import annotations

import importlib
import inspect
import json
import os
import re
import shutil
import tempfile
from typing import Any, Callable

SIDECAR = ".sclab/genomes.json"
SECTIONS = ("organisms", "genomes", "annotations")
VERSION = 1


# ---------------------------------------------------------------- sclab.genomes, when there
def _mod():
    try:
        return importlib.import_module("sclab.genomes")
    except Exception:  # noqa: BLE001 - absent in this sclab (or broken): the features are off
        return None


def features() -> dict:
    """``{"available", "load", "count", "sniff"}``: whether ``sclab.genomes`` imports and has each function."""
    m = _mod()
    return {
        "available": m is not None,
        "load": callable(getattr(m, "load", None)),
        "count": callable(getattr(m, "count_matches", None)),
        "sniff": callable(getattr(m, "sniff_annotation", None)),
    }


def _entries(doc: Any) -> int:
    if not isinstance(doc, dict):
        return 0
    return sum(len(doc.get(s) or []) for s in SECTIONS if isinstance(doc.get(s), list))


def clean(doc: dict) -> dict:
    """``doc`` without the app-only keys: the top-level ``deleted`` and each entry's ``modified``."""
    out = {}
    for k, v in doc.items():
        if k == "deleted":
            continue
        if k in SECTIONS and isinstance(v, list):
            v = [{a: b for a, b in e.items() if a != "modified"} if isinstance(e, dict) else e for e in v]
        out[k] = v
    return out


def registry(doc: dict | None):
    """sclab's registry for the app's document (``sclab.genomes.load``), None when sclab has no ``load`` or the document
    has no entries (sclab then uses its presets, as without a registry)."""
    if not _entries(doc):
        return None
    load = getattr(_mod(), "load", None)
    if not callable(load):
        return None
    return load(clean(doc))


_ACCEPTS: dict = {}


def accepts_registry(fn: Callable) -> bool:
    """Whether ``fn`` takes a ``registry`` keyword (inspect.signature, cached by the underlying function)."""
    key = getattr(fn, "__func__", fn)
    try:
        return _ACCEPTS[key]
    except (KeyError, TypeError):
        pass
    try:
        ps = inspect.signature(fn).parameters
        ok = "registry" in ps or any(p.kind is inspect.Parameter.VAR_KEYWORD for p in ps.values())
    except (TypeError, ValueError):
        ok = False
    try:
        _ACCEPTS[key] = ok
    except TypeError:
        pass
    return ok


def count(patterns: list, adata) -> dict:
    """How many genes of ``adata`` the ID ``patterns`` (``{"prefix" | "regex", "label"?, "strain"?}``) match:
    ``{"available": True, "matched", "total"}``; ``{"available": False}`` without ``count_matches`` or a dataset;
    ``{"available": True, "error"}`` when sclab refuses the patterns (a bad regex)."""
    fn = getattr(_mod(), "count_matches", None)
    if not callable(fn) or adata is None:
        return {"available": False}
    try:
        r = fn(patterns, list(adata.var_names))
    except Exception as e:  # noqa: BLE001 - a bad regex is the user's to fix
        return {"available": True, "error": str(e)}
    return {"available": True, "matched": int(r["matched"]), "total": int(r["total"])}


def _safe_name(name: Any) -> str:
    base = os.path.basename(str(name or "").replace("\\", "/"))
    if base.lower().endswith(".gz"):
        base = base[:-3]
    base = re.sub(r"[^A-Za-z0-9._-]", "_", base).lstrip(".")
    return base or "annotation"


def sniff(name: str, head: str) -> dict:
    """What an annotation file's first lines say (``sclab.genomes.sniff_annotation``): ``{"available": True,
    "taxon_id", "build", "id_prefix", "source", "organism"?}`` (None values kept), else ``{"available": False}``.
    ``head`` is text (the app decompresses a .gz); it goes to a temp file named ``name`` without the .gz."""
    fn = getattr(_mod(), "sniff_annotation", None)
    if not callable(fn):
        return {"available": False}
    d = tempfile.mkdtemp(prefix="sclab-genomes-", dir=tempfile.gettempdir())
    try:
        p = os.path.join(d, _safe_name(name))
        with open(p, "w", encoding="utf-8", newline="") as f:
            f.write(head or "")
        r = fn(p)
        return {"available": True, **(dict(r) if r else {})}
    finally:
        shutil.rmtree(d, ignore_errors=True)


# ---------------------------------------------------------------- storage (kernel)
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


def _num(v: Any) -> float | None:
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def empty_doc() -> dict:
    return {"version": VERSION, "organisms": [], "genomes": [], "annotations": [], "deleted": {}}


def _norm(doc: Any) -> dict:
    """The document in shape: ``{section: {id: entry}}`` and ``deleted``; entries without a string id (or not dicts)
    and tombstones without a number are skipped. ``ValueError`` when the version is not 1."""
    if not isinstance(doc, dict):
        raise ValueError("Not a genomes file · version None")
    if doc.get("version") != VERSION:
        raise ValueError(f"Not a genomes file · version {doc.get('version')}")
    out: dict = {"deleted": {}}
    for s in SECTIONS:
        items = doc.get(s)
        out[s] = {}
        for e in items if isinstance(items, list) else []:
            if isinstance(e, dict) and isinstance(e.get("id"), str) and e["id"]:
                out[s][e["id"]] = e
    dels = doc.get("deleted")
    for k, v in (dels.items() if isinstance(dels, dict) else []):
        if _num(v) is not None:
            out["deleted"][str(k)] = v
    return out


def _mod_of(e: dict) -> float:
    m = _num(e.get("modified"))
    return m if m is not None else 0


def _emit(n: dict) -> dict:
    out = {"version": VERSION}
    for s in SECTIONS:
        out[s] = [n[s][i] for i in sorted(n[s])]
    out["deleted"] = {i: n["deleted"][i] for i in sorted(n["deleted"])}
    return out


def merge(current: dict, incoming: dict) -> dict:
    """``incoming`` merged into ``current`` (module docstring); both documents of version 1."""
    a, b = _norm(current), _norm(incoming)
    out: dict = {"deleted": dict(a["deleted"])}
    for i, ms in b["deleted"].items():
        out["deleted"][i] = max(ms, out["deleted"].get(i, ms))
    for s in SECTIONS:
        m = dict(a[s])
        for i, e in b[s].items():
            if i not in m or _mod_of(e) >= _mod_of(m[i]):
                m[i] = e
        out[s] = m
    for i, ms in list(out["deleted"].items()):
        for s in SECTIONS:
            e = out[s].get(i)
            if e is None:
                continue
            if _mod_of(e) <= ms:
                del out[s][i]
        if any(i in out[s] for s in SECTIONS):
            del out["deleted"][i]  # an entry newer than the tombstone: the tombstone is spent
    return _emit(out)


def _path(root: str) -> str:
    return os.path.join(os.path.abspath(root), SIDECAR)


def _current(root: str) -> dict:
    v = _read_json(_path(root), {})
    return empty_doc() if not v else _emit(_norm(v))


def saved(root: str) -> dict:
    """``{"doc": the file's document (an empty one without a file), "path": "<root's name>/.sclab/genomes.json"}``."""
    return {"doc": _current(root), "path": f"{os.path.basename(os.path.abspath(root))}/{SIDECAR}"}


def save(root: str, doc: dict) -> dict:
    """Merge ``doc`` into the file (:func:`merge`), write it and return ``{"doc": merged}``. ``ValueError`` when
    ``doc`` is not a version 1 genomes document."""
    _norm(doc)
    merged = merge(_current(root), doc)
    _write_json(_path(root), merged)
    return {"doc": merged}


def install(root: Callable[[], str]) -> None:
    """Serve genomes.saved / genomes.save from the kernel's root (sclab_web.kernel.register); Pyodide has no root."""
    from . import rpc

    rpc.HANDLERS["genomes.saved"] = lambda: saved(root())
    rpc.HANDLERS["genomes.save"] = lambda doc: save(root(), doc)
