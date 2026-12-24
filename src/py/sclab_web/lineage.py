"""Dataset identity for the Datasets page (docs/contracts/datasets-page.md): the content signature of the open dataset,
its History hash, and the column picker's view of a cell table.

STAND-IN (sclab lineage): sclab will compute ``content_signature`` / ``history_hash`` itself (``sclab.lineage``) and
keep the record ``uns["sclab"]["lineage"]`` (schema ``sclab.lineage/1``). Until then the app keeps the record app-side
(src/lib/lineage.ts) and asks this module for the two hashes; nothing here writes into the dataset. Swap: replace
:func:`signature` with sclab's and drop this module from the rpc.

``cs1``: SHA-256 over, as UTF-8 lines: ``cs1``, n_obs, n_vars, the sorted obs_names, an empty line, the sorted
var_names, an empty line, the count total. The count total is read from the ``counts`` layer when it exists, else X
(``signature_layer``; the layer name is not hashed): the exact integer sum when every value is integral, else
``repr(math.fsum(float64 values))``.
"""

from __future__ import annotations

import hashlib
import json
import math

SCHEMA = "sclab.lineage/1"


def _values(m):
    """The stored values of a matrix (sparse: its data; dense: every value) as a flat float64 array."""
    import numpy as np
    import scipy.sparse as sp

    if sp.issparse(m):
        return np.asarray(m.data, dtype=np.float64).ravel()
    return np.asarray(m, dtype=np.float64).ravel()


def count_total(adata) -> tuple[str, str]:
    """(``signature_layer``, the count total as text) of ``adata``: layer ``counts`` if present, else X."""
    import numpy as np

    layer = "counts" if "counts" in getattr(adata, "layers", {}) else "X"
    m = adata.layers["counts"] if layer == "counts" else adata.X
    v = _values(m)
    if v.size == 0:
        return layer, "0"
    if bool(np.all(np.isfinite(v))) and bool(np.all(v == np.floor(v))):
        # exact: integer arithmetic (counts never reach 2**63)
        return layer, str(int(v.astype(np.int64).sum(dtype=np.int64)))
    return layer, repr(math.fsum(v.tolist()))


def content_signature(adata) -> tuple[str, str]:
    """(``"cs1:<sha256 hex>"``, ``signature_layer``) of ``adata`` (module docstring)."""
    layer, total = count_total(adata)
    h = hashlib.sha256()
    h.update(f"cs1\n{adata.n_obs}\n{adata.n_vars}\n".encode())
    for name in sorted(str(x) for x in adata.obs_names):
        h.update(name.encode() + b"\n")
    h.update(b"\n")
    for name in sorted(str(x) for x in adata.var_names):
        h.update(name.encode() + b"\n")
    h.update(b"\n" + total.encode())
    return f"cs1:{h.hexdigest()}", layer


def history_hash(history: list) -> str:
    """SHA-256 of the History's successful entries (step and params), as canonical JSON."""
    rows = [{"step": e.get("step"), "params": e.get("params") or {}} for e in history if not e.get("status") or e.get("status") == "success"]
    return "sha256:" + hashlib.sha256(json.dumps(rows, sort_keys=True, default=str, separators=(",", ":")).encode()).hexdigest()


def signature(adata, history: list) -> dict:
    """The rpc's ``lineage.signature``: ``{content_signature, signature_layer, history_hash, n_obs, n_vars}``."""
    cs, layer = content_signature(adata)
    return {"content_signature": cs, "signature_layer": layer, "history_hash": history_hash(history),
            "n_obs": int(adata.n_obs), "n_vars": int(adata.n_vars)}


def _kind(s) -> str:
    """The picker's type tag: ``number`` (numeric, not bool), ``category`` (few distinct values), else ``text``."""
    import pandas as pd

    if pd.api.types.is_bool_dtype(s):
        return "category"
    if pd.api.types.is_numeric_dtype(s):
        return "number"
    n = int(s.nunique(dropna=True))
    return "category" if n <= 50 or n <= 0.5 * max(1, int(s.notna().sum())) else "text"


def _samples(s, k: int = 3) -> list[str]:
    out: list[str] = []
    for v in s.dropna().tolist():
        t = str(v)
        if t not in out:
            out.append(t)
        if len(out) == k:
            break
    return out


def table_columns(adata, table, on: str | None = None) -> dict:
    """The column picker (docs/contracts/datasets-page.md): a cell table matched to ``adata``'s cells on column ``on``
    (None or not a column: the column with the most cell names). Per other column: name, type tag, 2-3 sample values,
    whether the dataset has a cell column of that name and, if so, whether its values differ on the matched cells."""
    import pandas as pd

    cols = [str(c) for c in table.columns]
    if not cols:
        raise ValueError("No columns")
    table = table.copy()
    table.columns = cols
    names = pd.Index([str(x) for x in adata.obs_names])
    if on is None or on not in cols:
        hits = [int(table[c].astype(str).isin(names).sum()) for c in cols]
        best = max(range(len(cols)), key=lambda i: (hits[i], -i))
        on = cols[best]
    keys = table[on].astype(str)
    matched_mask = keys.isin(names)
    matched = int(keys[matched_mask].nunique())
    t = table[matched_mask].drop_duplicates(subset=[on]).set_index(keys[matched_mask].drop_duplicates())
    out = []
    for c in cols:
        if c == on:
            continue
        s = table[c]
        row = {"name": c, "type": _kind(s), "samples": _samples(s), "in_dataset": c in adata.obs.columns, "differs": False}
        if row["in_dataset"] and len(t):
            mine = adata.obs[c].astype(str)
            mine.index = names
            theirs = t[c].astype(str)
            row["differs"] = bool((mine.reindex(theirs.index) != theirs).any())
        out.append(row)
    return {"on": on, "n_rows": int(len(table)), "matched": matched, "total": int(adata.n_obs), "columns": out}
