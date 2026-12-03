"""RPC layer between the sclab web app and sclab.

The host (a Pyodide worker today, a Jupyter kernel later) calls ``dispatch(method,
params_json)`` and gets back a JSON string. Handlers return plain JSON-able data; shapes
are mirrored in ``src/lib/backend/protocol.ts``.

Only this module knows about sclab's internals. Keep it free of JS/Pyodide imports so the
same code runs in a kernel.
"""

from __future__ import annotations

import asyncio
import json
import sys
import time
import traceback
from typing import Any, Callable

HANDLERS: dict[str, Callable[..., Any]] = {}


class State:
    """Process-wide state: the open dataset, wrapped in a headless sclab Session."""

    session = None  # sclab.session.Session
    # features the host can install on demand: {"scrublet": {"packages": [...], "bytes": n}}
    installable: dict = {}
    name: str | None = None
    source: str | None = None
    max_barcodes: int | None = None
    # workflows imported this session: {name: TOML text}
    custom: dict = {}
    # a Zarr opened lazily (dataset.view): its group and what X would take to read; None once
    # loaded (dataset.load) or for a dataset read whole
    lazy: "_Lazy | None" = None
    # host hook for progress of long reads: progress(label, done, total) (the Pyodide worker
    # sets a JS function: a "progress" event of the running request); None: print nothing
    progress: Callable | None = None

    @property
    def adata(self):
        return None if self.session is None else self.session.adata


S = State()


def set_progress(fn) -> None:
    """The host's progress hook (see State.progress)."""
    S.progress = fn


def _new_session(adata, workflow=None):
    """A Session on ``adata``. ``workflow``: a built-in's key, TOML text or a Workflow — the one
    chosen in the app, which the host always sends; None: sclab's default."""
    from sclab.session import Session

    if isinstance(workflow, str):
        workflow = _parse_workflow(workflow)
    kw = {} if workflow is None else {"workflow": workflow}
    S.session = Session(adata, source=S.source, max_barcodes=S.max_barcodes, **kw)


def method(name: str):
    def deco(fn):
        HANDLERS[name] = fn
        return fn

    return deco


async def dispatch(name: str, params_json: str) -> str:
    """Run one method. Returns ``{"ok": true, "result": ...}`` or ``{"ok": false, "error": ...}``."""
    try:
        fn = HANDLERS.get(name)
        if fn is None:
            raise NotImplementedError(f"Unknown method {name!r}")
        params = json.loads(params_json) if params_json else {}
        result = fn(**params)
        if asyncio.iscoroutine(result):
            result = await result
        return json.dumps({"ok": True, "result": result}, default=_json_default)
    except KeyboardInterrupt:
        return json.dumps({"ok": False, "error": {"type": "Cancelled", "message": "Cancelled"}})
    except BaseException as e:  # noqa: BLE001 - every error goes back to the UI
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


@method("env.info")
def env_info():
    import sclab

    try:
        import pyodide  # type: ignore

        pyo = pyodide.__version__
    except ImportError:
        pyo = None
    return {
        "sclab": sclab.__version__,
        "python": sys.version.split()[0],
        "pyodide": pyo,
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
        # "slot": the workflow slot it ran from, present only when not the step's first slot;
        # "slot_label": that slot's label when it ran (newer sclab)
        hist = [
            {
                **{k: e.get(k) for k in keys},
                **({"slot": e["slot"]} if e.get("slot") else {}),
                **({"slot_label": e["slot_label"]} if e.get("slot_label") else {}),
            }
            for e in read_step_history(adata)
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
        "layers": layer_keys(adata),
        "x_name": x_name(adata),
        "obsm": [{"key": str(k), "width": int(v.shape[1]) if getattr(v, "ndim", 1) > 1 else 1} for k, v in adata.obsm.items()],
        "obsp": [str(k) for k in adata.obsp.keys()],
        "uns_keys": [str(k) for k in adata.uns.keys()],
        "history": hist,
        "lazy": False,
    }
    lz = S.lazy
    if lz is not None and adata is S.adata:
        # X and the layers are empty placeholders: what the store holds instead
        out.update(x_dtype=lz.x_dtype, x_sparse=lz.x_sparse, layers=list(lz.layers), obsp=list(lz.obsp), lazy=True,
                   load_bytes=lz.load_bytes)
    return out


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


@method("dataset.inspect")
def dataset_inspect(path: str):
    """Cheap facts for the size check: shape, non-zeros per matrix, format. Reads headers only."""
    import os

    import h5py

    if _is_zarr(path):
        return _zarr_inspect(path)
    size = os.path.getsize(path)
    info = {"format": "other", "format_label": "", "bytes": size, "n_obs": None, "n_vars": None,
            "matrices": [], "obsm": [], "can_cap_barcodes": False}
    if not h5py.is_hdf5(path):
        info["format_label"] = path.rsplit(".", 1)[-1]
        return info
    with h5py.File(path, "r") as f:
        if "matrix" in f and "shape" in f["matrix"]:  # 10x Genomics HDF5
            n_vars, n_obs = (int(x) for x in f["matrix/shape"][()])
            data = f["matrix/data"]
            info.update(format="10x-h5", format_label="10x Genomics .h5", n_obs=n_obs, n_vars=n_vars,
                        matrices=[{"name": "X", "nnz": int(data.shape[0]), "dtype": str(data.dtype), "sparse": True}],
                        can_cap_barcodes=_cap_supported())
            return info
        if "X" in f or "obs" in f:  # AnnData h5ad
            comp = None
            x = f.get("X")
            if x is not None:
                ds = x if isinstance(x, h5py.Dataset) else x.get("data")
                comp = getattr(ds, "compression", None)
                shape = x.attrs.get("shape") if isinstance(x, h5py.Group) else x.shape
                if shape is not None:
                    info["n_obs"], info["n_vars"] = int(shape[0]), int(shape[1])
                m = _matrix_info("X", x)
                if m:
                    info["matrices"].append(m)
            for k in f.get("layers", {}):
                m = _matrix_info(k, f["layers"][k])
                if m:
                    info["matrices"].append(m)
            info["obsm"] = list(f.get("obsm", {}).keys())
            info["format"] = "h5ad"
            info["format_label"] = "AnnData .h5ad" + (f", {comp}" if comp else "")
            return info
    info["format_label"] = "HDF5"
    return info


@method("dataset.open")
def dataset_open(path: str, name: str | None = None, max_barcodes: int | None = None, workflow: str | None = None):
    """Read a file the host already staged at ``path`` (the host handles URLs and uploads).
    ``workflow``: a built-in's key or TOML text: the one chosen in the app. The host always sends
    it: workflows live in the app, not in the data (sclab dev27+ stores none and ignores an old
    copy); None: Standard."""
    from sclab.io import read_adata

    cap = int(max_barcodes) if max_barcodes and _cap_supported() else None
    t0 = time.perf_counter()
    S.session = S.lazy = None  # free the old dataset before reading the new one
    S.name = name or path.rsplit("/", 1)[-1]
    # the generated code reads the file by its original name, not the staging path
    S.source, S.max_barcodes = S.name, cap
    adata = read_adata(path, **({"max_barcodes": cap} if cap else {}))
    _new_session(adata, workflow)
    print(f"Read {S.name}: {adata.n_obs} x {adata.n_vars} in {time.perf_counter() - t0:.1f} s")
    return summary()


@method("snapshot.write")
def snapshot_write(path: str):
    """Write the open dataset to ``path`` (uncompressed h5ad: fast to write and read back)."""
    _need_loaded()
    t0 = time.perf_counter()
    S.adata.write_h5ad(path)
    return {"seconds": round(time.perf_counter() - t0, 2)}


@method("snapshot.read")
def snapshot_read(path: str, workflow: str | None = None):
    """Replace the open dataset with the snapshot at ``path`` (the name stays). ``workflow``: the
    one chosen in the app (see dataset.open), not the one the snapshot stored."""
    from anndata import read_h5ad

    S.session = S.lazy = None
    _new_session(read_h5ad(path), workflow)  # the history travels in uns["sclab"], so the session resumes it
    return summary()


@method("dataset.summary")
def dataset_summary():
    return summary()


# ---------------------------------------------------------------- Zarr: view only, then load
# A .zarr (a local folder the host mounted read-only, or an http(s) URL) opens lazily: obs, var,
# obsm and uns are read; X, the layers, obsp, varm and varp are not. Empty sparse placeholders of
# the right shape stand in for X and the layers, because sclab's Session needs an X. Color by gene
# reads one column (sclab.io.gene_values: the store's X/csc). dataset.load then reads the rest,
# with progress in bytes, cancellable between pieces (KeyboardInterrupt); until it returns, the
# lazy session stays as it was. Steps and anything that reads X refuse to run before it.

# sclab.io.read_adata's default: a var column promoted to the index
_VAR_NAMES = "gene_ids"
# pieces read between progress reports (and chances for Cancel to land)
_PIECE_BYTES = 32 << 20


def _is_zarr(path) -> bool:
    return str(path).rstrip("/").lower().endswith(".zarr")


def _open_group(path):
    """The store's root group, read-only: a local path or an http(s) URL (sclab's reader: a
    FetchStore in Pyodide, which needs JSPI)."""
    try:  # TODO(scLab Dev): a public way to open the group read_adata reads
        from sclab._io import _zarr_group
    except ImportError:
        import zarr

        return zarr.open_group(path, mode="r")
    return _zarr_group(path)


def _is_array(node) -> bool:
    import zarr

    return isinstance(node, zarr.Array)


def _arrays_of(node) -> list:
    """The zarr arrays an element's values live in: itself, or a sparse matrix's three."""
    if _is_array(node):
        return [node]
    if node.attrs.get("encoding-type") in ("csr_matrix", "csc_matrix"):
        return [node[k] for k in ("data", "indices", "indptr")]
    return []


def _elem_bytes(node) -> int:
    return int(sum(a.nbytes for a in _arrays_of(node)))


class _Lazy:
    """What a lazily opened store holds beyond what was read."""

    def __init__(self, group, path: str):
        import numpy as np

        self.group, self.path = group, path
        keys = set(group.keys())
        x = group["X"] if "X" in keys else None
        self.has_x = x is not None
        self.x_sparse = bool(x is not None and not _is_array(x))
        data = None if x is None else (x if _is_array(x) else x["data"])
        self.x_dtype = str(np.dtype(data.dtype)) if data is not None else "float32"
        self.x_csc = bool(self.x_sparse and "csc" in set(x.keys()))
        sub = lambda k: sorted(group[k].keys()) if k in keys else []  # noqa: E731
        self.layers, self.obsp = sub("layers"), sub("obsp")
        # what dataset.load reads piece by piece (the rest is small, read whole)
        self.bulk = ([("X", x)] if x is not None else []) + [
            (f"{k}/{name}", group[k][name]) for k in ("layers", "obsp", "varm", "varp") for name in sub(k)
        ]
        self.load_bytes = sum(_elem_bytes(n) for _, n in self.bulk)

    def matrices(self) -> list:
        """X, then the layers: dataset.inspect's ``matrices``."""
        out = []
        for name, node in self.bulk:
            if name != "X" and not name.startswith("layers/"):
                continue
            arrs = _arrays_of(node)
            if not arrs:
                continue
            sparse = len(arrs) == 3
            shape = arrs[0].shape
            nnz = int(shape[0]) if sparse else int(_prod(shape))
            out.append({"name": name.split("/", 1)[-1], "nnz": nnz, "dtype": str(arrs[0].dtype), "sparse": sparse})
        return out

    def shape(self) -> tuple[int | None, int | None]:
        for name, node in self.bulk:
            if name != "X":
                continue
            shape = node.shape if _is_array(node) else node.attrs.get("shape")
            if shape is not None:
                return int(shape[0]), int(shape[1])
        return None, None


def _prod(shape) -> int:
    n = 1
    for s in shape:
        n *= int(s)
    return n


def _zarr_inspect(path: str) -> dict:
    """dataset.inspect of a .zarr: shape, non-zeros and the bytes dataset.load would read, from the
    store's metadata (one request with consolidated metadata). ``bytes``: what the folder takes on
    disk (0 for a URL: unknown without listing)."""
    import os

    group = _open_group(path)
    lz = _Lazy(group, path)
    size = 0
    if not str(path).startswith(("http://", "https://")):
        for root, _dirs, files in os.walk(path):
            size += sum(os.path.getsize(os.path.join(root, f)) for f in files)
    n_obs, n_vars = lz.shape()
    fmt = getattr(getattr(group, "metadata", None), "zarr_format", None)
    return {"format": "zarr", "format_label": f"Zarr store (v{fmt})" if fmt else "Zarr store", "bytes": size,
            "n_obs": n_obs, "n_vars": n_vars, "matrices": lz.matrices(),
            "obsm": sorted(group["obsm"].keys()) if "obsm" in set(group.keys()) else [],
            "can_cap_barcodes": False, "load_bytes": lz.load_bytes, "gene_columns": lz.x_csc}


def _promote_var_names(adata) -> None:
    if _VAR_NAMES in adata.var:
        adata.var = adata.var.set_index(_VAR_NAMES)


def _lazy_adata(lz: _Lazy):
    """obs, var, obsm and uns; empty placeholders for X and the layers."""
    import anndata as ad
    import numpy as np
    import scipy.sparse as sp
    from anndata.io import read_elem

    g = lz.group
    keys = set(g.keys())
    parts = {k: read_elem(g[k]) for k in ("obs", "var", "obsm", "uns") if k in keys}
    n_obs, n_vars = len(parts["obs"]), len(parts["var"])
    empty = lambda: sp.csr_matrix((n_obs, n_vars), dtype=np.dtype(lz.x_dtype))  # noqa: E731
    adata = ad.AnnData(X=empty(), layers={k: empty() for k in lz.layers}, **parts)
    _promote_var_names(adata)
    return adata


class _Ticker:
    """Progress in bytes through the host hook, at most every 0.1 s (and at the end)."""

    def __init__(self, label: str, total: int):
        self.label, self.total, self.done, self.last = label, int(total), 0, 0.0

    def __call__(self, n: int):
        self.done += int(n)
        now = time.perf_counter()
        if S.progress is not None and (now - self.last >= 0.1 or self.done >= self.total):
            self.last = now
            try:
                S.progress(self.label, self.done, self.total)
            except Exception as e:  # noqa: BLE001 - progress is cosmetic
                # Cancel's interrupt landing inside the call into JS surfaces as a ConversionError
                # (the KeyboardInterrupt is consumed there): treat it as the Cancel it was
                if type(e).__name__ == "ConversionError":
                    raise KeyboardInterrupt from e
                print(f"progress hook: {type(e).__name__}: {e}", file=sys.stderr)


def _read_array(arr, tick):
    """A zarr array into memory, in pieces of whole shards (or chunks) of about _PIECE_BYTES."""
    import numpy as np

    out = np.empty(arr.shape, dtype=arr.dtype)
    n = out.shape[0] if out.ndim else 0
    if not n or not out.size:
        tick(out.nbytes)
        return out
    row = out.nbytes // n
    unit = int((getattr(arr, "shards", None) or arr.chunks)[0])
    step = unit * max(1, _PIECE_BYTES // max(1, row * unit))
    for a in range(0, n, step):
        b = min(n, a + step)
        out[a:b] = arr[a:b]
        tick((b - a) * row)
    return out


def _read_counted(node, tick):
    """One element whole: a sparse matrix or an array piece by piece, anything else at once."""
    import scipy.sparse as sp
    from anndata.io import read_elem

    if _is_array(node):
        return _read_array(node, tick)
    enc = node.attrs.get("encoding-type")
    if enc in ("csr_matrix", "csc_matrix"):
        data, indices, indptr = (_read_array(node[k], tick) for k in ("data", "indices", "indptr"))
        cls = sp.csr_matrix if enc == "csr_matrix" else sp.csc_matrix
        return cls((data, indices, indptr), shape=tuple(node.attrs["shape"]))
    return read_elem(node)


def _read_whole(lz: _Lazy):
    """The store as sclab.io.read_adata reads it, the big elements piece by piece with progress.
    TODO(scLab Dev): read_adata with a progress callback would replace this."""
    import anndata as ad
    from anndata.io import read_elem

    g = lz.group
    keys = set(g.keys())
    tick = _Ticker("Loading dataset", lz.load_bytes)
    tick(0)
    read = {name: _read_counted(node, tick) for name, node in lz.bulk}
    parts = {k: read_elem(g[k]) for k in ("obs", "var", "obsm", "uns") if k in keys}
    for k in ("layers", "obsp", "varm", "varp"):
        parts[k] = {name.split("/", 1)[1]: v for name, v in read.items() if name.startswith(k + "/")}
    if "raw" in keys and not _is_array(g["raw"]) and "X" in set(g["raw"].keys()):  # anndata writes an empty array for no raw
        parts["raw"] = read_elem(g["raw"])
    adata = ad.AnnData(X=read.get("X"), **parts)
    _promote_var_names(adata)
    return adata


def _need_loaded():
    if S.adata is None:
        raise RuntimeError("No dataset is open")
    if S.lazy is not None:
        raise RuntimeError("Dataset not loaded · view only")


@method("dataset.view")
def dataset_view(path: str, name: str | None = None, workflow: str | None = None):
    """Open a .zarr lazily (see above) at ``path``: a local folder or an http(s) URL. View only
    until dataset.load. ``workflow``: as dataset.open."""
    t0 = time.perf_counter()
    S.session = S.lazy = None
    S.name = name or str(path).rstrip("/").rsplit("/", 1)[-1]
    S.source, S.max_barcodes = S.name, None
    lz = _Lazy(_open_group(path), path)
    adata = _lazy_adata(lz)
    _new_session(adata, workflow)
    S.lazy = lz
    print(f"Opened {S.name} lazily: {adata.n_obs} x {adata.n_vars} in {time.perf_counter() - t0:.1f} s")
    return summary()


@method("dataset.load")
def dataset_load(workflow: str | None = None):
    """Read the lazily opened store whole: progress "Loading dataset" in bytes (``load_bytes`` of
    the summary). Cancel (KeyboardInterrupt) leaves the view-only session as it was. Views pinned
    while view only are kept. ``workflow``: the one chosen in the app; None: the session's."""
    lz = S.lazy
    if lz is None:
        return summary()
    t0 = time.perf_counter()
    adata = _read_whole(lz)
    views = (S.adata.uns.get(_VIEWS_UNS) or {}).get("views") if S.adata is not None else None
    if views is not None:
        if not isinstance(adata.uns.get(_VIEWS_UNS), dict):
            adata.uns[_VIEWS_UNS] = {}
        adata.uns[_VIEWS_UNS]["views"] = views
    old = S.session
    wf = workflow if workflow is not None else (old.workflow if old is not None else None)
    S.session = None
    try:
        _new_session(adata, wf)
    except BaseException:
        S.session = old
        raise
    S.lazy = None
    print(f"Loaded {S.name}: {adata.n_obs} x {adata.n_vars}, {lz.load_bytes / 2**20:.0f} MB in {time.perf_counter() - t0:.1f} s")
    return summary()


def _lazy_gene(adata, gene: str, layer: str | None):
    """A gene's values from the store (view only): X's column, through the store's X/csc."""
    import numpy as np

    if layer not in (None, "X"):
        raise LookupError(f"layer '{layer}' not loaded · view only")
    if gene not in adata.var_names:
        raise LookupError(f"gene '{gene}' missing")
    loc = adata.var_names.get_loc(gene)
    j = int(loc.start or 0) if isinstance(loc, slice) else int(loc) if isinstance(loc, (int, np.integer)) else int(np.flatnonzero(loc)[0])
    lz = S.lazy
    x = lz.group["X"] if lz.has_x else None
    if x is not None and _is_array(x):
        v = x[:, j]
    elif lz.x_csc:
        from sclab.io import gene_values

        v = gene_values(lz.group, j)
    else:
        raise LookupError("gene values need the store's X/csc · load to color by gene")
    return np.ascontiguousarray(v, dtype=np.float32)


# ---------------------------------------------------------------- steps
# The protocol names steps by their schema ``name`` ("qc"); Session resolves names (e486b65+).
# panel_state on a step that's unavailable here raises RuntimeError: check steps()["unavailable"].


def _session():
    if S.session is None:
        raise RuntimeError("No dataset is open")
    return S.session


def _install_for(reason: str | None, needs: list | None = None) -> dict | None:
    """The on-demand feature that makes an unavailable step available: from the step's ``needs``
    (pip names, sclab after dev23), else by matching module names in its reason ("Needs a
    doublet detection package, e.g. scrublet: ..."). Only features this build bundles count,
    so impossible ones (R) never get an offer."""
    if not reason and not needs:
        return None
    from sclab._compat import FEATURES

    for feature, info in S.installable.items():
        f = FEATURES.get(feature)
        mods = f.modules if f else (feature,)
        pips = f.pip if f else (feature,)
        if needs is not None:
            hit = any(p in needs for p in pips)
        else:
            hit = any(m in (reason or "") for m in mods)
        if hit and not _feature_installed(feature):
            return {"feature": feature, "label": feature, "bytes": int(info.get("bytes", 0))}
    return None


def _feature_installed(feature: str) -> bool:
    import importlib.util

    from sclab._compat import FEATURES

    mods = FEATURES[feature].modules if feature in FEATURES else (feature,)
    return all(importlib.util.find_spec(m) is not None for m in mods)


@method("steps.list")
def steps_list():
    """The steps in the active workflow's order (sclab lists the steps of its slots first, the
    others after, in sclab's order). A step the workflow names that is not installed is listed
    as an unavailable placeholder ("Not installed")."""
    session = _session()
    out = []
    for st in session.steps():
        if st.get("hidden"):
            continue
        st["install"] = None if st.get("available") else _install_for(st.get("unavailable"), st.get("needs"))
        out.append(st)
    if not any("slots" in st for st in out):  # sclab before workflows: category order
        out.sort(key=lambda st: st["order"])
        return out
    out += _missing_steps(session, {st["name"] for st in out})
    # stable sort: the steps the workflow does not list keep sclab's order
    return sorted(out, key=lambda st: st["slots"][0]["index"] if st["slots"] else float("inf"))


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
                            "active": session.processor.condition(slot.when), "defaults": dict(slot.defaults)})
    return list(out.values())


# ---------------------------------------------------------------- workflows
# sclab.workflows: the active workflow decides which steps the row lists, in what order, and their
# starting values. Built-ins ship with sclab. Imported ones are kept for this Python session; the
# host keeps its own list too (a restart loses this one) and passes the active one to dataset.open
# on a reopen.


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


def _builtin_key(wf) -> str | None:
    from sclab.workflows import builtin

    toml = wf.to_toml()
    return next((k for k, b in builtin().items() if b.to_toml() == toml), None)


def _wf_info(wf, key: str | None = None) -> dict:
    """What the picker shows: name, description and the slots whose condition holds here."""
    cond = S.session.processor.condition if S.session is not None else (lambda when: when is None)
    return {
        "key": key,
        "name": wf.name,
        "description": wf.description,
        "n_steps": sum(1 for s in wf.steps if cond(s.when)),
        "toml": wf.to_toml(),
    }


def _active_info() -> dict | None:
    wf = _session().workflow
    return None if wf is None else _wf_info(wf, _builtin_key(wf))


@method("workflow.list")
def workflow_list():
    """The built-in workflows, the custom ones the app sent this session, and the active one (None:
    none). Workflows live in the app, never in the dataset."""
    from sclab.workflows import builtin

    return {
        "active": _active_info(),
        "builtin": [_wf_info(wf, key) for key, wf in builtin().items()],
        "custom": [_wf_info(_parse_workflow(t)) for t in S.custom.values()],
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


def _checked(wf, schemas: list | None = None) -> dict:
    schemas = _session().steps() if schemas is None else schemas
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

    schemas = _session().steps()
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
        st = _session()._step(step)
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


@method("packages.offer")
def packages_offer(optional: dict):
    """The host tells which features it can install (manifest.json ``optional``)."""
    S.installable = dict(optional or {})
    return {"features": sorted(S.installable)}


class InstallFailed(RuntimeError):
    pass


@method("packages.installed")
def packages_installed(feature: str, errors: list | None = None):
    """After the host loaded the feature's packages: check the imports and rebuild the session
    so steps that needed them become available (sclab checks availability when it builds them)."""
    import importlib

    importlib.invalidate_caches()
    if not _feature_installed(feature):
        raise InstallFailed("; ".join(errors or []) or f"Could not install {feature}")
    if S.session is not None:
        if hasattr(S.session, "refresh"):  # sclab after dev23: rebuilds unavailable steps in place
            S.session.refresh()
        else:
            # the history lives in adata.uns, so the new session resumes it; the workflow stays the app's
            _new_session(S.adata, S.session.workflow)
    return {"feature": feature, "installed": True}


@method("step.panel_state")
def step_panel_state(step: str, params: dict | None = None, slot: str | None = None):
    """The panel's state; ``install``: the bundled feature that provides what the current params
    need (sclab's ``needs``, dev27+; e.g. pydeseq2 for DE's pseudobulk_deseq2), else None."""
    if slot is None:
        state = _session().panel_state(step, params)
    else:
        state = _session().panel_state(step, params, slot=slot)
    needs = state.get("needs")
    state["install"] = _install_for(None, needs) if needs else None
    state["reason"] = _REASONS.get(state.get("reason"), state.get("reason"))
    return _adapt_panel(step, state)


# sclab's reasons that name the notebook's buttons, in the app's words
_REASONS = {"Draw a path first (Start drawing or Automatic drawing)": "Draw a path first"}


@method("step.run")
def step_run(step: str, params: dict | None = None, slot: str | None = None):
    """Run a step (from a workflow slot, if given). Returns the new dataset summary and the
    history entry (its "slot" names the slot unless it is the step's first)."""
    _need_loaded()
    t0 = time.perf_counter()
    entry = _session().run(step, params) if slot is None else _session().run(step, params, slot=slot)
    _raise_if_failed(entry)
    print(f"{step} done in {time.perf_counter() - t0:.1f} s")
    return {"summary": summary(), "entry": entry}


class StepFailed(RuntimeError):
    """A step recorded a failed run (Session.run returns it instead of raising)."""


def _raise_if_failed(entry):
    if entry and entry.get("status") == "failed":
        raise StepFailed(entry.get("error") or f"{entry.get('step')} failed")


@method("step.action")
def step_action(step: str, action: str, params: dict | None = None):
    _need_loaded()
    entry = _session().run_action(step, action, params)
    _raise_if_failed(entry)
    return {"summary": summary(), "entry": entry}


@method("session.replay")
def session_replay(entries: list):
    """Apply recorded history entries to the open dataset, after a reopen or a restore point.
    ``entries``: the whole history, or only the entries still to apply. Failed and cancelled
    entries are skipped. Stops at the first failing step (RuntimeError)."""
    from sclab import read_step_history

    _need_loaded()
    session = _session()
    # sclab replays a whole history and checks that what already ran matches its start; the host
    # may send only the entries still to apply (one at a time, for "Replaying 2/3"), so prepend
    # the history the dataset already has unless the entries already include it.
    done = read_step_history(session.adata)
    if not _starts_with(entries, done):
        entries = list(done) + list(entries)
    t0 = time.perf_counter()
    if hasattr(session, "replay"):  # sclab after dev23
        session.replay(entries)
    else:
        from sclab.dataset.processor import _history

        proc = session.processor
        proc._loaded_step_history = [_history.normalize_entry(e) for e in entries]
        proc.apply_step_history()
    print(f"Replayed {len(entries)} steps in {time.perf_counter() - t0:.1f} s")
    return summary()


def _starts_with(entries: list, done: list) -> bool:
    key = lambda e: (e.get("step"), json.dumps(e.get("params"), sort_keys=True, default=str))  # noqa: E731
    return len(entries) >= len(done) and all(key(a) == key(b) for a, b in zip(entries, done))


@method("session.code")
def session_code():
    """The Python script that reproduces the analysis (same as the dashboard's)."""
    return {"code": _session().to_code()}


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
        from sclab._estimate import _n_hvg

        # one method: its N top genes (sclab's default when none is set)
        n_top = int(_n_hvg({"subset_hvg": True, "hvg_methods": ["seurat"]}, adata.n_vars)[0])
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


def _de_table(key: str):
    import pandas as pd

    entry = S.adata.uns.get(key) if S.adata is not None else None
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
    keys = list(registry) if registry is not None else list(S.adata.uns.keys())
    for key in keys:
        entry = S.adata.uns.get(key)
        if not (isinstance(entry, dict) and "params" in entry and "table" in entry):
            continue
        try:
            _, t = _de_table(str(key))
        except Exception:  # noqa: BLE001
            continue
        if "contrast" not in t.columns or "gene" not in t.columns:
            continue
        p = dict(entry["params"])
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
        skipped = [c for c in expected if c not in tested]
        identities = sorted(map(str, t["cell_identity"].dropna().unique())) if "cell_identity" in t.columns else []
        out.append({
            "key": str(key),
            "kind": "de",
            "name": " · ".join(str(x) for x in ("DE", p.get("group_key"), p.get("method")) if x),
            "params": {k: _plain(v) if not isinstance(v, (dict, list)) else v for k, v in p.items() if k != "versions"},
            "history_id": hid,
            # ISO end time of the history entry that wrote it, when known
            "time": (hist[hid].get("time") if hid is not None else None) or (rec or {}).get("created"),
            # every contrast in params order (tested ones first if params give none)
            "groups": [c for c in expected if c in tested or c in skipped] + [c for c in tested if c not in expected],
            "skipped": [{"group": c, "reason": None} for c in skipped],
            "identities": identities,
            "n_rows": int(len(t)),
            "columns": [{"name": str(c), "kind": _DE_KINDS.get(str(c), "number" if t[c].dtype.kind in "fiu" else "text")}
                        for c in t.columns if c not in ("contrast", "cell_identity")],
        })
    return out


@method("results.list")
def results_list():
    """Results in the open dataset (kinds: "de"): DE tables from sclab's results registry (dev26+;
    older sclab: a scan of uns), with the web's own fields (contrasts, columns, skipped)."""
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
                 max_padj: float | None = None):
    """One group (contrast) of a result's table, filtered, sorted and paged.
    Rows are lists in ``columns`` order (contrast/cell_identity dropped)."""
    rows = _de_rows(key, group, identity, max_padj)
    if query:
        rows = rows[rows["gene"].astype(str).str.contains(query, case=False, regex=False)]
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


@method("result.volcano")
def result_volcano(key: str, group: str, identity: str | None = None, max_padj: float | None = None):
    """Volcano points for one group: gene, logFC and y = -log10(padj) (padj 0 clipped to the
    smallest positive value). Without p-values (logreg) y is the score (``y_kind`` "score").
    Genes missing either value are left out."""
    import numpy as np

    rows = _de_rows(key, group, identity, max_padj)
    lfc = rows["logFC"].to_numpy(dtype=float)
    padj = rows["padj"].to_numpy(dtype=float)
    if not np.isfinite(padj).any():
        score = rows["score"].to_numpy(dtype=float)
        ok = np.isfinite(lfc) & np.isfinite(score)
        return {"genes": rows["gene"].astype(str).to_numpy()[ok].tolist(), "logfc": np.round(lfc[ok], 4).tolist(),
                "neglog10_padj": np.round(score[ok], 4).tolist(), "y_kind": "score"}
    ok = np.isfinite(lfc) & np.isfinite(padj)
    pos = padj[ok & (padj > 0)]
    floor = pos.min() if pos.size else 1e-300
    y = -np.log10(np.clip(padj[ok], floor, None))
    return {"genes": rows["gene"].astype(str).to_numpy()[ok].tolist(),
            "logfc": np.round(lfc[ok], 4).tolist(), "neglog10_padj": np.round(y, 4).tolist(), "y_kind": "padj"}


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
    and ``fraction`` (float32, genes x groups, row-major)."""
    import numpy as np
    import pandas as pd
    import scipy.sparse as sp
    from sclab.tools import group_summary

    _BUFFERS.clear()
    _need_loaded()  # TODO: from the store's X/csc while view only
    adata = _adata()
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
    if layer != "X" and layer not in adata.layers:
        layer = _gene_layer(adata)
    cpm = str(p.get("method", "")).startswith("pseudobulk")
    cik = p.get("cell_identity_key")
    subset = identity is not None and cik in adata.obs.columns

    groups, n_cells = [], []
    mean = np.zeros((len(names), 0), dtype=np.float32)
    frac = mean
    if uniq:
        if not cpm and not subset:
            df = group_summary(adata, uniq, groupby, layer=layer)
        else:
            # a small AnnData of the genes: log2-CPM values and/or the other identities' cells left out
            import anndata as ad

            X = adata.X if layer == "X" else adata.layers[layer]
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
    _BUFFERS.update(mean=np.ascontiguousarray(mean, dtype=np.float32), fraction=np.ascontiguousarray(frac, dtype=np.float32))
    return {"genes": names, "bands": bands, "groupby": groupby, "groups": groups, "n_cells": n_cells,
            "layer": layer, "values": "log2cpm" if cpm else "layer", "missing": missing, "short": short,
            "seconds": round(time.perf_counter() - t0, 3)}


def _excel_bytes():
    try:  # public path (after dev25)
        from sclab.tools.differential_expression import excel_bytes
    except ImportError:
        from sclab.examples.processor_steps._differential_expression import excel_bytes
    return excel_bytes


@method("result.xlsx_write")
def result_xlsx_write(key: str, path: str):
    """Write result ``key`` as .xlsx to ``path`` (MEMFS); the worker reads the bytes (result.xlsx)."""
    entry = S.adata.uns.get(key)
    if not isinstance(entry, dict) or "table" not in entry:
        raise KeyError(f"No result {key!r}")
    with open(path, "wb") as f:
        f.write(_excel_bytes()(entry))
    return {"filename": f"{key}.xlsx"}


@method("result.delete")
def result_delete(key: str):
    _de_table(key)
    del S.adata.uns[key]
    return {"deleted": key}


# ---------------------------------------------------------------- obs / var tables
# Paged views of adata.obs and adata.var for History & tables (Observations, Genes). Paging, sort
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


def _frame_select(table: str, df, index_name: str, sort, desc, query, columns):
    """What a table of ``df`` shows: the index's name (``index_name``, or "index" if a column has
    that name), the shown columns (``columns``, all when None; unknown names skipped), the positions
    of its column in ``df``, and the row order (None: every row in ``df``'s order). ``query``:
    case-insensitive substring of the index or of a shown text or categorical column. ``sort``: a
    shown column or the index; NaN/missing last either way. Works on whole columns as numpy arrays."""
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


def _frame_table(table: str, df, index_name: str, index_kind: str, offset, limit, sort, desc, query, columns) -> dict:
    """One page of ``df`` (see _frame_select); only the page is converted to Python values."""
    import numpy as np

    index_name, shown, at, order = _frame_select(table, df, index_name, sort, desc, query, columns)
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


def _frame_csv(table: str, df, index_name: str, sort, desc, query, columns) -> dict:
    """Every row of the table as CSV text (pandas to_csv: one pass, no per-value conversion in
    Python): the index first, missing values empty, bools True/False, categories as their labels."""
    index_name, shown, at, order = _frame_select(table, df, index_name, sort, desc, query, columns)
    sub = df.iloc[:, at] if order is None else df.iloc[order, at]
    sub = sub.set_axis(shown, axis=1)
    return {"text": sub.to_csv(index=True, index_label=index_name, lineterminator="\n"), "rows": int(len(sub))}


def _adata():
    if S.adata is None:
        raise RuntimeError("No dataset is open")
    return S.adata


@method("obs.table")
def obs_table(offset: int = 0, limit: int = 250, sort: str | None = None, desc: bool = False,
              query: str | None = None, columns: list | None = None):
    """A page of adata.obs: the cell barcode ("cell"), then ``columns`` (all when None)."""
    return _frame_table("obs", _adata().obs, "cell", "text", offset, limit, sort, desc, query, columns)


@method("var.table")
def var_table(offset: int = 0, limit: int = 250, sort: str | None = None, desc: bool = False,
              query: str | None = None, columns: list | None = None):
    """A page of adata.var: the gene name ("gene", the var index; clickable), then ``columns``."""
    return _frame_table("var", _adata().var, "gene", "gene", offset, limit, sort, desc, query, columns)


@method("obs.csv")
def obs_csv(sort: str | None = None, desc: bool = False, query: str | None = None, columns: list | None = None):
    """Every row of the Observations table (searched, sorted, ``columns`` shown) as CSV text."""
    return _frame_csv("obs", _adata().obs, "cell", sort, desc, query, columns)


@method("var.csv")
def var_csv(sort: str | None = None, desc: bool = False, query: str | None = None, columns: list | None = None):
    """Every row of the Genes table (searched, sorted, ``columns`` shown) as CSV text."""
    return _frame_csv("var", _adata().var, "gene", sort, desc, query, columns)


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
def plot_coords(data_key: str, x, y, gene_y: bool = False, layer: str | None = None):
    """Point positions: two components of ``adata.obsm[data_key]`` (``x``, ``y``: 0-based column
    positions), or two numeric obs columns (``data_key`` "metadata", ``x``/``y`` column names).
    ``gene_y`` (metadata only): ``y`` is a gene, its values in ``layer`` (None: the default, as
    plot.color), for the Gene Expression step's "<gene> vs <column>" plot.
    Buffers ``x`` and ``y`` (float32, NaN for missing)."""
    import numpy as np

    _BUFFERS.clear()  # nothing left over from a call that failed

    adata = _adata()
    t0 = time.perf_counter()
    if data_key == "metadata" and gene_y:
        if S.lazy is not None:
            xs, ys = _obs_numbers(adata, str(x)), _lazy_gene(adata, str(y), layer)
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
        i, j = int(x), int(y)
        if not (0 <= i < m.shape[1] and 0 <= j < m.shape[1]):
            raise ValueError(f"data '{data_key}' has {m.shape[1]} components")
        xs = np.ascontiguousarray(m[:, i], dtype=np.float32)
        ys = np.ascontiguousarray(m[:, j], dtype=np.float32)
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


def _gene_values(adata, gene: str, layer: str):
    """One gene's values in every cell, float32. Reads the gene's column without slicing a view."""
    import numpy as np
    import scipy.sparse as sp

    if gene not in adata.var_names:
        raise LookupError(f"gene '{gene}' missing")
    loc = adata.var_names.get_loc(gene)
    if isinstance(loc, slice):
        j = int(loc.start or 0)
    elif isinstance(loc, (int, np.integer)):
        j = int(loc)
    else:  # a duplicated name: the first
        j = int(np.flatnonzero(loc)[0])
    if layer != "X" and layer not in adata.layers:
        raise LookupError(f"layer '{layer}' missing")
    X = adata.X if layer == "X" else adata.layers[layer]
    if X is None:
        raise LookupError("X missing")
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
    ("gene 'XIST' missing")."""
    import numpy as np
    import pandas as pd

    _BUFFERS.clear()  # nothing left over from a call that failed

    adata = _adata()
    t0 = time.perf_counter()
    if gene:
        if S.lazy is not None:  # view only: X's column from the store
            lay, v = "X", _lazy_gene(adata, gene, layer)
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
    from sclab.dataset.processor import _history

    return _history.succeeded(_history.loads_uns(_adata()))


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
    hash is the view's ``history_hash``; None when none matches (pinned on other data)."""
    from sclab.dataset.processor import _history

    raw = (_adata().uns.get(_VIEWS_UNS) or {}).get("views")
    try:
        views = json.loads(raw) if raw else []
    except (TypeError, ValueError):
        views = []
    if not isinstance(views, list):
        views = []
    views = [
        {**_upgrade_view(v), "source": v.get("source", "controls")}
        for v in views
        if isinstance(v, dict) and isinstance(v.get("controls"), dict) and v.get("source", "controls") in ("controls", "gene")
    ]
    succ = None
    for v in views:
        web = v.get("web") if isinstance(v.get("web"), dict) else {}
        if isinstance(web.get("history_success"), int):
            continue
        if succ is None:
            succ = _succeeded_history()
        at = None
        for k in range(len(succ), -1, -1):
            if _history.history_hash(_changed_steps(succ[:k])) == v.get("history_hash"):
                at = k
                break
        v["web"] = {**web, "history_success": at}
    return {"views": views}


@method("views.save")
def views_save(views: list):
    """Store the pinned views in the dataset (snapshots never are). Fills sclab's ``history_hash``
    from each view's ``web.history_success``."""
    from sclab.dataset.processor import _history

    succ = _succeeded_history()
    saved = []
    for v in views:
        if not isinstance(v, dict) or v.get("source") not in ("controls", "gene"):
            continue
        k = (v.get("web") or {}).get("history_success")
        if isinstance(k, int) and 0 <= k <= len(succ):
            v = {**v, "history_hash": _history.history_hash(_changed_steps(succ[:k]))}
        saved.append(v)
    uns = _adata().uns
    if not isinstance(uns.get(_VIEWS_UNS), dict):
        uns[_VIEWS_UNS] = {}
    uns[_VIEWS_UNS]["views"] = json.dumps(saved)
    return {"saved": len(saved)}


# ---------------------------------------------------------------- Attach Metadata and Gene Expression
# Both steps run headless since sclab dev30; their panels need a little more than the schema: the
# table's preview and match counts (Attach Metadata), and app wording for their reasons and options.
# The host writes an uploaded table into ``uploads/`` under the working directory (worker
# table.upload) and passes that relative path as the step's ``path``, which the generated code records.

_PREVIEW_ROWS = 3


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


@method("table.preview")
def table_preview(path: str, on: str | None = None, key: str | None = None, target: str = "obs"):
    """A metadata table as the Attach Metadata panel previews it: ``columns``, the first rows as
    text (``rows``), ``n_rows``, the key column ``on`` (None or not a column: the one whose values
    match the most cell (gene) keys, else the first: the barcode-like column) and the match:
    ``matched`` of ``total`` cells (genes; ``noun``) have a row, or ``problem`` when the table can't
    be matched on ``on`` (a key twice). An unreadable table raises ValueError with the reason."""
    import os

    from sclab.preprocess._add_metadata import match_metadata, read_table

    adata = _adata()
    target = "var" if target == "var" else "obs"
    try:
        table = read_table(path)
    except (OSError, ImportError, ValueError) as e:
        raise ValueError(_table_error(e, path)) from None
    columns = [str(c) for c in table.columns]
    if not columns:
        raise ValueError("No columns")
    if on is None or on not in columns:
        keys = _table_keys(adata, key, target)
        hits = [int(table[c].dropna().astype(str).isin(keys).sum()) for c in table.columns]
        best = max(range(len(hits)), key=lambda i: (hits[i], -i))
        on = columns[best] if hits[best] else columns[0]
    head = table.head(_PREVIEW_ROWS)
    head = head.astype(object).where(head.notna(), "")
    out = {"name": os.path.basename(path), "columns": columns, "rows": [[str(v) for v in r] for r in head.itertuples(index=False)],
           "n_rows": int(len(table)), "on": on, "noun": "cells" if target == "obs" else "genes",
           "total": int(getattr(adata, f"n_{target}")), "matched": None, "problem": None}
    try:
        _, _, matched = match_metadata(adata, read_table(path, on=on), on, key, target)
    except (OSError, ImportError, KeyError, ValueError) as e:
        out["problem"] = _table_error(e, path)
        return out
    out["matched"] = int(matched.sum())
    return out


def _adapt_panel(step: str, state: dict) -> dict:
    """App wording and options for the panels of Gene Expression and Attach Metadata."""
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
    return state


# ---------------------------------------------------------------- Guided Pseudotime
# sclab's step runs headless (dev30): its ``guide`` param is the path drawn on the plot. The
# notebook's buttons around it (Plot signal, the fitted curve, Estimate pseudotime start) are
# widget callbacks, not step actions, so they are here: the signal and the curve change nothing.

_SIGNAL_DIMS = 16  # the notebook's signal plot shows at most this many components
_SIGNAL_CELLS = 4000  # cells drawn per panel (a sample beyond that)
_CURVE_POINTS = 512


def _round(a, digits: int = 4) -> list:
    import numpy as np

    return np.round(np.asarray(a, dtype=np.float64), digits).tolist()


@method("pseudotime.signal")
def pseudotime_signal(use_rep: str, guide: dict, residue_threshold: float = 1.0, roughness: float = 0.0,
                      min_snr: float = 0.25):
    """Each component of ``use_rep`` along the drawn path and the fitted curve, with its SNR: the
    notebook's "Plot signal" (GuidedPseudotime.send_signal_plot) for these values. The path's
    positions come from sclab's drawn_path functions without writing ``obs["drawn_path"]``."""
    import numpy as np

    from sclab.tools.cellflow._drawn_path import filter_by_residue, project_path
    from sclab.tools.cellflow.utils.interpolate import NDBSpline

    adata = _adata()
    if use_rep not in adata.obsm:
        raise LookupError(f"data '{use_rep}' missing")
    position, residue, closed = project_path(adata, guide["path"], guide.get("basis"), guide.get("dims", (0, 1)))
    t = filter_by_residue(position, residue, residue_threshold).clip(0, 1).to_numpy(dtype=float)
    X = adata.obsm[use_rep]
    X = np.asarray(X.to_numpy() if hasattr(X, "to_numpy") else X, dtype=float)
    near = np.isfinite(t)
    if near.sum() < 4:
        raise ValueError("Too few cells near the path")
    t, X = t[near], X[near]
    F = NDBSpline(t_range=(0.0, 1.0), periodic=bool(closed), roughness=roughness)
    F.fit(t, X)
    var = X.var(axis=0)
    snr = F(t).var(axis=0) / np.where(var > 0, var, np.inf)
    snr = snr / snr.max() if snr.max() > 0 else snr
    xs = np.linspace(0.0, 1.0, 200)
    Y = F(xs)
    n = int(t.size)
    pick = np.arange(n)
    if n > _SIGNAL_CELLS:
        pick = np.sort(np.random.default_rng(0).choice(n, _SIGNAL_CELLS, replace=False))
    ndims = min(X.shape[1], _SIGNAL_DIMS)
    return {
        "use_rep": use_rep, "periodic": bool(closed), "min_snr": float(min_snr), "n_cells": n, "shown": int(pick.size),
        "t": _round(t[pick]), "t_curve": _round(xs),
        "dims": [{"name": f"Dim {i + 1}", "snr": float(snr[i]), "values": _round(X[pick, i]), "curve": _round(Y[:, i])}
                 for i in range(ndims)],
    }


@method("pseudotime.curve")
def pseudotime_curve(key: str):
    """The fitted path through the cells in pseudotime order (obsm["<key>_path"]), as the notebook
    draws it after a run (GuidedPseudotime.send_fitted_pseudotime_plot), thinned to 512 points."""
    import numpy as np

    adata = _adata()
    info = adata.uns.get(key)
    if key not in adata.obs or f"{key}_path" not in adata.obsm or not isinstance(info, dict):
        raise LookupError(f"pseudotime '{key}' missing")
    t = adata.obs[key].to_numpy(dtype=float)
    P = np.asarray(adata.obsm[f"{key}_path"], dtype=float)
    order = np.flatnonzero(np.isfinite(t))
    order = order[np.argsort(t[order], kind="stable")]
    if order.size > _CURVE_POINTS:
        order = order[np.unique(np.linspace(0, order.size - 1, _CURVE_POINTS).round().astype(int))]
    params = info.get("params", {})
    return {"key": key, "use_rep": str(params.get("use_rep", "")), "periodic": bool(info.get("periodic", False)),
            "points": _round(P[order])}


@method("pseudotime.estimate_start")
def pseudotime_estimate_start(key: str):
    """The notebook's "Estimate pseudotime start" on obs[key]: a periodic pseudotime shifted so
    that 0 sits at a density minimum. sclab records no history entry for it."""
    from sclab.tools.cellflow._pseudotime._pseudotime import estimate_periodic_pseudotime_start

    _need_loaded()
    adata = _adata()
    info = adata.uns.get(key)
    if key not in adata.obs or not isinstance(info, dict):
        raise LookupError(f"pseudotime '{key}' missing")
    if not info.get("periodic"):
        raise ValueError("Closed paths only")
    estimate_periodic_pseudotime_start(adata, time_key=key)
    return summary()


# ---------------------------------------------------------------- debug


@method("debug.sleep")
def debug_sleep(seconds: float):
    """Busy Python loop in short slices, so an interrupt (Cancel) can land."""
    t0 = time.perf_counter()
    n = 0
    while time.perf_counter() - t0 < seconds:
        n += sum(range(10_000))  # keep the interpreter busy; checks for signals between bytecodes
    return {"slept": round(time.perf_counter() - t0, 2)}
