"""Export cells table (the Cells tab's Export…): the open dataset's cells as CSV, a barcode column first, then the
chosen obs columns. On a merged dataset, the cells of chosen samples only, with their barcodes as merged or as in each
sample's own file ("original").

sclab's merge (``sclab.preprocess.merge_datasets``) concatenates with anndata's ``index_unique="-"`` and the sample
values as keys: a cell named ``AAAC-1`` in sample ``s-1`` becomes ``AAAC-1-s-1``, and the merge's label column holds
``s-1``. Its history starts with a ``"merge"`` entry recording ``label``, ``keys`` and ``index_unique``. The original
barcode is the merged name less exactly ``"-" + <its label value>``; when the record or the label column is missing,
or any cell's name doesn't end that way (renamed since), the originals weren't kept and only merged barcodes export.
"""

from __future__ import annotations

from . import rpc

BARCODE = "barcode"  # the CSV's first column, what Attach Metadata's "Key column" picks


def original_barcodes(obs_names, labels, sep: str = "-"):
    """``(originals, ok)``: each cell's name with ``sep + str(label)`` stripped from its end, as anndata's
    ``concat(index_unique=sep, keys=...)`` added it. ``ok`` is False (originals None) when a label is missing or a
    name doesn't end with its own suffix."""
    import numpy as np
    import pandas as pd

    names = pd.Index(obs_names).astype(str)
    lab = pd.Series(labels, copy=False)
    if len(lab) != len(names) or lab.isna().any():
        return None, False
    suffix = sep + lab.astype(str).to_numpy(dtype=object)
    out = np.empty(len(names), dtype=object)
    for i, (n, s) in enumerate(zip(names, suffix)):
        if not n.endswith(s) or len(n) == len(s):
            return None, False
        out[i] = n[: len(n) - len(s)]
    return out, True


def merge_record(adata) -> dict | None:
    """The params of the ``"merge"`` entry that starts the dataset's history (sclab's public read_step_history), else
    None."""
    try:
        from sclab import read_step_history

        hist = read_step_history(adata)
    except Exception:
        return None
    if not hist or hist[0].get("step") != "merge":
        return None
    params = hist[0].get("params") or {}
    return params if params.get("label") else None


def info(adata) -> dict:
    """What the dialog shows: merged or not, the label column, the samples with their cells, whether the original
    barcodes can be recovered, and the obs columns."""
    rec = merge_record(adata)
    label = str(rec["label"]) if rec else None
    columns = [str(c) for c in adata.obs.columns]
    out = {"merged": False, "label": None, "samples": [], "original": False, "columns": columns}
    if rec is None or label not in adata.obs.columns:
        # a merge whose label column is gone: still merged (its record says so), originals not kept
        if rec is not None:
            out.update(merged=True, label=label)
        return out
    col = adata.obs[label]
    counts = col.astype(str).where(col.notna()).value_counts(sort=False)
    keys = [str(k) for k in (rec.get("keys") or [])]
    order = keys + [str(v) for v in counts.index if str(v) not in keys]
    samples = [{"value": v, "n": int(counts.get(v, 0))} for v in order if int(counts.get(v, 0)) > 0]
    _, ok = original_barcodes(adata.obs_names, col, str(rec.get("index_unique") or "-"))
    out.update(merged=True, label=label, samples=samples, original=bool(ok))
    return out


def table_csv(adata, samples: list | None = None, columns: list | None = None, barcodes: str = "merged") -> dict:
    """The CSV text and its row count (see the module's docstring)."""
    import numpy as np

    if barcodes not in ("original", "merged"):
        raise ValueError(f"barcodes must be 'original' or 'merged', not {barcodes!r}")
    obs = adata.obs
    rec = merge_record(adata)
    label = str(rec["label"]) if rec else None
    cols = [str(c) for c in (columns if columns is not None else obs.columns)]
    missing = [c for c in cols if c not in obs.columns]
    if missing:
        raise KeyError(f"No column {missing[0]!r} in the cells table")
    names = np.asarray(obs.index.astype(str), dtype=object)
    if barcodes == "original":
        if rec is None or label not in obs.columns:
            raise ValueError("Original barcodes weren't kept for this merge")
        orig, ok = original_barcodes(obs.index, obs[label], str(rec.get("index_unique") or "-"))
        if not ok:
            raise ValueError("Original barcodes weren't kept for this merge")
        names = orig
    keep = np.ones(len(obs), dtype=bool)
    if samples is not None and label and label in obs.columns:
        keep = obs[label].astype(str).isin([str(s) for s in samples]).to_numpy()
    chosen = obs[label][keep].astype(str).unique() if label and label in obs.columns else []
    if barcodes == "original" and len(chosen) > 1 and label not in cols:
        cols = [label, *cols]  # repeated barcodes: the sample tells them apart
    sub = obs.loc[keep, cols].copy()
    sub.index = names[keep]
    sub.index.name = BARCODE
    if BARCODE in sub.columns:  # an obs column named barcode: the index stays first, the column keeps its values
        sub = sub.rename(columns={BARCODE: f"{BARCODE}_column"})
    return {"text": sub.to_csv(index=True, lineterminator="\n"), "rows": int(keep.sum())}


@rpc.method("cells.export_info")
def cells_export_info():
    """The Export cells table dialog's data (see info)."""
    out = info(rpc._adata())
    out["name"] = rpc.S.name or "dataset"
    return out


@rpc.method("cells.export_csv")
def cells_export_csv(samples: list | None = None, columns: list | None = None, barcodes: str = "merged"):
    """The cells of ``samples`` (None: all) with ``columns``, barcodes "original" or "merged", as CSV text."""
    return table_csv(rpc._adata(), samples, columns, barcodes)
