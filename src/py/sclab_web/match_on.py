"""The "Match on" param (``gene_key``, sclab dev121) of the steps that look genes up: Gene Set Scores, Enrichment,
scType and the app's PCA enrichment. For the panel: the genes a run lists and how many of them each column matches;
the zero-match message; and which steps hold a value (the user's, or a replayed entry's) rather than following sclab's
default ("Auto" in the app). docs/contracts/enrichment.md, "Match on"."""

from __future__ import annotations

import re

from . import genomes

KEY = "gene_key"
STEPS = ("gene_set_scores", "enrichment", "sctype", "pc_enrichment")
_SCTYPE_COLUMNS = ("tissue", "gene_col", "celltype_col", "weight_col")
# as sclab strips versions before it matches (GENCODE: ENSG….15_PAR_Y)
_VERSION = re.compile(r"\.\d+(_PAR_Y)?$")


# ---------------------------------------------------------------- the genes listed


def _set_genes(sets) -> list:
    return [g for s in sets or () if isinstance(s, dict) for g in s.get("genes") or ()]


def collection_genes(collections) -> list:
    """The genes of a ``collections`` value's sets, pooled."""
    return [g for c in collections or () if isinstance(c, dict) for g in _set_genes(c.get("sets"))]


def _names(v) -> bool:
    return isinstance(v, (list, tuple)) and bool(v) and all(isinstance(g, str) for g in v)


def listed(step: str, values: dict) -> list:
    """The genes a run of ``step`` with ``values`` (the panel's visible ones) lists, pooled."""
    if step == "sctype":
        return _marker_genes(values)
    if step == "gene_set_scores":
        return _set_genes(values.get("sets"))
    genes = collection_genes(values.get("collections"))
    if step == "enrichment" and isinstance(lists := values.get("gene_lists"), dict):
        genes += [g for v in lists.values() if _names(v) for g in v]
        if _names(background := values.get("background")):
            genes += background
    return genes


def _marker_genes(values: dict) -> list:
    """The markers file's genes; none until it is read and its columns or tissue decided."""
    from sclab.tools.labeling import sctype

    if not (path := values.get("markers_path")):
        return []
    try:
        markers = sctype.read_markers(path, values.get("markers_format") or "auto",
                                      **{k: values.get(k) for k in _SCTYPE_COLUMNS})
    except (ImportError, OSError, ValueError, TypeError):
        return []
    return markers["names"].tolist()


def _distinct(genes) -> list:
    return list(dict.fromkeys(_VERSION.sub(r"\1", str(g)) for g in genes))


def _column(adata, key) -> bool:
    return key is None or key in adata.var.columns


def counts(adata, step: str, values: dict, keys: list) -> tuple[int, dict]:
    """``(total, {key: matched})``: the distinct genes a run lists and, per ``var`` column of ``keys`` (None: the
    var_names), how many of them it matches. ``(0, {})`` when nothing is listed."""
    keys = [k for k in keys if _column(adata, k)]
    if step == "sctype":
        return _marker_counts(adata, values, keys)
    from sclab import gene_sets

    genes = _distinct(listed(step, values))
    if not genes:
        return 0, {}
    names = list(adata.var_names)
    out = {}
    for k in keys:
        ids = None if k is None else genomes.match_ids(adata, k)
        out[k] = len(genes) - len(set(gene_sets.match(genes, names, ids=ids)["unmatched"]))
    return len(genes), out


def _marker_counts(adata, values: dict, keys: list) -> tuple[int, dict]:
    """scType's, with sclab's case rule (``match_case``); nothing until the file is read and its columns decided."""
    from sclab.tools.labeling import sctype

    path = values.get("markers_path")
    if not path:
        return 0, {}
    kw = {k: values.get(k) for k in _SCTYPE_COLUMNS}
    total, out = 0, {}
    try:
        for k in keys:
            info = sctype.describe_markers(path, values.get("markers_format") or "auto", var_names=adata.var_names,
                                           match_case=bool(values.get("match_case")),
                                           ids=None if k is None else genomes.match_ids(adata, k), **kw)
            if info.get("n_genes") is None or info.get("n_found") is None:
                return 0, {}
            total, out[k] = info["n_genes"], info["n_found"]
    except (ImportError, OSError, ValueError, TypeError):
        return 0, {}
    return total, out


def auto(session, step: str, slot, adata, values: dict, value):
    """The column "Auto" resolves to. While the step follows sclab's default, the panel's ``value``; while it holds
    one, what that was for the same genes, else sclab's ``match_key`` of them."""
    cache = getattr(session, "_web_match_auto", None)
    if cache is None:
        cache = session._web_match_auto = {}
    key, genes = _slot_key(session, step, slot), listed(step, values)
    signature = (hash(tuple(map(str, genes))), bool(values.get("match_case")), tuple(map(str, adata.var.columns)))
    if not is_held(session, step, slot):
        cache[key] = (signature, value)
        return value
    if (seen := cache.get(key)) and seen[0] == signature:
        return seen[1]
    return genomes.match_key(adata, genes)


# ---------------------------------------------------------------- messages


def matched_on(key) -> str:
    """The tail of a match line: nothing for the var_names."""
    return f" · matched on {key}" if key else ""


def none_found(total: int, key) -> str:
    return f"0 of {total:,} genes found{matched_on(key)} · try another Match on column"


# ---------------------------------------------------------------- held values


def _held(session) -> set:
    held = getattr(session, "_web_match_held", None)
    if held is None:
        held = session._web_match_held = set()
    return held


def _slot_key(session, step: str, slot):
    """A step's first slot holds the step's own values (History names the further ones only)."""
    wf = getattr(session, "workflow", None)
    if slot and wf is not None:
        first = next((i for i, s in zip(wf.ids(), wf.steps) if s.step == step), None)
        if slot == first:
            slot = None
    return step, slot or None


def hold(session, step: str, slot) -> None:
    _held(session).add(_slot_key(session, step, slot))


def forget(session, step: str, slot) -> None:
    _held(session).discard(_slot_key(session, step, slot))


def is_held(session, step: str, slot) -> bool:
    return _slot_key(session, step, slot) in _held(session)


def hold_recorded(session, step: str, slot, params: dict) -> None:
    """After a replayed entry: the step's panel holds the column recorded (None, the var_names, for an entry from
    before ``gene_key``)."""
    session.panel_state(step, {KEY: (params or {}).get(KEY)}, **({"slot": slot} if slot else {}))
    hold(session, step, slot)
