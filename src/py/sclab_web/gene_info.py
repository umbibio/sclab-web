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
  ``biotype``, ``description``, ``seqid``, ...) is read as the ID of another pass.
- Attach gene info (a step: History, replay, code): a gene table's columns added to ``var``. Its rows are matched on
  the table's ID column to the gene ids (var_names) or a names column of ``var`` ("Match on"); ids are compared as
  given and with versions stripped (``ENSG….12``) on both sides, the match covering more genes wins; a repeated ID
  takes its first row. A column ``var`` already has is replaced, kept beside as ``<name>_2`` (``_3``, ...) or skipped
  ("If a column exists"). Unmatched genes get empty values (None). The run records ``matched``, ``total``, ``added``
  (the var columns written) and ``strip_version``. ``source``: a hosted table's name, license and citation, set by
  the app when such a table is picked; its citation is listed in Citations (:func:`data_refs`).
  The match and the writing are sclab's ``sclab.tools.annotate.attach_gene_info`` (``key`` = "Match on",
  ``id_column``, ``columns``, ``on_conflict`` = "If a column exists", always passed). The step stays the app's until
  sclab's own Attach Gene Info (GTF / GFF3 only) accepts a table; that one is left out of the session's steps.

Pure Python plus numpy / pandas; no JS / Pyodide imports (runs in the browser and in a kernel).
"""

from __future__ import annotations

import gzip
import os
import re

STEP = "attach_gene_info"
TITLE = "Attach gene info"
SHORT = "Gene info"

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


def _read_attrs(path: str, progress, feature: str, names, id_attr: str | None = None, location: bool = False):
    """The ``feature`` rows' attributes ``names``: ``(ids (the ``id_attr`` values, None where missing), {name: values
    (None where missing)}, location (a DataFrame of seqid, start, end, strand, or None), stats)``. An attribute
    named like one of sclab's own columns is read as the id of another pass."""
    import numpy as np

    plain = [n for n in names if n not in _FIXED]
    df = _read(path, progress, feature, id_attr=id_attr, fields=plain, location=location)
    n, n_f = df.shape[1], len(plain)
    cols = {c: df.iloc[:, n - n_f + i].to_numpy(dtype=object) for i, c in enumerate(plain)}
    loc = df.iloc[:, n - n_f - len(LOCATION) : n - n_f] if location else None
    for c in names:
        if c in _FIXED:
            cols[c] = np.asarray(_read(path, progress, feature, id_attr=c, location=False).index.to_numpy(dtype=object))
    return df.index.to_numpy(dtype=object), {c: cols[c] for c in names}, loc, df.attrs["stats"]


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
    seen), "id_default": {type: key}}``. ``attributes`` has the default feature and every ``feature`` asked for so far
    (each costs a pass over the file; ``feature``: read that type's too). ``"gene"`` is every gene-level type, as
    sclab reads it. ValueError (NO_FEATURES) without a data line."""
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
    }
    _scan_attributes(path, progress, default, out, stats)
    return out


def _scan_attributes(path: str, progress, feature: str, out: dict, stats: dict | None = None) -> None:
    """``feature``'s attributes into ``out``: the fill rates from sclab's stats, the samples from a read of them."""
    if stats is None:
        stats = _read(path, progress, feature, location=False).attrs["stats"]
    keys = list(stats["filled"])
    sample = {}
    if keys:
        _, values, _, _ = _read_attrs(path, progress, feature, keys)
        for k, v in values.items():
            sample[k] = next((str(x) for x in v if not _empty(x)), "")
    attrs = [{"key": k, "filled": stats["filled"][k], "sample": sample.get(k, "")} for k in keys]
    out["attributes"][feature] = attrs
    out["id_default"][feature] = _id_default(attrs)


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
    ``id_from``, ``columns`` (other attributes; the ID itself left out), then LOCATION when ``location``. Read with
    read_gene_annotation (``id_attr``, ``fields``, ``location``); ``repeats`` and ``no_id`` are its stats."""
    import pandas as pd

    if not id_from:
        raise ValueError(NO_ID)
    columns = [c for c in dict.fromkeys(columns or ()) if c != id_from]
    key = (*_version(path), feature, id_from, tuple(columns), bool(location))
    if _TABLE.get("key") == key:
        return _TABLE["out"]
    ids, values, loc, stats = _read_attrs(path, progress, feature, columns, id_attr=id_from, location=location)
    index = pd.Index(ids)
    first = (index.notna() & ~index.duplicated()) & (index != "")
    arrays = [ids, *(values[c] for c in columns)]
    if location:
        arrays += [loc.iloc[:, i].to_numpy(dtype=object) for i in range(len(LOCATION))]
    rows = [[_clean_cell(v) for v in r] for r in zip(*(a[first] for a in arrays))]
    out = {"header": [id_from, *columns, *(LOCATION if location else ())], "rows": rows,
           "repeats": int(stats["repeated_ids"]), "no_id": int(stats["missing_ids"])}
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


# ---------------------------------------------------------------- attaching (sclab.tools.annotate.attach_gene_info)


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


def read_gene_table(path: str):
    """A gene table as text (every column read as str; empty cells missing): .csv, .tsv / .txt and their .gz forms
    by pandas; .xlsx and a plugin's table type by sclab's read_table, its values made text."""
    import pandas as pd

    name = str(path).lower().removesuffix(".gz")
    if name.endswith(".csv"):
        return pd.read_csv(path, dtype=str)
    if name.endswith((".tsv", ".txt")):
        return pd.read_csv(path, sep="\t", dtype=str)
    from sclab.preprocess._add_metadata import read_table

    t = read_table(path)
    t.columns = [str(c) for c in t.columns]
    return t.apply(lambda s: s.map(lambda v: None if v is None or (isinstance(v, float) and v != v) else str(v)))


def _text_table(table):
    """``table`` with missing cells None (not NaN), as a gene table's are."""
    t = table.astype(object)
    return t.where(table.notna(), None)


def _key(adata, match_on: str | None) -> str | None:
    """sclab's ``key``: the var column ``match_on`` when ``adata.var`` has it, else None (the gene ids, var_names)."""
    return match_on if match_on and match_on in adata.var.columns else None


def matched(adata, table, id_column: str, match_on: str | None = None) -> int:
    """How many genes ``table``'s ``id_column`` matches (sclab's attach_gene_info, nothing written)."""
    from sclab.tools.annotate import attach_gene_info

    return int(attach_gene_info(adata, table, key=_key(adata, match_on), id_column=id_column, columns=(),
                                inplace=False)["matched"])


def attach(adata, table, id_column: str, match_on: str | None = None, columns=None, if_exists: str = "replace") -> dict:
    """Attach ``table``'s ``columns`` (all but the ID by default) to ``adata.var`` with sclab's attach_gene_info (see
    the module doc; ``match_on`` is its ``key``, ``if_exists`` its ``on_conflict``). Returns ``{"matched", "total",
    "added" (var columns written), "added_from" (their table columns), "strip_version"}``; nothing is written when no
    gene matched."""
    from sclab.tools.annotate import attach_gene_info

    if id_column not in table.columns:
        raise ValueError(f"No column {id_column!r} in the table")
    if columns is None:
        columns = [c for c in table.columns if c != id_column]
    columns = [c for c in columns if c in table.columns and c != id_column]
    s = attach_gene_info(adata, _text_table(table), key=_key(adata, match_on), id_column=id_column, columns=columns,
                         on_conflict=if_exists)
    return {"matched": int(s["matched"]), "total": int(s["total"]), "added": list(s["added"]),
            "added_from": [str(c) for c in s["columns"]], "strip_version": bool(s["strip_version"])}


def preview_rows(adata, table, id_column: str, columns, match_on: str | None = None) -> tuple[int, list[list[str]]]:
    """``(matched genes, the first PREVIEW_ROWS of them: [gene id, *the columns' values])`` (nothing written)."""
    from sclab.tools.annotate import attach_gene_info

    s = attach_gene_info(adata, _text_table(table), key=_key(adata, match_on), id_column=id_column,
                         columns=[id_column, *columns], on_conflict="replace", inplace=False)
    if not s["matched"]:
        return 0, []
    new = s["var"]
    hit = new[id_column].notna().to_numpy()
    rows = []
    for i in [int(i) for i in hit.nonzero()[0][:PREVIEW_ROWS]]:
        rows.append([str(adata.var_names[i]), *("" if _empty(new[c].iloc[i]) else str(new[c].iloc[i]) for c in columns)])
    return int(s["matched"]), rows


# ---------------------------------------------------------------- the step


def _step_class():
    """The step class (built lazily: sclab is imported on first use)."""
    from sclab.dataset.processor import schema
    from sclab.dataset.processor.step import Step

    def _table(step, params):
        path = params.get("path")
        return step.load_table(path) if path else None

    def _safe_table(step, params):
        try:
            return _table(step, params)
        except (OSError, ImportError, ValueError, KeyError):
            return None

    def _id_counts(step, params) -> list[tuple[str, int]]:
        t = _safe_table(step, params)
        if t is None:
            return []
        key = (step.table_cache[0], params.get("match_on"), step.data_key())
        if step.id_counts[0] != key:
            adata = step.parent.dataset.adata
            step.id_counts = (key, [(str(c), matched(adata, t, c, params.get("match_on"))) for c in t.columns])
        return step.id_counts[1]

    def _id_options(step, params):
        return [(f"{c} · {n:,} matched", c) for c, n in _id_counts(step, params)]

    def _id_default(step, params):
        counts = _id_counts(step, params)
        if not counts:
            return None
        best = max(range(len(counts)), key=lambda i: (counts[i][1], -i))
        return counts[best][0]

    def _match_options(step, params):
        return [(GENE_IDS, None), *((c, c) for c in _text_var_columns(step.parent.dataset.adata))]

    def _others(step, params):
        t = _safe_table(step, params)
        return tuple(str(c) for c in (t.columns if t is not None else ()) if c != params.get("id_column"))

    class AttachGeneInfo(Step):
        """Attach a gene table's columns to ``var`` (see the module docstring)."""

        name = STEP
        description = TITLE
        title = TITLE
        short_label = SHORT
        category = "Processing"
        order = 6  # next to Attach Metadata (5)
        lazy_ok = True  # adds var columns only
        run_button_description = TITLE
        params = [
            schema.File("path", "Table", ("table",), kind="gene_table"),
            schema.Choice("id_column", "ID column", schema.Source(_id_options, "GeneInfoIdColumns"),
                          schema.Source(_id_default, "GeneInfoIdColumn")),
            schema.Choice("match_on", "Match on", schema.Source(_match_options, "GeneInfoMatchOn"), None),
            schema.Choice("columns", "Columns", schema.Source(_others, "GeneInfoColumns"),
                          schema.Source(_others, "GeneInfoColumns"), multiple=True),
            schema.Choice("if_exists", "If a column exists", list(IF_EXISTS), "replace"),
            schema.Data("source", "Source", None),
        ]

        def __init__(self, parent, fixed_params=None):
            self.table_cache = (None, None)  # (file version, table)
            self.id_counts = (None, [])  # ((file version, match_on, data key), [(column, matched)])
            super().__init__(parent, fixed_params)

        def data_key(self):
            var = self.parent.dataset.adata.var
            return (len(var), tuple(map(str, var.columns)))

        def load_table(self, path: str):
            version = _version(path)
            if self.table_cache[0] != version:
                self.table_cache = (None, None)
                self.table_cache = (version, read_gene_table(path))
            return self.table_cache[1]

        def clear_cache(self) -> None:
            self.table_cache = (None, None)
            self.id_counts = (None, [])

        def tool(self, params):
            return ""

        def info(self, params: dict) -> dict | None:
            """The panel's extras: the match, the columns ``var`` already has, the preview of the first matched genes."""
            try:
                t = _table(self, params)
            except (OSError, ImportError, ValueError, KeyError) as e:
                return {"error": _error_text(e), "name": os.path.basename(str(params.get("path") or ""))}
            if t is None:
                return None
            adata = self.parent.dataset.adata
            idc = params.get("id_column")
            cols = [c for c in (params.get("columns") or ()) if c in t.columns and c != idc]
            out = {"name": os.path.basename(str(params.get("path"))), "n_rows": int(len(t)),
                   "n_columns": int(len(t.columns)), "total": int(adata.n_vars), "matched": None,
                   "exists": [str(c) for c in t.columns if c != idc and c in adata.var.columns],
                   "preview": None}
            if idc not in t.columns:
                return out
            out["matched"], rows = preview_rows(adata, t, idc, cols, params.get("match_on"))
            out["preview"] = {"columns": [idc, *cols], "rows": rows}
            return out

        def validate(self, params):
            if not params.get("path"):
                return NO_TABLE
            try:
                t = _table(self, params)
            except (OSError, ImportError, ValueError, KeyError) as e:
                return f"Can't read {os.path.basename(str(params['path']))} · {_error_text(e)}"
            idc = params.get("id_column")
            if not idc or idc not in t.columns:
                return NO_ID
            counts = dict(_id_counts(self, params))
            if not counts.get(idc):
                return NO_MATCH
            if not params.get("columns"):
                return NO_COLUMNS
            return None

        def resolved_params(self, params: dict) -> dict:
            out = super().resolved_params(params)
            out["columns"] = list(out.get("columns") or ())
            self._recorded = out  # the run adds matched, total, added, strip_version
            return out

        def function(self, path, id_column, match_on=None, columns=(), if_exists="replace", source=None):
            ds = self.parent.dataset
            res = attach(ds.adata, self.load_table(path), id_column, match_on, list(columns or ()), if_exists)
            if not res["matched"]:
                raise ValueError(NO_MATCH)
            getattr(self, "_recorded", {}).update(res)  # matched, total, added, added_from, strip_version
            self.broker.publish("dset_var_dataframe_change", ds.adata.var)

        def to_code(self, params: dict) -> str | None:
            return code(params)

        @staticmethod
        def inputs(params: dict, adata) -> list[dict]:
            m = params.get("match_on")
            return [{"location": {"var": [m]}}] if m else []

        @staticmethod
        def outputs(params: dict, adata) -> list[dict]:
            added = params.get("added")
            cols = list(added) if added else [c for c in (params.get("columns") or ())]
            if not cols:
                return []
            name = os.path.basename(str(params.get("path") or ""))
            return [{"kind": "var_columns", "location": {"var": cols}, "title": f"Gene info from {name}"}]

    return AttachGeneInfo


def _error_text(e: BaseException) -> str:
    if isinstance(e, OSError) and e.strerror:
        return e.strerror
    msg = str(e.args[0] if isinstance(e, KeyError) and e.args else e).strip() or type(e).__name__
    return msg.split("\n")[0]


def _q(s) -> str:
    return repr(str(s))


def code(params: dict) -> str:
    """Python reproducing a run (pandas only): the table read, matched on its ID column, the columns written."""
    path = params.get("path") or ""
    idc = params.get("id_column")
    m = params.get("match_on")
    sep = "," if re.search(r"\.csv(\.gz)?$", str(path), re.IGNORECASE) else "\t"
    strip = bool(params.get("strip_version"))
    lines = ["import pandas as pd", ""]
    if re.search(r"\.xlsx$", str(path), re.IGNORECASE):
        lines.append(f"gene_info = pd.read_excel({_q(path)}, dtype=str)")
    else:
        lines.append(f"gene_info = pd.read_csv({_q(path)}, sep={sep!r}, dtype=str)")
    lines.append(f"gene_info = gene_info.dropna(subset=[{_q(idc)}])")
    ids = f"gene_info[{_q(idc)}]"
    keys = f"adata.var[{_q(m)}].astype(str)" if m else "adata.var_names.astype(str)"
    if strip:
        version = r'r"\.\d+(_PAR_Y)?$", r"\1"'
        lines.append(f"gene_info.index = {ids}.str.replace({version}, regex=True)  # versions stripped")
        lines.append(f"keys = pd.Index({keys}).str.replace({version}, regex=True)")
    else:
        lines.append(f"gene_info.index = {ids}")
        lines.append(f"keys = pd.Index({keys})")
    lines.append("gene_info = gene_info[~gene_info.index.duplicated()]  # a repeated ID: its first row")
    added, sources = params.get("added"), params.get("added_from")
    if isinstance(added, list) and isinstance(sources, list) and len(added) == len(sources):
        pairs = list(zip(sources, added))
    else:  # not run yet: as Replace would write them
        pairs = [(c, c) for c in params.get("columns") or ()]
    for c, target in pairs:
        lines.append(f"adata.var[{_q(target)}] = gene_info[{_q(c)}].reindex(keys).to_numpy()")
    return "\n".join(lines)


_CLASS = None


def step_class():
    global _CLASS
    if _CLASS is None:
        _CLASS = _step_class()
    return _CLASS


def add_steps(session) -> None:
    """The step Attach gene info in a Session (under Processing, next to Attach Metadata). sclab's own Attach Gene
    Info (same ``name``, takes a GTF / GFF3, not a table) is taken out of the session's steps: the app has this one."""
    steps = session.processor.steps
    for description, st in list(steps.items()):
        if getattr(st, "name", None) == STEP and description != TITLE:
            del steps[description]
    cls = step_class()
    if cls.description not in steps:
        session.processor.add_steps({"Processing": [cls]})


def done(entry: dict | None) -> str | None:
    """The run's toast: "Attached 3 columns to 18,204 genes"."""
    p = (entry or {}).get("params") or {}
    added, matched = p.get("added"), p.get("matched")
    if not isinstance(added, list) or not isinstance(matched, int):
        return None
    n = len(added)
    return f"Attached {n:,} column{'' if n == 1 else 's'} to {matched:,} gene{'' if matched == 1 else 's'}"


def find(session):
    """The session's Attach gene info step, or None."""
    return (session.processor.steps or {}).get(TITLE) if session is not None else None


def panel(session, state: dict) -> dict:
    """``state["gene_info"]``: the step's extras for its panel (Step.info on the resolved values)."""
    step = find(session)
    if step is None:
        return state
    values = {k: v.get("value") for k, v in (state.get("params") or {}).items()}
    try:
        state["gene_info"] = info = step.info(values)
    except Exception as e:  # noqa: BLE001 - the panel still shows; the reason says what's wrong
        state["gene_info"] = info = {"error": _error_text(e), "name": os.path.basename(str(values.get("path") or ""))}
    if info and info.get("error"):  # before a param's "not found" (its options are gone with the table)
        state["reason"] = f"Can't read {info.get('name')} · {info['error']}"
    return state


# ---------------------------------------------------------------- Citations: hosted tables' references


def _history(adata) -> list[dict]:
    try:
        from sclab import read_step_history

        return [dict(e) for e in read_step_history(adata)]
    except Exception:  # noqa: BLE001
        return []


def data_refs(adata) -> list[dict]:
    """The references of the hosted gene tables the dataset's successful Attach gene info runs used (their recorded
    ``source`` with a citation), once each, in History order, as Citations' Data entries."""
    out, seen = [], set()
    for i, e in enumerate(_history(adata)):
        if (e.get("status") or "success") != "success" or str(e.get("step") or "").strip().lower().replace(" ", "_") != STEP:
            continue
        src = (e.get("params") or {}).get("source")
        if not isinstance(src, dict) or not str(src.get("citation") or "").strip():
            continue
        key = f"gene-info-{src.get('id') or src.get('name')}"
        if key in seen:
            for r in out:
                if r["key"] == key:
                    r["used_by"].append({"index": i, "parent": None, "step": e.get("step"), "slot": e.get("slot"),
                                         "slot_label": e.get("slot_label"), "option": None})
            continue
        seen.add(key)
        out.append(_ref(key, src, i, e))
    return out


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
