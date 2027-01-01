"""RPC layer between the sclab web app and sclab.

The host (a Pyodide worker today, a Jupyter kernel later) calls ``dispatch(method,
params_json)`` and gets back a JSON string. Handlers return plain JSON-able data; shapes
are mirrored in ``src/lib/backend/protocol.ts``.

Only this module knows about sclab's internals. Keep it free of JS/Pyodide imports so the
same code runs in a kernel.
"""

from __future__ import annotations

import asyncio
import contextlib
import functools
import gc
import json
import os
import re
import signal
import sys
import threading
import time
import traceback
import uuid
import warnings
from typing import Any, Callable

from . import citations, csv_safe, dataset_info, expression, gene_info, genomes, hdf5_header, lineage, match_on, pcs, periodic, slash_keys

HANDLERS: dict[str, Callable[..., Any]] = {}


class Live:
    """One dataset in memory: its headless sclab Session (the AnnData, History, workflow, stored selections), the
    lazily opened Zarr store (dataset.view), its name, what the generated code reads, its barcode cap and its format."""

    __slots__ = ("session", "store", "name", "source", "max_barcodes", "source_format")

    def __init__(self):
        self.session = None  # sclab.session.Session
        # a Zarr opened lazily (dataset.view): its root group (sclab.io.open_zarr), for gene values and what the
        # store holds; an .h5ad read lazily (view only until its layer roles): the open h5py File (_close_store);
        # None once loaded (dataset.load, the step Layer roles) or for a dataset read whole
        self.store = None
        self.name: str | None = None
        self.source: str | None = None
        self.max_barcodes: int | None = None
        # what ``source`` is, for the generated code's load line (sclab dev104's ``source_format``): "zarr" for a Zarr
        # store (its name may lack .zarr: sclab then writes ``format="zarr"``), else None (by the suffix)
        self.source_format: str | None = None


class State:
    """Process-wide state: the datasets in memory (a registry of ``Live`` slots by id) and the active one, which every
    method acts on (``S.session``, ``S.adata``, ``S.name``, ... are the active slot's).

    In the browser (Pyodide) one dataset at a time: an open replaces the active one. In a Jupyter kernel
    (``environment == "kernel"``) several stay live: an open adds a slot and makes it active, the others keep their
    data, History and caches until dataset.unload or dataset.close; dataset.activate switches between them."""

    # where this Python runs: "browser" (Pyodide, installs on demand) or "kernel" (a Jupyter kernel: its own
    # environment, read-only; sclab_web.kernel.register sets it)
    environment: str = "browser"
    # features the host can install on demand: {"scrublet": {"packages": [...], "bytes": n}}
    installable: dict = {}
    # the bundle's always-loaded packages (names) and its lock {name: {"version", "depends"}}, for packages.list
    core: list = []
    lock: dict = {}
    # workflows imported this session: {name: TOML text}
    custom: dict = {}
    # host hook for progress of long reads: progress(label, done, total) (the Pyodide worker
    # sets a JS function: a "progress" event of the running request); None: print nothing
    progress: Callable | None = None

    def __init__(self):
        self.live = Live()  # the active dataset's slot (an empty one when none is open)
        self.active: str | None = None  # its id in ``datasets`` (None: no dataset open)
        self.datasets: dict[str, Live] = {}
        self.seq = 0
        # what is running now ("step", "install"): plugins.reload waits for none of it
        self.running: list[str] = []
        # ids differ across processes (a restarted kernel never reuses an id the app still holds)
        self.tag = uuid.uuid4().hex[:6]

    @property
    def multi(self) -> bool:
        """Several datasets stay in memory (a Jupyter kernel)."""
        return self.environment == "kernel"

    session = property(lambda self: self.live.session, lambda self, v: setattr(self.live, "session", v))
    store = property(lambda self: self.live.store, lambda self, v: setattr(self.live, "store", v))
    name = property(lambda self: self.live.name, lambda self, v: setattr(self.live, "name", v))
    source = property(lambda self: self.live.source, lambda self, v: setattr(self.live, "source", v))
    max_barcodes = property(lambda self: self.live.max_barcodes, lambda self, v: setattr(self.live, "max_barcodes", v))
    source_format = property(lambda self: self.live.source_format, lambda self, v: setattr(self.live, "source_format", v))

    @property
    def adata(self):
        return None if self.session is None else self.session.adata


S = State()


def method(name: str):
    def deco(fn):
        HANDLERS[name] = fn
        return fn

    return deco


def set_progress(fn) -> None:
    """The host's progress hook (see State.progress)."""
    S.progress = fn


class Busy(RuntimeError):
    """plugins.reload while a step or an install runs."""


@contextlib.contextmanager
def running(what: str):
    """A step (``"step"``) or a package install (``"install"``) runs: plugins.reload refuses meanwhile."""
    S.running.append(what)
    try:
        yield
    finally:
        S.running.remove(what)


def _a_step(fn):
    @functools.wraps(fn)
    def handler(*a, **kw):
        with running("step"):
            return fn(*a, **kw)

    return handler


def _new_session(adata, workflow=None, lazy: bool = False):
    """A Session on ``adata``. ``workflow``: a built-in's key, TOML text or a Workflow — the one
    chosen in the app, which the host always sends; None: sclab's default. ``lazy``: read lazily, X and the layers
    not loaded (a Zarr in view only, or no matrix to analyze yet: see sclab_web.expression). View only with the data in
    memory (an .h5ad of anndata < 0.8): sclab is told there are no counts and fills no X, as for a lazy read. Never on
    an X of None otherwise (expression.check_x). The counts layer is the Raw counts one of the recorded layer roles,
    None when they name none (sclab dev67: no raw counts); without roles, sclab's. The steps Layer roles and Transform
    layer are added to it."""
    from sclab.session import Session

    from . import plugins

    plugins.load()  # before sclab builds the steps (once per process)
    periodic.register()  # likewise
    # view only with everything in memory: nothing of sclab's set-up may touch the data before Layer roles
    held = expression.pending(adata) and expression._lazy_group(adata) is None
    expression.check_x(adata, lazy or held)
    missing = None
    if isinstance(workflow, str):
        workflow, missing = _host_workflow(workflow)
    kw = {} if workflow is None else {"workflow": workflow}
    if S.source_format:  # sclab dev104: the load line says format= when the name doesn't
        kw["source_format"] = S.source_format
    counts_layer = None if held else expression.DEFAULT if lazy else expression.session_counts(adata)
    if counts_layer is not expression.DEFAULT:
        kw["counts_layer"] = counts_layer
    _release_table()
    # no X: sclab would fill one from a layer (or refuse: can't tell which); it gets one only while it builds
    stand_in = held and adata.X is None
    if stand_in:
        from sclab.utils import layer_keys

        adata.X = adata.layers[layer_keys(adata)[0]]
    try:
        with _sclab_counts_warnings() as no_raw:
            S.session = Session(adata, source=S.source, max_barcodes=S.max_barcodes, **kw)
    finally:
        if stand_in:
            adata.X = None
    S.session._web_no_raw = bool(no_raw)
    S.session._web_wf_missing = missing
    expression.add_steps(S.session)
    pcs.add_steps(S.session)


@contextlib.contextmanager
def _sclab_counts_warnings():
    """sclab's dataset set-up (Session, load_adata): its warnings shown as they are (the Log); yields a list that
    holds True after sclab dev67 warned "No layer is clearly raw counts" (the open's toast, expression.NO_RAW), and
    its "Can't tell which matrix to analyze" raised as the app's reason (expression.CANT_TELL)."""
    found: list = []
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            yield found
        except ValueError as e:
            if str(e).startswith(expression.SCLAB_CANT_TELL):
                raise ValueError(expression.CANT_TELL) from e
            raise
    for w in caught:
        warnings.showwarning(w.message, w.category, w.filename, w.lineno)
        if str(w.message).startswith(expression.SCLAB_NO_RAW):
            found.append(True)


def _read_dataset(path: str, workflow, roles=None, analyze=expression.AUTO, cap: int | None = None, read=None,
                  format: str | None = None):
    """Read ``path`` and build its Session with the layer roles (sclab_web.expression.plan): given ones applied before
    the Session; none, the recorded ones (a file saved with them); no matrix to analyze: view only, read lazily
    (S.store: the open file), or whole for an .h5ad of anndata < 0.8, which can't be (no S.store). ``read``: the reader
    (sclab's read_adata). ``format``: "zarr" for a Zarr store whatever
    its name (sclab dev103's ``format=``), else None (by the suffix)."""
    from sclab.io import read_adata

    fmt = _zarr_format(path, format)
    has_x, recorded = expression.peek(path, fmt)
    # no dialog (nothing sent, nothing recorded): the confident roles
    plan = expression.plan(has_x, recorded, roles, analyze, facts=lambda: expression.file_roles(path))
    # the lineage record sclab makes for a raw file names it as the app shows it (a staged path's name may differ)
    file_name = S.name or None
    kw = {"max_barcodes": cap} if cap else {}
    if plan["analyze"] is None:
        adata = store = None
        if fmt or not expression.old_h5ad(path):
            try:
                adata, store = expression.read_lazy(path, file_name, fmt)
            except ValueError as e:
                if fmt or expression.SCLAB_OLD_LAYOUT not in str(e):
                    raise
        if store is None:  # anndata < 0.8: the whole file in memory, view only all the same
            _check_h5ad_matrix(path)
            adata = read_adata(path, file_name=file_name, **kw)
        elif why := _no_matrix(store):
            if hasattr(store, "close"):
                store.close()
            raise ValueError(why)
        S.store = store
        slash_keys.restore(adata)
        choice = {"roles": plan["roles"], "analyze": None} if plan["explicit"] else None
        expression.write_pending(adata, plan["roles"], warn=plan["warn"], open_choice=choice)
        _new_session(adata, workflow, lazy=True)
        return adata
    adata = read(path) if read is not None else read_adata(path, file_name=file_name, **kw, **_format_kw(fmt))
    slash_keys.restore(adata)
    if plan["explicit"]:
        choice = {"roles": dict(plan["roles"]), "analyze": plan["analyze"]}
        n = expression.apply_roles(adata, plan["roles"], plan["analyze"])
        choice.update({k: n[k] for k in ("x_file", "counts_layer", "counts_from_x")})
        if n.get("raw_layer"):
            choice["raw_layer"] = n["raw_layer"]
        n["open"] = choice
        expression.write_note(adata, n)
    else:
        expression.relink(adata)
    _new_session(adata, workflow)
    return adata


# ---------------------------------------------------------------- the datasets in memory (State's registry)


def _clear_caches() -> None:
    """Per-dataset caches of the module: the active dataset changed."""
    _TOTALS.clear()
    _index_text.clear()
    _BUFFERS.clear()


def _close_store(slot: Live) -> None:
    """Forget a slot's store; an .h5ad's (an h5py File, read lazily: view only for want of layer roles) is closed
    (sclab's load_x closes it once loaded; a cancelled load leaves it open). A Zarr's root group holds no file."""
    store, slot.store = slot.store, None
    if store is not None and type(store).__module__.startswith("h5py"):
        try:
            store.close()
        except Exception:  # noqa: BLE001 - closed already
            pass


def _set_active(key: str | None) -> None:
    S.live = S.datasets[key] if key is not None else Live()
    S.active = key
    _clear_caches()


@contextlib.contextmanager
def _reading(replace: bool = False, activate: bool = True):
    """A dataset about to be read into a fresh slot, which becomes the active one once the body succeeds (the caller
    then hands it back with ``_opened`` when it was not to be: ``activate`` False).

    Browser: the active dataset is freed first (one at a time), as ``replace``. Kernel: it stays live under its id
    (an open adds), unless ``replace`` (a reopen of the same dataset: Restore, Reopen after a restart), which frees it
    first and gives the new slot its id. A read that fails or is canceled leaves the dataset that was active active
    again (kernel, adding), or none (it was freed)."""
    prev = S.active
    add = S.multi and not replace
    if activate or not add:  # a background read leaves the active dataset's parsed table alone
        _release_table()
    key = None
    if not add and prev is not None:
        _close_store(S.datasets.pop(prev))
        key, prev = (prev if S.multi else None), None
    if not S.multi:
        for slot in S.datasets.values():
            _close_store(slot)
        S.datasets.clear()
    S.live, S.active = Live(), None
    _clear_caches()
    if not add:
        gc.collect()
    try:
        yield
    except BaseException:
        _close_store(S.live)  # the new slot, never registered
        _set_active(prev if prev in S.datasets else None)
        raise
    if key is None:
        S.seq += 1
        key = f"{S.tag}-{S.seq}"
    S.datasets[key] = S.live
    S.active = key


def _opened(prev: str | None, activate: bool) -> dict:
    """The summary of the dataset just read (it is the active one at this point). ``activate`` False in a kernel, the
    read having added a slot: the dataset that was active (``prev``, if still there) is active again, and the
    summary carries the new slot's ``bytes`` (what dataset.live lists). Nothing of the active dataset was touched but
    the module's per-dataset caches, which are derived and read again."""
    out = summary()
    if not activate and S.multi and S.active != prev:
        out["bytes"] = _slot_bytes(S.live)
        _set_active(prev if prev in S.datasets else None)
    return out


def _slot_bytes(slot: Live) -> int:
    """A live dataset's size in memory (a Zarr in view only: what loading reads)."""
    s = slot.session
    if s is None:
        return 0
    if slot.store is not None and s.bytes_to_load is not None:
        return int(s.bytes_to_load or 0)
    return _adata_bytes(s.adata)


def _drop(key: str) -> int:
    """Free live dataset ``key`` (the active one: then none is active). Returns its size."""
    slot = S.datasets.pop(key)
    n = _slot_bytes(slot)
    if key == S.active:
        _release_table()
        _set_active(None)
    _close_store(slot)
    slot.session = None
    return n


@method("dataset.live")
def dataset_live():
    """The datasets in memory and the active one: ``{active, datasets: [{id, name, bytes, lazy}]}``."""
    out = []
    for key, slot in S.datasets.items():
        if slot.session is None:
            continue
        lazy = slot.store is not None and slot.session.bytes_to_load is not None and not expression.pending(slot.session.adata)
        out.append({"id": key, "name": slot.name, "bytes": _slot_bytes(slot), "lazy": lazy})
    return {"active": S.active, "datasets": out}


@method("dataset.activate")
def dataset_activate(id: str, workflow: str | None = None):
    """Make live dataset ``id`` the active one (every method acts on it from now on); the one active so far stays in
    memory as it is. ``workflow``: the one chosen in the app (set if it differs from the dataset's session). Returns
    its summary. LookupError when ``id`` is not in memory (unloaded, or the kernel restarted)."""
    if id not in S.datasets:
        raise LookupError(f"{id} is not in memory")
    if id != S.active:
        _release_table()
        _set_active(id)
    s = S.session
    if workflow is not None and s is not None:
        _use_host_workflow(s, workflow)
    return summary()


@method("dataset.unload")
def dataset_unload(ids: list):
    """Free the live datasets ``ids`` (unknown ids are skipped; the active one: then none is active). Returns
    ``{unloaded: [id, ...], bytes}``: what was freed and their size."""
    gone, n = [], 0
    for key in ids:
        if key in S.datasets:
            n += _drop(key)
            gone.append(key)
    gc.collect()
    return {"unloaded": gone, "bytes": n}


@method("dataset.duplicate")
def dataset_duplicate(name: str, id: str | None = None, workflow: str | None = None):
    """Kernel only (several datasets in memory): a deep copy of live dataset ``id`` (None: the active one) as a new live
    dataset named ``name``: its AnnData with the History it carries (``uns``), the layer roles recorded with it, what
    the generated code reads and its barcode cap. ``workflow``: the app's (None: the source's). The active dataset stays
    active and untouched. Returns ``{id, name, bytes}``. A dataset in view only (its matrix not loaded): ValueError. The
    browser holds one dataset at a time: the app copies its browser copy instead (snapshot.save / snapshot.copy)."""
    if not S.multi:
        raise RuntimeError("Duplicate needs a Jupyter kernel · the browser holds one dataset at a time")
    key = id or S.active
    if key not in S.datasets:
        raise LookupError(f"{key} is not in memory")
    src = S.datasets[key]
    if src.session is None or src.session.adata is None:
        raise RuntimeError("No dataset is open")
    if src.store is not None:
        raise ValueError(_LOAD_FIRST)
    name = str(name or "").strip()
    if not name:
        raise ValueError("Name required")
    adata = src.session.adata.copy()  # deep: X, layers, obs, var, obsm, uns (the History) are the copy's own
    new = Live()
    new.name, new.source, new.max_barcodes, new.source_format = name, src.source, src.max_barcodes, src.source_format
    prev_live, prev_active = S.live, S.active
    S.live = new  # _new_session builds on the active slot: the copy's, for the moment
    try:
        _new_session(adata, workflow if workflow is not None else src.session.workflow)
    except BaseException:
        S.live, S.active = prev_live, prev_active
        raise
    S.seq += 1
    new_key = f"{S.tag}-{S.seq}"
    S.datasets[new_key] = new
    S.live, S.active = prev_live, prev_active
    return {"id": new_key, "name": name, "bytes": _slot_bytes(new)}


async def dispatch_to(name: str, params_json: str, out_path: str) -> int:
    """dispatch, with the reply written to ``out_path`` (UTF-8) instead of returned; returns its length.
    The host reads replies this way: Pyodide 314.0.7 copies a str, bytes or buffer that lies above 2 GB of the
    wasm heap into JS from the wrong place (the address is taken as a signed int), so a plain dispatch reply
    arrives as garbage once the heap passes 2 GB; files are copied correctly."""
    out = await dispatch(name, params_json)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(out)
    return len(out)


def _call(name: str, params_json: str):
    """Look up and call one handler: its result (a coroutine for an async handler)."""
    fn = HANDLERS.get(name)
    if fn is None:
        raise NotImplementedError(f"Unknown method {name!r}")
    params = json.loads(params_json) if params_json else {}
    return fn(**params)


def _ok(result) -> str:
    return json.dumps({"ok": True, "result": result}, default=_json_default)


def _fail(e: BaseException) -> str:
    if isinstance(e, KeyboardInterrupt):
        return json.dumps({"ok": False, "error": {"type": "Cancelled", "message": "Canceled"}})
    return json.dumps(
        {
            "ok": False,
            "error": {
                "type": type(e).__name__,
                "message": str(e) or type(e).__name__,
                "traceback": traceback.format_exc(),
            },
        }
    )


async def dispatch(name: str, params_json: str) -> str:
    """Run one method. Returns ``{"ok": true, "result": ...}`` or ``{"ok": false, "error": ...}``."""
    try:
        result = _call(name, params_json)
        if asyncio.iscoroutine(result):
            result = await result
        return _ok(result)
    except BaseException as e:  # noqa: BLE001 - every error goes back to the UI (KeyboardInterrupt: Cancelled)
        return _fail(e)


def dispatch_sync(name: str, params_json: str) -> str:
    """``dispatch`` for hosts without an event loop (a Jupyter kernel's comm handler): same reply body, all handlers
    are sync. A KeyboardInterrupt (the kernel's interrupt) becomes the ``Cancelled`` error."""
    try:
        result = _call(name, params_json)
        if asyncio.iscoroutine(result):
            result.close()
            raise RuntimeError(f"{name} is async: use dispatch")
        return _ok(result)
    except BaseException as e:  # noqa: BLE001
        return _fail(e)


def _json_default(x):
    import numpy as np

    if isinstance(x, np.generic):
        return x.item()
    if isinstance(x, np.ndarray):
        return x.tolist()
    if isinstance(x, (set, frozenset, tuple)):
        return list(x)
    return str(x)


# ---------------------------------------------------------------- env


def _single_threaded_mmread() -> None:
    """SciPy's Matrix Market reader and writer start threads by default (PARALLELISM 0 = all cores), which this
    Pyodide can't: wasm aborts ("unreachable", a fatal error that kills Python). One thread works. sclab dev39 sets
    it itself before reading an mtx folder; this also covers any other mmread/mmwrite."""
    try:
        import scipy.io._fast_matrix_market as fmm

        fmm.PARALLELISM = 1
    except (ImportError, AttributeError):
        pass


@method("env.info")
def env_info():
    """Versions, and the plugins loaded (``plugins``, see plugins.load: the host calls env.info once at boot, so a
    broken plugin's traceback goes to that call's output)."""
    import sclab

    from . import plugins

    _single_threaded_mmread()  # the host calls env.info once at boot

    try:
        import pyodide  # type: ignore

        pyo = pyodide.__version__
    except ImportError:
        pyo = None
    kernel = {}
    if S.environment == "kernel":
        from . import pkginstall

        kernel = {"custom_installs": pkginstall.custom_installs_allowed()}
    return {
        **kernel,
        "sclab": sclab.__version__,
        "python": sys.version.split()[0],
        "pyodide": pyo,
        "genes_split": _genes_split_ok(),
        "plugins": plugins.info(),
        # sclab dev76: the file types sclab and the plugins read (after plugins.info: plugins register on import)
        "readers": _readers(),
    }


# ---------------------------------------------------------------- dataset


def _obs_kind(s) -> tuple[str, dict]:
    import pandas as pd

    dt = s.dtype
    if isinstance(dt, pd.CategoricalDtype):
        return "categorical", {"n_categories": len(dt.categories)}
    if pd.api.types.is_bool_dtype(dt):
        return "bool", {}
    if pd.api.types.is_numeric_dtype(dt):
        return "numeric", {}
    return "text", {}


def summary(adata=None, name=None) -> dict:
    import scipy.sparse as sp
    from sclab.utils import layer_keys, x_name

    adata = S.adata if adata is None else adata
    if adata is None:
        raise RuntimeError("No dataset is open")
    obs = []
    for col in adata.obs.columns:
        kind, extra = _obs_kind(adata.obs[col])
        obs.append({"name": str(col), "kind": kind, "dtype": str(adata.obs[col].dtype), **extra})
    try:
        from sclab import read_step_history

        keys = ("step", "params", "status", "error", "time", "shape_before", "shape_after")
        # "slot": the workflow slot it ran from, present only when not the step's first slot (a Keep / Drop slot's
        # filter_rows always: the selection controls' Keep / Drop has none); "slot_label": that slot's label when it ran
        # (newer sclab)
        # "names": the embedding names as they read when the step ran (citations' note)
        recorded = read_step_history(adata)
        hist = [
            {
                **{k: e.get(k) for k in keys},
                **({"slot": e["slot"]} if e.get("slot") else {}),
                **({"slot_label": e["slot_label"]} if e.get("slot_label") else {}),
                **({"names": names} if names else {}),
            }
            for e, names in zip(recorded, citations.history_names(adata, recorded))
        ]
    except Exception as e:  # a malformed history must not block opening the dataset
        print(f"Could not read the step history: {type(e).__name__}: {e}", file=sys.stderr)
        hist = []
    X = adata.X
    out = {
        "name": name or S.name or "dataset",
        "n_obs": int(adata.n_obs),
        "n_vars": int(adata.n_vars),
        "x_dtype": str(getattr(X, "dtype", "none")),
        "x_sparse": bool(sp.issparse(X)),
        "obs": obs,
        "var_columns": [str(c) for c in adata.var.columns],
        # anndata >= 0.13 exposes X as layers[None]; layer_keys drops it
        "layers": _view_layers(adata),  # view only: also the layers Load adds (the file's X as "X_file")
        "x_name": x_name(adata),
        "obsm": [{"key": str(k), "width": int(v.shape[1]) if getattr(v, "ndim", 1) > 1 else 1} for k, v in adata.obsm.items()],
        "obsp": [str(k) for k in adata.obsp.keys()],
        "uns_keys": [str(k) for k in adata.uns.keys()],
        **_default_embedding(adata),
        "history": hist,
        "pc_subsets": pcs.subsets(adata, hist),
        "graph_rep": pcs.graph_rep(adata),
        "lazy": False,
        # the time fields' columns (uns[column] with t_range) and the gene subsets (true/false var columns)
        "times": periodic.time_records(adata, hist),
        "gene_tags": periodic.gene_tags(adata),
    }
    warns = expression.open_warnings(adata)
    if adata is S.adata and getattr(S.session, "_web_no_raw", False) and expression.note(adata) is None:
        if S.session.dataset.counts_layer not in layer_keys(adata):  # no roles set since, no counts layer chosen
            warns.append(expression.NO_RAW)
    if warns:
        out["open_warnings"] = warns
    if adata is S.adata:  # sclab dev76: the counts layer doesn't look like raw counts (counts_note), else None
        out["counts_warning"] = _counts_warning()
    if expr := expression.summary(adata):
        out["expression"] = expr
    if ex := citations.example(adata):
        out["example"] = ex  # an example dataset of the deploy (citations.EXAMPLE_KEY): the Example tag, its credit
    if scores := _gene_set_columns(adata):
        out["gene_set_columns"] = scores
    if S.multi and adata is S.adata:
        out["live_id"] = S.active  # the dataset's id among those in memory (dataset.live)
    store = _lazy_store() if adata is S.adata else None
    if expression.pending(adata):
        # view only until the layer roles name a matrix to analyze (the step Layer roles loads it): not a lazy Zarr
        # to load, for the app
        out["roles_pending"] = True
        if store is not None:
            out["x_dtype"], out["x_sparse"] = _store_x(store)
    elif store is not None:
        # X is not loaded: what the store holds (layer_keys lists the store's layers already); X: the matrix Load makes X
        x_dtype, x_sparse = _store_x(store, _view_name("X"))
        out.update(x_dtype=x_dtype, x_sparse=x_sparse, lazy=True, load_bytes=_load_bytes())
    return out


_DEFAULT_EMBEDDING_MAX = 256


def _default_embedding(adata) -> dict:
    """``{"default_embedding": key}``: the dataset info field (top-level ``uns``, CELLxGENE's) when it is a non-empty
    string of at most ``_DEFAULT_EMBEDDING_MAX`` characters (an obsm key; anything longer is not one); the app shows
    that obsm key first when it is an embedding of 2 or more components (plots.autoDataKey)."""
    try:
        v = adata.uns.get("default_embedding")
        if hasattr(v, "item") and getattr(v, "ndim", 1) == 0:  # a 0-d array (h5ad / zarr scalar)
            v = v.item()
        if isinstance(v, bytes):
            v = v.decode()
        ok = isinstance(v, str) and v.strip() and len(v) <= _DEFAULT_EMBEDDING_MAX
        return {"default_embedding": v} if ok else {}
    except Exception:  # noqa: BLE001 - a summary without it
        return {}


def _gene_set_columns(adata) -> dict:
    """Gene Set Scores' columns still in obs, ``{column: set, genome or extra id}``: sclab's map (JSON text) in
    ``uns["sclab"]["gene_set_scores"]``."""
    store = adata.uns.get("sclab")
    try:
        got = json.loads(store.get("gene_set_scores") or "{}") if hasattr(store, "get") else {}
        return {str(c): str(i) for c, i in got.items() if c in adata.obs.columns}
    except (AttributeError, TypeError, ValueError):
        return {}


def _cap_supported() -> bool:
    """read_adata(max_barcodes=...) works on wasm32 from the release that added the headless
    Session (dev22 had the parameter but failed on wasm32; the fix shipped with Session)."""
    import importlib.util

    return importlib.util.find_spec("sclab.session") is not None


def _matrix_info(name: str, node) -> dict | None:
    """nnz/dtype of an AnnData matrix element in an h5ad, from its headers only."""
    import h5py

    if isinstance(node, h5py.Dataset):
        shape = node.shape
        return {"name": name, "nnz": int(shape[0] * shape[1]) if len(shape) == 2 else 0, "dtype": str(node.dtype), "sparse": False}
    if isinstance(node, h5py.Group) and "data" in node:
        return {"name": name, "nnz": int(node["data"].shape[0]), "dtype": str(node["data"].dtype), "sparse": True}
    return None


def _h5ad_shape(node):
    """The shape of an h5ad's matrix element: a dataset's, a sparse group's (anndata < 0.7: ``h5sparse_shape``)."""
    import h5py

    if not isinstance(node, h5py.Group):
        return node.shape
    shape = node.attrs.get("shape")
    return node.attrs.get("h5sparse_shape") if shape is None else shape


@method("dataset.inspect")
def dataset_inspect(path: str, format: str | None = None):
    """Cheap facts for the size check: shape, non-zeros per matrix, format. Reads headers only. ``format``: "zarr" for
    a Zarr store whatever its name (the app found one at the address), else None (by the suffix)."""
    import os

    import h5py

    if _zarr_format(path, format):
        return _zarr_inspect(path)
    if os.path.isdir(path):
        return _mtx_inspect(path)
    size = os.path.getsize(path)
    hdf5_header.check_complete(path)
    info = {"format": "other", "format_label": "", "bytes": size, "n_obs": None, "n_vars": None,
            "matrices": [], "obsm": [], "can_cap_barcodes": False}
    if (found := plugin_reader(path)) is not None:  # sclab dev77: a plugin's type (a .loom is HDF5 too): read in full
        info.update(format="plugin", format_label=_plugin_format_label(*found))
        return info
    if not h5py.is_hdf5(path):
        info["format_label"] = path.rsplit(".", 1)[-1]
        return info
    with h5py.File(path, "r") as f:
        if (nnz := _tenx_h5_nnz(f)) is not None:  # 10x Genomics HDF5: Cell Ranger 3+ ("matrix") or legacy (a group per genome)
            from sclab.io import peek_shape

            shape = peek_shape(path)  # what read_adata reads: Gene Expression features, a legacy file's genomes side by side
            genomes = getattr(shape, "genomes", None) or []
            label = "10x Genomics .h5" + (f" · {len(genomes)} genomes · {', '.join(genomes)}" if len(genomes) > 1 else "")
            if shape is not None:
                n_obs, n_vars = int(shape[0]), int(shape[1])
            else:  # unreadable by sclab (read_adata says why): the file's own shape, Cell Ranger 3+ only
                n_vars, n_obs = (int(x) for x in f["matrix/shape"][()]) if "matrix" in f else (None, None)
            info.update(format="10x-h5", format_label=label, n_obs=n_obs, n_vars=n_vars,
                        matrices=[{"name": "X", "nnz": nnz[0], "dtype": nnz[1], "sparse": True}],
                        can_cap_barcodes=_cap_supported())
            if genomes:
                info["genomes"] = list(genomes)
            return info
        if "X" in f or "obs" in f:  # AnnData h5ad
            comp = None
            x = f.get("X")
            if x is not None:
                ds = x if isinstance(x, h5py.Dataset) else x.get("data")
                comp = getattr(ds, "compression", None)
                shape = _h5ad_shape(x)
                if shape is not None:
                    info["n_obs"], info["n_vars"] = int(shape[0]), int(shape[1])
                m = _matrix_info("X", x)
                if m:
                    info["matrices"].append(m)
            for k in f.get("layers", {}):
                m = _matrix_info(k, f["layers"][k])
                if m:
                    info["matrices"].append(m)
                    if info["n_obs"] is None:  # no X: the first layer gives the shape
                        node = f["layers"][k]
                        shape = _h5ad_shape(node)
                        if shape is not None:
                            info["n_obs"], info["n_vars"] = int(shape[0]), int(shape[1])
            obsm = f.get("obsm", {})
            # anndata < 0.7: one compound dataset, a field per entry
            info["obsm"] = list(obsm.dtype.names or ()) if isinstance(obsm, h5py.Dataset) else list(obsm.keys())
            if expr := expression.file_info(f):  # what X and the layers hold: the size check's Layer roles
                info["expression"] = expr
            info["format"] = "h5ad"
            info["format_label"] = "AnnData .h5ad" + (f", {comp}" if comp else "")
            return info
    info["format_label"] = "HDF5"
    return info


def _tenx_h5_nnz(f) -> tuple[int, str] | None:
    """(stored non-zeros, dtype) of an open 10x Genomics .h5 (Cell Ranger 3+: ``matrix``; legacy: a group per genome with
    barcodes, data and indptr, summed); None when the file isn't one."""
    import h5py

    if "matrix" in f:
        data = f["matrix"].get("data") if "shape" in f["matrix"] else None
        return None if data is None else (int(data.shape[0]), str(data.dtype))
    if not len(f) or "X" in f or "obs" in f:
        return None
    groups = [f[k] for k in f]
    if not all(isinstance(g, h5py.Group) and {"barcodes", "data", "indptr", "shape"} <= set(g) for g in groups):
        return None
    return sum(int(g["data"].shape[0]) for g in groups), str(groups[0]["data"].dtype)


def _mtx_header(path) -> tuple[int, int, int] | None:
    """A Matrix Market file's size line (rows, cols, non-zeros), read past its comments; None if unreadable."""
    import gzip

    try:
        with (gzip.open if str(path).endswith(".gz") else open)(path, "rt") as f:
            for line in f:
                if line.startswith("%") or not line.strip():
                    continue
                r, c, n = (int(x) for x in line.split()[:3])
                return r, c, n
    except (OSError, ValueError):
        return None
    return None


def _mtx_inspect(path: str) -> dict:
    """A folder for the size check: a 10x mtx folder (matrix, features or genes, barcodes; a common prefix such as
    GSM123_ allowed, sclab dev38), its shape from the headers, its non-zeros from the matrix's size line, and
    ``missing``: the file names it still lacks (sclab.io.mtx_missing), or ``problem`` (several datasets in one
    folder). Not an mtx folder: format "other"."""
    import os
    from pathlib import Path

    from sclab.io import mtx_missing, peek_shape

    files = [p for p in Path(path).iterdir() if p.is_file()]
    info = {"format": "other", "format_label": "Folder", "bytes": int(sum(p.stat().st_size for p in files)),
            "n_obs": None, "n_vars": None, "matrices": [], "obsm": [], "can_cap_barcodes": False}
    mtx = [p for p in files if p.name.lower().endswith((".mtx", ".mtx.gz"))]
    if not mtx:
        return info
    info.update(format="mtx", format_label="10x mtx folder")
    try:
        info["missing"] = list(mtx_missing(path))
    except ValueError as e:  # several prefixes: one dataset per folder
        info["missing"], info["problem"] = [], str(e).split(": ", 1)[-1]
        return info
    if info["missing"]:
        return info
    shape = peek_shape(path)
    if shape:
        info["n_obs"], info["n_vars"] = int(shape[0]), int(shape[1])
    head = _mtx_header(mtx[0])
    if head:
        info["matrices"] = [{"name": "X", "nnz": head[2], "dtype": "float32", "sparse": True}]
    return info


@method("dataset.open")
def dataset_open(
    path: str, name: str | None = None, max_barcodes: int | None = None, workflow: str | None = None, origin: dict | None = None,
    replace: bool = False, activate: bool = True, roles: dict | None = None, analyze=expression.AUTO, format: str | None = None,
):
    """Read a file the host already staged at ``path`` (the host handles URLs and uploads).
    ``workflow``: a built-in's key or TOML text: the one chosen in the app. The host always sends
    it: workflows live in the app, not in the data (sclab dev27+ stores none and ignores an old
    copy); None: Standard. ``origin``: a dataset moved here from the other backend as a temporary
    .h5ad (``{"source", "max_barcodes", "source_format"}``, ``dataset.origin`` there): what the generated code reads,
    the cap it was read with and its format stay the original's, not the temporary file's. In the browser it replaces the open
    dataset; in a kernel it is added to the datasets in memory and becomes the active one, unless ``replace`` (a
    reopen of the active dataset), see _reading. ``activate`` False (kernel): the new slot is added but the active
    dataset stays active (Undo of a Remove restores a row in the background); the summary then has its ``bytes``.
    ``roles`` ({matrix: "counts" | "lognorm" | "scaled" | "ignore"}) and ``analyze`` ("X", a layer, or None: view
    only): the size check's Layer roles (sclab_web.expression); not given, the recorded ones, else none (no X: view
    only). ``format``: "zarr" for a Zarr store whatever its name, as dataset.inspect."""
    cap = int(max_barcodes) if max_barcodes and _cap_supported() else None
    t0 = time.perf_counter()
    prev = S.active
    with _reading(replace, activate):
        S.name = name or path.rsplit("/", 1)[-1]
        # the generated code reads the file by its original name, not the staging path
        S.source, S.max_barcodes, S.source_format = S.name, cap, _zarr_format(path, format)
        if isinstance(origin, dict):
            S.source, S.max_barcodes = origin.get("source"), origin.get("max_barcodes")
            S.source_format = _zarr_format("", origin.get("source_format"))
        adata = _read_dataset(path, workflow, roles, analyze, cap, format=format)
    print(f"Read {S.name}: {adata.n_obs} x {adata.n_vars} in {time.perf_counter() - t0:.1f} s")
    return _opened(prev, activate)


@method("start_over.columns")
def start_over_columns(since: int = 0, open_obs: list | None = None):
    """Start over's Cell columns (sclab_web.start_over.columns): the obs columns added or changed since History entry
    ``since`` (the History the file carried when opened), each "yours" or "steps"; ``open_obs`` the obs columns at
    open, when the app knows them. ``{"columns": [{"name", "group"}]}``."""
    from sclab import read_step_history

    from . import start_over

    adata = _adata()
    try:
        from sclab import read_results

        records = read_results(adata)
    except Exception:  # noqa: BLE001 - an sclab without the registry: the History's params alone
        records = []
    cols = start_over.columns(adata.obs.columns, read_step_history(adata), records, int(since or 0), open_obs)
    return {"columns": cols}


@method("dataset.start_over")
def dataset_start_over(path: str, keep: list | None = None, max_barcodes: int | None = None, workflow: str | None = None,
                       roles: dict | None = None, analyze=expression.AUTO, format: str | None = None):
    """Start over (docs/contracts/start-over.md): read the open dataset's source again (staged at ``path``, the barcode
    cap and layer roles it was opened with, the app's ``workflow``) beside the open dataset, join the ``keep`` obs
    columns onto it by barcode (sclab_web.start_over.rejoin), add the History entry "Started over", and only then put
    it in the open dataset's place (its slot: a kernel's id stays). Anything failing or canceled before that leaves the
    open dataset exactly as it was. The name and what the generated code reads (and its format) stay the dataset's. ``format``: as
    dataset.open."""
    from . import start_over

    old = S.live
    if old.session is None:
        raise RuntimeError("No dataset is open")
    keep = [str(c) for c in (keep or [])]
    obs = old.session.adata.obs
    gone = [c for c in keep if c not in obs.columns]
    if gone:
        raise ValueError(f"No column {gone[0]!r}")
    kept = obs[keep].copy() if keep else None
    shape_before = tuple(int(x) for x in old.session.adata.shape)
    cap = int(max_barcodes) if max_barcodes and _cap_supported() else None
    new = Live()
    new.name, new.source, new.max_barcodes, new.source_format = old.name, old.source, cap, old.source_format
    t0 = time.perf_counter()
    S.live = new  # read into a slot of its own: the open dataset stays as it is until the end
    try:
        adata = _read_dataset(path, workflow, roles, analyze, cap, format=format)
        params = start_over.record(kept)
        start_over.save(params, kept)  # replayable after a restart of Python; can't write it: no start over
        back = start_over.rejoin(adata.obs, kept) if kept is not None else 0
        S.session.processor.append_to_step_history(start_over.STEP, params, "success", None, shape_before)
    except BaseException:
        _close_store(new)
        S.live = old
        _clear_caches()
        raise
    _close_store(old)
    old.session, old.store, old.max_barcodes = new.session, new.store, new.max_barcodes
    S.live = old
    _clear_caches()
    gc.collect()
    start_over.stash(params, kept)
    print(f"Started over from {S.name}: {adata.n_obs} x {adata.n_vars}, kept {len(keep)} columns"
          f"{f' ({back} cells back)' if back else ''} in {time.perf_counter() - t0:.1f} s")
    return summary()


@method("snapshot.write")
def snapshot_write(path: str):
    """Write the open dataset to ``path`` (uncompressed h5ad: fast to write and read back)."""
    _need_loaded()
    t0 = time.perf_counter()
    slash_keys.writable(S.adata).write_h5ad(path)
    return {"seconds": round(time.perf_counter() - t0, 2)}


@method("dataset.export_h5ad")
def dataset_export_h5ad(path: str):
    """Write the open dataset (every result included) to ``path`` (MEMFS) as .h5ad; the worker reads
    the bytes and frees the file. gzip-compressed (user decision 2026-12-05): about a third of the
    size, slower to write than the uncompressed snapshots."""
    _need_loaded()
    t0 = time.perf_counter()
    slash_keys.writable(S.adata).write_h5ad(path, compression="gzip")
    return {"seconds": round(time.perf_counter() - t0, 2)}


@method("dataset.export_zarr")
def dataset_export_zarr(path: str):
    """Write the open dataset to ``path`` (a MEMFS folder ending in .zarr) with sclab.io.write_web_zarr: zarr v3,
    consolidated metadata, sharded, X with a gene-major copy, so the store opens lazily over HTTP. Save to S3 then
    uploads the folder's files (the worker) and frees them.

    TODO(store): sclab 0.5.0.dev53 write_web_zarr accepts a zarr v3 Store (sets run one at a time, data objects
    <= ~64 MB set once, zarr.json set 1-5 times and read back by `get`). A streaming save would subclass the store:
    `set` hands `value.as_buffer_like()` to a JS function from the worker that signs and PUTs it (secrets stay in JS);
    zarr.json kept locally, served to `get`, uploaded last (root last); delete_dir/clear/list_prefix local no-ops,
    never touching the bucket. Open points before switching: `set` runs inside a synchronous Python call, so the PUT
    must be a synchronous XHR, which needs synchronous SigV4 signing (storage/sigv4.ts uses async Web Crypto); Cancel
    can then only interrupt Python (no cancel-upload while the worker is blocked; needs cross-origin isolation);
    Resume after a lost connection would rewrite the store (or skip keys already sent); and each shard crosses
    Python -> JS as a buffer (the 2 GB heap bug, see pyfiles.mjs). Until then the store is staged in MEMFS and the
    worker uploads its files (multipart, Cancel, Resume)."""
    from sclab.io import write_web_zarr

    _need_loaded()
    t0 = time.perf_counter()
    write_web_zarr(slash_keys.writable(S.adata), path)
    return {"seconds": round(time.perf_counter() - t0, 2)}


_COMPRESS_SLICE = 64 << 20


@method("snapshot.compress")
def snapshot_compress(src: str, dst: str):
    """Copy the .h5ad at ``src`` (a dataset's uncompressed browser copy, in MEMFS) to ``dst`` with every
    array gzip-compressed, as dataset.export_h5ad writes: the export of a dataset that is not the open
    one. Streamed with h5py, group by group and each array in slices of about 64 MB: the copy never
    loads as an AnnData, so the open dataset stays the only one in memory. Attributes keep their
    stored types (anndata's encoding-type, column-order, ...); scalars and empty arrays are copied as
    they are (HDF5 can't chunk them)."""
    import h5py

    t0 = time.perf_counter()

    def attrs(a, b):
        for k in a.attrs:
            b.attrs.create(k, a.attrs[k], dtype=a.attrs.get_id(k).dtype)

    def copy(ga, gb):
        attrs(ga, gb)
        for key in ga:
            node = ga.get(key)
            if isinstance(node, h5py.Group):
                copy(node, gb.create_group(key))
            elif node.shape == () or node.size == 0:
                ga.copy(node, gb, name=key)
            else:
                d = gb.create_dataset(key, shape=node.shape, dtype=node.dtype, chunks=True, compression="gzip")
                attrs(node, d)
                row = max(1, node.dtype.itemsize * (node.size // node.shape[0]))
                n = max(1, _COMPRESS_SLICE // row)
                for i in range(0, node.shape[0], n):
                    d[i : i + n] = node[i : i + n]

    with h5py.File(src, "r") as a, h5py.File(dst, "w") as b:
        copy(a, b)
    return {"seconds": round(time.perf_counter() - t0, 2)}


_KEEP = object()


@method("snapshot.read")
def snapshot_read(path: str, workflow: str | None = None, name: str | None = None, source=_KEEP, max_barcodes=_KEEP,
                  source_format=_KEEP):
    """Replace the open dataset with the snapshot at ``path``. ``workflow``: the one chosen in the app
    (see dataset.open), not the one the snapshot stored. A restore point keeps the name, source, its format and
    barcode cap; a dataset's browser copy (the switcher) gives its own ``name``, ``source`` (what the
    generated code reads; None for a merge), ``source_format`` ("zarr" for a Zarr store, else None; a ``source`` sent
    without it: None) and ``max_barcodes``."""
    from anndata import read_h5ad

    old = (S.name, S.source, S.max_barcodes, S.source_format)
    with _reading(replace=True):
        S.name, S.source, S.max_barcodes, S.source_format = old
        if name:
            S.name = name
        if source is not _KEEP:
            S.source = source
            S.source_format = None if source_format is _KEEP else _zarr_format("", source_format)
        elif source_format is not _KEEP:
            S.source_format = _zarr_format("", source_format)
        if max_barcodes is not _KEEP:
            S.max_barcodes = max_barcodes
        # the history travels in uns["sclab"], so the session resumes it; the roles too (none and no X: view only)
        _read_dataset(path, workflow, read=read_h5ad)
    return summary()


@method("dataset.close")
def dataset_close():
    """Free the open (active) dataset and any merge inputs (Close): none is active. In a kernel the other live
    datasets stay."""
    _release_table()
    if S.active is not None:
        _drop(S.active)
    _set_active(None)
    if not S.multi:
        for slot in S.datasets.values():
            _close_store(slot)
        S.datasets.clear()
    _MERGE.clear()
    viewer_temp.clear()
    gc.collect()
    return {}


@method("dataset.origin")
def dataset_origin():
    """The open dataset's name, what the generated code reads (``source``; None for a merge), the barcode cap it
    was read with and the source's format (``source_format``: "zarr" or None): carried along when the dataset moves to
    the other backend (``dataset.open``'s ``origin``)."""
    if S.adata is None:
        raise RuntimeError("No dataset is open")
    return {"name": S.name, "source": S.source, "max_barcodes": S.max_barcodes, "source_format": S.source_format}


@method("dataset.rename")
def dataset_rename(name: str):
    """The open dataset's name (summaries, the export file name); the source the code reads stays."""
    name = str(name or "").strip()
    if not name:
        raise ValueError("Name required")
    S.name = name
    return summary()


@method("dataset.summary")
def dataset_summary():
    return summary()


# ---------------------------------------------------------------- Zarr: view only, then load
# A .zarr (a local folder the host mounted read-only, or an http(s) URL) opens lazily on sclab's lazy
# Session (dev31): sclab.io.read_adata(path, lazy=True) reads everything but X and the layers, which
# stay in the store until Session.load_x reads them in place (dataset.load), with progress in bytes,
# cancellable from the progress callback (KeyboardInterrupt) and callable again after a cancel. Until
# then sclab gives the steps that read X the reason "Load the data into memory first"; the others run
# (the app still asks to load before any step: a design decision pending). A gene's values come from
# the store's gene-major copies (sclab.io.gene_values, sclab.tools.group_summary).

# sclab's reason for a step (or a read) that needs X loaded (sclab._io.LOAD_FIRST)
_LOAD_FIRST = "Load the data into memory first"
_SPARSE = ("csr_matrix", "csc_matrix")
_NO_X = "No expression matrix · the file has no X and no layers"


def _is_zarr(path) -> bool:
    return str(path).rstrip("/").lower().endswith(".zarr")


def _zarr_format(path, format: str | None) -> str | None:
    """"zarr" when ``path`` is a Zarr store: ``format`` says so (the app found one at an address whatever its name) or
    its name ends in .zarr; else None (sclab reads it by its suffix). Any other ``format`` is refused, as sclab does."""
    if format not in (None, "zarr"):
        raise ValueError(f"format must be None or 'zarr', not {format!r}")
    return "zarr" if format == "zarr" or _is_zarr(path) else None


def _format_kw(fmt: str | None) -> dict:
    """read_adata's ``format=`` (sclab dev103) for a Zarr store, whatever its name; none for the rest (by the suffix)."""
    return {"format": fmt} if fmt else {}


def _lazy_store():
    """The open store of a dataset opened lazily and not loaded yet (see dataset.view), else None."""
    s = S.session
    if s is None or S.store is None or s.bytes_to_load is None:
        return None
    return S.store


def _no_matrix(group) -> str | None:
    """Why an open store (a .zarr's root group, an .h5ad's h5py File) has no expression matrix, no X and no layers, as
    sclab says it (peek_sclab's ``x["reason"]``, sclab dev102): "No expression matrix · preview written without one
    (write_web_zarr x='none')" or "No expression matrix · the file has no X and no layers", passed on unchanged. None
    when it has one (nothing more read). The refusal of a whole open, a Load and a gene's values."""
    if _x_and_layers(group):
        return None
    from sclab.io import peek_sclab

    return peek_sclab(group)["x"]["reason"]  # the open group, left open (sclab dev102)


def _check_h5ad_matrix(path: str) -> None:
    """:func:`_no_matrix`'s refusal for an .h5ad about to be read whole (ValueError). In sclab's words, said here:
    its peek_sclab can't read anndata < 0.7's compound obs."""
    import h5py

    with h5py.File(path, "r") as f:
        if not _x_and_layers(f):
            raise ValueError(_NO_X)


def _lazy_no_matrix() -> str | None:
    """:func:`_no_matrix` of the open dataset's store (S.store), asked once per session (a URL: no requests for each
    gene refused)."""
    s = S.session
    if not hasattr(s, "_web_no_matrix"):
        s._web_no_matrix = _no_matrix(S.store)
    return s._web_no_matrix


def _store_layers(group) -> list:
    return list(group["layers"]) if "layers" in group else []


def _gene_columns(group) -> bool:
    """Whether a gene's values in X read from the store without loading: write_web_zarr's gene-major copy ``X/csc``,
    or an X that is itself column-major (sclab dev101's ``x="csc"`` preview, flagged ``{"sclab": {"preview": true,
    "x": "csc"}}`` in the root attributes; any csc_matrix X reads the same way, as sclab's gene_values). The same
    test as peek_sclab's ``x["gene_major"]`` (sclab dev102), from X's metadata alone: a whole peek_sclab would also
    read the store's History, lineage and dataset info (requests, for a URL) on every inspect."""
    if "X/csc" in group:
        return True
    x = group["X"] if "X" in group else None
    enc = x.attrs.get("encoding-type") if x is not None else None
    return (enc.decode() if isinstance(enc, bytes) else enc) == "csc_matrix"


def _view_name(layer: str) -> str:
    """While view only: the store's matrix ("X" or a layer) that ``layer`` names once loaded, as Load applies the open's
    layer roles (expression.view_names: "X" is the analyzed matrix, the file's X "X_file"); else ``layer``."""
    return (getattr(S.session, "_web_view", None) or {}).get(layer, layer)


def _view_layers(adata) -> list:
    """The layers by their names once loaded: the store's, and those Load adds (the file's X as "X_file")."""
    from sclab.utils import layer_keys

    keys = layer_keys(adata)
    if adata is S.adata and _lazy_store() is not None:
        keys += [k for k in (getattr(S.session, "_web_view", None) or {}) if k != "X" and k not in keys]
    return keys


def _x_and_layers(group) -> dict:
    """{"X": X, "layers/<name>": layer}: the elements of a store that load_x reads."""
    out = {"X": group["X"]} if "X" in group else {}
    if "layers" in group:
        out.update({f"layers/{k}": group["layers"][k] for k in group["layers"]})
    return out


def _arrays_of(elem) -> list:
    """The arrays an element's values live in: a sparse matrix's three, or itself."""
    enc = elem.attrs.get("encoding-type")
    if enc in _SPARSE:
        return [elem[k] for k in ("data", "indices", "indptr")]
    return [elem] if enc == "array" else []


def _upcast_bytes(group) -> int:
    """What sclab's int32 upcast of sparse indices adds in memory (dev31: write_web_zarr keeps them
    uint16/uint32, read_adata and load_x cast them to int32, int64 when needed). Mirrors what sclab's
    bytes_to_load counts, for stores not opened yet (no public sclab helper for a bare store)."""
    import numpy as np

    extra = 0
    for elem in _x_and_layers(group).values():
        if elem.attrs.get("encoding-type") not in _SPARSE:
            continue
        nnz = int(elem["data"].shape[0])
        big = max(nnz, *(int(n) for n in elem.attrs["shape"])) > np.iinfo(np.int32).max
        for k in ("indices", "indptr"):
            a = elem[k]
            if np.dtype(a.dtype) not in (np.int32, np.int64):
                extra += max(0, (8 if big else 4) - np.dtype(a.dtype).itemsize) * int(a.shape[0])
    return extra


def _store_load_bytes(group) -> int:
    """What X and the layers take loaded, before a Session is open: their decoded size plus the index
    upcast (as sclab's Session.bytes_to_load)."""
    return int(sum(a.nbytes for e in _x_and_layers(group).values() for a in _arrays_of(e))) + _upcast_bytes(group)


def _load_bytes() -> int:
    """dataset.load's total: the open session's bytes_to_load (memory, index upcast included)."""
    return int(S.session.bytes_to_load or 0)


def _store_x(group, name: str = "X") -> tuple[str, bool]:
    """X's dtype and sparseness in the store (``name``: a layer's)."""
    import numpy as np

    x = group["X"] if name == "X" and "X" in group else group["layers"][name] if name in _store_layers(group) else None
    if x is None:
        return "float32", False
    sparse = x.attrs.get("encoding-type") in _SPARSE
    return str(np.dtype((x["data"] if sparse else x).dtype)), sparse


def _zarr_inspect(path: str) -> dict:
    """dataset.inspect of a .zarr: shape, non-zeros and what dataset.load would take, from the store's
    metadata (sclab.io.open_zarr: one request with consolidated metadata). ``bytes``: what the folder
    takes on disk (0 for a URL: unknown without listing)."""
    import os

    import numpy as np
    from sclab.io import open_zarr

    group = open_zarr(path)
    size = 0
    if not str(path).startswith(("http://", "https://")):
        for root, _dirs, files in os.walk(path):
            size += sum(os.path.getsize(os.path.join(root, f)) for f in files)
    matrices, n_obs, n_vars = [], None, None
    for name, elem in _x_and_layers(group).items():
        arrs = _arrays_of(elem)
        if not arrs:
            continue
        sparse = len(arrs) == 3
        shape = tuple(elem.attrs["shape"]) if sparse else tuple(elem.shape)
        if name == "X" or n_obs is None:  # no X: the first layer gives the shape
            n_obs, n_vars = int(shape[0]), int(shape[1])
        nnz = int(arrs[0].shape[0]) if sparse else int(np.prod(shape))
        matrices.append({"name": name.split("/", 1)[-1], "nnz": nnz, "dtype": str(arrs[0].dtype), "sparse": sparse})
    if n_obs is None:  # no X and no layers (sclab dev101's x="none" preview): the shape of obs and var
        from sclab.io import peek_sclab

        try:
            shape = peek_sclab(group)["shape"]  # the open group, not opened again (sclab dev102)
        except Exception as e:  # noqa: BLE001 - the shape stays unknown
            print(f"inspect: {type(e).__name__}: {e}", file=sys.stderr)
            shape = None
        if shape is not None:
            n_obs, n_vars = int(shape[0]), int(shape[1])
    fmt = getattr(getattr(group, "metadata", None), "zarr_format", None)
    # what X and the layers hold (a local store: a URL would take a request per sampled block)
    local = not str(path).startswith(("http://", "https://"))
    expr = expression.file_info(group) if local else None
    return {**({"expression": expr} if expr else {}), "format": "zarr", "format_label": f"Zarr store (v{fmt})" if fmt else "Zarr store", "bytes": size,
            "n_obs": n_obs, "n_vars": n_vars, "matrices": matrices,
            "obsm": sorted(group["obsm"].keys()) if "obsm" in group else [],
            "can_cap_barcodes": False, "load_bytes": _store_load_bytes(group), "gene_columns": _gene_columns(group)}


def _load_progress(label: str, load_bytes: int):
    """Session.load_x's progress callback: reports to the host hook at most every 0.1 s (and at the
    end), in the bytes of ``load_bytes`` (the memory size the app names; sclab's total is the decoded bytes
    read, which can be smaller, so done is scaled). Cancel's interrupt landing inside the call into JS surfaces as a ConversionError (the
    KeyboardInterrupt is consumed there): raised as the KeyboardInterrupt it was, which cancels."""
    last = [0.0]

    def progress(done: int, total: int):
        now = time.perf_counter()
        if S.progress is None or (now - last[0] < 0.1 and done < total):
            return
        last[0] = now
        shown = int(done * load_bytes / total) if total else load_bytes
        try:
            S.progress(label, shown, load_bytes)
        except Exception as e:  # noqa: BLE001 - progress is cosmetic
            if type(e).__name__ == "ConversionError":
                raise KeyboardInterrupt from e
            print(f"progress hook: {type(e).__name__}: {e}", file=sys.stderr)

    return progress


def _need_loaded():
    if S.adata is None:
        raise RuntimeError("No dataset is open")
    if expression.pending(S.adata):
        raise RuntimeError(expression.SET_ROLES_FIRST)
    if _lazy_store() is not None:
        raise RuntimeError(_LOAD_FIRST)


@method("dataset.view")
def dataset_view(path: str, name: str | None = None, workflow: str | None = None, replace: bool = False, activate: bool = True,
                 roles: dict | None = None, analyze=expression.AUTO, format: str | None = None, dense_genes: bool = False):
    """Open a Zarr store lazily (see above) at ``path``: a local folder or an http(s) URL, whatever its name (read with
    sclab's ``format="zarr"``, dev103; ``format``: None or "zarr", both read it as one). View only
    until dataset.load. ``workflow``, ``replace``, ``activate``: as dataset.open; ``roles``, ``analyze``: as
    dataset.open, applied by dataset.load (unless it gets its own). No matrix to analyze (no X, nothing chosen or
    recorded): view only until the step Layer roles names one. ``dense_genes`` (the viewer): while view only, a gene is
    also read from a dense matrix, by column."""
    from sclab.io import open_zarr, read_adata

    t0 = time.perf_counter()
    prev = S.active
    with _reading(replace, activate):
        S.name = name or str(path).rstrip("/").rsplit("/", 1)[-1]
        S.source, S.max_barcodes, S.source_format = S.name, None, "zarr"
        _zarr_format(path, format)  # refuses another format
        # a large store: signed once loaded
        adata = slash_keys.restore(read_adata(path, lazy=True, sign=lineage.sign_lazy(path), format="zarr"))
        S.store = open_zarr(path)  # for gene_values and the summary (read_adata keeps its own)
        local = not str(path).startswith(("http://", "https://"))  # a URL: a request per sampled block
        plan = expression.plan("X" in S.store, expression.note(adata), roles, analyze,
                               facts=(lambda: expression.file_info(S.store, full=False)) if local else None)
        if plan["analyze"] is None:
            choice = {"roles": plan["roles"], "analyze": None} if plan["explicit"] else None
            expression.write_pending(adata, plan["roles"], warn=plan["warn"], open_choice=choice)
        _new_session(adata, workflow, lazy=True)
        S.session._web_roles = plan  # for dataset.load
        # the names as Load gives them (X: the analyzed matrix), for the reads while view only
        S.session._web_view = expression.view_names(plan, "X" in S.store, _store_layers(S.store))
        S.session._web_dense_genes = bool(dense_genes)
    print(f"Opened {S.name} lazily: {adata.n_obs} x {adata.n_vars} in {time.perf_counter() - t0:.1f} s")
    return _opened(prev, activate)


@method("dataset.load")
def dataset_load(workflow: str | None = None, roles: dict | None = None, analyze=expression.AUTO):
    """Load X and the layers of the lazily opened store in place (Session.load_x): progress "Loading
    dataset" in bytes (``load_bytes`` of the summary). Cancel (KeyboardInterrupt) leaves it view only, as
    it was, and Load can run again; a Cancel that lands after the read leaves it loaded. ``workflow``:
    the one chosen in the app (set if it differs from the session's); None: the session's. ``roles``, ``analyze``:
    the layer roles (as dataset.open); not given, dataset.view's. No matrix to analyze: nothing is loaded, the
    summary says "Set layer roles first" (the step Layer roles loads)."""
    if _lazy_store() is None:
        return summary()
    from sclab.io import load_x

    s = S.session
    if roles is not None or analyze is not expression.AUTO:
        plan = expression.plan("X" in S.store, None, roles, analyze)
    else:
        plan = getattr(s, "_web_roles", None) or expression.plan("X" in S.store, expression.note(s.adata))
    if why := _lazy_no_matrix():
        raise ValueError(why)
    if plan["analyze"] is None:
        if not expression.pending(s.adata):
            expression.write_pending(s.adata, plan["roles"], warn=True)
        return summary()
    t0 = time.perf_counter()
    total = _load_bytes()
    try:
        load_x(s.adata, _load_progress("Loading dataset", total))
        _loaded(s, plan)
    except KeyboardInterrupt:
        if s.bytes_to_load is not None:
            raise
        _loaded(s, plan)  # as load_x ends (idempotent)
    S.store = None
    if workflow is not None:
        _use_host_workflow(s, workflow)
    a = s.adata
    print(f"Loaded {S.name}: {a.n_obs} x {a.n_vars}, {total / 1e6:.0f} MB in {time.perf_counter() - t0:.1f} s")
    return summary()


def _loaded(s, plan: dict) -> None:
    """The end of Session.load_x on a store just read: the layer roles (given ones applied, else the recorded ones),
    then the counts layer: the roles' (None: no raw counts), else sclab's."""
    if getattr(s, "_web_loaded", False):
        return
    slash_keys.restore(s.adata)  # the layers' names, now they are there
    if plan["explicit"]:
        choice = {"roles": dict(plan["roles"]), "analyze": plan["analyze"]}
        n = expression.apply_roles(s.adata, plan["roles"], plan["analyze"])
        choice.update({k: n[k] for k in ("x_file", "counts_layer", "counts_from_x")})
        if n.get("raw_layer"):
            choice["raw_layer"] = n["raw_layer"]
        n["open"] = choice
        expression.write_note(s.adata, n)
    else:
        expression.relink(s.adata)
    expression.check_x(s.adata, False)
    layer = expression.session_counts(s.adata)
    if layer is not expression.DEFAULT and layer != s.dataset.counts_layer:
        s.dataset.set_counts_layer(layer)
    with _sclab_counts_warnings() as no_raw:
        s.dataset.load_adata(s.adata, copy=False)
    s._web_no_raw = bool(no_raw)
    s._web_loaded = True


def _gene_index(adata, gene: str) -> int:
    """The column of ``gene`` in ``adata`` (a duplicated name: the first); LookupError if missing."""
    import numpy as np

    if gene not in adata.var_names:
        raise LookupError(f"gene '{gene}' missing")
    loc = adata.var_names.get_loc(gene)
    if isinstance(loc, slice):
        return int(loc.start or 0)
    if isinstance(loc, (int, np.integer)):
        return int(loc)
    return int(np.flatnonzero(loc)[0])


def _lazy_gene(adata, gene: str, layer: str | None) -> tuple[str, Any]:
    """(layer, values) of a gene while view only: sclab.io.gene_values from the store's gene-major
    copy of X or the layer (``layer`` None: the default layer, else X if the store has no copy of it)."""
    import numpy as np
    from sclab.io import gene_values

    if why := _lazy_no_matrix():  # nothing holds the values (an x="none" preview): no roles would help
        raise LookupError(why)
    # view only for want of layer roles: only a layer asked for by name that the store holds by gene is read (each
    # layer by its own layout); an .h5ad has no gene-major copies
    pending = expression.pending(adata)
    if pending and (layer in (None, "X") or not _by_gene(layer)):
        raise LookupError(expression.SET_ROLES_FIRST)
    j = _gene_index(adata, gene)  # by position: var_names may be a promoted column, not the store's index
    lay = layer or _gene_layer(adata)
    for cand in (lay, "X") if layer is None and lay != "X" else (lay,):
        src = _view_name(cand)
        try:
            v = gene_values(S.store, j, None if src == "X" else src)
        except KeyError:  # no gene-major copy of it in the store
            v = _own_gene(src, j)
            if v is None:
                continue
        return cand, np.ascontiguousarray(v, dtype=np.float32)
    raise LookupError(f"{_LOAD_FIRST} · {lay} can't be read in view only")


def _csc_layer(layer: str) -> bool:
    """Whether the Zarr store's ``layers/<layer>`` is itself column-major (anndata's write of a csc_matrix layer, which
    sclab's gene_values doesn't look at: it reads ``layers/<layer>/csc``)."""
    import zarr

    g = S.store
    if not isinstance(g, zarr.Group) or "layers" not in g or layer not in g["layers"]:
        return False
    enc = g["layers"][layer].attrs.get("encoding-type")
    return (enc.decode() if isinstance(enc, bytes) else enc) == "csc_matrix"


# what one gene of a dense matrix may fetch, decoded: its column of chunks
_DENSE_GENE_MAX_BYTES = 256_000_000


def _dense(src: str):
    """The Zarr store's dense matrix ``src`` ("X" or a layer) when a gene of it may be read by column (the viewer:
    dataset.view's ``dense_genes``) and that fetches at most ``_DENSE_GENE_MAX_BYTES``; else None."""
    import zarr

    g = S.store
    if not getattr(S.session, "_web_dense_genes", False) or not isinstance(g, zarr.Group):
        return None
    if src == "X":
        m = g["X"] if "X" in g else None
    else:
        m = g["layers"][src] if "layers" in g and src in g["layers"] else None
    if not isinstance(m, zarr.Array) or m.ndim != 2:
        return None
    return m if m.shape[0] * m.chunks[1] * m.dtype.itemsize <= _DENSE_GENE_MAX_BYTES else None


def _own_gene(src: str, j: int):
    """Column ``j`` of a matrix sclab's gene_values doesn't read: a layer stored as a csc_matrix itself, or a dense
    matrix (``_dense``); else None."""
    import numpy as np

    if src != "X" and _csc_layer(src):
        from anndata.io import sparse_dataset

        return sparse_dataset(S.store["layers"][src])[:, j : j + 1].toarray().ravel()
    m = _dense(src)
    return None if m is None else np.asarray(m[:, j])


def _sclab_reads(src: str) -> bool:
    """Whether sclab's own view-only gene reads take the matrix ``src``: a gene-major copy (X's, or X itself)."""
    return _gene_columns(S.store) if src == "X" else f"layers/{src}/csc" in S.store


def _by_gene(layer: str) -> bool:
    """Whether a gene of this matrix ("X" or a layer) reads from the Zarr store without loading it."""
    import zarr

    if not isinstance(S.store, zarr.Group):
        return False
    src = _view_name(layer)
    return _sclab_reads(src) or (src != "X" and _csc_layer(src)) or _dense(src) is not None


# ---------------------------------------------------------------- steps
# The protocol names steps by their schema ``name`` ("qc"); Session resolves names (e486b65+).
# panel_state on a step that's unavailable here raises RuntimeError: check steps()["unavailable"].


def _session():
    if S.session is None:
        raise RuntimeError("No dataset is open")
    return S.session


def _features() -> dict[str, dict]:
    """sclab's optional features by name (``sclab.features()``: pip names, steps, ...)."""
    from sclab import features

    return {f["name"]: f for f in features()}


def _install_for(needs: list | None) -> dict | None:
    """The on-demand feature that makes an unavailable step (or the selected option) available: from sclab's
    ``needs`` (pip names: steps()' and panel_state()'s, for the option selected). Only features this build bundles
    count, so impossible ones (R) never get an offer."""
    if not needs:
        return None
    features = _features()
    for feature, info in S.installable.items():
        f = features.get(feature)
        pips = f["pip"] if f else (feature,)
        hit = any(p in needs for p in pips)
        if hit and not _feature_installed(feature):
            return {"feature": feature, "label": feature, "bytes": int(info.get("bytes", 0))}
    return None


def _bundled_feature(needs: list) -> str | None:
    """The bundled on-demand feature that provides ``needs`` (pip names), installed or not; None if this build
    can't install them (R, packages not built for Pyodide)."""
    features = _features()
    for feature in S.installable:
        f = features.get(feature)
        if any(p in needs for p in (f["pip"] if f else (feature,))):
            return feature
    return None


_NOT_INSTALLED = "not installed"
_KERNEL = "needs a Jupyter kernel"
_NOT_IN_KERNEL = "not installed in the kernel"


def _in_kernel() -> bool:
    return S.environment == "kernel"


# the Python packages that bridge to R (sclab's features "R" and "scDblFinder"; pkginstall.NOT_FROM_APP): an option or
# a feature that needs them runs in R
_R_BRIDGE = frozenset({"rpy2", "anndata2ri"})
_R_PRESENT: bool | None = None


def _needs_r(needs) -> bool:
    return bool(_R_BRIDGE.intersection(needs or ()))


def _r_present() -> bool:
    """Whether R options are worth showing: the user can act on them only in a Jupyter kernel whose machine has R
    (``R_HOME`` set, or ``R`` on the PATH) or whose Python has rpy2 already. Never in the browser (Pyodide has no R).
    Checked once per process (no R is started)."""
    global _R_PRESENT
    if not _in_kernel():
        return False
    if _R_PRESENT is None:
        import importlib.util
        import os
        import shutil

        _R_PRESENT = bool(os.environ.get("R_HOME") or shutil.which("R") or importlib.util.find_spec("rpy2"))
    return _R_PRESENT


# ---- R methods (sclab dev76 ``sclab.settings.use_r``, off by default; SCLAB_USE_R=1 turns it on at import). Off,
# nothing starts R, R options are not listed (sclab) and a panel or a replay asking for R gets sclab's R_OFF reason,
# which names notebook code: the app says it in its words (docs/contracts/sclab-dev76-ui.md §1). The app keeps the
# choice per server address and sets it on connect (settings.r).

# sclab's reason (sclab._settings.R_OFF), matched as text: an older sclab has no such module
SCLAB_R_OFF = "Uses R: set sclab.settings.use_r = True (or SCLAB_USE_R=1)"
# the app's reason where R can be turned on (a kernel with R): the UI links "Settings › Backend"
R_OFF = "Uses R · turn on R methods in Settings › Backend"
# where it can't (the browser, a kernel without R)
R_NONE = "Uses R · needs a Jupyter kernel with R"


class UsesR(ValueError):
    """A replay stopped at an entry recorded with an R backend while R is off (sclab's R_OFF): ``message`` the app's
    reason (R_OFF where settings.r can turn R on, else R_NONE). The app offers "Turn on R methods" and continues."""


def _r_reason() -> str:
    return R_OFF if _r_present() else R_NONE


def _r_text(text):
    """``text`` with sclab's R_OFF reason in the app's words (unchanged when it has none)."""
    if isinstance(text, str) and SCLAB_R_OFF in text:
        return text.replace(SCLAB_R_OFF, _r_reason())
    return text


def _use_r() -> bool:
    try:
        from sclab import settings
    except ImportError:  # an sclab before dev76: R as it was
        return _r_present()
    return bool(settings.use_r)


@method("settings.r")
def settings_r(use_r: bool | None = None):
    """R methods: ``{"use_r", "available"}``; ``available``: whether this Python can have them (_r_present: a Jupyter
    kernel whose machine has R; never the browser). ``use_r`` given: sets ``sclab.settings.use_r`` for this process and
    re-reads it in every open dataset's steps (Session.refresh: data and History kept). Turning it on where R isn't
    available raises ValueError (R_NONE); turning it off always works."""
    if use_r is not None:
        use_r = bool(use_r)
        if use_r and not _r_present():
            raise ValueError(R_NONE)
        from sclab import settings

        if settings.use_r != use_r:
            settings.use_r = use_r
            for slot in list(S.datasets.values()) or [S.live]:
                if slot.session is not None:
                    slot.session.refresh()
    return {"use_r": _use_r(), "available": _r_present()}


def _label_options(state: dict) -> None:
    """Choices whose options need packages (sclab's ``option_needs``, dev40: every option listed, [] = nothing to
    install): "scrublet · not installed" when the bundle can install it, "doubletdetection · needs a Jupyter kernel"
    when it can't; in a kernel "scrublet · not installed in the kernel". A selected option the app can't install is why
    Run is disabled ("<option> · needs a Jupyter kernel"); a selected installable one (the bundle's, or in a kernel
    one the app installs with the environment's manager: pkginstall.offerable) is Install and run (``install``).
    Options that run in R (their needs name rpy2) are left out where R can't be had (_r_present: the browser, a
    kernel without R), unless selected; a choice left with one option that way (scDblFinder's Backend: Python) is
    hidden, as there is nothing to choose."""
    kernel_only = False
    r_ok = _r_present() and _use_r()  # sclab dev76 lists R options only with use_r on
    for p in (state.get("params") or {}).values():
        needs_by = p.get("option_needs")
        if not isinstance(needs_by, dict) or not p.get("options"):
            continue
        labels = {}
        opts = []
        dropped = False
        for o in p["options"]:
            label, value = (o[0], o[1]) if isinstance(o, (list, tuple)) else (str(o), o)
            needs = needs_by.get(value) if isinstance(value, str) else None
            if needs and not r_ok and _needs_r(needs) and value != p.get("value"):
                dropped = True
                continue
            if needs:
                label = f"{label} · {_NOT_IN_KERNEL if _in_kernel() else _NOT_INSTALLED if _bundled_feature(needs) else _KERNEL}"
            labels[value if isinstance(value, str) else None] = label
            opts.append([label, value])
        p["options"] = opts
        if dropped and len(opts) == 1:
            p["visible"] = False
        value = p.get("value")
        shown = p.get("visible", True) is not False  # a hidden param (scDblFinder's backend) blocks nothing
        # the first such param says why (the flavor, not scDblFinder's backend after it)
        if not kernel_only and shown and isinstance(value, str) and needs_by.get(value) and not _bundled_feature(needs_by[value]):
            kernel_only = True
            state["install"] = None
            state["unavailable"] = labels.get(value, f"{value} · {_NOT_IN_KERNEL if _in_kernel() else _KERNEL}")
            state["reason"] = state["unavailable"]


def _feature_installed(feature: str) -> bool:
    """Whether the feature's modules are all there (sclab's optional_dependencies: find_spec, nothing imported); a
    name sclab doesn't know: that module."""
    import importlib.util

    from sclab import optional_dependencies

    rows = optional_dependencies(print_table=False)
    hit = rows.loc[rows["feature"] == feature, "available"]
    return bool(hit.iloc[0]) if len(hit) else importlib.util.find_spec(feature) is not None


def _hidden_steps() -> set[str]:
    """The steps sclab's catalog marks ``hidden`` (Split genomes): registered, so they run and replay from History, but
    not in the step list, the workflow editor or the app's catalog."""
    from sclab.methods import list_steps

    return {s["name"] for s in list_steps() if s["hidden"]}


@method("steps.list")
def steps_list():
    """The steps in the active workflow's order (sclab lists the steps of its slots first, the
    others after, in sclab's order). A step the workflow names that is not installed is listed
    as an unavailable placeholder ("Not installed")."""
    session = _session()
    out = []
    for st in session.steps():  # hidden ones left out by sclab
        if st.get("name") == dataset_info.STEP:  # its UI: the Datasets page's Info editor (contracts/dataset-info.md)
            continue
        st["label"] = _STEP_LABELS.get(st.get("name"), st.get("label"))
        st["install"] = None if st.get("available") else _install_for(st.get("needs"))
        st["unavailable"] = _r_text(st.get("unavailable"))
        for p in st.get("params") or []:
            if isinstance(p, dict) and "resources" in p:  # sclab dev76: a File param's resources, with ``cached``
                p["resources"] = _with_cached(p["resources"])
        if st["name"] in _SUBSTEPS:
            st["sub"] = _substeps(session, st["name"])
        if st["name"] == periodic.STEP:
            st["params"] = [p for p in st["params"] if p["name"] not in periodic.NOT_OFFERED]
        out.append(st)
    if not any("slots" in st for st in out):  # sclab before workflows: category order
        out.sort(key=lambda st: st["order"])
        return out
    _slot_plots(session, out)
    # a workflow's slot of a hidden step gets no placeholder: the step is installed, just never listed (the catalog
    # does not have those shown inside another step's panel, combine_doublets)
    listed = {st["name"] for st in out} | {sub for subs in _SUBSTEPS.values() for sub in subs} | _hidden_steps()
    out += _missing_steps(session, listed)
    # stable sort: the steps the workflow does not list keep sclab's order
    return sorted(out, key=lambda st: st["slots"][0]["index"] if st["slots"] else float("inf"))


# the app's names for sclab's steps (docs/contracts/enrichment.md), over sclab's labels
_STEP_LABELS = {"gene_set_scores": "Gene sets", "enrichment": "Enrichment"}


# Hidden steps (sclab: shown inside another step's panel; Session.steps() leaves them out), by the step whose
# panel shows them. Their schemas go with the owner's, as ``sub``; step.panel_state / run / action take their names.
_SUBSTEPS = {"doublet_detection": ("combine_doublets",)}


def _substeps(session, owner: str) -> list[dict]:
    """The schemas of the hidden steps shown in ``owner``'s panel (those this sclab has)."""
    from sclab.dataset.processor.schema import step_schema

    out = []
    for name in _SUBSTEPS[owner]:
        st = next((s for s in session.processor.steps.values() if getattr(s, "name", None) == name), None)
        if st is None:  # an older sclab
            continue
        schema = step_schema(type(st))
        wf = session.workflow
        ids = wf.ids() if wf else []
        slots = [  # the workflow's slots of the hidden step: only their `plot` is used (Combine calls colors the plot as a run does)
            {"id": sid, "index": ids.index(sid), "label": slot.label or schema["label"], "when": slot.when,
             "active": session.processor.condition(slot.when), "defaults": dict(slot.defaults), "plot": dict(slot.plot)}
            for sid, slot in zip(ids, wf.steps if wf else []) if slot.step == name
        ]
        out.append({**schema, "available": True, "unavailable": None, "needs": [], "install": None, "slots": slots})
    return out


def _slot_plots(session, steps: list[dict]) -> None:
    """Each slot's ``plot`` table (sclab's steps() leaves it out): the plot controls applied after the slot runs."""
    wf = session.workflow
    if wf is None:
        return
    for st in steps:
        for sl in st.get("slots") or []:
            sl["plot"] = dict(wf.steps[sl["index"]].plot)


def _missing_steps(session, listed: set) -> list[dict]:
    """Placeholders for the workflow's slots whose step is not installed (kept, greyed out)."""
    wf = session.workflow
    if wf is None:
        return []
    out: dict[str, dict] = {}
    for i, (sid, slot) in enumerate(zip(wf.ids(), wf.steps)):
        if slot.step in listed:
            continue
        name = str(slot.step)
        st = out.setdefault(name, {
            "name": name, "description": name, "label": name, "short_label": name, "category": "processing",
            "hidden": False, "available": False, "unavailable": "Not installed", "needs": [], "install": None,
            "pipeline": False, "order": 10**6, "background": False, "run_label": "Run", "params": [],
            "actions": [], "slots": [],
        })
        st["slots"].append({"id": sid, "index": i, "label": slot.label or name, "when": slot.when,
                            "active": session.processor.condition(slot.when), "defaults": dict(slot.defaults),
                            "plot": dict(slot.plot)})
    return list(out.values())


# ---------------------------------------------------------------- workflows
# sclab.workflows: the active workflow decides which steps the row lists, in what order, and their
# starting values. Built-ins ship with sclab. Imported ones are kept for this Python session; the
# host keeps its own list too (a restart loses this one) and passes the active one to dataset.open
# on a reopen.


WF_FALLBACK = "standard"  # in place of a workflow not installed here (_host_workflow)


def _parse_workflow(source: str):
    """A built-in's key or name, else a workflow file's TOML text. Never a path or URL: the host
    sends the file's text."""
    import tomllib

    from sclab.workflows import Workflow, builtin

    if "\n" not in source and "=" not in source:
        return builtin(source)
    try:
        data = tomllib.loads(source)
    except tomllib.TOMLDecodeError as e:
        raise ValueError(f"Not a valid TOML file: {e}") from None
    return Workflow.from_dict(data)


def _host_workflow(source: str):
    """The workflow the host sent on an open, restore or activation (_parse_workflow), and None; a key that names no
    workflow here (a plugin's workflow chosen where the plugin is installed: another kernel, or a kernel before the
    browser) is sclab's Standard instead, and that key second (workflow.list's ``missing``: the app says so). Never
    fails for want of the plugin: the data and its History open as they are."""
    try:
        return _parse_workflow(source), None
    except KeyError:
        if "\n" in source or "=" in source:  # a workflow file's text: its own error
            raise
        print(f"Workflow {source!r} not installed here: opened with {WF_FALLBACK!r}", file=sys.stderr)
        return _parse_workflow(WF_FALLBACK), source


def _use_host_workflow(s, workflow: str) -> None:
    """Set the host's ``workflow`` on session ``s`` (dataset.activate, dataset.load) if it differs from the session's; a
    key not installed here leaves the session's own one (Standard when it has none) and is noted as missing."""
    wf, missing = _host_workflow(workflow)
    s._web_wf_missing = missing
    if missing is not None and s.workflow is not None:
        return
    if s.workflow is None or s.workflow.to_toml() != wf.to_toml():
        s.set_workflow(wf)


def _builtin_key(wf) -> str | None:
    from sclab.workflows import builtin

    toml = wf.to_toml()
    return next((k for k, b in builtin().items() if b.to_toml() == toml), None)


def _wf_info(wf, key: str | None = None, plugin: str | None = None) -> dict:
    """What the picker shows: name, description, the slots whose condition holds here and, for a workflow a plugin
    registered (sclab dev75 ``sclab.workflows.register``), the plugin's name (None: sclab's own, or a custom one)."""
    cond = S.session.processor.condition if S.session is not None else (lambda when: when is None)
    return {
        "key": key,
        "plugin": plugin,
        "name": wf.name,
        "description": wf.description,
        "n_steps": sum(1 for s in wf.steps if cond(s.when)),
        "toml": wf.to_toml(),
        "plot": dict(wf.plot),
    }


def _listed() -> list[dict]:
    """The workflows a picker lists (sclab dev75 ``Session.workflows()``: sclab's, then those plugins registered), each
    ``Workflow.to_dict()`` plus ``key`` and ``plugin`` (None for sclab's own). No dataset open: the same list from
    ``sclab.workflows.builtin()``, the plugins imported first (the app asks before an open which keys are here)."""
    if S.session is not None:
        return S.session.workflows()
    from sclab.workflows import builtin

    from . import plugins

    plugins.load()  # plugins register their workflows on import (once per process)
    return [{"key": key, "plugin": wf.plugin, **wf.to_dict()} for key, wf in builtin().items()]


def _listed_info(d: dict) -> dict:
    from sclab.workflows import Workflow

    wf = Workflow.from_dict({k: v for k, v in d.items() if k not in ("key", "plugin")})
    return _wf_info(wf, d["key"], d.get("plugin"))


def _active_info() -> dict | None:
    if S.session is None:
        return None
    wf = S.session.workflow
    if wf is None:
        return None
    key = _builtin_key(wf)
    plugin = next((d.get("plugin") for d in _listed() if d["key"] == key), None) if key else None
    return _wf_info(wf, key, plugin)


@method("workflow.list")
def workflow_list():
    """The built-in workflows (sclab's, then those plugins registered: ``plugin`` names the plugin), the custom ones
    the app sent this session, and the active one (None: none, or no dataset open). Workflows live in the app, never in
    the dataset. ``missing``: the key the host sent for this dataset that names no workflow here (a plugin not
    installed), the active one standing in for it (_host_workflow); None otherwise. Works with no dataset open: the
    app reads which workflows this backend has before it sends one (a choice it lacks goes as Standard)."""
    return {
        "active": _active_info(),
        "builtin": [_listed_info(d) for d in _listed()],
        "custom": [_wf_info(_parse_workflow(t)) for t in S.custom.values()],
        "missing": getattr(S.session, "_web_wf_missing", None),
    }


@method("workflow.set")
def workflow_set(key: str | None = None, toml: str | None = None, keep: bool = True):
    """Make a built-in (``key``) or a workflow file's text (``toml``) the active workflow;
    neither: none. ``keep``: add the file to this session's list of imported workflows (not when
    the host only restores the one chosen, which may be an edited copy). Values the user changed
    stay, untouched ones take the new defaults (sclab's rule). ValueError for a file that is not a
    valid workflow, and then nothing changes. Returns the active workflow, the steps in its order,
    and the file's warnings (a step not installed, an unknown parameter: ignored)."""
    session = _session()
    wf = _parse_workflow(toml) if toml is not None else _parse_workflow(key) if key else None
    session.set_workflow(wf)
    session._web_wf_missing = None
    warnings = []
    if wf is not None:
        schemas = session.steps()
        labels = {st["name"]: st["label"] for st in schemas}
        warnings = [_problem_text(wf, p, labels) for p in wf.validate(schemas) if p["level"] == "warning"]
        if toml is not None and keep:
            S.custom[wf.name] = toml
    return {"workflow": _active_info(), "steps": steps_list(), "warnings": warnings}


def _edited_copy():
    """A copy of the active workflow to edit (sclab's Workflow is plain data)."""
    from sclab.workflows import Workflow

    wf = _session().workflow
    if wf is None:
        raise ValueError("No workflow")
    return Workflow.from_dict(wf.to_dict())


def _from_data(param: dict) -> bool:
    """A param whose options come from the data (a schema Source: columns, layers, groups, ...):
    its value only makes sense for this dataset. Options a step computes itself ("dynamic": the
    installed methods, e.g. Integration's flavors) are not from the data."""
    if param.get("name") == match_on.KEY:  # "Match on": the data's var columns, though sclab computes them
        return True
    options = param.get("options")
    return isinstance(options, dict) and options.get("source") not in (None, "dynamic")


@method("workflow.export")
def workflow_export(name: str, values: dict | None = None):
    """"Save current as workflow": the active workflow named ``name``, with
    ``values`` ({slot id: {param: value}}, the values the user changed) as its slots' defaults.
    Values of params whose options come from the data are left out, so they follow the dataset;
    so are None values (TOML has none). ValueError if the result has errors (validate())."""
    session = _session()
    schemas = session.steps()
    by_name = {st["name"]: st for st in schemas}
    wf = _edited_copy()
    wf.name = name
    for sid, slot in zip(wf.ids(), wf.steps):
        params = {p["name"]: p for p in (by_name.get(slot.step) or {}).get("params") or []}
        for key, value in ((values or {}).get(sid) or {}).items():
            p = params.get(key)
            if p is None or value is None or _from_data(p):
                continue
            slot.defaults[key] = value
    if errors := wf.errors(schemas):
        labels = {st["name"]: st["label"] for st in schemas}
        raise ValueError(" · ".join(_problem_text(wf, p, labels) for p in errors))
    return {"toml": wf.to_toml()}


def _problem_text(wf, p: dict, labels: dict) -> str:
    """A validate() problem as "PCA · unknown param 'n_pcs' of 'pca' · ignored"."""
    msg = p["message"].replace(": ignored", " · ignored")
    if p["slot"] is None or msg.startswith("Step "):
        return msg
    slot = wf.steps[p["slot"]]
    msg = f"{msg[:1].lower()}{msg[1:]}"
    field = p.get("field") or ""
    if field.startswith("defaults.") and field[9:] not in msg:  # "PCA · n_comps must be an integer"
        msg = f"{field[9:]} {msg}"
    return f"{slot.label or labels.get(slot.step, slot.step)} · {msg}"


# ---------------------------------------------------------------- workflow editor
# The Workflows page edits drafts: plain ``Workflow.to_dict()`` data the host keeps per workflow.
# Every edit goes through sclab's Workflow API (from_dict, add_slot, move_slot, ...) and comes
# back as to_dict() data with validate()'s issues (against this session's steps) and to_toml().
# Built-ins are never changed: the host edits copies. Nothing here touches the active workflow.


def _keep_drop_schema() -> dict | None:
    """Keep / Drop's schema (sclab's step_schema of its built-in filter_rows), listed as steps.list lists a step; None
    for an older sclab without Keep / Drop slots."""
    try:
        from sclab.dataset.processor.schema import FilterRows, step_schema
    except ImportError:
        return None
    return {**step_schema(FilterRows), "available": True, "unavailable": None, "needs": [], "install": None, "slots": []}


def _registry_steps() -> list[dict]:
    """The installed steps without a dataset (sclab's step registry, the plugins imported first), listed as steps.list
    lists them: each its class's step_schema, available, no slots. A step whose class won't import is left out (not
    installed here). [] for an sclab without ``registered_steps``."""
    try:
        from sclab.dataset.processor.schema import step_schema
        from sclab.methods import LazyStep, registered_steps
    except ImportError:
        return []
    from . import plugins

    plugins.load()  # plugins register their steps on import (once per process)
    periodic.register()  # as _new_session
    out = []
    for methods in registered_steps().values():
        for m in methods:
            try:
                schema = step_schema(m.load() if isinstance(m, LazyStep) else m)
            except Exception:  # its module won't import here: not installed
                continue
            if schema.get("hidden") or schema.get("name") == dataset_info.STEP:  # the catalog's ``hidden`` key
                continue
            schema["label"] = _STEP_LABELS.get(schema.get("name"), schema.get("label"))
            out.append({**schema, "available": True, "unavailable": None, "needs": [], "install": None, "slots": []})
    return out


def _editor_steps() -> list:
    """The steps a draft is checked against: the session's (no dataset open: the registry's), and Keep / Drop (sclab
    dev70's built-in filter_rows, which Session.steps() lists only while the active workflow has a slot of it) so a
    draft's Keep / Drop slot is no "not installed" step."""
    schemas = S.session.steps() if S.session is not None else _registry_steps()
    if not any(st["name"] == "filter_rows" for st in schemas):
        if (kd := _keep_drop_schema()) is not None:
            schemas = [*schemas, kd]
    return schemas


@method("workflow.extra")
def workflow_extra(all: bool = False):
    """The steps the editor offers that steps.list leaves out (it lists Keep / Drop only while the active workflow has
    a slot of it): their schemas, from sclab's step_schema, independent of the session's steps. A step steps.list has
    is not repeated. No dataset open (or ``all``, the app has none open): every installed step, from the registry, so
    the Workflows page has labels and parameters before any data."""
    if S.session is None or all:
        return _editor_steps() if S.session is None else _registry_steps()
    listed = {st["name"] for st in _session().steps()}
    kd = _keep_drop_schema()
    return [kd] if kd is not None and kd["name"] not in listed else []


def _checked(wf, schemas: list | None = None) -> dict:
    schemas = _editor_steps() if schemas is None else schemas
    issues = [
        {"slot": p["slot"], "field": p["field"], "level": p["level"],
         "message": p["message"].replace(": ignored", " · ignored")}
        for p in wf.validate(schemas)
    ]
    return {"draft": wf.to_dict(), "issues": issues, "toml": wf.to_toml()}


@method("workflow.draft")
def workflow_draft(key: str | None = None, toml: str | None = None):
    """A built-in (``key``) or a workflow file's text (``toml``) as an editor draft: its to_dict()
    data, validate() issues and TOML. ValueError for text that is not a workflow."""
    from sclab.workflows import Workflow

    wf = _parse_workflow(toml if toml is not None else key or "")
    return _checked(Workflow.from_dict(wf.to_dict()))  # a copy: built-ins stay as they are


def _next_label(wf, base: str, labels: dict) -> str:
    """"<base> · n": the first n from 2 that no slot's shown label has (any case)."""
    used = {(s.label or labels.get(s.step, str(s.step))).lower() for s in wf.steps}
    n = 2
    while f"{base} · {n}".lower() in used:
        n += 1
    return f"{base} · {n}"


@method("workflow.edit")
def workflow_edit(draft: dict, ops: list | None = None):
    """Apply editor operations to a draft (``Workflow.to_dict()`` data), in order, with sclab's
    Workflow API; returns the new draft, its issues and TOML. Operations:
    ``{"op": "add", "step", "index"}`` (a repeated step gets the label "<Step> · n"),
    ``{"op": "duplicate", "slot"}`` (right after it, labeled "<label> · n"),
    ``{"op": "remove", "slot"}``, ``{"op": "move", "slot", "index"}`` (to position ``index``),
    ``{"op": "set", "slot", "fields"}`` (set_slot: label, when, defaults, plot; None clears),
    ``{"op": "meta", "name"?, "description"?}``. Slots by index or id."""
    import re

    from sclab.workflows import Workflow

    schemas = _editor_steps()
    labels = {st["name"]: st["label"] for st in schemas}
    wf = Workflow.from_dict(draft)
    for op in ops or []:
        kind = op.get("op")
        if kind == "add":
            step = op["step"]
            fields = {}
            if any(s.step == step for s in wf.steps):
                fields["label"] = _next_label(wf, labels.get(step, step), labels)
            wf.add_slot(step, index=op.get("index"), **fields)
        elif kind == "duplicate":
            i = wf.index(op["slot"])
            src = wf.steps[i]
            base = re.sub(r" · \d+$", "", src.label or labels.get(src.step, str(src.step)))
            label = _next_label(wf, base, labels)  # "Neighbors · 2" -> "Neighbors · 3", not "· 2 · 2"
            wf.set_slot(wf.duplicate_slot(i), label=label)
        elif kind == "remove":
            wf.remove_slot(op["slot"])
        elif kind == "move":
            wf.move_slot(op["slot"], int(op["index"]))
        elif kind == "set":
            wf.set_slot(op["slot"], **(op.get("fields") or {}))
        elif kind == "meta":
            if "name" in op:
                wf.name = op["name"]
            if "description" in op:
                wf.description = op["description"] or ""
        else:
            raise ValueError(f"Unknown edit {kind!r}")
    return _checked(wf, schemas)


@method("workflow.form")
def workflow_form(step: str):
    """What the editor's defaults form needs beyond the step's schema, per param: ``follows``
    (its default or options come from the data: unset, it follows the dataset), ``free`` (its
    options come from the data: typed as text), ``options`` ([label, value] pairs of options the
    step computes itself, e.g. the installed methods; else None), ``default`` (the step's own
    default, evaluated if the step computes it; None if it follows the dataset) and ``suggest``
    (this dataset's values of data options, as hints). Read only: no panel state changes."""
    from sclab.dataset.processor.schema import Source, option_pairs

    try:
        st = expression.find_step(_session(), step)
    except Exception:  # not installed or unavailable here: the schema alone
        return {"params": []}
    values = dict(getattr(st, "values", {}) or {})

    def ev(x):
        try:
            return x(st, values), True
        except Exception:
            return None, False

    out = []
    for p in getattr(st, "params", None) or []:
        options = getattr(p, "options", None)
        free = isinstance(options, Source)
        follows = free or isinstance(p.default, Source)
        item = {"name": p.name, "follows": follows, "free": free, "options": None, "default": None, "suggest": []}
        if callable(options) and not free:  # computed by the step: offered if it gives any
            got, ok = ev(options)
            pairs = [[str(lab), val] for lab, val in option_pairs(got)] if ok and got is not None else []
            item["options"] = pairs or None
            item["free"] = not pairs  # nothing to offer here (e.g. no obsm key yet): typed
        elif free:
            got, ok = ev(options)
            if ok:
                item["suggest"] = [val for _, val in option_pairs(got) if isinstance(val, str) and val]
        if not follows:
            default = p.default
            if callable(default):
                default, _ = ev(default)
            item["default"] = list(default) if isinstance(default, tuple) else default
        out.append(item)
    return {"params": out}


@method("workflow.keep")
def workflow_keep(toml: str, old_name: str | None = None):
    """Remember a custom workflow for this Python session (the editor saved, duplicated, created
    or imported it), under its name; ``old_name``: the name it had (renamed). Not made active."""
    wf = _parse_workflow(toml)
    if old_name and old_name != wf.name:
        S.custom.pop(old_name, None)
    S.custom[wf.name] = toml
    return _wf_info(wf)


@method("workflow.forget")
def workflow_forget(name: str):
    """Forget a custom workflow (deleted in the editor)."""
    S.custom.pop(name, None)
    return {"name": name}


# ---------------------------------------------------------------- plugins: load them again (kernel only)


class KernelOnly(RuntimeError):
    pass


@method("plugins.reload")
def plugins_reload():
    """Load the plugins again without restarting the kernel (docs/contracts/plugins.md): see reload_plugins. Busy while
    a step or an install runs."""
    if S.environment != "kernel":
        raise KernelOnly("Reload plugins · kernel only")
    if S.running:
        raise Busy("Unavailable while a step runs" if "step" in S.running else "Waiting for the install")
    return reload_plugins()


@contextlib.contextmanager
def _no_cancel():
    """Hold the kernel's interrupt (Cancel) off until the block is done: a plugin reload stopped halfway would leave
    the plugins and the datasets' steps half built. The interrupt is then dropped, not raised: the work is done."""
    if threading.current_thread() is not threading.main_thread():  # an interrupt lands on the main thread only
        yield
        return
    held: list = []
    before = signal.signal(signal.SIGINT, lambda *_: held.append(True))
    try:
        yield
    finally:
        signal.signal(signal.SIGINT, signal.default_int_handler if before is None else before)
        if held:
            print("Cancel ignored · the plugins were reloading", file=sys.stderr)


@_no_cancel()
def reload_plugins() -> dict:
    """Unload and load the plugins (sclab_web.plugins.reload), then give every dataset in memory their new steps.
    ``{plugins, n_plugins, n_steps, n_failed, failed: [{name, package, error}], steps_added, steps_removed,
    steps_changed, readers}``: ``plugins`` and ``readers`` as env.info's."""
    from sclab.workflows import builtin

    from . import plugins

    def plugin_workflows() -> dict:
        return {k: wf.to_toml() for k, wf in builtin().items() if wf.plugin}

    sessions = list({id(s): s for s in [S.session, *(slot.session for slot in S.datasets.values())] if s is not None}.values())
    workflows = plugin_workflows()
    changes = plugins.reload()
    new = plugin_workflows()
    for session in sessions:
        _rebuild_steps(session)
        # an open dataset on a plugin's workflow takes its new version
        if session.workflow is not None:
            toml = session.workflow.to_toml()
            key = next((k for k, t in workflows.items() if t == toml), None)
            if key in new and new[key] != toml:
                try:
                    session.set_workflow(key)
                except ValueError:  # it has errors here: the one set stays
                    traceback.print_exc(file=sys.stderr)
    infos = plugins.info()
    failed = [{k: p[k] for k in ("name", "package", "error")} for p in infos if p["error"]]
    return {
        "plugins": infos,
        "n_plugins": len(infos),
        "n_steps": sum(len(p["steps"]) for p in infos),
        "n_failed": len(failed),
        "failed": failed,
        **changes,
        "readers": _readers(),
    }


def _rebuild_steps(session) -> None:
    """``session``'s steps after a plugin reload, all built anew from sclab's registry (``Session.refresh_steps``:
    panel values go back to their defaults; data and History stay), then the ones sclab-web adds, in a new Session's
    order."""
    for cls in (*expression.step_classes(), *pcs.step_classes()):
        session.processor.steps.pop(cls.description, None)  # not the registry's: added again after its steps
    session.refresh_steps()
    expression.add_steps(session)
    pcs.add_steps(session)


@method("packages.offer")
def packages_offer(optional: dict, core: list | None = None, lock: dict | None = None):
    """The host tells which features it can install (manifest.json ``optional``), and for
    packages.list what the bundle holds: ``core`` (manifest ``packages``, loaded at boot) and its
    ``lock`` ({name: {"version", "depends"}}), the versions of what is not installed yet."""
    S.installable = dict(optional or {})
    S.core = list(core or [])
    S.lock = {_canon(k): v for k, v in (lock or {}).items()}
    return {"features": sorted(S.installable)}


def _canon(name: str) -> str:
    import re

    return re.sub(r"[-_.]+", "-", name).lower()


def _version(name: str) -> str | None:
    """The installed version of a distribution, else the bundle's (lock), else None."""
    from importlib import metadata

    try:
        return metadata.version(name)
    except metadata.PackageNotFoundError:
        return (S.lock.get(_canon(name)) or {}).get("version")


def _closure(names) -> list[str]:
    """``names`` and what they depend on, by the lock; the given names first, the rest sorted."""
    first = [_canon(n) for n in names]
    seen: dict[str, None] = {}
    todo = list(first)
    while todo:
        n = todo.pop(0)
        if n in seen:
            continue
        seen[n] = None
        todo += [_canon(d) for d in (S.lock.get(n) or {}).get("depends", [])]
    return first + sorted(n for n in seen if n not in first)


def _step_titles() -> dict[str, str]:
    """Step name -> the title the app shows: sclab's registered steps (their modules stay
    unimported), then the session's own."""
    from sclab.methods import list_steps

    from . import plugins

    plugins.load()
    out = {s["name"]: s["label"] for s in list_steps() if not s["reserved"]}
    if S.session is not None:
        for st in S.session.steps():
            out[st["name"]] = st["label"]
    return out


def _used_by(feature: dict | None, titles: dict[str, str]) -> list[dict]:
    """The steps that need ``feature`` (one of ``_features()``): its ``steps`` (sclab keeps them in sync with its
    registry by a test)."""
    names = (feature or {}).get("steps") or ()
    return [{"step": n, "title": titles.get(n, n)} for n in names if n in titles]


@method("packages.list")
def packages_list():
    """What the bundle holds, for Settings: sclab, Python and Pyodide versions, the always-loaded
    ``core`` packages, and per on-demand feature its packages (with what they pull in), download
    bytes, whether it is installed and the steps that need it (``used_by``). Works without a
    dataset. In a Jupyter kernel: the kernel's own environment: sclab's optional features that steps use, installed
    or not (``installable``: the app installs it there), and the main packages as the core."""
    titles = _step_titles()
    if _in_kernel():
        return _kernel_packages(titles)
    core = _closure(S.core)
    seen = set(core)
    features = []
    known = _features()
    for feature, info in S.installable.items():
        pkgs = info.get("packages", [])
        names = [n for n in _closure(pkgs) if n not in seen] if S.lock else list(pkgs)
        features.append(
            {
                "feature": feature,
                "packages": [{"name": n, "version": _version(n)} for n in names],
                "bytes": int(info.get("bytes", 0)),
                "installed": _feature_installed(feature),
                "used_by": _used_by(known.get(feature), titles),
            }
        )
    return {
        **env_info(),
        "core": [{"name": n, "version": _version(n)} for n in core],
        "features": features,
    }


# the kernel's "core": what sclab-web needs in any environment (listed with the kernel's versions)
_KERNEL_CORE = ("sclab", "anndata", "numpy", "scipy", "pandas", "scikit-learn", "h5py", "zarr")


def _kernel_packages(titles: dict[str, str]) -> dict:
    """packages.list in a Jupyter kernel: sclab's optional features that steps use (its pip names with the kernel's
    versions, None when missing; nothing to download), and the main packages. The features that run in R (rpy2) only
    where R is there (_r_present): elsewhere their install command can't make them work."""
    features = []
    r_ok = _r_present()
    for feature, f in _features().items():
        used = _used_by(f, titles)
        if not used or (not r_ok and _needs_r(f["pip"])):
            continue
        features.append(
            {
                "feature": feature,
                "packages": [{"name": n, "version": _version(n)} for n in f["pip"]],
                "bytes": 0,
                "installed": _feature_installed(feature),
                "used_by": used,
                # the app installs it with the environment's manager (pkginstall.offerable); else only its command
                "installable": feature in S.installable,
            }
        )
    return {
        **env_info(),
        "core": [{"name": n, "version": _version(n)} for n in _KERNEL_CORE],
        "features": features,
    }


class InstallFailed(RuntimeError):
    pass


@method("packages.installed")
def packages_installed(feature: str, errors: list | None = None):
    """After the host loaded the feature's packages: check the imports and refresh the session (sclab's
    Session.refresh) so steps that needed them become available."""
    import importlib

    importlib.invalidate_caches()
    if not _feature_installed(feature):
        raise InstallFailed("; ".join(errors or []) or f"Could not install {feature}")
    if S.session is not None:
        S.session.refresh()  # rebuilds the unavailable steps in place: data and History kept
        # a kernel's other live datasets too (an install there serves all of them)
        for slot in S.datasets.values():
            if slot is not S.live and slot.session is not None:
                slot.session.refresh()
    return {"feature": feature, "installed": True}


def _unset(step: str, slot: str | None, names: list) -> None:
    """Forget values a caller set for ``step`` (its ``slot``'s), so they follow their defaults again: a
    headless Session keeps every value ever passed, and since dev32 one no longer offered (DE's
    reference after another group by, a layer gone) is a reason ("Reference 'B' not found") until
    another value replaces it (sclab's Session.unset, dev34)."""
    _session().unset(step, list(names), slot=slot)


# ---- the time of a cell-level DE run. sclab's model charges every contrast the whole matrix (and a wilcoxon run 7 s), so
# with a reference group or a cell identity it is far over (25,674 cells, one group vs a reference within 3 identities:
# 16 s for a 1.4 s run). Ours charges a contrast the cells it reads. Fitted on synthetic data (3k-26k cells, 2k and 6k
# genes, 670 and 2,000 values per cell, 2-81 contrasts; sclab dev89, one thread): wilcoxon natively within 25 % on runs
# over 1 s; t-test 0.5 and logreg 2.5 times that; Pyodide 3.5 times native. Pseudobulk keeps sclab's (within about 3x in
# Pyodide). Memory stays sclab's.
_DE_TIME_FACTOR = {"wilcoxon": 1.0, "t-test": 0.5, "t-test_overestim_var": 0.5, "logreg": 2.5}
_DE_WASM_FACTOR = 3.5


def _de_seconds(adata, params: dict) -> float | None:
    """Seconds a cell-level DE run takes with the panel's values; None: no model (pseudobulk, no Group by yet)."""
    import numpy as np
    import pandas as pd

    factor = _DE_TIME_FACTOR.get(params.get("method"))
    groupby, identity = params.get("groupby"), params.get("cell_identity")
    if factor is None or adata is None or groupby not in adata.obs or (identity and identity not in adata.obs):
        return None
    codes, levels = pd.factorize(adata.obs[groupby])  # no group: -1
    levels = list(levels)
    if identity:
        rows, identities = pd.factorize(adata.obs[identity])
        n_identities = len(identities)
    else:
        rows, n_identities = np.zeros(len(codes), dtype=int), 1
    keep = (codes >= 0) & (rows >= 0)
    n_levels = len(levels)
    cells = np.bincount(rows[keep] * n_levels + codes[keep], minlength=n_identities * n_levels)
    cells = cells.reshape(n_identities, n_levels)
    reference = params.get("reference")
    ref = levels.index(reference) if reference != "rest" and reference in levels else None  # None: the rest
    groups = params.get("groups")
    chosen = range(n_levels) if not groups or groups == "all" else [levels.index(g) for g in groups if g in levels]
    n_cnd = cells[:, [c for c in chosen if c != ref]]
    n_ref = cells.sum(axis=1, keepdims=True) - n_cnd if ref is None else cells[:, [ref]]
    run = (n_cnd >= 2) & (n_ref >= 2)  # sclab skips the other contrasts
    contrasts = int(run.sum())
    cells_read = int(((n_cnd + n_ref) * run).sum())
    layer = params.get("layer")
    matrix = adata.X if layer in (None, "X") else adata.layers.get(layer)
    if matrix is None:
        return None
    nnz = getattr(matrix, "nnz", None)
    nnz = int(nnz) if nnz is not None else matrix.shape[0] * matrix.shape[1]
    # per contrast: a pass over the genes and one over the whole matrix; then the values of its cells, ranked
    seconds = 0.1 + contrasts * (2.5e-5 * adata.n_vars + 3e-9 * nnz) + 1.9e-7 * cells_read * nnz / max(adata.n_obs, 1)
    return round(seconds * factor * (_DE_WASM_FACTOR if sys.platform == "emscripten" else 1.0), 1)


@method("step.panel_state")
def step_panel_state(step: str, params: dict | None = None, slot: str | None = None, unset: list | None = None):
    """The panel's state; ``install``: the bundled feature that provides what the current params
    need (sclab's ``needs``, dev27+; e.g. pydeseq2 for DE's pseudobulk_deseq2), else None.
    ``unset``: params whose values the app dropped (no longer offered): they follow their defaults
    again (see _unset)."""
    if unset:
        _unset(step, slot, unset)
        if match_on.KEY in unset and step in match_on.STEPS:
            match_on.forget(_session(), step, slot)
    if step == gene_info.STEP and S.adata is not None:
        params = gene_info.prepare(S.adata, params)  # Replace by default, the ID column explicit
    _hold_match(step, params, slot)
    params, sent_values = _as_sclab(step, params)
    if slot is None:
        state = _session().panel_state(step, params)
    else:
        state = _session().panel_state(step, params, slot=slot)
    state["outputs"] = _declared_io(state.get("outputs"))
    state["inputs"] = _declared_io(state.get("inputs"))
    needs = state.get("needs")
    state["install"] = _install_for(needs)
    _label_options(state)
    reason = state.get("reason")
    state["reason"] = _r_text(_REASONS.get(reason, reason))
    state["unavailable"] = _r_text(state.get("unavailable"))
    for ps in (state.get("params") or {}).values():  # an option not offered: its reason (sclab dev76, R off)
        if isinstance(ps, dict) and ps.get("reason"):
            ps["reason"] = _r_text(ps["reason"])
    state["r_off"] = R_OFF in (state["reason"] or "") or R_NONE in (state["reason"] or "")
    _counts_panel(state)
    _resource_states(state)
    if step == "qc":
        _qc_panel(state)
    if step == "differential_expression" and state.get("estimate"):
        values = {k: p.get("value") for k, p in (state.get("params") or {}).items()}
        if (seconds := _de_seconds(S.adata, values)) is not None:
            state["estimate"] = {**state["estimate"], "seconds_hint": seconds}
    # view only until the layer roles are set; missing roles (a missing time is said first, before missing counts)
    if (roles := _roles_reason(step, state)) is not None and not (
            roles == expression.NEEDS_COUNTS and reason in periodic.TIME_REASONS):
        state["reason"], reason = roles, None
    # a Zarr in view only: sclab says per step whether it needs X loaded first ("Load the data into
    # memory first", also with a cause after it); the others run on the lazy data
    state["needs_load"] = bool(reason and reason.startswith(_LOAD_FIRST))
    _match_panel(step, slot, state)
    for name, sent in sent_values.items():  # the app keeps its stubs: the staged items can be tens of MB
        if isinstance(shown := (state.get("params") or {}).get(name), dict):
            shown["value"] = sent
    if step in ("neighbors", "integration") and S.adata is not None:
        pcs.adapt_panel(S.adata, state, params)
    return _adapt_panel(step, state)


# ---- "Match on" (sclab dev121's gene_key; sclab_web.match_on)


def _hold_match(step: str, params: dict | None, slot: str | None) -> None:
    """A "Match on" value sent is one the step holds from now on (as sclab keeps it)."""
    if step in match_on.STEPS and params and match_on.KEY in params:
        match_on.hold(_session(), step, slot)


def _all_values(state: dict) -> dict:
    return {k: p.get("value") for k, p in (state.get("params") or {}).items()}


def _shown_values(state: dict) -> dict:
    """The panel's values, hidden params left out (a run does not pass the omitted ones)."""
    return {k: p.get("value") for k, p in (state.get("params") or {}).items() if p.get("visible", True) is not False}


def _match_panel(step: str, slot: str | None, state: dict) -> None:
    """``match_on`` of a step's panel with a "Match on" param: ``{set`` (it holds a value; else it follows sclab's
    default, the app's Auto), ``auto`` (the column Auto resolves to, None the var_names), ``total`` (the genes listed;
    0: none yet) and ``counts`` ([column, genes matched] per option)}. A run that would find none of its genes:
    ``no_match`` (the message), also ``reason`` when nothing else blocks. Gene Set Scores' ``genome_skips`` with
    "Score each genome" (match_on.genome_skips)."""
    if step not in match_on.STEPS or S.adata is None:
        return
    p = (state.get("params") or {}).get(match_on.KEY)
    session, values = _session(), _shown_values(state)
    key, options = (p.get("value"), [v for _, v in p.get("options") or []]) if p else (None, [None])
    total, counts = 0, {}
    if p is not None:
        total, counts = match_on.counts(S.adata, step, values, options)
        state["match_on"] = {
            "set": match_on.is_held(session, step, slot),
            "auto": match_on.auto(session, step, slot, S.adata, values, key) if total else None,
            "total": total,
            "counts": [[k, n] for k, n in counts.items()],
        }
    skips = match_on.genome_skips(S.adata, _all_values(state), key) if step == "gene_set_scores" else None
    none = None
    if skips is not None:
        state["genome_skips"] = skips["skipped"]
        state["genome_no_tables"] = skips["no_tables"]
        if skips["blocked"]:
            none = (match_on.no_match(S.adata, step, values, skips["listed"], key, len(options)) if skips["listed"]
                    else match_on.NO_GENOME_GENES)
    elif total and counts.get(key) == 0:
        none = match_on.no_match(S.adata, step, values, total, key, len(options))
    if none is None:
        return
    state["no_match"] = none  # Run is off: the app's tooltip, and its PCA enrichment block
    reason = state.get("reason") or ""
    if not reason or reason.startswith("None of the marker genes"):
        state["reason"] = none


def _refuse_no_match(session, step: str, params: dict | None, slot: str | None) -> None:
    """A gene list step that would find none of its genes: refused before anything changes, naming the column (sclab
    runs it and writes zeros). A list with no genes keeps sclab's own reason. With "Score each genome", only when
    nothing matches in any genome."""
    if step not in match_on.STEPS or S.adata is None or _lazy_store() is not None:
        return
    state = session.panel_state(step, params, **({"slot": slot} if slot is not None else {}))
    p = (state.get("params") or {}).get(match_on.KEY)
    reason = state.get("reason") or ""
    if reason and not reason.startswith("None of the marker genes"):
        return
    key, n_columns = (p.get("value"), len(p.get("options") or [])) if p else (None, 1)
    skips = match_on.genome_skips(S.adata, _all_values(state), key) if step == "gene_set_scores" else None
    if skips is not None:
        if skips["blocked"]:
            raise ValueError(match_on.no_match(S.adata, step, _shown_values(state), skips["listed"], key, n_columns)
                             if skips["listed"] else match_on.NO_GENOME_GENES)
        return
    if p is None:
        return
    values = _shown_values(state)
    total, counts = match_on.counts(S.adata, step, values, [key])
    if total and counts.get(key) == 0:
        raise ValueError(match_on.no_match(S.adata, step, values, total, key, n_columns))


def _hold_replayed(session, entries: list) -> None:
    """After a replay: each gene list step's panel holds the column its entry recorded ("Match on")."""
    for e in entries:
        if (e.get("status") or "success") != "success":
            continue
        try:
            st = expression.find_step(session, e.get("step"))
            if st.name in match_on.STEPS and any(p.name == match_on.KEY for p in st.params or ()):
                match_on.hold_recorded(session, st.name, e.get("slot"), e.get("params"))
        except Exception:  # noqa: BLE001 - e.g. a step not here: its panel follows the default
            traceback.print_exc()


# ---- staged gene sets (``gene_sets.stage``): collections can be tens of MB, so the app sends each once and names it in
# step.panel_state and step.run as {"$staged": key} inside a list param. Kept for this Python process only.

_STAGED: dict = {}  # key -> gene set or collection, oldest first
_STAGED_MAX = 64


@method("gene_sets.stage")
def gene_sets_stage(key: str, item: dict):
    """Keep a gene set or collection under ``key`` (the app's: id and a hash of the content)."""
    _STAGED.pop(key, None)
    _STAGED[key] = item
    while len(_STAGED) > _STAGED_MAX:
        del _STAGED[next(iter(_STAGED))]
    return {"key": key}


def _is_stub(x) -> bool:
    return isinstance(x, dict) and "$staged" in x


def _staged_item(key):
    if key not in _STAGED:
        raise KeyError(f"Gene sets not staged · {key}")
    return _STAGED[key]


def _unstage(params: dict | None) -> tuple[dict | None, dict]:
    """``params`` with the stubs of its list values replaced by the staged items (KeyError for an unknown key), and
    ``{name: the list as sent}`` of the params that had stubs."""
    sent = {k: v for k, v in (params or {}).items() if isinstance(v, list) and any(map(_is_stub, v))}
    if not sent:
        return params, sent
    items = {k: [_staged_item(x["$staged"]) if _is_stub(x) else x for x in v] for k, v in sent.items()}
    return {**params, **items}, sent


def _as_sclab(step: str, params: dict | None) -> tuple[dict | None, dict]:
    """A step's params as sclab gets them, and ``{name: value as sent}`` of those replaced: staged gene sets for their
    stubs (_unstage), and the ``registry`` of Gene Set Scores and Split genomes, the Genomes page's document, without the
    entries sclab refuses (still a document: History records it and a replay or the generated code loads it over the
    built-ins)."""
    params, sent = _unstage(params)
    if step in ("gene_set_scores", "split_genomes") and isinstance(doc := (params or {}).get("registry"), dict):
        sent = {**sent, "registry": doc}
        params = {**params, "registry": genomes._accepted(doc)[0]}
    return params, sent


def _gene_table_sources(step: str, params: dict | None) -> dict | None:
    """Gene Set Scores' run: its ``gene_table_sources`` only where the file reads back to the table sent
    (genomes.table_sources, sclab's source_holds: sclab would refuse the run for a source that doesn't; it records the
    others without a source, and a replay of them refuses)."""
    if step != "gene_set_scores" or not params or "gene_table_sources" not in params:
        return params
    return {**params, "gene_table_sources": genomes.table_sources(params["gene_table_sources"], params.get("gene_tables"))}


# ---- the step queue's promises: what a queued or running step will write (``outputs``) and read (``inputs``), so that a
# later step can choose what an earlier one will write (Neighbors on the X_pca PCA will write) and the queue knows which
# steps need which. Both from sclab's Session.panel_state (dev79: Step.outputs and Step.inputs on the params the run would
# record): ``{"location": {slot: key or [keys]}}`` per record, slot "X" for a step that reads or replaces X; a record with
# a ``kind`` is a result (the results registry's), one without is other data the step writes. [] is unknown (a plugin's,
# params not chosen yet, a hook that raised): the queue then promises or needs nothing for it.


def _declared_io(records) -> list[dict]:
    """``[{"kind"?, "location": {slot: name or [names]}, "title"?}]`` from sclab's records of one hook: strings only,
    no empty keys; a record without a location is dropped; ``kind`` only when sclab gave one."""
    out = []
    for o in records or ():
        if not isinstance(o, dict):
            continue
        loc = {}
        for k, v in (o.get("location") or {}).items():
            if isinstance(v, (list, tuple)):
                names = [str(x) for x in v if x is not None and x != ""]
                if names:
                    loc[str(k)] = names
            elif v is not None and v != "":
                loc[str(k)] = str(v)
        if not loc:
            continue
        rec: dict = {"location": loc}
        if o.get("kind"):
            rec["kind"] = str(o["kind"])
        if o.get("title"):
            rec["title"] = str(o["title"])
        out.append(rec)
    return out


def _roles_reason(step: str, state: dict) -> str | None:
    """sclab_web.expression's reason for a step: "Set layer roles first" for every step but Layer roles while there
    is no matrix to analyze; "Needs raw counts · see Layer roles" (no counts layer), "Needs log-normalized data · see
    Layer roles" (sclab's "looks like raw counts" with no counts to normalize). None: sclab's stands."""
    if S.adata is None:
        return None
    if expression.pending(S.adata):
        return None if step == expression.ROLES_STEP else expression.SET_ROLES_FIRST
    if _lazy_store() is not None:
        return None
    session = _session()
    return expression.counts_reason(session, step, state) or expression.lognorm_reason(session, state)


# ---- QC's guard: filters that would leave no cells. sclab's qc() runs them without a word and leaves 0 cells (every
# later step then fails), so the panel says so (``reason``, which blocks Run and "Run, then") and step.run refuses them.
# ``qc_kept``: the cells QC would keep, as sclab.preprocess.qc filters them (total counts >= min_counts, then positive
# genes >= min_genes, then barcode rank < max_rank). The ranks are taken on the totals before the gene filter (min_cells
# drops genes and changes the totals qc ranks on): the count can be off by a few with Max rank, 0 stays 0.

QC_NO_CELLS = "No cells left · loosen the filters"
# per matrix: (key, totals, positive genes) of each cell, so a panel refresh doesn't read the matrix again
_QC_STATS: dict = {}


def _qc_stats(x) -> tuple:
    """Each cell's total counts (as qc sums them) and its positive genes (filter_cells' n_genes) of the counts ``x``."""
    import numpy as np
    from scipy import sparse

    key = (id(S.adata), id(x), x.shape, getattr(x, "nnz", None), len(_session().processor.step_history))
    if _QC_STATS.get("key") == key:
        return _QC_STATS["totals"], _QC_STATS["genes"]
    totals = np.asarray(x.sum(axis=1)).ravel()
    if sparse.issparse(x) and x.format == "csr":
        pos = x.data[: x.nnz] > 0
        if pos.all():
            genes = np.diff(x.indptr)
        else:  # explicit zeros or negatives: positive values per row
            c = np.concatenate(([0], np.cumsum(pos, dtype=np.int64)))
            genes = c[x.indptr[1:]] - c[x.indptr[:-1]]
        del pos
    else:
        genes = np.asarray((x > 0).sum(axis=1)).ravel()
    _QC_STATS.clear()
    _QC_STATS.update(key=key, totals=totals, genes=genes)
    return totals, genes


def qc_kept(values: dict) -> int | None:
    """Cells QC's filters would keep on the open dataset (``values``: QC's params as panel_state resolves them); None
    without a dataset, while view only, or for a layer that isn't there."""
    if S.adata is None or _lazy_store() is not None:
        return None
    adata = S.adata
    layer = values.get("layer") or getattr(_session().dataset, "counts_layer", None)
    x = adata.layers[layer] if layer in adata.layers else adata.X  # qc() takes X when the layer is missing
    if x is None:
        return None

    def num(k):
        v = values.get(k)
        return v if isinstance(v, (int, float)) and not isinstance(v, bool) else 0

    totals, genes = _qc_stats(x)
    keep = (totals >= num("min_counts")) & (genes >= num("min_genes"))
    max_rank = num("max_rank")
    if max_rank > 0 and keep.any():
        import pandas as pd

        ranks = pd.Series(totals[keep]).rank(ascending=False).to_numpy()
        return int((ranks < max_rank).sum())
    return int(keep.sum())


def _qc_panel(state: dict) -> None:
    """QC's panel: ``qc_kept``, and QC_NO_CELLS as its reason when no cell would be left (sclab's own reason first)."""
    values = {k: p.get("value") for k, p in (state.get("params") or {}).items() if isinstance(p, dict)}
    try:
        kept = qc_kept(values)
    except Exception:  # noqa: BLE001 - the guard must not break the panel
        kept = None
    state["qc_kept"] = kept
    if kept == 0 and not state.get("reason"):
        state["reason"] = QC_NO_CELLS


# sclab's reasons that name the notebook's buttons, in the app's words
_REASONS = {
    "Draw a path first (Start drawing or Automatic drawing)": "Draw a path first",
    # Order's Draw (sclab dev42), in the panel's words (StepPanel.dc.html pseudotime)
    "Draw needs exactly 2 components": "Draw uses 2 components",
}


# ---- the counts layer's caveat (sclab dev76): a counts layer used as is (given, stored or set) that doesn't look
# like raw counts gives ``dataset.counts_warning``, and the steps whose ``layer`` is it (QC, Preprocess, Doublet
# Detection) its text in their panel's ``warning`` (after their own, joined by "; "). In the app's words
# (docs/contracts/sclab-dev76-ui.md §2): "Layer counts doesn't look like raw counts · not whole numbers".

_SCLAB_COUNTS = re.compile(
    r"Counts layer (?P<q>['\"])(?P<layer>.*?)(?P=q) does not look like raw counts \((?P<problem>[^)]*)\): "
    r"steps that need raw counts may give wrong results"
)
# sclab's problems (sclab.utils._checks.raw_counts_problem), in the app's words; its "max 8.3" is left out
_COUNTS_PROBLEMS = {"negative values": "negative values", "non-integer values": "not whole numbers"}


def counts_note(text: str | None) -> dict | None:
    """sclab's counts caveat as ``{"layer", "reason", "text"}`` (``text``: the app's line, "Layer counts doesn't look
    like raw counts · not whole numbers"; ``reason``: "not whole numbers", "negative values · not whole numbers");
    None for None or any other text."""
    m = _SCLAB_COUNTS.search(text or "")
    if m is None:
        return None
    parts = [_COUNTS_PROBLEMS[p.strip()] for p in m["problem"].split(",") if p.strip() in _COUNTS_PROBLEMS]
    reason = " · ".join(parts) or m["problem"]
    return {"layer": m["layer"], "reason": reason, "text": f"Layer {m['layer']} doesn't look like raw counts · {reason}"}


def _counts_panel(state: dict) -> None:
    """The panel's ``warning`` with sclab's counts caveat in the app's words, and ``counts_warning`` (counts_note: the
    layer and the reason, for the panel's line and its Layer roles link; None without one)."""
    warning = state.get("warning")
    note = counts_note(warning)
    state["counts_warning"] = note
    if note is not None:
        rest = [w for w in _SCLAB_COUNTS.sub("", warning).split("; ") if w.strip()]
        state["warning"] = "; ".join([*rest, note["text"]])


def _counts_warning() -> dict | None:
    """The open dataset's counts caveat (sclab dev76 ``dataset.counts_warning``; checked once per layer and matrix) as
    counts_note; None without one, while X is not loaded, or for an older sclab."""
    if S.session is None or _lazy_store() is not None:
        return None
    try:
        return counts_note(getattr(S.session.dataset, "counts_warning", None))
    except Exception:  # noqa: BLE001 - a caveat must not break the summary
        return None


# ---- resources (sclab dev76 ``sclab.resources``): files plugins offer by URL and sha256 (references, marker lists).
# A File param of kind k offers those of kind k (``resources`` in its schema and panel state); using one is fetching it
# (resources.get) and passing its path as the param's value. A run records ``<prefix>_resource`` and cites the
# resource's citation key. sclab downloads into its cache ($SCLAB_CACHE_DIR, else ~/.cache/sclab) with its own code,
# which in Pyodide needs JSPI (run_sync): the Pyodide worker downloads with fetch instead (resources.info, then
# resources.get with ``staged``), so it works in every browser.


def _resources():
    try:
        from sclab import resources
    except ImportError:  # an sclab before dev76
        return None
    return resources


def _resource(name: str) -> dict:
    """The registered resource ``name``, as ``resources.available()`` gives it; KeyError for an unknown name."""
    res = _resources()
    r = None if res is None else next((r for r in res.available() if r["name"] == name), None)
    if r is None:
        raise KeyError(f"No resource {name!r}")
    return r


def _with_cached(items) -> list:
    """A File param's ``resources`` ([{name, description, size, license, citation}]) with ``cached``: downloaded
    already (resources.get answers at once)."""
    res = _resources()
    out = []
    for d in items or []:
        out.append({**d, "cached": res is not None and isinstance(d, dict) and res.is_cached(d.get("name"))})
    return out


def _resource_states(state: dict) -> None:
    """The panel's File params: their ``resources`` with ``cached`` (_with_cached)."""
    for p in (state.get("params") or {}).values():
        if isinstance(p, dict) and "resources" in p:
            p["resources"] = _with_cached(p["resources"])


def resource_path(path) -> str | None:
    """The absolute path when ``path`` is the cached file of a registered resource (exactly that file: sclab's
    ``resources.name_of``, symlinks resolved), else None. The kernel's path guard lets these through: they live in
    sclab's cache, outside the server's folder."""
    res = _resources()
    if res is None or not isinstance(path, str) or not path or "\x00" in path or "://" in path:
        return None
    name = res.name_of(path)
    return res.path(name) if name is not None and res.is_cached(name) else None


def resource_local(entry: Any) -> Any:
    """A History entry whose File param holds a resource (``<prefix>_resource`` recorded, the resource registered
    here): the param's path is this machine's copy (fetched now outside Pyodide when missing; in Pyodide the app
    fetches it first, resources.get), as the run recorded the path of the machine it ran on."""
    params = entry.get("params") if isinstance(entry, dict) else None
    res = _resources()
    if not isinstance(params, dict) or res is None:
        return entry
    out = params
    for p in file_params(entry.get("step")):
        name = params.get(f"{p.prefix}_resource")
        if not isinstance(name, str) or res.path(name) is None:
            continue
        if not res.is_cached(name) and sys.platform != "emscripten":
            res.get(name, progress=_download_progress(name))
        if res.is_cached(name):
            out = {**out, p.name: res.path(name)}
    return entry if out is params else {**entry, "params": out}


def _download_progress(name: str):
    """sclab's download progress callback (bytes done, total or None) to the host hook, as "Downloading <name>"."""
    if S.progress is None:
        return None
    label = f"Downloading {name}"

    def progress(done, total=None):
        try:
            S.progress(label, int(done), None if total is None else int(total))
        except Exception as e:  # noqa: BLE001 - progress is cosmetic
            if type(e).__name__ == "ConversionError":
                raise KeyboardInterrupt from e

    return progress


def _resource_info(r: dict) -> dict:
    return {**r, "cached": _resources().is_cached(r["name"])}


@method("resources.list")
def resources_list(kind: str | None = None):
    """The registered resources (of File param kind ``kind``, if given): name, url, sha256, filename, kind, license,
    citation, description, size (bytes or None), plugin, and ``cached``. [] for an sclab before dev76."""
    res = _resources()
    if res is None:
        return []
    return [_resource_info(r) for r in res.available(kind)]


@method("resources.info")
def resources_info(name: str):
    """One resource as resources.list gives it, plus ``path``: where its file is (or goes) in sclab's cache. The
    Pyodide worker reads it to download the file itself (resources.get's ``staged``). KeyError for an unknown name."""
    r = _resource(name)
    return {**_resource_info(r), "path": _resources().path(name)}


@method("resources.get")
def resources_get(name: str, staged: str | None = None):
    """Resource ``name``'s local file, downloaded into sclab's cache on first use: ``{"name", "path", "bytes",
    "downloaded"}`` (``path``: the param's value; ``downloaded``: fetched by this call). Progress events "Downloading
    <name>" (bytes, total when known) outside Pyodide. ``staged``: a file the host downloaded (the Pyodide worker):
    its sha256 is checked and it is moved into the cache. ValueError when the sha256 differs (nothing kept)."""
    from pathlib import Path

    res = _resources()
    r = _resource(name)
    path = Path(res.path(name))
    fetched = not path.is_file()
    if fetched and staged:
        import hashlib

        with open(staged, "rb") as f:
            got = hashlib.file_digest(f, "sha256").hexdigest()
        if got != r["sha256"]:
            Path(staged).unlink(missing_ok=True)
            raise ValueError(f"Resource {name!r}: the download has sha256 {got}, not the registered {r['sha256']}")
        path.parent.mkdir(parents=True, exist_ok=True)
        os.replace(staged, path)
    elif fetched:
        if sys.platform == "emscripten":  # sclab's own download needs JSPI: the worker downloads (see above)
            raise RuntimeError(f"Resource {name!r} is not downloaded yet")
        path = res.get(name, progress=_download_progress(name))
    return {"name": name, "path": str(path), "bytes": int(path.stat().st_size), "downloaded": fetched}


# ---- results viewers (sclab dev76 ``Session.result_views``): how a step's results are shown, sclab's or a plugin's


def _view_of(result: str, viewer: str, path: list | None = None):
    """The view object of ``viewer`` for the result ``result`` (its id), then ``path``'s indexes into its groups."""
    from sclab.dataset.processor import viewers

    session = _session()
    pairs = [(r, v) for r, v in viewers.candidates(session.adata, session.processor.steps)
             if r.get("id") == result and v.name == viewer]
    found = viewers.call(session.adata, pairs)
    if not found:
        raise KeyError(f"No view {viewer!r} of result {result!r}")
    meta, view = found[0]
    for i in path or []:
        if not isinstance(view, viewers.Group) or not 0 <= int(i) < len(view.views):
            raise KeyError(f"No view at {list(path)!r} in {viewer!r} of result {result!r}")
        view = view.views[int(i)]
    return meta, view


@method("results.views")
def results_views(step: str | None = None, max_rows: int | None = 1000):
    """The results' views (sclab dev76 ``Session.result_views``): ``[{step, result, entry_index, viewer, label, plugin,
    view}]`` in History order, ``view`` a table (at most ``max_rows`` rows; None: all, ``total_rows`` all of them),
    figure (plotly ``{data, layout}``), markdown or group; NaN as null. ``step`` (name or description): only its.
    [] for an sclab before dev76."""
    session = _session()
    if not hasattr(session, "result_views"):
        return []
    return session.result_views(step, max_rows=None if max_rows is None else int(max_rows))


@method("results.table")
def results_table(result: str, viewer: str, path: list | None = None, format: str = "csv"):
    """A table view in full (the Results tab's "Download all"): the view ``viewer`` of the result ``result`` (its id, as
    results.views gives it), ``path`` its indexes into groups ([]: the view itself). ``format`` "csv": ``{"text",
    "rows", "filename"}`` (``filename``: the view's download name, with .csv); "json": the table view with every row.
    KeyError when there is no such view, TypeError when it isn't a table."""
    from sclab.dataset.processor import viewers

    meta, view = _view_of(result, viewer, path)
    if not isinstance(view, viewers.Table):
        raise TypeError(f"View {viewer!r} of result {result!r} is not a table")
    if format == "json":
        return view.to_json(None)
    df = view.frame()
    name = view.download_name or view.title or meta.get("label") or "table"
    name = re.sub(r"[\\/\x00-\x1f]", "_", str(name))
    if not name.lower().endswith(".csv"):
        name += ".csv"
    return {"text": csv_safe.frame(df).to_csv(index=False, lineterminator="\n"), "rows": int(len(df)), "filename": name}


# ---- plot presets (sclab dev76 ``Session.plot_presets``): named plot states plugins offer while their ``when`` holds


@method("plot.presets")
def plot_presets():
    """The plot presets that apply to the open dataset: ``[{name, label, plot, when, plugin}]``, ``plot`` the plot
    controls as a workflow slot's ``plot`` (the app applies it as a run's). [] for an sclab before dev76."""
    session = _session()
    return session.plot_presets() if hasattr(session, "plot_presets") else []


def _readers() -> dict:
    """The file suffixes sclab reads (``sclab.io.readers``: its own, then the plugins' registered readers):
    ``{"adata": [...], "table": [...], "labels": {suffix: format name}}``, ``labels`` for the plugins' dataset types
    (the size check's Format, plugin_reader); None for an older sclab."""
    try:
        from sclab.io import readers
    except ImportError:
        return None
    adata = readers("adata")
    labels = {r["suffix"]: _plugin_format_label(r, r["suffix"]) for r in adata if r["plugin"] != "sclab"}
    return {"adata": [r["suffix"] for r in adata], "table": [r["suffix"] for r in readers("table")], "labels": labels}


def plugin_reader(path: str):
    """sclab dev77: the plugin's reader (``sclab.io.register_reader``) that read_adata reads the file ``path`` (a path
    or a URL) with, and the suffix it registered: ``(reader, suffix)``; None for sclab's own types (read_adata matches
    those first) and an older sclab. A plugin's type is a file: read in full (a reader declares no view-only read)."""
    try:
        from sclab.io import readers
    except ImportError:
        return None
    name = str(path).split("?", 1)[0].split("#", 1)[0].rstrip("/").rsplit("/", 1)[-1]
    types = readers("adata")
    if os.path.splitext(name)[1] in {r["suffix"] for r in types if r["plugin"] == "sclab"}:
        return None
    found = [r for r in types if r["plugin"] != "sclab" and name.lower().endswith(r["suffix"])]
    if not found:
        return None
    reader = max(found, key=lambda r: len(r["suffix"]))  # the longest suffix, as read_adata picks it
    return reader, reader["suffix"]


def _plugin_format_label(reader: dict, suffix: str) -> str:
    """A plugin's dataset type as the size check names it: "Loom .loom · sclab_loom" (its label, the suffix, the
    plugin)."""
    return f"{reader['label']} {suffix}" + (f" · {reader['plugin']}" if reader["plugin"] else "")


@method("step.run")
@_a_step
def step_run(step: str, params: dict | None = None, slot: str | None = None, qc_filters: dict | None = None):
    """Run a step (from a workflow slot, if given). Returns the new dataset summary, the
    history entry (its "slot" names the slot unless it is the step's first; a Keep / Drop slot's always; None if the
    step recorded none), ``plot``, the plot controls the run asked for (sclab dev75: the step's requests, then its
    slot's ``plot``; None if none; see _ran) and, after Attach Metadata to the cells, ``looks_categorical``: the obs
    columns it added that look like categories (sclab's helper; absent when none). sclab's
    filter_rows with a slot runs that Keep / Drop slot (its values as panel_state kept them, over its defaults;
    ValueError with the panel's reason first), without
    one the selection controls' Keep / Drop (``params`` the selection). While view only, sclab
    refuses the steps that need X loaded (ValueError "Load the data into memory first"). Session.run raises ValueError
    before changing or recording anything for a refused filter_rows and for the column edits (drop_columns, add_column,
    set_categories, to_categorical: "'batch' is the batch key: ...", "unknown columns: [...]", ...): it propagates as it is (dispatch
    answers type "ValueError" with sclab's message) and there is no failed History entry for _raise_if_failed to see.

    Params may hold staged gene sets (_unstage). ``qc_filters`` (QC only): obs column -> the largest value kept, applied
    after QC by _qc_filter. ``done``: the toast of QC with ``qc_filters``, Gene Set Scores, Enrichment, scType and
    Attach gene info."""
    t0 = time.perf_counter()
    kw = {} if slot is None else {"slot": slot}
    label = _STEP_PROGRESS.get(step)
    if label is not None and S.progress is not None:
        kw["progress"] = _step_progress(label)
    session = _session()
    if step == gene_info.STEP and S.adata is not None:
        params = gene_info.prepare(S.adata, params)
    if step == periodic.STEP:  # the panel runs cosinor; a periodogram runs only from a replayed entry
        params = {**(params or {}), "method": "cosinor"}
    params, _ = _as_sclab(step, params)
    params = _gene_table_sources(step, params)
    if expression.pending(S.adata) and step != expression.ROLES_STEP:
        raise ValueError(expression.SET_ROLES_FIRST)
    if S.adata is not None and _lazy_store() is None and expression.may_need_counts(session, step):
        state = session.panel_state(step, params, **({"slot": slot} if slot is not None else {}))
        if needs := expression.counts_reason(session, step, state):
            raise ValueError(needs)
    if step == "qc" and S.adata is not None and _lazy_store() is None:
        # filters that would leave no cells: refused before anything changes (the panel's reason, _qc_panel)
        state = session.panel_state(step, params, **({"slot": slot} if slot is not None else {}))
        if qc_kept({k: p.get("value") for k, p in (state.get("params") or {}).items() if isinstance(p, dict)}) == 0:
            raise ValueError(QC_NO_CELLS)
    _hold_match(step, params, slot)
    _refuse_no_match(session, step, params, slot)
    n = len(session.processor.step_history)
    attach_before = set(S.adata.obs.columns) if step == "attach_metadata" and S.adata is not None else None
    scores_before = set(S.adata.obs.columns) if step == "gene_set_scores" and S.adata is not None else set()
    n_obs_before = None if S.adata is None else S.adata.n_obs
    # which references this step recorded (the Citations tab's Used by); UMAP's presets one at a time, for progress
    with citations.tracking(session), _umap_presets_progress(session) if step == "umap" else contextlib.nullcontext():
        entry, plot = _ran(session.run(step, params, **kw))
    # sclab returns the last new entry; a step that runs another after it (Doublet Detection combines its
    # calls) returns that one: answer with this step's own entry, the first new one
    history = session.processor.step_history
    if len(history) > n + 1:
        entry = dict(history[n])
    _loaded_by_step()
    _raise_if_failed(entry)
    if step == "qc" and S.adata is not None and S.adata.n_obs == 0:
        raise ValueError(QC_NO_CELLS)  # left no cells after all: failed, the app restores the data from before it
    if step == "qc" and qc_filters:
        _qc_filter(session, qc_filters)
    print(f"{step} done in {time.perf_counter() - t0:.1f} s")
    out = {"summary": summary(), "entry": entry, "plot": plot}
    if attach_before is not None and (looks := looks_categorical_columns(S.adata.obs, _attached(attach_before, entry))):
        out["looks_categorical"] = looks  # Attach Metadata's new obs columns the Columns panel offers to make categorical
    if step == "sctype" and (done := sctype_done(entry)):
        out["done"] = done
    elif step == gene_info.STEP and (done := gene_info.done(entry)):
        out["done"] = done
    elif step == "qc" and qc_filters:
        out["done"] = f"QC · {_n(n_obs_before - S.adata.n_obs, 'cell')} removed"
    elif step == "gene_set_scores" and (done := _scores_done(scores_before, entry)):
        out["done"] = done
    elif step == "enrichment" and (done := _enrichment_done(entry)):
        out["done"] = done
    elif step == periodic.STEP and (done := periodic.done(S.adata)):
        out["done"] = done
    elif step == pcs.ENRICH_STEP and (key := (entry or {}).get("params", {}).get("key_added")):
        n = pcs.significant(S.adata, key)
        out["done"] = f"{pcs.ENRICH_TITLE} · {_n(n, 'significant term') if n else 'no significant terms'}"
    return out


def _qc_filter(session, qc_filters: dict) -> None:
    """QC's gene set filters: keep the cells at or below each column's value (sclab's filter_rows, its own History
    entry). ValueError QC_NO_CELLS when none would be left (QC already ran: the app restores)."""
    filters = {column: {"le": value} for column, value in qc_filters.items()}
    if session.selection_count(filters=filters)["reason"] == "No cells left":
        raise ValueError(QC_NO_CELLS)
    with citations.tracking(session):
        entry, _ = _ran(session.run("filter_rows", {"filters": filters}))
    _raise_if_failed(entry)


def _scores_done(before: set, entry: dict | None) -> str | None:
    """Gene Set Scores' toast: "Gene sets · 5 columns added · 2 replaced · 1 genome · 2 sets skipped" (``before``: the obs
    columns before it)."""
    params = (entry or {}).get("params") or {}
    columns = list(params.get("columns") or ())
    if not columns:
        return None
    replaced = sum(c in before for c in columns)
    added = len(columns) - replaced
    skipped = " · ".join(_n(n, what) for n, what in zip(match_on.skip_counts(params), ("genome", "set")) if n)
    tail = f" · {skipped} skipped" if skipped else ""
    if not added:
        return f"Gene sets · {_n(replaced, 'column')} replaced{tail}"
    return f"Gene sets · {_n(added, 'column')} added" + (f" · {replaced:,} replaced" if replaced else "") + tail


def _attached(before: set, entry: dict | None) -> set:
    """The obs columns Attach Metadata wrote: new ones (a name taken gets a suffix), and with Overwrite the table's
    columns it replaced (``before``: the obs columns before the run)."""
    p = (entry or {}).get("params") or {}
    named = {str(c) for c in (p.get("columns") or [])} if p.get("overwrite") and (p.get("target") or "obs") == "obs" else set()
    return (set(S.adata.obs.columns) - before) | named


def _loaded_by_step() -> None:
    """The step Layer roles loaded a view-only dataset: its store is no longer needed (an .h5ad's file: sclab's load_x
    closed it)."""
    if S.store is not None and S.session is not None and S.session.bytes_to_load is None:
        _close_store(S.live)


# steps whose runs report progress (sclab dev48: Session.run(progress=cb), cb(i, n)), by the label of the job's sub-line.
# Only the label goes to the host, with the numbers: the app writes "<label> · i of n" (a str made here could lie above
# 2 GB of the heap, see dispatch_to; these constants are made at import)
_STEP_PROGRESS = {"guided_pseudotime": "Fitting path"}  # Principal curve Open: one call per initialisation


def _step_progress(label: str):
    """Session.run's progress callback: to the host hook. Cancel's interrupt landing inside the call into JS surfaces as a
    ConversionError: raised as the KeyboardInterrupt it was (raising from the callback cancels the run)."""

    def progress(i: int, n: int):
        try:
            S.progress(label, int(i), int(n))
        except Exception as e:  # noqa: BLE001 - progress is cosmetic
            if type(e).__name__ == "ConversionError":
                raise KeyboardInterrupt from e
            print(f"progress hook: {type(e).__name__}: {e}", file=sys.stderr)

    return progress


# the job card's line per UMAP preset ("UMAP · tight · 2 of 3"): made at import, as _STEP_PROGRESS
_UMAP_LABELS = {n: f"UMAP · {n}" for n in ("tightest", "tight", "default", "loose", "loosest", "custom")}


@contextlib.contextmanager
def _umap_presets_progress(session):
    """sclab's UMAP computes every preset of Keep alt-preset UMAPs in one ``compute`` call (dev123, no progress
    callback): here that call's work runs once per preset, each reported before it starts."""
    try:
        step = expression.find_step(session, "umap")
        compute = step.compute
    except (KeyError, AttributeError):
        yield
        return

    def each(fn, *args, **kwargs):
        runs = args[0] if args else None
        if S.progress is None or not isinstance(runs, list) or len(runs) < 2:
            return (yield from compute(fn, *args, **kwargs))

        def one_by_one(adata, runs, **kw):
            for i, run in enumerate(runs):
                _step_progress(_UMAP_LABELS.get(run["name"], "UMAP"))(i + 1, len(runs))
                fn(adata, [run], **kw)

        return (yield from compute(one_by_one, *args, **kwargs))

    step.compute = each  # this run's only
    try:
        yield
    finally:
        del step.compute


def _ran(result: dict | None) -> tuple[dict | None, dict | None]:
    """Session.run / run_action's result (sclab dev75: always a dict, the new History entry plus ``"plot"``; only
    ``{"plot": ...}`` when nothing was recorded) as (the entry, None without a ``step``: no History entry; the plot the
    run asked for, PLOT_KEYS as a slot's ``plot``, the slot's merged in, None if none)."""
    result = dict(result or {})
    plot = result.pop("plot", None) or None
    return (result if "step" in result else None), plot


class StepFailed(RuntimeError):
    """A step recorded a failed run (Session.run returns it instead of raising)."""


def _raise_if_failed(entry):
    if entry and entry.get("status") == "failed":
        raise StepFailed(entry.get("error") or f"{entry.get('step')} failed")


# actions that report progress (sclab dev49: Session.run_action(progress=cb)), as _STEP_PROGRESS
_ACTION_PROGRESS = {("guided_pseudotime", "preview_order"): "Fitting path"}  # Principal curve Open, as its run


@method("step.action")
@_a_step
def step_action(step: str, action: str, params: dict | None = None):
    """A step's action button. While view only, sclab refuses dropping cells (ValueError). A preview (Guided
    Pseudotime's preview_order, preview_fits) or a plot-only action records no history: ``entry`` is None. ``plot``:
    the plot controls the action asked for (as step.run's), None if none."""
    kw = {}
    label = _ACTION_PROGRESS.get((step, action))
    if label is not None and S.progress is not None:
        kw["progress"] = _step_progress(label)
    session = _session()
    with citations.tracking(session):
        entry, plot = _ran(session.run_action(step, action, params, **kw))
    _raise_if_failed(entry)
    return {"summary": summary(), "entry": entry, "plot": plot}


@method("dataset_info.get")
def dataset_info_get(by: str | None = None, columns: list | None = None, registry: dict | None = None):
    """The dataset info editor's data (docs/contracts/dataset-info.md; sclab_web.dataset_info.get): sclab's
    ``Session.dataset_info()`` (info, checklist, cellxgene, fields, suggested) plus ``suggest``, ``row_columns``, ``by``
    (``by`` if a row column, else sample_id, then batch) and ``samples`` (per row, ``columns``' values or "mixed").
    ``registry``: the Genomes page's document (docs/contracts/genomes.md), handed to sclab's checks and genome guesses
    when this sclab takes one. Edits go through ``step.run`` of the step ``dataset_info`` (``{"info": {...}}``)."""
    return dataset_info.get(_session(), by, columns, registry)


@method("genomes.features")
def genomes_features():
    """Whether this sclab has ``sclab.genomes`` (sclab_web.genomes.features)."""
    return genomes.features()


@method("genomes.presets")
def genomes_presets():
    """sclab's built-in organisms, genomes and annotation releases (``presets().to_dict()``)."""
    return {"registry": genomes.presets()}


@method("genomes.load")
def genomes_load(doc: dict):
    """The user's entries merged over the built-ins (sclab_web.genomes.load): ``{"registry", "errors"}``."""
    return genomes.load(doc)


@method("genomes.check")
def genomes_check(doc: dict, section: str, entry: dict):
    """One entry's problems as sclab sees them (sclab_web.genomes.check): ``{"error", "patterns"}``."""
    return genomes.check(doc, section, entry)


@method("genomes.count")
def genomes_count(patterns: list):
    """How many genes of the open dataset the gene ID ``patterns`` match (sclab_web.genomes.count)."""
    return genomes.count(patterns, S.adata)


@method("genomes.sniff")
def genomes_sniff(name: str, head: str, doc: dict | None = None):
    """The taxon, build and ID prefix an annotation file's head says (sclab_web.genomes.sniff)."""
    return genomes.sniff(name, head, doc)


@method("genomes.guess")
def genomes_guess(doc: dict | None = None, ids: list | None = None, header: dict | None = None):
    """``guess_genomes`` with the user's registry: of a file's gene ``ids`` (and GTF/GFF ``header``), else of the open
    dataset (sclab_web.genomes.guess): ``{"guesses": [...]}``."""
    return {"guesses": genomes.guess(doc, S.adata if ids is None else None, ids, header)}


@method("genomes.detect_prefixes")
def genomes_detect_prefixes(registry: dict | None = None, reference: str | None = None):
    """The genome prefixes of the open dataset's gene names (sclab_web.genomes.detect_prefixes), and what a split would
    write (split_preview): ``{"rows", "name_column", "id_column", "n_id_fallback"}``."""
    rows = genomes.detect_prefixes(registry, S.adata, reference)
    return {"rows": rows, **genomes.split_preview(S.adata if rows else None, rows)}


@method("genomes.summary")
def genomes_summary(doc: dict, reference: str, gene_tables: dict | None = None):
    """How the open dataset's genes split over a reference's components (sclab_web.genomes.summary:
    ``assign_summary``, by the components' ``gene_tables`` where given, else their ID patterns): ``{"available",
    "rows", "total"}`` or ``{"available", "error"}``."""
    return genomes.summary(doc, reference, S.adata, gene_tables)


@method("genomes.gene_ids")
def genomes_gene_ids(path: str | None = None, text: str | None = None):
    """A construct's GTF / GFF3 gene ids (sclab_web.genomes.gene_ids: ``gtf_gene_ids``) of a Files ``path``, or of the
    file's ``text``: ``{"ids"}``. ValueError with the reason when it can't be read."""
    from . import files

    try:
        return {"ids": genomes.gene_ids(text.encode() if text is not None else files.localize(path))}
    except (OSError, UnicodeError) as e:
        raise ValueError(str(e)) from None


@method("gene_sets.validate")
def gene_sets_validate(items: list):
    """``sclab.gene_sets.validate`` of each gene set or collection: ``{"errors": [message | None]}``."""
    return {"errors": genomes.set_errors(items)}


@method("gene_sets.parse")
def gene_sets_parse(text: str):
    """A pasted gene list (``sclab.gene_sets.parse_gene_list``): ``{"genes"}``."""
    return {"genes": genomes.parse_list(text)}


@method("gene_sets.match")
def gene_sets_match(genes: list, var_names: list | None = None, by_gene_id: bool = True, key: str | None = ""):
    """Which ``var_names`` (None: the open dataset's) a gene list names (``sclab.gene_sets.match``):
    ``{"matched", "unmatched"}``. The open dataset's genes are matched as the steps match them: on ``var[key]``, the
    step's "Match on" (None: the var_names; "", not known yet: sclab's ``match_key`` of the list; ``by_gene_id`` False:
    the var_names), and then ``"key"`` names that column; ``matched`` are var_names either way."""
    used = ids = None
    if var_names is None:
        adata = _adata()
        var_names = [str(v) for v in adata.var_names]
        if by_gene_id:
            used = genomes.match_key(adata, genes) if key == "" else key
        if used and used in adata.var.columns:
            ids = genomes.match_ids(adata, used)
        else:
            used = None
    return {**genomes.match_list(genes, var_names, ids), **({"key": used} if used else {})}


@method("gene_sets.go")
def gene_sets_go(gaf: str, obo: str, component: str | None = None, gaf_name: str | None = None, obo_name: str | None = None):
    """GO collections BP, MF, CC from a GAF and go.obo of Files (sclab_web.genomes.go_sets: ``read_obo``, ``read_gaf``,
    ``go_collections``). Progress "Reading <file>" in bytes of each file. ValueError with the reason when they give
    no sets."""
    from . import files

    last = [0.0]

    def progress(label: str, done: int, total: int):
        now = time.perf_counter()
        if S.progress is None or (now - last[0] < 0.1 and done < total):
            return
        last[0] = now
        S.progress(label, int(done), int(total))

    try:
        return genomes.go_sets(files.localize(gaf), files.localize(obo), component, gaf_name, obo_name, progress)
    except (OSError, UnicodeError) as e:
        raise ValueError(str(e)) from None


@method("dataset_info.samples")
def dataset_info_samples(by: str, columns: list | None = None):
    """The Samples tab's rows for row column ``by`` (sclab_web.dataset_info.samples): each row's key (as sclab's
    mappings match it) and cell count, and per column each row's value, ``{"mixed": n, "missing": m}`` or None."""
    return dataset_info.samples(_session().adata, by, columns)


def _view_only() -> bool:
    """The open dataset is in view only (X not read): not signed again (that reads every value from its file)."""
    adata = _adata()
    return bool(getattr(adata, "isbacked", False) or (S.live is not None and S.live.store is not None))


@method("lineage.read")
def lineage_read(refresh: bool = False):
    """The open dataset's lineage record (sclab's ``uns["sclab"]["lineage"]``; docs/contracts/datasets-page.md):
    ``{"record"}``, None without one. ``refresh``: signed again first (sclab.lineage.refresh; not in view only)."""
    return {"record": lineage.read(_adata(), bool(refresh) and not _view_only())}


@method("lineage.write")
def lineage_write(record: dict):
    """An entry's lineage ``record`` made the open dataset's (sclab_web.lineage.write: validated, stored, signed again
    unless view only): ``{"record"}`` as stored. ValueError for a record sclab's validate refuses."""
    return {"record": lineage.write(_adata(), record, refresh=not _view_only())}


@method("lineage.save_as")
def lineage_save_as(name: str | None = None):
    """Save under a new name (sclab.lineage.save_as): the open dataset gets a new lineage id derived ("processed")
    from its previous one, named ``name``. ``{"record"}``."""
    return {"record": lineage.save_as(_adata(), name)}


@method("table.columns")
def table_columns(path: str, on: str | None = None):
    """The Datasets page's column picker: the cell table at ``path`` (a library path, as Attach Metadata's ``path``)
    matched to the open dataset's cells on ``on`` (None: the column holding the most cell names); per other column
    its type tag, sample values, and whether the dataset has it with other values (sclab_web.lineage.table_columns).
    An unreadable table raises ValueError with the reason."""
    from sclab.io import read_table

    try:
        table = read_table(path)
    except (OSError, ImportError, ValueError) as e:
        raise ValueError(_table_error(e, path)) from None
    import os

    import pandas as pd

    if not isinstance(table.index, pd.RangeIndex):
        table = table.reset_index()
    return {"name": os.path.basename(path), **lineage.table_columns(_adata(), table, on)}


@method("selection.store")
def selection_store(indices: list):
    """Store an arbitrary cell selection (several shapes, log axes: "as mask") in the dataset for filter_rows /
    apply_label: ``indices`` the selected cells' positions in obs order. Returns ``{"id"}`` (sclab dev50
    Session.store_selection: a new id per call, saved in uns["sclab"]["selections"]; pass it as params["mask"])."""
    import numpy as np

    session = _session()
    mask = np.zeros(session.adata.n_obs, dtype=bool)
    idx = np.asarray(indices, dtype=np.int64)
    if idx.size and (idx.min() < 0 or idx.max() >= mask.size):
        raise ValueError(f"cell index out of range (n_obs {mask.size})")
    mask[idx] = True
    return {"id": session.store_selection(mask)}


@method("selection.masks")
def selection_masks():
    """The stored cell masks (``selection.store``: uns["sclab"]["selections"] entries of type "mask") as the selected
    cells' positions, ``{"masks": {id: [i, ...]}}``. A replay of History in the other backend stores them again (new
    ids) before the entries that name them."""
    import numpy as np

    if S.adata is None:
        raise RuntimeError("No dataset is open")
    uns = S.adata.uns.get("sclab") if hasattr(S.adata.uns, "get") else None
    sel = (uns.get("selections") if isinstance(uns, dict) else None) or {}
    out = {}
    for key, v in sel.items():
        if isinstance(v, dict) and v.get("type") == "mask" and v.get("mask") is not None:
            out[str(key)] = [int(i) for i in np.flatnonzero(np.asarray(v["mask"], dtype=bool))]
    return {"masks": out}


@method("selection.count")
def selection_count(filters: dict | None = None, shape: dict | None = None, mask: str | None = None, drop: bool = False, **negated):
    """Dry run of filter_rows (sclab dev50 Session.selection_count): ``{"selected", "kept", "reason"}``, reason None,
    "No cells left", "Load the data into memory first" (counts still given), or a missing column / selection.
    ``negated``: the selection's "not" (a keyword Python can't name; sclab dev112)."""
    return _session().selection_count(filters=filters, shape=shape, mask=mask, drop=bool(drop), **negated)


@method("session.replay")
@_a_step
def session_replay(entries: list):
    """Apply recorded history entries to the open dataset, after a reopen or a restore point.
    ``entries``: the whole history, or only the entries still to apply. Failed and cancelled
    entries are skipped. Stops at the first failing step (RuntimeError)."""
    from sclab import read_step_history

    if not expression.pending(S.adata):  # view only for want of roles: a replayed Layer roles loads the data
        _need_loaded()
    session = _session()
    # sclab replays a whole history and checks that what already ran matches its start; the host
    # may send only the entries still to apply (one at a time, for "Replaying 2/3"), so prepend
    # the history the dataset already has unless the entries already include it.
    done = read_step_history(session.adata)
    entries = [resource_local(_file_renamed(e)) for e in entries]
    # what already ran as the dataset records it (its match counts may differ from the host's: _compared)
    entries = list(done) + (list(entries[len(done):]) if _starts_with(entries, done) else list(entries))
    # the earlier Attach gene info (this app's own step, before sclab's): its entries to apply as sclab's
    entries = entries[: len(done)] + [resource_local(_file_renamed(gene_info.legacy(e))) for e in entries[len(done):]]
    t0 = time.perf_counter()
    if any(e.get("step") == _START_OVER for e in entries[len(done):]):
        _replay_start_over(session, entries[len(done):])
        _hold_replayed(session, entries[len(done):])
        print(f"Replayed {len(entries) - len(done)} steps in {time.perf_counter() - t0:.1f} s")
        return summary()
    with citations.replaying(session) as on_step, periodic.replaying():
        try:
            session.replay(entries, on_step=on_step)
        except ValueError as e:  # an entry recorded with an R backend while R is off (sclab dev76): UsesR
            if SCLAB_R_OFF in str(e):
                raise UsesR(_r_text(str(e))) from e
            raise
    _hold_replayed(session, entries[len(done):])
    _loaded_by_step()
    print(f"Replayed {len(entries)} steps in {time.perf_counter() - t0:.1f} s")
    return summary()


_START_OVER = "Started over"  # sclab_web.start_over.STEP


def _replay_start_over(session, todo: list) -> None:
    """Replay ``todo`` (entries past the dataset's History) when one is a start over: its kept columns joined again
    from this process's stash or their file (start_over.replay; KeptGone when neither is there), the others through
    sclab, in order."""
    from sclab import read_step_history

    from . import start_over

    for e in todo:
        if (e.get("status") or "success") != "success":
            continue
        if e.get("step") == _START_OVER:
            shape = tuple(int(x) for x in session.adata.shape)
            start_over.replay(session.adata.obs, e.get("params") or {})
            session.processor.append_to_step_history(_START_OVER, dict(e.get("params") or {}), "success", None, shape)
            continue
        with citations.replaying(session) as on_step, periodic.replaying():
            try:
                session.replay(list(read_step_history(session.adata)) + [e], on_step=on_step)
            except ValueError as err:
                if SCLAB_R_OFF in str(err):
                    raise UsesR(_r_text(str(err))) from err
                raise
    _loaded_by_step()


def file_params(step: Any) -> list:
    """The File params (sclab dev74 ``schema.File``) of the open session's step ``step`` (its name or its History
    description), from its schema; [] without a session, for an unknown step, or an sclab without File."""
    try:
        from sclab.dataset.processor import schema
    except ImportError:  # pragma: no cover
        return []
    kind = getattr(schema, "File", None)
    if kind is None or S.session is None or not isinstance(step, str) or not step:
        return []
    if step == gene_info.LEGACY_TITLE:  # this app's earlier step, replayed as sclab's (gene_info.legacy)
        step = gene_info.TITLE
    try:
        st = expression.find_step(S.session, step)
    except Exception:  # noqa: BLE001 - not a step here: the call itself says so
        return []
    params = getattr(st, "params", None) or getattr(getattr(st, "step", None), "params", None) or ()
    return [p for p in params if isinstance(p, kind)]


def _file_renamed(entry: Any) -> Any:
    """A History entry whose File param names a library file renamed since the run (files.py: the path carries the
    current name and the same fingerprint): its ``<prefix>_file`` record follows the path, so sclab's replay compares
    what it records now with what it recorded then (the same contents: the fingerprint and sha256 agree)."""
    params = entry.get("params") if isinstance(entry, dict) else None
    if not isinstance(params, dict):
        return entry
    out = params
    for p in file_params(entry.get("step")):
        r = files.ref(params.get(p.name))
        name, sha = params.get(f"{p.prefix}_file"), params.get(f"{p.prefix}_sha256")
        if r is not None and isinstance(name, str) and name != r[1] and sha == r[0]:
            out = {**out, f"{p.prefix}_file": r[1]}
    return entry if out is params else {**entry, "params": out}


# what a gene list step records about the data it ran on (sclab dev121): not compared, as sclab's replay
_MATCH_COUNTS = ("n_listed", "n_matched")


def _compared(step, params) -> dict:
    """A History entry's params without the match counts, and without a None ``gene_key`` (the var_names, as an entry
    recorded before it). Gene Set Scores' ``columns`` and ``skipped`` also depend on the data (sclab dev126)."""
    scores = str(step or "").lower().replace(" ", "_") == "gene_set_scores"
    drop = (*_MATCH_COUNTS, "columns", "skipped") if scores else _MATCH_COUNTS
    return {k: v for k, v in (params or {}).items() if k not in drop and not (k == match_on.KEY and v is None)}


def _starts_with(entries: list, done: list) -> bool:
    key = lambda e: (e.get("step"), json.dumps(_compared(e.get("step"), e.get("params")), sort_keys=True, default=str))  # noqa: E731
    return len(entries) >= len(done) and all(key(a) == key(b) for a, b in zip(entries, done))


@method("citations.list")
def citations_list(hosted: dict | None = None):
    """The references of the open dataset for the Citations tab (sclab_web.citations): ``{entries, count, steps}``.
    ``hosted``: the app's hosted gene tables by file fingerprint ({sha256: {id, name, source, license, citation, url}},
    from Files): the ones Attach gene info read are listed under Data."""
    from . import viewer_temp

    return citations.listing(_adata(), hosted, viewer_temp.citations())


@method("dataset.example")
def dataset_example(id: str, name: str, source: str, source_url: str, license: str, license_url: str, citation: str):
    """Mark the open dataset as the deploy's example ``id`` (demo/demo.json's fields): kept in its uns, so the mark and
    its Data reference go wherever the data goes (browser copies, restore points, the kernel, an export). Marking it
    again replaces the mark. ``{example}``: the fields as summaries carry them."""
    fields = {"id": id, "name": name, "source": source, "source_url": source_url, "license": license, "license_url": license_url, "citation": citation}
    return {"example": citations.set_example(_adata(), fields)}


@method("citations.export")
def citations_export(format: str = "bibtex", hosted: dict | None = None):
    """All of them as one ``bibtex``, ``ris`` or ``text`` string, in the tab's order (``hosted`` as citations.list)."""
    from . import viewer_temp

    return citations.export(_adata(), format, hosted, viewer_temp.citations())


@method("session.code")
def session_code(names: dict | None = None):
    """The Python script that reproduces the analysis (same as the dashboard's). Library files (files.py) read by their
    plain name (``names``: the current names by sha256, sent by the browser's worker), with their sha256 in a comment."""
    return {"code": files.code_names(expression.code(_session().to_code(), S.adata), names)}


# ---------------------------------------------------------------- size check after QC
# The peak memory of the rest of the active workflow, from sclab's per-step estimate
# (Session.estimate, dev26+: peak memory above the current usage while the step runs).


class _Shape:
    """A sparse matrix as sclab's estimate reads it: its stored values (and shape) only."""

    def __init__(self, nnz: int, shape: tuple[int, int] = (0, 0)):
        self.nnz = int(nnz)
        self.shape = shape


class _WithGraph:
    """The open AnnData as a later step will see it: plus a kNN graph of ``edges`` edges
    (shape only; nothing is allocated). Every other attribute is the real data's."""

    def __init__(self, adata, edges: int):
        self._adata = adata
        self.obsp = {"connectivities": _Shape(edges)}
        self.uns = {}

    def __getattr__(self, name):
        return getattr(self._adata, name)


# Stored values of Neighbors' connectivities per cell and neighbor: the union of each cell's
# k nearest neighbors with the cells that have it among theirs, so between (k-1)/k and
# 2(k-1)/k. sclab's Neighbors (dev26, defaults, k=20) gave 1.37 on 20k synthetic cells with
# 8 groups; 1.5 leaves room for less mutual neighborhoods.
_EDGES_PER_NEIGHBOR = 1.5
_GRAPH_STEPS = ("umap", "cluster")


def _remaining_slots(session, after: str) -> list[dict]:
    """The slots that run after ``after``'s first slot: the active workflow's slots in its
    order whose condition holds and whose step can run here; without a workflow, sclab's
    pipeline steps after it."""
    listed = session.steps()
    slots = [
        {"step": st["name"], "slot": sl["id"], "label": sl["label"], "index": sl["index"], "first": i == 0, "schema": st}
        for st in listed
        for i, sl in enumerate(st.get("slots") or [])
        if sl["active"] and st["available"]
    ]
    if not slots:  # no workflow: the pipeline steps in sclab's order
        slots = [
            {"step": st["name"], "slot": None, "label": st["label"], "index": st["order"], "first": True, "schema": st}
            for st in listed
            if st.get("pipeline") and st["available"]
        ]
    slots.sort(key=lambda s: s["index"])
    at = next((i for i, s in enumerate(slots) if s["step"] == after), None)
    return slots[at + 1 :] if at is not None else slots


def _slot_params(session, s: dict) -> dict:
    """The values a run of the slot would use: its panel's (the user's changes, the slot's defaults)."""
    if s["slot"] is None or s["first"]:
        state = session.panel_state(s["step"])
    else:
        state = session.panel_state(s["step"], slot=s["slot"])
    return {k: p.get("value") for k, p in state["params"].items()}


def _graph_edges(adata) -> int:
    key = adata.uns.get("neighbors", {}).get("connectivities_key", "connectivities")
    M = adata.obsp[key] if key in adata.obsp else None
    return int(getattr(M, "nnz", 0) or 0) if M is not None else 0


class _ShapeOnly:
    """An AnnData of a given shape and stored values for sclab's estimate, which reads shapes only
    (cells, genes, nnz of the matrix, the layers, ``uns``): nothing is allocated."""

    def __init__(self, n_obs: int, n_vars: int, nnz: int):
        import pandas as pd

        self.shape = (int(n_obs), int(n_vars))
        self.n_obs, self.n_vars = self.shape
        self.X = _Shape(nnz, self.shape)
        self.layers, self.uns, self.obsp = {}, {}, {}
        self.obs = pd.DataFrame(index=range(0))
        self.var = pd.DataFrame(index=range(0))


def _default_hvg_methods() -> int | None:
    """How many HVG methods Preprocess starts with (its ``hvg_methods`` default), None if unknown."""
    try:
        import inspect

        from sclab.preprocess import preprocess

        d = inspect.signature(preprocess).parameters["hvg_methods"].default
        return 1 if isinstance(d, str) else len(d)
    except Exception:  # noqa: BLE001 - a sclab without it: the row says "about"
        return None


@method("estimate.shape")
def estimate_shape(n_obs: int, n_vars: int, nnz: int):
    """Preprocess's extra peak memory on a dataset of this shape, without and with "Keep only
    HVGs" (``subset_hvg``): the size check before opening, when only the file's headers are known.

    Preprocess on ``nnz`` stored values in X (the cap's share for a raw 10x file), sclab's own
    estimate on a shape-only AnnData. The HVG numbers assume the Standard workflow's methods and
    sclab's default N top genes (the estimate's basis says so). ``n_top_genes``: the genes each method
    keeps (at most the gene count); with several methods in a union, up to that times the methods
    stay. Any may be None (no model, or a sclab without it)."""
    from sclab import estimate as sclab_estimate

    adata = _ShapeOnly(n_obs, n_vars, nnz)
    plain = sclab_estimate("preprocess", {}, adata)
    kept = sclab_estimate("preprocess", {"subset_hvg": True}, adata)
    try:
        from sclab import estimate_n_hvg

        # one method: its N top genes (sclab's default when none is set)
        n_top = int(estimate_n_hvg({"subset_hvg": True, "hvg_methods": ["seurat"]}, adata.n_vars)[0])
    except Exception:  # noqa: BLE001 - a sclab without it: the count is left out
        n_top = None
    return {
        "n_methods": _default_hvg_methods(),
        "memory_bytes": plain.get("memory_bytes"),
        "hvg_memory_bytes": kept.get("memory_bytes"),
        "n_top_genes": n_top,
        "basis": plain.get("basis") or "",
        "hvg_basis": kept.get("basis") or "",
    }


@method("estimate.pipeline")
def estimate_pipeline(after: str = "qc", heap_bytes: int | None = None):
    """Peak memory of the steps still to run after ``after`` (a step name, "qc"): each slot of
    the active workflow after it, estimated by sclab without running it.

    ``heap_bytes``: the memory in use now (the host's measure: in Pyodide the heap's allocated
    bytes, not the wasm memory size, which never shrinks). ``peak_bytes`` = ``heap_bytes`` plus
    the largest step extra, since sclab's estimate is the peak above the usage before the step.

    Approximations, on the data as it is now (right after QC):
    - The heap is taken as constant across the steps. What they add to the data (embeddings,
      the kNN graph, a normalized X next to the counts) is left out; each step's own peak is
      far larger than what the earlier ones leave behind.
    - Steps reading outputs not computed yet: PCA and Integration read the highly variable
      genes (``mask_var``), which Preprocess has not marked yet, so sclab counts every gene:
      an upper bound, small next to Preprocess either way. UMAP and Cluster read the kNN
      graph: before Neighbors it has no edges, so the estimate uses a planned graph of
      cells x n_neighbors (the preceding Neighbors slot's value) x 1.5 edges ("projected").
    - Steps sclab has no model for (Subsample, Transfer metadata, ...) count as 0.
    """
    from sclab import estimate as sclab_estimate

    session = _session()
    adata = session.adata
    n_neighbors = 20
    out = []
    for s in _remaining_slots(session, after):
        name = s["step"]
        try:
            params = _slot_params(session, s)
        except Exception:  # noqa: BLE001 - a panel that can't be built: the step's own values
            params = None
        if name == "neighbors" and params:
            n_neighbors = int(params.get("n_neighbors") or n_neighbors)
        projected = False
        try:
            if name in _GRAPH_STEPS and _graph_edges(adata) == 0:
                edges = round(adata.n_obs * n_neighbors * _EDGES_PER_NEIGHBOR)
                est = sclab_estimate(name, params, _WithGraph(adata, edges))
                projected = True
            else:
                est = session.estimate(name, params)
        except Exception as e:  # noqa: BLE001 - one step's estimate failing must not hide the others
            est = {"memory_bytes": None, "seconds_hint": None, "basis": f"no estimate: {type(e).__name__}"}
        out.append(
            {
                "step": name,
                "slot": s["slot"],
                "label": s["label"],
                "memory_bytes": est.get("memory_bytes"),
                "seconds_hint": est.get("seconds_hint"),
                "basis": est.get("basis") or "",
                "projected": projected,
            }
        )
    known = [r for r in out if r["memory_bytes"] is not None]
    top = max(known, key=lambda r: r["memory_bytes"], default=None)
    extra = top["memory_bytes"] if top else None
    return {
        "after": after,
        "n_obs": int(adata.n_obs),
        "steps": out,
        "heap_bytes": heap_bytes,
        "peak_extra_bytes": extra,
        "peak_step": top["label"] if top else None,
        "peak_bytes": None if extra is None or heap_bytes is None else int(heap_bytes) + int(extra),
    }


# ---------------------------------------------------------------- results
# Web-side registry, one kind for now: "de", sclab.tools.de's ``uns[key] = {"params", "table"}``
# (one long table: contrast, [cell_identity], gene, logFC, score, pval, padj, mean_cnd, mean_ref,
# pct_cnd, pct_ref, then the method's own columns). When sclab's results registry lands, only
# _find_results changes.

# entity type per column: "gene" (clickable), "number", "text"
_DE_KINDS = {"gene": "gene", "contrast": "text", "cell_identity": "text"}


def _temp_entry(key: str):
    """A temporary result's entry (the viewer tier, viewer_temp.py), else None."""
    if not str(key).startswith("temporary:"):
        return None
    from . import viewer_temp

    t = viewer_temp.TEMP.get(str(key))
    return t["entry"] if t else None


def _de_table(key: str):
    import pandas as pd

    entry = _temp_entry(key) or (S.adata.uns.get(key) if S.adata is not None else None)
    if not (isinstance(entry, dict) and "params" in entry and "table" in entry):
        raise KeyError(f"No result {key!r}")
    t = entry["table"]
    if not isinstance(t, pd.DataFrame):
        t = pd.DataFrame(t)
    return entry, t


def _plain(v):
    """JSON-safe scalar: NaN/inf -> None, numpy -> Python."""
    import math

    import numpy as np

    if isinstance(v, np.generic):
        v = v.item()
    if isinstance(v, float) and not math.isfinite(v):
        return None
    return v


def _registry_tables() -> dict[str, dict] | None:
    """sclab's results registry (dev26+): the uns keys of its table results -> their record
    (``history`` index, ``created``). None before dev26 (the scan below decides alone)."""
    try:
        from sclab import read_results
    except ImportError:
        return None
    try:
        recs = read_results(S.adata)
    except Exception:  # noqa: BLE001
        return None
    out = {}
    for r in recs:
        loc = r.get("location") or {}
        if r.get("kind") == "table" and isinstance(loc.get("uns"), str):
            out[loc["uns"]] = r
    return out


def _find_results() -> list[dict]:
    out = []
    if S.adata is None:
        return out
    hist = []
    try:
        from sclab import read_step_history

        hist = read_step_history(S.adata)
    except Exception:  # noqa: BLE001
        pass
    registry = _registry_tables()
    dot_rows = _dot_rows()
    keys = list(registry) if registry is not None else list(S.adata.uns.keys())
    from . import viewer_temp

    temp = viewer_temp.TEMP  # the viewer tier's temporary results: listed first
    for key in [*temp, *keys]:
        entry = temp[key]["entry"] if key in temp else S.adata.uns.get(key)
        if not (isinstance(entry, dict) and "params" in entry and "table" in entry):
            continue
        try:
            _, t = _de_table(str(key))
        except Exception:  # noqa: BLE001
            continue
        if "contrast" not in t.columns or "gene" not in t.columns:
            continue
        # read back from a file, lists are arrays
        p = {k: v.tolist() if hasattr(v, "tolist") else v for k, v in entry["params"].items()}
        rec = (registry or {}).get(key)
        hid = rec.get("history") if rec else None
        if hid is None:
            # before the registry: the last DE entry whose key_added (or default) is this key
            for i, h in enumerate(hist):
                hp = h.get("params") or {}
                if h.get("status", "success") == "success" and (hp.get("key_added") == key or (
                        "Differential" in str(h.get("step")) and key.startswith("differential_expression"))):
                    hid = i
        if hid is not None and not (0 <= hid < len(hist)):
            hid = None
        tested = [str(c) for c in dict.fromkeys(t["contrast"].astype(str))]
        # contrasts the params asked for but the table lacks (pseudobulk skips groups with too few cells)
        ref = str(p.get("reference_group", "rest"))
        expected = [f"{c}_vs_{ref}" for c in (p.get("condition_group") or []) if str(c) != ref]
        skipped = [{"group": c, "reason": None} for c in expected if c not in tested]
        if key in temp and "contrasts" in temp[key]:  # a viewer pseudobulk run: every contrast asked, why left out
            expected, skipped = temp[key]["contrasts"], temp[key]["skipped"]
        identities = sorted(map(str, t["cell_identity"].dropna().unique())) if "cell_identity" in t.columns else []
        if key in temp:
            hid, rec = None, {"created": temp[key]["time"]}
        out.append({
            "key": str(key),
            "kind": "de",
            **({"temporary": True} if key in temp else {}),
            "dot_rows": dot_rows.get(str(key), {}),
            "name": temp[key]["name"] if key in temp else _de_label(str(key), p, (hist[hid].get("params") or {}) if hid is not None else {}),
            "params": {k: _plain(v) if not isinstance(v, (dict, list)) else v for k, v in p.items() if k != "versions"},
            "history_id": hid,
            # ISO end time of the history entry that wrote it, when known
            "time": (hist[hid].get("time") if hid is not None else None) or (rec or {}).get("created"),
            # every contrast in params order (tested ones first if params give none)
            "groups": [c for c in expected if c in tested or any(k["group"] == c for k in skipped)] + [c for c in tested if c not in expected],
            "skipped": skipped,
            **({"samples": temp[key]["samples"]} if key in temp and temp[key].get("samples") else {}),
            "identities": identities,
            "n_rows": int(len(t)),
            "columns": [{"name": str(c), "kind": _DE_KINDS.get(str(c), "number" if t[c].dtype.kind in "fiu" else "text")}
                        for c in t.columns if c not in ("contrast", "cell_identity")],
        })
    out.extend(_enrichment_results(hist, keys))
    if (found := pcs.result_info(S.adata, hist)) is not None:
        out.append(found)
    out.extend(_sctype_results(hist, {r["key"] for r in out}))
    try:
        if (found := periodic.result_info(S.adata, hist)) is not None:
            out.append(found)
    except Exception as e:  # noqa: BLE001 - a malformed entry must not hide the other results
        print(f"Could not read the result {periodic.KEY!r}: {type(e).__name__}: {e}", file=sys.stderr)
    return out


def _de_label(key: str, params: dict, step_params: dict) -> str:
    """A DE result's label: the user's name, else "DE · <group> · <method>" (_run_label)."""
    default = " · ".join(str(x) for x in ("DE", params.get("group_key"), params.get("method")) if x)
    return _run_label("differential_expression", key, params, step_params, default)


def _run_label(base: str, key: str, params: dict, step_params: dict, default: str) -> str:
    """A result's label. sclab stores a run under <base>[_<name>], numbered _<n> when taken: the user's name (the
    step's "name" param, else read from the key), else ``default``; " · <n>" tells repeated runs apart."""
    name = str(step_params.get("name") or params.get("name") or "").strip()
    rest = key[len(base) + 1:] if key.startswith(base + "_") else ""
    if name and rest.startswith(name):
        rest = rest[len(name):].lstrip("_")
    elif not name and rest and not rest.isdigit():
        name, _, n = rest.rpartition("_")
        name, rest = (name, n) if name and n.isdigit() else (rest, "")
    label = name or default
    return f"{label} · {rest}" if rest.isdigit() else label


# scType's results (sclab's registry: kind "obs_columns" of the step "Cell type (scType)"): a table of the labels
SCTYPE_STEP_TITLE = "Cell type (scType)"
SCTYPE_UNKNOWN = "Unknown"


def _sctype_results(hist: list, taken: set) -> list[dict]:
    """scType runs whose label column is still in the data, one per column (the latest run): kind "sctype", key the
    column (its registry id "obs:<column>" when a DE result has that key), rows the cell types."""
    import pandas as pd

    try:
        from sclab import read_results

        recs = read_results(S.adata)
    except Exception:  # noqa: BLE001 - before sclab's registry: none
        return []
    found: dict[str, dict] = {}
    for r in recs:
        obs = (r.get("location") or {}).get("obs") or []
        if r.get("kind") != "obs_columns" or r.get("step") != SCTYPE_STEP_TITLE or not obs:
            continue
        col = str(obs[0])
        if col in S.adata.obs and isinstance(S.adata.obs[col].dtype, pd.CategoricalDtype):
            found[col] = r
    out = []
    for col, r in found.items():
        hid = r.get("history")
        if hid is not None and not (0 <= hid < len(hist)):
            hid = None
        p = dict((hist[hid].get("params") or {}) if hid is not None else {})
        p.setdefault("key_added", col)
        rows = _sctype_table(col)
        out.append({
            "key": col if col not in taken else str(r.get("id") or f"obs:{col}"),
            "kind": "sctype",
            "name": f"scType · {col}",
            "params": {k: _plain(v) if not isinstance(v, (dict, list)) else v for k, v in p.items() if k != "versions"},
            "history_id": hid,
            "time": (hist[hid].get("time") if hid is not None else None) or r.get("created"),
            "groups": [],
            "skipped": [],
            "identities": [],
            "n_rows": int(len(rows)),
            "columns": [{"name": "cell_type", "kind": "category"}, {"name": "cells", "kind": "number"}]
            + ([{"name": "median_score", "kind": "number"}] if "median_score" in rows.columns else []),
        })
    return out


def _sctype_column(key: str) -> str | None:
    """The label column of scType result ``key`` (the column, or its registry id "obs:<column>"), else None."""
    import pandas as pd

    if S.adata is None:
        return None
    entry = S.adata.uns.get(key)
    if isinstance(entry, dict) and "table" in entry:  # a DE result's key
        return None
    col = key[4:] if key.startswith("obs:") else key
    if col in S.adata.obs and isinstance(S.adata.obs[col].dtype, pd.CategoricalDtype):
        return col
    return None


def _sctype_table(col: str):
    """scType's table of label column ``col``: per cell type its cells and the median of ``<col>_score`` (saved
    scores only), cells below the threshold (missing) as Unknown; by cells, Unknown last."""
    import pandas as pd

    obs = S.adata.obs
    labels = obs[col].astype(object).where(obs[col].notna(), SCTYPE_UNKNOWN).astype(str)
    table = pd.DataFrame({"cell_type": labels.value_counts().index})
    table["cells"] = labels.value_counts().to_numpy().astype(int)
    score = f"{col}_score"
    if score in obs and pd.api.types.is_numeric_dtype(obs[score]):
        table["median_score"] = table["cell_type"].map(obs[score].groupby(labels.to_numpy()).median())
    return _unknown_last(table.sort_values(["cells", "cell_type"], ascending=[False, True], kind="stable"))


def _unknown_last(table):
    import pandas as pd

    unknown = table["cell_type"] == SCTYPE_UNKNOWN
    return pd.concat([table[~unknown], table[unknown]], ignore_index=True)


def _sctype_page(col: str, offset: int, limit: int, sort: str | None, desc: bool, query: str | None) -> dict:
    rows = _sctype_table(col)
    if query:
        rows = rows[rows["cell_type"].str.contains(query, case=False, regex=False)]
    if sort and sort in rows.columns:
        rows = _unknown_last(rows.sort_values(sort, ascending=not desc, na_position="last", kind="stable"))
    page = rows.iloc[int(offset): int(offset) + int(limit)]
    return {
        "columns": [str(c) for c in rows.columns],
        "rows": [[_plain(v) for v in r] for r in page.itertuples(index=False, name=None)],
        "total": int(len(rows)),
        "offset": int(offset),
    }


@method("results.list")
def results_list():
    """Results in the open dataset (kinds: "de", "enrichment", "sctype"): DE tables from sclab's results registry
    (dev26+; older sclab: a scan of uns), with the web's own fields (contrasts, columns, skipped); Enrichment tables
    (_enrichment_results); scType's label columns (_sctype_results)."""
    return _find_results()


def _de_rows(key, group, identity=None, max_padj=None):
    _, t = _de_table(key)
    rows = t[t["contrast"].astype(str) == str(group)]
    if identity is not None and "cell_identity" in t.columns:
        rows = rows[rows["cell_identity"].astype(str) == str(identity)]
    if max_padj is not None:  # NaN padj (logreg) never passes
        rows = rows[rows["padj"] <= float(max_padj)]
    return rows


@method("result.table")
def result_table(key: str, group: str, identity: str | None = None, offset: int = 0, limit: int = 250,
                 sort: str | None = None, desc: bool = False, query: str | None = None,
                 max_padj: float | None = None, label_cols: list | None = None, peak: list | None = None):
    """One group (contrast) of a result's table, filtered, sorted and paged.
    Rows are lists in ``columns`` order (contrast/cell_identity dropped). A scType result: its cell types
    (_sctype_table; the group, identity and cut-off don't apply). ``query`` matches the gene, or its value in the var
    columns ``label_cols`` (the symbols and descriptions the app shows)."""
    if (col := _sctype_column(key)) is not None:
        return _sctype_page(col, offset, limit, sort, desc, query)
    if key == periodic.KEY and periodic.entry(S.adata) is not None:  # group: "periodic" | "all"
        rows = periodic.rows(S.adata, group, query, label_cols, peak)
        return _page(rows, offset, limit, sort, desc)
    rows = _de_rows(key, group, identity, max_padj)
    if query:
        genes = rows["gene"].astype(str)
        hit = genes.str.contains(query, case=False, regex=False)
        var = S.adata.var
        for c in label_cols or []:
            if c in var.columns:
                m = var[c].astype(str).str.contains(query, case=False, regex=False, na=False).to_numpy(dtype=bool)
                hit |= genes.isin(set(var.index.astype(str)[m]))
        rows = rows[hit]
    return _page(rows, offset, limit, sort, desc)


def _page(rows, offset: int, limit: int, sort: str | None, desc: bool) -> dict:
    """result.table's reply: ``rows`` sorted by ``sort`` and paged, contrast / cell_identity left out."""
    if sort and sort in rows.columns:
        rows = rows.sort_values(sort, ascending=not desc, na_position="last", kind="stable")
    cols = [c for c in rows.columns if c not in ("contrast", "cell_identity")]
    page = rows.iloc[int(offset): int(offset) + int(limit)]
    return {
        "columns": [str(c) for c in cols],
        "rows": [[_plain(v) for v in r] for r in page[cols].itertuples(index=False, name=None)],
        "total": int(len(rows)),
        "offset": int(offset),
    }


@method("periodic.profile")
def periodic_profile(gene: str):
    """One gene's binned values and fit over one cycle (periodic.profile)."""
    return periodic.profile(S.adata, gene)


@method("periodic.peaks")
def periodic_peaks(group: str = "periodic", query: str | None = None, label_cols: list | None = None):
    """The shown genes' peak times, 50 bins over one cycle."""
    return periodic.peaks(S.adata, group, query, label_cols)


@method("genes.tagged")
def genes_tagged(column: str, key: str | None = ""):
    """The genes a true/false var column tags (Enrichment's Lists › Tags), as the step matches a list: their var_names,
    else their ids in ``var[key]``, the step's "Match on" (None: the var_names; "", not known yet: sclab's
    ``match_key``)."""
    if S.adata is None:
        raise KeyError(f"No gene tag {column!r}")
    genes = periodic.tagged_genes(S.adata, column)
    key = genomes.match_key(S.adata) if key == "" else key
    if key and key in S.adata.var.columns:
        ids = dict(zip(map(str, S.adata.var_names), genomes.match_ids(S.adata, key)))
        genes = [ids[g] for g in genes]
    return {"genes": genes}


@method("result.volcano")
def result_volcano(key: str, group: str, identity: str | None = None, max_padj: float | None = None):
    """Volcano points for one group: gene, logFC and y = -log10(padj) (padj 0 clipped to the
    smallest positive value). Without p-values (logreg) y is the score (``y_kind`` "score").
    Genes missing either value are left out. ``off``: the indexes of the points whose logFC
    stands for an infinite one, a mean of 0 in one of the two groups (scanpy's pseudo-count makes
    it about ±25 to ±35): the figure leaves them out of its range and draws them on the frame."""
    import numpy as np

    rows = _de_rows(key, group, identity, max_padj)
    lfc = rows["logFC"].to_numpy(dtype=float)
    padj = rows["padj"].to_numpy(dtype=float)
    zero = np.zeros(len(rows), dtype=bool)
    if "mean_cnd" in rows.columns and "mean_ref" in rows.columns:
        zero = (rows["mean_cnd"].to_numpy(dtype=float) == 0) | (rows["mean_ref"].to_numpy(dtype=float) == 0)
    if not np.isfinite(padj).any():
        score = rows["score"].to_numpy(dtype=float)
        ok = np.isfinite(lfc) & np.isfinite(score)
        return {"genes": rows["gene"].astype(str).to_numpy()[ok].tolist(), "logfc": np.round(lfc[ok], 4).tolist(),
                "neglog10_padj": np.round(score[ok], 4).tolist(), "y_kind": "score",
                "off": np.flatnonzero(zero[ok]).tolist()}
    ok = np.isfinite(lfc) & np.isfinite(padj)
    pos = padj[ok & (padj > 0)]
    floor = pos.min() if pos.size else 1e-300
    y = -np.log10(np.clip(padj[ok], floor, None))
    return {"genes": rows["gene"].astype(str).to_numpy()[ok].tolist(),
            "logfc": np.round(lfc[ok], 4).tolist(), "neglog10_padj": np.round(y, 4).tolist(), "y_kind": "padj",
            "off": np.flatnonzero(zero[ok]).tolist()}


# per-cell totals of a counts matrix (log2-CPM of the dot plot), by the matrix's identity
_TOTALS: dict = {}


def _cell_totals(X):
    import numpy as np

    k = (id(X), X.shape)
    if k not in _TOTALS:
        _TOTALS.clear()
        _TOTALS[k] = np.asarray(X.sum(axis=1), dtype=np.float64).ravel()
    return _TOTALS[k]


def _match_genes(var, genes) -> tuple[list[str], list[str]]:
    """Names of ``genes`` in ``var`` (exact, else the one case-insensitive match), deduplicated in
    order; and the ones not found."""
    found, missing, lower = [], [], None
    for g in map(str, genes):
        hit = g if g in var else None
        if hit is None:
            if lower is None:
                lower = {}
                for v in map(str, var):
                    lower.setdefault(v.lower(), []).append(v)
            c = lower.get(g.lower(), [])
            hit = c[0] if len(c) == 1 else None
        if hit is None:
            missing.append(g)
        elif hit not in found:
            found.append(hit)
    return found, missing


def _lazy_columns(adata, genes: list, layer: str):
    """Columns ``genes`` of X or ``layer`` while view only (CSR), from the store's gene-major copy
    (sclab.io.gene_values per gene); RuntimeError if the store has none."""
    import numpy as np
    import scipy.sparse as sp
    from sclab.io import gene_values

    if why := _lazy_no_matrix():  # no X and no layers (an x="none" preview)
        raise RuntimeError(why)
    cols, src = [], _view_name(layer)
    for g in genes:
        try:
            cols.append(gene_values(S.store, _gene_index(adata, g), None if src == "X" else src))
        except KeyError as e:
            raise RuntimeError(f"{_LOAD_FIRST} · {layer} can't be read in view only") from e
    return sp.csr_matrix(np.column_stack(cols)) if cols else sp.csr_matrix((adata.n_obs, 0))


@method("result.dotplot")
def result_dotplot(key: str, identity: str | None = None, groupby: str | None = None, top: int = 3,
                   genes: list | None = None, max_padj: float | None = None):
    """Dot plot numbers of a DE result: per group of ``groupby`` (None: the result's group column)
    and gene, the mean and the fraction of cells with a nonzero value (sclab.tools.group_summary).
    Genes: ``genes`` (custom; unknown names come back in ``missing``), else the top ``top`` genes
    with logFC > 0 of each tested contrast in the table's order (the method's own), in blocks
    (``bands``) when ``groupby`` is the result's group column (a gene may repeat), else once each.
    ``max_padj`` (the table's adj. p cut-off; None: none) limits those to the genes that pass it,
    as ``result.table`` does; ``short`` names the contrasts where fewer than ``top`` pass although
    more would without the cut-off: ``{label, found, wanted}``.
    When the result ran per cell identity, only the cells of ``identity`` count. Values come from
    the result's layer; for pseudobulk methods (a counts layer) from its log2-CPM. Buffers ``mean``
    and ``fraction`` (float32, genes x groups, row-major).
    View only (a Zarr not loaded): the genes come from the store's gene-major copies; log2-CPM needs
    every gene's counts, and a layer without a copy can't be read: RuntimeError "Load the data into
    memory first · ..." then."""
    import numpy as np
    import pandas as pd
    import scipy.sparse as sp
    from sclab.tools import group_summary
    from sclab.utils import layer_keys

    _BUFFERS.clear()
    adata = _adata()
    lazy = _lazy_store() is not None
    t0 = time.perf_counter()
    entry, t = _de_table(key)
    p = entry["params"]
    gcol = str(p.get("group_key") or "")
    groupby = groupby or gcol
    if groupby not in adata.obs.columns:
        raise LookupError(f"column '{groupby}' missing")
    if (n_groups := adata.obs[groupby].nunique()) > 500:
        raise ValueError(f"column '{groupby}' has {n_groups} groups")
    rows = t
    if identity is not None and "cell_identity" in t.columns:
        rows = t[t["cell_identity"].astype(str) == str(identity)]
    var = adata.var_names

    missing, bands, short = [], None, []
    if genes is not None:
        names, missing = _match_genes(var, genes)
    else:
        names, blocks = [], []
        n = int(top)

        def ups(c, cut):  # the contrast's genes up in it, in the table's order, in the data
            r = _de_rows(key, c, identity, cut)
            return [g for g in r.loc[r["logFC"].to_numpy(dtype=float) > 0, "gene"].astype(str) if g in var]

        for c in dict.fromkeys(rows["contrast"].astype(str)):
            picked = ups(c, max_padj)[:n]
            if max_padj is not None and len(picked) < min(n, len(ups(c, None))):
                short.append({"label": c.split("_vs_")[0], "found": len(picked), "wanted": n})
            blocks.append({"label": c.split("_vs_")[0], "start": len(names), "end": len(names) + len(picked)})
            names += picked
        if groupby == gcol:
            bands = blocks
        else:
            names = list(dict.fromkeys(names))
    uniq = list(dict.fromkeys(names))

    layer = p.get("layer") or "X"
    raw = None if lazy else _raw_matrix(adata, layer)
    if layer != "X" and layer not in _view_layers(adata) and raw is None:  # also the store's while view only
        layer = _gene_layer(adata)
    cpm = str(p.get("method", "")).startswith("pseudobulk")
    cik = p.get("cell_identity_key")
    subset = identity is not None and cik in adata.obs.columns
    if lazy and uniq and (why := _lazy_no_matrix()):  # no X and no layers (an x="none" preview)
        raise RuntimeError(why)
    if lazy and cpm and uniq:
        raise RuntimeError(f"{_LOAD_FIRST} · log2-CPM reads every gene")

    groups, n_cells = [], []
    mean = np.zeros((len(names), 0), dtype=np.float32)
    frac = mean
    if uniq:
        if not cpm and not subset and raw is None:
            try:
                df = group_summary(adata, uniq, groupby, layer=_view_name(layer) if lazy else layer)
            except KeyError as e:
                if not lazy:
                    raise
                raise RuntimeError(f"{_LOAD_FIRST} · {layer} can't be read in view only") from e
        else:
            # a small AnnData of the genes: log2-CPM values and/or the other identities' cells left out
            import anndata as ad

            if lazy:
                sub = _lazy_columns(adata, uniq, layer)
            else:
                X = adata.X if layer == "X" else raw if raw is not None else adata.layers[layer]
                sub = X[:, var.get_indexer(uniq)]
            sub = sp.csr_matrix(sub, dtype=np.float64) if sp.issparse(sub) else np.asarray(sub, dtype=np.float64)
            if cpm:
                tot = _cell_totals(X)
                scale = np.divide(1e6, tot, out=np.zeros_like(tot), where=tot > 0)
                if sp.issparse(sub):
                    sub = sp.diags(scale) @ sub
                    sub.data = np.log2(1 + sub.data)
                else:
                    sub = np.log2(1 + sub * scale[:, None])
            col = adata.obs[groupby]
            if subset:
                col = col.where((adata.obs[cik].astype(str) == str(identity)).to_numpy())
            small = ad.AnnData(sub, obs=pd.DataFrame({"g": col.to_numpy()}, index=adata.obs_names),
                               var=pd.DataFrame(index=uniq))
            small.obs["g"] = pd.Categorical(small.obs["g"], categories=pd.Categorical(adata.obs[groupby]).categories)
            df = group_summary(small, uniq, "g")
        ng, nu = len(df) // len(uniq), len(uniq)
        first = df.iloc[::nu]
        groups = [str(g) for g in first["group"]]
        n_cells = [int(n) for n in first["n_cells"]]
        at = [uniq.index(g) for g in names]
        mean = df["mean"].to_numpy(dtype=np.float32).reshape(ng, nu).T[at]
        frac = df["fraction"].to_numpy(dtype=np.float32).reshape(ng, nu).T[at]
    else:  # no gene passes the cut-off: the groups with cells all the same
        col = pd.Categorical(adata.obs[groupby])
        codes = col.codes
        if subset:
            codes = codes[(adata.obs[cik].astype(str) == str(identity)).to_numpy()]
        counts = np.bincount(codes[codes >= 0], minlength=len(col.categories))
        groups = [str(g) for g, n in zip(col.categories, counts) if n]
        n_cells = [int(n) for n in counts if n]
        mean = frac = np.zeros((0, len(groups)), dtype=np.float32)
    _BUFFERS.update(mean=np.ascontiguousarray(mean, dtype=np.float32), fraction=np.ascontiguousarray(frac, dtype=np.float32))
    return {"genes": names, "bands": bands, "groupby": groupby, "groups": groups, "n_cells": n_cells,
            "layer": layer, "values": "log2cpm" if cpm else "layer", "missing": missing, "short": short,
            "seconds": round(time.perf_counter() - t0, 3)}


def _excel_bytes():
    from sclab.tools.differential_expression import excel_bytes

    return excel_bytes


@method("result.xlsx_write")
def result_xlsx_write(key: str, path: str):
    """Write result ``key`` as .xlsx to ``path`` (MEMFS); the worker reads the bytes (result.xlsx)."""
    entry = S.adata.uns.get(key)
    if not isinstance(entry, dict) or "table" not in entry:
        raise KeyError(f"No result {key!r}")
    with open(path, "wb") as f:
        f.write(_excel_bytes()(csv_safe.excel_entry(entry)))
    return {"filename": f"{key}.xlsx"}


# The dot plot's Rows choice of each DE result, per obs column, kept in uns["sclab"]["dot_rows"] as a JSON string (display
# only: no History entry), as the pinned views are.
_DOT_ROWS_UNS = "dot_rows"


def _dot_rows() -> dict:
    """{result key: {obs column: {"mode": "compared"} | {"mode": "custom", "groups": [...]}}}."""
    store = S.adata.uns.get("sclab") if S.adata is not None else None
    try:
        got = json.loads(store.get(_DOT_ROWS_UNS) or "{}") if hasattr(store, "get") else {}
    except (TypeError, ValueError):
        return {}
    return got if isinstance(got, dict) else {}


def _keep_dot_rows(key: str, rows: dict):
    saved = _dot_rows()
    if not rows and key not in saved:
        return
    saved.pop(key, None)
    if rows:
        saved[key] = rows
    uns = _adata().uns
    if not isinstance(uns.get("sclab"), dict):
        uns["sclab"] = {}
    if saved:
        uns["sclab"][_DOT_ROWS_UNS] = json.dumps(saved)
    else:
        uns["sclab"].pop(_DOT_ROWS_UNS, None)


@method("result.dot_rows")
def result_dot_rows(key: str, rows: dict):
    """Keep result ``key``'s dot plot Rows choice (by obs column; {}: all groups) in the dataset.
    ``saved`` False when there is no such DE result (deleted meanwhile)."""
    try:
        _de_table(key)
    except KeyError:
        return {"saved": False}
    _keep_dot_rows(key, rows)
    return {"saved": True}


@method("result.delete")
def result_delete(key: str):
    _de_table(key)
    del S.adata.uns[key]
    _keep_dot_rows(key, {})
    return {"deleted": key}


# ---------------------------------------------------------------- Enrichment results (docs/contracts/enrichment.md)
# sclab's Enrichment step: uns["enrichment[_<name>]"] = {"params", "table"}, the table sclab.tools.enrichment's COLUMNS
# (genes and leading_edge ";"-joined). A list is shown by its id: the list, or "list|direction" (a DE list of ORA).

_ENRICHMENT_STEP = "Enrichment"  # the step's History description
_DOT_TERMS = 20
_BAR_TERMS = 8
# the fields enrichment.view sorts by; "genes" and "effect" depend on the method
_ENRICHMENT_SORTS = {"term": "set_name", "list": "list", "genes": "genes_n", "effect": "effect", "q": "q",
                     "q_global": "q_global"}


def _enrichment_entry(key: str) -> tuple[dict, Any] | None:
    """``(uns entry, table)`` of Enrichment result ``key``, else None."""
    import pandas as pd

    entry = S.adata.uns.get(key) if S.adata is not None else None
    if not (isinstance(entry, dict) and "params" in entry and "table" in entry):
        return None
    t = entry["table"]
    if not isinstance(t, pd.DataFrame):
        t = pd.DataFrame(t)
    if "set_id" not in t.columns:  # a DE table: sclab.tools is not imported
        return None
    from sclab.tools.enrichment import COLUMNS

    return (entry, t) if set(COLUMNS) <= set(t.columns) else None


def _enrichment_table(key: str) -> tuple[dict, Any]:
    if (found := _enrichment_entry(key)) is None:
        raise KeyError(f"No result {key!r}")
    return found


def _enrichment_frame(t, poles: bool = False):
    """The table as the views read it: ``list`` the list's id, numbers as floats (NaN: NA), ``leaf`` True / False /
    None, ``genes`` and ``leading_edge`` as lists, ``genes_n`` and ``effect`` by method (ORA k and odds_ratio, GSEA the
    leading edge's length and NES)."""
    import numpy as np
    import pandas as pd

    def numbers(c):
        return t[c].astype("Float64").to_numpy(dtype=float, na_value=np.nan)

    def lists(c):
        return pd.Series([v.split(";") if isinstance(v, str) and v else [] for v in t[c]], dtype=object).to_numpy()

    names = t["list"].astype(str)
    if poles:  # the PCA view's run: "PC 3 +"
        names = [pcs.pole_name(n) or n for n in names]
    names = np.array(list(names), dtype=object)
    directions = [d if d in ("up", "down") else None for d in t["direction"].astype(object)]
    gsea = t["method"].astype(str).to_numpy() == "gsea"
    df = pd.DataFrame({
        "list": [n if d is None else f"{n}|{d}" for n, d in zip(names, directions)],
        "name": names,
        "direction": pd.Series(directions, dtype=object),
        "collection": t["collection"].astype(str).to_numpy(),
        "set_id": t["set_id"].astype(str).to_numpy(),
        "set_name": t["set_name"].astype(str).to_numpy(),
        "k": numbers("k"),
        "K": numbers("K"),
        "size": numbers("size"),
        "odds_ratio": numbers("odds_ratio"),
        "NES": numbers("NES"),
        "q": numbers("q"),
        "q_global": numbers("q_global"),
        "significant": t["significant"].to_numpy(dtype=bool),
        "leaf": pd.Series([None if pd.isna(v) else bool(v) for v in t["leaf"].astype(object)], dtype=object),
        "genes": lists("genes"),
        "leading_edge": lists("leading_edge"),
    })
    df["n_le"] = np.where(gsea, [len(g) for g in df["leading_edge"]], np.nan)
    df["genes_n"] = np.where(gsea, df["n_le"], df["k"])
    df["effect"] = np.where(gsea, df["NES"], df["odds_ratio"])
    return df


def _count(v) -> int | None:
    return None if v != v else int(v)


def _list_order(df) -> list[tuple[str, str, str | None]]:
    """``(id, list, direction)`` of the lists, in table order."""
    return list(dict.fromkeys(zip(df["list"], df["name"], df["direction"])))


def _term_of(r) -> dict:
    return {"collection": r.collection, "set_id": r.set_id, "set_name": r.set_name}


def _collection_infos(step_params: dict, table_params: dict, table) -> list[dict]:
    """The collections tested, in the run's order: from the History entry's params; without one (a run outside the app's
    steps; History summarizes more than 50) from the table's params, which know neither component nor namespace."""
    cols = step_params.get("collections")
    if not (isinstance(cols, list) and cols and all(isinstance(c, dict) and "id" in c for c in cols)):
        records = table_params.get("collections") or {}
        ids = dict.fromkeys([*table["collection"].astype(str), *map(str, records)])
        cols = [{"id": i, "name": (records.get(i) or {}).get("name")} for i in ids]
    out = []
    for c in cols:
        cid = str(c["id"])
        name = str(c.get("name") or cid)
        source = c.get("source") or {}
        ns = source.get("namespace") if source.get("kind") == "gaf" else None
        component = c.get("component")
        out.append({"id": cid, "name": name, "short": f"GO {ns}" if ns else name,
                    "component": None if component is None else str(component)})
    return out


def _enrichment_history(key: str, hist: list) -> tuple[int | None, dict]:
    """The last successful Enrichment entry that wrote ``key``: ``(index, entry)``, else ``(None, {})``."""
    for i in range(len(hist) - 1, -1, -1):
        h = hist[i]
        if (h.get("step") in (_ENRICHMENT_STEP, pcs.ENRICH_TITLE) and h.get("status", "success") == "success"
                and (h.get("params") or {}).get("key_added") == key):
            return i, h
    return None, {}


def _keyed_enrichment_frame(key: str):
    """_enrichment_frame of ``uns[key]``'s table; the PC poles are renamed only in a PCA enrichment's."""
    table = _enrichment_table(key)[1]
    return _enrichment_frame(table, poles=_enrichment_history(key, _history())[1].get("step") == pcs.ENRICH_TITLE)


def _enrichment_result(key: str, entry: dict, table, hist: list) -> dict:
    def py(v):  # read back from a file, lists are arrays
        return v.tolist() if hasattr(v, "tolist") else _plain(v)

    hid, h = _enrichment_history(key, hist)
    step_params = h.get("params") or {}
    table_params = {k: py(v) for k, v in entry["params"].items()}
    method_ = "gsea" if table_params.get("method") == "gsea" else "ora"
    df = _enrichment_frame(table, poles=h.get("step") == pcs.ENRICH_TITLE)
    collections = _collection_infos(step_params, table_params, table)
    shorts = " + ".join(dict.fromkeys(c["short"] for c in collections))
    default = " · ".join(x for x in ("Enrichment", method_.upper(), shorts) if x)
    if h.get("step") == pcs.ENRICH_TITLE:
        default = " · ".join(x for x in (pcs.ENRICH_TITLE, shorts) if x)
    params = {k: v for k, v in (step_params or table_params).items()
              if k not in ("collections", "gene_lists", "registry", "versions")}
    if not isinstance(params.get("background"), (str, type(None))):  # a list of genes
        del params["background"]
    gene_lists = table_params.get("gene_lists")
    if gene_lists is not None:
        params["gene_lists"] = [str(g) for g in gene_lists]
    de = None
    if (de_key := table_params.get("de_key")) is not None and gene_lists is None:
        source = S.adata.uns.get(de_key)
        group_key = (source.get("params") or {}).get("group_key") if isinstance(source, dict) else None
        de = {"key": str(de_key), "group_key": None if group_key is None else str(group_key)}
    alpha = table_params.get("alpha")
    return {
        "key": key,
        "kind": "enrichment",
        # without the key's number: _enrichment_results numbers repeated names "(2)", "(3)"
        "name": re.sub(r" · \d+$", "", _run_label("enrichment", key, table_params, step_params, default)),
        "params": params,
        "history_id": hid,
        "time": h.get("time"),
        "groups": [],
        "skipped": [],
        "identities": [],
        "n_rows": int(len(table)),
        "columns": [],
        "enrichment": {
            "method": method_,
            "alpha": 0.05 if alpha is None else float(alpha),
            "n_tests": int(len(table)),
            "n_sig": int(df["significant"].sum()),
            "lists": [{"id": i, "list": n, "direction": d} for i, n, d in _list_order(df)],
            "collections": collections,
            "has_go": bool(df["set_id"].str.startswith("GO:").any()),
            "de": de,
        },
    }


def _enrichment_results(hist: list, registry_keys: list) -> list[dict]:
    """The Enrichment results: those in sclab's results registry (``registry_keys``) in its order, then other tables of
    uns shaped like them (computed in a notebook, not by the step)."""
    out = []
    for key in dict.fromkeys([*map(str, registry_keys), *map(str, S.adata.uns.keys())]):
        try:
            if (found := _enrichment_entry(key)) is not None:
                out.append(_enrichment_result(key, *found, hist))
        except Exception as e:  # noqa: BLE001 - a malformed table must not hide the other results
            print(f"Could not read the result {key!r}: {type(e).__name__}: {e}", file=sys.stderr)
    # a name that repeats (a rerun): "Enrichment · ORA · GO BP (2)", in run order
    seen: dict[str, int] = {}
    for r in out:
        seen[r["name"]] = n = seen.get(r["name"], 0) + 1
        if n > 1:
            r["name"] = f"{r['name']} ({n})"
    return out


def _enrichment_done(entry: dict | None) -> str | None:
    """Enrichment's toast: "Enrichment · 42 significant terms"."""
    key = ((entry or {}).get("params") or {}).get("key_added")
    if not key or (found := _enrichment_entry(key)) is None:
        return None
    n = int(found[1]["significant"].sum())
    return f"Enrichment · {_n(n, 'significant term') if n else 'no significant terms'}"


@method("enrichment.view")
def enrichment_view(key: str, significant_only: bool = False, leaf_only: bool = False, list: str | None = None,
                    collection: str | None = None, query: str = "", sort: str = "q", desc: bool = False,
                    offset: int = 0, limit: int = 250):
    """A page of an Enrichment result's rows, filtered and sorted (ties by q, NA last), and the plots' numbers, which
    follow every filter but ``significant_only`` (protocol.ts EnrichmentView)."""
    return _enrichment_view(key, significant_only, leaf_only, list, collection, query, sort, desc, offset, limit)


def _enrichment_view(key, significant_only, leaf_only, list_id, collection, query, sort, desc, offset, limit) -> dict:
    import math

    import numpy as np

    if sort not in _ENRICHMENT_SORTS:
        raise ValueError(f"Cannot sort by {sort!r}")
    df = _keyed_enrichment_frame(key)
    shown = [i for i, _, _ in _list_order(df) if list_id is None or i == list_id]
    keep = np.ones(len(df), dtype=bool)
    if list_id is not None:
        keep &= (df["list"] == list_id).to_numpy()
    if collection is not None:
        keep &= (df["collection"] == collection).to_numpy()
    if leaf_only:
        keep &= np.array([v is True for v in df["leaf"]], dtype=bool)
    if query:
        keep &= np.logical_or(*(df[c].str.contains(str(query), case=False, regex=False).to_numpy(dtype=bool)
                                for c in ("set_name", "set_id")))
    base = df[keep].sort_values("q", kind="stable", na_position="last")  # by q: the order of ties everywhere below

    rows = base[base["significant"]] if significant_only else base
    rows = rows.sort_values(_ENRICHMENT_SORTS[sort], ascending=not desc, kind="stable", na_position="last")
    page = rows.iloc[int(offset): int(offset) + int(limit)]

    # dots: the top terms by their best q, x the lists shown
    top = base.drop_duplicates(["collection", "set_id"]).head(_DOT_TERMS)
    cells = {}
    for r in base.itertuples(index=False):
        if r.genes_n == r.genes_n:
            cells[(r.list, r.collection, r.set_id)] = {"k": int(r.genes_n), "q": _plain(r.q),
                                                       "significant": bool(r.significant)}
    dots = [[cells.get((i, r.collection, r.set_id)) for i in shown] for r in top.itertuples(index=False)]
    bars = [{"list": i, "rows": [{**_term_of(r), "q": _plain(r.q), "significant": bool(r.significant)}
                                 for r in base[(base["list"] == i) & base["q"].notna()].head(_BAR_TERMS)
                                 .itertuples(index=False)]}
            for i in shown]
    q = base["q"].dropna()
    q_max = max(1, math.ceil(-math.log10(max(float(q.min()), 1e-300)))) if len(q) else 1
    k_max = max([1, *(c["k"] for row in dots for c in row if c is not None)])
    return {
        "total": int(len(rows)),
        "base": int(len(base)),
        "rows": [{
            "list": r.list, "collection": r.collection, "set_id": r.set_id, "set_name": r.set_name,
            "k": _count(r.k), "K": _count(r.K), "size": _count(r.size), "n_le": _count(r.n_le),
            "odds_ratio": _plain(r.odds_ratio), "NES": _plain(r.NES), "q": _plain(r.q),
            "q_global": _plain(r.q_global), "significant": bool(r.significant), "leaf": r.leaf,
            "genes": r.genes, "leading_edge": r.leading_edge,
        } for r in page.itertuples(index=False)],
        "dots": {"lists": shown, "terms": [_term_of(r) for r in top.itertuples(index=False)], "cells": dots},
        "bars": bars,
        "q_max": q_max,
        "k_max": k_max,
    }


@method("enrichment.top")
def enrichment_top(key: str, n: int = 5):
    """Per list (in table order), its ``n`` significant rows with the lowest q."""
    df = _keyed_enrichment_frame(key)
    best = df[df["significant"]].sort_values("q", kind="stable", na_position="last")
    return {"lists": [{"id": i, "rows": [{**_term_of(r), "q": _plain(r.q)}
                                         for r in best[best["list"] == i].head(int(n)).itertuples(index=False)]}
                      for i, _, _ in _list_order(df)]}


@method("enrichment.table")
def enrichment_table(key: str, offset: int = 0, limit: int | None = None):
    """The table as stored (sclab's columns in order; NA None; an infinite odds ratio as "inf", which JSON has no number
    for), from ``offset``, ``limit`` rows (None: all)."""
    import math

    import pandas as pd
    from sclab.tools.enrichment import COLUMNS

    t = _enrichment_table(key)[1]
    columns = [c for c in COLUMNS if c in t.columns]
    page = t[columns].iloc[int(offset): None if limit is None else int(offset) + int(limit)].astype(object)

    def cell(v):
        if pd.isna(v):
            return None
        v = v.item() if hasattr(v, "item") else v
        return str(v) if isinstance(v, float) and math.isinf(v) else v

    return {"columns": columns, "rows": [[cell(v) for v in r] for r in page.itertuples(index=False, name=None)],
            "total": int(len(t))}


# ---------------------------------------------------------------- QC's gene set filters

_AXIS_TOPS = (1, 2, 5, 10, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100)
_STAT_BINS = 40


def _filter_stat(obs, column: str, limit) -> dict:
    """One QC filter card's numbers (protocol.ts QcFilterStat)."""
    import math

    import numpy as np

    if column not in obs or _obs_kind(obs[column])[0] != "numeric":
        return {"column": column, "present": False, "top": 1, "bins": [0] * _STAT_BINS, "over": None}
    v = obs[column].astype("float64").to_numpy()
    finite = v[np.isfinite(v)]
    largest = float(finite.max()) if finite.size else 0.0
    if largest > _AXIS_TOPS[-1]:
        top = math.ceil(largest / 10) * 10
    else:
        top = next(t for t in _AXIS_TOPS if t >= largest)
    bins = np.histogram(np.clip(v[~np.isnan(v)], 0, top), bins=_STAT_BINS, range=(0, top))[0]
    number = isinstance(limit, (int, float)) and not isinstance(limit, bool)
    return {"column": column, "present": True, "top": top, "bins": [int(n) for n in bins],
            "over": int((~(v <= limit)).sum()) if number else None}


@method("qc.filter_stats")
def qc_filter_stats(columns: list, max: dict | None = None):
    """Per column: its histogram up to a round axis end, and the cells the value in ``max`` removes."""
    obs = _adata().obs
    limits = max or {}
    return {"columns": [_filter_stat(obs, str(c), limits.get(c)) for c in columns]}


# ---------------------------------------------------------------- obs / var tables
# Paged views of adata.obs and adata.var for History & tables (Cells, Genes). Paging, sort
# and search stay in this glue: filter and sort on numpy arrays, then convert only the page.


def _frame_kind(s) -> str:
    """Entity/value type of a frame column for the table: "number" for ints and floats, else "text"."""
    import pandas as pd

    dt = s.dtype
    if isinstance(dt, pd.CategoricalDtype) or pd.api.types.is_bool_dtype(dt):
        return "text"
    return "number" if pd.api.types.is_numeric_dtype(dt) else "text"


def _factorize(s):
    """(codes, uniques) of a text/object column: codes -1 for missing, uniques sorted when the values
    compare (mixed types: in order of appearance)."""
    import pandas as pd

    try:
        return pd.factorize(s, sort=True)
    except TypeError:
        return pd.factorize(s.astype(object).map(lambda x: x if pd.isna(x) else str(x)), sort=True)


def _contains(values, q: str):
    """Bool mask: the text of each value contains ``q`` (lower case), ignoring case."""
    import numpy as np
    import pandas as pd

    return np.asarray(pd.Index(values).astype(str).str.lower().str.contains(q, regex=False, na=False), dtype=bool)


# lower-cased index text of the last frame searched, by table: (index object, text)
_index_text: dict = {}


def _sort_keys(s):
    """(keys, null mask) for argsort: numbers as float64, categoricals by category order, bools as
    0/1, anything else by its text."""
    import numpy as np
    import pandas as pd

    dt = s.dtype
    if isinstance(dt, pd.CategoricalDtype):
        codes = s.cat.codes.to_numpy()
        return codes.astype(np.float64), codes < 0
    if pd.api.types.is_bool_dtype(dt) or pd.api.types.is_numeric_dtype(dt):
        keys = s.to_numpy(dtype=np.float64, na_value=np.nan)
        return keys, np.isnan(keys)
    codes, _ = _factorize(s)  # sorted uniques: the code is the rank
    return codes.astype(np.float64), codes < 0


def _page_values(s) -> list:
    """A page of a column (already sliced) as JSON scalars: NaN/inf/NA -> None, bools as
    "True"/"False", categories and other objects as text."""
    import numpy as np
    import pandas as pd

    dt = s.dtype
    if isinstance(dt, pd.CategoricalDtype):
        codes = s.cat.codes.to_numpy()
        cats = np.asarray(s.cat.categories.astype(str), dtype=object)
        out = cats[np.clip(codes, 0, None)] if len(cats) else np.full(len(codes), None, dtype=object)
        out = out.astype(object)
        out[codes < 0] = None
        return out.tolist()
    if isinstance(dt, np.dtype) and dt.kind == "b":
        return ["True" if x else "False" for x in s.to_numpy()]
    if isinstance(dt, np.dtype) and dt.kind in "iu":
        return s.to_numpy().tolist()
    if isinstance(dt, np.dtype) and dt.kind == "f":
        a = s.to_numpy()
        ok = np.isfinite(a)
        # float32: the shortest text that reads back as the same float32 ("4.1", not 4.099999904632568)
        vals = [float(x) for x in a.astype(str)] if a.dtype.itemsize < 8 else a.tolist()
        return [x if k else None for x, k in zip(vals, ok)]
    out = []
    for x in s.tolist():  # nullable ints/floats/bools, strings, mixed objects
        if x is None or x is pd.NA or (isinstance(x, float) and not np.isfinite(x)):
            out.append(None)
        elif isinstance(x, (bool, np.bool_)):
            out.append("True" if x else "False")
        elif isinstance(x, (int, float)):
            out.append(x)
        else:
            out.append(str(x))
    return out


def _frame_select(table: str, df, index_name: str, sort, desc, query, columns, tag=None, status=None):
    """What a table of ``df`` shows: the index's name (``index_name``, or "index" if a column has
    that name), the shown columns (``columns``, all when None; unknown names skipped), the positions
    of its column in ``df``, and the row order (None: every row in ``df``'s order). ``query``:
    case-insensitive substring of the index or of a shown text or categorical column. ``sort``: a
    shown column or the index; NaN/missing last either way. ``tag``: only the rows a true/false column marks
    (the Genes tab's Genes filter; a column that isn't there or isn't true/false limits nothing). ``status``: only the
    genes whose ``gene_id_status`` is that value (the Genes filter's Renamed / Ambiguous / Unknown IDs; no such column:
    no rows). Works on whole columns as numpy arrays."""
    import numpy as np
    import pandas as pd

    names = [str(c) for c in df.columns]
    if index_name in names:
        index_name = "index"
    shown = names if columns is None else [c for c in dict.fromkeys(map(str, columns)) if c in names]
    pos = {n: i for i, n in enumerate(names)}
    col = lambda n: df.iloc[:, pos[n]]  # noqa: E731 - by position: names may not be str

    rows = None  # row positions after the search, None = all
    q = (query or "").strip().lower()
    if q:
        cached = _index_text.get(table)
        if cached is None or cached[0] is not df.index:
            cached = _index_text[table] = (df.index, pd.Index(df.index.astype(str).str.lower()))
        hit = np.asarray(cached[1].str.contains(q, regex=False), dtype=bool)
        for c in shown:
            s = col(c)
            if isinstance(s.dtype, pd.CategoricalDtype):
                codes, uniques = s.cat.codes.to_numpy(), s.cat.categories
            elif _frame_kind(s) == "text" and not pd.api.types.is_bool_dtype(s.dtype):
                codes, uniques = _factorize(s)
            else:
                continue
            m = _contains(uniques, q)
            if m.any():
                hit |= np.append(m, False)[codes]  # code -1 (missing) -> the appended False
        rows = np.flatnonzero(hit)

    if tag is not None and str(tag) in pos and pd.api.types.is_bool_dtype(col(str(tag)).dtype):
        mask = col(str(tag)).fillna(False).to_numpy(dtype=bool)
        rows = np.flatnonzero(mask) if rows is None else rows[mask[rows]]

    if status is not None:
        if "gene_id_status" in pos:
            mask = _label_text(col("gene_id_status")) == str(status)
        else:
            mask = np.zeros(len(df), dtype=bool)
        rows = np.flatnonzero(mask) if rows is None else rows[mask[rows]]

    order = None
    if sort is not None and (str(sort) == index_name or str(sort) in shown):
        s = df.index.to_series() if str(sort) == index_name else col(str(sort))
        keys, null = _sort_keys(s)
        if rows is not None:
            keys, null = keys[rows], null[rows]
        valid = np.flatnonzero(~null)
        k = keys[valid]
        o = valid[np.argsort(-k if desc else k, kind="stable")]
        order = np.concatenate([o, np.flatnonzero(null)])
        if rows is not None:
            order = rows[order]
    elif rows is not None:
        order = rows
    return index_name, shown, [pos[c] for c in shown], order


def _frame_table(table: str, df, index_name: str, index_kind: str, offset, limit, sort, desc, query, columns,
                 tag=None, status=None) -> dict:
    """One page of ``df`` (see _frame_select); only the page is converted to Python values."""
    import numpy as np

    index_name, shown, at, order = _frame_select(table, df, index_name, sort, desc, query, columns, tag, status)
    total = int(len(df)) if order is None else int(len(order))
    limit = max(0, int(limit))
    offset = max(0, int(offset))
    if limit and offset >= total:  # the data shrank under the page (a filter step): show the last page
        offset = max(0, (total - 1) // limit * limit)
    ix = np.arange(offset, min(offset + limit, total)) if order is None else order[offset: offset + limit]

    page = df.iloc[ix]
    cols = [page.iloc[:, i] for i in at]
    values = [page.index.astype(str).tolist()] + [_page_values(s) for s in cols]
    return {
        "columns": [{"name": index_name, "kind": index_kind, "dtype": "index"}]
        + [{"name": c, "kind": _frame_kind(s), "dtype": str(s.dtype)} for c, s in zip(shown, cols)],
        "rows": [list(r) for r in zip(*values)] if len(ix) else [],
        "total": total,
        "offset": offset,
    }


def _adata():
    if S.adata is None:
        raise RuntimeError("No dataset is open")
    return S.adata


@method("obs.table")
def obs_table(offset: int = 0, limit: int = 250, sort: str | None = None, desc: bool = False,
              query: str | None = None, columns: list | None = None):
    """A page of adata.obs: the cell barcode ("cell"), then ``columns`` (all when None)."""
    return _frame_table("obs", _adata().obs, "cell", "text", offset, limit, sort, desc, query, columns)


@method("obs.value_counts")
def obs_value_counts(column: str):
    """Cells per value of an obs column (Guided Pseudotime's Cells: "<category> · <count>"): each value as text
    (as sclab's option labels show it) with its count; missing values left out."""
    obs = _adata().obs
    if column not in obs.columns:
        raise LookupError(f"column '{column}' missing")
    counts = obs[column].value_counts(dropna=True, sort=False)
    counts = counts[counts > 0]
    return {"values": [str(v) for v in counts.index], "counts": [int(n) for n in counts.to_numpy()]}


@method("obs.describe")
def obs_describe():
    """What the Select tab's Add filter list shows per obs column, in obs order: ``{"name", "kind", "n_values"}`` for
    categorical, boolean and text columns (distinct values, missing left out), ``{"name", "kind", "range"}`` for
    numeric ones (finite min and max, None when there is none)."""
    import numpy as np
    import pandas as pd

    obs = _adata().obs
    out = []
    for col in obs.columns:
        s = obs[col]
        kind, _ = _obs_kind(s)
        item = {"name": str(col), "kind": kind}
        if kind == "numeric":
            item["range"] = _finite_range(s.to_numpy(dtype=np.float64, na_value=np.nan))
        elif kind == "categorical":
            item["n_values"] = len(s.dtype.categories)
        elif kind == "bool":
            item["n_values"] = 2
        else:
            item["n_values"] = int(pd.Series(s).nunique(dropna=True))
        out.append(item)
    return {"columns": out}


# ---------------------------------------------------------------- Columns panel (Cells and Genes)
# Reads for the panel. The edits are sclab's basic steps, run through step.run like filter_rows (drop_columns,
# add_column, set_categories; sclab 0.5.0.dev57, and to_categorical, dev86): this is the seam, nothing here writes.

_COLUMN_STEPS = ("drop_columns", "add_column", "set_categories", "to_categorical", "drop_embeddings")


def _column_support() -> dict:
    """Which of sclab's column steps this sclab has (an older one lacks them: the app shows them as unavailable).
    ``processor.steps`` (a dict by step id) lists them; ``Session.steps()`` does not (basic steps)."""
    steps = _session().processor.steps
    return {name: name in steps for name in _COLUMN_STEPS}


def _col_dtype(s) -> str:
    """A column's dtype as add_column names it: category, bool, int, float, string (anything else: string)."""
    import pandas as pd

    dt = s.dtype
    if isinstance(dt, pd.CategoricalDtype):
        return "category"
    if pd.api.types.is_bool_dtype(dt):
        return "bool"
    if pd.api.types.is_integer_dtype(dt):
        return "int"
    if pd.api.types.is_float_dtype(dt):
        return "float"
    return "string"


def _frame_of(axis: str):
    if axis not in ("obs", "var"):
        raise ValueError(f"axis must be 'obs' or 'var', not {axis!r}")
    return getattr(_adata(), axis)


def _looks_categorical(s) -> bool:
    """sclab's ``utils.looks_categorical`` (dev86: whole numbers, 50 or fewer distinct values); False before it."""
    try:
        from sclab.utils import looks_categorical
    except ImportError:  # an sclab before dev86: no to_categorical either
        return False
    return bool(looks_categorical(s))


def looks_categorical_columns(df, names=None) -> list[str]:
    """The columns of ``df`` (those in ``names``, else all) that look like categories, in column order."""
    keep = None if names is None else {str(n) for n in names}
    return [str(c) for c in df.columns if (keep is None or str(c) in keep) and _col_dtype(df[c]) in ("int", "float") and _looks_categorical(df[c])]


@method("columns.list")
def columns_list(axis: str):
    """The columns of adata.obs / adata.var for the Columns panel (the index is not one): name, dtype, ordered and the
    number of categories; a number column's ``n_distinct`` (its distinct non-missing values: the app asks before more
    than 200 become categories) and ``looks_categorical`` (sclab's helper: whole numbers, 50 or fewer distinct values);
    the frame's row count; sclab's current obs batch key; which column steps this sclab has."""
    df = _frame_of(axis)
    cols = []
    for col in df.columns:
        s = df[col]
        item = {"name": str(col), "dtype": _col_dtype(s), "ordered": False}
        if item["dtype"] == "category":
            item["ordered"] = bool(s.cat.ordered)
            item["n_categories"] = int(len(s.cat.categories))
        elif item["dtype"] in ("int", "float"):
            item["n_distinct"] = int(s.nunique(dropna=True))
            item["looks_categorical"] = _looks_categorical(s)
        cols.append(item)
    key = getattr(_session().processor, "batch_key", None) if axis == "obs" else None
    return {"axis": axis, "columns": cols, "total": int(len(df)), "batch_key": key or None, "support": _column_support()}


@method("embeddings.dependants")
def embeddings_dependants(keys: list):
    """For the Drop embeddings dialog's warning: per obsm key, the steps built on it (their titles, in run order;
    sclab dev123 ``embedding_dependants``). Empty for an sclab without it."""
    of = getattr(_session().processor, "embedding_dependants", None)
    return {str(k): [str(t) for t in of(k)] if of else [] for k in keys}


@method("columns.categories")
def columns_categories(axis: str, column: str):
    """The categories of a categorical column in order, each with its row count; the rows without one."""
    import numpy as np

    df = _frame_of(axis)
    if column not in df.columns:
        raise KeyError(f"column '{column}' not in adata.{axis}")
    s = df[column]
    if _col_dtype(s) != "category":
        raise ValueError(f"column '{column}' is not categorical")
    codes = s.cat.codes.to_numpy()
    counts = np.bincount(codes[codes >= 0], minlength=len(s.cat.categories))
    return {
        "categories": [{"name": str(c), "n": int(n)} for c, n in zip(s.cat.categories, counts)],
        "ordered": bool(s.cat.ordered),
        "n_missing": int((codes < 0).sum()),
    }


@method("var.table")
def var_table(offset: int = 0, limit: int = 250, sort: str | None = None, desc: bool = False,
              query: str | None = None, columns: list | None = None, tag: str | None = None,
              status: str | None = None):
    """A page of adata.var: the gene name ("gene", the var index; clickable), then ``columns``; ``tag``: only that
    gene tag's genes; ``status``: only the genes of that ``gene_id_status`` (renamed, ambiguous, unknown)."""
    return _frame_table("var", _adata().var, "gene", "gene", offset, limit, sort, desc, query, columns, tag, status)


# ---------------------------------------------------------------- gene labels
# Gene symbols, descriptions and other ids for lookup and display (docs/contracts/gene-names.md). The rules (are
# var_names ids, which columns) are the app's (src/lib/state/geneLabels.ts); here the numbers they read, the columns'
# values once per dataset, compactly, and the user's choice, kept in uns["sclab"]["gene_labels"] (display only: no
# History entry) as the pinned views are.

_LABELS_UNS = "gene_labels"
_LABELS_SAMPLE = 500


def _text_columns(var):
    """The var columns that hold text (strings, objects, categoricals), as (name, Series)."""
    import pandas as pd

    out = []
    for c in var.columns:
        s = var[c]
        if isinstance(s.dtype, pd.CategoricalDtype) or pd.api.types.is_string_dtype(s.dtype) or s.dtype == object:
            if not pd.api.types.is_bool_dtype(s.dtype):
                out.append((str(c), s))
    return out


def _label_text(s):
    """A text column as an object array of str, None for missing or empty values."""
    import numpy as np
    import pandas as pd

    if isinstance(s.dtype, pd.CategoricalDtype):
        codes = s.cat.codes.to_numpy()
        cats = np.asarray(s.cat.categories.astype(str), dtype=object)
        out = cats[np.clip(codes, 0, None)] if len(cats) else np.full(len(codes), None, dtype=object)
        out = out.astype(object)
        out[codes < 0] = None
    else:
        out = np.asarray([None if (x is None or x is pd.NA or (isinstance(x, float) and x != x)) else str(x) for x in s.tolist()], dtype=object)
    out[out == ""] = None
    return out


@method("var.label_info")
def var_label_info():
    """What the label rules read: a sample of var_names (evenly spaced, at most 500), each text var column's ``filled``
    and ``differs`` shares (a value; a value other than the var_name), and the saved choice (``{names, descs}``, a
    column or None each; None when nothing is saved), and ``id_kind``: sclab's ``gene_id_kind`` of the var_names
    (``kind``, ``share``, ``pattern``; absent with an sclab before dev79: the app classifies the sample)."""
    import numpy as np

    var = _adata().var
    n = int(len(var))
    ids = np.asarray(var.index.astype(str), dtype=object)
    at = np.unique(np.linspace(0, n - 1, min(n, _LABELS_SAMPLE)).astype(int)) if n else np.array([], dtype=int)
    cols = []
    for name, s in _text_columns(var):
        t = _label_text(s)
        has = t != None  # noqa: E711 - elementwise on an object array
        diff = has & (t != ids)
        cols.append({"name": name, "filled": float(has.mean()) if n else 0.0, "differs": float(diff.mean()) if n else 0.0})
    saved = None
    store = _adata().uns.get("sclab")
    raw = store.get(_LABELS_UNS) if hasattr(store, "get") else None
    if raw is not None:
        try:
            got = json.loads(raw) if isinstance(raw, str) else None
        except ValueError:
            got = None
        if isinstance(got, dict):
            saved = {k: got[k] for k in ("names", "descs") if k in got and (got[k] is None or isinstance(got[k], str))}
    out = {"n": n, "sample": ids[at].tolist(), "columns": cols, "saved": saved}
    try:
        from sclab.utils import gene_id_kind
    except ImportError:  # sclab before dev79
        return out
    out["id_kind"] = gene_id_kind(ids)
    return out


@method("var.labels")
def var_labels(names: str | None = None, descs: str | None = None, alt: str | None = None):
    """The label columns' values for every gene, in var order: ``ids`` (the var_names), ``names`` and ``alt`` (text or
    None per gene; None when the column isn't asked for or missing), ``descriptions`` factorized (``codes``, -1 for
    none, and ``values``: descriptions repeat a lot)."""
    import pandas as pd

    var = _adata().var
    have = {name: s for name, s in _text_columns(var)}

    def col(c):
        return _label_text(have[c]).tolist() if c in have else None

    out = {"ids": var.index.astype(str).tolist(), "names": col(names), "alt": col(alt), "descriptions": None}
    if descs in have:
        codes, uniques = pd.factorize(pd.Series(_label_text(have[descs])), use_na_sentinel=True)
        out["descriptions"] = {"codes": codes.tolist(), "values": [str(u) for u in uniques]}
    out.update(_id_labels(var, have))
    return out


# Attach gene info with an alias table (sclab 0.5.0.dev114; specs gene-aliases.md §4): var["gene_id_status"] (same,
# renamed, ambiguous, unknown; missing outside a run's genes), var["gene_id_current"] and var["gene_id_targets"] (an
# ambiguous gene's ";"-joined candidates). The release each gene's info came from is in History; a genome= run's genes
# are those var["gene_genome"] tags with its genome.
_ID_STATUSES = ("same", "renamed", "ambiguous", "unknown")
_GENE_GENOME = "gene_genome"
# a hosted stem ("PlasmoDB-72_Pfalciparum3D7") or a file named as one plus a known ending, as sclab.genomes reads them
# (and geneInfoRecords.ts' stemParts)
_STEM = re.compile(r"([A-Za-z][A-Za-z0-9]*)-([0-9][^_/\\]*)_([^/\\]+)")
_STEM_ENDINGS = re.compile(r"(?:_GeneAliases\.txt|\.(?:genes|aliases)\.tsv|\.meta\.json|\.gff3?|\.gtf)(?:\.gz)?$", re.I)


def _id_targets(var, have, at) -> list:
    """Per gene, the candidate ids ``var["gene_id_targets"]`` records (";"-joined); None when not recorded or without
    the column. Only the genes at positions ``at`` (the ambiguous ones) are read."""
    out: list = [None] * len(var)
    if "gene_id_targets" not in have or not len(at):
        return out
    for i, t in zip(at, _label_text(have["gene_id_targets"].iloc[at])):
        if t is not None:
            out[i] = [x.strip() for x in t.split(";") if x.strip()] or None
    return out


def _run_release(params: dict) -> str:
    """The release a run's gene info came from, as geneInfoRecords.ts' runRelease: "PlasmoDB 72" (the source's stem,
    with the recorded release), else the source's file name, else ``path_file``."""
    import os

    prov = params.get("provenance") if isinstance(params.get("provenance"), dict) else {}
    gi = prov.get("gene_info") if isinstance(prov.get("gene_info"), dict) else {}
    src = gi.get("source") if isinstance(gi.get("source"), str) else (params.get("path") if isinstance(params.get("path"), str) else None)
    name = ""
    if src:
        name = src
        if name.startswith(("http://", "https://")):
            from urllib.parse import urlparse

            name = urlparse(name).path
        name = os.path.basename(name.replace("\\", "/"))
    m = _STEM.fullmatch(_STEM_ENDINGS.sub("", name)) if name else None
    if m:
        return f"{m.group(1)} {gi.get('release') or m.group(2)}"
    return name or str(params.get("path_file") or "")


def _id_release(var) -> dict | None:
    """Per gene, the release of the Attach gene info run its id status came from: the successful runs with status
    counts (an alias table), in History order, each over its genes: a ``genome`` run's (sclab dev114) those
    ``var["gene_genome"]`` tags with it, an earlier run's its ``genes`` (a true/false var column; absent: all genes).
    Factorized: ``codes`` (-1: none) and ``values``."""
    import numpy as np
    import pandas as pd

    codes = np.full(len(var), -1, dtype=np.int64)
    values: list[str] = []
    for e in gene_info._history(_adata()):
        if (e.get("status") or "success") != "success" or str(e.get("step") or "").strip().lower().replace(" ", "_") != gene_info.STEP:
            continue
        p = e.get("params") or {}
        prov = p.get("provenance")
        if not isinstance(prov, dict) or not isinstance(prov.get("status_counts"), dict):
            continue  # a plain table, or a genome run without aliases: no id statuses
        label = _run_release(p)
        g = p.get("genes")
        if isinstance(g, str) and g in var.columns:
            mask = pd.Series(var[g]).fillna(False).to_numpy(dtype=bool)
        else:
            mask = np.ones(len(var), dtype=bool)
        genome = p.get("genome")
        if isinstance(genome, str) and genome and _GENE_GENOME in var.columns:
            mask &= (var[_GENE_GENOME].astype(object) == genome).to_numpy(dtype=bool)
        if label and label not in values:
            values.append(label)
        codes[mask] = values.index(label) if label else -1
    if not values:
        return None
    return {"codes": codes.tolist(), "values": values}


def _id_labels(var, have) -> dict:
    """var.labels' id fields (all None without ``gene_id_status``): ``id_status`` per gene (None, or one of
    _ID_STATUSES), ``id_current`` (the current id of a renamed gene, else None), ``id_targets`` (an ambiguous gene's
    candidates, else None) and ``id_release`` (factorized, _id_release)."""
    none = {"id_status": None, "id_current": None, "id_targets": None, "id_release": None}
    if "gene_id_status" not in have:
        return none
    status = [s if s in _ID_STATUSES else None for s in _label_text(have["gene_id_status"]).tolist()]
    cur = _label_text(have["gene_id_current"]).tolist() if "gene_id_current" in have else [None] * len(status)
    targets = _id_targets(var, have, [i for i, s in enumerate(status) if s == "ambiguous"])
    return {
        "id_status": status,
        "id_current": [c if s == "renamed" else None for s, c in zip(status, cur)],
        "id_targets": [t if s == "ambiguous" else None for s, t in zip(status, targets)],
        "id_release": _id_release(var),
    }


@method("var.label_save")
def var_label_save(names: str | None = None, descs: str | None = None, auto: bool = False):
    """Keep the Genes table's "Names from" / "Descriptions from" choice in the dataset (a column, or None for "None
    (use IDs)"); ``auto``: forget it (auto-detect again)."""
    uns = _adata().uns
    if not isinstance(uns.get("sclab"), dict):
        uns["sclab"] = {}
    if auto:
        uns["sclab"].pop(_LABELS_UNS, None)
    else:
        uns["sclab"][_LABELS_UNS] = json.dumps({"names": names, "descs": descs})
    return {"ok": True}


# ---------------------------------------------------------------- plot
# Scatter data for the plot area. Numbers travel as bytes, not JSON lists: a handler leaves numpy
# arrays in _BUFFERS and returns their metadata; the host takes them right after the call
# (take_buffers) and sends them as typed arrays (the Pyodide worker transfers them). Coordinates and
# values are float32 with NaN for missing; categorical codes are uint8 (< 255 categories) or uint16,
# with the type's top value (``na_code``) for missing. The bases and plottable columns are the
# dataset summary's obsm and obs.

_BUFFERS: dict = {}


def take_buffers() -> list:
    """[(name, array)] the last plot.* or result.dotplot call left (C-contiguous), then forget them."""
    out = list(_BUFFERS.items())
    _BUFFERS.clear()
    return out


def take_buffers_to(prefix: str) -> int:
    """take_buffers, written to files for the host (see dispatch_to): ``<prefix>.<i>`` holds array i's bytes,
    ``<prefix>.json`` lists [{name, dtype (numpy's str, e.g. "<f4"), n}] in that order. Returns how many arrays."""
    items = take_buffers()
    meta = []
    for i, (name, arr) in enumerate(items):
        with open(f"{prefix}.{i}", "wb") as f:
            f.write(arr.data if arr.flags.c_contiguous else arr.tobytes())
        meta.append({"name": name, "dtype": arr.dtype.str, "n": int(arr.size)})
    with open(f"{prefix}.json", "w", encoding="utf-8") as f:
        json.dump(meta, f)
    return len(items)


def _finite_range(v) -> list | None:
    import numpy as np

    ok = np.isfinite(v)
    if not ok.any():
        return None
    return [float(v[ok].min()), float(v[ok].max())]


def _obs_numbers(adata, column: str):
    """A numeric or boolean obs column as float32 (NaN for missing); ValueError for other kinds."""
    import numpy as np
    import pandas as pd

    if column not in adata.obs.columns:
        raise LookupError(f"column '{column}' missing")
    s = adata.obs[column]
    if isinstance(s.dtype, pd.CategoricalDtype) or not (pd.api.types.is_numeric_dtype(s.dtype) or pd.api.types.is_bool_dtype(s.dtype)):
        raise ValueError(f"column '{column}' is not numeric")
    return np.ascontiguousarray(s.to_numpy(dtype=np.float32, na_value=np.nan))


@method("plot.coords")
def plot_coords(data_key: str, x, y, gene_y: bool = False, layer: str | None = None, z=None):
    """Point positions: two components of ``adata.obsm[data_key]`` (``x``, ``y``: 0-based column
    positions), or two numeric obs columns (``data_key`` "metadata", ``x``/``y`` column names).
    ``gene_y`` (metadata only): ``y`` is a gene, its values in ``layer`` (None: the default, as
    plot.color), for the Gene Expression step's "<gene> vs <column>" plot. ``z`` (embeddings only):
    a third component, for the 3D plot.
    Buffers ``x`` and ``y`` (and ``z``; float32, NaN for missing)."""
    import numpy as np

    _BUFFERS.clear()  # nothing left over from a call that failed

    adata = _adata()
    t0 = time.perf_counter()
    if data_key == "metadata" and gene_y:
        if _lazy_store() is not None:  # view only: the gene from the store
            xs, ys = _obs_numbers(adata, str(x)), _lazy_gene(adata, str(y), layer)[1]
        else:
            xs, ys = _obs_numbers(adata, str(x)), _gene_values(adata, str(y), layer or _gene_layer(adata))
    elif data_key == "metadata":
        xs, ys = _obs_numbers(adata, str(x)), _obs_numbers(adata, str(y))
    else:
        if data_key not in adata.obsm:
            raise LookupError(f"data '{data_key}' missing")
        m = adata.obsm[data_key]
        m = m.to_numpy() if hasattr(m, "to_numpy") else np.asarray(m)
        if m.ndim != 2:
            raise ValueError(f"data '{data_key}' is not a matrix")
        cols = [int(x), int(y)] + ([] if z is None else [int(z)])
        if not all(0 <= c < m.shape[1] for c in cols):
            raise ValueError(f"data '{data_key}' has {m.shape[1]} components")
        xs = np.ascontiguousarray(m[:, cols[0]], dtype=np.float32)
        ys = np.ascontiguousarray(m[:, cols[1]], dtype=np.float32)
        if z is not None:
            zs = np.ascontiguousarray(m[:, cols[2]], dtype=np.float32)
            _BUFFERS.update(x=xs, y=ys, z=zs)
            return {"n": int(adata.n_obs), "x_range": _finite_range(xs), "y_range": _finite_range(ys),
                    "z_range": _finite_range(zs), "seconds": round(time.perf_counter() - t0, 3)}
    if z is not None:
        raise ValueError("A third axis needs an embedding")
    _BUFFERS.update(x=xs, y=ys)
    return {"n": int(adata.n_obs), "x_range": _finite_range(xs), "y_range": _finite_range(ys),
            "seconds": round(time.perf_counter() - t0, 3)}


def _gene_layer(adata) -> str:
    """The layer a gene is colored from by default: the log-normalized unscaled data (as the Gene
    Expression step), else X."""
    try:
        from sclab.utils import unscaled_layer
    except ImportError:
        return "X"
    try:
        return unscaled_layer(adata)
    except Exception:  # noqa: BLE001 - odd uns contents: plain X
        return "X"


def _raw_matrix(adata, layer: str):
    """adata.raw's matrix when ``layer`` is its row (expression.raw_name: the viewer's Layers lists it) and its genes are
    X's; else None."""
    if layer == "X" or layer in adata.layers or getattr(adata, "raw", None) is None:
        return None
    name, _ = expression.mem_raw(adata)
    return adata.raw.X if name == layer else None


def _gene_values(adata, gene: str, layer: str):
    """One gene's values in every cell, float32. Reads the gene's column without slicing a view."""
    import numpy as np
    import scipy.sparse as sp

    j = _gene_index(adata, gene)
    raw = _raw_matrix(adata, layer)
    if layer != "X" and layer not in adata.layers and raw is None:
        raise LookupError(f"layer '{layer}' missing")
    X = adata.X if layer == "X" else raw if raw is not None else adata.layers[layer]
    if X is None:
        raise LookupError(expression.SET_ROLES_FIRST if expression.pending(adata) else "X missing")
    if sp.issparse(X):
        if X.format == "csr":
            # CSR: one pass over the indices beats scipy's column slicing
            X = sp.csr_matrix(X) if not isinstance(X, sp.csr_matrix) else X
            hit = np.flatnonzero(X.indices == j)
            out = np.zeros(X.shape[0], dtype=np.float32)
            rows = np.searchsorted(X.indptr, hit, side="right") - 1
            out[rows] = X.data[hit]
            return out
        return np.asarray(X[:, j].toarray(), dtype=np.float32).ravel()
    return np.ascontiguousarray(np.asarray(X[:, j]), dtype=np.float32).ravel()


@method("plot.color")
def plot_color(column: str | None = None, gene: str | None = None, layer: str | None = None):
    """Per-cell colors: an obs ``column`` or a ``gene``'s values in ``layer`` (None: the default
    layer, see _gene_layer; "X" for X). Numbers: buffer ``values`` (float32, NaN for missing).
    Categorical, boolean and text columns: buffer ``codes`` (uint8/uint16, ``na_code`` for missing)
    with the ``categories`` and their ``counts``. A missing gene, layer or column raises LookupError
    ("gene 'XIST' missing"). View only (a Zarr not loaded): the gene from the store's gene-major copy of
    the layer (see _lazy_gene)."""
    import numpy as np
    import pandas as pd

    _BUFFERS.clear()  # nothing left over from a call that failed

    adata = _adata()
    t0 = time.perf_counter()
    if gene:
        if _lazy_store() is not None:  # view only: the gene from the store
            lay, v = _lazy_gene(adata, gene, layer)
        else:
            lay = layer or _gene_layer(adata)
            v = _gene_values(adata, gene, lay)
        _BUFFERS.update(values=v)
        from sclab.utils import x_name

        label = (x_name(adata) or "X") if lay == "X" else lay
        return {"kind": "numeric", "gene": gene, "layer": lay, "layer_label": label, "range": _finite_range(v),
                "n_nan": int(np.isnan(v).sum()), "seconds": round(time.perf_counter() - t0, 3)}
    if not column:
        raise ValueError("Nothing to color by")
    if column not in adata.obs.columns:
        raise LookupError(f"column '{column}' missing")
    s = adata.obs[column]
    dt = s.dtype
    if not isinstance(dt, pd.CategoricalDtype) and pd.api.types.is_numeric_dtype(dt) and not pd.api.types.is_bool_dtype(dt):
        v = np.ascontiguousarray(s.to_numpy(dtype=np.float32, na_value=np.nan))
        _BUFFERS.update(values=v)
        return {"kind": "numeric", "column": column, "range": _finite_range(v), "n_nan": int(np.isnan(v).sum()),
                "seconds": round(time.perf_counter() - t0, 3)}
    if isinstance(dt, pd.CategoricalDtype):
        codes = s.cat.codes.to_numpy().astype(np.int64)
        cats = [str(c) for c in dt.categories]
    elif pd.api.types.is_bool_dtype(dt):
        na = pd.isna(s).to_numpy()
        codes = np.where(na, -1, s.fillna(False).to_numpy(dtype=bool).astype(np.int64))
        cats = ["False", "True"]
    else:  # text: its distinct values, sorted
        codes, uniq = _factorize(s)
        codes = np.asarray(codes, dtype=np.int64)
        cats = [str(c) for c in uniq]
    if len(cats) >= 65535:
        raise ValueError(f"column '{column}' has {len(cats):,} values")
    dtype = np.uint8 if len(cats) < 255 else np.uint16
    na_code = int(np.iinfo(dtype).max)
    counts = np.bincount(codes[codes >= 0], minlength=len(cats))
    out = np.where(codes < 0, na_code, codes).astype(dtype)
    _BUFFERS.update(codes=np.ascontiguousarray(out))
    return {"kind": "categorical", "column": column, "categories": cats, "counts": counts.tolist(),
            "na_code": na_code, "n_na": int((codes < 0).sum()), "seconds": round(time.perf_counter() - t0, 3)}


@method("plot.keep_mask")
def plot_keep_mask(slot: str | None = None):
    """The cells a workflow's Keep / Drop slot (sclab's filter_rows slot ``slot``; None: the first) leaves, for its
    "Show on plot" preview: buffer ``mask`` (uint8 per cell in obs order, 1: stays), with ``kept`` and ``n_obs``. The
    slot's filters, shape and "not" (its defaults, as sclab's panel_state resolves them) through Session.selection_mask,
    the same mask its count and its run use; Drop inverts it. A column not there yet raises sclab's KeyError."""
    import numpy as np

    _BUFFERS.clear()  # nothing left over from a call that failed
    session = _session()
    state = session.processor.filter_slot_state(slot)
    values = {k: p.get("value") for k, p in state["params"].items()}
    sel = np.asarray(session.selection_mask(values.get("filters"), values.get("shape"), **{"not": values.get("not")}), dtype=bool)
    keep = ~sel if values.get("drop") else sel
    _BUFFERS.update(mask=np.ascontiguousarray(keep.astype(np.uint8)))
    return {"kept": int(keep.sum()), "n_obs": int(keep.size), "id": state["id"]}


# ---------------------------------------------------------------- genes plot tab
# The numbers of the Genes plot tab (sclab 0.5.0.dev58: sclab.tools.expression_by_group / expression_trend), as compact
# summaries: JSON for the per-group and per-bin numbers, binary buffers (see _BUFFERS) for the arrays that grow with the
# plot (violin densities, sampled points, the 2D histogram). Nothing here writes to the dataset. The cells of "Cells:
# Selection" come as a recorded selection ({"filters", "shape", "mask", "not"}, as Guided Pseudotime's cells_selection) and go to
# sclab as a boolean mask built here (a string id goes through sclab's own lookup, which creates an empty
# uns["sclab"]["selections"] when there is none: checked first).

_GENES_MIN_FIT = 50  # a fit (LOESS or spline) needs this many cells (the design's minimum)


def _genes_split_ok() -> bool:
    """Whether sclab's expression_by_group takes ``split_by`` (sclab 0.5.0.dev62): the Genes tab's Split by. env.info
    asks at boot: a release version says so without importing sclab.tools (seconds in the browser: DE, labeling, ...);
    a version that doesn't parse (a local build) is asked by importing it."""
    import inspect

    import sclab

    m = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)(?:\.dev(\d+))?", str(getattr(sclab, "__version__", "")))
    if m:
        major, minor, patch, dev = (int(x) if x is not None else None for x in m.groups())
        return (major, minor, patch) > (0, 5, 0) or ((major, minor, patch) == (0, 5, 0) and (dev is None or dev >= 62))
    try:
        from sclab.tools import expression_by_group
    except ImportError:
        return False
    try:
        return "split_by" in inspect.signature(expression_by_group).parameters
    except (TypeError, ValueError):
        return False


def _genes_clean(o):
    """``o`` with NaN and infinity as None (JSON has neither), numpy scalars as Python numbers."""
    import numpy as np

    if isinstance(o, dict):
        return {k: _genes_clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_genes_clean(v) for v in o]
    if isinstance(o, np.generic):
        o = o.item()
    if isinstance(o, float) and not np.isfinite(o):
        return None
    return o


def _genes_miss(reason: str, message: str, why: str | None = None, **extra) -> dict:
    """A state the tab shows in place of the plot (not an error): ``reason`` is one of ``gene``, ``layer``, ``column``,
    ``not_categorical``, ``not_numeric``, ``no_cells``, ``fit``; ``message`` its title, ``why`` the line under it."""
    return {"state": "miss", "reason": reason, "message": message, "why": why, **extra}


def _genes_scope(adata, gene: str, layer: str | None) -> tuple[str, str, Any, dict | None]:
    """(layer, layer label, the gene's values float32, miss): ``layer`` None is the default layer (as plot.color)."""
    from sclab.utils import x_name

    lazy = _lazy_store() is not None
    lay = layer or ("X" if lazy else _gene_layer(adata))
    label = (x_name(adata) or "X") if lay == "X" else lay
    if gene not in adata.var_names:
        hvg = adata.var["highly_variable"] if "highly_variable" in adata.var else None
        only = hvg is not None and bool(hvg.all())  # reduced to the HVGs (Keep only HVGs)
        why = f"the data holds the {adata.n_vars:,} HVGs only" if only else None
        return lay, label, None, _genes_miss("gene", f"{gene} not in the data", why, gene=gene, layer=lay, layer_label=label, hvg_only=only)
    if lay != "X" and lay not in adata.layers and not lazy and _raw_matrix(adata, lay) is None:
        return lay, label, None, _genes_miss("layer", f"layer '{lay}' missing", None, gene=gene, layer=lay, layer_label=label)
    if lazy:
        lay, v = _lazy_gene(adata, gene, layer)  # LookupError "Load the data into memory first · ..."
        label = (x_name(adata) or "X") if lay == "X" else lay
    else:
        v = _gene_values(adata, gene, lay)
    return lay, label, v, None


def _genes_source(adata, gene: str, lay: str, values):
    """(adata, layer) for sclab's expression_by_group / expression_trend of ``gene`` from the matrix ``lay``. View
    only, a matrix sclab doesn't read a gene of (``_own_gene``): the values already read, as a one-gene AnnData of the
    same cells."""
    if _lazy_store() is None:
        return adata, None if lay == "X" else lay
    src = _view_name(lay)
    if _sclab_reads(src):
        return adata, None if src == "X" else src
    import anndata as ad
    import pandas as pd

    return ad.AnnData(X=values.reshape(-1, 1), obs=adata.obs, var=pd.DataFrame(index=[gene])), None


def _genes_cells(adata, cells: str | None, selection: dict | None):
    """The cells of the tab as a boolean mask (None: all cells). ``cells`` "selection" takes ``selection`` (a recorded
    selection, see GP's cells_selection); a missing column or stale mask raises."""
    import numpy as np

    if cells != "selection":
        return None
    if not isinstance(selection, dict) or not any(selection.get(k) for k in ("filters", "shape", "mask", "not")):
        raise ValueError("No selection")
    mask = selection.get("mask")
    if isinstance(mask, str) and mask not in ((adata.uns.get("sclab") or {}).get("selections") or {}):
        # sclab's lookup would create an empty uns["sclab"]["selections"] before failing
        raise KeyError(f"selection {mask!r} not in adata.uns['sclab']['selections']")
    return np.asarray(_session().selection_mask(selection.get("filters"), selection.get("shape"), mask, **{"not": selection.get("not")}), dtype=bool)


def _genes_code_head(name: str, layer_label: str, selection: dict | None) -> list:
    L = [f"# {name} · {layer_label}", "# adata: this dataset's AnnData", "import numpy as np", "import sclab", "import plotly.graph_objects as go", ""]
    if selection:
        try:
            L += ["# Cells: the selection", *_session().mask_lines(selection), ""]
        except Exception:  # noqa: BLE001 - a selection it can't write: the call below still reads
            L += ["# Cells: the selection (mask: boolean array of the selected cells, defined by you)", ""]
    return L


def _genes_args(layer: str, selection: dict | None, **opts) -> str:
    parts = [f"layer={json.dumps(layer)}"] + (["mask=mask"] if selection else [])
    parts += [f"{k}={v!r}" if not isinstance(v, str) else f"{k}={json.dumps(v)}" for k, v in opts.items()]
    return ", ".join(parts)


def _by_group_code(gene: str, groupby: str, lay: str, label: str, selection: dict | None, split_by: str | None = None,
                   expr_threshold: float = 0, n_points: int = 0) -> list:
    """The Python of genes.by_group (the result's ``code``, a pinned Genes view's Code): sclab's call and a plotly figure
    (violins; with ``n_points`` a strip of the sampled cells)."""
    q = json.dumps
    opts = ({"split_by": split_by} if split_by else {}) | ({"expr_threshold": float(expr_threshold)} if expr_threshold else {}) \
        | ({"n_points": int(n_points)} if n_points else {})
    name = 'f\'{g["group"]} · {g["split"]}\'' if split_by else 'g["group"]'
    L = _genes_code_head(f"{gene} by {groupby}" + (f" × {split_by}" if split_by else ""), label, selection)
    L += [f"s = sclab.tools.expression_by_group(adata, {q(gene)}, {q(groupby)}, {_genes_args(lay, selection, **opts)})",
          '# s["groups"]: per group n, pct_expressing (0-100), mean, median, q1, q3, whisker_low, whisker_high (all cells, zeros included);',
          ('# points: a sample of the cells (index, value)' if n_points else
           '# grid and density: the violin of the expressing cells (its area is the fraction expressing)'), '',
          'fig = go.Figure()']
    if n_points:
        L += ['for g in s["groups"]:',
              f'    fig.add_box(y=g["points"]["value"], name={name}, boxpoints="all", jitter=0.6, fillcolor="rgba(0,0,0,0)", line_width=0)',
              f'fig.update_layout(template="simple_white", height=600, yaxis_title={q(f"{gene} · {label}")})']
    else:
        L += ['top = max(max(g["density"]) for g in s["groups"]) or 1',
              'for i, g in enumerate(s["groups"]):',
              '    half = 0.45 * np.asarray(g["density"]) / top',
              f'    fig.add_scatter(x=np.r_[i - half, (i + half)[::-1]], y=np.r_[g["grid"], g["grid"][::-1]], fill="toself", mode="lines", name={name})',
              f'fig.update_layout(template="simple_white", height=600, yaxis_title={q(f"{gene} · {label}")},',
              '                  xaxis=dict(tickvals=list(range(len(s["groups"]))), ticktext=[g["group"] for g in s["groups"]]))']
    L += ['fig']
    return L


def _trend_code(gene: str, x_key: str, lay: str, label: str, selection: dict | None, bins: int = 20, binning: str = "quantile",
                fit: str | None = None, frac: float = 0.3, roughness: float = 1, seed: int = 0, period: float | None = None,
                ci: float = 0.95, expr_threshold: float = 0) -> list:
    """The Python of genes.trend (the result's ``code``, a pinned Genes view's Code): sclab's call with the fit (LOESS:
    frac; spline: roughness, seed), the period, and a plotly figure."""
    q = json.dumps
    fit_opts = {} if not fit else {"fit": "loess", "frac": float(frac)} if fit == "loess" else {"fit": "spline", "roughness": float(roughness), "seed": int(seed)}
    opts = {"bins": int(bins), "binning": binning, **fit_opts, **({"period": float(period)} if period is not None else {}),
            **({"expr_threshold": float(expr_threshold)} if expr_threshold else {})}
    L = _genes_code_head(f"{gene} along {x_key}", label, selection)
    L += [f"s = sclab.tools.expression_trend(adata, {q(gene)}, {q(x_key)}, {_genes_args(lay, selection, **opts)})",
          '# s["bins"]: a DataFrame with n, mean, sd, sem, q1, median, q3, pct_expressing (0-100) per bin' + ('; s["fit"]: x, y, lo, hi' if fit else ''), '',
          'fig = go.Figure()',
          'b = s["bins"]',
          'fig.add_scatter(x=b["center"], y=b["mean"], mode="markers", name="Bin mean", error_y=dict(type="data", symmetric=False, array=b["q3"] - b["mean"], arrayminus=b["mean"] - b["q1"]))']
    if fit:
        L += [f'fig.add_scatter(x=s["fit"]["x"], y=s["fit"]["y"], mode="lines", name="{"LOESS" if fit == "loess" else "Spline"}")',
              f'fig.add_scatter(x=s["fit"]["x"] + s["fit"]["x"][::-1], y=s["fit"]["hi"] + s["fit"]["lo"][::-1], fill="toself", mode="none", name="{round(100 * ci)}% band")']
    L += [f'fig.update_layout(template="simple_white", height=600, xaxis_title={q(x_key)}, yaxis_title={q(f"{gene} · {label}")})', 'fig']
    return L


@method("genes.code")
def genes_code(kind: str, params: dict):
    """The Python of a pinned Genes view (its Code): ``kind`` "by_group" (gene, groupby, layer, split_by, n_points for a
    strip) or "trend" (gene, x_key, layer, bins, binning, fit, frac, roughness, seed, period), as genes.by_group /
    genes.trend write theirs; all cells. Nothing is computed. ``{"code": str}``."""
    from sclab.utils import x_name

    adata = _adata()
    p = dict(params or {})
    lay = p.get("layer") or ("X" if _lazy_store() is not None else _gene_layer(adata))
    label = (x_name(adata) or "X") if lay == "X" else lay
    if kind == "by_group":
        L = _by_group_code(str(p["gene"]), str(p["groupby"]), lay, label, None, p.get("split_by") or None,
                           float(p.get("expr_threshold") or 0), int(p.get("n_points") or 0))
    elif kind == "trend":
        period = p.get("period")
        L = _trend_code(str(p["gene"]), str(p["x_key"]), lay, label, None, int(p.get("bins", 20)), str(p.get("binning", "quantile")),
                        p.get("fit") or None, float(p.get("frac", 0.3)), float(p.get("roughness", 1)), int(p.get("seed", 0)),
                        None if period is None else float(period), float(p.get("ci", 0.95)), float(p.get("expr_threshold") or 0))
    else:
        raise ValueError(f"unknown kind {kind!r}")
    return {"code": "\n".join(L) + "\n"}


@method("genes.by_group")
def genes_by_group(gene: str, groupby: str, layer: str | None = None, cells: str | None = "all", selection: dict | None = None,
                   n_points: int = 0, expr_threshold: float = 0, n_grid: int = 64, seed: int = 0, split_by: str | None = None):
    """One gene by a categorical obs column, for the Genes tab's violins (sclab.tools.expression_by_group; the box numbers
    cover every cell of the group, the violin the expressing ones). ``layer`` None: the default layer (as plot.color),
    "X": X. ``cells`` "all" | "selection" (``selection``: filters / shape / mask as filter_rows'); ``n_points`` > 0: at most
    that many sampled cells in all (shared evenly by the groups, at least 1 each), as the points of the strip.

    Result ``{"state": "ok", gene, groupby, layer, layer_label, categories, groups, ...}`` (see protocol.ts GenesByGroup), or
    ``{"state": "miss", reason, message, why}`` for a gene, layer or column that is not there (the tab says so).
    ``split_by`` (sclab 0.5.0.dev62, see _genes_split_ok): a second categorical column; one entry per non-empty (group,
    split) pair, in group then split order, each with ``split`` and ``split_cat`` (its index in the column's categories);
    top level ``splits`` (with cells, in category order) and ``split_colors`` (sclab's colors for them, or None). One
    shared grid and bandwidth for every entry. Every entry has ``min`` and ``max``.
    Buffers: ``grid`` (float32, n_grid: the violins' shared value axis), ``density`` (float32, groups x n_grid row-major),
    and with points ``points_group`` (uint16, index into ``groups``), ``points_cell`` (uint32, position in adata),
    ``points_value`` (float32)."""
    import numpy as np
    import pandas as pd

    _BUFFERS.clear()  # nothing left over from a call that failed

    adata = _adata()
    t0 = time.perf_counter()
    if groupby not in adata.obs.columns:
        return _genes_miss("column", f"column '{groupby}' missing", None, groupby=groupby)
    kind = pd.api.types.infer_dtype(adata.obs[groupby], skipna=True)
    if kind not in ("categorical", "string", "boolean", "empty"):
        return _genes_miss("not_categorical", f"'{groupby}' is not categories", f"it holds {kind} values", groupby=groupby)
    if split_by:
        if split_by not in adata.obs.columns:
            return _genes_miss("column", f"column '{split_by}' missing", None, groupby=split_by)
        skind = pd.api.types.infer_dtype(adata.obs[split_by], skipna=True)
        if skind not in ("categorical", "string", "boolean", "empty"):
            return _genes_miss("not_categorical", f"'{split_by}' is not categories", f"it holds {skind} values", groupby=split_by)
        if not _genes_split_ok():
            raise ValueError("Split by needs sclab 0.5.0.dev62")
    lay, label, v, miss = _genes_scope(adata, gene, layer)
    if miss:
        return {**miss, "groupby": groupby}
    mask = _genes_cells(adata, cells, selection)
    from sclab.tools import expression_by_group

    data, src = _genes_source(adata, gene, lay, v)
    res = expression_by_group(data, gene, groupby, layer=src, mask=mask, n_grid=int(n_grid),
                              expr_threshold=float(expr_threshold), **({"split_by": split_by} if split_by else {}))
    groups = res["groups"]
    n_cells = int(adata.n_obs if mask is None else mask.sum())
    if not groups:
        return _genes_miss("no_cells", "No cells", None, gene=gene, groupby=groupby, n_cells=n_cells)
    codes_all = pd.Categorical(adata.obs[groupby])
    categories = [str(c) for c in codes_all.categories]
    index = {c: i for i, c in enumerate(categories)}
    keep = (codes_all.codes >= 0) & (np.ones(adata.n_obs, bool) if mask is None else mask)
    split_codes = None
    split_cats: list = []
    if split_by:
        sc_all = pd.Categorical(adata.obs[split_by])
        split_cats = [str(c) for c in sc_all.categories]
        split_codes = sc_all.codes
        keep &= split_codes >= 0
    split_index = {c: i for i, c in enumerate(split_cats)}
    x = v.astype(np.float64)
    rng = np.random.default_rng(seed)
    cap = max(1, int(n_points) // len(groups)) if n_points > 0 else 0
    pg, pc, pv = [], [], []
    out = []
    for gi, g in enumerate(groups):
        cat = index[str(g["group"])]
        inside = keep & (codes_all.codes == cat)
        scat = None
        if split_codes is not None:
            scat = split_index[str(g["split"])]
            inside &= split_codes == scat
        cell = np.flatnonzero(inside)
        vals = x[cell]
        p5, p95 = np.quantile(vals, [0.05, 0.95])
        entry = {k: g[k] for k in ("group", "n", "n_expressing", "pct_expressing", "zero_fraction", "mean", "median", "q1", "q3", "whisker_low", "whisker_high")}
        # pct_expressing is 0-100, zero_fraction 0-1 (sclab); whisker_*: Tukey's (1.5 IQR); p5 / p95: the 5-95% whiskers
        entry.update({"group": str(g["group"]), "cat": cat, "p5": float(p5), "p95": float(p95)})
        # sclab dev62 adds the extremes on every entry; an older sclab: from the cells
        entry["min"] = g["min"] if "min" in g else float(vals.min())
        entry["max"] = g["max"] if "max" in g else float(vals.max())
        if scat is not None:
            entry.update({"split": str(g["split"]), "split_cat": scat})
        out.append(entry)
        if cap:
            pick = np.sort(rng.choice(cell, min(cap, len(cell)), replace=False))
            pg.append(np.full(len(pick), gi, dtype=np.uint16))
            pc.append(pick.astype(np.uint32))
            pv.append(v[pick])
    grid = np.asarray(groups[0]["grid"], dtype=np.float32)
    dens = np.asarray([g["density"] for g in groups], dtype=np.float32)
    _BUFFERS.update(grid=np.ascontiguousarray(grid), density=np.ascontiguousarray(dens))
    if cap:
        _BUFFERS.update(points_group=np.concatenate(pg), points_cell=np.concatenate(pc), points_value=np.ascontiguousarray(np.concatenate(pv), dtype=np.float32))
    n = int(sum(e["n"] for e in out))
    q = json.dumps
    splits: list = []
    split_colors = None
    if split_by:
        splits = [c for c in split_cats if any(e.get("split") == c for e in out)]
        raw = res.get("split_colors")
        if isinstance(raw, dict):
            split_colors = [raw.get(c) for c in splits]
        elif isinstance(raw, (list, tuple)) and len(raw) == len(splits):
            split_colors = list(raw)
        elif isinstance(raw, (list, tuple)) and len(raw) == len(split_cats):
            split_colors = [raw[split_index[c]] for c in splits]
        if split_colors is not None and not all(isinstance(c, str) for c in split_colors):
            split_colors = None
    L = _by_group_code(gene, groupby, lay, label, selection if mask is not None else None, split_by, float(expr_threshold))
    return _genes_clean({
        "state": "ok", "gene": gene, "groupby": groupby, "layer": lay, "layer_label": label, "cells": "selection" if mask is not None else "all",
        "categories": categories, "groups": out, "bandwidth": res["bandwidth"], "expr_threshold": float(expr_threshold),
        "split_by": split_by or None, "splits": splits if split_by else None, "split_colors": split_colors,
        "n": n, "n_cells": n_cells, "n_dropped": n_cells - n,
        "value_range": [groups[0]["grid"][0], groups[0]["grid"][-1]], "n_grid": int(len(grid)),
        "points": {"n": int(sum(len(a) for a in pg)), "per_group": cap} if cap else None,
        "code": "\n".join(L) + "\n", "seconds": round(time.perf_counter() - t0, 3),
    })


def _genes_fit_miss(message: str, **extra) -> dict | None:
    """sclab's ValueError about the trend's fit (sclab 0.5.0.dev61: the spline, ``period``) as a miss (reason ``fit``);
    None for any other message (raised as is)."""
    if "LOESS is not periodic" in message:
        return _genes_miss("fit", "LOESS is not periodic", "use the spline", **extra)
    if message.startswith("period must be"):
        return _genes_miss("fit", "Period must be above 0", None, **extra)
    if message.startswith("fit='spline' needs"):
        return _genes_miss("fit", "No spline fit", "too few distinct x values, or gaps · use LOESS", **extra)
    return None


@method("genes.trend")
def genes_trend(gene: str, x_key: str, layer: str | None = None, cells: str | None = "all", selection: dict | None = None,
                bins: int = 20, binning: str = "quantile", fit: str | None = None, frac: float = 0.3, ci: float = 0.95,
                n_points: int = 2000, hist: list | None = None, x_log: bool = False, expr_threshold: float = 0,
                n_grid: int = 100, seed: int = 0, roughness: float = 1, period: float | None = None):
    """One gene along a numeric obs column, for the Genes tab's trend (sclab.tools.expression_trend): per-bin summaries
    (``binning`` "quantile" | "width"), a fit with its band when ``fit`` is "loess" or "spline" and there are 50+ cells
    (else ``fit`` null and ``fit_note``), the cells' sample (``n_points``, 0: none) and a 2D histogram (``hist`` [nx, ny],
    null: none; ``x_log``: log-spaced x bins for count columns). ``layer``, ``cells``, ``selection`` as genes.by_group.
    Cells without a finite x are left out (``n_dropped``).

    The spline (sclab 0.5.0.dev61; ``roughness``: higher, rougher; ``seed``: its band's bootstrap, and the sample's) also
    returns ``roughness``, ``grid_size`` and ``lam`` in ``fit``. ``period``: x is cyclic (x modulo ``period``; bins,
    fit, points, histogram and ``x_range`` over [0, period]); not with LOESS. sclab's refusals of a fit (LOESS with a
    period) are a miss with reason ``fit``; a spline that finds no grid (too few distinct values or gaps) leaves the bins and
    points and comes as ``fit`` null with a ``fit_note``.

    Result ``{"state": "ok", ...}`` (see protocol.ts GenesTrend) or ``{"state": "miss", ...}`` as genes.by_group. Buffers
    ``points_x``, ``points_y`` (float32) and ``hist_counts`` (uint32, nx x ny: ``hist_counts[i * ny + j]`` is x bin i, y bin j)."""
    import numpy as np
    import pandas as pd

    _BUFFERS.clear()  # nothing left over from a call that failed

    adata = _adata()
    t0 = time.perf_counter()
    if x_key not in adata.obs.columns:
        return _genes_miss("column", f"column '{x_key}' missing", None, x_key=x_key)
    col = adata.obs[x_key]
    if isinstance(col.dtype, pd.CategoricalDtype) or pd.api.types.is_bool_dtype(col.dtype) or not pd.api.types.is_numeric_dtype(col.dtype):
        return _genes_miss("not_numeric", f"'{x_key}' is not a number", None, x_key=x_key)
    lay, label, v, miss = _genes_scope(adata, gene, layer)
    if miss:
        return {**miss, "x_key": x_key}
    data, src = _genes_source(adata, gene, lay, v)
    mask = _genes_cells(adata, cells, selection)
    from sclab.tools import expression_trend

    period = None if period is None else float(period)
    ids = {"gene": gene, "x_key": x_key}
    if period is not None and (fit == "loess" or not period > 0):  # sclab's check, also under the fit's minimum
        return _genes_fit_miss("LOESS is not periodic" if period > 0 else "period must be > 0", **ids)
    x = col.to_numpy(dtype=np.float64, na_value=np.nan)
    if period is not None:  # as sclab: x modulo the period, in [0, period)
        with np.errstate(invalid="ignore"):
            x = np.mod(x, period)
        x[x >= period] = 0.0
    use = np.isfinite(x) & (np.ones(adata.n_obs, bool) if mask is None else mask)
    # under the minimum the fit is off: not computed (sclab's LOESS on a few tied x warns)
    spline = {"roughness": float(roughness), "period": period, "seed": int(seed)} if fit == "spline" or period is not None else {}

    def trend(fit_):
        return expression_trend(data, gene, x_key, layer=src, mask=mask, bins=int(bins), binning=binning,
                                fit=fit_, frac=float(frac), ci=float(ci), n_grid=int(n_grid), expr_threshold=float(expr_threshold), **spline)

    spline_note = None
    try:
        res = trend(fit if int(use.sum()) >= _GENES_MIN_FIT else None)
    except ValueError as e:
        if str(e).startswith("fit='spline' needs"):
            # the data are fine, only the spline is refused: bins and points stay, the message is a note
            res = trend(None)
            spline_note = "No spline fit · too few distinct x values, or gaps" + ("" if period is not None else " · use LOESS")
        elif (miss := _genes_fit_miss(str(e), **ids)) is not None:
            return miss
        else:
            raise
    n, n_dropped = int(res["n"]), int(res["n_dropped"])
    n_cells = int(adata.n_obs if mask is None else mask.sum())
    if not n:
        return _genes_miss("no_cells", "No cells", f"{n_dropped:,} cells without {x_key}" if n_dropped else None, gene=gene, x_key=x_key, n_cells=n_cells, n_dropped=n_dropped)
    curve = res["fit"]
    fit_note = spline_note or (f"Fit needs {_GENES_MIN_FIT}+ cells" if fit and n < _GENES_MIN_FIT else None)
    table = res["bins"]
    cols = {c: table[c].tolist() for c in table.columns}

    cell = np.flatnonzero(use)
    xs, ys = x[cell], v[cell].astype(np.float64)
    x_range = [0.0, period] if period is not None else [float(xs.min()), float(xs.max())]
    y_range = [float(ys.min()), float(ys.max())]
    spec = None
    pts = 0
    if n_points > 0:
        pick = np.sort(np.random.default_rng(seed).choice(len(cell), min(int(n_points), len(cell)), replace=False))
        _BUFFERS.update(points_x=np.ascontiguousarray(xs[pick], dtype=np.float32), points_y=np.ascontiguousarray(ys[pick], dtype=np.float32))
        pts = int(len(pick))
    if hist:
        nx, ny = int(hist[0]), int(hist[1])
        log = bool(x_log) and x_range[0] > 0 and period is None
        xe = np.geomspace(x_range[0], x_range[1], nx + 1) if log and x_range[1] > x_range[0] else np.linspace(*x_range, nx + 1) if x_range[1] > x_range[0] else np.linspace(x_range[0] - 0.5, x_range[1] + 0.5, nx + 1)
        ye = np.linspace(*y_range, ny + 1) if y_range[1] > y_range[0] else np.linspace(y_range[0] - 0.5, y_range[1] + 0.5, ny + 1)
        h, _, _ = np.histogram2d(xs, ys, bins=[xe, ye])
        _BUFFERS.update(hist_counts=np.ascontiguousarray(h.astype(np.uint32)))
        spec = {"nx": nx, "ny": ny, "x_edges": xe.tolist(), "y_edges": ye.tolist(), "max": int(h.max()), "x_log": log}
    q = json.dumps
    sel = selection if mask is not None else None
    L = _trend_code(gene, x_key, lay, label, sel, int(bins), binning, fit if curve else None, float(frac), float(roughness), int(seed), period,
                    float(ci), float(expr_threshold))
    return _genes_clean({
        "state": "ok", "gene": gene, "x_key": x_key, "layer": lay, "layer_label": label, "cells": "selection" if mask is not None else "all",
        "n": n, "n_cells": n_cells, "n_dropped": n_dropped, "binning": binning, "expr_threshold": float(expr_threshold),
        "bins": cols, "fit": curve, "fit_note": fit_note, "period": period, "x_range": x_range, "y_range": y_range,
        "points": {"n": pts} if pts else None, "hist": spec,
        "code": "\n".join(L) + "\n", "seconds": round(time.perf_counter() - t0, 3),
    })


# ---------------------------------------------------------------- pinned views
# sclab's pinned views (sclab.dataset.plotter._views, spec version 3) are stored in
# ``adata.uns["sclab"]["views"]`` as a JSON string, so they travel with the h5ad file and views
# pinned in the notebook show in the app and back. That module imports ipywidgets and plotly
# (not in Pyodide), so the format is read and written here; the app builds the specs.
# The app adds ``"web": {"history_success": n}``: the number of successful history entries when
# pinned. Its "data changed since pin" badge checks the later ones against what the view reads;
# here it also gives sclab's ``history_hash``, so the notebook sees the same pin point.

_VIEWS_UNS = "sclab"
_OLD_MARKER_PX = 8.0  # sclab views < v3: the marker diameter in px


def _changed_steps(entries: list) -> list:
    """The entries that changed the data, as sclab's ProcessorCore.data_hash: no plot-only
    steps (Gene Expression) and no "load"."""
    steps = getattr(getattr(S.session, "processor", None), "steps", None) or {}
    return [e for e in entries if e.get("step") != "load" and not getattr(steps.get(e.get("step")), "plot_only", False)]


def _succeeded_history() -> list:
    from sclab import read_step_history

    return [e for e in read_step_history(_adata()) if e.get("status", "success") == "success"]


def _upgrade_view(v: dict) -> dict:
    """A version < 3 spec as version 3 (sclab _views._upgrade): marker size in px -> multiplier."""
    if isinstance(v.get("v"), int) and v["v"] >= 3:
        return v
    controls = dict(v["controls"])
    try:
        px = float(controls.get("marker_size", _OLD_MARKER_PX))
    except (TypeError, ValueError):
        px = _OLD_MARKER_PX
    controls["marker_size"] = px / _OLD_MARKER_PX
    controls.setdefault("plot_height_auto", controls.get("plot_height") == 600)
    return {**v, "v": 3, "controls": controls, "settings": {**v.get("settings", {}), "marker_px": px}}


@method("views.load")
def views_load():
    """The pinned views stored in the dataset (malformed entries dropped), as spec v3. A view
    pinned in the notebook has no ``web.history_success``: it is the longest history prefix whose
    hash is the view's ``history_hash``; None when none matches (pinned on other data).
    Genes views (source "genes", the app's Genes tab) are kept beside sclab's list, in
    ``genes_views``, since sclab's own reader drops sources it doesn't know; ``views_order``
    (the ids) puts the two lists back in the Views tab's order."""
    from sclab import history_hash

    store = _adata().uns.get(_VIEWS_UNS) or {}

    def read(key):
        try:
            got = json.loads(store.get(key) or "[]")
        except (TypeError, ValueError):
            return []
        return got if isinstance(got, list) else []

    views = [
        {**_upgrade_view(v), "source": v.get("source", "controls")}
        for v in read("views")
        if isinstance(v, dict) and isinstance(v.get("controls"), dict) and v.get("source", "controls") in ("controls", "gene")
    ]
    views += [v for v in read("genes_views") if isinstance(v, dict) and v.get("source") == "genes" and isinstance(v.get("genes"), dict)
              and isinstance(v.get("id"), str)]
    order = {i: k for k, i in enumerate(read("views_order")) if isinstance(i, str)}
    views.sort(key=lambda v: order.get(v.get("id"), len(order)))  # stable: unknown ids keep their place, at the end
    succ = None
    for v in views:
        web = v.get("web") if isinstance(v.get("web"), dict) else {}
        if isinstance(web.get("history_success"), int):
            continue
        if succ is None:
            succ = _succeeded_history()
        at = None
        for k in range(len(succ), -1, -1):
            if history_hash(_changed_steps(succ[:k])) == v.get("history_hash"):
                at = k
                break
        v["web"] = {**web, "history_success": at}
    return {"views": views}


@method("views.save")
def views_save(views: list):
    """Store the pinned views in the dataset (snapshots never are). Fills sclab's ``history_hash``
    from each view's ``web.history_success``."""
    from sclab import history_hash

    succ = _succeeded_history()
    saved, genes = [], []
    for v in views:
        if not isinstance(v, dict) or v.get("source") not in ("controls", "gene", "genes"):
            continue
        k = (v.get("web") or {}).get("history_success")
        if isinstance(k, int) and 0 <= k <= len(succ):
            v = {**v, "history_hash": history_hash(_changed_steps(succ[:k]))}
        (genes if v["source"] == "genes" else saved).append(v)
    uns = _adata().uns
    if not isinstance(uns.get(_VIEWS_UNS), dict):
        uns[_VIEWS_UNS] = {}
    uns[_VIEWS_UNS]["views"] = json.dumps(saved)
    # Genes views beside sclab's list (sclab's reader keeps controls / gene views only), and the order of both
    if genes or "genes_views" in uns[_VIEWS_UNS]:
        uns[_VIEWS_UNS]["genes_views"] = json.dumps(genes)
        uns[_VIEWS_UNS]["views_order"] = json.dumps([v.get("id") for v in views if isinstance(v, dict) and v.get("source") in ("controls", "gene", "genes")])
    return {"saved": len(saved) + len(genes)}


# ---------------------------------------------------------------- Attach Metadata and Gene Expression
# Both steps run headless since sclab dev30; their panels need a little more than the schema: the
# table's preview and match counts (Attach Metadata), and app wording for their reasons and options.
# The host writes an uploaded table into ``uploads/`` under the working directory (worker
# table.upload) and passes that relative path as the step's ``path``, which the generated code records.

# Rows per chunk of table.preview's reads: Cancel lands between chunks, and progress is reported after each.
_TABLE_CHUNK = 100_000


def _table_error(e: BaseException, path: str) -> str:
    """Why a table can't be read or matched, without the path: "No such file or directory"."""
    import os

    if isinstance(e, OSError) and e.strerror:
        return e.strerror
    msg = str(e.args[0] if isinstance(e, KeyError) and e.args else e).strip() or type(e).__name__
    for prefix in (f"Cannot read {os.path.basename(path)}: ", f"Cannot use {path}: "):
        msg = msg.removeprefix(prefix)
    return msg.split("\n")[0]


def _table_keys(adata, key: str | None, target: str) -> set:
    """The cell (gene) keys a table's key column is matched to, as text: the names, or column ``key``."""
    import pandas as pd

    frame = getattr(adata, target)
    values = pd.Series(frame.index if key is None or key not in frame.columns else frame[key].to_numpy())
    return set(values.dropna().astype(str))


def _table_sep(path: str) -> str | None:
    """The separator sclab's read_table reads ``path`` with (by its suffix: .csv, .tsv/.txt, their .gz forms); None
    for .xlsx and any other type (read_table itself reads those, or says why not)."""
    from pathlib import Path

    suffixes = [s.lower() for s in Path(path).suffixes]
    if suffixes[-1:] == [".gz"]:  # a gzipped table: the suffix before (.csv.gz -> .csv)
        suffixes = suffixes[:-1] if len(suffixes) > 1 else [""]
    suffix = suffixes[-1] if suffixes else ""
    return "," if suffix == ".csv" else "\t" if suffix in (".tsv", ".txt") else None


# ---- one parse of a table for the panel and the run: sclab's own (0.5.0.dev59: AttachMetadata parses the table once per
# file version, reads the header only for the column choices and passes the parsed table to the run). The step keeps
# it until clear_cache(): freed with the session, and by table.release.

def _release_table() -> None:
    """Free the table the Attach Metadata step parsed for its panel (it is read again when needed), and Attach Gene
    Info's."""
    gene_info.clear_cache()
    steps = getattr(getattr(S.session, "processor", None), "steps", None) or {}  # keyed by the step's display name
    for step in steps.values():
        clear = getattr(step, "clear_cache", None)
        if clear is not None:
            clear()


@method("table.release")
def table_release():
    """Free the parsed table of the Attach Metadata step (sclab's AttachMetadata.clear_cache): after a run when the
    panel isn't shown, or when another step takes over. The next panel refresh reads the table again."""
    _release_table()
    return {}


def _table_chunks(path: str, sep: str, progress, **kw):
    """The table by chunks of _TABLE_CHUNK rows (pandas.read_csv as read_table reads it, gunzipped by the name), the
    bytes of the file read so far to ``progress(done, total)`` after each."""
    import gzip
    import os

    import pandas as pd

    size = os.path.getsize(path)
    with open(path, "rb") as raw:
        fh = gzip.GzipFile(fileobj=raw) if path.lower().endswith(".gz") else raw
        with pd.read_csv(fh, sep=sep, chunksize=_TABLE_CHUNK, **kw) as reader:
            for chunk in reader:
                progress(raw.tell(), size)
                yield chunk


@method("table.preview")
def table_preview(path: str, on: str | None = None, key: str | None = None, target: str = "obs"):
    """A metadata table as the Attach Metadata panel previews it: ``columns``, ``n_rows``, the key column ``on`` (None
    or not a column: the one with the most values among the cell (gene) keys in the first chunk that has any, else the
    first column) and the match: ``matched`` of ``total`` cells (genes; ``noun``) have a row, or ``problem`` when the
    table can't be matched on ``on`` (a key twice). An unreadable table raises ValueError with the reason.
    A text table is read by chunks (progress "Reading table" in bytes of the file; Cancel lands between them): the
    chunks up to the first match when guessing, then the key column only; the preview keeps nothing, so
    sclab's read_table. .xlsx is read whole."""
    import os

    import pandas as pd
    from sclab.io import read_table
    from sclab.preprocess import match_metadata

    adata = _adata()
    target = "var" if target == "var" else "obs"
    sep = _table_sep(path)
    try:
        if sep is None:
            table = read_table(path)
            columns = [str(c) for c in table.columns]
            if not columns:
                raise ValueError("No columns")
            if on is None or on not in columns:
                keys = _table_keys(adata, key, target)
                hits = [int(table[c].dropna().astype(str).isin(keys).sum()) for c in table.columns]
                best = max(range(len(hits)), key=lambda i: (hits[i], -i))
                on = columns[best] if hits[best] else columns[0]
            column = read_table(path, on)[[on]]
        else:
            progress = _load_progress("Reading table", os.path.getsize(path))
            columns, implicit, guess, keys = None, False, on is None, None
            for chunk in _table_chunks(path, sep, progress, dtype=str):
                if columns is None:
                    columns = [str(c) for c in chunk.columns]
                    implicit = not isinstance(chunk.index, pd.RangeIndex)
                    guess = guess or on not in columns
                    if not guess:
                        break
                    keys = _table_keys(adata, key, target)
                hits = [int(chunk[c].isin(keys).sum()) for c in chunk.columns]
                if max(hits, default=0):
                    on = columns[max(range(len(hits)), key=lambda i: (hits[i], -i))]
                    guess = False
                    break
            if columns is None:  # the header only
                columns = [str(c) for c in pd.read_csv(path, sep=sep, nrows=0).columns]
            if not columns:
                raise ValueError("No columns")
            if guess:
                on = columns[0]
            if implicit:  # the first column read as the index: read as read_table does
                column = read_table(path, on)[[on]]
            else:
                parts = list(_table_chunks(path, sep, progress, usecols=[columns.index(on)], dtype=str))
                column = pd.concat(parts, ignore_index=True) if parts else pd.DataFrame({on: pd.Series([], dtype=str)})
    except (OSError, ImportError, ValueError) as e:
        raise ValueError(_table_error(e, path)) from None
    out = {"name": os.path.basename(path), "columns": columns, "n_rows": int(len(column)), "on": on,
           "noun": "cells" if target == "obs" else "genes", "total": int(getattr(adata, f"n_{target}")),
           "matched": None, "problem": None}
    try:
        _, _, matched = match_metadata(adata, column, on, key, target)
    except (OSError, ImportError, KeyError, ValueError) as e:
        out["problem"] = _table_error(e, path)
        return out
    out["matched"] = int(matched.sum())
    return out


# ---------------------------------------------------------------- Make gene table (docs/contracts/gene-info.md §2)
# A GFF3 / GTF file of Files (or, on a kernel, of the server's files) made into a gene table: file-level, no History.
# The table comes back as TSV text; the app saves it to Files (files.add) with its source in the file's meta.


def _gff_progress(path: str):
    import os

    return _load_progress("Reading", os.path.getsize(path))


@method("gene_table.scan")
def gene_table_scan(path: str, feature: str | None = None):
    """A GFF3 / GTF file's feature types (counts) and attributes of the default type and of ``feature`` (fill, a
    sample): gene_info.scan. Progress "Reading" in bytes of the file. ValueError with the reason when it can't be
    read."""
    from . import files

    path = files.localize(path)
    try:
        return gene_info.scan(path, _gff_progress(path), feature)
    except (OSError, UnicodeError, ValueError) as e:
        raise ValueError(_table_error(e, path)) from None


@method("gene_table.preview")
def gene_table_preview(path: str, feature: str, id_from: str, columns: list | None = None, location: bool = False):
    """The first rows of the gene table of ``feature`` (gene_info.preview): header, rows, n_rows, repeats."""
    from . import files

    path = files.localize(path)
    try:
        return gene_info.preview(path, feature, id_from, columns or [], bool(location), _gff_progress(path))
    except (OSError, UnicodeError, ValueError) as e:
        raise ValueError(_table_error(e, path)) from None


@method("gene_table.make")
def gene_table_make(path: str, feature: str, id_from: str, columns: list | None = None, location: bool = False):
    """The whole gene table as TSV text (gene_info.make): ``{text, n_rows, repeats, header, name}``."""
    from . import files

    path = files.localize(path)
    try:
        return gene_info.make(path, feature, id_from, columns or [], bool(location), _gff_progress(path))
    except (OSError, UnicodeError, ValueError) as e:
        raise ValueError(_table_error(e, path)) from None


@method("gene_info.sniff")
def gene_info_sniff(path: str, name: str | None = None):
    """A dropped file's role read from its content (gene_info.sniff_file): gene info (a GFF / GTF or a gene table) or
    aliases (VEuPathDB's _GeneAliases.txt, a long alias table), its count and the file name's stem."""
    from . import files

    return gene_info.sniff_file(files.localize(path), name)


@method("gene_info.members")
def gene_info_members(blocks: list, key: str | None = None):
    """Genes per genome block by table membership (gene_info.members): each block's genes and conflicts, the genes
    of no genome and of two."""
    if S.adata is None:
        return {"blocks": [], "none": {"n": 0, "ids": []}, "multi": {"n": 0, "ids": []}}
    from . import files

    local = [{**b, **{k: files.localize(b[k]) for k in ("path", "aliases") if b.get(k)}} for b in blocks or []]
    return gene_info.members(S.adata, local, key)


@method("gene_info.check")
def gene_info_check(path: str, aliases: str | None = None, key: str | None = None, id_column: str | None = None,
                    genome: str | None = None):
    """A dropped file's match line (gene_info.check): a dry run of sclab's attach_gene_info with the alias table."""
    from . import files

    if S.adata is None:
        return {"matched": 0, "total": 0, "status_counts": None, "error": "No dataset"}
    return gene_info.check(S.adata, files.localize(path), files.localize(aliases) if aliases else None, key, id_column,
                           genome)


def _adapt_panel(step: str, state: dict) -> dict:
    """App wording and options for the panels of Gene Expression and Attach Metadata; Preprocess's batch count; UMAP's
    graph neighbors."""
    p = state.get("params") or {}
    if step == "gene_expression":
        # the app searches the genes itself (var.table): not all of them on every refresh
        if "gene_input" in p:
            p["gene_input"].pop("options", None)
        tk = p.get("time_key")
        if tk and tk.get("options") is not None and S.adata is not None:
            # the scatter's horizontal axis: numeric columns; "(none)" colors the main plot
            obs = S.adata.obs
            num = {str(c) for c in obs.columns if _obs_kind(obs[c])[0] == "numeric"}
            tk["options"] = [["(none)", None] if v is None else [lab, v] for lab, v in tk["options"] if v is None or v in num]
    elif step == "attach_metadata":
        if "on" in p:
            p["on"]["label"] = "Key column"
        reason = state.get("reason") or ""
        readable = len((p.get("on") or {}).get("options") or []) > 1  # sclab lists no columns for an unreadable table
        if reason.startswith("Pick a table file"):
            state["reason"] = "Choose a table file"
        elif reason.startswith("Cannot use "):
            # the panel says why under the picker (unreadable) or in the match line (a key twice: table.preview)
            state["reason"] = "Choose another key column" if readable else "Choose a table file"
        elif reason == "Choose the 'Table key' column":
            state["reason"] = "Choose a key column"
        elif reason.startswith(("No cells match", "No genes match")):
            state["reason"] = reason.split(":")[0] + " · choose another dataset key"
    elif step == gene_info.STEP and S.adata is not None:
        gene_info.adapt(S.adata, state)
    elif step == periodic.STEP and S.adata is not None:
        # the Bins hint: the cells in the smallest of the chosen time's bins, and the bins under sclab's floor
        state["periodic"] = periodic.bins_info(S.adata, {k: v.get("value") for k, v in p.items()})
    elif step == expression.ROLES_STEP and S.adata is not None:
        state["layer_roles"] = expression.roles_panel(expression.find_step(_session(), step))
    elif step == expression.TRANSFORM_STEP and S.adata is not None:
        values = {k: v.get("value") for k, v in p.items()}
        state["transform"] = expression.transform_panel(expression.find_step(_session(), step), values)
    elif step == "guided_pseudotime" and S.adata is not None:
        _adapt_gp_fit(state)
    elif step == "combine_doublets" and S.adata is not None:
        _adapt_combine(state)
    elif step == "sctype" and S.adata is not None:
        _adapt_sctype(state)
    elif step == "preprocess" and S.adata is not None:
        # "Group by" shows only with more than 1 batch: the values of sclab's batch key (processor.batch_values, set
        # with processor.batch_key; condition("has_batches") is the same test)
        state["n_batches"] = len(getattr(_session().processor, "batch_values", None) or ())
    elif step == "umap" and S.adata is not None:
        # the neighbors hint: the graph UMAP lays out (none without one)
        neighbors = S.adata.uns.get("neighbors")
        n = ((neighbors or {}).get("params") or {}).get("n_neighbors") if "connectivities" in S.adata.obsp else None
        if n is not None:
            state["n_neighbors"] = int(n)
    return state


# ---------------------------------------------------------------- scType (sclab dev67's step "sctype")
# The designer's spec (2026-12-15): Markers (a library file, Marker table or Gene sets), Format, the file's summary and
# gene match lines, Tissue, the column selects only when sclab can't tell them, Layer (log-normalized ones), Annotate
# by Clusters | Cells (StepPanel), Score threshold, the two switches, Result column.

SCTYPE_FORMATS = {"long": "Long table", "sheet": "Positive/negative", "sctype_db": "scType DB", "gmt": "Gene sets"}
SCTYPE_COLUMNS = ("gene_col", "celltype_col", "weight_col")
_SCTYPE_LABELS = {
    "markers_path": "Markers",
    "markers_format": "Format",
    "tissue": "Tissue",
    "cluster_key": "Cluster column",
    "threshold": "Score threshold",
    "penalize_non_specific": "Penalize markers shared across cell types",
    "key_added": "Result column",
}
_SCTYPE_NAME = re.compile(r"^[A-Za-z0-9_-]+$")
SCTYPE_NEEDS_PREPROCESS = "Needs log-normalized data · run Preprocess"
SCTYPE_NO_CLUSTERS = "Needs clusters · run Leiden or choose Cells"
SCTYPE_NO_NEIGHBORS = "Needs neighbors · run Neighbors"


def _n(n: int, one: str, many: str | None = None) -> str:
    return f"{n:,} {one if n == 1 else (many or one + 's')}"


def _sctype_key(values: dict) -> str | None:
    """The panel's "Match on" (an sclab before dev121, which has none: its ``match_key``)."""
    return values["gene_key"] if "gene_key" in values else genomes.match_key(S.adata)


def _sctype_info(values: dict) -> tuple[dict | None, int | None, str]:
    """sclab's describe_markers of the panel's file (match_case as set), the distinct marker genes, and why it can't
    be read ("" when it can or there is no file)."""
    from sclab.tools.labeling import sctype

    path = values.get("markers_path")
    if not path:
        return None, None, ""
    kw = {k: values.get(k) for k in ("tissue", *SCTYPE_COLUMNS)}
    fmt = values.get("markers_format") or "auto"
    try:
        if key := _sctype_key(values):  # the markers' matches as the run makes them
            kw["ids"] = genomes.match_ids(S.adata, key)
        info = sctype.describe_markers(path, fmt, var_names=S.adata.var_names,
                                       match_case=bool(values.get("match_case")), **kw)
    except ImportError:
        return None, None, ""  # openpyxl: the panel's install offer
    except (OSError, ValueError, TypeError) as e:
        return None, None, str(e).split("\n")[0]
    genes = info.get("n_genes")  # distinct marker symbols (n_markers counts rows); None until decided
    return info, genes, ""


def _adapt_sctype(state: dict) -> None:
    """scType's panel in the app's words: labels, the Format options ("Detected · Long table"), the column selects
    only when sclab can't tell them (or one is set; Weight column is always there, with "None": False), Layer
    without raw counts and scaled layers, and ``sctype``:
    {``summary`` (the file: "Long table · 412 markers · 18 cell types"), ``match`` ("396 of 412 marker genes found"),
    ``match_low`` (under half: amber), ``unreadable`` ("Can't read as long table · no gene column"), ``overwrites``
    ("Overwrites sctype"), ``has_clusters``, ``has_neighbors``}; sclab's reasons mapped."""
    import pandas as pd
    from sclab.utils import layer_keys, layer_scaled

    p = state.get("params") or {}
    values = {k: v.get("value") for k, v in p.items()}
    for k, label in _SCTYPE_LABELS.items():
        if k in p:
            p[k]["label"] = label
    info, genes, error = _sctype_info(values)
    fmt = (info or {}).get("format")
    if "markers_format" in p:
        p["markers_format"]["options"] = [
            [f"Detected · {SCTYPE_FORMATS[fmt]}" if v == "auto" and fmt in SCTYPE_FORMATS else "Detected" if v == "auto"
             else SCTYPE_FORMATS.get(v, lab), v]
            for lab, v in p["markers_format"].get("options") or []
        ]
    out: dict = {}
    if info is not None:
        n_types = info.get("n_cell_types")
        if fmt == "long" and info.get("n_markers") is not None:
            out["summary"] = f"Long table · {_n(info['n_markers'], 'marker')} · {_n(n_types, 'cell type')}"
        elif fmt == "sheet" and n_types is not None:
            out["summary"] = f"Positive/negative · {_n(n_types, 'cell type')}"
        elif fmt == "sctype_db":
            out["summary"] = f"scType DB · {_n(len(info.get('tissues') or ()), 'tissue')}"
        elif fmt == "gmt" and n_types is not None:
            out["summary"] = f"Gene sets · {_n(n_types, 'set')}"
        found = info.get("n_found")
        if found is not None and genes:
            low = found < genes / 2
            out["match"] = f"{'Only ' if low else ''}{found:,} of {genes:,} marker genes found"
            out["match"] += match_on.matched_on(_sctype_key(values))
            out["match_low"] = low
    elif error:
        what = SCTYPE_FORMATS.get(values.get("markers_format") or "", "a marker file")
        what = what if what.startswith("scType") else what.lower()
        # sclab's "Not a ScTypeDB file: no column(s) tissueType, cellName": what is missing
        detail = error.split(": ", 1)[1] if error.startswith("Not a ") and ": " in error else error
        out["unreadable"] = f"Can't read as {what} · {detail[:1].lower() + detail[1:]}"
    # the column selects: only when sclab can't tell them, or one is set; Weight column (sclab dev69) is always there
    # for a table, as it offers "None" (False: no weights; a column literally named None is "None (column)")
    ambiguous = bool((info or {}).get("ambiguous_columns"))
    for k in SCTYPE_COLUMNS:
        if k in p:
            if k != "weight_col" and p[k].get("visible") and not ambiguous and values.get(k) is None:
                p[k]["visible"] = False
            p[k]["options"] = [
                ["Detected" if v is None else "None (column)" if k == "weight_col" and v == "None" else lab, v]
                for lab, v in p[k].get("options") or []
            ]
    if "tissue" in p:
        p["tissue"]["options"] = [["Choose a tissue" if v is None else lab, v] for lab, v in p["tissue"].get("options") or []]
    # Layer: the log-normalized ones (not raw counts, not scaled, not set aside in Layer roles); the value stays
    adata, ds = S.adata, _session().dataset
    if "layer" in p and p["layer"].get("options"):
        roles = (expression.note(adata) or {}).get("roles") or {}
        keep = []
        for lab, v in p["layer"]["options"]:
            off = v == ds.counts_layer or roles.get(v) in ("counts", "scaled", "ignore")
            if not off and v is not None:
                try:
                    off = bool(layer_scaled(adata, v))
                except Exception:  # noqa: BLE001
                    off = False
            if not off or v == values.get("layer"):
                keep.append([lab, v])
        p["layer"]["options"] = keep
    # Annotate by: Clusters (categorical columns) | Cells (pools the neighbors graph)
    if "cluster_key" in p:
        cats = [[lab, v] for lab, v in p["cluster_key"].get("options") or []
                if v is not None and v in adata.obs and isinstance(adata.obs[v].dtype, pd.CategoricalDtype)]
        p["cluster_key"]["options"] = cats
        out["has_clusters"] = bool(cats)
        out["default_cluster"] = next((v for _, v in cats if v == "leiden"), cats[0][1] if cats else None)
    if "neighbors_key" in p:
        graphs = [v for _, v in p["neighbors_key"].get("options") or [] if v is not None]
        out["has_neighbors"] = bool(graphs)
        p["neighbors_key"]["label"] = "Neighbors graph"
        if len(graphs) <= 1:  # nothing to choose
            p["neighbors_key"]["visible"] = False
    key = values.get("key_added")
    if isinstance(key, str) and key and key in adata.obs:
        out["overwrites"] = f"Overwrites {key}"
    state["sctype"] = out
    # sclab's reasons in the app's words
    reason = state.get("reason") or ""
    name = os.path.basename(str(values.get("markers_path") or ""))
    if reason == "Choose a markers file":
        state["reason"] = "Choose a markers file"
    elif reason.startswith("Markers file ") and reason.endswith(" not found"):
        state["reason"] = f"Can't find {name} · choose another file"
    elif reason.startswith("Cannot read markers file"):
        state["reason"] = "Choose the format"
    elif reason.startswith("Cannot tell the columns of"):
        state["reason"] = "Choose the gene and cell type columns"
    elif reason == "Choose a 'Tissue'":
        state["reason"] = "Choose a tissue"
    elif reason.startswith("No markers in "):
        state["reason"] = f"No markers in {name}"
    elif reason == "Needs log-normalized data (run Preprocess)":
        state["reason"] = expression.NEEDS_LOGNORM if ds.counts_layer not in layer_keys(adata) else SCTYPE_NEEDS_PREPROCESS
    elif reason.startswith("None of the marker genes of"):
        # an sclab before dev121, with no "Match on" (else _match_panel has said it already)
        state["reason"] = match_on.no_match(S.adata, "sctype", values, genes or 0, _sctype_key(values), 1)
    elif reason == "Choose a 'Key added'":
        state["reason"] = "Column name required"
    if not state.get("reason") and isinstance(key, str) and key and not _SCTYPE_NAME.match(key):
        state["reason"] = "Use letters, numbers, _ or -"
    if not state.get("reason") and values.get("cluster_key") is None and not out.get("has_neighbors"):
        state["reason"] = SCTYPE_NO_NEIGHBORS  # Cells: each cell pools its neighbors


def sctype_done(entry: dict | None) -> str | None:
    """The toast after scType ran: "Labeled 8,057 cells · 14 cell types · 312 Unknown"."""
    import pandas as pd

    params = (entry or {}).get("params") or {}
    key = params.get("key_added")
    if S.adata is None or not key or key not in S.adata.obs:
        return None
    col = S.adata.obs[key]
    labeled = col.dropna()
    unknown = int(col.isna().sum())
    if isinstance(col.dtype, pd.CategoricalDtype):  # sclab's NA below the threshold; an "Unknown" category too
        unknown += int((labeled.astype(str) == "Unknown").sum())
        labeled = labeled[labeled.astype(str) != "Unknown"]
    n_types = int(labeled.astype(str).nunique())
    return f"Labeled {_n(len(labeled), 'cell')} · {_n(n_types, 'cell type')} · {unknown:,} Unknown"


def _adapt_combine(state: dict) -> None:
    """Combine calls: ``n_doublets`` (cells called doublet now: Drop doublets' count) and ``combined`` (the rule and
    methods of the last combine, from ``uns["doublet"]["params"]``, or None before one)."""
    obs, uns = S.adata.obs, S.adata.uns
    has = "doublet_label" in obs
    state["n_doublets"] = int((obs["doublet_label"] == "doublet").sum()) if has else 0
    params = (uns.get("doublet") or {}).get("params") if has and hasattr(uns.get("doublet"), "get") else None
    # a dataset read back from .h5ad holds the methods as a numpy array (no truth value): list it, don't test it
    raw = params.get("methods") if params else None
    raw = raw.tolist() if hasattr(raw, "tolist") else raw
    methods = [] if raw is None else [str(raw)] if isinstance(raw, str) else [str(m) for m in raw]
    state["combined"] = {"rule": str(params.get("rule")), "methods": methods} if params and params.get("rule") else None


def _gp_cells(obs, cells_key, cells_values, cells_selection=None):
    """The Cells selection of Guided Pseudotime as a boolean mask: ``cells_key`` one of ``cells_values`` (None: every
    category, the cells with a value; no column: all cells), and the cells ``cells_selection`` picks (sclab dev53: a
    recorded selection {"filters", "shape", "mask", "not", "n"} as filter_rows', read on the open dataset), as sclab's
    step."""
    import numpy as np

    if cells_key is None:
        cells = np.ones(len(obs), bool)
    elif cells_key not in obs:
        raise LookupError(f"Subset by '{cells_key}' not found")
    else:
        column = obs[cells_key]
        cells = (column.notna() if cells_values is None else column.isin(list(cells_values))).to_numpy()
    if isinstance(cells_selection, dict) and any(cells_selection.get(k) for k in ("filters", "shape", "mask", "not")):
        sel = cells_selection
        cells = cells & _session().selection_mask(sel.get("filters"), sel.get("shape"), sel.get("mask"), **{"not": sel.get("not")})
    return cells


def _adapt_gp_fit(state: dict) -> None:
    """Guided Pseudotime's Order for the panel, from ``obs["drawn_path"]`` (the last Order, of a run or a preview) and
    the panel's Cells selection: ``order_counts`` {``ordered``: selected cells with an order, ``too_far``: selected cells
    without one (NaN), ``fit``: selected cells in the Principal curve's fit subset (category and / or snapshot), when it has one}, ``too_far`` on the
    curve present (``loop_fit``, ``path_fit``, ``polar_fit``), and, Open only,
    ``flipped`` on ``path_fit``: the curve reversed when the panel's Start at would flip the direction (sclab's
    _start_at: the start cells' mean order above 0.5), as a run with it would do without refitting. Numbers and a
    flag, not the column."""
    import numpy as np

    obs = S.adata.obs
    if "drawn_path" not in obs:
        return
    p = state.get("params") or {}
    value = lambda name: (p.get(name) or {}).get("value")  # noqa: E731
    t = obs["drawn_path"].to_numpy(dtype=float)
    if t.shape[0] != S.adata.n_obs:
        return
    cells_key = value("cells_key")
    selected = np.ones(t.shape[0], bool)
    if cells_key is not None and cells_key in obs:
        selected = _gp_cells(obs, cells_key, list(value("cells_values") or ()))
    try:  # the Cells selection (sclab dev53); one sclab can't read is the panel's reason
        selected &= _gp_cells(obs, None, None, value("cells_selection"))
    except (KeyError, ValueError):
        pass
    far = int(np.count_nonzero(selected & np.isnan(t)))
    counts = {"ordered": int(np.count_nonzero(selected & np.isfinite(t))), "too_far": far}
    # Principal curve's fit subset (a category and / or a recorded selection snapshot) among the selected cells
    fit_key, fit_sel = value("order_fit_key"), value("order_fit_selection")
    fit_picks = isinstance(fit_sel, dict) and any(fit_sel.get(k) for k in ("filters", "shape", "mask"))
    if (fit_key is not None and fit_key in obs) or fit_picks:
        try:
            fit = _gp_cells(obs, fit_key if fit_key in obs else None, list(value("order_fit_values") or ()), fit_sel)
            counts["fit"] = int(np.count_nonzero(selected & fit))
        except (KeyError, ValueError):
            pass  # one sclab can't read is the panel's reason
    state["order_counts"] = counts
    loop, path, polar = state.get("loop_fit"), state.get("path_fit"), state.get("polar_fit")
    for fit in (loop, path, polar):
        if fit:
            fit["too_far"] = far
    root_key = value("root_key")
    if path and root_key is not None and root_key in obs:
        at = t[obs[root_key].isin(list(value("root_values") or ())).to_numpy()]
        at = at[~np.isnan(at)]
        flipped = bool(at.size and at.mean() > 0.5)
        path["flipped"] = flipped
        if flipped:
            path["curve"] = path["curve"][::-1]


# ---------------------------------------------------------------- PCA


@method("pca.variance")
def pca_variance():
    """PCA's "Plot variance ratio" (a plotly figure in the notebook; plotly isn't bundled): the explained variance
    ratio per component from ``adata.uns["pca"]``, and its running total, for the app's own figure."""
    import numpy as np

    pca = _adata().uns.get("pca", {})
    if "variance_ratio" not in pca:
        raise LookupError("Run PCA first")
    ratio = np.asarray(pca["variance_ratio"], dtype=np.float64)
    return {"ratio": _round(ratio, 6), "cumulative": _round(np.cumsum(ratio), 6)}


# the PCA view (pcs.py): computed on demand, nothing written


def _history() -> list:
    from sclab import read_step_history

    return read_step_history(_adata())


@method("pca.summary")
def pca_summary():
    """The PC list (variance, top genes) and the columns grid (protocol.ts PcaSummary)."""
    return pcs.view(_adata(), _history())


@method("pca.loadings")
def pca_loadings(pc: int, n: int = 20):
    return pcs.loadings(_adata(), pc, n)


@method("pca.enrichment")
def pca_enrichment(pc: int):
    return pcs.enrichment(_adata(), _history(), pc)


# ---------------------------------------------------------------- Guided Pseudotime
# sclab's step runs headless (dev30): its ``guide`` param is the path drawn on the plot. The
# notebook's buttons around it (Plot signal, the fitted curve, Plot start) are widget callbacks,
# not step actions, so they are here: they change nothing.

_SIGNAL_DIMS = 16  # the notebook's signal plot shows at most this many components
_SIGNAL_CELLS = 4000  # cells drawn per panel (a sample beyond that)
_LOG_COUNTS = "log1p_total_counts"  # the signal column of estimate_start's cells and curve (its StartEstimate doc)
_CURVE_POINTS = 512


def _round(a, digits: int = 4) -> list:
    import numpy as np

    return np.round(np.asarray(a, dtype=np.float64), digits).tolist()


@method("pseudotime.path_closed")
def pseudotime_path_closed(path: str) -> bool:
    """Whether a drawn path (or "auto") is closed by sclab's own check: its ends within CLOSED_TOLERANCE (5%) of its
    length, so a near-closed drawing counts (sclab.tools.cellflow.path_is_closed, dev35)."""
    from sclab.tools.cellflow import path_is_closed

    return bool(path_is_closed(path))


@method("pseudotime.signal")
def pseudotime_signal(use_rep: str, guide: dict, residue_threshold: float = 1.0, roughness: float = 0.0,
                      min_snr: float = 0.25, cells_key: str | None = None, cells_values: list | None = None,
                      cells_selection: dict | None = None):
    """Each component of ``use_rep`` along the drawn path and the fitted curve, with its SNR: the
    notebook's "Plot signal" for these values (sclab.tools.cellflow.drawn_path, then path_signal), on a
    scratch AnnData of the plotted coordinates and ``use_rep``, so ``obs["drawn_path"]`` of the data is
    not written. Only the cells of the step's Cells stage (``cells_key`` one of ``cells_values``;
    None: all categories; an empty list: none, "No cells selected", as sclab dev42's step). The first 16 components;
    at most 4000 cells (a sample)."""
    import anndata as ad
    import numpy as np
    import pandas as pd
    from sclab.tools.cellflow import drawn_path, path_signal

    adata = _adata()
    if use_rep not in adata.obsm:
        raise LookupError(f"data '{use_rep}' missing")
    basis, dims = guide.get("basis"), list(guide.get("dims", (0, 1)))
    obs = adata.obs[dims] if basis is None else pd.DataFrame(index=adata.obs_names)
    obsm = {k: adata.obsm[k] for k in dict.fromkeys(k for k in (basis, use_rep) if k is not None)}
    scratch = ad.AnnData(obs=obs, obsm=obsm)
    cells = None
    if cells_key is not None or cells_selection:
        cells = _gp_cells(adata.obs, cells_key, cells_values, cells_selection)
        if not cells.any():
            raise ValueError("No cells selected")
    near = drawn_path(scratch, guide["path"], basis, dims, residue_threshold=residue_threshold, cells=cells)
    if near.sum() < 4:
        raise ValueError("Too few cells near the path")
    found, curve, snr = path_signal(scratch, use_rep, roughness=roughness, cells=cells)
    t = found["drawn_path"].to_numpy(dtype=float)
    X = found.drop(columns="drawn_path").to_numpy(dtype=float)
    n = int(t.size)
    pick = np.arange(n)
    if n > _SIGNAL_CELLS:
        pick = np.sort(np.random.default_rng(0).choice(n, _SIGNAL_CELLS, replace=False))
    ndims = min(X.shape[1], _SIGNAL_DIMS)
    snr = snr.to_numpy(dtype=float)  # a constant component: 0 (sclab dev35)
    return {
        "use_rep": use_rep, "periodic": bool(scratch.uns["drawn_path"]["path_is_closed"]), "min_snr": float(min_snr),
        "n_cells": n, "shown": int(pick.size), "t": _round(t[pick]), "t_curve": _round(curve.index.to_numpy()),
        "dims": [{"name": str(curve.columns[i]), "snr": float(snr[i]), "values": _round(X[pick, i]),
                  "curve": _round(curve.iloc[:, i].to_numpy())}
                 for i in range(ndims)],
    }


_FIT_DOTS = 1500  # Preview fits: dots per panel (a sample)


@method("pseudotime.fit_dots")
def pseudotime_fit_dots(use_rep: str, cells_key: str | None = None, cells_values: list | None = None, max_dims: int = 16,
                        cells_selection: dict | None = None):
    """Preview fits' dots: the first ``max_dims`` columns of ``obsm[use_rep]`` against ``obs["drawn_path"]`` (the last
    Order, of a run or a preview), for the cells of the Cells selection (and ``cells_selection``) with an order; at most 1,500 (a sample, the
    same cells in every column). Buffers ``t`` (float32, the order, 0-1) and ``values`` (float32, cells x columns,
    row-major). ``periodic``: the order is of a closed path (it wraps)."""
    import numpy as np

    _BUFFERS.clear()  # nothing left over from a call that failed

    adata = _adata()
    if "drawn_path" not in adata.obs:
        raise LookupError("Preview the order first")
    if use_rep not in adata.obsm:
        raise LookupError(f"data '{use_rep}' missing")
    t = adata.obs["drawn_path"].to_numpy(dtype=float)
    ok = np.isfinite(t) & _gp_cells(adata.obs, cells_key, cells_values, cells_selection)
    idx = np.flatnonzero(ok)
    n = int(idx.size)
    if n > _FIT_DOTS:
        idx = np.sort(np.random.default_rng(0).choice(idx, _FIT_DOTS, replace=False))
    m = adata.obsm[use_rep]
    m = m.to_numpy() if hasattr(m, "to_numpy") else np.asarray(m)
    k = int(min(m.shape[1], max(1, int(max_dims))))
    _BUFFERS.update(t=np.ascontiguousarray(t[idx], dtype=np.float32),
                    values=np.ascontiguousarray(m[idx, :k], dtype=np.float32).ravel())
    info = adata.uns.get("drawn_path")
    periodic = bool(info.get("path_is_closed", False)) if isinstance(info, dict) else False
    return {"rep": use_rep, "n_cells": n, "shown": int(idx.size), "m": k, "periodic": periodic}


@method("pseudotime.curve")
def pseudotime_curve(key: str):
    """The fitted path through the cells in pseudotime order (sclab.tools.cellflow.pseudotime_curve),
    as the notebook draws it after a run, thinned to 512 points."""
    import numpy as np
    from sclab.tools.cellflow import pseudotime_curve as fitted_curve

    adata = _adata()
    info = adata.uns.get(key)
    if key not in adata.obs or f"{key}_path" not in adata.obsm or not isinstance(info, dict):
        raise LookupError(f"pseudotime '{key}' missing")
    P = fitted_curve(adata, key).to_numpy(dtype=float)
    if len(P) > _CURVE_POINTS:
        P = P[np.unique(np.linspace(0, len(P) - 1, _CURVE_POINTS).round().astype(int))]
    params = info.get("params", {})
    return {"key": key, "use_rep": str(params.get("use_rep", "")), "periodic": bool(info.get("periodic", False)),
            "points": _round(P)}


@method("pseudotime.estimate_start")
def pseudotime_estimate_start(key: str, smoothing: float = 1e-4):
    """Guided Pseudotime's Start plot (sclab.tools.cellflow.estimate_start, the notebook's "Plot
    start"): log1p total counts per cell along the pseudotime in obs[key] as computed (a start a
    run applied is undone), the smoothed curve (201 points) and the drop it finds: ``position`` on
    that axis, ``offset`` and ``flip`` for apply_start. Changes nothing. At most 4000 cells (a
    sample). None for an open path's pseudotime. The counts: obs["total_counts"], else the
    dataset's counts layer, which a Zarr in view only must load first (as sclab's step says for
    "Total counts drop")."""
    import numpy as np
    from sclab.tools.cellflow import estimate_start
    from sclab.utils import layer_keys

    adata = _adata()
    info = adata.uns.get(key)
    if key not in adata.obs or not isinstance(info, dict):
        raise LookupError(f"pseudotime '{key}' missing")
    if not info.get("periodic"):
        return None
    if "total_counts" not in adata.obs and _lazy_store() is not None:
        raise RuntimeError(_LOAD_FIRST)
    layer = _session().dataset.counts_layer  # the layer the step sums (GuidedPseudotime._counts_layer)
    found = estimate_start(adata, key, smoothing=float(smoothing),
                           layer=layer if layer in layer_keys(adata) else None)
    t = found.cells[key].to_numpy(dtype=float)
    y = found.cells[_LOG_COUNTS].to_numpy(dtype=float)
    n = int(t.size)
    pick = np.arange(n)
    if n > _SIGNAL_CELLS:
        pick = np.sort(np.random.default_rng(0).choice(n, _SIGNAL_CELLS, replace=False))
    return {
        "key": key, "smoothing": float(smoothing), "n_cells": n, "shown": int(pick.size),
        "t": _round(t[pick]), "y": _round(y[pick]),
        "t_curve": _round(found.curve.index.to_numpy()), "curve": _round(found.curve[_LOG_COUNTS].to_numpy()),
        "position": float(found.position), "offset": float(found.offset), "flip": bool(found.flip),
        "confidence": float(found.confidence), "low_confidence": bool(found.low_confidence),
    }


# ---------------------------------------------------------------- datasets: size and merge (requirements 4.13)
# One dataset is in memory at a time; a merge loads its inputs together, temporarily. The host reads each input that
# is not the open dataset (its browser copy or its source, staged to the file system) with merge.add_input, previews
# the merge (merge.preview: sclab.preprocess.merge_preview), then creates it (merge.create: sclab's merge_datasets,
# whose history starts with one "merge" entry naming the parents). The merged dataset becomes the open one and the
# inputs are freed; merge.release frees them without merging. An input's label column, if it has one, is replaced.

_MERGE: dict = {}  # input key -> AnnData read for a merge (never the open dataset)
_CURRENT = "current"  # the input key of the open dataset
_MERGE_COUNTS = "counts"  # the counts layer of the merge's parts and of the result


def _matrix_bytes(m) -> int:
    import scipy.sparse as sp

    if m is None:
        return 0
    if sp.issparse(m):
        return int(sum(getattr(m, k).nbytes for k in ("data", "indices", "indptr") if hasattr(m, k)))
    return int(getattr(m, "nbytes", 0) or 0)


def _adata_bytes(adata) -> int:
    """Memory the dataset's arrays and tables take (X, layers, obsm, obsp, varm, obs, var)."""
    from sclab.utils import layer_keys

    n = _matrix_bytes(adata.X) + sum(_matrix_bytes(adata.layers[k]) for k in layer_keys(adata))
    for m in (adata.obsm, adata.obsp, adata.varm):
        n += sum(_matrix_bytes(v) for v in m.values())
    for df in (adata.obs, adata.var):
        n += int(df.memory_usage(deep=True).sum())
    return n


@method("dataset.bytes")
def dataset_bytes():
    """The open dataset's size in memory (a Zarr in view only: what loading reads)."""
    if S.adata is None:
        raise RuntimeError("No dataset is open")
    if _lazy_store() is not None:
        return {"bytes": _load_bytes()}
    return {"bytes": _adata_bytes(S.adata)}


def _counts_matrix(adata, layer: str | None = None):
    """The raw counts of ``adata``: ``layer``, else the counts layer sclab stored, else "counts", else X."""
    from sclab.utils import layer_keys

    keys = layer_keys(adata)
    uns = adata.uns.get("sclab", {}) if hasattr(adata.uns, "get") else {}
    stored = uns.get("settings", {}).get("counts_layer") if isinstance(uns, dict) else None
    for k in (layer, stored, "counts"):
        if k and k in keys:
            return adata.layers[k]
    return adata.X


def _merge_part(adata, label: str, layer: str | None = None):
    """What a merge reads of ``adata``, without copying its data: obs (the label column dropped: replaced), var, the
    counts, the history (sclab records each parent's history hash and source) and the lineage record (sclab's
    merge_input names the parent by its record's id and signature, and the merge's sources are the parents'; without
    it each parent got a fresh id). Only these two ``uns["sclab"]`` keys: sclab builds its own parts for ``concat``
    (``uns_merge=None``), so nothing else of a parent's uns is read."""
    from anndata import AnnData

    obs = adata.obs.drop(columns=[label]) if label in adata.obs.columns else adata.obs
    uns = adata.uns.get("sclab", {}) if hasattr(adata.uns, "get") else {}
    kept = {k: uns[k] for k in ("history", lineage.KEY) if isinstance(uns, dict) and uns.get(k)}
    return AnnData(obs=obs, var=adata.var, layers={_MERGE_COUNTS: _counts_matrix(adata, layer)}, uns={"sclab": kept} if kept else {})


def _merge_inputs(inputs: list, label: str) -> list[tuple[dict, Any, Any]]:
    """(input, part, original) per input, in order. ``inputs``: ``{key, value, name}``; key "current" is the open
    dataset, the others were read by merge.add_input."""
    out = []
    for i in inputs:
        key = i.get("key")
        if key == _CURRENT:
            _need_loaded()
            orig, layer = S.adata, getattr(S.session.dataset, "counts_layer", None)
        elif key in S.datasets:  # a dataset live in the kernel: used where it is
            slot = S.datasets[key]
            if slot.session is None:
                raise LookupError(f"{i.get('name') or key} not read")
            if slot.store is not None and slot.session.bytes_to_load is not None:
                raise RuntimeError(f"{i.get('name') or slot.name} · {_LOAD_FIRST}")
            orig, layer = slot.session.adata, getattr(slot.session.dataset, "counts_layer", None)
        else:
            orig, layer = _MERGE.get(key), None
            if orig is None:
                raise LookupError(f"{i.get('name') or key} not read")
        out.append((i, _merge_part(orig, label, layer), orig))
    return out


def _merge_values(inputs: list) -> list[str]:
    values = [str(i.get("value", "")).strip() for i in inputs]
    if any(not v for v in values):
        raise ValueError("Values required")
    if len(set(values)) < len(values):
        raise ValueError("Values must differ")
    return values


@method("merge.add_input")
def merge_add_input(key: str, path: str, max_barcodes: int | None = None, format: str | None = None):
    """Read a merge input staged at ``path`` (a browser copy, or the dataset's source) and keep it under ``key``
    until merge.create or merge.release. Replaces an input of the same key. ``format``: as dataset.open."""
    from sclab.io import read_adata

    if key == _CURRENT or key in S.datasets:
        raise ValueError("The dataset is already in memory")
    _MERGE.pop(key, None)
    t0 = time.perf_counter()
    cap = int(max_barcodes) if max_barcodes and _cap_supported() else None
    adata = read_adata(path, **({"max_barcodes": cap} if cap else {}), **_format_kw(_zarr_format(path, format)))
    slash_keys.restore(adata)
    if adata.X is None:  # a file with no X: its recorded roles (a layer as X), never a choice made here
        n = expression.note(adata)
        if n is None or n["analyze"] not in adata.layers:
            raise ValueError(expression.SET_ROLES_FIRST)
        adata.X = adata.layers[n["analyze"]]
    _MERGE[key] = adata
    print(f"Read merge input {key}: {adata.n_obs} x {adata.n_vars} in {time.perf_counter() - t0:.1f} s")
    return {"key": key, "n_obs": int(adata.n_obs), "n_vars": int(adata.n_vars), "bytes": _adata_bytes(adata)}


@method("merge.release")
def merge_release(keep: list | None = None):
    """Free the merge inputs read so far, except those in ``keep``."""
    keep = set(keep or [])
    gone = [k for k in _MERGE if k not in keep]
    for k in gone:
        del _MERGE[k]
    return {"released": len(gone), "kept": sorted(_MERGE)}


def _expected_genes(X, p: float):
    """Median detected genes per cell after binomial thinning with keep probability ``p``: a gene with ``c`` counts
    stays detected with probability 1 - (1 - p)^c (its expected value per cell)."""
    import numpy as np
    import scipy.sparse as sp

    if X.shape[0] == 0:
        return 0.0
    if sp.issparse(X):
        X = X.tocsr()
        Y = X.copy()
        Y.data = 1.0 - np.power(1.0 - p, Y.data.astype(np.float64))
        per_cell = np.asarray(Y.sum(axis=1)).ravel()
    else:
        A = np.asarray(X, dtype=np.float64)
        per_cell = (1.0 - np.power(1.0 - p, A)).sum(axis=1)
    return float(np.median(per_cell))


_ID_KIND = {"ensembl": "Ensembl", "symbol": "Symbols"}  # sclab before dev79 (no id_label)
_COUNTS_CHECK = {"ok": "Integer", "not integer": "Not integer", "missing": "Missing"}


@method("merge.preview")
def merge_preview(inputs: list, join: str = "inner", label: str = "sample", equalize_depth: bool = False):
    """What merge.create would make of ``inputs`` (``{key, value, name}``: ``value`` is the cells' value in the
    label column; key "current" is the open dataset, the others come from merge.add_input): sclab's
    merge_preview, per input (cells, genes, ID kind, genes dropped and filled, counts check, median counts and
    genes per cell over the genes kept, depth ratio to the shallowest; with equalize_depth, the medians expected
    after thinning), the result's shape, the obs columns only some inputs have (``columns_partial``: column ->
    the ``value`` of each input that has it, in input order), and the blocking errors and warnings."""
    import numpy as np
    import pandas as pd
    from sclab.preprocess import merge_preview as sclab_preview

    label = str(label or "").strip()
    if not label:
        raise ValueError("Label column required")
    if join not in ("inner", "outer"):
        raise ValueError(f"Unknown join {join!r}")
    values = _merge_values(inputs)
    parts = _merge_inputs(inputs, label)
    adatas = {v: p for v, (_, p, _) in zip(values, parts)}
    pv = sclab_preview(adatas, join=join, label=label, counts_layer=_MERGE_COUNTS, equalize_depth=bool(equalize_depth))

    union = shared_ix = None
    for p in adatas.values():
        names = pd.Index(p.var_names)
        union = names if union is None else union.union(names, sort=False)
        shared_ix = names if shared_ix is None else shared_ix.intersection(names, sort=False)
    union = pd.Index([]) if union is None else union
    shared = int(pv["shared_genes"])
    medians = [pv["datasets"][v].get("median_counts") for v in values]
    known = [m for m in medians if m is not None]
    low = min(known) if known else 0.0
    errors: list[str] = []
    warnings: list[str] = []
    if len(inputs) < 2:
        errors.append("Choose at least 2 datasets")
    if join == "inner" and shared == 0:
        errors.append("No shared genes")
    rows = []
    for (i, part, orig), v in zip(parts, values):
        info = pv["datasets"][v]
        name = str(i.get("name") or v)
        row = {
            "key": i.get("key"),
            "name": name,
            "value": v,
            "n_obs": int(info["n_obs"]),
            "n_vars": int(info["n_vars"]),
            "id_kind": info.get("id_label") or _ID_KIND.get(info["id_kind"], str(info["id_kind"])),
            "genes_dropped": int(info["genes_dropped"]),
            "genes_filled": int(info["genes_filled"]),
            "counts": _COUNTS_CHECK.get(info["counts"], str(info["counts"])),
            "median_counts": info.get("median_counts"),
            "median_genes": info.get("median_genes"),
            "depth_ratio": info.get("depth_ratio"),
            "label_replaced": bool(label in orig.obs.columns),
        }
        if not part.var_names.is_unique:
            errors.append(f"{name} · gene names not unique")
        if info["counts"] != "ok":
            (errors if equalize_depth else warnings).append(f"{name} · counts not integer" + (" · can't equalize depth" if equalize_depth else ""))
        elif equalize_depth and low > 0 and row["median_counts"]:
            # expected after thinning to the shallowest: median counts scale by p (the order of the cells holds)
            p = low / row["median_counts"]
            X = part.layers[_MERGE_COUNTS]
            if join == "inner" and part.var_names.is_unique:  # outer: every gene of its own is kept
                X = X[:, np.sort(part.var_names.get_indexer(pd.Index(part.var_names).intersection(shared_ix)))]
            row["median_counts"] = low
            row["median_genes"] = _expected_genes(X, p) if p < 1 else row["median_genes"]
            row["depth_ratio"] = 1.0
        if join == "inner" and row["n_vars"] and row["genes_dropped"] > row["n_vars"] / 2:
            warnings.append(f"{name} · inner join drops {row['genes_dropped']:,} of {row['n_vars']:,} genes")
        rows.append(row)
    if equalize_depth and known and low == 0:
        errors.append("Median counts 0 · can't equalize depth")
    if any("id_label" in d for d in pv["datasets"].values()):
        # sclab decides (IDs of any kind never match symbols); its sentence becomes the app's fragment
        if any(str(e).startswith("Datasets mix") for e in pv.get("errors", [])):
            kinds = {d["id_kind"] for d in pv["datasets"].values()}
            errors.append(("Ensembl IDs" if kinds == {"ensembl", "symbol"} else "IDs") + " and symbols mixed · genes won't match")
    elif len({r["id_kind"] for r in rows}) > 1:  # sclab before dev79
        errors.append("Ensembl IDs and symbols mixed · genes won't match")
    ratios = [m / low for m in known] if low > 0 else []
    max_ratio = max(ratios) if ratios else 1.0
    if not equalize_depth and max_ratio >= 2:
        warnings.append(f"Depth differs {max_ratio:.1f}× · Equalize depth thins to {low:,.0f} median counts")
    for r in rows:
        if r["label_replaced"]:
            warnings.append(f"{r['name']} already has '{label}' · values replaced")
    for col in pv.get("obs_conflicts", {}):
        warnings.append(f"Column '{col}' differs between datasets")
    return {
        "n_obs": int(pv["n_obs"]),
        "n_vars": int(pv["n_vars"]),
        "shared_genes": shared,
        "union_genes": int(len(union)),
        "join": join,
        "label": label,
        "equalize_depth": bool(equalize_depth),
        "min_median_counts": float(low),
        "max_depth_ratio": float(max_ratio),
        "datasets": rows,
        # sclab keys the inputs by their label value, so its names are the values
        "columns_partial": {str(c): [str(n) for n in names] for c, names in pv.get("columns_partial", {}).items()},
        "errors": errors,
        "warnings": warnings,
    }


@method("merge.create")
def merge_create(inputs: list, name: str, join: str = "inner", label: str = "sample", equalize_depth: bool = False,
                 workflow: str | None = None, random_state: int = 0, lineage_ids: dict | None = None):
    """Merge ``inputs`` (as merge.preview) with sclab's merge_datasets into a new dataset ``name``, which becomes the
    open one: X and its "counts" layer are the inputs' counts, the label column is its batch key, and its history
    holds one "merge" entry (parents, join, label, equalize_depth, ...). The inputs are freed. ValueError with
    sclab's reasons if the preview has errors; a Cancel (KeyboardInterrupt) leaves everything as it was.
    ``lineage_ids``: ``{value: {"id", "content_signature"?, "name"?}}``, each input's entry in the app's records (by its
    value in the label column), recorded in its ``merge_input`` entry of the lineage record (sclab dev97; an input read
    again from its file has a fresh id of its own). An input not in it is named by its own record (``_merge_part``)."""
    from sclab.preprocess import merge_datasets

    label = str(label or "").strip()
    if not label:
        raise ValueError("Label column required")
    name = str(name or "").strip()
    if not name:
        raise ValueError("Name required")
    values = _merge_values(inputs)
    parts = _merge_inputs(inputs, label)
    for _, part, orig in parts:  # each parent's record signed now (unsigned, or changed outside the steps)
        lineage.merge_parent(part, orig)
    adatas = {v: p for v, (_, p, _) in zip(values, parts)}
    t0 = time.perf_counter()
    ids = {str(k): v for k, v in (lineage_ids or {}).items() if str(k) in adatas}
    merged = merge_datasets(adatas, join=join, label=label, counts_layer=_MERGE_COUNTS, equalize_depth=bool(equalize_depth), random_state=int(random_state),
                            lineage_ids=ids or None)
    # the label column is the batch key (Session reads it from the stored settings, as the dashboard writes them)
    merged.uns.setdefault("sclab", {})["settings"] = {"batch_key": label, "counts_layer": _MERGE_COUNTS}
    citations.set_parents(merged, [citations.parent_record(v, orig) for v, (_, _, orig) in zip(values, parts)])
    del adatas, parts
    _MERGE.clear()
    # browser: the open dataset was an input, freed; kernel: the inputs stay live, the merged dataset is added
    with _reading():
        S.name, S.source, S.max_barcodes, S.source_format = name, None, None, None
        _new_session(merged, workflow)
    print(f"Merged {len(values)} datasets: {merged.n_obs} x {merged.n_vars} in {time.perf_counter() - t0:.1f} s")
    return summary()


# ---------------------------------------------------------------- memory (Settings › Memory)
# What holds memory and what can be freed: the datasets in memory, restore points, the module's caches. The total and
# the limit: a Jupyter kernel's process RSS against its cgroup / spawner / host limit (kernel.memory_info); in the
# browser the worker fills them (allocated wasm bytes against WebAssembly's 4 GB) and adds the restore points it keeps
# in browser storage (OPFS) to the ones found here.

# where restore points leave files in this process (the browser worker's MEMFS staging folder; transient copies, normally
# gone right after a save or a restore): tests point it elsewhere
RESTORE_DIRS: list = ["/snap"]


def _restore_files() -> list[dict]:
    """The restore point files in RESTORE_DIRS: [{id, bytes, mtime}], oldest first."""
    out = []
    for d in RESTORE_DIRS:
        try:
            names = os.listdir(d)
        except OSError:
            continue
        for n in names:
            path = os.path.join(d, n)
            if not n.endswith(".h5ad") or not os.path.isfile(path):
                continue
            st = os.stat(path)
            out.append({"id": n[:-5], "bytes": int(st.st_size), "mtime": float(st.st_mtime), "path": path})
    out.sort(key=lambda f: f["mtime"])
    return out


def _frame_bytes(x) -> int:
    """A pandas DataFrame's, Series' or Index's memory (deep), 0 for anything else."""
    try:
        n = x.memory_usage(deep=True)
        return int(n.sum()) if hasattr(n, "sum") else int(n)
    except Exception:  # noqa: BLE001 - not a pandas object
        return 0


def _cache_bytes() -> int:
    """The module's caches of the active dataset: per-cell totals (dot plot), the lower-cased index of the last table
    searched. (The table sclab's Attach Metadata parsed for its panel is freed by Clear but not measured: sclab has no
    public size for it.)"""
    n = sum(int(getattr(v, "nbytes", 0)) for v in _TOTALS.values())
    return n + sum(_frame_bytes(text) for _, text in _index_text.values())


def _process_memory() -> dict:
    """{used, limit, source, estimate}: the kernel's RSS and limit (kernel.memory_info); in the browser all None (the
    host fills them)."""
    if not _in_kernel():
        return {"used": None, "limit": None, "source": None, "estimate": False}
    try:
        from .kernel import memory_info

        info = memory_info()
    except Exception:  # noqa: BLE001 - no psutil, no kernel module
        info = None
    if not info:
        return {"used": None, "limit": None, "source": None, "estimate": True}
    return {"used": int(info["used"]), "limit": int(info["limit"]), "source": info.get("source"), "estimate": False}


@method("memory.report")
def memory_report():
    """What memory holds (Settings › Memory): ``used``, ``limit`` (bytes, None when unknown), ``source`` ("cgroup" or
    "host" in a kernel), ``estimate`` (used is not measured: the sum of the parts), ``environment``; ``datasets``
    [{id, name, bytes (None when unknown), active, lazy}], ``restore`` {count, bytes, items: [{id, bytes, mtime}]}
    (files in this process; the browser worker adds those in browser storage), ``caches`` {bytes}."""
    datasets = []
    for key, slot in S.datasets.items():
        if slot.session is None:
            continue
        try:
            size = _slot_bytes(slot)
        except Exception:  # noqa: BLE001 - a dataset that can't be measured
            size = None
        lazy = slot.store is not None and slot.session.bytes_to_load is not None
        datasets.append({"id": key, "name": slot.name, "bytes": size, "active": key == S.active, "lazy": lazy})
    files = _restore_files()
    try:
        caches = _cache_bytes()
    except Exception:  # noqa: BLE001
        caches = None
    out = {
        **_process_memory(),
        "environment": S.environment,
        "datasets": datasets,
        "restore": {"count": len(files), "bytes": sum(f["bytes"] for f in files),
                    "items": [{k: f[k] for k in ("id", "bytes", "mtime")} for f in files]},
        "caches": {"bytes": caches},
    }
    if out["used"] is None and _in_kernel():
        # no measure: the parts known
        out["used"] = sum(d["bytes"] or 0 for d in datasets) + (caches or 0)
    return out


@method("memory.drop_restore_points")
def memory_drop_restore_points(keep_latest: bool = True):
    """Delete this process's restore point files (RESTORE_DIRS) but the newest (``keep_latest``), or all. Returns
    ``{dropped, freed}`` (bytes)."""
    files = _restore_files()
    drop = files[:-1] if keep_latest else files
    freed = 0
    for f in drop:
        try:
            os.remove(f["path"])
        except OSError:
            continue
        freed += f["bytes"]
    return {"dropped": len(drop), "freed": freed}


@method("memory.clear_caches")
def memory_clear_caches():
    """Free the module's caches (they are computed or read again when needed). Returns ``{freed}`` (bytes)."""
    try:
        freed = _cache_bytes()
    except Exception:  # noqa: BLE001
        freed = 0
    _TOTALS.clear()
    _index_text.clear()
    _release_table()
    gc.collect()
    return {"freed": freed}


# ---------------------------------------------------------------- debug


@method("debug.sleep")
def debug_sleep(seconds: float):
    """Busy Python loop in short slices, so an interrupt (Cancel) can land."""
    t0 = time.perf_counter()
    n = 0
    while time.perf_counter() - t0 < seconds:
        n += sum(range(10_000))  # keep the interpreter busy; checks for signals between bytecodes
    return {"slept": round(time.perf_counter() - t0, 2)}


# the Files library (its preview method; a kernel serves the rest): imported last, it registers with this module
from . import files  # noqa: E402
from . import cells_export  # noqa: E402  (Export table: table.export_info, table.export_csv)
# the debug UMAP explorer's grid (debug.umap_grid; the app shows it with ?debug=umap): registers with this module
from . import umapgrid  # noqa: E402,F401
# the viewer tier's temporary analyses (viewer.temp_de, viewer.temp_score, viewer.temp_discard): register with this module
from . import viewer_temp  # noqa: E402,F401
