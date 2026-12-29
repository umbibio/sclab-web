"""PCA tools (docs/contracts/pca-tools.md): the numbers of the PCA view over ``sclab.tools.pca`` (top genes per PC,
association with obs columns, enrichment of each PC's top genes) and the PC subsets.

Three hidden steps write, so that History and the generated code have them: "PC subset" (``select_pcs``), "Delete PC
subset" (``drop_pc_subset``) and "PCA enrichment" (``pc_enrichment``). Everything else is computed on demand and writes
nothing."""

from __future__ import annotations

import json
import re
import weakref
from collections.abc import Mapping
from types import MethodType

SUBSET_STEP = "pc_subset"
SUBSET_TITLE = "PC subset"
DROP_STEP = "drop_pc_subset"
DROP_TITLE = "Delete PC subset"
ENRICH_STEP = "pc_enrichment"
ENRICH_TITLE = "PCA enrichment"
PCA_TITLE = "PCA"  # the History step of sclab's PCA
KEY = "pca"  # the result's key in results.list
ENRICH_KEY = "pc_enrichment"  # sclab's uns key; later runs are numbered
TOP_TERMS = 5  # per pole in the view
# the params of a History entry that name the representation a step read
_REP_PARAMS = ("use_rep", "order_rep")
# steps without "key_added" whose output is named after the input (Integration: obsm["<use_rep>_<flavor>"]), so that a
# run on another input leaves it there; Neighbors has no "key_added" either, but every run replaces the one graph
_INPUT_NAMED = ("Integration",)
# sclab's list names of pc_enrichment
_POLE = re.compile(r"^PC(\d+)([+-])$")

TOO_FEW = "Choose at least 2 PCs"
RUN_PCA = "Run PCA first"


def out_of_range(width: int) -> str:
    return f"Use numbers and ranges from 1 to {width}"


def _runs(pcs: list[int]) -> list[list[int]]:
    runs: list[list[int]] = []
    for pc in pcs:
        if runs and pc == runs[-1][1] + 1:
            runs[-1][1] = pc
        else:
            runs.append([pc, pc])
    return runs


def pcs_text(pcs) -> str:
    """"PC 3", "PCs 1–5, 7": sorted, runs joined by an en dash."""
    pcs = sorted({int(p) for p in pcs})
    text = ", ".join(str(a) if a == b else f"{a}–{b}" for a, b in _runs(pcs))
    return f"PC{'s' if len(pcs) > 1 else ''} {text}"


def subset_key(pcs: list[int]) -> str:
    """The key sclab's select_pcs writes for these PCs of X_pca (sorted, each once): "X_pca_pcs_1-5_7"."""
    return "X_pca_pcs_" + "_".join(str(a) if a == b else f"{a}-{b}" for a, b in _runs(pcs))


def pole_name(name: str) -> str | None:
    """"PC3-" -> "PC 3 −"; None for a list that is not a PC's pole."""
    m = _POLE.match(name)
    return None if m is None else f"PC {m[1]} {'+' if m[2] == '+' else '−'}"


# ---------------------------------------------------------------- reading the dataset


def width(adata) -> int:
    """The number of PCs (0 without ``obsm["X_pca"]``)."""
    if adata is None or "X_pca" not in adata.obsm:
        return 0
    x = adata.obsm["X_pca"]
    return int(x.shape[1]) if getattr(x, "ndim", 1) > 1 else 0


def has_loadings(adata) -> bool:
    k = width(adata)
    return bool(k) and "PCs" in adata.varm and getattr(adata.varm["PCs"], "ndim", 0) == 2 and adata.varm["PCs"].shape[1] >= k


def _record_pcs(pcs, k: int) -> list[int] | None:
    """A record's ``pcs`` as ints when it is a list (a file reads it back as an array) of PC numbers in 1..k, ascending
    and each once, as select_pcs writes them; else None."""
    import numpy as np

    if isinstance(pcs, np.ndarray) and pcs.ndim == 1 and pcs.dtype.kind in "iu":
        pcs = pcs.tolist()
    if not isinstance(pcs, (list, tuple)) or not pcs:
        return None
    if not all(isinstance(p, (int, np.integer)) and not isinstance(p, bool) and 1 <= p <= k for p in pcs):
        return None
    pcs = [int(p) for p in pcs]
    return pcs if all(a < b for a, b in zip(pcs, pcs[1:])) else None


def records(adata) -> dict[str, dict]:
    """The PC subsets of ``uns["pc_subsets"]``, as ``{key: {"pcs": [int], "source": "X_pca"}}``: the records of X_pca
    under the key select_pcs gives their PCs, with their matrix there. Any other record (a file may hold anything) is
    skipped, its obsm entry a plain embedding; never raises."""
    found = adata.uns.get("pc_subsets") if adata is not None else None
    if not isinstance(found, Mapping):
        return {}
    out = {}
    k = width(adata)
    for key, rec in found.items():
        try:
            source = rec.get("source")
            pcs = _record_pcs(rec.get("pcs"), k)
            if not isinstance(source, str) or source != "X_pca" or pcs is None:
                continue
            if key != subset_key(pcs) or key not in adata.obsm:
                continue
            shape = adata.obsm[key].shape
            if len(shape) != 2 or shape[1] != len(pcs):
                continue
        except Exception:  # whatever else a file holds
            continue
        out[str(key)] = {"pcs": pcs, "source": "X_pca"}
    return out


def is_stale(adata, key: str, rec: dict) -> bool:
    """The subset is not those columns of its source any more (PCA ran again)."""
    import numpy as np

    try:
        scores, sub = np.asarray(adata.obsm[rec["source"]]), np.asarray(adata.obsm[key])
        return not np.array_equal(sub, scores[:, [p - 1 for p in rec["pcs"]]], equal_nan=True)
    except Exception:  # no source, or not numbers
        return True


def used_by(history, key: str) -> list[str]:
    """The steps whose last run (per output name) read ``key``."""
    last: dict[tuple, dict] = {}
    for e in history or ():
        if not isinstance(e, dict) or e.get("status", "success") != "success":
            continue
        step, params = str(e.get("step")), e.get("params")
        if step in (SUBSET_TITLE, DROP_TITLE) or not isinstance(params, dict):
            continue
        slot = (step, str(params.get("key_added")), str(params.get("use_rep")) if step in _INPUT_NAMED else "")
        last.pop(slot, None)  # keeps History order of the last runs
        last[slot] = params
    return list(dict.fromkeys(slot[0] for slot, params in last.items()
                              if any(isinstance(v := params.get(p), str) and v == key for p in _REP_PARAMS)))


def subsets(adata, history=()) -> list[dict]:
    """The saved subsets as ``DatasetSummary.pc_subsets``."""
    return [{"key": key, "pcs": rec["pcs"], "stale": is_stale(adata, key, rec), "used_by": used_by(history, key)}
            for key, rec in records(adata).items()]


def graph_rep(adata) -> str | None:
    """The representation the neighbors graph was built from."""
    entry = adata.uns.get("neighbors") if adata is not None else None
    params = entry.get("params") if isinstance(entry, dict) else None
    rep = params.get("use_rep") if isinstance(params, dict) else None
    return None if rep is None else str(rep)


def _number(v, digits=6):
    v = float(v)
    return round(v, digits) if v == v and abs(v) != float("inf") else None


def _q(v):
    """A q value to 6 significant figures: rounding to decimals would make a small one 0."""
    v = float(v)
    return float(f"{v:.6g}") if v == v and abs(v) != float("inf") else None


def _top(adata, n: int, pcs=None) -> dict[int, dict[str, list]]:
    from sclab.tools.pca import pc_top_genes

    out: dict[int, dict[str, list]] = {}
    for r in pc_top_genes(adata, n=n, pcs=pcs).itertuples(index=False):
        poles = out.setdefault(int(r.pc), {"plus": [], "minus": []})
        poles["plus" if r.sign == "+" else "minus"].append([str(r.gene), _number(r.loading)])
    return out


def loadings(adata, pc: int, n: int = 20) -> dict:
    """PC ``pc``'s ``n`` genes per pole, ``[gene, loading]``, strongest first."""
    k = width(adata)
    if not has_loadings(adata):
        raise ValueError("No loadings in this dataset")
    if not 1 <= int(pc) <= k:
        raise ValueError(out_of_range(k))
    return _top(adata, max(1, int(n)), [int(pc)]).get(int(pc), {"plus": [], "minus": []})


_CACHE: tuple | None = None  # (a weak reference to the data, what it held, the view)


def _ratio(adata, k: int) -> list | None:
    """``uns["pca"]["variance_ratio"]`` of the first k PCs, None when it is missing or not a list of numbers."""
    import numpy as np

    try:
        ratio = np.asarray(adata.uns["pca"]["variance_ratio"], dtype=float)
    except Exception:
        return None
    return [_number(v) for v in ratio[:k]] if ratio.ndim == 1 and ratio.size else None


def view(adata, history=()) -> dict:
    """The PC list and the columns grid (protocol.ts PcaSummary), kept until the data changes."""
    global _CACHE
    k = width(adata)
    if not k:
        raise LookupError(RUN_PCA)
    key = (id(adata.obsm["X_pca"]), len(history or ()), tuple(map(str, adata.obs.columns)), adata.n_obs)
    if _CACHE is not None and _CACHE[0]() is adata and _CACHE[1] == key:
        return _CACHE[2]
    from sclab.tools.pca import pc_obs_association

    table = pc_obs_association(adata)
    # numbers: Pearson's r; categories: R² (both over the PCs 1..k)
    table = table[table["stat"] != "spearman"]
    columns = [{"key": str(name), "kind": str(rows["kind"].iloc[0]),
                "values": [_number(v, 4) for v in rows.sort_values("pc")["value"]]}
               for name, rows in table.groupby("key", sort=False)]
    used = {c["key"] for c in columns}
    out = {
        "n": k,
        "ratio": _ratio(adata, k),
        "loadings": has_loadings(adata),
        "columns": columns,
        "left_out": [str(c) for c in adata.obs.columns if str(c) not in used],
    }
    _CACHE = (weakref.ref(adata), key, out)
    return out


def result_info(adata, history=()) -> dict | None:
    """The PCA result's record for results.list (protocol.ts ResultInfo), None without ``obsm["X_pca"]``."""
    k = width(adata)
    if not k:
        return None
    hid, entry = _last_pca(history)
    params = entry.get("params")
    params = {p: v for p, v in params.items() if p != "versions"} if isinstance(params, dict) else {}
    return {
        "key": KEY,
        "kind": "pca",
        "name": f"PCA · {k} components",
        "params": params,
        "history_id": hid,
        "time": entry.get("time"),
        "groups": [],
        "skipped": [],
        "identities": [],
        "n_rows": k,
        "columns": [],
    }


def _last_pca(history) -> tuple[int | None, dict]:
    for i in range(len(history or ()) - 1, -1, -1):
        e = history[i]
        if isinstance(e, dict) and e.get("step") == PCA_TITLE and e.get("status", "success") == "success":
            return i, e
    return None, {}


# ---------------------------------------------------------------- the steps' panels


def adapt_panel(adata, state: dict, sent: dict | None) -> None:
    """With subsets saved, "Use representation" lists "PCA · all 30" first, then each subset, then the other data. A
    subset's "Use dims" is hidden (all its components are used); the value the app sent is kept, for another choice."""
    found = records(adata)
    if not found:
        return
    params = state.get("params") or {}
    rep = params.get("use_rep")
    if not isinstance(rep, dict):
        return
    if options := rep.get("options"):
        label = {"X_pca": f"PCA · all {width(adata)}"}
        for k, r in found.items():
            label[k] = f"PCA · {pcs_text(r['pcs'])}" + (" · older PCA" if is_stale(adata, k, r) else "")
        first = [[label[v], v] for v in label if any(v == o[1] for o in options)]
        rep["options"] = first + [o for o in options if o[1] not in label]
    if isinstance(chosen := rep.get("value"), str) and chosen in found and isinstance(dims := params.get("dims"), dict):
        dims["visible"] = False
        dims.pop("max", None)  # not checked against the subset's width (the step queue)
        if sent and "dims" in sent:
            dims["value"] = sent["dims"]


# ---------------------------------------------------------------- enrichment


def _enrichment_of(adata, e: dict, pc: int) -> dict | None:
    """History entry ``e``'s poles of PC ``pc``, None when it isn't a PCA enrichment that tested it."""
    import pandas as pd

    if e.get("step") != ENRICH_TITLE or e.get("status", "success") != "success":
        return None
    params = e["params"]
    key = params["key_added"]
    entry = adata.uns.get(key)
    if not isinstance(entry, dict) or "table" not in entry:
        return None
    lists = params.get("pcs")
    if lists is not None and pc not in [int(p) for p in lists]:
        return None
    table = pd.DataFrame(entry["table"])
    names = table["list"].astype(str)
    poles = []
    for sign in ("+", "-"):
        listed = names == f"PC{pc}{sign}"
        # sclab leaves a list without a gene to test out of the table; an empty table says nothing: the loadings do
        tested = bool(listed.any()) if len(table) else bool(loadings(adata, pc, 1)["plus" if sign == "+" else "minus"])
        rows = table[listed & table["significant"].astype(bool)]
        rows = rows.sort_values("q_global", kind="stable")
        poles.append({
            "sign": sign,
            "tested": tested,
            "n": int(len(rows)),
            "terms": [{"set_id": str(r.set_id), "set_name": str(r.set_name), "q": _q(r.q_global),
                       "genes": [g for g in str(r.genes).split(";") if g]}
                      for r in rows.head(TOP_TERMS).itertuples(index=False)],
        })
    return {"key": str(key), "poles": poles}


def enrichment(adata, history, pc: int) -> dict | None:
    """The newest PCA enrichment that tested PC ``pc``, run since the last PCA: per pole its significant terms (the
    lowest q_global first, TOP_TERMS of them) and their number; None without one. An entry or table that can't be read
    is skipped."""
    pca_at = _last_pca(history)[0]
    for i in range(len(history or ()) - 1, -1 if pca_at is None else pca_at, -1):
        try:
            found = _enrichment_of(adata, history[i], int(pc))
        except Exception:
            continue
        if found is not None:
            return {**found, "history_id": i}
    return None


def significant(adata, key: str) -> int:
    entry = adata.uns.get(key)
    return int(entry["table"]["significant"].astype(bool).sum())


# ---------------------------------------------------------------- the steps


def _step_classes():
    """The step classes (built lazily: sclab is imported on first use)."""
    from sclab.dataset.processor import schema
    from sclab.dataset.processor.codegen import ADATA, call
    from sclab.dataset.processor.step import Step

    def check_pcs(adata, pcs) -> str | None:
        k = width(adata)
        if not k:
            return RUN_PCA
        if not isinstance(pcs, (list, tuple)) or not all(isinstance(p, int) and 1 <= p <= k for p in pcs):
            return out_of_range(k)
        if len(set(pcs)) != len(pcs):
            return out_of_range(k)
        return TOO_FEW if len(pcs) < 2 else None

    class PCSubset(Step):
        """A chosen set of PCs stored as its own representation (sclab.tools.pca.select_pcs)."""

        name = SUBSET_STEP
        description = SUBSET_TITLE
        short_label = SUBSET_TITLE
        category = "Analysis"
        hidden = True
        params = [schema.Data("pcs", "PCs"), schema.Data("of", "PCs in PCA"), schema.Data("key_added", "Key")]

        def validate(self, params):
            return check_pcs(self.parent.dataset.adata, params.get("pcs"))

        def tool(self, params):
            return "Python · sclab.tools.pca.select_pcs"

        def resolved_params(self, params):
            resolved = super().resolved_params(params)
            resolved["pcs"] = sorted({int(p) for p in resolved["pcs"]})
            resolved["of"] = width(self.parent.dataset.adata)
            resolved["key_added"] = subset_key(resolved["pcs"])
            return resolved

        def function(self, pcs=None, of=None, key_added=None):
            from sclab.tools.pca import select_pcs

            select_pcs(self.parent.dataset.adata, pcs)

        def to_code(self, params):
            return call("sclab.tools.pca.select_pcs", ADATA, params["pcs"])

        @staticmethod
        def inputs(params, adata):
            return [{"location": {"obsm": "X_pca"}}]

        @staticmethod
        def outputs(params, adata):
            return []

    class DropPCSubset(Step):
        """Remove a saved subset (sclab.tools.pca.drop_pc_subset)."""

        name = DROP_STEP
        description = DROP_TITLE
        short_label = DROP_TITLE
        category = "Analysis"
        hidden = True
        params = [schema.Data("key", "Key"), schema.Data("pcs", "PCs")]

        def validate(self, params):
            adata = self.parent.dataset.adata
            if not isinstance(key := params.get("key"), str) or key not in records(adata):
                return "No PC subset of that name"
            used = used_by(self.parent.step_history, params["key"])
            return f"Used by {', '.join(used)}" if used else None

        def tool(self, params):
            return "Python · sclab.tools.pca.drop_pc_subset"

        def resolved_params(self, params):
            resolved = super().resolved_params(params)
            resolved["pcs"] = records(self.parent.dataset.adata)[resolved["key"]]["pcs"]
            return resolved

        def function(self, key=None, pcs=None):
            from sclab.tools.pca import drop_pc_subset

            drop_pc_subset(self.parent.dataset.adata, key)

        def to_code(self, params):
            return call("sclab.tools.pca.drop_pc_subset", ADATA, params["key"])

        @staticmethod
        def inputs(params, adata):
            return []

        @staticmethod
        def outputs(params, adata):
            return []

    class PCAEnrichment(Step):
        """Over-representation of gene sets among each PC's top genes (sclab.tools.pca.pc_enrichment)."""

        name = ENRICH_STEP
        description = ENRICH_TITLE
        short_label = ENRICH_TITLE
        category = "Analysis"
        hidden = True
        background = True
        params = [
            schema.Data("collections", "Gene-set collections"),
            schema.Data("pcs", "PCs"),
            schema.Int("n", "Top genes", 100, min=1),
            schema.Float("alpha", "Significance (q) below", 0.05, min=0.0),
            schema.Data("key_added", "Key"),
        ]

        def validate(self, params):
            from sclab import gene_sets

            adata = self.parent.dataset.adata
            if not width(adata):
                return RUN_PCA
            if not has_loadings(adata):
                return "No loadings in this dataset · run PCA"
            collections = params.get("collections")
            if not collections:
                return "Choose the gene-set collections to test"
            try:
                for c in collections:
                    gene_sets.validate(c)
            except ValueError as e:
                return str(e)
            pcs = params.get("pcs")
            k = width(adata)
            if pcs is not None and not (pcs and all(isinstance(p, int) and 1 <= p <= k for p in pcs)):
                return out_of_range(k)
            return None

        def tool(self, params):
            return "Python · sclab.tools.pca.pc_enrichment"

        def resolved_params(self, params):
            uns = self.parent.dataset.adata.uns
            key, i = params.get("key_added") or ENRICH_KEY, 1  # a replay keeps its key
            while key in uns:
                i += 1
                key = f"{ENRICH_KEY}_{i}"
            params["key_added"] = key  # in place: function() gets it too
            resolved = super().resolved_params(params)
            resolved["collections"] = list(resolved["collections"])
            resolved["pcs"] = None if resolved.get("pcs") is None else sorted(set(resolved["pcs"]))
            return resolved

        def function(self, collections=None, pcs=None, n=100, alpha=0.05, key_added=None):
            from sclab.tools.pca import pc_enrichment

            yield from self.compute(pc_enrichment, list(collections), n=n, pcs=pcs, alpha=alpha, key_added=key_added)

        def to_code(self, params):
            kwargs = {k: params[k] for k in ("n", "pcs", "alpha", "key_added")}
            return call("sclab.tools.pca.pc_enrichment", ADATA, params["collections"], **kwargs)

        @staticmethod
        def inputs(params, adata):
            return [{"location": {"varm": ["PCs"]}}]

        @staticmethod
        def outputs(params, adata):
            key = params.get("key_added")
            if not key:
                return []
            return [{"kind": "table", "location": {"uns": key, "table": "table"}, "title": ENRICH_TITLE}]

    return [PCSubset, DropPCSubset, PCAEnrichment]


_CLASSES: list | None = None


def step_classes() -> list:
    global _CLASSES
    if _CLASSES is None:
        _CLASSES = _step_classes()
    return _CLASSES


def add_steps(session) -> None:
    """The PCA tools' hidden steps in a Session, and Neighbors and Guided Pseudotime reading all of a subset's
    columns."""
    missing = [c for c in step_classes() if c.description not in session.processor.steps]
    if missing:
        session.processor.add_steps({"Analysis": missing})
    _neighbors_all_dims(session.processor.steps.get("Neighbors"))
    _pseudotime_all_dims(session.processor.steps.get("Guided Pseudotime"))


# sclab's defaults would cut a subset: Neighbors always passes its "Use dims" (1-10), pseudotime takes the first 10
# columns. Both are widened on the Session's own step objects, so runs, History, Code and replay agree.

PSEUDOTIME_DIMS = 10  # sclab.tools.cellflow.pseudotime's n_dims


def _subset_width(step, rep) -> int | None:
    """The columns of subset ``rep``, else None."""
    rec = records(step.parent.dataset.adata).get(rep) if isinstance(rep, str) else None
    return len(rec["pcs"]) if rec else None


def _neighbors_all_dims(step) -> None:
    if step is None or not hasattr(step, "resolved_params"):  # unavailable here
        return
    resolved_params = step.resolved_params

    def with_all_dims(params):
        if k := _subset_width(step, params.get("use_rep")):
            params["dims"] = (1, k)  # in place: function() gets it too
        return resolved_params(params)

    step.resolved_params = with_all_dims  # an instance attribute: called without self


def _pseudotime_all_dims(step) -> None:
    if step is None or not hasattr(step, "_fit_stage"):
        return
    resolved_params, to_code, fit_stage = step.resolved_params, step.to_code, step._fit_stage

    def wide(rep) -> int | None:
        k = _subset_width(step, rep)
        return k if k and k > PSEUDOTIME_DIMS else None

    def resolved(params):
        out = resolved_params(params)
        if k := wide(out.get("use_rep")):
            out["n_dims"] = k
        else:
            out.pop("n_dims", None)
        return out

    def code(self, params):
        text = to_code(params)
        if not (k := params.get("n_dims")):
            return text
        rep = re.escape(f"use_rep={json.dumps(params['use_rep'])},")
        return re.sub(rf"(\n[ \t]*|)({rep})", lambda m: f"{m[1]}{m[2]}{m[1] or ' '}n_dims={int(k)},", text, count=1)

    def fit(adata, fit_args, key_added, cells):
        if k := wide(fit_args["use_rep"]):
            fit_args = {**fit_args, "n_dims": k}
        return fit_stage(adata, fit_args, key_added, cells)

    # to_code stays a method: sclab's code generation reads its __func__
    step.resolved_params, step.to_code, step._fit_stage = resolved, MethodType(code, step), fit
