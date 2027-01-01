"""The viewer tier's layer facts (``viewer.layers``) and temporary analyses (sclab-web-mockups/embed-viewer/SPEC.md
§3.2-3.3; layouts/specs/viewer-first-slice.md): a DE or a gene list score,
computed on a light copy of the open dataset (its matrix shared, nothing written to it), kept in this module for the
page's life only. Never written: not to the data, browser storage, a file or History.

- ``viewer.layers``: what X, each layer and adata.raw hold (expression.py's detection, a sample of rows; the store's
  while view only), the recorded layer roles and the inferred ones. Reads nothing else, changes nothing.
- ``viewer.temp_de``: sclab.tools.differential_expression, either the selected cells (``indices``) vs the rest, or a
  group of an obs column (``group_key``, ``condition_group``: a group, several, or None for all) vs ``reference_group``
  ("rest" or a group). ``method``: "wilcoxon", "t-test", or a pseudobulk port ("limma", "edger", "deseq2"), which needs
  the raw counts ``layer`` and a ``sample_key`` column; the page sends only the contrasts with 2 samples per side and
  30 cells, and lists the others in ``not_tested`` (kept with the result). A contrast sent that sclab then leaves out
  is listed too, with sclab's reason ("samples", "cells" or its words). A dataset opened lazily (a Zarr in view
  only) is loaded first (dataset.load). The result is listed by results.list (first, ``temporary: true``) and read by
  result.table / result.volcano / result.dotplot under its key.
- ``viewer.temp_score``: sclab.tools.score_genes on the genes found; returns the score as buffer ``values``
  (float32), which the page keeps (the column is never added to the dataset).
- ``viewer.temp_discard``: forgets a temporary result.
"""
from __future__ import annotations

import time
import warnings

from . import expression, rpc

# key -> {"entry": {"params", "table"}, "name", "time", "n_cells", "secs", "citations", and for a pseudobulk run
# "contrasts" (every contrast asked for, in group order), "skipped" ({group, reason}), "samples" (contrast -> [n, n])}
TEMP: dict[str, dict] = {}
_SEQ = [0]
TEMP_PREFIX = "temporary:"
SELECTION = "Selection"
REST = "rest"
PSEUDOBULK = {"limma": "pseudobulk_limma", "edger": "pseudobulk_edger", "deseq2": "pseudobulk_deseq2"}
MIN_CELLS = 30  # sclab's min_cells_per_group: a smaller group is left out, also of "rest"


def _loaded(layer: str | None = None):
    """The open dataset with its matrix read (a lazily opened store is loaded in place first). View only for want of
    layer roles (no X): the layer the run reads, the page's pick, is the one analyzed."""
    if rpc.S.adata is None:
        raise RuntimeError("No dataset is open")
    if rpc._lazy_store() is not None:
        if expression.pending(rpc.S.adata) and layer not in (None, "", "X"):
            rpc.dataset_load(analyze=layer)
        else:
            rpc.dataset_load()
    rpc._need_loaded()
    return rpc.S.adata


@rpc.method("viewer.layers")
def layers():
    """``{"layers": [{"name", "kind", "negative"?, "raw"?, "hint"?}], "has_x", "x_ref", "roles", "suggested",
    "unscaled", "no_matrix", "by_gene"}``: each matrix's detected kind ("counts", "lognorm", "lognorm_reversible", "other"),
    the roles recorded on the dataset and those inferred from names and content, the layer genes are read from by
    default (sclab's unscaled layer, else X), the layer X is a reference to, why there is no matrix at all, and (view
    only) the matrices a gene reads from without loading."""
    adata = rpc._adata()
    none = {"layers": [], "has_x": False, "x_ref": None, "roles": {}, "suggested": {}, "unscaled": "X", "no_matrix": None}
    if rpc._lazy_store() is not None and (why := rpc._lazy_no_matrix()):
        return {**none, "no_matrix": why}
    info = expression.adata_info(adata, full=False)
    note = expression.note(adata)
    keep = ("name", "kind", "negative", "raw", "hint")
    return {
        **none,
        "layers": [{k: e[k] for k in keep if k in e} for e in info["layers"]],
        "has_x": info["has_x"],
        "x_ref": None if info["has_x"] else expression._x_ref(adata),
        "roles": (note or {}).get("roles") or {},
        "suggested": info["roles"],
        "unscaled": rpc._gene_layer(adata),
        **({"by_gene": [e["name"] for e in info["layers"] if rpc._by_gene(e["name"])]} if rpc._lazy_store() is not None else {}),
    }


def _layer(adata, layer: str | None) -> str | None:
    """The layer to read: ``layer`` ("X": X; adata.raw's row when its genes are X's); None or "": the default one, as a
    gene is colored by default (the log-normalized unscaled data, rpc._gene_layer). Returned as sclab takes it (None
    for X)."""
    if layer in (None, ""):
        layer = rpc._gene_layer(adata)
    if layer == "X":
        return None
    if layer not in adata.layers and rpc._raw_matrix(adata, layer) is None:
        raise LookupError(f"layer '{layer}' missing")
    return layer


def _matrix(adata, layer: str | None):
    if layer in (None, "X"):
        return adata.X
    return adata.layers[layer] if layer in adata.layers else rpc._raw_matrix(adata, layer)


def _light(adata, layer: str | None):
    """A copy that shares the matrix (X, or ``layer``) and nothing else that could be written."""
    import anndata as ad
    import pandas as pd

    layers = {layer: _matrix(adata, layer)} if layer and layer != "X" else {}
    return ad.AnnData(X=adata.X, obs=pd.DataFrame(index=adata.obs_names.copy()),
                      var=pd.DataFrame(index=adata.var_names.copy()), layers=layers)


def _pseudobulk_light(adata, layer: str | None, keep):
    """As ``_light`` with the counts matrix only, of the cells ``keep`` (all: the matrix is shared, not copied)."""
    import anndata as ad
    import pandas as pd

    m = _matrix(adata, layer)
    if not keep.all():
        m = m[keep]
    kw = {"layers": {layer: m}} if layer and layer != "X" else {"X": m}
    return ad.AnnData(obs=pd.DataFrame(index=adata.obs_names[keep].copy()),
                      var=pd.DataFrame(index=adata.var_names.copy()), **kw)


def _column(adata, name: str):
    """obs column ``name`` as strings (categories kept in their order), missing values kept."""
    import pandas as pd

    if not name or name not in adata.obs.columns:
        raise LookupError(f"column '{name}' missing")
    c = adata.obs[name].astype("category").cat.remove_unused_categories()
    cats = [str(x) for x in c.cat.categories]
    if len(set(cats)) < len(cats):
        raise ValueError(f"column '{name}' has values that read the same")
    return pd.Categorical.from_codes(c.cat.codes.to_numpy(), categories=cats)


def _sides(groups, samples, cond: list, ref: str | None) -> dict:
    """``{condition: (cells, samples, ref_cells, ref_samples)}`` as sclab aggregates: groups under MIN_CELLS cells left
    out (also of the rest), a side's samples its (sample, group) pairs; ``ref`` None: every other group."""
    import pandas as pd

    df = pd.DataFrame({"g": groups, "s": samples}).dropna()
    cells = {str(k): int(v) for k, v in df.groupby("g", observed=True).size().items()}
    kept = {g for g, n in cells.items() if n >= MIN_CELLS}
    n = {str(k): int(v) for k, v in df.groupby("g", observed=True)["s"].nunique().items()}
    out = {}
    for c in cond:
        others = [g for g in kept if g != c] if ref is None else [ref]
        ref_cells = sum(cells.get(g, 0) for g in others)
        ref_samples = sum(n[g] for g in others if g in kept)
        out[c] = (cells.get(c, 0), n.get(c, 0), ref_cells, ref_samples)
    return out


def _contrast(cond: str, ref: str | None) -> str:
    return f"{cond}_vs_{REST if ref is None else ref}"


# the message of sclab.tools.differential_expression's one warning about the pseudobulk contrasts it left out (dev127):
# "Skipped contrasts: <contrast> (<reason>); ..." (it takes no ``skipped`` list itself, unlike the pseudobulk functions)
_SKIPPED = "Skipped contrasts: "


def _skip_reasons(messages: list[str], contrasts: list[str]) -> dict[str, str]:
    """sclab's reason for each of ``contrasts`` it warned about: "cells" and "samples" as the page names those two,
    else sclab's words (the first line)."""
    out = {}
    for message in messages:
        if not message.startswith(_SKIPPED):
            continue
        body = "; " + message[len(_SKIPPED):]
        # where each contrast's entry starts (reasons have "; " of their own, so found by name)
        starts = sorted((at, k) for k in contrasts if (at := body.find(f"; {k} (")) >= 0)
        for i, (at, k) in enumerate(starts):
            end = starts[i + 1][0] if i + 1 < len(starts) else len(body)
            reason = body[at + len(k) + 4 : end].removesuffix(")")
            if reason == "group not present after filtering":
                out[k] = "cells"
            elif "sample(s) from sample_key=" in reason:
                out[k] = "samples"
            else:
                out[k] = reason.split("\n")[0].strip()
    return out


@rpc.method("viewer.temp_de")
def temp_de(name: str, method: str = "wilcoxon", layer: str | None = None, indices: list | None = None,
            group_key: str | None = None, condition_group: str | list | None = None, reference_group: str = REST,
            sample_key: str | None = None, not_tested: list | None = None):
    """A temporary DE (see the module). Returns ``{"key", "name", "n_cells", "samples", "not_tested"}`` (``samples``:
    contrast -> samples per side, pseudobulk only); the result is in results.list."""
    import numpy as np
    import pandas as pd
    from sclab.tools.differential_expression import differential_expression

    pb = PSEUDOBULK.get(method)
    adata = _loaded(layer)
    if pb and not layer:
        raise ValueError("Choose the raw counts layer")
    layer = _layer(adata, layer)
    if indices is not None:
        mask = np.zeros(adata.n_obs, dtype=bool)
        idx = np.asarray(indices, dtype=np.int64)
        if idx.size == 0:
            raise ValueError("Select cells first")
        if idx.min() < 0 or idx.max() >= mask.size:
            raise ValueError(f"cell index out of range (n_obs {mask.size})")
        mask[idx] = True
        key_col = SELECTION
        groups = pd.Categorical(np.where(mask, SELECTION, REST), categories=[SELECTION, REST])
        cond, ref = [SELECTION], REST
    else:
        if not group_key or group_key not in adata.obs.columns:
            raise LookupError(f"column '{group_key}' missing")
        key_col = str(group_key)
        groups = _column(adata, key_col)
        cats = [str(c) for c in groups.categories]
        ref = None if reference_group in (None, "", REST) else str(reference_group)  # sclab: None is the rest
        if isinstance(condition_group, str) and condition_group:
            cond = [condition_group]
        elif condition_group:
            cond = [str(c) for c in condition_group]
        else:
            cond = [c for c in cats if c != ref]
    samples, skipped, asked = {}, [], None
    if pb:
        if not sample_key:
            raise ValueError("Choose a Samples column")
        if sample_key == key_col:
            raise ValueError("The Samples column can't be the Group by column")
        sample = _column(adata, sample_key)
        keep = np.asarray(pd.notna(sample) & pd.notna(groups))
        # the selection's "rest" is a group of two; a column's vs rest is every other group
        sides = _sides(groups[keep], sample[keep], cond, ref)
        run = []
        for c in cond:
            cells, n, ref_cells, ref_n = sides[c]
            if cells < MIN_CELLS or ref_cells < MIN_CELLS:
                skipped.append({"group": _contrast(c, ref), "reason": "cells"})
            elif n < 2 or ref_n < 2:
                skipped.append({"group": _contrast(c, ref), "reason": "samples"})
            else:
                run.append(c)
                samples[_contrast(c, ref)] = [n, ref_n]
        # the groups the page left out (and why), then ours, in the Group by order
        for s in not_tested or []:
            contrast = _contrast(str(s.get("group")), ref)
            if not any(k["group"] == contrast for k in skipped):
                skipped.append({"group": contrast, "reason": s.get("reason")})
        if not run:
            raise ValueError("No contrast has 2 samples per side")
        out_of = {_contrast(c, ref) for c in cond} | {k["group"] for k in skipped}
        asked = [_contrast(c, ref) for c in map(str, groups.categories) if _contrast(c, ref) in out_of]
        cond = run
        light = _pseudobulk_light(adata, layer, keep)
        light.obs[key_col] = groups[keep]
        light.obs[sample_key] = sample[keep]
    else:
        light = _light(adata, layer)
        light.obs[key_col] = groups
    n_cells = int(pd.Series(groups).isin(cond).sum())
    t0 = time.perf_counter()
    kw = {"sample_key": sample_key} if pb else {}
    with warnings.catch_warnings(record=True) as caught:
        warnings.filterwarnings("always", message=_SKIPPED)  # the others as filtered here
        differential_expression(light, key_col, method=pb or method, condition_group=cond, reference_group=ref,
                                layer=layer or ("X" if pb else None), key_added="temp", **kw)
    for w in caught:  # shown as they are (the Log)
        warnings.showwarning(w.message, w.category, w.filename, w.lineno)
    entry = light.uns["temp"]
    if rpc._raw_matrix(adata, layer or "X") is not None:  # not a layer of the data: the Code has to make it
        entry = {**entry, "params": {**entry["params"], "from_raw": True}}
    if pb:  # the contrasts sclab left out of those sent, with its reason
        tested = set(map(str, entry["table"]["contrast"]))
        left = [k for c in run if (k := _contrast(c, ref)) not in tested]
        why = _skip_reasons([str(w.message) for w in caught], left)
        skipped += [{"group": k, "reason": why.get(k)} for k in left]
        if not tested:
            raise ValueError("No contrast could be tested")
    cites = list(((light.uns.get("sclab") or {}).get("citations")) or [])
    _SEQ[0] += 1
    key = f"{TEMP_PREFIX}{_SEQ[0]}"
    TEMP[key] = {"entry": entry, "name": name, "n_cells": n_cells, "citations": cites,
                 "time": time.strftime("%Y-%m-%dT%H:%M:%S"), "secs": round(time.perf_counter() - t0, 2)}
    if pb:
        TEMP[key].update(contrasts=asked, skipped=skipped, samples=samples)
    return {"key": key, "name": name, "n_cells": n_cells, "samples": samples, "not_tested": skipped}


@rpc.method("viewer.temp_score")
def temp_score(genes: list, name: str, layer: str | None = None):
    """A temporary gene list score (see the module): buffer ``values`` (float32, one per cell), and the genes
    ``found`` / ``missing``."""
    import numpy as np
    from sclab.tools import score_genes

    rpc._BUFFERS.clear()
    adata = _loaded(layer)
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


def citations() -> list[tuple[str, list]]:
    """``(analysis name, citation keys)`` of each temporary result (Cite lists a method only they used)."""
    return [(t["name"], t.get("citations") or []) for t in TEMP.values()]


def clear():
    """The dataset closed or replaced: its temporary results go."""
    TEMP.clear()
