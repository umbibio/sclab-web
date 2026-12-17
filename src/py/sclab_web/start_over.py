"""Start over (docs/contracts/start-over.md): the open dataset reopened as first opened, some cell columns kept.

What rpc's ``dataset.start_over`` and ``start_over.columns`` use, kept apart so they can be tested without a session:

- ``columns``: the obs columns added or changed since the dataset was opened, each in its group: ``"yours"`` (Select's
  Label, Attach Metadata, the Columns panel's Add column and Edit categories, a change made outside the app, columns an
  earlier start over kept) or ``"steps"`` (what a step wrote: leiden, scores, doublet calls, QC metrics). The writer of a
  column is the last successful History entry that wrote it: sclab's results registry (``obs_columns`` records, with
  their History index) for the steps, the entries' params for the edits that record their column.
- ``rejoin``: the kept columns joined onto the reopened obs by barcode. Cells the kept columns don't have (cells a Keep /
  Drop had dropped) are missing: a categorical stays categorical with its categories (no "NA" category), integers and
  booleans become pandas' nullable Int / boolean of the same width, floats get NaN, text NA. Without missing cells the
  dtype is the column's own.
- The History entry ``STEP`` ("Started over") records the kept columns' names, and an ``id`` under which this process
  keeps the columns themselves (``stash``): a replay of the entry (a restore that reopens the source) joins them again.
  They are not in the dataset: after a restart of Python the replay stops at the entry (``KeptGone``).
"""

from __future__ import annotations

import uuid

import numpy as np
import pandas as pd

#: the History entry of a start over (the app shows it as is; its params: kept, id)
STEP = "Started over"

#: History steps whose obs columns are the user's own (normalized: lower case, spaces as "_")
USER_STEPS = {"apply_label", "add_column", "set_categories", "attach_metadata", "changed_outside_the_app", "started_over"}

# the kept columns of this process's start overs, by the History entry's id
_STASH: dict[str, pd.DataFrame] = {}


class KeptGone(RuntimeError):
    """A replayed start over whose kept columns this process doesn't have (Python restarted since)."""


def _key(step) -> str:
    return str(step or "").strip().lower().replace(" ", "_").replace("-", "_")


def _ok(e: dict) -> bool:
    return (e.get("status") or "success") == "success"


def _written(e: dict) -> list[str]:
    """The obs columns a History entry of the user's edits wrote, from its params."""
    p = e.get("params") if isinstance(e.get("params"), dict) else {}
    k = _key(e.get("step"))
    if k == "apply_label":
        cols = [p.get("column")]
    elif k in ("add_column", "set_categories"):
        cols = [p.get("column")] if (p.get("axis") or "obs") == "obs" else []
    elif k == "attach_metadata":
        cols = list(p.get("columns") or []) if (p.get("target") or "obs") == "obs" else []
    elif k == "started_over":
        cols = list(p.get("kept") or [])
    else:
        cols = []
    return [str(c) for c in cols if isinstance(c, str) and c]


def columns(obs_columns, history: list[dict], records: list[dict], since: int, open_obs=None) -> list[dict]:
    """The obs columns (``obs_columns``, in their order) added or changed since History entry ``since`` (the History
    the file itself carried when opened): ``[{"name", "group"}]``, group "yours" or "steps". ``records``: sclab's
    results registry (read_results). ``open_obs``: the obs columns at open, when known: a column not among them that
    no entry claims is listed too (the user's when a change was made outside the app since, else a step's)."""
    by: dict[str, tuple[int, str]] = {}

    def claim(col: str, at: int, group: str):
        if at >= by.get(col, (-1, ""))[0]:
            by[col] = (at, group)

    for i, e in enumerate(history):
        if _ok(e):
            for c in _written(e):
                claim(c, i, "yours")
    for r in records:
        at = r.get("history")
        loc = r.get("location") or {}
        if r.get("kind") != "obs_columns" or not isinstance(at, int) or not isinstance(loc.get("obs"), list):
            continue
        group = "yours" if _key(r.get("step")) in USER_STEPS else "steps"
        for c in loc["obs"]:
            claim(str(c), at, group)
    outside = any(_ok(e) and _key(e.get("step")) == "changed_outside_the_app" for e in history[since:])
    known = None if open_obs is None else {str(c) for c in open_obs}
    out = []
    for c in map(str, obs_columns):
        w = by.get(c)
        if w and w[0] >= since:
            out.append({"name": c, "group": w[1]})
        elif known is not None and c not in known:
            out.append({"name": c, "group": "yours" if outside else "steps"})
    return out


def _nullable(s: pd.Series) -> pd.Series:
    """``s`` with a dtype that holds missing values as they are: numpy integers and booleans to pandas' nullable ones."""
    dt = s.dtype
    if isinstance(dt, np.dtype):
        if dt.kind == "b":
            return s.astype("boolean")
        if dt.kind in "iu":
            return s.astype(f"{'UInt' if dt.kind == 'u' else 'Int'}{dt.itemsize * 8}")
    return s


def rejoin(obs: pd.DataFrame, kept: pd.DataFrame) -> int:
    """Join the ``kept`` columns onto ``obs`` (in place) by barcode (the index), replacing a column of the same name.
    Cells ``kept`` lacks are missing in them (see the module). Returns how many cells that is."""
    kept = kept.loc[~kept.index.duplicated()]
    missing = ~obs.index.isin(kept.index)
    n = int(missing.sum())
    for c in kept.columns:
        s = kept[c]
        if n:
            s = _nullable(s)
        obs[c] = s.reindex(obs.index)
    return n


def record(kept: pd.DataFrame | None) -> dict:
    """The params of the "Started over" entry: the kept columns' names and the id they are stashed under."""
    return {"kept": [] if kept is None else [str(c) for c in kept.columns], "id": uuid.uuid4().hex[:12]}


def stash(params: dict, kept: pd.DataFrame | None) -> None:
    if kept is not None and len(kept.columns):
        _STASH[str(params["id"])] = kept


def replay(obs: pd.DataFrame, params: dict) -> None:
    """A replayed "Started over" entry (on its source just reopened): its kept columns joined again."""
    names = list((params or {}).get("kept") or [])
    if not names:
        return
    kept = _STASH.get(str((params or {}).get("id")))
    if kept is None:
        raise KeptGone("Kept columns aren't in memory any more · Python restarted since the start over")
    rejoin(obs, kept[names])
