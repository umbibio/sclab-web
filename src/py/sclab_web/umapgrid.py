"""debug.umap_grid: UMAP layouts over a grid of parameters, for the debug UMAP explorer (``?debug=umap``).

Nothing is written to the dataset: each graph is built on a minimal AnnData of its own (the representation's matrix and,
for BBKNN, the batch column; a subsample of the cells with a cell cap) with the function the Neighbors step runs
(``sclab.preprocess.neighbors``, the step's panel values: dims, metric, group by batch), then laid out by the function the
UMAP step runs (sclab's port of ``scanpy.tl.umap``, ``sclab.tools.embedding._umap_port.umap``) with each min_dist and
spread. With the UMAP step's own values (min_dist 0.5, spread 1, spectral, epochs auto, seed 0) and all cells a panel
is the step's result to the bit. One graph at a time: it is dropped before the next n_neighbors.

The coordinates go back as one float32 buffer ``coords`` (panels x cells x 2, in the order of ``panels``) and, with a
cell cap, ``cells`` (uint32, the rows of the subsample, sorted): the host takes them as any plot buffer (take_buffers).
Progress "UMAP grid" i of n before each layout; Cancel (KeyboardInterrupt) leaves nothing behind.
"""

from __future__ import annotations

import contextlib
import gc
import math
import time

from . import rpc

# the progress label (a constant made at import: see rpc._STEP_PROGRESS)
PROGRESS = "UMAP grid"
# a grid larger than this is refused (a typo such as "0.1 0.2" read as one value is caught by the parser, not this)
MAX_PANELS = 64
MIN_CELLS = 10
INITS = ("spectral", "pca")


def _numbers(values, name: str, kind=float, lo: float = 0.0, strict: bool = False) -> list:
    if not isinstance(values, (list, tuple)) or not values:
        raise ValueError(f"{name}: give at least one value")
    out = []
    for v in values:
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
            raise ValueError(f"{name}: {v!r} is not a number")
        if kind is int and int(v) != v:
            raise ValueError(f"{name}: {v!r} is not a whole number")
        v = kind(v)
        if v < lo or (strict and v == lo):
            raise ValueError(f"{name}: {v} must be {'above' if strict else 'at least'} {lo:g}")
        if v not in out:
            out.append(v)
    return out


def umap_step_values() -> dict:
    """What the UMAP step always runs with (it has no min_dist, spread, init, epochs nor seed of its own): the defaults
    of sclab's port and of the step's function. A panel with other values can't be recorded by the step."""
    import inspect

    from sclab.tools.embedding import _umap_port as port

    d = inspect.signature(port.umap).parameters
    return {"min_dist": d["min_dist"].default, "spread": d["spread"].default, "init": d["init_pos"].default, "n_epochs": None, "seed": 0}


def _neighbors_values(width: int) -> dict:
    """The Neighbors step's panel values (what its Run sends): dims (clamped to the representation's width), metric, and
    group by batch with the dataset's batch key. Step defaults when the workflow has no Neighbors step."""
    session = rpc._session()
    vals = {"dims": (1, 10), "metric": "euclidean", "group_by_batch": True}
    shown = {"dims", "metric"}
    if any(getattr(st, "name", None) == "neighbors" for st in session.processor.steps.values()):
        ps = session.panel_state("neighbors")  # no params: nothing is set
        for k, p in (ps.get("params") or {}).items():
            if k in vals:
                vals[k] = p.get("value", vals[k])
                if p.get("visible", True):
                    shown.add(k)
    batch_key = getattr(session.processor, "batch_key", None) or None
    by_batch = bool(vals["group_by_batch"]) and "group_by_batch" in shown and batch_key is not None
    lo, hi = (int(x) for x in vals["dims"])
    hi = max(1, min(hi, width))
    lo = max(1, min(lo, hi))
    out = {"dims": [lo, hi], "metric": str(vals["metric"]), "batch_key": batch_key if by_batch else None}
    # what the Neighbors step's Run takes (group_by_batch only where its panel shows it)
    out["step_params"] = {"dims": [lo, hi], "metric": out["metric"], **({"group_by_batch": by_batch} if "group_by_batch" in shown else {})}
    return out


@contextlib.contextmanager
def _pca_init():
    """umap-learn's ``init="pca"`` in sclab's port, which ports only spectral and random: the port's spectral layout
    replaced, for this layout, by a PCA of the graph's representation (umap-learn's: PCA with the layout's RandomState,
    then the same noisy rescale the port applies to the spectral one)."""
    from sklearn.decomposition import PCA

    from sclab.tools.embedding import _umap_port as port

    spectral = port.spectral_layout

    def pca_layout(data, graph, dim, random_state, metric="euclidean", metric_kwds=None):
        import numpy as np

        return PCA(n_components=dim, random_state=random_state).fit_transform(np.asarray(data)).astype(np.float32)

    port.spectral_layout = pca_layout
    try:
        yield
    finally:
        port.spectral_layout = spectral


@rpc.method("debug.umap_grid")
def umap_grid(
    use_rep: str = "X_pca",
    n_neighbors: list | None = None,
    min_dist: list | None = None,
    spread: list | None = None,
    init: str = "spectral",
    n_epochs: int | None = None,
    seed: int = 0,
    max_cells: int | None = None,
):
    """UMAP for every (n_neighbors, min_dist, spread), in that nesting order, on copies (see the module doc). ``init``
    "spectral" or "pca"; ``n_epochs`` None: auto (500 up to 10,000 cells, else 200, as the step); ``seed``: the layout's
    random_state (and the subsample's); ``max_cells``: a subsample of that many cells (None: all). Buffers ``coords``
    and, with a cap, ``cells``."""
    import anndata as ad
    import numpy as np
    import pandas as pd

    from sclab.preprocess import neighbors
    from sclab.tools.embedding import _umap_port as port

    rpc._BUFFERS.clear()
    adata = rpc._adata()
    ks = _numbers(n_neighbors if n_neighbors is not None else [15], "n_neighbors", int, 2)
    mds = _numbers(min_dist if min_dist is not None else [0.5], "min_dist", float, 0.0)
    sps = _numbers(spread if spread is not None else [1.0], "spread", float, 0.0, strict=True)
    if init not in INITS:
        raise ValueError(f"init: {init!r} is not one of {', '.join(INITS)}")
    if n_epochs is not None:
        n_epochs = _numbers([n_epochs], "n_epochs", int, 1)[0]
    seed = _numbers([seed], "seed", int, 0)[0]
    total = len(ks) * len(mds) * len(sps)
    if total > MAX_PANELS:
        raise ValueError(f"{total} combinations · at most {MAX_PANELS}")
    if use_rep not in adata.obsm:
        raise LookupError(f"representation '{use_rep}' missing")
    rep = adata.obsm[use_rep]
    rep = rep.to_numpy() if hasattr(rep, "to_numpy") else np.asarray(rep)
    if rep.ndim != 2 or rep.shape[1] < 2:
        raise ValueError(f"representation '{use_rep}' needs 2 or more columns")
    nb = _neighbors_values(rep.shape[1])
    n_all = int(adata.n_obs)
    cells = None
    if max_cells is not None:
        cap = _numbers([max_cells], "cell cap", int, MIN_CELLS)[0]
        if cap < n_all:
            cells = np.sort(np.random.default_rng(seed).choice(n_all, size=cap, replace=False)).astype(np.uint32)
    X = rep if cells is None else rep[cells]
    n = int(X.shape[0])
    obs = pd.DataFrame(index=pd.Index([str(i) for i in range(n)]))
    if nb["batch_key"] is not None:
        b = adata.obs[nb["batch_key"]].to_numpy()
        obs[nb["batch_key"]] = pd.Categorical(b if cells is None else b[cells])
    epochs = n_epochs if n_epochs is not None else (500 if n <= 10000 else 200)  # the port's auto
    progress = rpc._step_progress(PROGRESS) if rpc.S.progress is not None else None

    coords = np.empty((total, n, 2), dtype=np.float32)
    panels: list[dict] = []
    t_all = time.perf_counter()
    i = 0
    for k in ks:
        t0 = time.perf_counter()
        if progress is not None:
            progress(i, total)
        g = ad.AnnData(obs=obs.copy(), obsm={use_rep: X})
        neighbors(g, use_rep=use_rep, dims=tuple(nb["dims"]), n_neighbors=k, metric=nb["metric"], batch_key=nb["batch_key"], random_state=0, backend="auto")
        graph_s = round(time.perf_counter() - t0, 3)
        try:
            for md in mds:
                for sp in sps:
                    if progress is not None:
                        progress(i, total)
                    t1 = time.perf_counter()
                    with _pca_init() if init == "pca" else contextlib.nullcontext():
                        port.umap(g, min_dist=md, spread=sp, maxiter=n_epochs, init_pos="spectral", random_state=seed)
                    coords[i] = g.obsm.pop("X_umap")
                    a, b = g.uns["umap"]["params"]["a"], g.uns["umap"]["params"]["b"]
                    panels.append({"n_neighbors": k, "min_dist": md, "spread": sp, "a": float(a), "b": float(b),
                                   "seconds": round(time.perf_counter() - t1, 3), "graph_seconds": graph_s})
                    i += 1
        finally:
            del g  # one graph at a time
            gc.collect()
    if progress is not None:
        progress(total, total)
    rpc._BUFFERS["coords"] = coords.reshape(-1)
    if cells is not None:
        rpc._BUFFERS["cells"] = cells
    print(f"UMAP grid: {total} layouts of {n} cells in {time.perf_counter() - t_all:.1f} s")
    return {
        "n": n,
        "n_obs": n_all,
        "use_rep": use_rep,
        "init": init,
        "n_epochs": epochs,
        "n_epochs_auto": n_epochs is None,
        "seed": seed,
        "neighbors": {k: v for k, v in nb.items() if k != "step_params"},
        "neighbors_params": {"use_rep": use_rep, **nb["step_params"]},
        "umap_step": umap_step_values(),
        "panels": panels,
        "seconds": round(time.perf_counter() - t_all, 3),
    }
