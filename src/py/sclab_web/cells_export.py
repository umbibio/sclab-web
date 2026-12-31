"""Export table (the Cells and Genes tabs' Export…, docs/contracts/table-export.md): the open dataset's cells as CSV,
a barcode column first, then the chosen obs columns; or its genes, the gene id first, then the chosen var columns.
The rows are the table's own: "shown" is its search (looked up in the table's visible columns, ``scope``) in its sort,
"all" every row in the same sort. On a merged dataset, the cells of chosen samples only, with their barcodes as merged
or as in each sample's own file ("original").

sclab's merge (``sclab.preprocess.merge_datasets``) stores each cell's name in its own dataset in ``obs["original_barcode"]``
and starts the history with a ``"merge"`` entry recording ``label``, ``keys`` and ``index_unique``. The originals are
``sclab.utils.original_obs_names``: that column, else (a dataset merged by an older sclab) the merged name less
``"-" + <its label value>``; when neither works (no column, the label column gone, a cell renamed since) the originals
weren't kept and only merged barcodes export.
"""

from __future__ import annotations

from . import csv_safe, rpc

BARCODE = "barcode"  # the CSV's first column, what Attach Metadata's "Key column" picks


def original_barcodes(adata, label: str | None = None):
    """Each cell's barcode in its own dataset (sclab's ``original_obs_names``, in obs order), or None when they weren't
    kept (it raises: no ``original_barcode`` column and no usable label column or suffix)."""
    from sclab.utils import original_obs_names

    try:
        return original_obs_names(adata, label)
    except (ValueError, KeyError):
        return None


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


def _frame(adata, table: str):
    """(the frame, the index's column name in the CSV) of ``table``: "obs" (cells) or "var" (genes)."""
    if table == "obs":
        return adata.obs, BARCODE
    if table == "var":
        return adata.var, "gene"
    raise ValueError(f"table must be 'obs' or 'var', not {table!r}")


def _rows(adata, table: str, query=None, sort=None, desc=False, scope=None, tag=None, status=None):
    """Row positions (numpy, in the table's sort) of the table's search, or None (every row, the data's order):
    rpc._frame_select, the code the Cells and Genes tables page through. ``scope``: the table's visible columns
    (None: all); the search looks in them. ``tag``: the Genes table's gene tag filter; ``status``: its gene ID status
    filter (gene_id_status)."""
    df, _ = _frame(adata, table)
    return rpc._frame_select(table, df, "cell" if table == "obs" else "gene", sort, desc, query, scope, tag, status)[3]


def info(adata, table: str = "obs", query: str | None = None, scope: list | None = None, tag: str | None = None,
         status: str | None = None) -> dict:
    """What the dialog shows: the obs (or var) columns; ``rows`` in the table, ``shown`` of them for its search
    (``query`` in the ``scope`` columns; every row without one). Cells: merged or not, the label column, the samples with
    their cells (``n``) and the cells of them the search finds (``shown``), whether the original barcodes can be
    recovered."""
    df, _ = _frame(adata, table)
    columns = [str(c) for c in df.columns]
    order = _rows(adata, table, query, None, False, scope, tag, status)
    out = {"merged": False, "label": None, "samples": [], "original": False, "columns": columns, "rows": int(len(df)),
           "shown": int(len(df)) if order is None else int(len(order))}
    if table != "obs":
        return out
    rec = merge_record(adata)
    label = str(rec["label"]) if rec else None
    if rec is None or label not in adata.obs.columns:
        # a merge whose label column is gone: still merged (its record says so); the originals only if obs keeps them
        if rec is not None:
            out.update(merged=True, label=label, original=original_barcodes(adata, label) is not None)
        return out
    col = adata.obs[label]
    counts = col.astype(str).where(col.notna()).value_counts(sort=False)
    hits = counts
    if order is not None:
        sub = col.iloc[order]
        hits = sub.astype(str).where(sub.notna()).value_counts(sort=False)
    keys = [str(k) for k in (rec.get("keys") or [])]
    values = keys + [str(v) for v in counts.index if str(v) not in keys]
    samples = [{"value": v, "n": int(counts.get(v, 0)), "shown": int(hits.get(v, 0))} for v in values if int(counts.get(v, 0)) > 0]
    out.update(merged=True, label=label, samples=samples, original=original_barcodes(adata, label) is not None)
    return out


def table_csv(adata, samples: list | None = None, columns: list | None = None, barcodes: str = "merged", *, table: str = "obs",
              rows: str = "all", query: str | None = None, sort: str | None = None, desc: bool = False,
              scope: list | None = None, tag: str | None = None, status: str | None = None) -> dict:
    """The CSV text and its row count (see the module's docstring). ``rows`` "shown": the table's search (``query``
    in the ``scope`` columns, the gene tag ``tag`` and the gene ID status ``status``), "all": every row; both in the table's sort (``sort``, ``desc``). ``samples`` (cells of a
    merged dataset) limit the rows further."""
    import numpy as np

    if barcodes not in ("original", "merged"):
        raise ValueError(f"barcodes must be 'original' or 'merged', not {barcodes!r}")
    if rows not in ("shown", "all"):
        raise ValueError(f"rows must be 'shown' or 'all', not {rows!r}")
    df, index_name = _frame(adata, table)
    names = [str(c) for c in df.columns]
    cols = [str(c) for c in (columns if columns is not None else names)]
    missing = [c for c in cols if c not in names]
    if missing:
        raise KeyError(f"No column {missing[0]!r} in the {'cells' if table == 'obs' else 'genes'} table")
    shown = rows == "shown"
    order = _rows(adata, table, query if shown else None, sort, desc, scope, tag if shown else None,
                  status if shown else None)
    pos = np.arange(len(df)) if order is None else np.asarray(order)
    ids = np.asarray(df.index.astype(str), dtype=object)
    if table == "obs":
        rec = merge_record(adata)
        label = str(rec["label"]) if rec else None
        if barcodes == "original":
            orig = original_barcodes(adata, label)
            if orig is None:
                raise ValueError("Original barcodes weren't kept for this merge")
            ids = np.asarray(orig, dtype=object)
        if label and label in names:
            if samples is not None:
                keep = df[label].astype(str).isin([str(s) for s in samples]).to_numpy()
                pos = pos[keep[pos]]
            if barcodes == "original" and label not in cols and len(df[label].iloc[pos].astype(str).unique()) > 1:
                cols = [label, *cols]  # repeated barcodes: the sample tells them apart
    at = [names.index(c) for c in cols]
    sub = df.iloc[pos, at].set_axis(cols, axis=1)
    sub.index = ids[pos]
    if index_name in sub.columns:  # a column named like the index: the index stays first, the column keeps its values
        sub = sub.rename(columns={index_name: f"{index_name}_column"})
    sub.index.name = index_name
    return {"text": csv_safe.frame(sub).to_csv(index=True, lineterminator="\n"), "rows": int(len(pos))}


@rpc.method("table.export_info")
def table_export_info(table: str = "obs", query: str | None = None, scope: list | None = None, tag: str | None = None,
                      status: str | None = None):
    """The Export table dialog's data (see info)."""
    out = info(rpc._adata(), table, query, scope, tag, status)
    out["name"] = rpc.S.name or "dataset"
    return out


@rpc.method("table.export_csv")
def table_export_csv(table: str = "obs", rows: str = "all", query: str | None = None, sort: str | None = None,
                     desc: bool = False, scope: list | None = None, samples: list | None = None,
                     columns: list | None = None, barcodes: str = "merged", tag: str | None = None,
                     status: str | None = None):
    """The rows of the Cells (or Genes) table (see table_csv) with ``columns``, as CSV text and its row count."""
    return table_csv(rpc._adata(), samples, columns, barcodes, table=table, rows=rows, query=query, sort=sort, desc=desc,
                     scope=scope, tag=tag, status=status)
