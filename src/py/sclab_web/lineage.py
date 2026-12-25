"""Dataset lineage for the Datasets page (docs/contracts/datasets-page.md) over sclab's ``sclab.lineage`` (sclab
0.5.0.dev97+), and the column picker's view of a cell table.

sclab keeps the record (schema ``sclab.lineage/1``) in ``uns["sclab"]["lineage"]``: ``read_adata`` makes it when it reads
a raw file (the file's sha256 and name), steps append content changes, ``merge_datasets`` records the inputs (the ids
the app gives, ``lineage_ids``). The app reads it (:func:`read`), writes its records' entry into the data when the data
is linked to another entry (:func:`write`: a raw file recognized, a duplicate, a browser copy of an older app) and makes
a new entry on Save under a new name (``sclab.lineage.save_as``: its ``steps`` filled by sclab). A dataset open in view
only (X not read) is not signed again here; one read lazily from a file of :data:`SIGN_MAX_BYTES` or more is not signed
on open either (:func:`sign_lazy`): the app signs it (``read(refresh=True)``) once it is loaded.
"""

from __future__ import annotations

import json
import os

# a lazy read of a local file (or folder) this large is not signed on open: signing reads every count of it
SIGN_MAX_BYTES = 1 << 30


def _disk_bytes(path: str) -> int:
    if os.path.isdir(path):
        return sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(path) for f in fs)
    return os.path.getsize(path)


def sign_lazy(path) -> bool:
    """Whether a lazy ``read_adata`` of ``path`` signs the data on open (``sign=``, sclab dev97): a local file or
    folder under :data:`SIGN_MAX_BYTES` yes; a larger one no (no content signature, no file sha256 until
    ``refresh``); a URL yes (sclab signs lazy data over HTTP on ``load_x`` anyway)."""
    p = str(path)
    if p.startswith(("http://", "https://")):
        return True
    try:
        return _disk_bytes(p) < SIGN_MAX_BYTES
    except OSError:
        return True


def _lineage():
    from sclab import lineage

    return lineage


def read(adata, refresh: bool = False) -> dict | None:
    """The dataset's lineage record (None: it has none); ``refresh``: its content signature computed again first
    (``sclab.lineage.refresh``: a change appends to ``content_history``)."""
    L = _lineage()
    return L.refresh(adata) if refresh else L.read(adata)


KEY = "lineage"  # uns["sclab"]["lineage"]


def merge_parent(part, adata) -> None:
    """A merge's ``part`` (rpc._merge_part) of ``adata`` carries its parent's record signed now: ``adata``'s record
    refreshed (a lazy open's unsigned record signed; a change outside the steps appended), then copied into the part,
    which sclab's merge_datasets reads (merge_input id and signature, the sources). Unsigned when it can't be refreshed
    (sclab then signs the part's counts). Nothing to do without a record."""
    L = _lineage()
    if L.read(adata) is None:
        return
    try:
        L.refresh(adata)
    except Exception as e:  # noqa: BLE001 - the record as it is
        print(f"lineage refresh before merge: {type(e).__name__}: {e}")
    raw = adata.uns.get("sclab", {}).get(KEY)
    if raw:
        part.uns["sclab"] = {**dict(part.uns.get("sclab", {})), KEY: raw}


def write(adata, record: dict, refresh: bool = True) -> dict:
    """``record`` (an entry's, as the app keeps it) made the dataset's: checked by ``sclab.lineage.validate``
    (ValueError with the first problem), stored as sclab stores it, then signed again (``refresh``)."""
    L = _lineage()
    problems = L.validate(record)
    if problems:
        raise ValueError(f"Not a lineage record · {problems[0]}")
    sclab = dict(adata.uns.get("sclab", {}))
    sclab[KEY] = json.dumps(record)
    adata.uns["sclab"] = sclab
    return (L.refresh(adata) if refresh else L.read(adata)) or record


def save_as(adata, name: str | None = None) -> dict:
    """Save under a new name: ``sclab.lineage.save_as`` (refreshed first; a new id, ``derived_from`` "processed" the
    old one, named ``name``, with the History entries run under it in ``steps``)."""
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
