"""The "Match on" param (``gene_key``, sclab dev121) of the steps that look genes up: Gene Set Scores, Enrichment,
scType and the app's PCA enrichment. For the panel: the genes a run lists and how many of them each column matches;
the zero-match message; and which steps hold a value (the user's, or a replayed entry's) rather than following sclab's
default ("Auto" in the app). And Gene Set Scores' "Score each genome": a genome with zero matches is skipped, though
sclab writes its columns as zeros. docs/contracts/enrichment.md, "Match on" and "A genome with zero matches"."""

from __future__ import annotations

import functools
import json
import re

from . import genomes

KEY = "gene_key"
STEPS = ("gene_set_scores", "enrichment", "sctype", "pc_enrichment")
_SCTYPE_COLUMNS = ("tissue", "gene_col", "celltype_col", "weight_col")
_SCORES_STEP = "Gene Set Scores"  # its description: the Session's steps are keyed by it
NO_GENOME_GENES = "0 genes found in any genome · check the gene IDs or the reference"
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


def none_found(total: int, key, *, match_case=False, case_found=None, only_column=False) -> str:
    """A run that finds none of its ``total`` genes. The advice, in order: "Match case" on (``case_found``: what it
    would find with it off), none with no other column to choose (``only_column``), else another column."""
    message = f"0 of {total:,} genes found{matched_on(key)}"
    if match_case:
        return message + " · try Match case off" + (f" · {case_found:,} found with Match case off" if case_found else "")
    return message if only_column else message + " · try another Match on column"


def no_match(adata, step: str, values: dict, total: int, key, n_columns: int) -> str:
    """none_found for a panel's or a run's ``values`` (``n_columns``: the columns "Match on" offers)."""
    case_on = step == "sctype" and bool(values.get("match_case"))
    found = counts(adata, step, {**values, "match_case": False}, [key])[1].get(key) if case_on else None
    return none_found(total, key, match_case=case_on, case_found=found, only_column=n_columns <= 1)


# ---------------------------------------------------------------- Score each genome


def _gene_table(table):
    """A component's gene table: as sent, or read from the source a History entry records it by."""
    if isinstance(table, dict) and set(table) == {"source", "n", "sha"}:
        from sclab.genomes import read_gene_source

        return read_gene_source(table["source"])
    return table


def genome_skips(adata, values: dict, key) -> dict | None:
    """Gene Set Scores with "Score each genome" (a ``reference``): ``{"skipped", "blocked", "listed"}``.

    A genome's sets are skipped when none of their genes is found (on ``key``), its own "%" column when the data has
    none of its genes (by gene table, else ID patterns) and its sets find none either. ``skipped``: per such genome
    ``{"genome", "total" (its sets' genes, else its table's size, else None), "sets" (the ids dropped), "column"}``;
    ``blocked``: nothing matches in any genome (nor extra sequence, nor set of none); ``listed``: the sets' genes.
    None without a reference, or one sclab refuses (the run says why)."""
    if values.get("reference") is None:
        return None
    from sclab import gene_sets
    from sclab.genomes import assign_summary

    try:
        tables = {g: _gene_table(t) for g, t in (values.get("gene_tables") or {}).items()}
        rows = assign_summary(adata.var_names, values["reference"], values.get("registry"), gene_tables=tables or None)
    except (ImportError, OSError, ValueError, KeyError, TypeError):
        return None
    sets = [s for s in values.get("sets") or () if isinstance(s, dict)]
    names = list(adata.var_names)
    ids = None if key is None or key not in adata.var.columns else genomes.match_ids(adata, key)

    def found(genes: list) -> int:
        return len(genes) - len(set(gene_sets.match(genes, names, ids=ids)["unmatched"])) if genes else 0

    components = {r["component"] for r in rows if r["kind"] == "genome"}
    matched = found(_distinct(_set_genes([s for s in sets if s.get("component") not in components]))) > 0
    skipped = []
    for r in rows:
        if r["kind"] == "extra":
            matched = matched or r["n_genes"] > 0
        if r["kind"] != "genome":
            continue
        mine = [s for s in sets if s.get("component") == r["component"]]
        genes = _distinct(_set_genes(mine))
        n = found(genes)
        dropped = [s.get("id") for s in mine] if genes and not n else []
        column = not r["n_genes"] and not n
        matched = matched or bool(n or r["n_genes"])
        if dropped or column:
            skipped.append({"genome": r["component"], "total": len(genes) or r.get("n_table"), "sets": dropped,
                            "column": column})
    return {"skipped": skipped, "blocked": not matched, "listed": len(_distinct(_set_genes(sets)))}


def _score_map(adata) -> dict:
    """sclab's ``{column: id}`` of the score columns written."""
    try:
        return json.loads((adata.uns.get("sclab") or {}).get("gene_set_scores") or "{}")
    except (AttributeError, TypeError, ValueError):
        return {}


def add_steps(session) -> None:
    """Gene Set Scores notes, as it runs, the columns of a genome with zero matches; ``drop_skipped`` takes them out
    once the run, or the whole replay, is over (so a later step of a replay that reads one still finds it). The entry
    keeps sclab's params and columns, so it replays on other data as it is."""
    step = session.processor.steps.get(_SCORES_STEP)
    if step is None or getattr(step, "_web_skips", False) or not hasattr(step, "function"):
        return
    function = step.function

    @functools.wraps(function)
    def noting(**params):
        obs = session.dataset.adata.obs
        before = {c: obs[c].copy() for c in obs.columns if str(c).startswith("pct_counts_")}
        result = function(**params)
        _note_skipped(session, params, before)
        return result

    step.function = noting  # an instance attribute, as pcs widens Neighbors: runs and replay alike
    step._web_skips = True


def _pending(session) -> dict:
    pending = getattr(session, "_web_skipped_scores", None)
    if pending is None:
        pending = session._web_skipped_scores = {}
    return pending


def _note_skipped(session, params: dict, before: dict) -> None:
    adata = session.dataset.adata
    skips = genome_skips(adata, params, params.get(KEY))
    dropped = {i for s in skips["skipped"] for i in (*s["sets"], *([s["genome"]] if s["column"] else []))} \
        if skips else set()
    written = {s.get("id") for s in params.get("sets") or ()} | ({s["genome"] for s in skips["skipped"]} if skips else set())
    pending = _pending(session)
    for column, i in _score_map(adata).items():
        if i in dropped:
            pending.setdefault(column, before.get(column))  # as it was before this run (or replay)
        elif i in written:
            pending.pop(column, None)


def forget_skipped(session) -> None:
    _pending(session).clear()


def drop_skipped(session) -> set:
    """Takes the noted columns out of obs and sclab's map (one an earlier run wrote gets its values back). Returns
    their names."""
    pending = _pending(session)
    if not pending:
        return set()
    adata = session.dataset.adata
    scores = _score_map(adata)
    for column, old in pending.items():
        if column not in adata.obs:
            continue
        if old is None:
            del adata.obs[column]
            scores.pop(column, None)
        else:
            adata.obs[column] = old
    adata.uns["sclab"] = {**adata.uns.get("sclab", {}), "gene_set_scores": json.dumps(scores)}
    names = set(pending)
    pending.clear()
    return names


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
