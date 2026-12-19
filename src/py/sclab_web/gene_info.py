"""Gene info (docs/contracts/gene-info.md): gene tables made from a GFF3 / GTF file, and the step Attach gene info.

- Make gene table (file-level, no History): :func:`scan` reads a GFF3 or GTF file once (plain or gzip, streamed) for
  its feature types with their counts and, per type, its attributes with how often each is filled and a sample value;
  :func:`table` builds the table of one feature type: an ID attribute (the first row of a repeated ID kept), chosen
  attributes as columns, optionally the location (seqid, start, end, strand). :func:`preview` gives its first rows and
  the repeats, :func:`make` the whole table as TSV text (the app saves it to Files). GFF3 attributes are ``key=value``
  pairs, URL-escaped (decoded here); GTF attributes ``key "value";`` (a repeated key's values joined with ","). The
  format is told by the attribute column, not the file name.
  sclab has ``sclab.io.read_gene_annotation`` (fixed columns: symbol, biotype, description; its own id rules); the
  dialog needs any attribute as the ID and as a column, with fill rates and repeats, so the reading is done here
  (to upstream: an attribute scan and a reader taking the ID attribute and columns).
- Attach gene info (a step: History, replay, code): a gene table's columns added to ``var``. Its rows are matched on
  the table's ID column to the gene ids (var_names) or a names column of ``var`` ("Match on"); ids are compared as
  given and with versions stripped (``ENSG….12``) on both sides, the match covering more genes wins; a repeated ID
  takes its first row. A column ``var`` already has is replaced, kept beside as ``<name>_2`` (``_3``, ...) or skipped
  ("If a column exists"). Unmatched genes get empty values (None). The run records ``matched``, ``total``, ``added``
  (the var columns written) and ``strip_version``. ``source``: a hosted table's name, license and citation, set by
  the app when such a table is picked; its citation is listed in Citations (:func:`data_refs`).
  sclab's ``attach_gene_info`` matches on the index or a ``symbol`` column, whichever covers more, and refuses an
  existing column: the user's ID column, match column and the three modes are done here (to upstream).

Pure Python plus numpy / pandas; no JS / Pyodide imports (runs in the browser and in a kernel).
"""

from __future__ import annotations

import gzip
import io
import os
import re
from urllib.parse import unquote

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

_GTF_ATTR = re.compile(r'\s*([^\s;]+)\s+(?:"([^"]*)"|([^;]*?))\s*(?:;|$)')
_VERSION = re.compile(r"\.\d+(_PAR_Y)?$")  # GENCODE: ENSG….15_PAR_Y


# ---------------------------------------------------------------- GFF3 / GTF


def parse_attributes(text: str, gff3: bool) -> dict:
    """The attribute column of a GFF3 (``key=value;``, URL-escaped) or GTF (``key "value";``) line, as a dict of
    text. GTF: a repeated key's values joined with ","."""
    attrs: dict[str, str] = {}
    if gff3:
        for item in text.split(";"):
            key, sep, value = item.strip().partition("=")
            if sep and key:
                attrs[unquote(key.strip())] = unquote(value.strip())
        return attrs
    for m in _GTF_ATTR.finditer(text):
        key = m.group(1)
        value = m.group(2) if m.group(2) is not None else m.group(3)
        attrs[key] = f"{attrs[key]},{value}" if key in attrs else value
    return attrs


def _is_gff3(attr_text: str) -> bool:
    return "=" in attr_text.split(";", 1)[0]


class _Reader:
    """A GFF3 / GTF file's lines (gzip by its magic bytes), the bytes of the file read so far in ``done``."""

    def __init__(self, path: str):
        self.size = os.path.getsize(path)
        self.raw = open(path, "rb")  # noqa: SIM115 - closed in close()
        gz = self.raw.read(2) == b"\x1f\x8b"
        self.raw.seek(0)
        stream = gzip.GzipFile(fileobj=self.raw) if gz else self.raw
        self.text = io.TextIOWrapper(stream, encoding="utf-8", errors="replace", newline="")

    @property
    def done(self) -> int:
        return self.raw.tell()

    def records(self, progress=None, every: int = 20_000):
        """``(type, seqid, start, end, strand, attribute text)`` per data line; stops at ``##FASTA``."""
        for i, line in enumerate(self.text):
            if progress is not None and i % every == 0:
                progress(self.done, self.size)
            if not line or line[0] == "#":
                if line.startswith("##FASTA"):
                    break
                continue
            cols = line.rstrip("\r\n").split("\t")
            if len(cols) < 9:
                continue
            yield cols[2], cols[0], cols[3], cols[4], cols[6], cols[8]
        if progress is not None:
            progress(self.size, self.size)

    def close(self):
        self.text.close()
        self.raw.close()


def _version(path: str) -> tuple:
    st = os.stat(path)
    return (os.path.abspath(path), st.st_size, st.st_mtime_ns)


_SCAN: dict = {}  # the last scan: {"key", "out"}
_ROWS: dict = {}  # the last feature's rows: {"key", "rows"}
_ROWS_MAX = 500_000  # more rows than this are read again for each preview instead of kept


def scan(path: str, progress=None) -> dict:
    """A GFF3 / GTF file's feature types and their attributes (one pass; kept for the same file version).

    Returns ``{"name", "size", "format" ("gff3" or "gtf"), "features": [{"type", "count"}] (most rows first),
    "default_feature" ("gene" when there is one, else the most common), "attributes": {type: [{"key", "filled" (the
    share of the type's rows with a value), "sample" (the first value)}]} (in the order first seen), "id_default":
    {type: key}}``. ValueError (NO_FEATURES) without a data line."""
    key = _version(path)
    if _SCAN.get("key") == key:
        return _SCAN["out"]
    counts: dict[str, int] = {}
    filled: dict[str, dict[str, int]] = {}
    sample: dict[str, dict[str, str]] = {}
    gff3 = None
    r = _Reader(path)
    try:
        for ftype, _seqid, _start, _end, _strand, attr_text in r.records(progress):
            if gff3 is None:
                gff3 = _is_gff3(attr_text)
            counts[ftype] = counts.get(ftype, 0) + 1
            f, s = filled.setdefault(ftype, {}), sample.setdefault(ftype, {})
            for k, v in parse_attributes(attr_text, gff3).items():
                if v == "":
                    continue
                f[k] = f.get(k, 0) + 1
                s.setdefault(k, v)
    finally:
        r.close()
    if not counts:
        raise ValueError(NO_FEATURES)
    features = sorted(({"type": t, "count": n} for t, n in counts.items()), key=lambda x: -x["count"])
    attributes = {
        t: [{"key": k, "filled": n / counts[t], "sample": sample[t][k]} for k, n in filled[t].items()]
        for t in counts
    }
    out = {
        "name": os.path.basename(path),
        "size": int(os.path.getsize(path)),
        "format": "gff3" if gff3 else "gtf",
        "features": features,
        "default_feature": "gene" if "gene" in counts else features[0]["type"],
        "attributes": attributes,
        "id_default": {t: _id_default(a) for t, a in attributes.items()},
    }
    _SCAN.update(key=key, out=out)
    return out


def _id_default(attrs: list[dict]) -> str | None:
    full = {a["key"] for a in attrs if a["filled"] >= 0.99}
    for k in _ID_PREF:
        if k in full:
            return k
    return max(attrs, key=lambda a: a["filled"])["key"] if attrs else None


def _rows(path: str, feature: str, progress=None) -> list:
    """The rows of ``feature``: ``(seqid, start, end, strand, attrs)``; kept for the next call on the same file
    version and feature (up to _ROWS_MAX)."""
    key = (*_version(path), feature)
    if _ROWS.get("key") == key:
        return _ROWS["rows"]
    rows, gff3 = [], None
    r = _Reader(path)
    try:
        for ftype, seqid, start, end, strand, attr_text in r.records(progress):
            if gff3 is None:
                gff3 = _is_gff3(attr_text)
            if ftype == feature:
                rows.append((seqid, start, end, strand, parse_attributes(attr_text, gff3)))
    finally:
        r.close()
    _ROWS.clear()
    if len(rows) <= _ROWS_MAX:
        _ROWS.update(key=key, rows=rows)
    return rows


def _clean_cell(v) -> str:
    return "" if v is None else str(v).replace("\t", " ").replace("\r", " ").replace("\n", " ")


def table(path: str, feature: str, id_from: str, columns=(), location: bool = False, progress=None) -> dict:
    """The gene table of ``feature``'s rows: ``{"header", "rows" (lists of text, "" when not filled), "repeats" (rows
    whose ID came before: the first row is kept), "no_id" (rows without the ID attribute, left out)}``. The header:
    ``id_from``, ``columns`` (other attributes; the ID itself left out), then LOCATION when ``location``."""
    if not id_from:
        raise ValueError(NO_ID)
    columns = [c for c in dict.fromkeys(columns or ()) if c != id_from]
    header = [id_from, *columns, *(LOCATION if location else ())]
    out, seen, repeats, no_id = [], set(), 0, 0
    for seqid, start, end, strand, attrs in _rows(path, feature, progress):
        gid = attrs.get(id_from)
        if not gid:
            no_id += 1
            continue
        if gid in seen:
            repeats += 1
            continue
        seen.add(gid)
        row = [gid, *(attrs.get(c, "") for c in columns)]
        if location:
            row += [seqid, start, end, strand]
        out.append([_clean_cell(v) for v in row])
    return {"header": header, "rows": out, "repeats": repeats, "no_id": no_id}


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


# ---------------------------------------------------------------- matching


def _strip(values):
    import pandas as pd

    return pd.Index(pd.Index(values).astype(str).str.replace(_VERSION, r"\1", regex=True))


def match(keys, ids) -> tuple:
    """Positions in ``ids`` (a table's ID column) of each of ``keys`` (the genes), -1 where none: ``(positions,
    strip_version)``. A repeated ID takes its first row; missing IDs match nothing. As given, then with versions
    stripped on both sides; the second only when it matches more."""
    import numpy as np
    import pandas as pd

    ids = pd.Series(ids, dtype=object).reset_index(drop=True)
    keys = pd.Index(pd.Series(keys, dtype=object).astype(str))
    ok = ids.notna() & (ids.astype(str) != "")
    best = (np.full(len(keys), -1, dtype=np.int64), False, 0)
    for strip in (False, True):
        k = _strip(ids.astype(str)) if strip else pd.Index(ids.astype(str))
        n = _strip(keys) if strip else keys
        first = (~k.duplicated()) & ok.to_numpy()
        if not first.any():
            continue
        where = np.flatnonzero(first)
        pos = k[first].get_indexer(n)
        pos = np.where(pos >= 0, where[np.clip(pos, 0, None)], -1)
        hits = int((pos >= 0).sum())
        if hits > best[2]:
            best = (pos, strip, hits)
    return best[0], best[1]


def _keys(adata, match_on: str | None):
    """The genes as matched: var_names, or var column ``match_on`` as text."""
    var = adata.var
    if match_on and match_on in var.columns:
        s = var[match_on]
        return [None if (x is None or (isinstance(x, float) and x != x)) else str(x) for x in s.tolist()]
    return [str(x) for x in var.index]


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


def free_column(name: str, taken) -> str:
    """``name`` + "_2" (then "_3", ...): Keep both's name for a column ``var`` already has."""
    taken = set(taken)
    n = 2
    while f"{name}_{n}" in taken:
        n += 1
    return f"{name}_{n}"


def plan(var_columns, columns, if_exists: str) -> list[tuple[str, str]]:
    """``(table column, var column)`` for each column to write, after "If a column exists"."""
    taken = set(map(str, var_columns))
    out = []
    for c in columns:
        target = str(c)
        if target in taken:
            if if_exists == "skip":
                continue
            if if_exists == "keep_both":
                target = free_column(target, taken)
        taken.add(target)
        out.append((c, target))
    return out


def attach(adata, table, id_column: str, match_on: str | None = None, columns=None, if_exists: str = "replace") -> dict:
    """Attach ``table``'s ``columns`` (all but the ID by default) to ``adata.var`` (see the module doc). Returns
    ``{"matched", "total", "added" (var columns written), "added_from" (their table columns), "strip_version"}``;
    nothing is written when no gene matched."""
    import numpy as np

    if id_column not in table.columns:
        raise ValueError(f"No column {id_column!r} in the table")
    if columns is None:
        columns = [c for c in table.columns if c != id_column]
    columns = [c for c in columns if c in table.columns and c != id_column]
    pos, strip = match(_keys(adata, match_on), table[id_column].to_numpy(dtype=object))
    hit = pos >= 0
    out = {"matched": int(hit.sum()), "total": int(adata.n_vars), "added": [], "added_from": [],
           "strip_version": bool(strip)}
    if not out["matched"]:
        return out
    for c, target in plan(adata.var.columns, columns, if_exists):
        src = table[c].to_numpy(dtype=object)
        values = src[np.where(hit, pos, 0)].astype(object)
        values[~hit] = None
        values[[v is not None and isinstance(v, float) and v != v for v in values]] = None
        adata.var[target] = values
        out["added"].append(target)
        out["added_from"].append(str(c))
    return out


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
            keys = _keys(step.parent.dataset.adata, params.get("match_on"))
            step.id_counts = (key, [(str(c), int((match(keys, t[c].to_numpy(dtype=object))[0] >= 0).sum()))
                                  for c in t.columns])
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
            keys = _keys(adata, params.get("match_on"))
            pos, _ = match(keys, t[idc].to_numpy(dtype=object))
            hit = pos >= 0
            out["matched"] = int(hit.sum())
            rows = []
            for i in [int(i) for i in hit.nonzero()[0][:PREVIEW_ROWS]]:
                rec = t.iloc[int(pos[i])]
                rows.append([str(adata.var_names[i]), *("" if rec[c] is None or rec[c] != rec[c] else str(rec[c]) for c in cols)])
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
    """The step Attach gene info in a Session (under Processing, next to Attach Metadata)."""
    cls = step_class()
    if cls.description not in session.processor.steps:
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
