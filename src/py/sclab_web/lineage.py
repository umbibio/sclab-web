"""Dataset lineage for the Datasets page (docs/contracts/datasets-page.md) over sclab's ``sclab.lineage`` (sclab
0.5.0.dev95+), and the column picker's view of a cell table.

sclab keeps the record (schema ``sclab.lineage/1``) in ``uns["sclab"]["lineage"]``: ``read_adata`` makes it when it reads
a raw file (the file's sha256 and name), steps append content changes, ``merge_datasets`` records the inputs. The app
reads it (:func:`read`), writes its records' entry into the data when the data is linked to another entry
(:func:`write`: a raw file recognized, a duplicate, a browser copy of an older app) and makes a new entry on Save under a
new name (``sclab.lineage.save_as``). A dataset open in view only (X not read) is not signed again here.
"""

from __future__ import annotations

import json


def _lineage():
    from sclab import lineage

    return lineage


def read(adata, refresh: bool = False) -> dict | None:
    """The dataset's lineage record (None: it has none); ``refresh``: its content signature computed again first
    (``sclab.lineage.refresh``: a change appends to ``content_history``)."""
    L = _lineage()
    return L.refresh(adata) if refresh else L.read(adata)


def write(adata, record: dict, refresh: bool = True) -> dict:
    """``record`` (an entry's, as the app keeps it) made the dataset's: checked by ``sclab.lineage.validate``
    (ValueError with the first problem), stored as sclab stores it, then signed again (``refresh``)."""
    L = _lineage()
    problems = L.validate(record)
    if problems:
        raise ValueError(f"Not a lineage record · {problems[0]}")
    sclab = dict(adata.uns.get("sclab", {}))
    sclab["lineage"] = json.dumps(record)
    adata.uns["sclab"] = sclab
    return (L.refresh(adata) if refresh else L.read(adata)) or record


def save_as(adata, name: str | None = None) -> dict:
    """Save under a new name: ``sclab.lineage.save_as`` (a new id, ``derived_from`` "processed" the old one, named
    ``name``)."""
    return _lineage().save_as(adata, name or None)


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
