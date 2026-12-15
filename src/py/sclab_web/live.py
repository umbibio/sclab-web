"""A notebook on the app's kernel (the app's "Open a notebook on this kernel"): the datasets the app holds in this
kernel, and the record of changes made to them outside the app.

    from sclab_web import live
    adata = live.adata()            # the app's active dataset: what you change here, the app sees
    live.session()                  # its sclab Session (History, workflow, steps)
    live.datasets()                 # the datasets in memory: [{id, name, active, n_obs, n_vars, lazy}]
    live.note("scores by hand")     # a History row "Changed outside the app" with this note

Everything is read from the state the app's RPC already keeps in this kernel (``rpc.S``): nothing is copied or read
from disk. The app registers its package in the kernel (``kernel.register``); when it sent its own copy of the sources
(another version than the installed one), these functions still find that copy's state.

Changes made outside the app: before a notebook cell runs (IPython's ``pre_run_cell``; only when the app made a call
since), each dataset's cheap fingerprint is taken (shape; the obs / var columns and the obsm, layers, obsp, uns keys,
with a small sample of each array; X's identity, dtype, nnz and a sample); after the cell (``post_run_cell``), and when
the app asks (the kernel's ``live.check`` method, once the kernel is idle again), it is compared. A difference adds the History row "Changed outside the app" (its params say what
changed: ``obs +2 columns (cluster2, score) · obsm +X_new · X unchanged``) through sclab's own history
(``Processor.append_to_step_history``), and the app is told (an ``outside`` event) so it refreshes. A replay stops at
that row: the notebook's code isn't recorded.
"""

from __future__ import annotations

import hashlib
import sys
from typing import Any

#: the History row of a change made outside the app (its step name; the app shows it as is)
OUTSIDE = "Changed outside the app"
#: the generated script's line for it
CODE_LINE = "# Changed outside the app{where} · not recorded"

_SAMPLE = 64  # values sampled per array (head and tail)


# ---------------------------------------------------------------- the app's state in this kernel


def _registered():
    """``(rpc, live)`` modules of the package the app registered in this kernel last (sclab_web, or the private copy
    the app sent). RuntimeError when the app isn't attached."""
    best, at = None, 0.0
    for name, mod in list(sys.modules.items()):
        if mod is None or not name.endswith(".kernel"):
            continue
        pkg = name[: -len(".kernel")]
        if pkg != "sclab_web" and not pkg.startswith("_sclab_web_app_"):
            continue
        t = (getattr(mod, "_REGISTERED", None) or [0.0])[0]
        if t > at:
            best, at = pkg, t
    if best is None:
        raise RuntimeError("This kernel isn't connected to the sclab app")
    return sys.modules[best + ".rpc"], sys.modules.get(best + ".live", sys.modules[__name__])


def _slot(rpc, id: str | None):
    """The dataset ``id`` (an id from datasets(), or a name), else the active one."""
    S = rpc.S
    if id is None:
        if S.active is None or S.session is None:
            raise RuntimeError("No dataset is open in the app")
        return S.active, S.live
    if id in S.datasets:
        return id, S.datasets[id]
    for key, slot in S.datasets.items():
        if slot.name == id:
            return key, slot
    raise LookupError(f"No dataset named {id!r} in the app")


def datasets() -> list[dict]:
    """The datasets the app holds in this kernel: ``[{id, name, active, n_obs, n_vars, lazy}]``."""
    rpc, _ = _registered()
    out = []
    for key, slot in rpc.S.datasets.items():
        s = slot.session
        if s is None:
            continue
        a = s.adata
        out.append(
            {
                "id": key,
                "name": slot.name,
                "active": key == rpc.S.active,
                "n_obs": int(a.n_obs),
                "n_vars": int(a.n_vars),
                "lazy": slot.store is not None,
            }
        )
    return out


def session(id: str | None = None):
    """The sclab Session of the app's active dataset (or of dataset ``id``: an id or a name from datasets())."""
    rpc, _ = _registered()
    return _slot(rpc, id)[1].session


def adata(id: str | None = None):
    """The AnnData of the app's active dataset (or of dataset ``id``). The same object the app works on: changes show
    in the app, and are recorded in its History as "Changed outside the app". RuntimeError "Set layer roles first"
    while the dataset waits for its layer roles in the app (view only: no matrix to analyze yet)."""
    rpc, _ = _registered()
    a = _slot(rpc, id)[1].session.adata
    expr = sys.modules.get(rpc.__name__.rsplit(".", 1)[0] + ".expression")
    pending = getattr(expr, "pending", None)
    if pending is not None and pending(a):
        raise RuntimeError(getattr(expr, "SET_ROLES_FIRST", "Set layer roles first"))
    return a


def note(text: str, id: str | None = None) -> dict:
    """Add a History row "Changed outside the app" to the active dataset (or dataset ``id``), with ``text`` and what
    changed since the app's last call. Returns the entry."""
    rpc, mod = _registered()
    key, slot = _slot(rpc, id)
    return mod._mark(rpc, key, slot, note=str(text))


def check() -> list[dict]:
    """Look for changes made outside the app now (the app also does after each cell): the changes found."""
    rpc, mod = _registered()
    return mod._check(rpc)


# ---------------------------------------------------------------- fingerprints


def _sample(arr) -> str:
    """A short digest of an array's first and last values (dense or sparse); '' when it can't be read cheaply."""
    import numpy as np

    try:
        data = getattr(arr, "data", None) if hasattr(arr, "nnz") else arr
        if not isinstance(data, np.ndarray):
            return ""
        flat = data.reshape(-1) if data.flags.c_contiguous else data.ravel(order="K")
        h = hashlib.blake2b(digest_size=8)
        h.update(np.ascontiguousarray(flat[:_SAMPLE]).tobytes())
        h.update(np.ascontiguousarray(flat[-_SAMPLE:]).tobytes())
        return h.hexdigest()
    except Exception:  # noqa: BLE001 - a backed or exotic array: identity, shape and dtype only
        return ""


def _array_sig(arr, lazy: bool = False) -> tuple:
    if arr is None:
        return ("none",)
    shape = tuple(int(n) for n in getattr(arr, "shape", ()))
    nnz = int(getattr(arr, "nnz", -1) or -1) if hasattr(arr, "nnz") else -1
    return (id(arr), type(arr).__name__, shape, str(getattr(arr, "dtype", "")), nnz, "" if lazy else _sample(arr))


def _column_sig(s) -> tuple:
    import pandas as pd

    try:
        head = pd.concat([s.iloc[:_SAMPLE], s.iloc[-_SAMPLE:]])
        digest = hashlib.blake2b(pd.util.hash_pandas_object(head, index=False).to_numpy().tobytes(), digest_size=8).hexdigest()
    except Exception:  # noqa: BLE001
        digest = ""
    return (str(s.dtype), digest)


def fingerprint(adata, lazy: bool = False) -> dict:
    """What a cheap look at ``adata`` tells (never its whole data): shape, the obs and var columns (dtype and a sample
    each), the obsm and layers keys (shape, dtype, a sample), the obsp and uns keys, and X's identity, type, shape,
    dtype, nnz and sample. ``lazy``: X and the layers are not in memory (a Zarr in view only): no samples."""
    return {
        "shape": [int(adata.n_obs), int(adata.n_vars)],
        "obs": {str(c): _column_sig(adata.obs[c]) for c in adata.obs.columns},
        "var": {str(c): _column_sig(adata.var[c]) for c in adata.var.columns},
        "obsm": {str(k): _array_sig(v) for k, v in adata.obsm.items()},
        "layers": {str(k): _array_sig(adata.layers[k], lazy) for k in list(adata.layers.keys()) if k is not None},
        "obsp": {str(k): () for k in adata.obsp.keys()},
        "uns": {str(k): () for k in adata.uns.keys()},
        "X": _array_sig(adata.X, lazy),
    }


def _names(keys: list[str], limit: int = 4) -> str:
    shown = ", ".join(keys[:limit])
    return shown + (f", +{len(keys) - limit}" if len(keys) > limit else "")


def _plural(n: int, word: str) -> str:
    return f"{n} {word}" if n == 1 else f"{n} {word}s"


def diff(old: dict, new: dict) -> str:
    """What changed from fingerprint ``old`` to ``new``, in a few words:
    ``shape 2,000 × 500 → 1,500 × 500 · obs +2 columns (cluster2, score) · obsm +X_new · X unchanged``; changed keys
    as ``obs −2 columns (a, b) · obsm changed (X_umap) · X changed``."""
    parts = []
    if old["shape"] != new["shape"]:
        a, b = old["shape"], new["shape"]
        parts.append(f"shape {a[0]:,} × {a[1]:,} → {b[0]:,} × {b[1]:,}")
    for box in ("obs", "var"):
        o, n = old.get(box, {}), new.get(box, {})
        added = [k for k in n if k not in o]
        gone = [k for k in o if k not in n]
        changed = [k for k in n if k in o and n[k] != o[k]]
        bits = []
        if added:
            bits.append(f"+{_plural(len(added), 'column')} ({_names(added)})")
        if gone:
            bits.append(f"−{_plural(len(gone), 'column')} ({_names(gone)})")
        if changed:
            bits.append(f"changed ({_names(changed)})")
        if bits:
            parts.append(f"{box} " + ", ".join(bits))
    for box in ("obsm", "layers", "obsp", "uns"):
        o, n = old.get(box, {}), new.get(box, {})
        bits = [f"+{k}" for k in n if k not in o] + [f"−{k}" for k in o if k not in n]
        bits = bits[:6] + ([f"+{len(bits) - 6} more"] if len(bits) > 6 else [])
        changed = [k for k in n if k in o and n[k] != o[k]]
        if changed:
            bits.append(f"changed ({_names(changed)})")
        if bits:
            parts.append(f"{box} " + ", ".join(bits))
    parts.append("X unchanged" if old.get("X") == new.get("X") else "X changed")
    return " · ".join(parts)


# ---------------------------------------------------------------- tracking (kernel.py calls these with its own rpc)

# the fingerprint of each dataset before the notebook's code ran: {dataset id: fingerprint}
_FP: dict[str, dict] = {}
# the app made a call since the fingerprints were taken: the next cell takes them again first
_DIRTY: list = [True]
# the notebook the app opened on this kernel (its file name, for the History row and the code line); None: unknown
_NOTEBOOK: list = [None]


def _fp(slot) -> dict | None:
    s = slot.session
    if s is None:
        return None
    return fingerprint(s.adata, lazy=slot.store is not None)


def app_called() -> None:
    """An app call ran: what it changed is the app's own (the next cell's fingerprints are taken after it)."""
    _DIRTY[0] = True


def before_cell(rpc) -> None:
    """A notebook cell is about to run: the fingerprints, if the app changed anything since they were taken."""
    if _DIRTY[0]:
        record(rpc)


def after_cell(rpc) -> list[dict]:
    """A notebook cell ran: what it changed (History rows added, the app told)."""
    return _check(rpc)


def record(rpc) -> None:
    """The fingerprint of every dataset in memory (what the app has seen)."""
    _DIRTY[0] = False
    keep = {}
    for key, slot in rpc.S.datasets.items():
        try:
            fp = _fp(slot)
        except Exception:  # noqa: BLE001 - a dataset half read: nothing to compare later
            fp = None
        if fp is not None:
            keep[key] = fp
    _FP.clear()
    _FP.update(keep)


def _mark(rpc, key: str, slot, changes: str | None = None, note: str | None = None, before: dict | None = None) -> dict:
    """Add the History row "Changed outside the app" to dataset ``key`` and take its fingerprint again. ``changes``:
    what changed (computed from the last fingerprint when None)."""
    s = slot.session
    if s is None:
        raise RuntimeError("No dataset is open in the app")
    old = before or _FP.get(key)
    now = _fp(slot)
    if changes is None:
        changes = diff(old, now) if old and now else "X unchanged"
    params: dict[str, Any] = {"changes": changes}
    if _NOTEBOOK[0]:
        params["notebook"] = _NOTEBOOK[0]
    if note:
        params["note"] = note
    shape_before = tuple(old["shape"]) if old else tuple(s.adata.shape)
    s.processor.append_to_step_history(OUTSIDE, params, "success", None, shape_before)
    if key == rpc.S.active:
        rpc._clear_caches()  # the module's per-dataset caches (totals, gene index) may be stale
    after = _fp(slot)
    if after is not None:
        _FP[key] = after
    entry = dict(s.processor.step_history[-1])
    _tell({"type": "outside", "id": key, "name": slot.name, "changes": changes, **({"note": note} if note else {})})
    return entry


def _check(rpc) -> list[dict]:
    """Every dataset whose fingerprint differs from the one after the app's last call: the History row added, the app
    told. Returns what was found ``[{id, name, changes}]``. Nothing while the fingerprints predate an app call (no cell
    ran since: what changed is the app's)."""
    found: list[dict] = []
    if _DIRTY[0]:
        return found
    for key, slot in list(rpc.S.datasets.items()):
        old = _FP.get(key)
        if old is None or slot.session is None:
            continue
        try:
            now = _fp(slot)
        except Exception:  # noqa: BLE001
            continue
        if now is None or now == old:
            continue
        changes = diff(old, now)
        _mark(rpc, key, slot, changes=changes, before=old)
        found.append({"id": key, "name": slot.name, "changes": changes})
    return found


# the app's channel for the outside event (kernel.py sets it: its bridge's event)
_EVENT: list = [None]


def _tell(event: dict) -> None:
    fn = _EVENT[0]
    if fn is not None:
        try:
            fn(event)
        except Exception:  # noqa: BLE001 - the app's comm gone: it refreshes on its next call
            pass


def code_lines(code: str, history: list[dict]) -> str:
    """The generated script with sclab's line for each "Changed outside the app" row ("# Changed outside the app: no
    code available for this step") replaced by ``# Changed outside the app (pbmc-12k-live.ipynb) · not recorded``."""
    stock = f"# {OUTSIDE}: no code available for this step"
    if stock not in code:
        return code
    for e in history:
        if e.get("step") != OUTSIDE or e.get("status", "success") != "success":
            continue
        nb = (e.get("params") or {}).get("notebook")
        code = code.replace(stock, CODE_LINE.format(where=f" ({nb})" if nb else ""), 1)
    return code
