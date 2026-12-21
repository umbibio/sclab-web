"""Dataset info (docs/contracts/dataset-info.md): the editor's reads over sclab's ``sclab.dataset_info``.

sclab owns the record (the CELLxGENE 7.1.0 names and places, ``write`` / ``read`` / ``check`` / ``cellxgene_check``,
the step "Edit Dataset Info" ``dataset_info`` that records ``{"info": {...}}`` in History, replays it and generates
``sclab.dataset_info.write(adata, {...})``). The app writes only through that step (``step.run``); this module adds
the reads the editor needs:

- :func:`get`: ``Session.dataset_info()`` (``info``, ``checklist``, ``cellxgene``, ``fields``, ``suggested``) plus
  ``suggest`` (each suggested genome with the evidence it came from, the organism with its name), ``row_columns`` (the
  cell columns a Samples row can be: categorical or text), ``by`` (the row column asked for, else the automatic one:
  ``sample_id``, then ``batch``) and ``samples`` for it (:func:`samples`).
- :func:`samples`: one row per value of the row column (its key as sclab's mappings match it, its cell count) and, per
  field column asked for, each row's value, or ``{"mixed": n_values, "missing": cells}`` when the column is not one
  value for every cell of the row (pandas groupby), or None when no cell of the row has one.

Pure Python and pandas: runs in Pyodide and in a kernel.
"""

from __future__ import annotations

from . import genomes as genomes_mod

STEP = "dataset_info"
#: the History entry's ``step`` (sclab's description)
TITLE = "Edit Dataset Info"
#: the Samples tab's row column, when the caller names none: the first of these present
AUTO_ROWS = ("sample_id", "batch")


def key_of(value) -> str:
    """A row value as text, as ``sclab.dataset_info.write`` matches a mapping's keys (``str`` of the plain value)."""
    if hasattr(value, "item") and not isinstance(value, (str, bytes)):
        try:
            value = value.item()
        except (TypeError, ValueError):
            pass
    return str(value)


def _plain(value):
    if hasattr(value, "item") and not isinstance(value, (str, bytes)):
        try:
            return value.item()
        except (TypeError, ValueError):
            return value
    return value


def row_columns(adata) -> list[str]:
    """The obs columns a Samples row can be: categorical, text or bool (numbers are left out)."""
    import pandas as pd

    out = []
    for c in adata.obs.columns:
        dt = adata.obs[c].dtype
        if isinstance(dt, pd.CategoricalDtype) or pd.api.types.is_bool_dtype(dt) or pd.api.types.is_object_dtype(dt) or pd.api.types.is_string_dtype(dt):
            out.append(str(c))
    return out


def auto_row(adata) -> str | None:
    """``sample_id``, then ``batch`` (when a row column); None without either."""
    rows = set(row_columns(adata))
    return next((c for c in AUTO_ROWS if c in rows), None)


def samples(adata, by: str, columns: list | None = None) -> dict:
    """The Samples table of row column ``by``: ``{"by", "rows": [{"key", "n"}], "missing": cells without a row value,
    "values": {column: [value | {"mixed": n_values, "missing": cells} | None, ...]}}`` (rows in the column's category
    order, else sorted). Columns not in obs are left out of ``values``. ``ValueError`` if ``by`` is not a row column."""
    import pandas as pd

    obs = adata.obs
    if by not in row_columns(adata):
        raise ValueError(f"No cell column {by!r} to make rows of")
    keys = obs[by]
    missing = int(keys.isna().sum())
    if isinstance(keys.dtype, pd.CategoricalDtype):
        counts = keys.value_counts(sort=False)
        order = [v for v in keys.cat.categories if counts.get(v, 0) > 0]
    else:
        counts = keys.value_counts()
        order = sorted(counts.index, key=lambda v: (str(type(v)), v))
    codes = {v: i for i, v in enumerate(order)}
    rows = [{"key": key_of(v), "n": int(counts[v])} for v in order]
    out: dict = {"by": by, "rows": rows, "missing": missing, "values": {}}
    has = keys.notna().to_numpy()
    group = keys[has].map(codes).astype("int64").to_numpy()
    for col in columns or []:
        if col not in obs.columns:
            continue
        s = obs[col][has].astype(object)
        blank = s.isna() | s.map(lambda v: isinstance(v, str) and not v.strip())
        frame = pd.DataFrame({"g": group, "v": s.where(~blank, None), "m": blank.to_numpy()})
        nun = frame.groupby("g")["v"].nunique(dropna=True)
        miss = frame.groupby("g")["m"].sum()
        first = frame.dropna(subset=["v"]).groupby("g")["v"].first()
        vals = []
        for i in range(len(order)):
            k, m = int(nun.get(i, 0)), int(miss.get(i, 0))
            if k == 0:
                vals.append(None)
            elif k == 1 and m == 0:
                vals.append(_plain(first[i]))
            else:
                vals.append({"mixed": k, "missing": m})
        out["values"][str(col)] = vals
    return out


def suggest(adata, suggested: dict, registry=None) -> dict:
    """The Suggest link's line: ``{"genomes": [{"assembly", "annotation", "organism", "evidence"}], "organism": {"id",
    "label"} | None}`` from ``Session.dataset_info()``'s ``suggested`` (guess_genomes) and the evidence of each guess.
    ``registry``: sclab's registry (sclab_web.genomes.registry), handed to guess_genomes when it takes one."""
    try:
        from sclab.tools.annotate import guess_genomes

        guessed = guess_genomes(adata, registry=registry) if registry is not None and genomes_mod.accepts_registry(guess_genomes) else guess_genomes(adata)
    except Exception:  # noqa: BLE001 - a suggestion is optional
        guessed = []
    evidence = {(g.get("genome"), g.get("organism")): g.get("evidence") for g in guessed}
    by_org = {g.get("organism"): g.get("evidence") for g in guessed}
    genomes = [
        {**g, "evidence": evidence.get((g.get("assembly"), g.get("organism"))) or by_org.get(g.get("organism"))}
        for g in suggested.get("genome") or []
    ]
    oid = suggested.get("organism_ontology_term_id")
    organism = None
    if oid:
        # sclab suggests the ID only when the guesses agree on one organism: its name is the guesses' (one name), else
        # none (sclab's taxid table is private)
        names = {g.get("organism") for g in guessed if g.get("organism")}
        label = next(iter(names)) if len(names) == 1 else None
        organism = {"id": oid, "label": label, "evidence": by_org.get(label)}
    return {"genomes": genomes, "organism": organism}


def get(session, by: str | None = None, columns: list | None = None, registry: dict | None = None) -> dict:
    """``Session.dataset_info()`` and the editor's extras (module docstring). ``registry``: the Genomes page's document;
    sclab's registry of it goes to ``Session.dataset_info`` and ``guess_genomes`` where they take one."""
    adata = session.adata
    reg = genomes_mod.registry(registry)
    if reg is not None and genomes_mod.accepts_registry(session.dataset_info):
        out = dict(session.dataset_info(registry=reg))
    else:
        reg = None
        out = dict(session.dataset_info())
    out["suggest"] = suggest(adata, out.get("suggested") or {}, reg)
    out["row_columns"] = row_columns(adata)
    if by is not None and by not in out["row_columns"]:
        by = None
    by = by or auto_row(adata)
    out["by"] = by
    out["samples"] = samples(adata, by, columns) if by else None
    return out
