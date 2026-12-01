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


class Session:
    """Process-wide state: the open dataset."""

    adata = None
    name: str | None = None


S = Session()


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
        from sclab.dataset.processor._history import loads_uns

        hist = [
            {k: e.get(k) for k in ("step", "params", "status", "error", "time", "shape_before", "shape_after")}
            for e in loads_uns(adata)
        ]
    except Exception as e:  # a malformed history must not block opening the dataset
        print(f"Could not read the step history: {type(e).__name__}: {e}", file=sys.stderr)
        hist = []
    X = adata.X
    return {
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
    }


@method("dataset.open")
def dataset_open(path: str, name: str | None = None):
    """Read a file the host already put at ``path`` (the host handles URLs and uploads)."""
    from sclab.io import read_adata

    t0 = time.perf_counter()
    S.adata = None  # free the old dataset before reading the new one
    S.adata = read_adata(path)
    S.name = name or path.rsplit("/", 1)[-1]
    print(f"Read {S.name}: {S.adata.n_obs} x {S.adata.n_vars} in {time.perf_counter() - t0:.1f} s")
    return summary()


@method("dataset.summary")
def dataset_summary():
    return summary()


# ---------------------------------------------------------------- steps

# Until sclab's headless core lands, steps can't be instantiated without the dashboard
# (ipywidgets). steps.list uses the static schema; panel_state is a static stand-in.


def _step_classes():
    from sclab.examples import processor_steps as ps

    classes = [getattr(ps, n) for n in ps.__all__]
    return [c for c in classes if getattr(c, "params", None) is not None]


@method("steps.list")
def steps_list():
    from sclab.dataset.processor.schema import step_schema

    # Combine is a sub-step of Doublet Detection (its Combine + Drop action), not its own step.
    # Until the schema marks it (hidden=True, coming from sclab), skip it by name.
    out = [step_schema(c) for c in _step_classes()]
    out = [s for s in out if not s.get("hidden") and s["name"] != "combine_doublets"]
    out.sort(key=lambda s: s["order"])
    return out


@method("step.panel_state")
def step_panel_state(step: str, params: dict | None = None):
    """Static stand-in: values from defaults, static options only. Replaced once steps run
    headless (then: ``step.panel_state(params)``)."""
    from sclab.dataset.processor.schema import Choice, IntRange, Source, option_pairs

    cls = next((c for c in _step_classes() if c.name == step), None)
    if cls is None:
        raise KeyError(f"Unknown step {step!r}")
    values = dict(params or {})
    state = {}
    for p in cls.params:
        default = None if callable(p.default) or isinstance(p.default, Source) else p.default
        v = values.get(p.name, default)
        s: dict[str, Any] = {"value": v, "visible": True, "enabled": True}
        if isinstance(p, Choice):
            opts = [] if callable(p.options) else option_pairs(p.options)
            s["options"] = [list(o) for o in opts]
        elif isinstance(p, IntRange):
            s["min"] = None if callable(p.min) else p.min
            s["max"] = None if callable(p.max) else p.max
        state[p.name] = s
    return {
        "params": state,
        "reason": "Running steps needs sclab's headless core (not available yet)",
        "warning": None,
        "error": None,
        "tool": None,
        "running": False,
        "actions": {a.name: {"enabled": False, "tooltip": ""} for a in cls.actions},
    }


@method("step.run")
def step_run(step: str, params: dict):
    raise NotImplementedError("Running steps needs sclab's headless core (not available yet)")


# ---------------------------------------------------------------- debug


@method("debug.sleep")
def debug_sleep(seconds: float):
    """Busy Python loop in short slices, so an interrupt (Cancel) can land."""
    t0 = time.perf_counter()
    n = 0
    while time.perf_counter() - t0 < seconds:
        n += sum(range(10_000))  # keep the interpreter busy; checks for signals between bytecodes
    return {"slept": round(time.perf_counter() - t0, 2)}
