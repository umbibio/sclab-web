"""Layer roles: what X and each layer of a file hold, which matrix the analysis reads ("Analyze with") and which holds
the raw counts. Roles are inferred cautiously (``infer_roles``): X alone from its content; otherwise only a layer whose
name and content agree, alone in its role (X and adata.raw never by name); two layouts by content alone (CELLxGENE's:
integer counts in adata.raw and log data in X; integer counts in X next to velocity layers only); the rest stay unset
for the user. An open with no dialog applies the confident ones (``plan``). adata.raw with X's genes is a row too: a
role makes it a layer.

- detection: the kind of X and of each layer, from a sample of rows read cheaply (h5py / zarr slices for a file not
  opened yet, the matrix itself once in memory): "counts" (non-negative integers), "lognorm_reversible" (log1p of
  counts scaled per cell: expm1 of a row divided by its smallest value, or that value over k = 2..5, gives whole
  numbers), "lognorm" (non-negative, non-integer, expm1 row sums near-constant, or under a shared ceiling:
  ``_under_ceiling``; or the same of log2(1 + y), ``log_base`` 2) and "other" (negatives: scaled; normalized but not
  logged: values past 16, row sums themselves near-constant as proportions', or none past 1; or anything else).
  ``dataset.inspect`` reports it (``file_info``) with the inferred roles, for files not saved by sclab with more than
  one matrix or whose X isn't raw counts (the size check's "Layer roles");
- the roles at open (``dataset.open`` / ``view`` / ``load``'s ``roles`` and ``analyze``, ``apply_roles``): each
  matrix is Raw counts, Log-normalized, Scaled or Ignore; Analyze with names the matrix X is: a layer becomes X as a
  reference (nothing is copied; the file's X, if any, is kept as the layer "X_file"). The Raw counts one is the
  counts layer; none: the steps that need counts say so. Recorded in ``adata.uns["sclab"]["web_x_layer"]`` (JSON,
  ``note``; it travels with a snapshot or an export, and the generated code reproduces it, ``code``);
- view only: no matrix to analyze (Decide later; or no X and nothing chosen, nothing recorded): the dataset opens
  lazily, X and the layers left in the file (sclab's lazy read, as a Zarr in view only; an .h5ad too, sclab dev66), and
  every step says "Set layer roles first" until the step Layer roles names one (it loads them then). A Session is
  never built on an AnnData whose X is None and isn't lazy (``check_x``);
- the steps "Layer roles" (set_layer_roles) and "Transform layer" (transform_layer) after opening.

The Session's counts layer follows the roles (``session_counts``): the Raw counts layer, used as it is (sclab dev67
trusts a layer it is given), or None when the roles name none (sclab dev67: no raw counts, nothing copied or found).
Without roles, sclab's own rule (``ensure_x_and_counts``: the stored setting, else "counts" if it holds raw counts, or
the one layer whose name and content say raw counts, e.g. "umi"): the Layer roles panel shows the layer it chose.
The generated script calls sclab's ``ensure_x_and_counts`` after its load line, the roles' lines before it
(``counts_layer = None`` with no Raw counts).
"""

from __future__ import annotations

import json
import re

from . import slash_keys

# ---------------------------------------------------------------- the words (placeholders until the designer's; one place)

ROLES_STEP = "set_layer_roles"
TRANSFORM_STEP = "transform_layer"
ROLES_TITLE = "Layer roles"
TRANSFORM_TITLE = "Transform layer"

ROLE_LABELS = {"counts": "Raw counts", "lognorm": "Log-normalized", "scaled": "Scaled", "ignore": "Ignore"}
LABELS = {  # the detected kinds
    "counts": "Integer counts",
    "lognorm_reversible": "Log-normalized · reversible",
    "lognorm": "Log-normalized",
    "other": "Scaled or other",
}
OPERATIONS = {"rebuild": "Rebuild counts", "normalize": "Normalize + log1p", "scale": "Scale", "copy": "Copy"}

SET_ROLES_FIRST = "Set layer roles first"
NEEDS_COUNTS = "Needs raw counts · see Layer roles"
NEEDS_LOGNORM = "Needs log-normalized data · see Layer roles"
NO_ANALYZE = "Choose which matrix to analyze first"  # Session guard (scLab Dev's placeholder); also Layer roles' reason
SCLAB_NEEDS_COUNTS = "Needs a counts layer"  # sclab's reason (a tail after ": " for some steps), mapped
ENSURE_CALL = "sclab.dataset.ensure_x_and_counts(adata, counts_layer)"  # sclab's script header, after the load
# sclab dev67's ensure_x_and_counts: no X and no layer clearly log-normalized or raw counts (ValueError, mapped)
SCLAB_CANT_TELL = "Can't tell which matrix to analyze"
CANT_TELL = "Can't tell which layer to analyze · see Layer roles"
# sclab dev67's warning: several matrices, none clearly raw counts (warned at open, shown in the Log)
SCLAB_NO_RAW = "No layer is clearly raw counts"
NO_RAW = "No layer is clearly raw counts · see Layer roles"
DEFAULT = object()  # session_counts: no roles, sclab's own counts layer
NAME_REQUIRED = "Name required"
NAME_USED = "Name already used"
NAME_CHARS = "Use letters, numbers, _ or -"
NEEDS_REVERSIBLE = "Needs a reversible log-normalized layer"
SOURCE_NOT_COUNTS = "Source isn't raw counts"
ONE_COUNTS = "Only one matrix can be Raw counts"  # invented: the UI keeps it from happening
ANALYZE_ROLE = "Analyze with a Raw counts or Log-normalized matrix"  # invented: the UI keeps it from happening

UNS_KEY = "web_x_layer"  # in adata.uns["sclab"]: JSON, see note
X_FILE = "X_file"  # the file's X, kept as a layer when another matrix is analyzed
ROLES = tuple(ROLE_LABELS)
_ANALYZABLE = ("counts", "lognorm")
_LOG_KINDS = ("lognorm", "lognorm_reversible")
_NAME_RE = re.compile(r"[A-Za-z0-9_-]+")

SAMPLE_ROWS = 500  # rows read to classify a matrix: 5 blocks of 100, spread over the cells
_BLOCKS = 5
FULL_NNZ = 50_000_000  # a reversible matrix up to this many stored values is read whole to count the exact cells
_CHUNK_NNZ = 4_000_000  # stored values per chunk of that pass
_TOL, _TOL_REL = 1e-3, 2e-6  # |q - round(q)| allowed, q the value in counts (float32 log data: ~2.4e-7 relative)
_TOL_MAX = 0.01  # never more: past it float32 can't tell whole counts from fractional ones (e.g. thirds in multi-mapped data)
_MAX_K = 5  # a cell's smallest value may be up to 5 counts
_REVERSIBLE_MIN = 0.5  # fraction of the sampled cells that must invert for "lognorm_reversible"
_SUM_SPREAD = 0.01  # expm1 row sums within 1% of their median: near-constant
# the ceiling rule (_under_ceiling): log1p of counts normalized per cell to a target, then genes dropped (CELLxGENE keeps
# only its reference genes) or the counts not whole (ambient-corrected): expm1 row sums at or below a shared ceiling
_LOG_MAX = 16.0  # largest value of log data: ln(1 + 1e6) = 13.8 at CPM scale; CPM, TPM or counts themselves go past it
_LOG_TOP_MIN = 2.0  # log data normalized to a target of 100 or more has values past ln(1 + 6.4); data in [0, 1] doesn't
_CEIL_Q = 90  # the ceiling: the 90th percentile of the row sums ...
_CEIL_OVER = 0.01  # ... with no row more than 1% above it (at least a tenth of the cells sit at the target) ...
_CEIL_FLOOR = 0.5  # ... and none below half of it ...
_CEIL_MIN = 100.0  # ... at a target of 100 or more
_LN2 = 0.6931471805599453
_LINEAR_TOP = 1.0  # no value past 1 (proportions, data in [0, 1]): not log data without the exact inversion

AUTO = object()  # a parameter not given

# ---------------------------------------------------------------- row math on CSR pieces (data, indptr)


def _nonzero_csr(data, indptr):
    """``data`` as float64 without its stored zeros, with the matching indptr."""
    import numpy as np

    data = np.asarray(data, dtype=np.float64)
    indptr = np.asarray(indptr, dtype=np.int64)
    indptr = (indptr - indptr[0]).astype(np.intp)
    keep = data != 0
    if keep.all():
        return data, indptr
    csum = np.concatenate([[0], np.cumsum(keep)]).astype(np.intp)  # intp: wasm32's is int32
    return data[keep], csum[indptr]


def invert_rows(data, indptr):
    """Per row of a log1p-of-scaled-counts matrix given as CSR pieces (float64, no stored zeros): ``unit`` (expm1 of
    the row divided by it gives the counts: the smallest value over k = 1..5, the first k that gives whole numbers;
    the smallest value itself when none does) and ``exact`` (whether one did; an empty row is exact)."""
    import numpy as np

    n = len(indptr) - 1
    unit = np.ones(n)
    exact = np.ones(n, dtype=bool)
    counts = np.diff(indptr)
    rows = np.flatnonzero(counts)
    if not rows.size:
        return unit, exact
    e = np.expm1(data)
    starts = indptr[rows]
    lo = np.minimum.reduceat(e, starts)
    exact[rows] = False
    owner = np.repeat(np.arange(n), counts.astype(np.intp))  # each value's row
    todo = np.zeros(n, dtype=bool)
    todo[rows] = True
    unit[rows] = lo
    for k in range(1, _MAX_K + 1):
        u = np.ones(n)
        u[rows] = lo / k
        q = e / u[owner]
        bad = np.abs(q - np.rint(q)) > np.minimum(_TOL + _TOL_REL * q, _TOL_MAX)
        nbad = np.bincount(owner, weights=bad, minlength=n)
        ok = todo & (nbad == 0)
        unit[ok] = u[ok]
        exact[ok] = True
        todo &= ~ok
        if not todo.any():
            break
    return unit, exact


def _classify_csr(data, indptr) -> dict:
    """The kind of a matrix from CSR pieces of a sample of its rows (see the module docstring)."""
    import numpy as np

    data, indptr = _nonzero_csr(data, indptr)
    if data.size == 0:
        return {"kind": "counts"}  # all zeros
    if not np.all(np.isfinite(data)) or np.any(data < 0):
        return {"kind": "other", "negative": bool(np.any(data < 0))}
    if np.all(data == np.floor(data)):
        return {"kind": "counts"}
    # log data has values up to _LOG_MAX; past it (CPM, TPM, counts scaled but not logged) expm1 overflows and the
    # tests below would pass on infinities: not log data
    top = float(data.max())
    # normalized but not logged (proportions: counts / total; data in [0, 1]): the row sums themselves near-constant,
    # or no value past 1. Not log data unless the exact inversion says so (log1p of proportions inverts)
    linear = top <= _LINEAR_TOP or _sums_constant(np.add.reduceat(data, indptr[np.flatnonzero(np.diff(indptr))]))
    if top <= _LOG_MAX:
        frac, sums, constant, target = _log_facts(data, indptr)
        if frac >= _REVERSIBLE_MIN:
            return {"kind": "lognorm_reversible", "reversible_fraction": round(frac, 4), "target_sum": target}
        if linear:
            return {"kind": "other"}
        if constant:
            return {"kind": "lognorm", "target_sum": target}
        if top >= _LOG_TOP_MIN and _under_ceiling(sums):
            return {"kind": "lognorm", "target_sum": None}
    # log2(1 + y) (scater's logNormCounts, Bioconductor's logcounts): the same tests on its natural-log equivalent,
    # ln(1 + y) = v * ln 2. Never "lognorm_reversible": Rebuild counts inverts with expm1
    top2 = top * _LN2
    if top2 <= _LOG_MAX and not linear:
        frac2, sums2, constant2, _ = _log_facts(data * _LN2, indptr)
        if frac2 >= _REVERSIBLE_MIN or constant2 or (top2 >= _LOG_TOP_MIN and _under_ceiling(sums2)):
            return {"kind": "lognorm", "target_sum": None, "log_base": 2}
    return {"kind": "other"}


def _log_facts(data, indptr):
    """For data taken as log1p of scaled counts: the fraction of rows that invert exactly, the expm1 row sums (rows with
    values), whether they are near-constant, and the target sum then (else None)."""
    import numpy as np

    n = len(indptr) - 1
    _, exact = invert_rows(data, indptr)
    frac = float(exact.mean()) if n else 0.0
    rows = np.flatnonzero(np.diff(indptr))
    sums = np.add.reduceat(np.expm1(data), indptr[rows]) if rows.size else np.zeros(0)
    constant = _sums_constant(sums)
    return frac, sums, constant, (_nice(float(np.median(sums))) if constant else None)


def _sums_constant(sums) -> bool:
    """Row sums (rows with values) within _SUM_SPREAD of their median."""
    import numpy as np

    med = float(np.median(sums)) if sums.size else 0.0
    return med > 0 and float(sums.max() - sums.min()) <= _SUM_SPREAD * med


def _under_ceiling(sums) -> bool:
    """The expm1 row sums sit at or below a shared ceiling: log1p of counts normalized per cell to a target T, then some
    genes dropped (CELLxGENE keeps its reference genes only; others drop mitochondrial genes) and the counts not whole
    (ambient-corrected) or the values rounded, so neither the exact inversion nor the 1% spread holds. Then each sum
    is T times the share of counts kept: never above T, and T itself for every cell that lost nothing.

    The rule: the ceiling C, the 90th percentile of the sums, is 100 or more; no sum is more than 1% above C (a tenth
    of the cells or more sit at the target); none is below C / 2. The caller also asks the largest value to be in log
    range (2 to 16). Sound because each part rules out a look-alike: counts, CPM or TPM (and their fractions) have
    values past 16; expm1 of anything not log data (sqrt counts, imputed or scaled values) gives sums that follow the
    cells' depths, a spread with a tail on top, not a pile-up under a ceiling; proportions or [0, 1] data sum below
    100 or have no value past 2."""
    import numpy as np

    if sums.size < 10 or not np.all(np.isfinite(sums)):
        return False
    c = float(np.percentile(sums, _CEIL_Q))
    return c >= _CEIL_MIN and float(sums.max()) <= c * (1 + _CEIL_OVER) and float(sums.min()) >= _CEIL_FLOOR * c


def _nice(x: float) -> float:
    """A target sum as people wrote it: 10000.000003 -> 10000."""
    r = round(x)
    return float(r) if abs(x - r) <= 1e-3 * max(1.0, abs(x)) else round(x, 3)


def _blocks(n_obs: int, n: int = SAMPLE_ROWS) -> list[tuple[int, int]]:
    """Row ranges to sample: all rows when few, else ``_BLOCKS`` blocks spread over them."""
    if n_obs <= n:
        return [(0, n_obs)] if n_obs else []
    size = n // _BLOCKS
    step = (n_obs - size) / (_BLOCKS - 1)
    return [(int(i * step), int(i * step) + size) for i in range(_BLOCKS)]


# ---------------------------------------------------------------- readers: a matrix in memory, in an h5ad, in a zarr


class _Reader:
    """Rows of a matrix as CSR pieces (data, indptr), without the column indices."""

    n_obs: int
    nnz: int | None = None  # stored values (a dense matrix: None)

    def rows(self, a: int, b: int):
        raise NotImplementedError

    def values(self, n: int):
        """Up to ``n`` stored values (a fallback when rows can't be read cheaply)."""
        raise NotImplementedError


class _MemReader(_Reader):
    def __init__(self, m):
        import scipy.sparse as sp

        self.m = m
        self.n_obs = int(m.shape[0])
        self.sparse = sp.issparse(m)
        self.nnz = int(m.nnz) if self.sparse else None

    def rows(self, a, b):
        import numpy as np
        import scipy.sparse as sp

        block = self.m[a:b]
        csr = block.tocsr() if sp.issparse(block) else sp.csr_matrix(np.asarray(block))
        return csr.data, csr.indptr


class _StoreReader(_Reader):
    """An element of an h5ad (h5py) or a zarr group: csr_matrix, csc_matrix or a dense array."""

    def __init__(self, elem):
        enc = elem.attrs.get("encoding-type")
        if isinstance(enc, bytes):
            enc = enc.decode()
        self.elem, self.enc = elem, enc
        if enc in ("csr_matrix", "csc_matrix"):
            shape = tuple(int(x) for x in elem.attrs["shape"])
            self.nnz = int(elem["data"].shape[0])
        else:
            shape = tuple(int(x) for x in elem.shape)
        self.n_obs = shape[0]
        self.shape = shape
        self._indptr = None
        self._csc = None

    def rows(self, a, b):
        import numpy as np
        import scipy.sparse as sp

        if self.enc == "csr_matrix":
            if self._indptr is None:
                self._indptr = np.asarray(self.elem["indptr"][:], dtype=np.int64)
            lo, hi = int(self._indptr[a]), int(self._indptr[b])
            return np.asarray(self.elem["data"][lo:hi]), self._indptr[a : b + 1] - lo
        if self.enc == "csc_matrix":
            if self._csc is None:  # rows of a column-major matrix: read whole (callers check the size first)
                e = self.elem
                self._csc = sp.csc_matrix((e["data"][:], e["indices"][:], e["indptr"][:]), shape=self.shape).tocsr()
            block = self._csc[a:b]
            return block.data, block.indptr
        block = sp.csr_matrix(np.asarray(self.elem[a:b]))
        return block.data, block.indptr

    @property
    def rows_cheap(self) -> bool:
        return self.enc != "csc_matrix" or (self.nnz or 0) <= FULL_NNZ


def _classify(reader: _Reader, n_obs: int, full: bool) -> dict:
    """A matrix's kind from a sample of rows; for a reversible one, ``n_exact`` of ``n_cells`` (all rows read when
    ``full`` and small enough; else from the sample, ``exact_estimated``)."""
    import numpy as np

    if isinstance(reader, _StoreReader) and not reader.rows_cheap:
        # a large column-major matrix: its values only (integers or not, negatives), no row tests
        v = np.asarray(reader.elem["data"][: SAMPLE_ROWS * 100], dtype=np.float64)
        v = v[v != 0]
        if v.size == 0 or (np.all(np.isfinite(v)) and np.all(v >= 0) and np.all(v == np.floor(v))):
            out = {"kind": "counts"}
        elif np.all(np.isfinite(v)) and np.all(v >= 0):
            out = {"kind": "lognorm", "target_sum": None}
        else:
            out = {"kind": "other", "negative": bool(np.any(v < 0))}
        return out
    datas, ptrs = [], []
    off = 0
    for a, b in _blocks(n_obs):
        d, p = reader.rows(a, b)
        datas.append(np.asarray(d))
        ptrs.append(np.asarray(p[:-1], dtype=np.intp) + off)
        off += int(p[-1])
    data = np.concatenate(datas) if datas else np.zeros(0)
    indptr = np.concatenate([*ptrs, np.array([off], dtype=np.intp)]) if ptrs else np.zeros(1, dtype=np.intp)
    out = _classify_csr(data, indptr)
    if out["kind"] != "lognorm_reversible":
        return out
    out["n_cells"] = n_obs
    if full:  # the caller checked the size
        out["n_exact"] = int(_exact_mask(reader).sum())
    else:
        out["n_exact"] = int(round(out["reversible_fraction"] * n_obs))
        out["exact_estimated"] = True
    return out


def _row_chunks(reader: _Reader):
    """Row ranges of about _CHUNK_NNZ stored values each."""
    n = reader.n_obs
    if reader.nnz:
        step = max(1, int(_CHUNK_NNZ * n / max(1, reader.nnz)))
    else:
        cols = getattr(reader, "shape", None) or getattr(getattr(reader, "m", None), "shape", (n, 1))
        step = max(1, _CHUNK_NNZ // max(1, int(cols[1])))
    return [(a, min(n, a + step)) for a in range(0, n, step)]


def _exact_mask(reader: _Reader):
    """Whether each row inverts exactly (see invert_rows), reading all rows in chunks."""
    import numpy as np

    parts = []
    for a, b in _row_chunks(reader):
        d, p = reader.rows(a, b)
        d, p = _nonzero_csr(d, p)
        parts.append(invert_rows(d, p)[1])
    return np.concatenate(parts) if parts else np.zeros(0, dtype=bool)


def describe(name: str, kind: dict) -> dict:
    return {"name": name, **kind, "label": LABELS[kind["kind"]]}



# ---------------------------------------------------------------- the facts and the suggested roles


def _lazy_group(adata):
    """The store X and the layers of a lazily read AnnData are still in (sclab's lazy read), else None."""
    try:
        from sclab.io import zarr_store
    except ImportError:  # pragma: no cover - an older sclab
        return None
    return zarr_store(adata)


# layer names that hint a role (lower case, "-", "_", "." and spaces dropped: raw_counts = raw.counts = rawcounts)
NAME_HINTS = {
    "counts": {"counts", "count", "raw", "rawcounts", "rawcount", "umi", "umis", "umicounts", "rawumi", "rawumis",
               "rawdata"},
    "lognorm": {"logcounts", "logcount", "log1p", "lognorm", "lognormalized", "lognormalised", "normalized",
                "normalised", "norm", "data", "logdata", "lognormcounts"},
    "scaled": {"scaled", "scale", "scaledata", "zscore", "zscores", "zscored"},
}
VELOCITY = {"spliced", "unspliced", "ambiguous", "matrix"}  # integer, never Raw counts
_HINTED = ("counts", "lognorm", "scaled")
RAW = "raw"  # adata.raw's row (another name when a layer has it, raw_name)
# a name and its content disagree: the Detected cell's amber text (placeholders: "Named counts · not whole numbers")
CONFLICTS = {"not_whole": "not whole numbers", "whole": "whole numbers", "negative": "negative values",
             "not_log": "not log-normalized", "no_negative": "no negative values"}


def _norm_name(name: str) -> str:
    return re.sub(r"[-_.\s]", "", str(name)).lower()


def name_hint(name: str) -> str | None:
    """The role a layer's name hints ("counts", "lognorm", "scaled"), "velocity" (never inferred), else None."""
    n = _norm_name(name)
    if n in VELOCITY:
        return "velocity"
    return next((r for r in _HINTED if n in NAME_HINTS[r]), None)


def _fits(e: dict, role: str) -> bool:
    """The content fits the role: non-negative integers, log-normalized, negative values (scaled)."""
    if role == "counts":
        return e["kind"] == "counts"
    if role == "lognorm":
        return e["kind"] in _LOG_KINDS
    return bool(e.get("negative"))


def _structural(e: dict) -> bool:
    """X and adata.raw: no name (never inferred next to other matrices)."""
    return e["name"] == "X" or bool(e.get("raw"))


def _conflict(e: dict, hint: str) -> str:
    if hint == "counts":
        why = CONFLICTS["negative" if e.get("negative") else "not_whole"]
    elif hint == "lognorm":
        why = CONFLICTS["whole" if e["kind"] == "counts" else "negative" if e.get("negative") else "not_log"]
    else:
        why = CONFLICTS["no_negative"]
    return f"Named {e['name']} · {why}"


def infer_roles(entries: list[dict]) -> dict:
    """The roles inferred cautiously, ``{name: role}`` for the confident ones only; each entry gets ``hint`` ("name":
    its name and content agree; "content": X alone) or ``conflict`` (the amber text). X alone: integer X Raw counts,
    log-normalized X Log-normalized. More than one matrix: a layer gets a role when its name hints it, its content
    fits, and no other layer's does; X and adata.raw never by name. Unknown names, velocity layers, conflicts and
    ties: unset. Then two rules from content alone (``_content_roles``, hint "content")."""
    for e in entries:
        e.pop("hint", None)
        e.pop("conflict", None)
    if len(entries) == 1 and entries[0]["name"] == "X":
        e = entries[0]
        role = "counts" if _fits(e, "counts") else "lognorm" if _fits(e, "lognorm") else None
        if role is None:
            return {}
        e["hint"] = "content"
        return {"X": role}
    hints = {e["name"]: name_hint(e["name"]) for e in entries if not _structural(e)}
    out: dict = {}
    for role in _HINTED:
        named = [e for e in entries if hints.get(e["name"]) == role]
        agree = [e for e in named if _fits(e, role)]
        for e in named:
            if not _fits(e, role):
                e["conflict"] = _conflict(e, role)
        if len(agree) == 1:
            out[agree[0]["name"]] = role
            agree[0]["hint"] = "name"
    _content_roles(entries, out)
    return out


def _content_roles(entries: list[dict], out: dict) -> None:
    """Roles from content, next to other matrices, added to ``out`` (hint "content"):

    - CELLxGENE's layout: adata.raw (X's genes) holds integer counts, X is log-normalized and not integer, and no
      matrix is Raw counts by name: adata.raw Raw counts, and X Log-normalized unless a layer is by name;
    - integer counts in X, nothing inferred by name, and no other matrix holds integer counts but velocity layers
      (spliced, unspliced, ambiguous, matrix: scVelo's): X Raw counts."""
    x = next((e for e in entries if e["name"] == "X"), None)
    if x is None:
        return
    taken = set(out.values())
    raw = next((e for e in entries if e.get("raw")), None)
    if raw is not None and "counts" not in taken and _fits(raw, "counts") and not _fits(x, "counts") and _fits(x, "lognorm"):
        out[raw["name"]] = "counts"
        raw["hint"] = "content"
        if "lognorm" not in taken:
            out["X"] = "lognorm"
            x["hint"] = "content"
        return
    others = [e for e in entries if e is not x and e["kind"] == "counts" and name_hint(e["name"]) != "velocity"]
    if not out and _fits(x, "counts") and not others:
        out["X"] = "counts"
        x["hint"] = "content"


def suggest_roles(entries: list[dict]) -> dict:
    """The roles prefilled (``infer_roles``): the confident ones; the others unset ("Choose a role", ignored)."""
    return infer_roles(entries)


def default_analyze(roles: dict, has_x: bool) -> str | None:
    """Analyze with, by default: a Log-normalized matrix (X first), else the Raw counts one (X first), else None
    (Decide later)."""
    for role in _ANALYZABLE[::-1]:  # lognorm, then counts
        if has_x and roles.get("X") == role:
            return "X"
        k = next((k for k in roles if k != "X" and roles[k] == role), None)
        if k is not None:
            return k
    return None


def _facts(entries: list[dict], has_x: bool, from_sclab: bool, raw_other: dict | None = None) -> dict:
    roles = suggest_roles(entries)
    x = entries[0] if has_x and entries else None
    out = {
        "has_x": has_x,
        "from_sclab": from_sclab,
        "layers": entries,
        # the size check's section: a file not saved by sclab with more than one matrix, or whose X isn't raw counts
        # (or that has no X)
        "show": not from_sclab and (len(entries) > 1 or x is None or x["kind"] != "counts"),
        "roles": roles,
        "analyze": default_analyze(roles, has_x),
    }
    if raw_other:
        out["raw_other"] = raw_other
    return out


def _entries(readers: list[tuple[str, _Reader]], full: bool, raw: str | None = None) -> list[dict]:
    """Each matrix described; reversible ones counted exactly while the values read whole stay within FULL_NNZ, all
    matrices together; the others from the sample. ``raw``: the name of adata.raw's row (flagged ``raw``)."""
    out, budget = [], FULL_NNZ
    for name, r in readers:
        shape = getattr(r, "shape", None) or r.m.shape
        cost = r.nnz if r.nnz is not None else int(shape[0]) * int(shape[1])  # a dense matrix: every value
        whole = full and cost <= budget
        kind = _classify(r, r.n_obs, whole)
        if whole and "n_exact" in kind:
            budget -= cost
        out.append(describe(name, kind) | ({"raw": True} if name == raw else {}))
    return out


def _store_from_sclab(group) -> bool:
    """Saved by sclab or sclab-web: a step history, or recorded layer roles, in uns["sclab"]."""
    try:
        u = group["uns"]["sclab"] if "uns" in group and "sclab" in group["uns"] else None
        return u is not None and ("history" in u or UNS_KEY in u or slash_keys.RECORD in u)
    except Exception:  # noqa: BLE001
        return False


def raw_name(names) -> str:
    """adata.raw's row: "raw", unless a layer has that name."""
    return _free(names, RAW)


def _var_index(g):
    import numpy as np
    from anndata.io import read_elem

    key = g.attrs.get("_index", "_index")
    key = key.decode() if isinstance(key, bytes) else str(key)
    return np.asarray(read_elem(g[key])).astype(str)


def _store_raw(group, names) -> tuple[tuple[str, _Reader] | None, dict | None]:
    """adata.raw in a store: (its row's name and reader) when its genes are X's, else None and ``raw_other``
    ({"name", "n_vars"}: shown, not usable). (None, None) without one."""
    import numpy as np

    if "raw" not in group or "X" not in group["raw"]:
        return None, None
    r = _StoreReader(group["raw"]["X"])
    try:
        same = "var" in group["raw"] and np.array_equal(_var_index(group["raw"]["var"]), _var_index(group["var"]))
    except Exception:  # noqa: BLE001 - genes that can't be told: not usable
        same = False
    if same and r.n_obs > 0:
        return (raw_name(names), r), None
    return None, {"name": RAW, "n_vars": int(r.shape[1])}


def file_info(group, *, full: bool = True) -> dict | None:
    """``dataset.inspect``'s ``expression`` for an h5ad's root (h5py) or a zarr's root group: X's, each layer's and
    adata.raw's kind (adata.raw: when its genes are X's; else ``raw_other``), whether sclab saved it, the section's
    flag, the inferred roles and Analyze with. None when there is no matrix (or it can't be told)."""
    try:
        elems = []
        if "X" in group:
            elems.append(("X", _StoreReader(group["X"])))
        names = list(group["layers"]) if "layers" in group else []
        elems += [(k, _StoreReader(group["layers"][k])) for k in names]
        raw, raw_other = _store_raw(group, names)
        if raw is not None:
            elems.append(raw)
        if not elems:
            return None
        return _facts(_entries(elems, full, raw[0] if raw else None), "X" in group, _store_from_sclab(group),
                      raw_other)
    except Exception as e:  # noqa: BLE001 - the size check goes on without it
        print(f"expression: {type(e).__name__}: {e}")
        return None


def file_roles(path: str) -> dict | None:
    """``file_info`` of an .h5ad or a local .zarr (kinds from the sample only), for an open with no dialog; None for
    other formats."""
    p = str(path).rstrip("/").lower()
    try:
        if p.endswith(".h5ad"):
            import h5py

            with h5py.File(path, "r") as f:
                return file_info(f, full=False)
        if p.endswith(".zarr") and not p.startswith(("http://", "https://")):
            from sclab.io import open_zarr

            return file_info(open_zarr(path), full=False)
    except Exception as e:  # noqa: BLE001
        print(f"expression.file_roles: {type(e).__name__}: {e}")
    return None


def _x_ref(adata) -> str | None:
    """The layer X is a reference to, if any."""
    from sclab.utils import layer_keys

    if adata.X is None:
        return None
    return next((k for k in layer_keys(adata) if adata.layers[k] is adata.X), None)


def mem_raw(adata, names=None) -> tuple[str | None, dict | None]:
    """adata.raw of an AnnData in memory: (its row's name, None) when its genes are X's and no layer holds it already,
    (None, raw_other) when they differ, (None, None) without one (or once a layer holds it)."""
    from sclab.utils import layer_keys

    raw = getattr(adata, "raw", None)
    if raw is None:
        return None, None
    names = layer_keys(adata) if names is None else names
    rx = raw.X
    n = note(adata) or {}
    if n.get("raw_layer") in names or any(k in adata.layers and adata.layers[k] is rx for k in names):
        return None, None
    if raw.var_names.equals(adata.var_names) and rx.shape[0] == adata.n_obs:
        return raw_name(names), None
    return None, {"name": RAW, "n_vars": int(rx.shape[1])}


def matrices(adata) -> tuple[list[tuple[str, _Reader]], bool, str | None, dict | None]:
    """(name, reader) of X (when it is its own matrix, not a layer's reference), of each layer, in memory or still in
    the store of a lazy read, and of adata.raw (when usable, see mem_raw); whether X is listed; adata.raw's row name
    (or None) and ``raw_other``."""
    from sclab.utils import layer_keys

    group = _lazy_group(adata)
    if group is not None:
        names = list(group["layers"]) if "layers" in group else []
        has_x = "X" in group
        out = ([("X", _StoreReader(group["X"]))] if has_x else []) + [(k, _StoreReader(group["layers"][k])) for k in names]
    else:
        has_x = adata.X is not None and _x_ref(adata) is None
        names = layer_keys(adata)
        out = ([("X", _MemReader(adata.X))] if has_x else []) + [(k, _MemReader(adata.layers[k])) for k in names]
    raw, raw_other = mem_raw(adata, names)
    if raw is not None:
        out.append((raw, _MemReader(adata.raw.X)))
    return out, has_x, raw, raw_other


def adata_info(adata, *, full: bool = True) -> dict:
    """``file_info`` of an AnnData as it is now (X a layer's reference is listed once, as that layer)."""
    readers, has_x, raw, raw_other = matrices(adata)
    return _facts(_entries(readers, full, raw), has_x, True, raw_other)


# ---------------------------------------------------------------- counts rebuilt from log-normalized data, other transforms


def rebuild_counts(m):
    """Counts from a log1p-of-scaled-counts matrix: per cell ``round(expm1(x) / unit)``, the unit of invert_rows (the
    cell's smallest value, or that over k = 2..5, whichever gives whole numbers; the smallest value when none does).
    Returns (CSR int32 counts, per-cell bool: exact). The same math as the helper the generated code defines, in
    chunks of rows."""
    import numpy as np
    import scipy.sparse as sp

    reader = _MemReader(m)
    mats, exact = [], []
    for a, b in _row_chunks(reader):
        block = m[a:b]
        csr = block.tocsr() if sp.issparse(block) else sp.csr_matrix(np.asarray(block))
        csr.eliminate_zeros()
        data = np.asarray(csr.data, dtype=np.float64)
        indptr = csr.indptr.astype(np.intp)
        unit, ok = invert_rows(data, indptr)
        owner = np.repeat(np.arange(len(indptr) - 1), np.diff(indptr))
        vals = np.rint(np.expm1(data) / unit[owner]).astype(np.int32)
        mats.append(sp.csr_matrix((vals, csr.indices, csr.indptr), shape=csr.shape))
        exact.append(ok)
    out = sp.vstack(mats, format="csr") if mats else sp.csr_matrix(m.shape, dtype=np.int32)
    out.eliminate_zeros()
    return out.astype(np.int32), (np.concatenate(exact) if exact else np.zeros(0, dtype=bool))


# the generated code's functions (plain numpy and scipy): rebuild_counts is equal to the one above (tests); the step
# runs normalize_log1p and scale from this very text
HELPERS = {
    "rebuild": '''def rebuild_counts(m, tol=1e-3, tol_rel=2e-6, tol_max=0.01, max_k=5):
    """Counts from log1p(counts scaled per cell): per cell, expm1 divided by its smallest value (or that over
    k = 2..5, the first k giving whole numbers), rounded. Returns (CSR int32 counts, per-cell bool: exact)."""
    import numpy as np
    import scipy.sparse as sp

    csr = sp.csr_matrix(m, copy=True)
    csr.eliminate_zeros()
    e = np.expm1(csr.data.astype(np.float64))
    n = csr.shape[0]
    per_row = np.diff(csr.indptr).astype(np.intp)
    owner = np.repeat(np.arange(n), per_row)
    rows = np.flatnonzero(per_row)
    lo = np.ones(n)
    if rows.size:
        lo[rows] = np.minimum.reduceat(e, csr.indptr[rows])
    unit, exact, todo = lo.copy(), per_row == 0, per_row > 0
    for k in range(1, max_k + 1):
        q = e / (lo / k)[owner]
        bad = np.bincount(owner, np.abs(q - np.rint(q)) > np.minimum(tol + tol_rel * q, tol_max), minlength=n)
        ok = todo & (bad == 0)
        unit[ok], exact[ok], todo = lo[ok] / k, True, todo & ~ok
    counts = sp.csr_matrix((np.rint(e / unit[owner]).astype(np.int32), csr.indices, csr.indptr), shape=csr.shape)
    counts.eliminate_zeros()
    return counts, exact
''',
    "normalize": '''def normalize_log1p(m, target_sum=10000.0):
    """log1p of each cell's values scaled to sum to target_sum (an empty cell stays zero). CSR float32."""
    import numpy as np
    import scipy.sparse as sp

    csr = sp.csr_matrix(m, dtype=np.float32, copy=True)
    sums = np.asarray(csr.sum(axis=1, dtype=np.float64)).ravel()
    factor = np.divide(target_sum, sums, out=np.zeros_like(sums), where=sums > 0)
    csr.data = np.log1p(csr.data * np.repeat(factor, np.diff(csr.indptr))).astype(np.float32)
    return csr
''',
    "scale": '''def scale(m, zero_center=True, max_value=None):
    """Each gene divided by its standard deviation (ddof=1; 1 where it is 0), its mean subtracted first if
    zero_center (the result is dense); values clipped at max_value (and at -max_value when centered)."""
    import numpy as np
    import scipy.sparse as sp

    if sp.issparse(m) and not zero_center:
        x = sp.csr_matrix(m, dtype=np.float32, copy=True)
        n = x.shape[0]
        mean = np.asarray(x.mean(axis=0, dtype=np.float64)).ravel()
        dev = x.data.astype(np.float64) - mean[x.indices]  # stored values; the zeros add n_zero * mean**2
        ss = np.bincount(x.indices, dev**2, minlength=x.shape[1]) + (n - np.bincount(x.indices, minlength=x.shape[1])) * mean**2
        std = np.sqrt(ss / max(n - 1, 1))
        std[std == 0] = 1
        x.data = (x.data / std[x.indices]).astype(np.float32)
        if max_value is not None:
            x.data = np.minimum(x.data, max_value)
        return x
    x = np.array(m.toarray() if sp.issparse(m) else m, dtype=np.float32)
    mean = x.mean(axis=0, dtype=np.float64)
    std = x.std(axis=0, dtype=np.float64, ddof=1)
    std[std == 0] = 1
    if zero_center:
        x -= mean.astype(np.float32)
    x /= std.astype(np.float32)
    if max_value is not None:
        np.clip(x, -max_value if zero_center else None, max_value, out=x)
    return x
''',
}
_FNS: dict = {}


def _fn(op: str):
    """The generated code's function of an operation, from its text."""
    if op not in _FNS:
        ns: dict = {}
        exec(HELPERS[op], ns)  # noqa: S102 - our own text
        _FNS[op] = next(v for k, v in ns.items() if callable(v) and not k.startswith("__"))
    return _FNS[op]


def transform(m, op: str, *, target_sum=10000.0, zero_center=True, clip=None):
    """The new layer of an operation on ``m`` ("normalize", "scale", "copy"; a rebuild: rebuild_counts)."""
    if op == "normalize":
        return _fn("normalize")(m, float(target_sum))
    if op == "scale":
        return _fn("scale")(m, bool(zero_center), None if clip is None else float(clip))
    if op == "copy":
        return m.copy()
    raise ValueError(f"Unknown operation {op!r}")


# ---------------------------------------------------------------- the roles, applied and recorded


def _uns(adata) -> dict:
    if not isinstance(adata.uns.get("sclab"), dict):
        adata.uns["sclab"] = {}
    return adata.uns["sclab"]


def note(adata) -> dict | None:
    """The recorded roles, else None: ``{"v": 2, "roles": {name: role}, "analyze": name | "X" | None (view only),
    "x_file": the layer the file's X was kept as, or None, "counts_layer": the Raw counts layer or None, "counts_from_x":
    the counts layer is a copy of the analyzed X (X was Raw counts), "open": the choice made at open ({"roles",
    "analyze"}, by the file's names) or None, "warn": view only because nothing was chosen}``. Notes of sclab-web
    0.1.0-dev.30/31 ({"layer", "counts_like"}: a layer stood in for a missing X, sclab made the counts) read as
    Analyze with that layer, with ``legacy``."""
    uns = adata.uns.get("sclab") if hasattr(adata.uns, "get") else None
    raw = uns.get(UNS_KEY) if isinstance(uns, dict) else None
    try:
        n = json.loads(raw) if isinstance(raw, str) else None
    except ValueError:
        return None
    if not isinstance(n, dict):
        return None
    if n.get("v") == 2:
        return {"roles": {}, "analyze": None, "x_file": None, "counts_layer": None, "counts_from_x": False, "open": None,
                "warn": False, **n}
    if isinstance(n.get("layer"), str):
        return {"v": 2, "roles": {}, "analyze": n["layer"], "x_file": None, "counts_layer": None, "counts_from_x": False,
                "open": None, "warn": False, "legacy": True}
    return None


def write_note(adata, n: dict) -> None:
    _uns(adata)[UNS_KEY] = json.dumps({k: v for k, v in n.items() if k != "legacy"})


def pending(adata) -> bool:
    """View only: roles recorded without a matrix to analyze (Decide later, or nothing chosen for a file with no X)."""
    n = None if adata is None else note(adata)
    return n is not None and n["analyze"] is None


def _free(names, base: str) -> str:
    names = set(names)
    if base not in names:
        return base
    i = 2
    while f"{base}_{i}" in names:
        i += 1
    return f"{base}_{i}"


def check_roles(roles, names: list[str], has_x: bool) -> dict:
    """``roles`` validated: {name: role} for X (when present) and existing layers; at most one Raw counts."""
    if roles is None:
        return {}
    if not isinstance(roles, dict):
        raise ValueError("roles: a {matrix: role} object")
    out = {}
    for k, v in roles.items():
        if k == "X" and not has_x:
            raise ValueError("No X in the data")
        if k != "X" and k not in names:
            raise ValueError(f"No layer {k} in the data")
        if v not in ROLES:
            raise ValueError(f"Unknown role {v!r}")
        out[str(k)] = v
    if sum(v == "counts" for v in out.values()) > 1:
        raise ValueError(ONE_COUNTS)
    return out


def apply_roles(adata, roles, analyze, *, at_open: bool = False, open_choice=None) -> dict:
    """The roles on an AnnData in memory (before its Session, or by the step Layer roles): X becomes ``analyze``
    (a layer's reference; the file's X kept as "X_file"); the counts layer is the Raw counts one (X Raw counts and
    analyzed: a "counts" layer sclab copies from it). Recorded (see note); returns the note. ``analyze`` None: view
    only (nothing changes but the record). ValueError: a matrix that isn't there, two Raw counts, an Analyze with whose
    role doesn't qualify."""
    from sclab.utils import layer_keys

    names = layer_keys(adata)
    ref = _x_ref(adata)
    has_x = adata.X is not None and ref is None
    raw, _ = mem_raw(adata, names)
    roles = check_roles(roles, names + ([raw] if raw else []), has_x)
    prev = note(adata) or {}
    raw_layer = prev.get("raw_layer")
    if raw is not None and (roles.get(raw, "ignore") != "ignore" or analyze == raw):  # adata.raw, as a layer
        adata.layers[raw] = adata.raw.X  # a reference, no copy
        names.append(raw)
        raw_layer = raw
    elif raw is not None:
        roles.pop(raw, None)
    if analyze == "X" and not has_x:
        if ref is None:
            raise ValueError("No X in the data")
        analyze = ref
    if analyze is not None and analyze != "X":
        if analyze not in names:
            raise ValueError(f"No layer {analyze} in the data")
        if roles.get(analyze, "lognorm") not in _ANALYZABLE:
            raise ValueError(ANALYZE_ROLE)
    x_file = prev.get("x_file")
    if analyze is not None and analyze != "X" and adata.layers.get(analyze) is not adata.X:
        if has_x:  # the file's X: kept, by reference
            x_file = _free(names, X_FILE)
            adata.layers[x_file] = adata.X
            names.append(x_file)
            if "X" in roles:
                roles[x_file] = roles.pop("X")
        adata.X = adata.layers[analyze]  # a reference, no copy
    counts = next((k for k, v in roles.items() if v == "counts"), None)
    from_x = counts == "X"
    if from_x:  # X is Raw counts and analyzed: the counts layer is a copy of it (sclab dev64 copies only an X that
        # looks like raw counts: the user's word goes, so the copy is made here)
        counts = "counts" if "counts" not in names else _free(names, "counts_X")
        if adata.X is not None and counts not in adata.layers:
            adata.layers[counts] = adata.X.copy()
    n = {"v": 2, "roles": roles, "analyze": analyze, "x_file": x_file, "counts_layer": counts, "counts_from_x": from_x,
         "open": prev.get("open"), "warn": False, "view_only_open": bool(prev.get("view_only_open"))}
    if raw_layer:
        n["raw_layer"] = raw_layer
    if at_open:
        n["open"] = open_choice
    write_note(adata, n)
    return n


def write_pending(adata, roles, *, warn: bool, open_choice=None) -> None:
    """View only: the roles chosen so far (none: {}), no matrix to analyze."""
    write_note(adata, {"v": 2, "roles": dict(roles or {}), "analyze": None, "x_file": None, "counts_layer": None,
                       "counts_from_x": False, "open": open_choice, "warn": warn, "view_only_open": True})


def view_names(plan: dict | None, has_x: bool, layers) -> dict:
    """View only, before a Load that applies ``plan``'s roles (dataset.view's: given or inferred, not applied yet): the
    names that mean another matrix of the store once loaded (apply_roles), mapped to it ("X" or a layer): "X" the
    analyzed layer, the file's X kept as "X_file", the counts copy of an X that is Raw counts and analyzed. So a read
    while view only gives what the same name gives after Load. Empty when Load renames nothing (no roles to apply, a
    file saved with them: its X is the analyzed matrix already)."""
    if not plan or not plan.get("explicit") or plan.get("analyze") is None:
        return {}
    names, analyze = list(layers), plan["analyze"]
    if analyze != "X":
        return {"X": analyze, **({_free(names, X_FILE): "X"} if has_x else {})}
    if has_x and (plan.get("roles") or {}).get("X") == "counts":
        return {("counts" if "counts" not in names else _free(names, "counts_X")): "X"}
    return {}


def relink(adata) -> None:
    """A file saved with roles: X is written as its own copy of the analyzed layer; made a reference again while they
    hold the same values (not after a step replaced X)."""
    import numpy as np
    import scipy.sparse as sp

    n = note(adata)
    if n is None or n["analyze"] in (None, "X") or adata.X is None:
        return
    lay = adata.layers.get(n["analyze"]) if n["analyze"] in adata.layers else None
    x = adata.X
    if lay is None or lay is x or lay.shape != x.shape or sp.issparse(lay) != sp.issparse(x) or lay.dtype != x.dtype:
        return
    if sp.issparse(x):
        a, b = x.tocsr() if x.format != "csr" else x, lay.tocsr() if lay.format != "csr" else lay
        same = (a.nnz == b.nnz and np.array_equal(a.indptr, b.indptr) and np.array_equal(a.indices, b.indices)
                and np.array_equal(a.data, b.data))
    else:
        same = np.array_equal(np.asarray(x), np.asarray(lay))
    if same:
        adata.X = lay


def plan(has_x: bool, recorded: dict | None, roles=None, analyze=AUTO, facts=None) -> dict:
    """What an open does: ``{"roles", "analyze", "explicit", "warn"}``. Roles or Analyze with given: those (Analyze
    with not given: its default for the roles; None: view only). Neither: the recorded roles (a file saved with them:
    already applied in it); none recorded, an open with no dialog: the confident roles of ``facts`` (``file_info``;
    a file not saved by sclab, not X alone), Analyze with their default, else X; otherwise X as it is, no
    roles (sclab's way) when there is an X, else view only with the toast (``warn``). A file saved with roles keeps
    them, whatever is sent (a dataset moved between backends: the choice sent again is applied in it already).
    ``facts``: a callable giving them (read only when needed), or the dict."""
    if recorded is not None and not recorded.get("legacy"):
        return {"roles": recorded["roles"], "analyze": recorded["analyze"], "explicit": False, "warn": recorded.get("warn", False)}
    if roles is not None or analyze is not AUTO:
        roles = dict(roles or {})
        if analyze is AUTO:
            analyze = default_analyze(roles, has_x)
        return {"roles": roles, "analyze": analyze, "explicit": True, "warn": False}
    if recorded is not None:  # 0.1.0-dev.31's: a layer stood in for X
        return {"roles": {}, "analyze": recorded["analyze"], "explicit": False, "warn": False}
    f = facts() if callable(facts) else facts
    alone = f and len(f["layers"]) == 1 and f["layers"][0]["name"] == "X"  # X alone: sclab's way, as before
    if f and not f["from_sclab"] and not alone and f["roles"]:
        a = f["analyze"] or ("X" if has_x else None)
        if a is not None:
            return {"roles": dict(f["roles"]), "analyze": a, "explicit": True, "warn": False}
        return {"roles": dict(f["roles"]), "analyze": None, "explicit": False, "warn": True}
    if has_x:
        return {"roles": None, "analyze": "X", "explicit": False, "warn": False}
    return {"roles": {}, "analyze": None, "explicit": False, "warn": True}


def peek(path: str, format: str | None = None) -> tuple[bool, dict | None]:
    """(the file has an X, its recorded roles) from an .h5ad's or a Zarr store's headers (``format`` "zarr": a store
    whatever its name); other formats: (True, None)."""
    p = str(path).rstrip("/").lower()
    try:
        if p.endswith(".h5ad") and format is None:
            import h5py

            with h5py.File(path, "r") as f:
                return "X" in f, _stored_note(f)
        if p.endswith(".zarr") or format == "zarr":
            from sclab.io import open_zarr

            g = open_zarr(path)
            return "X" in g, _stored_note(g)
    except Exception as e:  # noqa: BLE001 - read_adata says what is wrong
        print(f"expression.peek: {type(e).__name__}: {e}")
    return True, None


def _stored_note(group) -> dict | None:
    try:
        node = group["uns"]["sclab"][UNS_KEY]
        raw = node[()]
        raw = raw.decode() if isinstance(raw, bytes) else str(raw.item() if hasattr(raw, "item") else raw)
    except Exception:  # noqa: BLE001
        return None

    class _A:
        uns = {"sclab": {UNS_KEY: raw}}

    return note(_A())


# sclab's refusal of a lazy read of an .h5ad written by anndata < 0.8 (sclab._io._read_in_parts)
SCLAB_OLD_LAYOUT = "lazy=True needs a store written by anndata"  # sclab dev129: ">= 0.7"


def old_h5ad(path: str) -> bool:
    """An .h5ad written by anndata < 0.8 (no ``encoding-type`` "anndata" on its root, sclab's own test): sclab can't
    read it lazily. False for anything else, or a file h5py can't open (the read says why)."""
    if not str(path).lower().endswith(".h5ad"):
        return False
    try:
        import h5py

        with h5py.File(path, "r") as f:
            return f.attrs.get("encoding-type") != "anndata"
    except OSError:
        return False


def read_lazy(path: str, file_name: str | None = None, format: str | None = None):
    """``path`` read with X and the layers left in it (sclab's ``read_adata(lazy=True)``: a .zarr, or a local .h5ad,
    whose file stays open until load_x closes it), and the open group (for the summary and gene values): a .zarr's
    root group (sclab.io.open_zarr), an .h5ad's h5py File (the one sclab reads from: close it to free a dataset never
    loaded). ``file_name``: the file's name for its lineage record (sclab's read_adata); a large file is not signed on
    open (lineage.sign_lazy). ``format``: "zarr" for a Zarr store whatever its name (sclab dev103), else None."""
    from sclab.io import open_zarr, read_adata

    from .lineage import sign_lazy

    adata = read_adata(path, lazy=True, file_name=file_name, sign=sign_lazy(path), **({"format": format} if format else {}))
    if format == "zarr" or str(path).rstrip("/").lower().endswith(".zarr"):
        return adata, open_zarr(path)
    return adata, _lazy_group(adata)


def load(adata) -> None:
    """X and the layers of a lazy read, into memory (the step Layer roles, when the dataset is view only)."""
    if _lazy_group(adata) is not None:
        from sclab.io import load_x

        load_x(adata)


def check_x(adata, lazy: bool) -> None:
    """The guard before every Session: sclab must never get an X of None it would have to fill (a lazy read is the
    exception: X is in its store)."""
    if adata.X is None and not (lazy or _lazy_group(adata) is not None):
        raise ValueError(NO_ANALYZE)


# ---------------------------------------------------------------- the Session's counts layer


def session_counts(adata):
    """The counts layer to build the Session with: the Raw counts layer of the recorded roles, None when they name none
    (no raw counts); :data:`DEFAULT` (sclab's: the stored one, else "counts" if it holds raw counts, else a layer it
    finds) without roles."""
    n = note(adata)
    if n is None or n.get("legacy") or n["analyze"] is None:
        return DEFAULT
    return n["counts_layer"]


def roles_text(analyze, counts_layer, pending_: bool = False) -> str:
    """"analyze with logcounts · raw counts: counts" (the History's words; the app formats entries the same way)."""
    if pending_ or analyze is None:
        return "layer roles not set"
    return f"analyze with {analyze} · " + (f"raw counts: {counts_layer}" if counts_layer else "no raw counts")


def summary(adata) -> dict | None:
    """The summary's ``expression`` (see protocol.ts ExpressionNote), else None."""
    n = note(adata)
    if n is None:
        return None
    if n.get("legacy"):
        return {"roles": {}, "analyze": n["analyze"], "counts_layer": None, "pending": False,
                "text": f"analyze with {n['analyze']}"}
    out = {"roles": n["roles"], "analyze": n["analyze"], "counts_layer": n["counts_layer"],
           "pending": n["analyze"] is None, "text": roles_text(n["analyze"], n["counts_layer"])}
    o = n.get("open")
    if isinstance(o, dict):
        out["open"] = {"roles": o.get("roles") or {}, "analyze": o.get("analyze"),
                       "text": roles_text(o.get("analyze"), o.get("counts_layer"))}
    return out


def open_warnings(adata) -> list[str]:
    """The toast after an open that ended in view only without a choice (no X, nothing chosen or recorded)."""
    n = note(adata)
    return [SET_ROLES_FIRST] if n is not None and n["analyze"] is None and n.get("warn") else []


def _q(s: str) -> str:
    return json.dumps(s)


def roles_code(analyze, counts_layer, counts_from_x: bool, x_kept: str | None, roles: dict | None = None,
               raw_layer: str | None = None) -> list[str]:
    """Lines applying roles (after the load line, or a set_layer_roles entry): adata.raw made a layer, the file's X
    kept as a layer, X the analyzed layer (a reference), the counts layer the Raw counts one."""
    lines = []
    if roles:
        lines.append("# layer roles: " + ", ".join(f"{k} {ROLE_LABELS[v]}" for k, v in roles.items()))
    if raw_layer:
        lines.append(f"adata.layers[{_q(raw_layer)}] = adata.raw.X  # adata.raw, as a layer")
    if x_kept:
        lines.append(f"adata.layers[{_q(x_kept)}] = adata.X  # the file's X, kept")
    if analyze not in (None, "X"):
        lines.append(f"adata.X = adata.layers[{_q(analyze)}]  # analyze with {analyze}")
    if counts_from_x and counts_layer:
        lines += [f"adata.layers[{_q(counts_layer)}] = adata.X.copy()  # X holds the raw counts",
                  f"counts_layer = {_q(counts_layer)}"]
    elif counts_layer:
        lines.append(f"counts_layer = {_q(counts_layer)}  # raw counts")
    else:
        lines.append("counts_layer = None  # no raw counts: steps that need them are off")
    return lines




def code(script: str, adata) -> str:
    """The generated script with the roles chosen at open right after its load line (and sclab's header), before
    sclab's ``ensure_x_and_counts`` call, which then finds X and the counts in place (``counts_layer = None``: it only
    fills a missing X). View only at open: the call goes, the step Layer roles sets X and the counts (nothing runs
    before it; without X sclab's call could not tell which layer to analyze)."""
    n = note(adata)
    if n is None:
        return script
    lines = script.split("\n")
    i = next((k for k, ln in enumerate(lines) if ln.startswith("adata = ")), None)
    if i is None:
        return script
    if n.get("legacy"):
        lines.insert(i + 1, f"adata.X = adata.layers[{_q(n['analyze'])}]  # the file has no X")
        return "\n".join(lines)
    o = n.get("open")
    applied = isinstance(o, dict) and o.get("analyze") is not None
    ensure = next((k for k, ln in enumerate(lines) if k > i and ln == ENSURE_CALL), None)
    at = i + 1  # past sclab's header: counts_layer = ..., batch_key = ...
    while at < len(lines) and lines[at].startswith(("counts_layer = ", "batch_key = ")):
        at += 1
    if ensure is not None and n.get("view_only_open"):
        del lines[ensure]
        ensure = None
    if applied:
        at = ensure if ensure is not None else at
        lines[at:at] = roles_code(o["analyze"], o.get("counts_layer"), bool(o.get("counts_from_x")), o.get("x_file"),
                                  o.get("roles"), o.get("raw_layer"))
    return "\n".join(lines)


# ---------------------------------------------------------------- reasons: view only, missing roles


def find_step(session, name: str):
    """The session's step object ``name`` (its History description, or its schema name), from the processor's
    ``steps``, as sclab's Session finds it; an unavailable one too (its placeholder: no ``params``). KeyError if
    none."""
    steps = session.processor.steps
    found = steps.get(name) or next((st for st in steps.values() if getattr(st, "name", None) == name), None)
    if found is None:
        raise KeyError(f"No step {name!r}")
    return found


def _uses_counts_layer(step) -> bool:
    """A step with a param defaulting to the counts layer (QC, Preprocess, Doublet Detection)."""
    for p in getattr(step, "params", None) or ():
        if repr(getattr(p, "default", None)) == "CountsLayer":
            return True
    return False


def may_need_counts(session, step_name: str) -> bool:
    """No counts layer, and ``step_name`` has a param defaulting to it (cheap: before a panel_state)."""
    from sclab.utils import layer_keys

    ds = session.dataset
    if ds.counts_layer in layer_keys(ds.adata):
        return False
    try:
        return _uses_counts_layer(find_step(session, step_name))
    except KeyError:
        return False


def counts_reason(session, step_name: str, state: dict) -> str | None:
    """The reason for a step that needs counts while there are none: sclab's "Needs a counts layer" (dev64: QC,
    Preprocess; with a tail after ": " for Doublet Detection, Differential Expression and PCA's reference batch), or a
    step whose counts-layer param is unset or names no layer. None otherwise."""
    from sclab.utils import layer_keys

    reason = state.get("reason")
    if isinstance(reason, str) and reason.startswith(SCLAB_NEEDS_COUNTS):
        return NEEDS_COUNTS
    ds = session.dataset
    if ds.counts_layer in layer_keys(ds.adata):
        return None
    try:
        step = find_step(session, step_name)
    except KeyError:
        return None
    if not _uses_counts_layer(step):
        return None
    names = set(layer_keys(ds.adata))
    p = state.get("params") or {}
    for prm in step.params:
        if repr(getattr(prm, "default", None)) == "CountsLayer":
            v = (p.get(prm.name) or {}).get("value")
            if v is None or v not in names:
                return NEEDS_COUNTS
    return None


def lognorm_reason(session, state: dict) -> str | None:
    """sclab's "looks like raw counts" (PCA; DE with a scanpy method: they need log-normalized data) when Preprocess
    can't make it: no counts layer. None otherwise (sclab's own reason says to run Preprocess)."""
    from sclab.utils import layer_keys

    reason = state.get("reason") or ""
    if "looks like raw counts" not in reason or "log" not in reason and "Preprocess" not in reason:
        return None
    ds = session.dataset
    return NEEDS_LOGNORM if ds.counts_layer not in layer_keys(ds.adata) else None


# ---------------------------------------------------------------- the steps Layer roles and Transform layer


def _info(step) -> dict:
    """Detection of the data's matrices as they are now, cached per matrix object (and shape)."""
    from sclab.utils import layer_keys

    adata = step.parent.dataset.adata
    group = _lazy_group(adata)
    if group is not None:
        key = ("lazy", id(group), adata.shape)
    else:
        key = (id(adata.X), adata.shape, tuple((k, id(adata.layers[k])) for k in layer_keys(adata)))
    if getattr(step, "_info_key", None) != key:
        step._info = adata_info(adata)
        step._info_key = key
    return step._info


def current_roles(step) -> dict:
    """The roles now: the recorded ones for the matrices there, the suggestions for the others. No roles recorded: the
    counts layer sclab chose (its own rule: a layer it found, e.g. "umi") is the Raw counts one."""
    info = _info(step)
    ds = step.parent.dataset
    n = note(ds.adata)
    rec = (n or {}).get("roles") or {}
    out = {}
    for e in info["layers"]:
        r = rec.get(e["name"], info["roles"].get(e["name"]))
        if r is not None:  # unset: "Choose a role" (ignored)
            out[e["name"]] = r
    if n is None and ds.counts_layer is not None and any(e["name"] == ds.counts_layer for e in info["layers"]):
        out = {k: v for k, v in out.items() if v != "counts"}
        out[ds.counts_layer] = "counts"
    if sum(v == "counts" for v in out.values()) > 1:  # a suggestion next to a recorded Raw counts
        keep = next((k for k in rec if rec[k] == "counts"), None)
        out = {k: ("ignore" if v == "counts" and k != keep else v) for k, v in out.items()}
    return out


def roles_panel(step) -> dict:
    """The Layer roles panel's extras: each matrix with its detected kind (and whether it has negative values: a link's
    roles are checked against them, urlArgs), whether the dataset is view only, whether it has an X, and whether roles
    are recorded for it (``recorded``: a link's roles are not used then; a store written by sclab.io.write_web_zarr
    counts as saved by sclab but records none)."""
    info = _info(step)
    rec = (note(step.parent.dataset.adata) or {}).get("roles") or {}
    keys = ("name", "kind", "label", "raw", "negative")
    out = {"matrices": [{k: e[k] for k in keys if k in e}
                        | ({k: e[k] for k in ("hint", "conflict") if k in e} if e["name"] not in rec else {})
                        for e in info["layers"]],
           "pending": pending(step.parent.dataset.adata), "has_x": bool(info.get("has_x")),
           "recorded": note(step.parent.dataset.adata) is not None}
    if info.get("raw_other"):
        out["raw_other"] = info["raw_other"]
    return out


def _roles_value(step, params) -> dict:
    r = params.get("roles")
    return r if isinstance(r, dict) else current_roles(step)


def _roles_default(step, params):
    return current_roles(step)


def _analyze_options(step, params) -> list:
    info = _info(step)
    roles = _roles_value(step, params)
    opts = [("X", "X")] if info["has_x"] else []
    opts += [(e["name"], e["name"]) for e in info["layers"] if e["name"] != "X" and roles.get(e["name"]) in _ANALYZABLE]
    return opts or [("Decide later", None)]


def _analyze_default(step, params):
    adata = step.parent.dataset.adata
    n = note(adata) or {}
    offered = [v for _, v in _analyze_options(step, params)]
    cur = n.get("analyze") if n else ("X" if adata.X is not None else None)
    if cur is None and adata.X is not None:
        cur = _x_ref(adata) or "X"
    if cur in offered:
        return cur
    return default_analyze(_roles_value(step, params), _info(step)["has_x"])


def _source_options(step, params) -> list:
    roles = current_roles(step)
    return [(f"{e['name']} · {ROLE_LABELS[roles[e['name']]]}" if e["name"] in roles else e["name"], e["name"])
            for e in _info(step)["layers"] if not e.get("raw")]


def _entry(step, name):
    return next((e for e in _info(step)["layers"] if e["name"] == name), None)


def _source_default(step, params):
    layers = [e for e in _info(step)["layers"] if not e.get("raw")]
    roles = current_roles(step)
    return (next((e["name"] for e in layers if e["kind"] == "lognorm_reversible"), None)
            or next((e["name"] for e in layers if roles.get(e["name"]) == "counts"), None)
            or (layers[0]["name"] if layers else None))


def _op_default(step, params):
    src = params.get("source")
    e = _entry(step, src)
    role = current_roles(step).get(src)
    if e and e["kind"] == "lognorm_reversible":
        return "rebuild"
    return "normalize" if role == "counts" else "scale" if role == "lognorm" else "copy"


def _name_default(step, params) -> str:
    op = params.get("operation")
    return {"rebuild": "counts", "normalize": "lognorm", "scale": "scaled"}.get(op, f"{params.get('source') or 'layer'}_copy")


def _role_default(step, params) -> str:
    op = params.get("operation")
    return {"rebuild": "counts", "normalize": "lognorm", "scale": "scaled"}.get(op) or current_roles(step).get(params.get("source"), "ignore")


def _is(op):
    return lambda step, params: params.get("operation") == op


def _partial(step, params) -> bool:
    e = _entry(step, params.get("source"))
    return params.get("operation") == "rebuild" and bool(e and 0 < e.get("n_exact", 0) < e.get("n_cells", 0))


def _fmt(n: int) -> str:
    return f"{n:,}"


def _keep_label(step, params) -> str:
    e = _entry(step, params.get("source"))
    return f"Keep only the {_fmt(e['n_exact'])} exact cells" if e and "n_exact" in e else "Keep only the exact cells"


def exact_note(e: dict | None) -> str | None:
    """"6,558 of 8,057 cells exact · the rest rounded", "All 8,057 cells exact" (estimated: "About ...")."""
    if not e or "n_exact" not in e:
        return None
    if e["n_exact"] >= e["n_cells"]:
        return f"All {_fmt(e['n_cells'])} cells exact"
    return f"{'About ' if e.get('exact_estimated') else ''}{_fmt(e['n_exact'])} of {_fmt(e['n_cells'])} cells exact · the rest rounded"


def fmt_bytes(b: float) -> str:
    """Decimal units, a no-break space before the unit: "320 MB", "1.2 GB"."""
    if b >= 1e9:
        return f"{b / 1e9:.1f} GB"
    return f"{max(1, round(b / 1e6))} MB"


def added_bytes(m, op: str, zero_center: bool = True) -> int:
    """About what the new layer takes."""
    import numpy as np
    import scipy.sparse as sp

    n, g = (int(x) for x in m.shape)
    dense = n * g * 4
    if sp.issparse(m):
        nnz = int(m.nnz)
        stored = int(m.data.nbytes + m.indices.nbytes + m.indptr.nbytes)
    else:
        nnz, stored = n * g, int(np.asarray(m).nbytes)
    if op == "copy":
        return stored
    if op == "scale" and (zero_center or not sp.issparse(m)):
        return dense
    return nnz * 8 + (n + 1) * 4


def transform_panel(step, values: dict) -> dict:
    """The panel's extras: the note under Rebuild counts, the amber note under Normalize, the size line, and why
    Rebuild counts is off for this source."""
    adata = step.parent.dataset.adata
    src = values.get("source")
    op = values.get("operation")
    e = _entry(step, src)
    roles = current_roles(step)
    out = {
        "exact_note": exact_note(e) if op == "rebuild" else None,
        "source_note": SOURCE_NOT_COUNTS if op == "normalize" and src and roles.get(src) != "counts" else None,
        "rebuild_reason": None if e and e["kind"] == "lognorm_reversible" else NEEDS_REVERSIBLE,
        "adds": None,
    }
    if _lazy_group(adata) is None and src:
        m = adata.X if src == "X" else adata.layers[src] if src in adata.layers else None
        if m is not None and op in OPERATIONS:
            out["adds"] = f"Adds about {fmt_bytes(added_bytes(m, op, bool(values.get('zero_center', True))))}"
    return out


def name_problem(adata, name) -> str | None:
    from sclab.utils import layer_keys

    name = (name or "").strip() if isinstance(name, str) else ""
    if not name:
        return NAME_REQUIRED
    if not _NAME_RE.fullmatch(name):
        return NAME_CHARS
    if name == "X" or name in layer_keys(adata):
        return NAME_USED
    return None


def _base_note(adata, ds) -> dict:
    from sclab.utils import layer_keys

    n = note(adata)
    if n is not None and not n.get("legacy"):
        return n
    ref = _x_ref(adata)
    return {"v": 2, "roles": {}, "analyze": ref or "X", "x_file": None,
            "counts_layer": ds.counts_layer if ds.counts_layer in layer_keys(adata) else None,
            "counts_from_x": False, "open": None, "warn": False}


def _step_classes():
    """The two step classes (built lazily: sclab is imported on first use)."""
    from sclab.dataset.processor import schema
    from sclab.dataset.processor.step import Step

    class LayerRoles(Step):
        """The role of each matrix and the one to analyze (see the module docstring). On a view-only dataset it loads
        X and the layers first, then the dataset can be analyzed."""

        name = ROLES_STEP
        description = ROLES_STEP
        title = ROLES_TITLE
        short_label = "Roles"
        category = "Processing"
        order = 4  # next to Attach Metadata (5)
        lazy_ok = True
        run_button_description = "Apply"
        params = [
            schema.Data("roles", "Roles", schema.Source(_roles_default, "LayerRoles")),
            schema.Choice("analyze", "Analyze with", schema.Source(_analyze_options, "AnalyzeOptions"),
                          schema.Source(_analyze_default, "CurrentAnalyze")),
        ]

        def tool(self, params):
            return ""

        def validate(self, params):
            from sclab.utils import layer_keys

            adata = self.parent.dataset.adata
            info = _info(self)
            try:
                names = list(dict.fromkeys([*layer_keys(adata), *(e["name"] for e in info["layers"] if e["name"] != "X")]))
                check_roles(params.get("roles"), names, info["has_x"])
            except ValueError as e:
                return str(e)
            if params.get("analyze") is None:
                return NO_ANALYZE
            return None

        def resolved_params(self, params: dict) -> dict:
            out = {"roles": dict(params.get("roles") or {}), "analyze": params.get("analyze")}
            self._recorded = out  # the run adds what it did (x_kept, raw_counts, counts_from_x)
            return out

        def function(self, roles=None, analyze=None):
            ds = self.parent.dataset
            adata = ds.adata
            lazy = _lazy_group(adata) is not None
            if lazy:
                load(adata)
            prev_n = note(adata) or {}
            prev, prev_raw = prev_n.get("x_file"), prev_n.get("raw_layer")
            n = apply_roles(adata, roles or {}, analyze)
            layer = n["counts_layer"]  # None: no raw counts (sclab dev67)
            rec = getattr(self, "_recorded", {})
            # "raw_counts", not "counts_layer": sclab's codegen would render that key as its header variable
            rec.update(analyze=n["analyze"], raw_counts=n["counts_layer"], counts_from_x=n["counts_from_x"],
                       x_kept=n["x_file"] if n["x_file"] != prev else None)
            if n.get("raw_layer") and n["raw_layer"] != prev_raw:
                rec["raw_layer"] = n["raw_layer"]
            if layer != ds.counts_layer:
                ds.set_counts_layer(layer)
            if lazy:
                ds.load_adata(adata, copy=False)
            self._info_key = None

        def to_code(self, params: dict) -> str | None:
            return "\n".join(roles_code(params.get("analyze"), params.get("raw_counts"),
                                        bool(params.get("counts_from_x")), params.get("x_kept"), params.get("roles"),
                                        params.get("raw_layer")))

    class TransformLayer(Step):
        """A new layer from another: counts rebuilt from log-normalized data, normalized and log1p, scaled, or a
        copy; its role, and optionally the matrix to analyze."""

        name = TRANSFORM_STEP
        description = TRANSFORM_STEP
        title = TRANSFORM_TITLE
        short_label = "Transform"
        category = "Processing"
        order = 4
        run_button_description = "Create layer"
        params = [
            schema.Choice("source", "Source", schema.Source(_source_options, "TransformSources"),
                          schema.Source(_source_default, "TransformSource")),
            schema.Choice("operation", "Operation", [(v, k) for k, v in OPERATIONS.items()],
                          schema.Source(_op_default, "TransformOperation")),
            schema.Bool("keep_exact", _keep_label, False, visible=_partial),
            schema.Float("target_sum", "Target sum", 10000.0, visible=_is("normalize")),
            schema.Bool("zero_center", "Zero center", True, visible=_is("scale")),
            schema.Float("clip", "Clip at", 10.0, visible=_is("scale")),
            schema.Text("new_name", "New layer name", schema.Source(_name_default, "TransformName")),
            schema.Choice("role", "Role of the new layer", [(v, k) for k, v in ROLE_LABELS.items()],
                          schema.Source(_role_default, "TransformRole")),
            schema.Bool("analyze", "Analyze with this layer", False),
        ]

        def tool(self, params):
            return ""

        def validate(self, params):
            adata = self.parent.dataset.adata
            src = params.get("source")
            if src is None:
                return "Choose a source"
            op = params.get("operation")
            if op == "rebuild" and (e := _entry(self, src)) is not None and e["kind"] != "lognorm_reversible":
                return NEEDS_REVERSIBLE
            if problem := name_problem(adata, params.get("new_name")):
                return problem
            if params.get("analyze") and params.get("role") not in _ANALYZABLE:
                return ANALYZE_ROLE
            return None

        def resolved_params(self, params: dict) -> dict:
            op = params.get("operation")
            out = {"source": params.get("source"), "operation": op, "new_name": str(params.get("new_name") or "").strip(),
                   "role": params.get("role"), "analyze": bool(params.get("analyze"))}
            if op == "rebuild":
                out["keep_exact"] = bool(params.get("keep_exact")) and _partial(self, params)
            elif op == "normalize":
                out["target_sum"] = float(params.get("target_sum") or 10000.0)
            elif op == "scale":
                out["zero_center"] = bool(params.get("zero_center"))
                out["clip"] = None if params.get("clip") is None else float(params["clip"])
            self._recorded = out  # the run adds n_exact, n_cells (a rebuild) and x_kept
            return out

        def function(self, source, operation, new_name, role, analyze=False, keep_exact=False, target_sum=10000.0,
                     zero_center=True, clip=10.0):
            ds = self.parent.dataset
            adata = ds.adata
            new_name = str(new_name).strip()
            m = adata.X if source == "X" else adata.layers[source]
            rec = getattr(self, "_recorded", {})
            exact = None
            if operation == "rebuild":
                mat, exact = rebuild_counts(m)
                adata.layers[new_name] = mat
                adata.obs[f"{new_name}_exact"] = exact
                rec.update(n_exact=int(exact.sum()), n_cells=int(exact.size))
            else:
                adata.layers[new_name] = transform(m, operation, target_sum=target_sum, zero_center=zero_center, clip=clip)
            n = _base_note(adata, ds)
            roles = dict(n["roles"])
            if role == "counts":
                roles = {k: ("ignore" if v == "counts" else v) for k, v in roles.items()}
                n.update(counts_layer=new_name, counts_from_x=False)
                ds.set_counts_layer(new_name)
            roles[new_name] = role
            n["roles"] = roles
            x_kept = None
            if analyze:
                if adata.X is not None and _x_ref(adata) is None:  # the file's X: kept, by reference
                    from sclab.utils import layer_keys

                    x_kept = _free(layer_keys(adata), X_FILE)
                    adata.layers[x_kept] = adata.X
                    n["x_file"] = x_kept
                    if "X" in roles:
                        roles[x_kept] = roles.pop("X")
                adata.X = adata.layers[new_name]
                n["analyze"] = new_name
            rec["x_kept"] = x_kept
            write_note(adata, n)
            if operation == "rebuild" and keep_exact and exact is not None and not exact.all():
                import pandas as pd

                ds.filter_rows(pd.Index(adata.obs_names[exact]))
            self._info_key = None

        def to_code(self, params: dict) -> str | None:
            op, src, new = params.get("operation"), params.get("source"), params.get("new_name")
            m = "adata.X" if src == "X" else f"adata.layers[{_q(src)}]"
            lines = []
            if op == "rebuild":
                col = f"{new}_exact"
                lines += [*HELPERS["rebuild"].rstrip("\n").split("\n"), "",
                          f"adata.layers[{_q(new)}], adata.obs[{_q(col)}] = rebuild_counts({m})"]
                if params.get("keep_exact"):
                    lines.append(f"adata = adata[adata.obs[{_q(col)}].to_numpy()].copy()  # only the exact cells")
            elif op == "normalize":
                lines += [*HELPERS["normalize"].rstrip("\n").split("\n"), "",
                          f"adata.layers[{_q(new)}] = normalize_log1p({m}, target_sum={float(params.get('target_sum') or 10000.0)!r})"]
            elif op == "scale":
                clip = params.get("clip")
                lines += [*HELPERS["scale"].rstrip("\n").split("\n"), "",
                          f"adata.layers[{_q(new)}] = scale({m}, zero_center={bool(params.get('zero_center'))!r}, "
                          f"max_value={None if clip is None else float(clip)!r})"]
            else:
                lines.append(f"adata.layers[{_q(new)}] = {m}.copy()")
            if params.get("role") == "counts":
                lines.append(f"counts_layer = {_q(new)}  # raw counts")
            if params.get("analyze"):
                if params.get("x_kept"):
                    lines.append(f"adata.layers[{_q(params['x_kept'])}] = adata.X  # the file's X, kept")
                lines.append(f"adata.X = adata.layers[{_q(new)}]  # analyze with {new}")
            return "\n".join(lines)

    return LayerRoles, TransformLayer


_CLASSES = None


def step_classes():
    global _CLASSES
    if _CLASSES is None:
        _CLASSES = _step_classes()
    return _CLASSES


def add_steps(session) -> None:
    """The steps Layer roles and Transform layer in a Session (under Processing, next to Attach Metadata)."""
    missing = [c for c in step_classes() if c.description not in session.processor.steps]
    if missing:
        session.processor.add_steps({"Processing": missing})
