"""Gene info (docs/contracts/gene-info.md): gene tables made from a GFF3 / GTF file, and the step Attach gene info.

- Make gene table (file-level, no History): :func:`scan` reads a GFF3 or GTF file once (plain or gzip, streamed) for
  its feature types with their counts and, per type, its attributes with how often each is filled and a sample value;
  :func:`table` builds the table of one feature type: an ID attribute (the first row of a repeated ID kept), chosen
  attributes as columns, optionally the location (seqid, start, end, strand). :func:`preview` gives its first rows and
  the repeats, :func:`make` the whole table as TSV text (the app saves it to Files). GFF3 attributes are ``key=value``
  pairs, URL-escaped (decoded here); GTF attributes ``key "value";`` (a repeated key's values joined with ","). The
  format is told by the attribute column, not the file name.
  The reading is sclab's ``sclab.io.read_gene_annotation`` (``feature``, ``id_attr`` for the ID, ``fields`` for the
  columns, ``location``); its ``attrs["stats"]`` give the feature counts, the fill rates and the repeated / missing
  IDs. It has no progress hook ("Reading" shows the start and the end) and ``"gene"`` is every gene-level type
  there (gene, pseudogene, ``*_gene``). An attribute named like one of its own columns (``gene_id``, ``symbol``,
  ``biotype``, ``seqid``, ...) is read as the ID of another pass.
  Description is one normalized column whatever the source (:data:`DESCRIPTION_ATTRS`, :func:`_descriptions`):
  sclab's own ``description`` (the feature's description=; from sclab 0.5.0.dev99, a GFF3 gene without one takes a
  child's product=, which its ``description_source`` names, e.g. "product (mRNA)"), else a GTF's gene_description.
  The scan gives its fill, sample and source per feature type (``description``); a table puts it last, as
  ``description``.
- Attach gene info: sclab's own step Attach Gene Info (``name`` attach_gene_info; History, replay and code are sclab's).
  Its params: ``path`` (the table), ``key`` ("Match on": the gene ids or a names column of ``var``), ``id_column`` (the
  app always passes one: the table column matching most genes), ``columns``, ``on_conflict`` ("If a column exists":
  Replace ``replace`` by default, Keep both ``keep_both``, Skip ``skip``). A run records those plus ``path_file``,
  ``_sha256``, ``_size`` and ``matched``, ``total``, ``added``, ``strip_version``. The panel is sclab's, in the app's
  words (:func:`adapt`): the ID column's options with their overlap, the match line and the preview are dry runs of
  ``sclab.tools.annotate.attach_gene_info`` (``inplace=False``) on the table read with ``sclab.io.read_table``
  (:func:`read_text`). A hosted table's citation is found by its file's fingerprint (:func:`data_refs`). The earlier
  app step's History entries (:func:`legacy`) replay as sclab's.

Pure Python plus numpy / pandas; no JS / Pyodide imports (runs in the browser and in a kernel).
"""

from __future__ import annotations

import gzip
import os
import re

STEP = "attach_gene_info"
#: sclab's description of the step: the History entry's ``step``
TITLE = "Attach Gene Info"
#: the earlier app step's description (entries of dev.50 and before)
LEGACY_TITLE = "Attach gene info"

#: "If a column exists"
IF_EXISTS = (("Replace", "replace"), ("Keep both", "keep_both"), ("Skip", "skip"))
#: "Match on": the gene ids (var_names)
GENE_IDS = "Gene IDs"

NO_TABLE = "Choose a table file"
NO_ID = "Choose an ID column"  # invented
NO_MATCH = "No genes matched · check the ID column"
NO_COLUMNS = "Choose columns to attach"  # invented
NO_FEATURES = "No features · is it a GFF or GTF file?"  # invented

#: the location columns ("Location")
LOCATION = ("seqid", "start", "end", "strand")
#: the attributes the normalized Description is read from, in order: ``description`` (sclab's own column), then a GTF's
#: ``gene_description``; the Columns checklist lists them as one row, "Description"
DESCRIPTION_ATTRS = ("description", "gene_description")
#: preferred ID attributes, in order
_ID_PREF = ("ID", "gene_id", "locus_tag", "Name", "gene_name", "transcript_id")
#: the rows a preview shows
PREVIEW_ROWS = 5


# ---------------------------------------------------------------- GFF3 / GTF (sclab.io.read_gene_annotation)

#: the columns read_gene_annotation makes itself: an attribute of one of these names can't be asked as a ``field``
#: (the names would repeat), so its values come from a read with it as the id
_FIXED = frozenset({"gene_id", "gene_id_version", "symbol", "biotype", "description", *LOCATION})


def _is_gene_level(ftype: str) -> bool:
    """What read_gene_annotation keeps for ``feature="gene"``."""
    return ftype == "gene" or ftype == "pseudogene" or ftype.endswith("_gene")


def _version(path: str) -> tuple:
    st = os.stat(path)
    return (os.path.abspath(path), st.st_size, st.st_mtime_ns)


def _lines(path: str):
    """A GFF3 / GTF file's lines (gzip by its magic bytes)."""
    with open(path, "rb") as f:
        gz = f.read(2) == b"\x1f\x8b"
    with (gzip.open if gz else open)(path, "rt", encoding="utf-8", errors="replace") as lines:
        yield from lines


def _feature_counts(path: str) -> dict[str, int]:
    """The rows per feature type (third column), for a file without gene rows (read_gene_annotation raised)."""
    counts: dict[str, int] = {}
    for line in _lines(path):
        if line.startswith("##FASTA"):
            break
        if line[:1] == "#":
            continue
        cols = line.split("\t", 3)
        if len(cols) >= 4:
            counts[cols[2]] = counts.get(cols[2], 0) + 1
    return counts


def _format(path: str) -> str:
    """"gff3" or "gtf": told by the attribute column of the first data line, not the file name."""
    for line in _lines(path):
        if line[:1] == "#":
            continue
        cols = line.split("\t")
        if len(cols) >= 9:
            return "gff3" if "=" in cols[8].split(";", 1)[0] else "gtf"
    return "gtf"


def _read(path: str, progress, feature: str, **kw):
    """sclab's read_gene_annotation. It has no progress hook: "Reading" reports the start and the end (to upstream)."""
    from sclab.io import read_gene_annotation

    size = os.path.getsize(path)
    if progress is not None:
        progress(0, size)
    df = read_gene_annotation(path, feature=feature, **kw)
    if progress is not None:
        progress(size, size)
    return df


def _reads_description_source() -> bool:
    """sclab's read_gene_annotation takes ``description_source`` (0.5.0.dev99 and later: a GFF3 gene without
    description= takes a child's product=, and the column says which, e.g. "product (mRNA)")."""
    import inspect

    from sclab.io import read_gene_annotation

    try:
        return "description_source" in inspect.signature(read_gene_annotation).parameters
    except (TypeError, ValueError):
        return False


def _read_attrs(path: str, progress, feature: str, names, id_attr: str | None = None, location: bool = False):
    """The ``feature`` rows' attributes ``names``: ``(ids (the ``id_attr`` values, None where missing), {name: values
    (None where missing)}, location (a DataFrame of seqid, start, end, strand, or None), stats, description sources
    (None unless ``description`` is asked))``. ``description`` is the normalized Description (:func:`_descriptions`),
    each row's source beside it. An attribute named like one of sclab's own columns is read as the id of another pass
    (sclab dev99 strips an id prefix such as ``gene-`` only from one that holds ids, ``gene_id``)."""
    import numpy as np

    want = "description" in names
    plain = [n for n in names if n not in _FIXED]
    alts = [a for a in DESCRIPTION_ATTRS[1:]] if want else []
    fields = [*plain, *(a for a in alts if a not in plain)]
    kw = {"description_source": True} if want and _reads_description_source() else {}
    df = _read(path, progress, feature, id_attr=id_attr, fields=fields, location=location, **kw)
    n, n_f = df.shape[1], len(fields)
    cols = {c: df.iloc[:, n - n_f + i].to_numpy(dtype=object) for i, c in enumerate(fields)}
    loc = df.iloc[:, n - n_f - len(LOCATION) : n - n_f] if location else None
    sources = None
    for c in names:
        if c == "description":
            cols[c], sources = _descriptions(df, [cols[a] for a in alts])
        elif c in _FIXED:
            cols[c] = np.asarray(_read(path, progress, feature, id_attr=c, location=False).index.to_numpy(dtype=object))
    return df.index.to_numpy(dtype=object), {c: cols[c] for c in names}, loc, df.attrs["stats"], sources


def _descriptions(df, alts):
    """Each row's normalized Description and its source: sclab's own ``description`` column ("description"; its
    ``description_source`` where sclab gives one, e.g. "product (mRNA)"), else the first of ``alts`` (the values of
    DESCRIPTION_ATTRS after it, e.g. "gene_description") with a value; None for neither."""
    import numpy as np

    n = len(df)
    values = df["description"].to_numpy(dtype=object).copy() if "description" in df else np.full(n, None, dtype=object)
    has = np.fromiter((not _empty(v) for v in values), dtype=bool, count=n)
    sources = np.full(n, None, dtype=object)
    if "description_source" in df:
        given = df["description_source"].to_numpy(dtype=object)
        sources[has] = [None if _empty(v) else str(v) for v in given[has]]
    sources[has & np.fromiter((v is None for v in sources), dtype=bool, count=n)] = "description"
    for name, alt in zip(DESCRIPTION_ATTRS[1:], alts):
        take = ~has & np.fromiter((not _empty(v) for v in alt), dtype=bool, count=n)
        values[take] = alt[take]
        sources[take] = name
        has |= take
    values[~has] = None
    return values, sources


def description_source(sources) -> str | None:
    """The Description's source as the Columns row shows it ("from <source>"): the one most rows took (ties: the
    first seen), None without any."""
    from collections import Counter

    counts = Counter(s for s in sources if s is not None)
    return counts.most_common(1)[0][0] if counts else None


def _empty(v) -> bool:
    return v is None or (isinstance(v, float) and v != v) or v == ""


_SCAN: dict = {}  # the last scan: {"key", "out"}
_TABLE: dict = {}  # the last table: {"key", "out"}
_ROWS_MAX = 500_000  # a table of more rows than this is read again for each preview instead of kept


def scan(path: str, progress=None, feature: str | None = None) -> dict:
    """A GFF3 / GTF file's feature types and their attributes (kept for the same file version).

    Returns ``{"name", "size", "format" ("gff3" or "gtf"), "features": [{"type", "count"}] (most rows first),
    "default_feature" ("gene" when the file has gene-level rows, else the most common type), "attributes": {type:
    [{"key", "filled" (the share of the type's rows with a value), "sample" (the first value)}]} (in the order first
    seen), "id_default": {type: key}, "description": {type: the normalized Description's {filled, sample, source,
    keys} or None (:func:`_scan_attributes`)}}``. ``attributes`` has the default feature and every ``feature`` asked
    for so far (each costs a pass over the file; ``feature``: read that type's too). ``"gene"`` is every gene-level
    type, as sclab reads it. ValueError (NO_FEATURES) without a data line."""
    key = _version(path)
    if _SCAN.get("key") != key:
        _SCAN.clear()
        _SCAN.update(key=key, out=_scan_base(path, progress))
    out = _SCAN["out"]
    want = feature or out["default_feature"]
    if want not in out["attributes"]:
        _scan_attributes(path, progress, want, out)
    return out


def _scan_base(path: str, progress) -> dict:
    stats = None
    try:
        default = "gene"
        stats = _read(path, progress, default, location=False).attrs["stats"]
    except ValueError:  # no gene rows: the most common type
        counts = _feature_counts(path)
        if not counts:
            raise ValueError(NO_FEATURES) from None
        default = max(counts, key=lambda t: counts[t])
    counts = dict(stats["features"]) if stats else counts
    gene_rows = sum(n for t, n in counts.items() if _is_gene_level(t))
    features = {t: n for t, n in counts.items() if t != "gene"}
    if gene_rows:
        features["gene"] = gene_rows
    out = {
        "name": os.path.basename(path),
        "size": int(os.path.getsize(path)),
        "format": _format(path),
        "features": [{"type": t, "count": n} for t, n in sorted(features.items(), key=lambda x: -x[1])],
        "default_feature": default,
        "attributes": {},
        "id_default": {},
        "description": {},
    }
    _scan_attributes(path, progress, default, out, stats)
    return out


def _scan_attributes(path: str, progress, feature: str, out: dict, stats: dict | None = None) -> None:
    """``feature``'s attributes into ``out``: the fill rates from sclab's stats, the samples from a read of them; and
    its normalized Description (``out["description"][feature]``: {``filled`` (the share of rows with one), ``sample``,
    ``source`` (the attribute most rows took it from, or sclab's "product (mRNA)"), ``keys`` (the DESCRIPTION_ATTRS
    the rows have: Columns lists them as this one row)}, None when no row has one)."""
    if stats is None:
        stats = _read(path, progress, feature, location=False).attrs["stats"]
    keys = list(stats["filled"])
    names = [*keys, *([] if "description" in keys else ["description"])]
    _, values, _, _, sources = _read_attrs(path, progress, feature, names)
    sample = {}
    for k in keys:
        v = values[k]
        if k == "description":  # the attribute's own, not the normalized column's
            v = (x for x, s in zip(v, sources) if s == "description")
        sample[k] = next((str(x) for x in v if not _empty(x)), "")
    attrs = [{"key": k, "filled": stats["filled"][k], "sample": sample.get(k, "")} for k in keys]
    out["attributes"][feature] = attrs
    out["id_default"][feature] = _id_default(attrs)
    desc = values["description"]
    n = sum(1 for x in desc if not _empty(x))
    out.setdefault("description", {})[feature] = {
        "filled": n / len(desc), "sample": next(str(x) for x in desc if not _empty(x)),
        "source": description_source(sources), "keys": [k for k in DESCRIPTION_ATTRS if k in stats["filled"]],
    } if n else None


def _id_default(attrs: list[dict]) -> str | None:
    full = {a["key"] for a in attrs if a["filled"] >= 0.99}
    for k in _ID_PREF:
        if k in full:
            return k
    return max(attrs, key=lambda a: a["filled"])["key"] if attrs else None


def _clean_cell(v) -> str:
    return "" if _empty(v) else str(v).replace("\t", " ").replace("\r", " ").replace("\n", " ")


def table(path: str, feature: str, id_from: str, columns=(), location: bool = False, progress=None) -> dict:
    """The gene table of ``feature``'s rows: ``{"header", "rows" (lists of text, "" when not filled), "repeats" (rows
    whose ID came before: the first row is kept), "no_id" (rows without the ID attribute, left out)}``. The header:
    ``id_from``, ``columns`` (other attributes; the ID itself left out), LOCATION when ``location``, then
    ``description`` (the normalized Description, last) when among ``columns``. Read with read_gene_annotation
    (``id_attr``, ``fields``, ``location``); ``repeats`` and ``no_id`` are its stats."""
    import pandas as pd

    if not id_from:
        raise ValueError(NO_ID)
    columns = [c for c in dict.fromkeys(columns or ()) if c != id_from]
    desc = "description" in columns
    columns = [c for c in columns if c != "description"]
    key = (*_version(path), feature, id_from, tuple(columns), bool(location), desc)
    if _TABLE.get("key") == key:
        return _TABLE["out"]
    names = [*columns, *(["description"] if desc else [])]
    ids, values, loc, stats, _ = _read_attrs(path, progress, feature, names, id_attr=id_from, location=location)
    index = pd.Index(ids)
    first = (index.notna() & ~index.duplicated()) & (index != "")
    arrays = [ids, *(values[c] for c in columns)]
    if location:
        arrays += [loc.iloc[:, i].to_numpy(dtype=object) for i in range(len(LOCATION))]
    if desc:
        arrays.append(values["description"])
    rows = [[_clean_cell(v) for v in r] for r in zip(*(a[first] for a in arrays))]
    out = {"header": [id_from, *columns, *(LOCATION if location else ()), *(["description"] if desc else [])],
           "rows": rows, "repeats": int(stats["repeated_ids"]), "no_id": int(stats["missing_ids"])}
    _TABLE.clear()
    if len(rows) <= _ROWS_MAX:
        _TABLE.update(key=key, out=out)
    return out


def preview(path: str, feature: str, id_from: str, columns=(), location: bool = False, progress=None) -> dict:
    """The dialog's preview: ``{"header", "rows" (the first PREVIEW_ROWS), "n_rows", "repeats", "no_id"}``."""
    t = table(path, feature, id_from, columns, location, progress)
    return {"header": t["header"], "rows": t["rows"][:PREVIEW_ROWS], "n_rows": len(t["rows"]),
            "repeats": t["repeats"], "no_id": t["no_id"]}


def make(path: str, feature: str, id_from: str, columns=(), location: bool = False, progress=None) -> dict:
    """The whole table as TSV text (a header line, then one line per ID): ``{"text", "n_rows", "repeats", "header",
    "name"}`` (``name``: default_name of the source)."""
    t = table(path, feature, id_from, columns, location, progress)
    lines = ["\t".join(_clean_cell(h) for h in t["header"]), *("\t".join(r) for r in t["rows"])]
    return {"text": "\n".join(lines) + "\n", "n_rows": len(t["rows"]), "repeats": t["repeats"], "header": t["header"],
            "name": default_name(os.path.basename(path))}


def default_name(source: str) -> str:
    """"<source>_genes.tsv": the source's name without .gz and its .gff / .gff3 / .gtf suffix."""
    base = re.sub(r"\.gz$", "", source, flags=re.IGNORECASE)
    base = re.sub(r"\.(gff3?|gtf)$", "", base, flags=re.IGNORECASE)
    return f"{base or 'genes'}_genes.tsv"


# ---------------------------------------------------------------- attaching: sclab's own step Attach Gene Info


GFF = re.compile(r"\.(gff3?|gtf)(\.gz)?$", re.IGNORECASE)


def is_table(path) -> bool:
    """A picked file that is a gene table (not a GTF / GFF3: those go through Make gene table)."""
    return bool(path) and not GFF.search(str(path))


_TEXT: dict = {}  # the last table read: {"key": file version, "table"}
_COUNTS: dict = {}  # the last overlaps: {"key": (file version, key, data key), "counts": [(column, matched)]}


def clear_cache() -> None:
    """Free the table read for the panel (it is read again when needed)."""
    _TEXT.clear()
    _COUNTS.clear()


def read_text(path: str):
    """A gene table as text (sclab's read_table, every column read as str; empty cells missing); kept for the same file
    version. OSError / ValueError / ImportError (openpyxl) as sclab raises them."""
    import pandas as pd
    from sclab.io import read_table

    key = _version(path)
    if _TEXT.get("key") != key:
        _TEXT.clear()
        try:
            t = read_table(path, dtype=str)
        except TypeError:  # a plugin's reader takes no dtype
            t = read_table(path)
            t = t.apply(lambda s: s.map(lambda v: None if pd.isna(v) else str(v)))
        t.columns = [str(c) for c in t.columns]
        _TEXT.update(key=key, table=t)
    return _TEXT["table"]


def _text_var_columns(adata) -> list[str]:
    """var columns of text where most genes have a value other than their id: the names columns "Match on" offers."""
    import pandas as pd

    var = adata.var
    ids = var.index.astype(str)
    out = []
    for c in var.columns:
        s = var[c]
        text = isinstance(s.dtype, pd.CategoricalDtype) or pd.api.types.is_string_dtype(s.dtype) or s.dtype == object
        if not text or pd.api.types.is_bool_dtype(s.dtype):
            continue
        v = s.astype(object)
        has = v.notna() & (v.astype(str) != "")
        differs = has & (v.astype(str).to_numpy() != ids.to_numpy())
        n = len(var)
        if n and has.mean() > 0.5 and differs.mean() > 0.5:
            out.append(str(c))
    return out


def _key(adata, match_on: str | None) -> str | None:
    """sclab's ``key``: the var column ``match_on`` when ``adata.var`` has it, else None (the gene ids, var_names)."""
    return match_on if match_on and match_on in adata.var.columns else None


def _dry(adata, table, key: str | None, id_column: str, columns=()) -> dict:
    """sclab's attach_gene_info with nothing written (``inplace=False``): its summary, the new columns as ``var``."""
    from sclab.tools.annotate import attach_gene_info

    return attach_gene_info(adata, table, key=key, id_column=id_column, columns=list(columns), on_conflict="replace",
                            inplace=False)


def _data_key(adata) -> tuple:
    var = adata.var
    return (len(var), tuple(map(str, var.columns)), str(var.index[0]) if len(var) else "", str(var.index[-1]) if len(var) else "")


def id_counts(adata, path: str, match_on: str | None = None) -> list[tuple[str, int]]:
    """Each table column with how many genes it matches (the dry run of sclab's attach_gene_info on that column)."""
    table = read_text(path)
    key = _key(adata, match_on)
    ck = (_version(path), key, _data_key(adata))
    if _COUNTS.get("key") != ck:
        _COUNTS.clear()
        _COUNTS.update(key=ck, counts=[(c, int(_dry(adata, table, key, c)["matched"])) for c in table.columns])
    return _COUNTS["counts"]


def best_column(counts: list[tuple[str, int]]) -> str | None:
    """The ID column auto picks: the most genes matched (ties: the first)."""
    if not counts:
        return None
    return counts[max(range(len(counts)), key=lambda i: (counts[i][1], -i))][0]


def prepare(adata, params: dict | None) -> dict:
    """The params for sclab's step from the panel's: ``genome_rule`` (the genome's genes, :func:`assign`) written as
    its boolean var column, ``genes`` that column (the rule is recorded after the run: :func:`record_rule`); "If a
    column exists" Replace unless set; ``key`` only a var column
    the dataset has; for a table, the ID column explicit (the one matching most genes: what History records) when none
    is chosen or the chosen one is not in the table."""
    p = dict(params or {})
    p.setdefault("on_conflict", "replace")
    if rule := p.pop("genome_rule", None):  # the genome's genes by its rule: written as the column sclab reads
        p["genes"] = write_rule_column(adata, rule)
    if p.get("key") and p["key"] not in adata.var.columns:
        p["key"] = None
    path = p.get("path")
    if is_table(path):
        try:
            counts = id_counts(adata, path, p.get("key"))
        except (OSError, ImportError, ValueError, KeyError):
            return p  # sclab's reason says why
        if p.get("id_column") not in [c for c, _ in counts]:
            p["id_column"] = best_column(counts)
    return p


def _error_text(e: BaseException) -> str:
    if isinstance(e, OSError) and e.strerror:
        return e.strerror
    msg = str(e.args[0] if isinstance(e, KeyError) and e.args else e).strip() or type(e).__name__
    return msg.split("\n")[0]


def _preview(adata, table, key, idc: str, cols: list[str]) -> list[list[str]]:
    """The first PREVIEW_ROWS matched genes: [gene id, *the columns' values] (empty text for no value)."""
    s = _dry(adata, table, key, idc, [idc, *cols])
    if not s["matched"]:
        return []
    new = s["var"]
    hit = new[idc].notna().to_numpy()
    return [[str(adata.var_names[i]), *("" if _empty(new[c].iloc[i]) else str(new[c].iloc[i]) for c in cols)]
            for i in (int(i) for i in hit.nonzero()[0][:PREVIEW_ROWS])]


def adapt(adata, state: dict) -> dict:
    """sclab's panel for Attach Gene Info in the app's words, for a table: the ID column's options with their overlap
    ("gene_id · 18,204 matched", the best one the value), "Match on" with "Gene IDs" and the dataset's names columns,
    "If a column exists" Replace | Keep both | Skip, the columns but the ID; the reasons as the app words them; and
    ``gene_info``: {``name``, ``n_rows``, ``n_columns``, ``total``, ``matched``, ``exists`` (the columns ``var`` has),
    ``preview`` ({columns, rows}) or ``error``}. A GTF / GFF3 (sclab's own panel) is left as it is."""
    p = state.get("params") or {}
    values = {k: v.get("value") for k, v in p.items()}
    path = values.get("path")
    reason = state.get("reason") or ""
    if not path:
        if reason.startswith("Pick an annotation file"):
            state["reason"] = NO_TABLE
        return state
    if not is_table(path):
        return state
    name = os.path.basename(str(path))
    key = _key(adata, values.get("key"))
    if "key" in p:
        opts = [[GENE_IDS, None], *([c, c] for c in _text_var_columns(adata))]
        p["key"]["options"] = opts
        if p["key"].get("value") not in [v for _, v in opts]:
            p["key"]["value"] = None
    if "on_conflict" in p:
        p["on_conflict"]["options"] = [list(o) for o in IF_EXISTS]
        if p["on_conflict"].get("value") not in [v for _, v in IF_EXISTS]:
            p["on_conflict"]["value"] = "replace"
    try:
        table = read_text(path)
        counts = id_counts(adata, path, key)
    except (OSError, ImportError, ValueError, KeyError) as e:
        state["gene_info"] = {"error": _error_text(e), "name": name}
        state["reason"] = f"Can't read {name} · {_error_text(e)}"
        return state
    idc = values.get("id_column")
    cols = [c for c, _ in counts]
    if idc not in cols:
        idc = best_column(counts)
    others = [c for c in cols if c != idc]
    chosen = [c for c in (values.get("columns") or ()) if c in others]
    if "id_column" in p:
        p["id_column"]["options"] = [[f"{c} · {n:,} matched", c] for c, n in counts]
        p["id_column"]["value"] = idc
    if "columns" in p:
        p["columns"]["options"] = [[c, c] for c in others]
        p["columns"]["value"] = chosen
    n_match = dict(counts).get(idc, 0) if idc else 0
    adata_cols = set(map(str, adata.var.columns))
    state["gene_info"] = {
        "name": name, "n_rows": int(len(table)), "n_columns": int(len(table.columns)), "total": int(adata.n_vars),
        "matched": int(n_match), "exists": [c for c in others if c in adata_cols],
        "preview": {"columns": [idc, *chosen], "rows": _preview(adata, table, key, idc, chosen) if n_match else []},
    }
    if reason.startswith("Cannot use "):
        state["reason"] = f"Can't read {name} · {reason.split(': ', 1)[-1]}"
    elif not n_match:
        state["reason"] = NO_MATCH
    elif not chosen:
        state["reason"] = NO_COLUMNS
    return state


def legacy(entry):
    """A History entry of this app's earlier step Attach gene info (its description, params ``match_on`` and
    ``if_exists``, ``added_from``, a hosted table's ``source``) as sclab's step records one, to replay it."""
    if not isinstance(entry, dict) or entry.get("step") != LEGACY_TITLE:
        return entry
    params = dict(entry.get("params") or {})
    for old, new in (("match_on", "key"), ("if_exists", "on_conflict")):
        if old in params:
            params.setdefault(new, params.pop(old))
    params.pop("added_from", None)
    params.pop("source", None)
    return {**entry, "step": TITLE, "params": params}


def done(entry: dict | None) -> str | None:
    """The run's toast: "Attached 3 columns to 18,204 genes"."""
    p = (entry or {}).get("params") or {}
    added, matched = p.get("added"), p.get("matched")
    if not isinstance(added, list) or not isinstance(matched, int):
        return None
    n = len(added)
    return f"Attached {n:,} column{'' if n == 1 else 's'} to {matched:,} gene{'' if matched == 1 else 's'}"


# ---------------------------------------------------------------- Citations: hosted tables' references


def _history(adata) -> list[dict]:
    try:
        from sclab import read_step_history

        return [dict(e) for e in read_step_history(adata)]
    except Exception:  # noqa: BLE001
        return []


def data_refs(adata, hosted: dict | None = None) -> list[dict]:
    """The references of the hosted gene tables the dataset's successful Attach gene info runs used, once each, in
    History order, as Citations' Data entries. A run's table is told by its file's fingerprint (``path_sha256``) in
    ``hosted`` (the app's Files metadata: {sha256: {id, name, source, license, citation, url, ...}}), and its alias
    table by the fingerprint in its library path (``aliases``: ``…/files/<sha256>/<name>``); an entry of the earlier
    step carries its own ``source``. sclab dev113 records one entry per genome: each genome's release is its own
    reference, one release read by several runs (or by a run's gene info and aliases) is listed once."""
    out, seen = [], set()
    for i, e in enumerate(_history(adata)):
        if (e.get("status") or "success") != "success" or str(e.get("step") or "").strip().lower().replace(" ", "_") != STEP:
            continue
        p = e.get("params") or {}
        if isinstance(p.get("source"), dict):
            found = [p["source"]]
        else:
            m = _LIB_SHA.search(str(p.get("aliases") or ""))
            found = [(hosted or {}).get(sha) for sha in (p.get("path_sha256"), m.group(1) if m else None) if sha]
        keys = set()
        for src in found:
            if not isinstance(src, dict) or not str(src.get("citation") or "").strip():
                continue
            key = f"gene-info-{src.get('id') or src.get('name')}"
            if key in keys:  # the run's gene info and aliases of one release
                continue
            keys.add(key)
            if key in seen:
                for r in out:
                    if r["key"] == key:
                        r["used_by"].append({"index": i, "parent": None, "step": e.get("step"), "slot": e.get("slot"),
                                             "slot_label": e.get("slot_label"), "option": None})
                continue
            seen.add(key)
            out.append(_ref(key, src, i, e))
    return out


_LIB_SHA = re.compile(r"(?:^|/)files/([0-9a-f]{64})/[^/]+$")  # a Files library path (files.ts libRef)


def _ref(key: str, src: dict, i: int, e: dict) -> dict:
    citation = str(src.get("citation") or "").strip()
    name = str(src.get("name") or src.get("id") or "Gene info")
    url = str(src.get("url") or "") or None
    m = re.search(r"\b(19|20)\d\d\b", citation)
    year = int(m.group(0)) if m else None
    bib = {"title": "{" + name + "}", "howpublished": src.get("source"), "year": str(year) if year else None,
           "url": url, "note": citation}
    bibtex = "@misc{" + key + ",\n" + ",\n".join(f"  {k} = {{{v}}}" for k, v in bib.items() if v) + "\n}"
    tags = [("TY", "DATA"), ("TI", name), ("PB", src.get("source")), ("PY", str(year) if year else None),
            ("UR", url), ("N1", citation)]
    ris = "\n".join(f"{t}  - {v}" for t, v in tags if v) + "\nER  - "
    return {"key": key, "kind": "dataset", "section": "data", "text": citation, "bibtex": bibtex, "ris": ris,
            "doi": None, "url": url, "year": year, "title": name, "authors_short": str(src.get("source") or ""),
            "used_by": [{"index": i, "parent": None, "step": e.get("step"), "slot": e.get("slot"),
                         "slot_label": e.get("slot_label"), "option": None}],
            "legacy": False}


# ---------------------------------------------------------------- gene aliases and genomes (sclab 0.5.0.dev113)
# specs gene-aliases.md §1, §2: the panel's blocks, one per genome of the dataset's reference. A dropped file's role is
# read from its content (:func:`sniff_file`: a GFF / GTF or a gene table is gene info; VEuPathDB's _GeneAliases.txt or a
# long alias table is aliases); the match line is a dry run of sclab's attach_gene_info with the alias table, limited to
# the genome's genes (:func:`check`). sclab's step limits a run to a genome by a boolean var column (``genes``):
# :func:`assign` gives each genome's genes and the rule they come by (id patterns, gene table, one genome); a run
# writes the rule's column (:func:`prepare`) and records the rule (``genome_rule``) so a replay writes it again.

_ALIASES: dict = {}  # the last alias table read: {"key": file version, "table"}
_SNIFF_BYTES = 64 * 1024


def _head(path: str) -> str:
    with open(path, "rb") as f:
        raw = f.read(_SNIFF_BYTES)
    if raw[:2] == b"\x1f\x8b":
        with gzip.open(path, "rb") as f:
            raw = f.read(_SNIFF_BYTES)
    return raw.decode("utf-8", errors="replace").removeprefix("\ufeff")


def _is_annotation_head(head: str) -> bool:
    for line in head.splitlines():
        if line.startswith("##gff-version"):
            return True
        if not line or line[:1] == "#":
            continue
        cols = line.split("\t")
        return len(cols) >= 9 and ("=" in cols[8] or '"' in cols[8])
    return False


def _alias_format(name: str, head: str) -> str | None:
    """"long" (a header with ``alias`` and ``gene_id``), "veupathdb" (``*_GeneAliases.txt``: no header, tab-separated
    ids), or None (not an alias table)."""
    first = next((ln for ln in head.splitlines() if ln.strip()), "")
    cols = first.rstrip("\r").split("\t")
    if {"alias", "gene_id"} <= set(cols):
        return "long"
    if re.search(r"_GeneAliases\.txt(\.gz)?$", name, re.IGNORECASE):
        return "veupathdb"
    return None


_STEM_RE = re.compile(r"^([A-Za-z][A-Za-z0-9]*)-([0-9][^_/\\]*)_([^/\\]+)$")
_STEM_END = re.compile(r"(?:_GeneAliases\.txt|\.(?:genes|aliases)\.tsv|\.meta\.json|\.gff3?|\.gtf)(?:\.gz)?$", re.IGNORECASE)


def _stem(name: str) -> dict:
    """{source, release, genome} of a hosted / VEuPathDB file name ("PlasmoDB-72_Pfalciparum3D7_GeneAliases.txt"), as
    sclab reads its stems (its own parser is private; mirrored as geneInfoRecords.ts stemParts); {} if not one."""
    m = _STEM_RE.match(_STEM_END.sub("", os.path.basename(name or "")))
    return {"source": m.group(1), "release": m.group(2), "genome": m.group(3)} if m else {}


def read_aliases(path: str):
    """sclab's read_gene_aliases, kept for the same file version."""
    from sclab.genomes import read_gene_aliases

    key = _version(path)
    if _ALIASES.get("key") != key:
        _ALIASES.clear()
        _ALIASES.update(key=key, table=read_gene_aliases(path))
    return _ALIASES["table"]


def sniff_file(path: str, name: str | None = None) -> dict:
    """A dropped file's role, read from its content: ``{"role": "gene_info" | "aliases" | None, "format" ("gff",
    "table", "long", "veupathdb"), "n" (genes; for aliases the old ids: kind ``old_id``, else every alias), "source",
    "release", "genome" (the file name's stem, "" if none), "error"}``. A GFF / GTF is read with sclab's
    read_gene_annotation (gene features); a table needs an id column (read_gene_table)."""
    name = name or os.path.basename(path)
    stem = _stem(name)
    out = {"role": None, "format": None, "n": None, "source": stem.get("source", ""), "release": stem.get("release", ""),
           "genome": stem.get("genome", ""), "error": None}
    try:
        head = _head(path)
        fmt = _alias_format(name, head)
        if fmt:
            t = read_aliases(path)
            kinds = t["kind"].astype(object)
            old = t.loc[kinds == "old_id", "alias"]
            n = int((old if len(old) else t["alias"]).nunique())
            if not n:
                raise ValueError("no aliases")
            if not out["genome"]:
                g = t["genome"].dropna()
                out["genome"] = str(g.iloc[0]) if len(g) else ""
            if not out["release"]:
                r = t["source_release"].dropna()
                out["release"] = str(r.iloc[0]) if len(r) else ""
            if not out["source"]:
                s = t["source"].dropna()
                out["source"] = str(s.iloc[0]) if len(s) else ""
            return {**out, "role": "aliases", "format": fmt, "n": n}
        if _is_annotation_head(head) or GFF.search(name):
            df = _read(path, None, "gene", location=False)
            return {**out, "role": "gene_info", "format": "gff", "n": int(len(df))}
        from sclab.genomes import read_gene_table

        try:
            t = read_gene_table(path)
        except (ValueError, KeyError):
            t = None
        if t is not None and "gene_id" in t.columns:
            return {**out, "role": "gene_info", "format": "table", "n": int(t["gene_id"].nunique())}
        # any other table (its ID column is picked in the panel, as before): a header, two columns, a row
        from sclab.io import read_table

        t = read_table(path)
        if t.shape[1] < 2 or not len(t):
            raise ValueError("not a gene table")
        return {**out, "role": "gene_info", "format": "table", "n": int(len(t))}
    except (OSError, UnicodeError) as e:
        return {**out, "error": _error_text(e)}
    except (ValueError, KeyError, ImportError):
        return {**out, "error": "not gene info"}


def _data_names(adata, key: str | None):
    import pandas as pd

    return pd.Index((adata.var_names if key is None else adata.var[key]).astype(str))


_GUARD = "(?<![A-Za-z0-9])"  # sclab.genomes' id pattern guard (count_matches: searched, no version stripping)
MULTI_IDS = 10  # "4 genes match 2 genomes · skipped": the IDs in the tooltip, at most


def _pattern_re(patterns) -> re.Pattern | None:
    """One regex for id patterns ({"prefix"} or {"regex"}) as sclab matches them (a prefix then a digit; searched,
    guarded by no letter or digit before); None without patterns."""
    bodies = [re.escape(p["prefix"]) + r"\d" if p.get("prefix") else p["regex"] for p in patterns or [] if p.get("prefix") or p.get("regex")]
    return re.compile(_GUARD + "(?:" + "|".join(f"(?:{b})" for b in bodies) + ")") if bodies else None


def _matches(names, patterns):
    import numpy as np

    rx = _pattern_re(patterns)
    return np.zeros(len(names), dtype=bool) if rx is None else np.fromiter((bool(rx.search(n)) for n in names), bool, len(names))


def _plain(patterns) -> list[dict]:
    return [{k: p[k]} for p in patterns or [] for k in ("prefix", "regex") if p.get(k)]


def _patterns_of(reg, genome_id: str) -> list[dict]:
    """A genome's id patterns; a genome without its own (a named assembly) has its organism's organism-level ones."""
    g = next((x for x in reg.genomes if x["id"] == genome_id), None)
    if g is None:
        return []
    if g.get("id_patterns"):
        return _plain(g["id_patterns"])
    return _plain([p for x in reg.genomes if x.get("organism_level") and x.get("organism") == g.get("organism") for p in x.get("id_patterns") or []])


def rule_mask(names, rule: dict):
    """The genes (a boolean array over ``names``) of a genome by its recorded rule (``genome_rule``): by "pattern" its
    id patterns; by "table" the genes its gene table had (``genes``); "all" (one genome) every gene but those another
    library genome's patterns match (``others``) and not its own; less ``skip`` (extras, genes in two genomes)."""
    import numpy as np

    names = [str(n) for n in names]
    by = rule.get("by")
    if by == "pattern":
        m = _matches(names, rule.get("patterns"))
    elif by == "table":
        have = set(map(str, rule.get("genes") or []))
        m = np.fromiter((n in have for n in names), bool, len(names))
    elif by == "all":
        m = ~(_matches(names, rule.get("others")) & ~_matches(names, rule.get("patterns")))
    else:
        m = np.zeros(len(names), dtype=bool)
    skip = set(map(str, rule.get("skip") or []))
    if skip:
        m &= np.fromiter((n not in skip for n in names), bool, len(names))
    return m


def _column_name(rule: dict) -> str:
    return str(rule.get("column") or "genome_" + re.sub(r"[^A-Za-z0-9_.-]+", "_", str(rule.get("genome", "")).split(":")[-1]))


def write_rule_column(adata, rule: dict) -> str:
    """The rule's genes as a boolean var column (sclab's ``genes``; replaced if there): its name."""
    col = _column_name(rule)
    adata.var[col] = rule_mask(adata.var_names, rule)
    return col


def record_rule(processor, index: int, rule: dict) -> None:
    """History entry ``index`` (an Attach gene info run) with its ``genome_rule``: sclab records only its step's
    params, and a replay drops others (so it is set again after one: :func:`replay_rules`)."""
    entry = processor.step_history[index]
    entry["params"] = {**entry["params"], "genome_rule": rule}
    processor._sync_step_history()


def replay_columns(adata, entries) -> list:
    """Before a replay: the columns of the entries' genome rules written (a replay runs sclab's step, which reads the
    column; the entry keeps the rule). The rules in the order of the successful entries (None for others)."""
    out = []
    for e in entries:
        if (e.get("status") or "success") != "success":
            continue
        rule = (e.get("params") or {}).get("genome_rule") if e.get("step") == TITLE else None
        if rule:
            write_rule_column(adata, rule)
        out.append(rule)
    return out


def replay_rules(processor, start: int, rules: list) -> None:
    """After a replay: the replayed entries from ``start`` (in the order of ``rules``) with their genome rules again."""
    history = processor.step_history
    for i, rule in enumerate(rules):
        if rule and start + i < len(history) and history[start + i].get("step") == TITLE:
            record_rule(processor, start + i, rule)


def assign(adata, doc, reference: str | None, gene_tables: dict | None = None, genome: str | None = None) -> dict:
    """The genes of each genome block (specs gene-aliases.md, "Genes per genome"): two or more components of the
    user's reference: each by its id patterns (its own, else its organism's), else by its gene table
    (``gene_tables``, sclab's assign_components on that component alone); extras and genes of two genomes skipped.
    One genome (a one-component reference, else ``genome``): every gene but those another library genome's patterns
    match, and the extras. ``{"components": [{"component", "n_genes", "by" ("pattern" | "table" | "all" | "column" |
    None), "mask_column" (a boolean var column holding exactly its genes, else None), "rule" (the run's
    ``genome_rule``; None: all genes)}], "none" (genes of no genome), "multi": {"n", "ids" (at most MULTI_IDS)}}``.
    Without either: one entry, component None, every gene."""
    import numpy as np
    import pandas as pd

    from . import genomes as gw

    n = int(adata.n_vars)
    names = [str(x) for x in adata.var_names]
    everything = {"components": [{"component": None, "n_genes": n, "by": None, "mask_column": None, "rule": None}], "none": 0, "multi": {"n": 0, "ids": []}}
    reg = gw.registry(doc if isinstance(doc, dict) else {}) or gw._g().presets()
    ref = next((r for r in reg.references if r["id"] == reference), None) if reference else None
    comps = [c["genome"] for c in ref["components"]] if ref else ([genome] if genome else [])
    if not comps:
        return everything
    extras = {str(g) for x in (ref.get("extras") or []) for g in x.get("genes") or []} if ref else set()
    is_extra = np.fromiter((x in extras for x in names), bool, n)
    rules: dict[str, dict] = {}
    hits: dict[str, np.ndarray] = {}
    if len(comps) == 1:
        g = comps[0]
        own = _patterns_of(reg, g)
        org = next((x.get("organism") for x in reg.genomes if x["id"] == g), None)
        others = []
        for x in reg.genomes:
            if x["id"] != g and x.get("organism") != org:
                others += [p for p in _plain(x.get("id_patterns")) if p not in own and p not in others]
        rules[g] = {"genome": g, "by": "all", "patterns": own, "others": others, "skip": []}
        hits[g] = rule_mask(names, rules[g])
    else:
        tables = {k: v for k, v in (gene_tables or {}).items() if v is not None}
        for g in comps:
            pats = _patterns_of(reg, g)
            if pats:
                rules[g] = {"genome": g, "by": "pattern", "patterns": pats, "skip": []}
                hits[g] = _matches(names, pats)
            elif g in tables:
                s = gw._g().assign_components(adata.var_names, {"id": ref["id"], "components": [{"genome": g, "annotation": None}], "extras": []}, reg, gene_tables={g: tables[g]})
                hits[g] = (s == g).to_numpy(dtype=bool)
                rules[g] = {"genome": g, "by": "table", "genes": [names[i] for i in np.flatnonzero(hits[g])], "skip": []}
            else:
                rules[g] = {"genome": g, "by": None, "skip": []}
                hits[g] = np.zeros(n, dtype=bool)
    count = sum(h.astype(int) for h in hits.values())
    multi = (count > 1) & ~is_extra
    bools = [c for c in adata.var.columns if pd.api.types.is_bool_dtype(adata.var[c])]
    out = []
    covered = np.zeros(n, dtype=bool)
    for g in comps:
        skip = hits[g] & (multi | is_extra)
        rules[g]["skip"] = [names[i] for i in np.flatnonzero(skip)]
        m = hits[g] & ~skip
        covered |= m
        rules[g]["column"] = _column_name(rules[g])
        col = next((c for c in bools if c != rules[g]["column"] and np.array_equal(adata.var[c].to_numpy(dtype=bool), m)), None)
        whole = len(comps) == 1 and bool(m.all())
        out.append({"component": g, "n_genes": int(m.sum()), "by": "column" if col and not whole else rules[g]["by"],
                    "mask_column": col, "rule": None if whole else rules[g]})
    ids = [names[i] for i in np.flatnonzero(multi)]
    return {"components": out, "none": int((~covered & ~multi).sum()), "multi": {"n": len(ids), "ids": ids[:MULTI_IDS]}}


def check(adata, path: str, aliases: str | None = None, rule: dict | None = None, key: str | None = None,
          id_column: str | None = None) -> dict:
    """The match line of a genome block: a dry run of sclab's attach_gene_info (``inplace=False``) of gene info
    ``path`` with the alias table ``aliases`` on the genes of ``component``: ``{"matched" (same + renamed with gene
    info), "total" (the genome's genes), "status_counts" (None without aliases), "error"}``."""
    from sclab.tools.annotate import attach_gene_info

    key = _key(adata, key)
    try:
        if is_table(path):
            from sclab.genomes import read_gene_table

            try:
                table = read_gene_table(path).rename(columns={"gene_name": "symbol"})
            except (ValueError, KeyError):  # a table of other columns: as the step reads it
                from sclab.io import read_table

                table = read_table(path)
            if id_column is None and "gene_id" in table.columns:
                table = table.set_index("gene_id")
        else:
            table = _read(path, None, "gene", location=False)
        ali = read_aliases(aliases) if aliases else None
        s = attach_gene_info(adata, table, key=key, id_column=id_column or None, columns=[], on_conflict="replace",
                             inplace=False, aliases=ali,
                             genes=None if not rule else rule_mask(adata.var_names, rule))
    except (OSError, ImportError, ValueError, KeyError) as e:
        return {"matched": 0, "total": 0, "status_counts": None, "error": _error_text(e)}
    return {"matched": int(s["matched"]), "total": int(s["total"]), "status_counts": s.get("status_counts"), "error": None}
