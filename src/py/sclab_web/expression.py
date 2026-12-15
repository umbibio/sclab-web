"""Expression data: which matrix is X and which layer holds the raw counts.

Files made outside sclab may have no X (the data only in layers) or no raw counts (processed files: log-normalized
data only). Here:

- detection: what X and each layer hold, from a sample of rows read cheaply (h5py / zarr slices for a file not
  opened yet, the matrix itself once in memory): "counts" (non-negative integers), "lognorm_reversible" (log1p of
  counts scaled per cell: expm1 of a row divided by its smallest value, or that value over k = 2..5, gives whole
  numbers), "lognorm" (non-negative, non-integer, expm1 row sums near-constant) and "other" (negatives: scaled; or
  anything else). ``dataset.inspect`` reports it with the size check's defaults (``file_info``);
- the choice at open (``apply_choice``, before the Session): a layer as X (a reference, no copy) and the counts
  layer: an existing layer, counts rebuilt from a reversible layer (``rebuild_counts``), or none. Recorded in
  ``adata.uns["sclab"]["web_x_layer"]`` (it travels with a snapshot or an export) for the summary, the Session's
  counts layer and the generated code (``code``);
- the step "Expression data" (``ExpressionData``, set_expression), which changes the choice after opening.

sclab before dev64 copied X into the counts layer whenever that layer was missing, also when X is log data. "None"
kept it from doing so: the Session is built with X standing in as the counts layer for the time of the construction,
then that entry is removed (``no_copy``). Feature-detected (``sclab_copies_x``): sclab dev64 (the pin) copies only raw
counts, so the workaround does nothing. Steps that need counts get the reason "Needs counts · set them in Expression
data" (``counts_reason``; sclab dev64 says "Needs a counts layer", with a tail for some steps, mapped to the same).
"""

from __future__ import annotations

import json

UNS_KEY = "web_x_layer"  # in adata.uns["sclab"]: JSON, see _note
EXACT_COLUMN = "counts_rebuilt_exact"
STEP = "set_expression"
NEEDS_COUNTS = "Needs counts · set them in Expression data"
SCLAB_NEEDS_COUNTS = "Needs a counts layer"  # sclab dev64's reason
ENSURE_CALL = "sclab.dataset.ensure_x_and_counts(adata, counts_layer)"  # sclab dev64's script header, after the load

LABELS = {
    "counts": "Integer counts",
    "lognorm_reversible": "Log-normalized · reversible",
    "lognorm": "Log-normalized",
    "other": "Scaled or other",
}
_LOG_KINDS = ("lognorm", "lognorm_reversible")

SAMPLE_ROWS = 500  # rows read to classify a matrix: 5 blocks of 100, spread over the cells
_BLOCKS = 5
FULL_NNZ = 50_000_000  # a reversible matrix up to this many stored values is read whole to count the exact cells
_CHUNK_NNZ = 4_000_000  # stored values per chunk of that pass
_TOL, _TOL_REL = 1e-3, 2e-6  # |q - round(q)| allowed, q the value in counts (float32 log data: ~2.4e-7 relative)
_TOL_MAX = 0.01  # never more: past it float32 can't tell whole counts from fractional ones (e.g. thirds in multi-mapped data)
_MAX_K = 5  # a cell's smallest value may be up to 5 counts
_REVERSIBLE_MIN = 0.5  # fraction of the sampled cells that must invert for "lognorm_reversible"
_SUM_SPREAD = 0.01  # expm1 row sums within 1% of their median: near-constant

AUTO = object()  # a parameter not given: the defaults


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
    n = len(indptr) - 1
    if data.size == 0:
        return {"kind": "counts"}  # all zeros
    if not np.all(np.isfinite(data)) or np.any(data < 0):
        return {"kind": "other"}
    if np.all(data == np.floor(data)):
        return {"kind": "counts"}
    _, exact = invert_rows(data, indptr)
    frac = float(exact.mean()) if n else 0.0
    counts = np.diff(indptr)
    rows = np.flatnonzero(counts)
    sums = np.add.reduceat(np.expm1(data), indptr[rows]) if rows.size else np.zeros(0)
    med = float(np.median(sums)) if sums.size else 0.0
    constant = med > 0 and float(sums.max() - sums.min()) <= _SUM_SPREAD * med
    target = _nice(med) if constant else None
    if frac >= _REVERSIBLE_MIN:
        return {"kind": "lognorm_reversible", "reversible_fraction": round(frac, 4), "target_sum": target}
    if constant:
        return {"kind": "lognorm", "target_sum": target}
    return {"kind": "other"}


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
            out = {"kind": "other"}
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


# ---------------------------------------------------------------- the size check's facts and defaults


def _defaults(entries: list[dict], has_x: bool) -> dict:
    """The section's flags and defaults from the kinds of X ("X", first) and the layers (the designer's rules: Use as X:
    X if it is log-normalized or counts, else the first log-normalized layer, else the first integer layer; Counts:
    the first integer layer, else a rebuild from a reversible matrix, else none)."""
    x = entries[0] if has_x else None
    layers = entries[1:] if has_x else entries
    ints = [e["name"] for e in layers if e["kind"] == "counts"]
    if "counts" in ints:  # sclab's own name first
        ints.remove("counts")
        ints.insert(0, "counts")
    counts_like = bool(ints) or (x is not None and x["kind"] == "counts")
    show = not has_x or not counts_like
    out = {"has_x": has_x, "layers": entries, "show": show}
    if not show:  # as before: X stays, the counts layer is sclab's ("counts", else a copy of the integer X)
        out.update(headline=None, default_x=None, default_counts={"layer": "counts" if "counts" in ints else "X"})
        return out
    out["headline"] = (
        "No X and no counts layer in the file" if not has_x and not counts_like
        else "No X in the file" if not has_x else "No counts layer found"
    )
    if x is not None and x["kind"] in ("counts", *_LOG_KINDS):
        default_x = None
    else:
        default_x = next((e["name"] for e in layers if e["kind"] in _LOG_KINDS), None) or (ints[0] if ints else None)
        if default_x is None:
            default_x = None if has_x else layers[0]["name"]
    out["default_x"] = default_x
    rev = [e["name"] for e in entries if e["kind"] == "lognorm_reversible"]
    if ints:
        out["default_counts"] = {"layer": ints[0]}
    elif x is not None and x["kind"] == "counts" and default_x is None:
        out["default_counts"] = {"layer": "X"}
    elif rev:
        x_used = "X" if default_x is None else default_x  # the matrix used as X first, when it is reversible
        out["default_counts"] = {"rebuild": x_used if x_used in rev else rev[0]}
    else:
        out["default_counts"] = {"none": True}
    return out


def _entries(readers: list[tuple[str, _Reader]], full: bool) -> list[dict]:
    """Each matrix described; reversible ones counted exactly while the values read whole stay within FULL_NNZ, all
    matrices together (the size check, and an open with the defaults, wait for it); the others from the sample."""
    out, budget = [], FULL_NNZ
    for name, r in readers:
        shape = getattr(r, "shape", None) or r.m.shape
        cost = r.nnz if r.nnz is not None else int(shape[0]) * int(shape[1])  # a dense matrix: every value
        whole = full and cost <= budget
        kind = _classify(r, r.n_obs, whole)
        if whole and "n_exact" in kind:
            budget -= cost
        out.append(describe(name, kind))
    return out


def file_info(group, *, full: bool = True) -> dict | None:
    """``dataset.inspect``'s ``expression`` for an h5ad's root (h5py) or a zarr's root group: X's and each layer's
    kind, the section's flags and defaults. None when there is no matrix (or it can't be told)."""
    try:
        elems = []
        if "X" in group:
            elems.append(("X", group["X"]))
        if "layers" in group:
            elems += [(k, group["layers"][k]) for k in group["layers"]]
        if not elems:
            return None
        return _defaults(_entries([(k, _StoreReader(e)) for k, e in elems], full), "X" in group)
    except Exception as e:  # noqa: BLE001 - the size check goes on without it
        print(f"expression: {type(e).__name__}: {e}")
        return None


def adata_info(adata) -> dict:
    """``file_info`` of an AnnData in memory (X as it is now; X a layer's reference is listed once, as that layer)."""
    from sclab.utils import layer_keys

    names = layer_keys(adata)
    has_x = adata.X is not None and not any(adata.layers[k] is adata.X for k in names)
    readers = ([("X", _MemReader(adata.X))] if has_x else []) + [(k, _MemReader(adata.layers[k])) for k in names]
    return _defaults(_entries(readers, True), has_x)


# ---------------------------------------------------------------- counts rebuilt from log-normalized data


def rebuild_counts(m):
    """Counts from a log1p-of-scaled-counts matrix: per cell ``round(expm1(x) / unit)``, the unit of invert_rows (the
    cell's smallest value, or that over k = 2..5, whichever gives whole numbers; the smallest value when none does).
    Returns (CSR int32 counts, per-cell bool: exact). The same math as the helper the generated code defines (_HELPER)."""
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


# the generated code's copy of rebuild_counts and invert_rows (plain numpy and scipy); kept equal by the tests
_HELPER = '''def rebuild_counts(m, tol=1e-3, tol_rel=2e-6, tol_max=0.01, max_k=5):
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
'''


# ---------------------------------------------------------------- the choice, applied and recorded


def _uns(adata) -> dict:
    if not isinstance(adata.uns.get("sclab"), dict):
        adata.uns["sclab"] = {}
    return adata.uns["sclab"]


def note(adata) -> dict | None:
    """The recorded choice, else None. Notes of sclab-web 0.1.0-dev.30 ({"layer", "counts_like"}: a layer stood in for
    a missing X, sclab made the counts) come with ``legacy``."""
    uns = adata.uns.get("sclab") if hasattr(adata.uns, "get") else None
    raw = uns.get(UNS_KEY) if isinstance(uns, dict) else None
    try:
        n = json.loads(raw) if isinstance(raw, str) else None
    except ValueError:
        return None
    if not isinstance(n, dict):
        return None
    if "counts" not in n:
        if not isinstance(n.get("layer"), str):
            return None
        return {"layer": n["layer"], "counts": {"layer": "X"}, "counts_layer": None, "auto": True, "legacy": True,
                "file_x": False, "counts_like": bool(n.get("counts_like"))}
    return n


def _write_note(adata, n: dict) -> None:
    _uns(adata)[UNS_KEY] = json.dumps(n)


def absent_name(adata) -> str:
    """A counts layer name no layer has: the Session's counts layer when there are no counts."""
    from sclab.utils import layer_keys

    names = set(layer_keys(adata))
    name, i = "counts", 1
    while name in names:
        name = "counts_none" if i == 1 else f"counts_none_{i}"
        i += 1
    return name


def _free_name(adata, base: str = "counts") -> str:
    from sclab.utils import layer_keys

    names = set(layer_keys(adata))
    if base not in names:
        return base
    i = 1
    while f"{base}_rebuilt{'' if i == 1 else f'_{i}'}" in names:
        i += 1
    return f"{base}_rebuilt{'' if i == 1 else f'_{i}'}"


def parse_counts(c) -> dict:
    """A counts choice as a dict ({"layer"} | {"rebuild", "keep_exact"?} | {"none": True}) from that dict or the step's
    string form ("layer:<name>", "rebuild:<name>", "none")."""
    if isinstance(c, str):
        kind, _, name = c.partition(":")
        if kind == "none":
            return {"none": True}
        if kind in ("layer", "rebuild") and name:
            return {kind: name}
        raise ValueError(f"Unknown counts choice {c!r}")
    if isinstance(c, dict):
        if c.get("none"):
            return {"none": True}
        if isinstance(c.get("layer"), str):
            return {"layer": c["layer"]}
        if isinstance(c.get("rebuild"), str):
            return {"rebuild": c["rebuild"], **({"keep_exact": True} if c.get("keep_exact") else {})}
    raise ValueError(f"Unknown counts choice {c!r}")


def counts_str(c: dict) -> str:
    return "none" if c.get("none") else f"layer:{c['layer']}" if "layer" in c else f"rebuild:{c['rebuild']}"


def text(x_layer: str | None, counts: dict, n_exact: int | None = None, n_cells: int | None = None) -> str:
    """"X ← logcounts · counts rebuilt (6,505 exact)": the history's words for a choice (the app formats a
    set_expression entry the same way)."""
    parts = [f"X ← {x_layer}" if x_layer and x_layer != "X" else "X kept"]
    if counts.get("none"):
        parts.append("no counts")
    elif "layer" in counts:
        parts.append("counts ← X" if counts["layer"] == "X" else f"counts ← {counts['layer']}")
    else:
        dropped = ", rest dropped" if counts.get("keep_exact") and n_exact is not None and n_exact < (n_cells or 0) else ""
        parts.append(f"counts rebuilt ({n_exact:,} exact{dropped})" if n_exact is not None else "counts rebuilt")
    return " · ".join(parts)


def apply_choice(adata, x_layer=AUTO, counts=AUTO) -> None:
    """Before the Session: X and the counts layer as chosen (``x_layer``: a layer's name, None to keep X; ``counts``,
    see parse_counts), else the defaults (``adata_info``). Recorded in uns (see note) unless nothing differs from
    before (X present, a counts-like matrix, nothing chosen). A choice already recorded in ``adata`` (a snapshot, a
    dataset moved between backends) stays as it is. ValueError: no matrix at all; a layer that isn't there."""
    from sclab.utils import layer_keys

    names = layer_keys(adata)
    if adata.X is None and not names:
        raise ValueError("No expression matrix · the file has no X and no layers")
    if note(adata) is not None:
        return
    auto = x_layer is AUTO and counts is AUTO
    if x_layer is AUTO or counts is AUTO:
        info = adata_info(adata)
        if auto and not info["show"]:
            return  # as before: sclab's counts layer
        if x_layer is AUTO:
            x_layer = info["default_x"]
        if counts is AUTO:
            counts = info["default_counts"]
    counts = parse_counts(counts)
    file_x = adata.X is not None
    if x_layer is not None and x_layer not in names:
        raise ValueError(f"No layer {x_layer} in the file")
    if x_layer is None and not file_x:
        raise ValueError("No X in the file · choose a layer as X")
    n = {"layer": x_layer, "counts": counts, "auto": auto, "file_x": file_x}
    n.update(_apply_counts(adata, counts, names))
    if x_layer is not None:
        adata.X = adata.layers[x_layer]  # a reference, no copy
    n["open"] = {"layer": x_layer, "counts": counts, "file_x": file_x, **{k: n[k] for k in ("n_exact", "n_cells", "target") if k in n}}
    n["counts_like"] = n["counts_layer"] is not None  # read by 0.1.0-dev.30
    _write_note(adata, n)


def _apply_counts(adata, counts: dict, names) -> dict:
    """The counts part of a choice, on ``adata``: {"counts_layer", and for a rebuild "n_exact", "n_cells", "target"}."""
    if counts.get("none"):
        return {"counts_layer": None}
    if "layer" in counts:
        name = counts["layer"]
        if name == "X":
            return {"counts_layer": "counts"}  # sclab copies X into it
        if name not in names:
            raise ValueError(f"No layer {name} in the file")
        return {"counts_layer": name}
    src = counts["rebuild"]
    if src != "X" and src not in names:
        raise ValueError(f"No layer {src} in the file")
    m = adata.X if src == "X" else adata.layers[src]
    if m is None:
        raise ValueError("No X in the file to rebuild counts from")
    mat, exact = rebuild_counts(m)
    target = _free_name(adata)
    adata.layers[target] = mat
    adata.obs[EXACT_COLUMN] = exact
    out = {"counts_layer": target, "target": target, "n_exact": int(exact.sum()), "n_cells": int(exact.size)}
    if counts.get("keep_exact") and not exact.all():
        adata._inplace_subset_obs(exact)
    return out


# ---------------------------------------------------------------- the Session's counts layer


_COPIES = None


def sclab_copies_x() -> bool:
    """Whether sclab's DatasetCore copies a non-count X into a missing counts layer (dev62 did; dev64, the pin, copies
    raw counts only: False). Probed once on a 1 x 2 matrix."""
    global _COPIES
    if _COPIES is None:
        import numpy as np
        from anndata import AnnData
        try:
            from sclab.dataset import DatasetCore
        except ImportError:
            from sclab.dataset._dataset import DatasetCore

        import warnings

        a = AnnData(np.array([[0.5, 1.5]], dtype=np.float32))
        try:
            with warnings.catch_warnings():  # dev64 warns that there is no counts layer
                warnings.simplefilter("ignore")
                DatasetCore(a, counts_layer="counts", copy=False)
            _COPIES = "counts" in a.layers
        except Exception:  # noqa: BLE001
            _COPIES = True
    return _COPIES


def _x_raw(adata) -> bool:
    """X looks like raw counts to sclab (it reads all values)."""
    from sclab.utils import looks_like_raw_counts

    return bool(looks_like_raw_counts(adata.X))


def check_x(adata, lazy: bool) -> None:
    """The guard before every Session (and Session.load_x's end): sclab must never fill an X of None itself (dev64's
    ensure_x_and_counts would); apply_choice sets one first. A lazy read is the exception: X is in its store."""
    if adata.X is None and not lazy:
        raise ValueError("No X in the file · choose a layer as X")


def session_counts(adata) -> str | None:
    """The counts layer to build the Session with, from the recorded choice: None (sclab's: the stored one, else
    "counts", copied from X if missing) when nothing was chosen; with counts "none", a name no layer has."""
    n = note(adata)
    if n is None or n.get("legacy"):
        return None
    if n["counts_layer"] is None:
        return absent_name(adata)
    return n["counts_layer"]


class no_copy:
    """With counts "none": X stands in as the counts layer while sclab builds (or loads) the dataset, so it doesn't copy
    X into it; removed after. Nothing to do with a sclab that doesn't copy a non-count X (sclab_copies_x: dev64) unless
    X looks like raw counts (dev64 still copies those)."""

    def __init__(self, adata, layer: str | None):
        n = note(adata)
        self.on = (n is not None and not n.get("legacy") and n["counts_layer"] is None and layer is not None
                   and adata.X is not None and layer not in adata.layers and (sclab_copies_x() or _x_raw(adata)))
        self.adata, self.layer = adata, layer

    def __enter__(self):
        if self.on:
            self.adata.layers[self.layer] = self.adata.X
        return self

    def __exit__(self, *exc):
        if self.on and self.layer in self.adata.layers:
            del self.adata.layers[self.layer]
        return False


# ---------------------------------------------------------------- the summary, warnings, the generated code


def summary(adata) -> dict | None:
    """The summary's ``expression`` (see protocol.ts ExpressionNote), else None."""
    n = note(adata)
    if n is None:
        return None
    out = {
        "x_layer": n["layer"],
        "counts": n["counts"],
        "counts_layer": n.get("counts_layer") if not n.get("legacy") else "counts",
        "auto": bool(n.get("auto")),
        "text": text(n["layer"], n["counts"], n.get("n_exact"), n.get("n_cells")),
    }
    for k in ("n_exact", "n_cells"):
        if k in n:
            out[k] = n[k]
    o = n.get("open")
    if isinstance(o, dict):
        out["open"] = {"x_layer": o["layer"], "counts": o["counts"],
                       "text": text(o["layer"], o["counts"], o.get("n_exact"), o.get("n_cells"))}
    return out


def open_warnings(adata) -> list[str]:
    """The notice after an open when the backend chose (no choice was sent: the size check's section did not show it),
    in the words of 0.1.0-dev.30 for the X part."""
    n = note(adata)
    if n is None or not n.get("auto"):
        return []
    o = n.get("open") or n
    if n.get("legacy"):
        t = f"No X in the file · using layer {n['layer']} as X"
        return [t if n.get("counts_like") else t + " · steps that need counts may be off"]
    head = f"No X in the file · using layer {o['layer']} as X" if o["layer"] and not o.get("file_x") else (
        f"Using layer {o['layer']} as X" if o["layer"] else "No counts layer found")
    c = o["counts"]
    if c.get("none"):
        tail = " · steps that need counts are off"
    elif "rebuild" in c:
        nx, nc = o.get("n_exact"), o.get("n_cells")
        tail = f" · counts rebuilt from {c['rebuild']}" + (f" · {nx:,} of {nc:,} cells exact" if nx is not None and nx < (nc or 0) else "")
    else:
        tail = ""
    return [head + tail]


def _x_line(layer: str, file_x: bool) -> str:
    return f"adata.X = adata.layers[{json.dumps(layer)}]  # " + ("chosen as X" if file_x else "the file has no X")


def choice_code(x_layer, counts: dict, file_x: bool, target: str | None, absent: str | None = None) -> list[str]:
    """Lines applying a choice (after the load line, or a set_expression entry): the counts first (a rebuild reads the
    matrix before X changes), then X."""
    lines = []
    if "rebuild" in counts:
        src = counts["rebuild"]
        m = "adata.X" if src == "X" else f"adata.layers[{json.dumps(src)}]"
        lines += [*_HELPER.rstrip("\n").split("\n"), "",
                  f"adata.layers[{json.dumps(target)}], adata.obs[{json.dumps(EXACT_COLUMN)}] = rebuild_counts({m})"]
        if counts.get("keep_exact"):
            lines.append(f"adata = adata[adata.obs[{json.dumps(EXACT_COLUMN)}].to_numpy()].copy()  # only the exact cells")
    if x_layer is not None and x_layer != "X":
        lines.append(_x_line(x_layer, file_x))
    return lines


def code(script: str, adata) -> str:
    """The generated script with the open-time choice right after its load line, so it reproduces the data: before
    the header's ``sclab.dataset.ensure_x_and_counts(adata, counts_layer)`` (sclab dev64's codegen adds it when a step
    uses the counts layer), which then finds X and the counts in place; with counts none, without that call (it
    would copy an integer X into the counts layer)."""
    n = note(adata)
    if n is None:
        return script
    lines = script.split("\n")
    i = next((k for k, ln in enumerate(lines) if ln.startswith("adata = ")), None)
    if i is None:
        return script
    if n.get("legacy"):
        lines.insert(i + 1, _x_line(n["layer"], False))
        return "\n".join(lines)
    o = n.get("open")  # None: nothing chosen at open (the set_expression entries carry their own code)
    if o is not None:
        lines[i + 1 : i + 1] = choice_code(o["layer"], o["counts"], bool(o.get("file_x")), o.get("target"))
    if n["counts"].get("none") or (o is not None and o["counts"].get("none")):
        for k, ln in enumerate(lines):
            if ln.startswith(ENSURE_CALL):
                del lines[k]
                break
    return "\n".join(lines)


# ---------------------------------------------------------------- steps that need counts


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
        return _uses_counts_layer(session._step(step_name, available=False))
    except KeyError:
        return False


def counts_reason(session, step_name: str, state: dict) -> str | None:
    """The app's reason for a step that needs counts while there are none: sclab's "Needs a counts layer" (dev64: QC,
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
        step = session._step(step_name, available=False)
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


# ---------------------------------------------------------------- the step "Expression data"


def _cached_kinds(step) -> dict:
    """The panel's detection of X and the layers, cached per matrix object (and shape)."""
    from sclab.utils import layer_keys

    adata = step.parent.dataset.adata
    key = (id(adata.X), adata.shape, tuple((k, id(adata.layers[k])) for k in layer_keys(adata)))
    if getattr(step, "_kinds_key", None) != key:
        step._kinds = adata_info(adata)
        step._kinds_key = key
    return step._kinds


def _x_options(step, params) -> list:
    info = _cached_kinds(step)
    return [(f"{e['name']} · {e['label']}", e["name"]) for e in info["layers"]]


def _x_current(step, params):
    from sclab.utils import layer_keys  # anndata 0.13 also lists X as layers[None]

    adata = step.parent.dataset.adata
    for k in layer_keys(adata):
        if adata.layers[k] is adata.X:
            return k
    return "X"


def _counts_options(step, params) -> list:
    info = _cached_kinds(step)
    out = [(f"{e['name']} · Integer counts", f"layer:{e['name']}") for e in info["layers"] if e["kind"] == "counts" and e["name"] != "X"]
    out += [(f"Rebuild from {e['name']}", f"rebuild:{e['name']}") for e in info["layers"] if e["kind"] == "lognorm_reversible"]
    out.append(("None", "none"))
    return out


def _counts_current(step, params):
    from sclab.utils import layer_keys

    ds = step.parent.dataset
    if ds.counts_layer in layer_keys(ds.adata):
        n = note(ds.adata)
        if n and "rebuild" in n.get("counts", {}) and n.get("counts_layer") == ds.counts_layer:
            return f"rebuild:{n['counts']['rebuild']}"
        return f"layer:{ds.counts_layer}"
    return "none"


def _rebuild_entry(step, params) -> dict | None:
    c = params.get("counts")
    if not isinstance(c, str) or not c.startswith("rebuild:"):
        return None
    src = c.split(":", 1)[1]
    return next((e for e in _cached_kinds(step)["layers"] if e["name"] == src), None)


def _partial(step, params) -> bool:
    e = _rebuild_entry(step, params)
    return bool(e and e.get("n_exact", 0) < e.get("n_cells", 0))


def _keep_label(step, params) -> str:
    e = _rebuild_entry(step, params)
    return f"Keep only the {e['n_exact']:,} exact cells" if e and "n_exact" in e else "Keep only the exact cells"


def counts_note(step, params: dict) -> str | None:
    """The muted line under Counts."""
    c = params.get("counts")
    if c == "none":
        return "Steps that need counts are off"
    e = _rebuild_entry(step, params)
    if not e or "n_exact" not in e:
        return None
    about = "About " if e.get("exact_estimated") else ""
    if e["n_exact"] >= e["n_cells"]:
        return f"All {e['n_cells']:,} cells exact"
    return f"{about}{e['n_exact']:,} of {e['n_cells']:,} cells exact · the rest rounded"


def _step_class():
    """The step class (built lazily: sclab is imported on first use)."""
    from sclab.dataset.processor import schema
    from sclab.dataset.processor.step import Step

    class ExpressionData(Step):
        """Which matrix is X and which layer holds the raw counts (see the module docstring)."""

        name = STEP
        description = STEP
        title = "Expression data"
        short_label = "Expression"
        category = "Processing"
        order = 4  # next to Attach Metadata (5)
        run_button_description = "Apply"
        params = [
            schema.Choice("x_layer", "Use as X", schema.Source(_x_options, "ExpressionLayers"), schema.Source(_x_current, "CurrentX")),
            schema.Choice("counts", "Counts", schema.Source(_counts_options, "CountsChoices"), schema.Source(_counts_current, "CurrentCounts")),
            schema.Bool("keep_exact", _keep_label, False, visible=_partial),
        ]

        def tool(self, params):
            return ""

        def resolved_params(self, params: dict) -> dict:
            out = {k: params.get(k) for k in ("x_layer", "counts", "keep_exact")}
            out["keep_exact"] = bool(out["keep_exact"]) and str(out["counts"]).startswith("rebuild:")
            self._recorded = out  # the run adds what it found (n_exact, n_cells, target)
            return out

        def function(self, x_layer="X", counts="none", keep_exact=False):
            from sclab.utils import layer_keys

            ds = self.parent.dataset
            adata = ds.adata
            names = layer_keys(adata)
            c = parse_counts(counts)
            if "rebuild" in c and keep_exact:
                c["keep_exact"] = True
            n = note(adata) or {"layer": None, "counts": {"layer": ds.counts_layer}, "auto": False,
                                "file_x": True, "counts_layer": ds.counts_layer}
            n.pop("legacy", None)
            rec = getattr(self, "_recorded", {})
            if "rebuild" in c:
                src = c["rebuild"]
                m = adata.X if src == "X" else adata.layers.get(src)
                if m is None:
                    raise ValueError(f"No layer {src}")
                mat, exact = rebuild_counts(m)
                # a rebuild replaces an earlier one (its layer), else takes a free name
                target = n.get("target") if n.get("target") in names else _free_name(adata)
                adata.layers[target] = mat
                adata.obs[EXACT_COLUMN] = exact
                n.update(n_exact=int(exact.sum()), n_cells=int(exact.size), target=target)
                rec.update(n_exact=int(exact.sum()), n_cells=int(exact.size), target=target)
                layer = target
            elif "layer" in c:
                layer = c["layer"]
                if layer not in names:
                    raise ValueError(f"No layer {layer}")
                for k in ("n_exact", "n_cells", "target"):
                    n.pop(k, None)
            else:
                layer = None
                for k in ("n_exact", "n_cells", "target"):
                    n.pop(k, None)
            if x_layer not in (None, "X"):
                if x_layer not in adata.layers:
                    raise ValueError(f"No layer {x_layer}")
                adata.X = adata.layers[x_layer]
                n["layer"] = x_layer
            elif n.get("layer") is not None and adata.layers.get(n["layer"]) is not adata.X:
                n["layer"] = None
            n["counts"] = c
            n["counts_layer"] = layer
            n["auto"] = False
            n["counts_like"] = layer is not None
            _write_note(adata, n)
            ds.set_counts_layer(layer if layer is not None else absent_name(adata))
            if c.get("keep_exact") and not exact.all():
                import pandas as pd

                ds.filter_rows(pd.Index(adata.obs_names[exact]))
            self._kinds_key = None

        def to_code(self, params: dict) -> str | None:
            c = parse_counts(params["counts"])
            if params.get("keep_exact") and "rebuild" in c:
                c["keep_exact"] = True
            lines = choice_code(params.get("x_layer"), c, True, params.get("target") or "counts")
            if c.get("none"):
                lines.append("# counts: none from here on (steps that need counts are off)")
            elif "layer" in c:
                lines.append(f"# counts layer: {json.dumps(c['layer'])}")
            return "\n".join(lines) if lines else None

    return ExpressionData


_CLASS = None


def step_class():
    global _CLASS
    if _CLASS is None:
        _CLASS = _step_class()
    return _CLASS


def add_step(session) -> None:
    """The step "Expression data" in a Session (under Processing, next to Attach Metadata)."""
    if STEP not in session.processor.steps:
        session.processor.add_steps({"Processing": [step_class()]})
