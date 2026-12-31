"""The Genomes page's Python side (docs/contracts/genomes.md), over sclab's ``sclab.genomes`` (registry format v2 with
its ``references`` section, sclab 0.5.0.dev92+) and ``sclab.gene_sets``.

- :func:`presets`: sclab's built-in entries (``presets().to_dict()``).
- :func:`load`: the user's entries merged over the built-ins (``load``), entries sclab refuses left out and listed.
- :func:`registry`: the same as sclab's ``Registry``, for the ``registry=`` keyword of ``guess_genomes``,
  ``dataset_info.check`` and ``Session.dataset_info``.
- :func:`check`: one entry's problems as sclab sees them (the form's errors).
- :func:`count`: how many of the open dataset's genes ID patterns match (``count_matches``).
- :func:`sniff`: the taxon, build and ID prefix of an annotation's head (``sniff_annotation``).
- :func:`guess`: ``guess_genomes`` with the user's registry, of the open dataset or of a file's gene ids and header.
- :func:`summary`: ``assign_summary`` of the open dataset's genes for one of the user's references.
- :func:`gene_ids`: ``gtf_gene_ids`` of a construct's GTF / GFF3 (an extra's genes).
- :func:`table_sources`: Gene Set Scores' ``gene_table_sources`` that read back to the tables sent (sclab dev97+ records
  each gene table by reference, ``{source, n, sha}``; dev98+ checks a source at record time and raises on a mismatch;
  the app checks first with sclab's own ``source_holds``, dev99).
- Gene sets (``sclab.gene_sets``; the app stores them, in sclab's JSON): :func:`set_errors` (``validate``),
  :func:`parse_list` (``parse_gene_list``), :func:`match_list` (``match``), :func:`go_sets` (``read_obo`` +
  ``read_gaf`` + ``go_collections``: a GAF's GO collections BP, MF, CC).
- Storage (kernel only, :func:`saved` / :func:`save`; installed by :func:`install`): the user's entries in the sidecar
  ``<root>/.sclab/genomes.json``::

      {"version": 2, "organisms": [...], "strains": [...], "genomes": [...], "annotations": [...],
       "references": [...], "deleted": {"<id>": <ms>}}

  A version 1 document (a file of an earlier version) is read as version 2 (:func:`migrate`).

  Every entry is a dict with a string ``id`` and a numeric ``modified`` (ms since the epoch; app-only: stripped before
  sclab sees an entry). ``save`` merges the app's document into the file per entry id: the newer ``modified`` wins (a
  tie: the incoming one); ``deleted`` holds tombstones (the time of the delete): an entry not newer than its tombstone
  is dropped, a newer one drops the tombstone.
"""

from __future__ import annotations

import io
import json
import os
import re
import shutil
import tempfile
import warnings
from typing import Any, Callable

SIDECAR = ".sclab/genomes.json"
SECTIONS = ("organisms", "strains", "genomes", "annotations", "references")
VERSION = 2
# genome keys format v1 did not have, and sclab's taxon ids of built-in organisms in 0.5.0.dev85-dev88
_V2_GENOME_KEYS = ("strain", "accession", "refseq_accession")
_V1_TAXON_IDS = {"builtin:plasmodium-falciparum": "36329"}


def _g():
    from sclab import genomes

    return genomes


def features() -> dict:
    """``{"available"}``: whether ``sclab.genomes`` imports (an older sclab on a server: the app's JS fallbacks)."""
    try:
        _g()
        return {"available": True}
    except Exception:  # noqa: BLE001 - an sclab before dev85
        return {"available": False}


def migrate(lists: dict) -> dict:
    """A v1 document's ``{section: [entry, ...]}`` (entries are dicts) in format v2, the entries' ``modified`` kept (as
    the app's ``readDoc`` and sclab's ``load``, which would drop it): an organism with a ``strain`` becomes a strain
    (same id) of the organism of its name (else a new ``<id>-species`` one); a genome on such a strain refers to its
    organism and the strain; a built-in organism or genome stored as is becomes the current built-in."""
    base = _g().presets().to_dict()
    organisms, strains, genomes = [], list(lists.get("strains") or []), []
    species: dict = {}  # name: organism id; the document's first, then the built-ins'
    for o in [*(lists.get("organisms") or []), *base["organisms"]]:
        if not o.get("strain"):
            species.setdefault(o.get("name"), o.get("id"))
    moved = {s["id"]: s for s in base["strains"]}
    builtin = {o["id"]: o for o in base["organisms"]}
    preset = {g["id"]: g for g in base["genomes"]}
    keys = ("id", "name", "organism", "aliases", "build_regex", "id_patterns", "organism_level", "source")

    def stored(entry, names, was):
        return {k: entry[k] for k in names} | ({"modified": was["modified"]} if "modified" in was else {})

    def v1(g):  # normalized, to compare a stored built-in
        patterns = [{**p, "label": p.get("label") or p.get("regex") or p.get("prefix")} for p in g.get("id_patterns") or []]
        out = {k: g.get(k) for k in keys}
        return out | {"aliases": g.get("aliases") or [], "id_patterns": patterns, "organism_level": bool(g.get("organism_level"))}

    for o in lists.get("organisms") or []:
        strain, o = o.get("strain"), {k: v for k, v in o.items() if k != "strain"}
        if not strain:
            p = builtin.get(o.get("id"))
            taxon = None if o.get("taxon_id") is None else str(o["taxon_id"])
            as_is = p and o.get("name") == p["name"] and taxon in (None, p["taxon_id"], _V1_TAXON_IDS.get(p["id"]))
            organisms.append(stored(p, ("id", "name", "taxon_id"), o) if as_is else o)
            continue
        organism = species.get(o.get("name"))
        if organism is None:
            organism = species[o.get("name")] = f"{o.get('id')}-species"
            organisms.append(stored({"id": organism, "name": o.get("name")}, ("id", "name"), o))
        s = {"id": o.get("id"), "name": strain, "organism": organism, "taxon_id": o.get("taxon_id")}
        s = stored(s, tuple(s), o)
        strains.append(s)
        moved[s["id"]] = s
    for g in lists.get("genomes") or []:
        if not any(k in g for k in _V2_GENOME_KEYS):
            if s := moved.get(g.get("organism")):
                g = {**g, "organism": s["organism"], "strain": s["id"]}
            p = preset.get(g.get("id"))
            if p and v1(g) == v1(p):
                g = stored(p, keys + _V2_GENOME_KEYS, g)
        genomes.append(g)
    return {
        "organisms": organisms,
        "strains": strains,
        "genomes": genomes,
        "annotations": list(lists.get("annotations") or []),
        "references": list(lists.get("references") or []),
    }


def clean(doc: Any) -> dict:
    """``doc`` as sclab's ``load`` takes it: the v2 sections only, each entry without the app-only ``modified``."""
    out: dict = {"version": VERSION}
    if not isinstance(doc, dict):
        return out
    if doc.get("version") == 1:
        doc = migrate({s: [e for e in doc[s] if isinstance(e, dict)] for s in SECTIONS if isinstance(doc.get(s), list)})
    for s in SECTIONS:
        v = doc.get(s)
        if isinstance(v, list):
            out[s] = [{a: b for a, b in e.items() if a != "modified"} if isinstance(e, dict) else e for e in v]
    return out


def presets() -> dict:
    """sclab's built-in entries, normalized (``presets().to_dict()``)."""
    return _g().presets().to_dict()


def _accepted(doc: dict) -> tuple[dict, list]:
    """The largest prefix-wise part of ``doc`` sclab's ``load`` accepts: the whole document when it loads, else entry by
    entry (organisms, strains, genomes, annotations, references; each kept if the document so far plus it loads). The refused entries:
    ``[{"section", "id", "message"}]``."""
    g = _g()
    doc = clean(doc)
    try:
        g.load(doc)
        return doc, []
    except ValueError:
        pass
    ok: dict = {"version": VERSION, **{s: [] for s in SECTIONS}}
    errors = []
    for s in SECTIONS:
        for e in doc.get(s) or []:
            trial = {**ok, s: [*ok[s], e]}
            try:
                g.load(trial)
            except ValueError as err:
                eid = e.get("id") if isinstance(e, dict) else None
                errors.append({"section": s, "id": eid if isinstance(eid, str) else "", "message": str(err)})
                continue
            ok = trial
    return ok, errors


def load(doc: Any) -> dict:
    """``{"registry": load(doc).to_dict(), "errors"}``: the user's entries (the app's document) over the built-ins;
    entries sclab refuses are left out and listed (``{"section", "id", "message"}``)."""
    ok, errors = _accepted(doc if isinstance(doc, dict) else {})
    return {"registry": _g().load(ok).to_dict(), "errors": errors}


def detect_prefixes(doc: Any, adata=None, reference: str | None = None) -> list:
    """sclab's ``detect_prefixes`` (dev117) over the open dataset's gene names and ``var`` (its ``genome`` column), with
    the user's registry; a ``reference`` it lacks is left out. [] without a dataset, or with an sclab without it."""
    fn = getattr(_g(), "detect_prefixes", None)
    if fn is None or adata is None:
        return []
    reg = registry(doc)
    try:
        return fn(adata.var_names, reg, var=adata.var, reference=reference)
    except (ValueError, KeyError):
        if reference is None:
            raise
        return fn(adata.var_names, reg, var=adata.var)


def split_preview(adata, rows: list) -> dict:
    """What splitting the detected prefixes (``rows``, detect_prefixes') would write, as sclab says (its
    ``split_genomes``, nothing written; a made-up code per prefix, as which genome each gets changes none of this):
    ``name_column`` ("gene_name": it writes it; "kept existing <column>"), ``id_column`` (dev122: the var column
    ``gene_id`` would come from; None: the var_names) and ``n_id_fallback`` (the genes whose ID would still come from
    their name). All None / 0 without a dataset or with an older sclab."""
    out = {"name_column": None, "id_column": None, "n_id_fallback": 0}
    if adata is None:
        return out
    targets = {r["prefix"]: {"genome": None, "code": f"prefix{i}"} for i, r in enumerate(rows) if r["prefix"]}
    column = next((r["column"] for r in rows if r["prefix"] and r.get("column")), None)
    try:
        from sclab.tools.annotate import split_genomes

        with warnings.catch_warnings():  # repeated ids, another genome's ids: the real run's to say
            warnings.simplefilter("ignore")
            summary = split_genomes(adata, targets, inplace=False, on_conflict="replace",
                                    **({"genome_column": column} if column else {}))
    except (ImportError, ValueError, KeyError):
        return out
    return {k: summary.get(k, v) for k, v in out.items()}


def registry(doc: Any):
    """sclab's ``Registry`` of the app's document (refused entries left out); None without a document."""
    if not isinstance(doc, dict):
        return None
    return _g().load(_accepted(doc)[0])


_WHERE = re.compile(r"^(?:organisms|strains|genomes|annotations|references) entry '[^']*': |^id_patterns: |^genome '[^']*': ")


def _detail(e: Exception) -> str:
    """sclab's message without the entry it names (the form shows it beside the field)."""
    return re.sub(r" at position \d+$", "", _WHERE.sub("", str(e)))


def check(doc: Any, section: str, entry: dict) -> dict:
    """One entry's problems as sclab sees them, for the form: ``{"error": text | None, "patterns": [text | None]}``.
    ``patterns``: each ID pattern's own (``count_matches`` on no genes: a regex Python can't compile); ``error``: what
    ``load`` says of the user's entries with ``entry`` in place of the one with its id (or added)."""
    g = _g()
    out: dict = {"error": None, "patterns": []}
    if section == "genomes":
        for p in entry.get("id_patterns") or []:
            try:
                g.count_matches([p], [])
                out["patterns"].append(None)
            except ValueError as e:
                out["patterns"].append(_detail(e))
    base = clean(doc if isinstance(doc, dict) else {})
    e = {a: b for a, b in entry.items() if a != "modified"}
    others = {**base, section: [x for x in base.get(section) or [] if not (isinstance(x, dict) and x.get("id") == e.get("id"))]}
    ok = _accepted(others)[0]  # the user's other entries that load: only this entry's problem counts
    try:
        g.load({**ok, section: [*ok.get(section, []), e]})
    except ValueError as err:
        out["error"] = _detail(err)
    return out


def count(patterns: list, adata) -> dict:
    """How many genes of ``adata`` the ID ``patterns`` (``{"prefix" | "regex", "label"?}``) match:
    ``{"available": True, "matched", "total"}``; ``{"available": False}`` without a dataset; ``{"available": True,
    "error"}`` when sclab refuses the patterns (a bad regex)."""
    if adata is None:
        return {"available": False}
    try:
        r = _g().count_matches(patterns, list(adata.var_names))
    except ValueError as e:  # a bad regex is the user's to fix
        return {"available": True, "error": _detail(e)}
    return {"available": True, "matched": int(r["matched"]), "total": int(r["total"])}


def _safe_name(name: Any) -> str:
    base = os.path.basename(str(name or "").replace("\\", "/"))
    if base.lower().endswith(".gz"):
        base = base[:-3]
    base = re.sub(r"[^A-Za-z0-9._-]", "_", base).lstrip(".")
    return base or "annotation"


def sniff(name: str, head: str, doc: Any = None) -> dict:
    """What an annotation file's first lines say (``sniff_annotation``, the user's registry naming the organism):
    ``{"available": True, "taxon_id", "build", "id_prefix", "source", "organism"?}``. ``head`` is text (the app
    decompresses a .gz); it goes to a temp file named ``name`` without the .gz."""
    d = tempfile.mkdtemp(prefix="sclab-genomes-", dir=tempfile.gettempdir())
    try:
        p = os.path.join(d, _safe_name(name))
        with open(p, "w", encoding="utf-8", newline="") as f:
            f.write(head or "")
        r = _g().sniff_annotation(p, registry=registry(doc))
        return {"available": True, **dict(r)}
    finally:
        shutil.rmtree(d, ignore_errors=True)


def guess(doc: Any, adata=None, ids: list | None = None, header: dict | None = None) -> list:
    """``guess_genomes`` with the user's registry (records with ``genome_id``): of ``ids`` (a file's gene ids; with
    ``header``, a GTF/GFF's header items ``{"genome-build" | "genome-version" | "species": text}``), else of ``adata``
    (the open dataset). [] with neither."""
    import pandas as pd

    from sclab.tools.annotate import guess_genomes

    reg = registry(doc if isinstance(doc, dict) else {})
    if ids is not None:
        var = pd.DataFrame(index=pd.Index([str(i) for i in ids], dtype=object))
        var.attrs = {k: str(v) for k, v in (header or {}).items() if k in ("genome-build", "genome-version", "species") and v}
        return guess_genomes(var, reg)
    if adata is None:
        return []
    return guess_genomes(adata, reg)


# ---------------------------------------------------------------- references (sclab's registry ``references``)
def summary(doc: Any, reference: str, adata, gene_tables: dict | None = None) -> dict:
    """``assign_summary`` of the open dataset's genes for the user's reference ``reference`` (an id of ``doc``'s
    ``references``), its components' gene tables (``gene_tables``: ``{genome id: ids, or {column: values}}``, the
    tables the app read; a component without one goes by its ID patterns): ``{"available": True, "rows": [{"component",
    "kind", "n_genes", "fraction", "method", "n_table", "ambiguous"}], "total"}``; ``{"available": False}`` without a
    dataset; ``{"available": True, "error"}`` when sclab refuses (a reference it left out of the registry: a component
    it doesn't know; a table it can't use)."""
    if adata is None:
        return {"available": False}
    reg = registry(doc if isinstance(doc, dict) else {})
    try:
        rows = _g().assign_summary(adata.var_names, reference, reg, gene_tables=gene_tables or None)
    except ValueError as e:
        return {"available": True, "error": _detail(e)}
    out = [
        {"component": r["component"], "kind": r["kind"], "n_genes": int(r["n_genes"]), "fraction": float(r["fraction"]),
         "method": r.get("method"), "n_table": None if r.get("n_table") is None else int(r["n_table"]),
         "ambiguous": int(r.get("ambiguous") or 0)}
        for r in rows
    ]
    return {"available": True, "rows": out, "total": int(adata.n_vars)}


def table_sources(sources: Any, tables: Any) -> dict:
    """Gene Set Scores' ``gene_table_sources`` (``{component genome id: path or URL}``) as the run sends them to sclab:
    only those that hold the table sent. sclab reads each source given before the run and raises ``ValueError``
    (nothing runs) when it can't be read or its ``gene_table_sha`` differs from the table's; a replay reads it again and
    checks the sha. So each source is checked first with sclab's own check, ``sclab.genomes.source_holds`` (localized:
    this backend's copy of a library file; a local file read once per version, which sclab's run then reuses): one that
    holds ``tables[component]`` (the table sent) is kept, another dropped, with a log line saying why. sclab records a
    dropped one's table with ``source: null`` and the run goes on (its replay refuses, with sclab's reason)."""
    from . import files

    if not isinstance(sources, dict) or not isinstance(tables, dict):
        return {}
    g = _g()
    out = {}
    for comp, src in sources.items():
        table = tables.get(comp)
        if not isinstance(src, str) or not src or table is None or isinstance(table, (str, bytes)):
            continue
        try:
            path = files.localize(src)
            r = g.source_holds(path, table)
        except Exception as e:  # noqa: BLE001 - not a table, or no such library file: recorded without a source
            print(f"gene table source of {comp}: {type(e).__name__}: {e}")
            continue
        if r["ok"]:
            out[comp] = path
        elif r["error"]:
            print(f"gene table source of {comp}: {r['error']}: recorded without a source")
        else:
            print(f"gene table source of {comp}: another table ({r['source_n']} rows, {r['source_sha']}; the table sent "
                  f"{r['table_n']} rows, {r['table_sha']}): recorded without a source")
    return out


def gene_ids(src: str | bytes) -> list[str]:
    """A construct's GTF / GFF3 gene ids (a path, or the file's bytes), in file order, once each (``gtf_gene_ids``):
    an extra's ``genes``."""
    return list(_g().gtf_gene_ids(src))


# ---------------------------------------------------------------- gene sets (sclab.gene_sets)
def _gs():
    from sclab import gene_sets

    return gene_sets


def set_errors(items: list) -> list:
    """``validate`` of each gene set or collection: its message, or None when fine (one per item, in order)."""
    out = []
    for x in items or []:
        try:
            _gs().validate(x)
            out.append(None)
        except ValueError as e:
            out.append(str(e))
    return out


def parse_list(text: str) -> list[str]:
    """A pasted gene list (``parse_gene_list``): split on whitespace, commas, semicolons, newlines; ``#`` comments
    dropped; once each."""
    return list(_gs().parse_gene_list(str(text or "")))


def match_list(genes: list, var_names: list, ids: list | None = None) -> dict:
    """Which ``var_names`` a gene list names, versions stripped both ways (``match``): ``{"matched", "unmatched"}``.
    ``ids``: one per var_name, to match on instead (:func:`match_ids`)."""
    kw = {} if ids is None else {"ids": ids}
    r = _gs().match([str(g) for g in genes or []], [str(n) for n in var_names or []], **kw)
    return {"matched": list(r["matched"]), "unmatched": list(r["unmatched"])}


def match_key(adata, genes=None) -> str | None:
    """sclab's ``gene_sets.match_key``: the ``var`` column gene lists match on (None: the var_names). With ``genes``
    (dev121: what the steps' "Match on" resolves to for them), the column most of them match; without, ``"gene_id"``
    with sclab-reads' or Split genomes' columns. None without a dataset or an sclab with it."""
    fn = getattr(_gs(), "match_key", None)
    if fn is None or adata is None:
        return None
    if genes is None:
        return fn(adata)
    try:
        return fn(adata, genes=genes)
    except TypeError:  # sclab before dev121
        return fn(adata)


def match_ids(adata, key: str) -> list[str]:
    """One value of ``var[key]`` per gene, its var_name where there is none (as sclab matches with ``key=``)."""
    import pandas as pd

    return [str(v if pd.notna(v) else n) for v, n in zip(adata.var[key].astype(object), adata.var_names)]


class _Counted(io.FileIO):
    """A file whose reads report how far they got (``progress(done, total)``)."""

    def __init__(self, path: str, progress: Callable[[int, int], None] | None):
        super().__init__(path, "rb")
        self._total = os.path.getsize(path)
        self._progress = progress

    def readinto(self, b):  # noqa: ANN001 - io's signature
        n = super().readinto(b)
        if self._progress is not None:
            self._progress(self.tell(), self._total)
        return n


def go_sets(gaf: str, obo: str, component: str | None = None, gaf_name: str | None = None, obo_name: str | None = None,
            progress: Callable[[str, int, int], None] | None = None) -> dict:
    """A GAF's GO collections BP, MF, CC (``read_obo`` + ``read_gaf`` + ``go_collections``, sclab's defaults: the lab's
    method) for ``component`` (a genome id), each source naming ``gaf_name`` (the GAF's file name) and the OBO's
    data-version: ``{"collections": [...], "terms": {"BP": n, ...}, "genes": <annotated genes>, "go_release"}``.
    ``gaf`` and ``obo`` are local paths (plain or gzip), ``gaf_name`` / ``obo_name`` their file names (default: the
    paths'). ``progress(label, done, total)``: "Reading <file>" in bytes of each file. ``ValueError`` when the files
    give no GO sets (not an OBO, not a GAF, no gene annotated)."""
    g = _gs()
    gaf_name = gaf_name or os.path.basename(gaf)
    obo_name = obo_name or os.path.basename(obo)

    def step(label: str):
        return None if progress is None else (lambda done, total: progress(label, done, total))

    with io.BufferedReader(_Counted(obo, step(f"Reading {obo_name}"))) as f:
        onto = g.read_obo(f)
    if not onto.terms:
        raise ValueError(f"No GO terms in {obo_name}")
    with io.BufferedReader(_Counted(gaf, step(f"Reading {gaf_name}"))) as f:
        ann = g.read_gaf(f, ontology=onto)
    if not ann:
        raise ValueError(f"No GO annotations in {gaf_name}")
    cols = g.go_collections(ann, onto, component=component, gaf_name=gaf_name)
    return {
        "collections": cols,
        "terms": {c["source"]["namespace"]: len(c["sets"]) for c in cols},
        "genes": len(ann),
        "go_release": onto.data_version,
    }


# ---------------------------------------------------------------- storage (kernel)
def _read_json(p: str, empty: dict) -> dict:
    try:
        with open(p, encoding="utf-8") as f:
            v = json.load(f)
        return v if isinstance(v, dict) else dict(empty)
    except (OSError, ValueError):
        return dict(empty)


def _write_json(p: str, v: dict) -> None:
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = f"{p}.part"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(v, f)
    os.replace(tmp, p)


def _num(v: Any) -> float | None:
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def empty_doc() -> dict:
    return {"version": VERSION, **{s: [] for s in SECTIONS}, "deleted": {}}


def _norm(doc: Any) -> dict:
    """The document in shape: ``{section: {id: entry}}`` and ``deleted``; entries without a string id (or not dicts)
    and tombstones without a number are skipped; v1 migrated. ``ValueError`` when the version is neither 1 nor 2."""
    if not isinstance(doc, dict):
        raise ValueError("Not a genomes file · version None")
    if doc.get("version") not in (1, VERSION):
        raise ValueError(f"Not a genomes file · version {doc.get('version')}")
    lists = {
        s: [e for e in doc[s] if isinstance(e, dict) and isinstance(e.get("id"), str) and e["id"]]
        for s in SECTIONS
        if isinstance(doc.get(s), list)
    }
    if doc["version"] == 1:
        lists = migrate(lists)
    out: dict = {"deleted": {}}
    for s in SECTIONS:
        out[s] = {e["id"]: e for e in lists.get(s, [])}
    dels = doc.get("deleted")
    for k, v in (dels.items() if isinstance(dels, dict) else []):
        if _num(v) is not None:
            out["deleted"][str(k)] = v
    return out


def _mod_of(e: dict) -> float:
    m = _num(e.get("modified"))
    return m if m is not None else 0


def _emit(n: dict) -> dict:
    out = {"version": VERSION}
    for s in SECTIONS:
        out[s] = [n[s][i] for i in sorted(n[s])]
    out["deleted"] = {i: n["deleted"][i] for i in sorted(n["deleted"])}
    return out


def merge(current: dict, incoming: dict) -> dict:
    """``incoming`` merged into ``current`` (module docstring)."""
    a, b = _norm(current), _norm(incoming)
    out: dict = {"deleted": dict(a["deleted"])}
    for i, ms in b["deleted"].items():
        out["deleted"][i] = max(ms, out["deleted"].get(i, ms))
    for s in SECTIONS:
        m = dict(a[s])
        for i, e in b[s].items():
            if i not in m or _mod_of(e) >= _mod_of(m[i]):
                m[i] = e
        out[s] = m
    for i, ms in list(out["deleted"].items()):
        for s in SECTIONS:
            e = out[s].get(i)
            if e is None:
                continue
            if _mod_of(e) <= ms:
                del out[s][i]
        if any(i in out[s] for s in SECTIONS):
            del out["deleted"][i]  # an entry newer than the tombstone: the tombstone is spent
    return _emit(out)


def _path(root: str) -> str:
    return os.path.join(os.path.abspath(root), SIDECAR)


def _current(root: str) -> dict:
    v = _read_json(_path(root), {})
    return empty_doc() if not v else _emit(_norm(v))


def saved(root: str) -> dict:
    """``{"doc": the file's document (an empty one without a file), "path": "<root's name>/.sclab/genomes.json"}``."""
    return {"doc": _current(root), "path": f"{os.path.basename(os.path.abspath(root))}/{SIDECAR}"}


def save(root: str, doc: dict) -> dict:
    """Merge ``doc`` into the file (:func:`merge`), write it and return ``{"doc": merged}``. ``ValueError`` when
    ``doc`` is not a genomes document."""
    _norm(doc)
    merged = merge(_current(root), doc)
    _write_json(_path(root), merged)
    return {"doc": merged}


def install(root: Callable[[], str]) -> None:
    """Serve genomes.saved / genomes.save from the kernel's root (sclab_web.kernel.register); Pyodide has no root."""
    from . import rpc

    rpc.HANDLERS["genomes.saved"] = lambda: saved(root())
    rpc.HANDLERS["genomes.save"] = lambda doc: save(root(), doc)
