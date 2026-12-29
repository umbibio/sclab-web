"""Spreadsheet formula injection (docs/contracts/csv-safety.md): text cells of every CSV and Excel export pass through
the rule. The same rule in TypeScript: src/lib/csvSafe.ts (scripts/test-csv-safety.mjs keeps the two in step, and runs
this file on its own: stdlib only at import).
"""

from __future__ import annotations

import re

OVER = 12  # only text longer than this is touched
_START = ("=", "+", "-", "@", "\t", "\r")
_NUMBER = re.compile(r"[+-]?(?:(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?|inf(?:inity)?|nan)",
                     re.ASCII | re.IGNORECASE)


def cell(v):
    """``v`` with a leading "'" when it is text a spreadsheet could run as a formula; anything else as it is."""
    if isinstance(v, str) and len(v) > OVER and v.startswith(_START) and not _NUMBER.fullmatch(v):
        return "'" + v
    return v


def xlsx_cell(v):
    """``cell``, and Excel's array formula "{=…}": xlsxwriter writes such a string as a formula."""
    if isinstance(v, str) and len(v) > OVER and v.startswith("{=") and v.endswith("}"):
        return "'" + v
    return cell(v)


def frame(df, rule=cell):
    """``df`` with its text values, column names and index labels passed through ``rule``. Numeric, boolean and date
    columns, and every column the rule leaves alone, stay as they are; ``df`` itself is not changed."""
    import pandas as pd

    def changed(values):
        new = [rule(v) for v in values]
        return new if any(a is not b for a, b in zip(values, new)) else None

    out = df.copy(deep=False)
    for i, dtype in enumerate(df.dtypes):
        if dtype.kind in "biufcmM":
            continue
        new = changed(df.iloc[:, i].astype(object).tolist())
        if new is not None:
            out.isetitem(i, pd.Series(new, index=df.index, dtype=object))
    columns = changed(list(df.columns))
    if columns is not None:
        out.columns = pd.Index(columns, dtype=object, name=df.columns.name)
    if df.index.dtype.kind not in "biufcmM":
        index = changed(df.index.tolist())
        if index is not None:
            out.index = pd.Index(index, dtype=object, name=df.index.name)
    return out


def excel_entry(entry: dict) -> dict:
    """A DE result as sclab's ``excel_bytes`` takes it, its text escaped. The "contrast" column stays: it only names
    the sheets (which can't hold formulas, nor start with "'")."""
    out = dict(entry)
    table = entry.get("table")
    if hasattr(table, "columns"):
        out["table"] = frame(table, xlsx_cell)
        if "contrast" in table.columns:
            out["table"]["contrast"] = table["contrast"]
    params = entry.get("params")
    if isinstance(params, dict):
        out["params"] = {xlsx_cell(k): xlsx_cell(str(v)) for k, v in params.items()}
    return out
