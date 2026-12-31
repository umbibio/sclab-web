"""The "Match on" param (``gene_key``, sclab dev121) of the steps that look genes up: Gene Set Scores, Enrichment,
scType and the app's PCA enrichment. For the panel: the genes a run lists and how many of them each column matches;
the zero-match message; and which steps hold a value (the user's, or a replayed entry's) rather than following sclab's
default ("Auto" in the app). And Gene Set Scores' "Score each genome": what a run will skip as empty (sclab does the
skipping, dev126). docs/contracts/enrichment.md, "Match on" and "Empty genome columns"."""

from __future__ import annotations

import re

from . import genomes

KEY = "gene_key"
STEPS = ("gene_set_scores", "enrichment", "sctype", "pc_enrichment")
_SCTYPE_COLUMNS = ("tissue", "gene_col", "celltype_col", "weight_col")
NO_GENOME_GENES = "No genes found in any genome · check the gene IDs or the reference"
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
        return message + (f" · {case_found:,} found with Match case off" if case_found else " · try Match case off")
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
    """What a run of Gene Set Scores with "Score each genome" (a ``reference``) will skip, by sclab's rules (dev126):
    ``{"skipped", "blocked", "listed"}``. A genome's set is skipped when none of the genes it matches (on ``key``) is in
    that genome, or, with no gene assigned to the genome, when it matches none; the genome's "%" column when no gene is
    assigned to it. Extras are written.

    ``skipped``: a genome none of whose columns would be its sets' (else, without sets, its "%"): ``{"genome", "total"
    (those sets' genes, else its gene table's size, else None), "sets" (their ids), "column" (its "%" too)}``; else an
    entry with ``"partial": True`` per skipped set, and one with no sets for a skipped "%". ``blocked``: nothing matches
    in any genome (nor extra sequence, nor set of none); ``listed``: the sets' genes; ``no_tables``: no gene table was
    given and no gene is assigned to any genome, so none can get a "%" column. None without a reference, or one sclab
    refuses (the run says why)."""
    if values.get("reference") is None:
        return None
    from sclab import gene_sets
    from sclab.genomes import assign_summary

    try:
        tables = {g: _gene_table(t) for g, t in (values.get("gene_tables") or {}).items()}
        args = (values["reference"], values.get("registry"))
        rows = assign_summary(adata.var_names, *args, gene_tables=tables or None)
        sets = [s for s in values.get("sets") or () if isinstance(s, dict)]
        names = list(adata.var_names)
        ids = None if key is None or key not in adata.var.columns else genomes.match_ids(adata, key)
        matched = [gene_sets.match(s["genes"], names, ids=ids)["matched"] if s.get("genes") else [] for s in sets]

        def in_genome(found: list, genome: str) -> bool:
            return bool(found) and any(r["component"] == genome and r["n_genes"]
                                       for r in assign_summary(found, *args, gene_tables=tables or None))

        skipped = []
        for r in rows:
            if r["kind"] != "genome":
                continue
            genome, assigned = r["component"], bool(r["n_genes"])
            mine = [(s, m) for s, m in zip(sets, matched) if s.get("component") == genome]
            empty = [s for s, m in mine if not (in_genome(m, genome) if assigned else m)]
            column = not assigned
            if len(empty) == len(mine) and (mine or column):
                genes = _distinct(_set_genes(empty))
                skipped.append({"genome": genome, "total": len(genes) or r.get("n_table"),
                                "sets": [s.get("id") for s in empty], "column": column})
                continue
            skipped += [{"genome": genome, "total": len(_distinct(_set_genes([s]))), "sets": [s.get("id")],
                         "column": False, "partial": True} for s in empty]
            if column:
                skipped.append({"genome": genome, "total": None, "sets": [], "column": True, "partial": True})
    except (ImportError, OSError, ValueError, KeyError, TypeError):
        return None
    found = any(matched) or any(r["n_genes"] for r in rows if r["kind"] in ("genome", "extra"))
    assigned = [r["n_genes"] for r in rows if r["kind"] == "genome"]
    return {"skipped": skipped, "blocked": not found, "listed": len(_distinct(_set_genes(sets))),
            "no_tables": not tables and bool(assigned) and not any(assigned)}


def skip_counts(params: dict) -> tuple[int, int]:
    """``(genomes, sets)`` a Gene Set Scores entry skipped (its ``skipped``, sclab dev126): the genomes none of whose
    sets got a column (without sets: whose "%" didn't), and the sets skipped of the other genomes."""
    gone: dict = {}
    for s in params.get("skipped") or ():
        gone.setdefault(s.get("genome"), set()).add(s.get("set"))
    genomes_ = sets = 0
    for genome, ids in gone.items():
        mine = {s.get("id") for s in params.get("sets") or () if isinstance(s, dict) and s.get("component") == genome}
        if mine <= ids if mine else None in ids:
            genomes_ += 1
        else:
            sets += len(ids - {None})
    return genomes_, sets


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
