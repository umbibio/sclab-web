"""sclab-web 1.0 uses sclab's public API only: src/py must not import or touch sclab's private names (modules or
attributes starting with "_": ``sclab._io``, ``processor._slots_of``, ``from ... import _history``), except the
leftovers below, which have no public replacement in the pinned sclab yet (each with its use case, as asked of scLab
Dev). A new private use fails here; so does an entry no longer used (take it out of the list).

Checked statically (ast), so a branch that never runs counts too:
- ``import sclab._x`` / ``from sclab.a._b import c`` / ``from sclab.a import _b``;
- a string naming a private sclab module (``importlib.import_module("sclab._io")``);
- ``obj._name`` and ``getattr(obj, "_name")`` (also hasattr, setattr, delattr) where ``_name`` is one sclab defines
  (its functions, classes, attributes, module-level names, modules and "_..." string constants), unless ``obj`` is
  sclab-web's own (``self``, ``cls``, one of its modules) and sclab-web defines the name too. Attributes sclab-web
  sets on sclab's objects under names sclab doesn't use (``session._web_roles``) are sclab-web's own.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parents[2] / "src" / "py" / "sclab_web"

# "<file>: <what>" -> the use case (what a public API would have to give)
ALLOWED = {
    # sclab._compat.FEATURES: optional features. Public optional_dependencies() gives modules and "available"
    # (rpc._feature_installed uses it), not the pip distribution names nor the steps that need each feature.
    "rpc.py: sclab._compat.FEATURES": "feature -> pip names (match a step's / option's `needs` to the bundle's "
    "on-demand feature: install offers, option labels) and -> step names (Settings > Packages 'used by')",
    "pkginstall.py: sclab._compat.FEATURES": "feature -> pip names: the features the app may pip-install into a "
    "kernel (offerable), R bridges left out",
    # sclab._methods_registry.get_sclab_methods(load=False)
    "rpc.py: sclab._methods_registry.get_sclab_methods": "every registered step class (LazyStep unloaded), without a "
    "Session: step titles for Settings > Packages 'used by'",
    "plugins.py: sclab._methods_registry.get_sclab_methods": "every registered step class (LazyStep unloaded): "
    "names/descriptions a plugin step must not reuse, and the classes a plugin registered",
    "plugins.py: sclab.dataset.processor._column_edit.EDITS": "the column-edit step names every ProcessorCore adds "
    "(drop_columns, add_column, set_categories), reserved: a plugin step can't take them (no Session at plugin load)",
    "expression.py: sclab._io._lazy_store": "the zarr group / h5py File a lazily read AnnData's X and layers are "
    "still in (read_adata(lazy=True), not loaded): view-only reads of layers, its summary, closing the .h5ad file; "
    "on any AnnData, not only a Session's",
    "rpc.py: sclab._io.peek_shape": "a 10x mtx folder's shape from the file headers, nothing read (size check "
    "before open)",
    "rpc.py: sclab._readers.ADATA_SUFFIXES": "sclab's own dataset suffixes, to tell plugin readers' ones apart",
    "rpc.py: sclab._readers.adata_suffixes": "the dataset suffixes sclab reads (own + plugins'): file picker, size "
    "check",
    "rpc.py: sclab._readers.table_suffixes": "the table suffixes read_table reads (own + plugins'): file picker",
    "rpc.py: sclab._readers.reader_for": "the plugin reader read_adata uses for a file name: its format label, and "
    "that the file is read whole (no view-only read)",
    "rpc.py: sclab._estimate._n_hvg": "how many genes Preprocess with subset_hvg keeps (sclab's default N top "
    "genes): the size estimate shown before Preprocess",
    "rpc.py: sclab.dataset.processor._selection_code.selection_mask": "the boolean mask of a selection "
    "(filters/shape/stored mask) as filter_rows applies it: Keep/Drop 'Show on plot' preview, Genes' cells, GP fit "
    "cells",
    "rpc.py: sclab.dataset.processor._selection_code._mask_lines": "the Python lines that rebuild a selection's "
    "mask: the Genes tab's generated code",
    "rpc.py: sclab.dataset.processor._history": "history_hash(entries) of a history prefix: a pinned view's "
    "history_hash at the history position it was pinned (views.load / views.save; data_hash() is the whole history "
    "only)",
    "rpc.py: sclab.preprocess._add_metadata.match_metadata": "Attach Metadata preview: match a table's key column "
    "to obs/var names (matched counts, suggested key) without adding columns",
    "rpc.py: sclab.preprocess._add_metadata.read_table": "Attach Metadata preview: read a table (or one column) "
    "as the step reads it",
    "rpc.py: ._registry": "sclab.resources._registry: the Resource (sha256, filename) of a registered name",
    "rpc.py: ._path": "sclab.resources._path: where a resource's file is or goes in the cache, without downloading "
    "(cached flag; the Pyodide worker fetches the file itself and moves it there, resources.get needs JSPI)",
    "umapgrid.py: sclab.tools.embedding._umap_port": "the UMAP step's layout with min_dist, spread, init and "
    "n_epochs (public tools.embedding.umap takes n_components, zero_center and random_state only): the debug UMAP "
    "explorer's grid (debug.umap_grid), its PCA init (in place of the port's spectral_layout) and the defaults the "
    "step runs with",
    "warm.py: 'sclab._io'": "warm-up import of the heavy module read_adata loads (sclab.io is lazy); a rename only "
    "skips the step",
    "warm.py: 'sclab.dataset.processor._core'": "warm-up import of the module Session builds on, timed as its own "
    "step; a rename only skips the step",
}

# sclab-web's own objects: its modules, and two locals (live.py: ``mod``, its live module; files.py: ``lib``, a Library)
_OWN_RECEIVERS = {"self", "cls", "mod", "lib"} | {p.stem for p in SRC.glob("*.py")}
_GETATTRS = {"getattr", "hasattr", "setattr", "delattr"}
_PRIVATE_MODULE = re.compile(r"sclab(\.\w+)*\._\w+(\.\w+)*")


def _private(name: str) -> bool:
    return name.startswith("_") and not name.startswith("__")


def _sources() -> list[Path]:
    return sorted(p for p in SRC.rglob("*.py") if "static" not in p.relative_to(SRC).parts)


def _defined(files) -> set[str]:
    """The private names the files define: functions, classes, assigned names and attributes, import aliases,
    arguments, module stems, and identifier-like "_..." string constants (setattr / getattr names)."""
    out = set()
    for f in files:
        out.add(f.stem)
        try:
            tree = ast.parse(f.read_text(encoding="utf-8"))
        except (SyntaxError, UnicodeDecodeError):
            continue
        for n in ast.walk(tree):
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                out.add(n.name)
            elif isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store):
                out.add(n.id)
            elif isinstance(n, ast.Attribute) and isinstance(n.ctx, ast.Store):
                out.add(n.attr)
            elif isinstance(n, ast.arg):
                out.add(n.arg)
            elif isinstance(n, ast.alias):
                out.add(n.asname or n.name.split(".")[0])
            elif isinstance(n, ast.Constant) and isinstance(n.value, str) and n.value.isidentifier():
                out.add(n.value)
    return {x for x in out if _private(x)}


def _imports(path: Path, tree: ast.AST) -> list[str]:
    found = []
    for n in ast.walk(tree):
        if isinstance(n, ast.Import):
            found += [f"{path.name}: {a.name}" for a in n.names if _PRIVATE_MODULE.fullmatch(a.name)]
        elif isinstance(n, ast.ImportFrom) and n.level == 0 and n.module and n.module.split(".")[0] == "sclab":
            for a in n.names:
                if any(map(_private, n.module.split("."))) or _private(a.name):
                    found.append(f"{path.name}: {n.module}.{a.name}")
        elif isinstance(n, ast.Constant) and isinstance(n.value, str) and _PRIVATE_MODULE.fullmatch(n.value):
            found.append(f"{path.name}: {n.value!r}")
    return found


def _attributes(path: Path, tree: ast.AST, sclab_names: set, own_names: set) -> list[str]:
    found = []

    def check(obj: ast.AST, name: str):
        if not _private(name) or name not in sclab_names:
            return
        if isinstance(obj, ast.Name) and obj.id in _OWN_RECEIVERS and name in own_names:
            return
        found.append(f"{path.name}: .{name}")

    for n in ast.walk(tree):
        if isinstance(n, ast.Attribute):
            check(n.value, n.attr)
        elif (isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in _GETATTRS and len(n.args) >= 2
              and isinstance(n.args[1], ast.Constant) and isinstance(n.args[1].value, str)):
            check(n.args[0], n.args[1].value)
    return found


def _found() -> set[str]:
    sclab = pytest.importorskip("sclab")
    sclab_names = _defined(sorted(Path(sclab.__file__).parent.rglob("*.py")))
    sclab_names |= {d.name for d in Path(sclab.__file__).parent.rglob("_*") if d.is_dir() and _private(d.name)}
    own_names = _defined(_sources())
    found = set()
    for path in _sources():
        tree = ast.parse(path.read_text(encoding="utf-8"), str(path))
        found |= set(_imports(path, tree)) | set(_attributes(path, tree, sclab_names, own_names))
    return found


def test_no_new_private_sclab_names():
    new = sorted(_found() - set(ALLOWED))
    assert not new, (
        "src/py uses private sclab names: use sclab's public API, or (no public replacement yet) add each to "
        "ALLOWED with its use case, for scLab Dev:\n  " + "\n  ".join(new)
    )


def test_allowlist_has_no_stale_entries():
    stale = sorted(set(ALLOWED) - _found())
    assert not stale, "no longer used: take them out of ALLOWED:\n  " + "\n  ".join(stale)


def test_the_check_catches_private_uses(tmp_path):
    """The scanner itself: each kind of private use is reported; sclab-web's own names on its own objects aren't."""
    code = (
        "import sclab._io\n"
        "from sclab.dataset.processor import _history\n"
        "from sclab._compat import FEATURES\n"
        "from sclab.session import Session\n"  # public: fine
        "importlib.import_module('sclab._readers')\n"
        "session.processor._slots_of('x')\n"
        "getattr(session, '_step')('qc')\n"
        "proc._loaded_step_history = []\n"
        "self._step = 1\n"  # own object, own name: fine
        "session._web_roles = {}\n"  # a name sclab doesn't use: sclab-web's own tag
    )
    path = tmp_path / "x.py"
    path.write_text(code)
    tree = ast.parse(code)
    sclab_names = {"_slots_of", "_step", "_loaded_step_history"}
    got = sorted(_imports(path, tree) + _attributes(path, tree, sclab_names, {"_step"}))
    assert got == sorted([
        "x.py: sclab._io",
        "x.py: sclab.dataset.processor._history",
        "x.py: sclab._compat.FEATURES",
        "x.py: 'sclab._readers'",
        "x.py: ._slots_of",
        "x.py: ._step",
        "x.py: ._loaded_step_history",
    ])
