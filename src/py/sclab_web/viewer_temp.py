"""The viewer tier's temporary analyses (sclab-web-mockups/embed-viewer/SPEC.md §3.2-3.3): a DE or a gene list score,
computed on a light copy of the open dataset (its matrix shared, nothing written to it), kept in this module for the
page's life only. Never written: not to the data, browser storage, a file or History.

- ``viewer.temp_de``: sclab.tools.differential_expression, either the selected cells (``indices``) vs the rest, or a
  group of an obs column (``group_key``, ``condition_group``: a group or None for all) vs ``reference_group`` ("rest"
  or a group). A dataset opened lazily (a Zarr in view only) is loaded first (dataset.load). The result is listed by
  results.list (first, ``temporary: true``) and read by result.table / result.volcano / result.dotplot under its key.
- ``viewer.temp_score``: sclab.tools.score_genes on the genes found; returns the score as buffer ``values``
  (float32), which the page keeps (the column is never added to the dataset).
- ``viewer.temp_discard``: forgets a temporary result.
"""
from __future__ import annotations

import time

from . import rpc

# key -> {"entry": {"params", "table"}, "name", "settings", "time"}
TEMP: dict[str, dict] = {}
_SEQ = [0]
TEMP_PREFIX = "temporary:"
SELECTION = "Selection"
REST = "rest"


def _loaded():
    """The open dataset with its matrix read (a lazily opened store is loaded in place first)."""
    if rpc.S.adata is None:
        raise RuntimeError("No dataset is open")
    if rpc._lazy_store() is not None:
        rpc.dataset_load()
    rpc._need_loaded()
    return rpc.S.adata


def _layer(adata, layer: str | None) -> str | None:
    """The layer to read: ``layer`` ("X": X); None or "": the default one, as a gene is colored by default (the
    log-normalized unscaled data, rpc._gene_layer). Returned as sclab takes it (None for X)."""
    if layer in (None, ""):
        layer = rpc._gene_layer(adata)
    if layer == "X":
        return None
    if layer not in adata.layers:
        raise LookupError(f"layer '{layer}' missing")
    return layer


def _light(adata, layer: str | None):
    """A copy that shares the matrix (X, or ``layer``) and nothing else that could be written."""
    import anndata as ad
    import pandas as pd

    layers = {layer: adata.layers[layer]} if layer and layer != "X" else {}
    return ad.AnnData(X=adata.X, obs=pd.DataFrame(index=adata.obs_names.copy()),
                      var=pd.DataFrame(index=adata.var_names.copy()), layers=layers)


@rpc.method("viewer.temp_de")
def temp_de(name: str, method: str = "wilcoxon", layer: str | None = None, indices: list | None = None,
            group_key: str | None = None, condition_group: str | None = None, reference_group: str = REST):
    """A temporary DE (see the module). Returns ``{"key", "name", "n_cells"}``; the result is in results.list."""
    import numpy as np
    import pandas as pd
    from sclab.tools.differential_expression import differential_expression

    adata = _loaded()
    layer = _layer(adata, layer)
    light = _light(adata, layer)
    if indices is not None:
        mask = np.zeros(adata.n_obs, dtype=bool)
        idx = np.asarray(indices, dtype=np.int64)
        if idx.size == 0:
            raise ValueError("Select cells first")
        if idx.min() < 0 or idx.max() >= mask.size:
            raise ValueError(f"cell index out of range (n_obs {mask.size})")
        mask[idx] = True
        key_col = SELECTION
        light.obs[key_col] = pd.Categorical(np.where(mask, SELECTION, REST), categories=[SELECTION, REST])
        cond, ref = [SELECTION], REST
        n_cells = int(mask.sum())
    else:
        if not group_key or group_key not in adata.obs.columns:
            raise LookupError(f"column '{group_key}' missing")
        key_col = str(group_key)
        light.obs[key_col] = adata.obs[group_key].astype("category").values
        cats = [str(c) for c in light.obs[key_col].cat.categories]
        cond = [str(condition_group)] if condition_group else [c for c in cats if c != reference_group]
        ref = None if reference_group in (None, "", REST) else str(reference_group)  # sclab: None is the rest
        n_cells = int(light.obs[key_col].astype(str).isin(cond).sum())
    t0 = time.perf_counter()
    differential_expression(light, key_col, method=method, condition_group=cond, reference_group=ref, layer=layer,
                            key_added="temp")
    entry = light.uns["temp"]
    _SEQ[0] += 1
    key = f"{TEMP_PREFIX}{_SEQ[0]}"
    TEMP[key] = {"entry": entry, "name": name, "n_cells": n_cells,
                 "time": time.strftime("%Y-%m-%dT%H:%M:%S"), "secs": round(time.perf_counter() - t0, 2)}
    return {"key": key, "name": name, "n_cells": n_cells}


@rpc.method("viewer.temp_score")
def temp_score(genes: list, name: str, layer: str | None = None):
    """A temporary gene list score (see the module): buffer ``values`` (float32, one per cell), and the genes
    ``found`` / ``missing``."""
    import numpy as np
    from sclab.tools import score_genes

    rpc._BUFFERS.clear()
    adata = _loaded()
    layer = _layer(adata, layer)
    names = set(map(str, adata.var_names))
    found = [str(g) for g in dict.fromkeys(genes) if str(g) in names]
    missing = [str(g) for g in dict.fromkeys(genes) if str(g) not in names]
    if not found:
        raise ValueError("No genes found in this dataset")
    light = _light(adata, layer)
    score_genes(light, found, score_name="score", layer=layer)
    values = np.ascontiguousarray(light.obs["score"].to_numpy(dtype=np.float32))
    rpc._BUFFERS.update(values=values)
    return {"name": name, "found": found, "missing": missing, "n": int(values.size)}


@rpc.method("viewer.temp_discard")
def temp_discard(key: str):
    """Forget a temporary result (Discard)."""
    TEMP.pop(key, None)
    return {}


def clear():
    """The dataset closed or replaced: its temporary results go."""
    TEMP.clear()
