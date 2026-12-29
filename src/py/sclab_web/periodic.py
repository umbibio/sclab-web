"""Periodic genes (docs/contracts/periodic-genes.md): the step over ``sclab.tools.cellflow.periodic_genes`` (raw
counts; the panel runs cosinor), with the History entry of sclab's own step, whose place it takes; the time records and
gene tags the app's pickers read (``DatasetSummary.times`` / ``gene_tags``); and the result's table, profile and peak
times.

The result is what sclab writes: ``var["periodic"]``, ``var["cosinor_*"]``, ``varm["profile"]``,
``varm["cosinor_fit"]``, ``varm["harmonic_amplitudes"]`` and ``uns["periodic_genes"]``. The step adds three keys to
the last, ``time_record``, ``time_values`` and ``time_cells``: digests of the time's record and values and the cells at
the run, so a result made before the time was fitted again is marked."""

from __future__ import annotations

import contextlib
import hashlib
import json
import sys

STEP = "periodic_genes"
ENTRY = "Periodic Genes"  # the step's description, sclab's: the History entry's "step"
TITLE = "Periodic genes"  # the name shown
# the params of one method only (periodic_genes refuses the other's)
OPTIONS = {"cosinor": ("n_harmonics", "alpha"), "periodogram": ("min_pct_power_below",)}
NOT_OFFERED = ("method", "min_pct_power_below")  # left out of steps.list: the panel and the workflow editor run cosinor
KEY = "periodic_genes"  # the result's key: sclab's uns entry
MIN_CELLS = 30  # sclab's MIN_CELLS_PER_BIN (tests/py/test_periodic.py checks they agree)
PEAK_BINS = 50

# the panel's reasons (under Run); the time ones are kept over "Needs raw counts" (rpc step_panel_state)
NEEDS_TIME = "Needs a pseudotime · see Guided Pseudotime"
NEEDS_PERIODIC = "Needs a periodic pseudotime · fit a closed path in Guided Pseudotime"
TIME_REASONS = (NEEDS_TIME, NEEDS_PERIODIC)
NO_BIN = "No bin has 30 cells · use fewer bins"
SOME_BINS = "Some bins have fewer than 30 cells · use fewer bins"  # a periodogram needs every bin

# columns of obs that are not a time though they have a record: Guided Pseudotime's preview order
_NOT_TIMES = ("drawn_path",)

# what every cosinor result has
_COLUMNS = ("cosinor_amplitude", "cosinor_peak_time", "cosinor_padj", "cosinor_r_squared", "cosinor_pvalue",
            "cosinor_intercept", "cosinor_phase")
# the full curve's peak (sclab dev107): its time is the result's "Peak time", its value is in Profile's caption
_CURVE_TIME, _CURVE_VALUE = _CURVE_COLUMNS = ("cosinor_curve_peak_time", "cosinor_curve_peak_value")


def check(label: str) -> str:
    """The app's "Check <field>" (geneSetSteps EN_TEXT.check)."""
    return f"Check {label}"


def too_few_bins(harmonics: int, bins: int) -> str:
    word = "harmonic" if harmonics == 1 else "harmonics"
    return f"Too few bins for {harmonics} {word} · needs {2 * harmonics + 2}, has {bins}"


# ---------------------------------------------------------------- time records and gene tags


def _record(adata, column):
    """``uns[column]`` when it is a time record with a usable ``t_range``, else None."""
    rec = adata.uns.get(column)
    if not isinstance(rec, dict) or rec.get("t_range") is None:
        return None
    try:
        lo, hi = (float(x) for x in rec["t_range"])
    except (TypeError, ValueError, OverflowError):
        return None
    return rec if -float("inf") < lo < hi < float("inf") else None


def _time(adata, column: str) -> dict | None:
    """One obs column's time record as the summary carries it, None without one."""
    import numpy as np

    rec = _record(adata, column)
    if rec is None:
        return None
    periodic, units = rec.get("periodic", False), rec.get("t_units")
    return {
        "column": column,
        "t_range": [float(x) for x in rec["t_range"]],
        # a true boolean only: the text "False" is not one
        "periodic": isinstance(periodic, (bool, np.bool_)) and bool(periodic),
        "t_units": None if units is None else str(units),
    }


def time_records(adata, history=()) -> list[dict]:
    """The obs columns with a time record (``uns[column]`` with ``t_range``), oldest to newest (by the History entry
    that wrote each, else the obs order): ``{column, t_range, periodic, t_units}``."""
    if adata is None:
        return []
    import pandas as pd

    wrote = {}
    for i, e in enumerate(history or ()):
        key = (e.get("params") or {}).get("key_added")
        if key and e.get("status", "success") == "success":
            wrote[str(key)] = i
    out = []
    for column in adata.obs.columns:
        column = str(column)
        if column in _NOT_TIMES or not pd.api.types.is_numeric_dtype(adata.obs[column].dtype):
            continue
        try:
            found = _time(adata, column)
        except Exception as e:  # noqa: BLE001 - a malformed record must not stop the file opening
            print(f"Could not read the time record {column!r}: {type(e).__name__}: {e}", file=sys.stderr)
            continue
        if found is not None:
            out.append(found)
    out.sort(key=lambda t: wrote.get(t["column"], -1))  # stable: the others keep the obs order, before them
    return out


def periodic_times(adata, history=()) -> list[dict]:
    return [t for t in time_records(adata, history) if t["periodic"]]


def is_tag(series) -> bool:
    """A true/false gene column."""
    return str(series.dtype) in ("bool", "boolean")


def gene_tags(adata) -> list[dict]:
    """The true/false var columns, in var order: ``{column, n}`` (the genes tagged)."""
    if adata is None:
        return []
    var = adata.var
    return [{"column": str(c), "n": int(var[c].fillna(False).sum())} for c in var.columns if is_tag(var[c])]


def tagged_genes(adata, column: str) -> list[str]:
    if column not in adata.var.columns or not is_tag(adata.var[column]):
        raise KeyError(f"No gene tag {column!r}")
    hit = adata.var[column].fillna(False).to_numpy(dtype=bool)
    return [str(g) for g in adata.var_names[hit]]


# ---------------------------------------------------------------- bins


def bin_counts(values, tmin: float, tmax: float, n: int):
    """The cells in each of sclab's ``n`` circular time bins (tools/cellflow/utils/periodic_genes.py
    ``_binned_log_profiles``, the same edges; non-finite times left out)."""
    import numpy as np

    period = tmax - tmin
    w = period / n
    edges = np.linspace(tmin - w / 2, tmax - w / 2, n + 1)
    t = np.asarray(values, dtype=float)
    t = t[np.isfinite(t)]
    t = tmin + (t - tmin) % period
    t = np.where(t >= tmax - w / 2, t - period, t)
    idx = np.clip(np.searchsorted(edges, t, side="left") - 1, 0, n - 1)
    return np.bincount(idx, minlength=n)


def _int(v) -> int | None:
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    return int(v) if float(v).is_integer() else None


def max_harmonics(n: int) -> int:
    return (n - 2) // 2


def bins_info(adata, params: dict) -> dict | None:
    """``{bins, smallest, under}`` of the chosen time and Bins (the panel's hint); None while either is unusable."""
    n = _int(params.get("n"))
    key = params.get("time_key")
    if adata is None or n is None or not 4 <= n <= 100 or key not in adata.obs:
        return None
    rec = _record(adata, key)
    if rec is None:
        return None
    counts = bin_counts(adata.obs[key], *(float(x) for x in rec["t_range"]), n)
    return {"bins": n, "smallest": int(counts.min()), "under": int((counts < MIN_CELLS).sum())}


def reason(adata, params: dict, history=()) -> str | None:
    """Why the panel can't start a new run (cosinor), in the order it shows them (raw counts: the app's layer-roles
    reason). Stricter than sclab's step, so a replayed entry is not held to it (replay_reason)."""
    times = time_records(adata, history)
    if not times:
        return NEEDS_TIME
    if params.get("time_key") not in {t["column"] for t in times if t["periodic"]}:
        return NEEDS_PERIODIC
    if params.get("layer") is None:
        return "Needs raw counts · see Layer roles"
    n = _int(params.get("n"))
    if n is None or not 4 <= n <= 100:
        return check("Bins")
    alpha = params.get("alpha")
    if isinstance(alpha, bool) or not isinstance(alpha, (int, float)) or not 0 < alpha <= 1:
        return check("Adjusted p below")
    h = _int(params.get("n_harmonics"))
    if h is None or not 1 <= h <= max_harmonics(n):
        return check("Harmonics")
    info = bins_info(adata, params)
    left = info["bins"] - info["under"]
    if not left:
        return NO_BIN
    if left < 2 * h + 2:
        return too_few_bins(h, left)
    return None


_replay = False


@contextlib.contextmanager
def replaying():
    """Around a replay of History: the step refuses only what sclab's step refuses (not the panel's checks)."""
    global _replay
    before, _replay = _replay, True
    try:
        yield
    finally:
        _replay = before


def replay_reason(step, params: dict) -> str | None:
    """sclab's step's own refusal of a replayed entry (a time that is not periodic, in the app's words)."""
    from sclab.examples.processor_steps import PeriodicGenes

    refused = PeriodicGenes.validate(step, params)
    if refused is None:
        return None
    stored = step.parent.dataset.adata.uns.get(params.get("time_key"), {})
    return NEEDS_PERIODIC if "periodic" in stored and not stored["periodic"] else refused


def _filled_bins(adata, params: dict) -> int | None:
    """The bins with MIN_CELLS cells of a run with ``params``, any Bins, the range taken as sclab takes it (the time's
    record, else the data's to 2 decimals); None when they can't be counted."""
    n, key = _int(params.get("n")), params.get("time_key")
    if adata is None or n is None or n < 1 or key not in adata.obs:
        return None
    t_range = adata.uns.get(key, {}).get("t_range")
    values = adata.obs[key]
    lo, hi = (values.min().round(2), values.max().round(2)) if t_range is None else t_range
    if not hi > lo:
        return None
    return int((bin_counts(values, float(lo), float(hi), n) >= MIN_CELLS).sum())


def error_reason(error: Exception, adata, params: dict) -> str | None:
    """sclab's error of a run as the app's reason, by its ``code``; None for any other error."""
    code = getattr(error, "code", None)
    if code == "not_periodic":
        return NEEDS_PERIODIC
    if code not in ("too_few_cells_per_bin", "too_few_bins"):
        return None
    left = _filled_bins(adata, params)
    if left is None:
        return None
    if code == "too_few_bins":
        return too_few_bins(_int(params.get("n_harmonics")) or 1, left)
    return SOME_BINS if left else NO_BIN


# ---------------------------------------------------------------- the step


def record_digest(adata, column: str) -> str | None:
    """A digest of what a fit of the time ``column`` leaves in its record (range, periodic, per-dimension SNR, real
    time's density spline): another fit changes it, a saved and reread file or a Keep / Drop does not."""
    rec = _record(adata, column) if adata is not None and column in adata.obs else None
    if rec is None:
        return None
    import numpy as np

    def plain(v):
        if v is None:
            return None
        if isinstance(v, dict):
            return {str(k): plain(x) for k, x in v.items()}
        if isinstance(v, (list, tuple, np.ndarray)):
            return [plain(x) for x in v]
        if isinstance(v, (bool, np.bool_)):
            return bool(v)
        if isinstance(v, (int, float, np.number)):
            return round(float(v), 6)
        return str(v)

    part = {k: plain(rec.get(k)) for k in ("t_range", "periodic", "snr", "density_bspline_tck")}
    return hashlib.sha1(json.dumps(part, sort_keys=True).encode()).hexdigest()


def values_digest(adata, column: str) -> str | None:
    """A digest of the time ``column``'s values (to 1e-9): another start shifts them and leaves the record as it was."""
    import numpy as np

    try:
        v = np.round(np.asarray(adata.obs[column], dtype=float), 9) + 0.0  # + 0.0: -0.0 is 0.0
    except (KeyError, TypeError, ValueError):
        return None
    v[np.isnan(v)] = np.nan
    return hashlib.sha1(v.tobytes()).hexdigest()


def _stale(adata, e: dict, column: str) -> bool:
    """The time was fitted again since the run that wrote ``e``."""
    # no digests: a run of sclab's function outside the app, nothing to compare; no record one: the time had none
    record = e.get("time_record")
    if record is not None and str(record) != record_digest(adata, column):
        return True
    # the values are compared while there are as many cells as at the run: Keep / Drop alone is not another fit
    values, cells = e.get("time_values"), e.get("time_cells")
    return (values is not None and cells is not None and int(cells) == adata.n_obs
            and str(values) != values_digest(adata, column))


def _estimate_bytes(params: dict, n_obs: int, n_vars: int) -> int:
    # the profiles, the fit and the harmonic amplitudes (genes x bins), and the binned copy of the counts
    bins = _int(params.get("n")) or 10
    return 8 * n_vars * (3 * bins + 12) + 24 * n_obs


def _step_classes():
    """The step class (built lazily: sclab is imported on first use)."""
    from sclab.dataset.processor import schema
    from sclab.dataset.processor.codegen import ADATA, call
    from sclab.dataset.processor.step import Step

    def history(step):
        return step.parent.step_history

    def times(step, params):
        return {t["column"]: t["column"] for t in periodic_times(step.parent.dataset.adata, history(step))}

    def newest(step, params):
        found = periodic_times(step.parent.dataset.adata, history(step))
        return found[-1]["column"] if found else None

    class PeriodicGenes(Step):
        """Genes whose expression follows a periodic (pseudo)time: a cosine fitted to each gene's binned profile."""

        name = STEP
        description = ENTRY
        title = TITLE
        short_label = TITLE
        category = "Analysis"
        order = 1000
        params = [
            schema.Choice("time_key", "Time", schema.Source(times, "PeriodicTimes"),
                          schema.Source(newest, "NewestPeriodicTime")),
            schema.Choice("method", "Method", tuple(OPTIONS), "cosinor"),
            schema.Int("n", "Bins", 10),
            schema.Choice("layer", "Layer", schema.Layers(), schema.CountsLayer()),
            schema.Int("n_harmonics", "Harmonics", 1,
                       visible=lambda step, params: params.get("method") == "cosinor", omit_hidden=True),
            schema.Float("alpha", "Adjusted p below", 0.05,
                         visible=lambda step, params: params.get("method") == "cosinor", omit_hidden=True),
            schema.Float("min_pct_power_below", "Min. fraction of power", 0.75,
                         visible=lambda step, params: params.get("method") == "periodogram", omit_hidden=True),
        ]

        def validate(self, params):
            if _replay:
                return replay_reason(self, params)
            return reason(self.parent.dataset.adata, params, history(self))

        def tool(self, params):
            return "Python · sclab.tools.cellflow.periodic_genes"

        def resolved_params(self, params):
            resolved = super().resolved_params(params)
            # the other method's options are recorded as None, as sclab's step does: a replay runs under the panel's
            # method (cosinor), and the recorded None takes the place of its options
            for method, keys in OPTIONS.items():
                if method != resolved.get("method"):
                    resolved.update(dict.fromkeys(keys))
            if resolved.get("layer") is None:
                resolved["layer"] = self.parent.dataset.counts_layer
            return resolved

        @classmethod
        def estimate(cls, params, n_obs, n_vars):
            memory = _estimate_bytes(params, n_obs, n_vars)
            return {"memory_bytes": memory, "seconds_hint": 1.0 + n_obs * 1e-5,
                    "basis": f"~ {memory / 1e9:.1f} GB: {n_vars:,} genes"}

        def function(self, time_key=None, method="cosinor", n=10, layer=None, n_harmonics=None, alpha=None,
                     min_pct_power_below=None):
            from sclab.tools.cellflow import periodic_genes

            given = {"n_harmonics": n_harmonics, "alpha": alpha, "min_pct_power_below": min_pct_power_below}
            options = {k: given[k] for k in OPTIONS.get(method, ()) if given[k] is not None}
            adata = self.parent.dataset.adata
            try:
                yield from self.compute(periodic_genes, time_key, method=method, n=n,
                                        layer=layer or self.parent.dataset.counts_layer, **options)
            except ValueError as e:
                run = {"time_key": time_key, "n": n, **options}
                if (text := error_reason(e, adata, run)) is None:
                    raise
                raise ValueError(text) from e
            entry = adata.uns.get(KEY)
            if isinstance(entry, dict):
                if (digest := record_digest(adata, time_key)) is not None:  # sclab also runs a time with no record
                    entry["time_record"] = digest
                entry["time_values"] = values_digest(adata, time_key)
                entry["time_cells"] = adata.n_obs

        def to_code(self, params):
            # as sclab's step (an entry from before it had no "method")
            kwargs = {k: params[k] for k in ("method", "n", "layer") if k in params}
            kwargs |= {k: params[k] for keys in OPTIONS.values() for k in keys if params.get(k) is not None}
            return call("sclab.tools.cellflow.periodic_genes", ADATA, params["time_key"], **kwargs)

        @staticmethod
        def inputs(params, adata):
            # sclab's location records: the time's column and record, the matrix
            key, layer = params.get("time_key"), params.get("layer")
            out = [{"location": {"obs": key, "uns": key}}] if key else []
            if layer:
                out.append({"location": {"X": "X"} if layer == "X" else {"layers": [layer]}})
            return out

        @staticmethod
        def outputs(params, adata):
            if params.get("method") == "periodogram":
                var, varm = ["periodic", "pct_power_below"], ["profile", "periodogram"]
            else:
                var = ["periodic", *_COLUMNS, *_CURVE_COLUMNS]
                varm = ["profile", "cosinor_fit", "harmonic_amplitudes"]
            return [{
                "kind": "var_columns",
                "location": {"var": var, "varm": varm, "uns": KEY},
                "title": TITLE,
            }]

    return PeriodicGenes


_CLASS = None


def step_class():
    global _CLASS
    if _CLASS is None:
        _CLASS = _step_classes()
    return _CLASS


def add_steps(session) -> None:
    """Periodic genes in a Session (under Analysis). It takes the place of sclab's own step (same name, description and
    History params): this one has the panel's checks and the time digests."""
    cls = step_class()
    steps = session.processor.steps
    if cls.description in steps:
        steps[cls.description] = cls(session.processor)  # in sclab's place in the order
    else:
        session.processor.add_steps({"Analysis": [cls]})


# ---------------------------------------------------------------- the result


def entry(adata) -> dict | None:
    """sclab's ``uns["periodic_genes"]`` of a cosinor run whose columns are there, else None."""
    e = adata.uns.get(KEY) if adata is not None else None
    if not isinstance(e, dict) or not isinstance(e.get("params"), dict):
        return None
    method = e["params"].get("method")
    if not isinstance(method, str) or method != "cosinor":  # a periodogram run leaves older cosinor columns behind
        return None
    var = adata.var
    if "periodic" not in var.columns or any(c not in var.columns for c in _COLUMNS):
        return None
    if "profile" not in adata.varm or "cosinor_fit" not in adata.varm:
        return None
    return e


def _scalar(v):
    return v.item() if hasattr(v, "item") else v


def peak_column(var) -> str:
    """The column the result's "Peak time" reads: the full curve's peak, else (a result from before sclab dev107) the
    first harmonic's. The two agree with one harmonic."""
    return _CURVE_TIME if _CURVE_TIME in var.columns else "cosinor_peak_time"


def table_columns(var) -> tuple:
    """The result table's number columns (cosinor_phase and, beside the curve's, cosinor_peak_time stay in var)."""
    return ("cosinor_amplitude", peak_column(var), "cosinor_padj", "cosinor_r_squared", "cosinor_pvalue",
            "cosinor_intercept")


def recorded_bins(e: dict, n: int, kept: int) -> dict | None:
    """``uns["periodic_genes"]["bins"]`` (sclab dev107; lists come back from h5ad as arrays): ``{dropped, centres}``,
    the dropped bins' indices and the true centres of the ``kept`` ones. None for a result from before it (or a record
    that does not fit the profile): its bins are the profile's columns, the fit made at their rounded names."""
    import numpy as np

    bins = e.get("bins")
    if not isinstance(bins, dict):
        return None
    try:
        edges = np.asarray(bins["edges"], dtype=float)
        dropped = np.asarray(bins["dropped"], dtype=int).ravel()
        if edges.shape != (n + 1,) or len(set(dropped.tolist())) != n - kept:
            return None
        return {"dropped": dropped, "centres": np.delete((edges[:-1] + edges[1:]) / 2, dropped)}
    except (KeyError, IndexError, TypeError, ValueError, OverflowError):
        return None


def result_info(adata, history=()) -> dict | None:
    """The result's record for results.list (protocol.ts ResultInfo), None without one."""
    e = entry(adata)
    if e is None:
        return None
    p = {str(k): _scalar(v) for k, v in e["params"].items()}
    time_key = str(p.get("time_key"))
    profile = adata.varm["profile"]
    n = int(p.get("n") or profile.shape[1])
    hid = None
    for i, h in enumerate(history or ()):
        if h.get("step") == ENTRY and h.get("status", "success") == "success":
            hid = i
    rec = _record(adata, time_key) if time_key in adata.obs else None
    bins = recorded_bins(e, n, int(profile.shape[1]))
    units = None if rec is None or rec.get("t_units") is None else str(rec.get("t_units"))
    return {
        "key": KEY,
        "kind": "periodic_genes",
        "name": f"{TITLE} · {time_key}",
        "params": p,
        "history_id": hid,
        "time": history[hid].get("time") if hid is not None else None,
        "groups": ["periodic", "all"],
        "skipped": [],
        "identities": [],
        "n_rows": int(adata.n_vars),
        "columns": [{"name": "gene", "kind": "gene"}]
        + [{"name": c, "kind": "number"} for c in table_columns(adata.var)],
        "periodic": {
            "time_key": time_key,
            "t_range": [float(p["tmin"]), float(p["tmax"])],
            "t_units": units,
            "n_periodic": int(adata.var["periodic"].fillna(False).sum()),
            "n_genes": int(adata.n_vars),
            "bins": n,
            "dropped": len(bins["dropped"]) if bins else max(0, n - int(profile.shape[1])),
            "stale": _stale(adata, e, time_key),
        },
    }


def _need(adata) -> dict:
    e = entry(adata)
    if e is None:
        raise KeyError(f"No result {KEY!r}")
    return e


def rows(adata, group: str = "periodic", query: str | None = None, label_cols=None, peak=None):
    """The result's rows as a DataFrame (``gene`` and table_columns): the periodic genes or all, matching
    ``query`` (the gene, or its value in the var columns ``label_cols``), with a peak time in ``peak`` ([lo, hi];
    lo > hi wraps over the end of the cycle). By adjusted p, lowest first."""
    import numpy as np
    import pandas as pd

    _need(adata)
    var = adata.var
    keep = np.ones(adata.n_vars, dtype=bool)
    if group != "all":
        keep &= var["periodic"].fillna(False).to_numpy(dtype=bool)
    genes = pd.Series(adata.var_names.astype(str))
    if query:
        hit = genes.str.contains(query, case=False, regex=False).to_numpy(dtype=bool)
        for c in label_cols or []:
            if c in var.columns:
                hit |= var[c].astype(str).str.contains(query, case=False, regex=False, na=False).to_numpy(dtype=bool)
        keep &= hit
    if peak is not None:
        lo, hi = float(peak[0]), float(peak[1])
        t = var[peak_column(var)].to_numpy(dtype=float)
        keep &= ((t >= lo) & (t <= hi)) if lo <= hi else ((t >= lo) | (t <= hi))
    out = pd.DataFrame({"gene": genes.to_numpy()[keep], **{c: var[c].to_numpy()[keep] for c in table_columns(var)}})
    return out.sort_values(["cosinor_padj", "cosinor_pvalue"], kind="stable", na_position="last")


def _design(t, period: float, harmonics: int):
    import numpy as np

    omega = 2 * np.pi / period
    cols = [np.ones(len(t))]
    for k in range(1, harmonics + 1):
        cols += [np.cos(k * omega * t), np.sin(k * omega * t)]
    return np.column_stack(cols)


def profile(adata, gene: str) -> dict:
    """One gene's binned values (``varm["profile"]``, at the bin centers) and its fit over one cycle (the model
    through ``varm["cosinor_fit"]``'s values, so every harmonic is drawn)."""
    import numpy as np

    e = _need(adata)
    p = e["params"]
    at = np.flatnonzero(adata.var_names == gene)  # a duplicated name: the first
    if not at.size:
        raise LookupError(f"gene '{gene}' missing")
    i = int(at[0])
    tmin, tmax, period = float(p["tmin"]), float(p["tmax"]), float(p["period"])
    values = adata.varm["profile"]
    fitted = adata.varm["cosinor_fit"]
    columns = getattr(values, "columns", None)
    if columns is None:
        raise KeyError(f"No result {KEY!r}")
    bins = recorded_bins(e, int(_scalar(p.get("n") or len(columns))), len(columns))
    t = bins["centres"] if bins else np.asarray([float(c) for c in columns])  # where the fit was made
    y = np.asarray(values.iloc[i], dtype=float)
    at_bins = np.asarray(fitted.iloc[i], dtype=float)
    harmonics = int(_scalar(p.get("n_harmonics") or 1))
    beta = np.linalg.lstsq(_design(t, period, harmonics), at_bins, rcond=None)[0]
    grid = np.linspace(tmin, tmax, 101)
    line = _design(grid, period, harmonics) @ beta
    # the first bin's centre is tmin, the last one's is one width before tmax: all within [tmin, tmax)
    var = adata.var

    def num(c):
        v = float(var[c].iloc[i])
        return v if np.isfinite(v) else None

    return {
        "gene": gene,
        "t_range": [tmin, tmax],
        "times": [float(x) for x in t],
        "values": [float(v) for v in y],
        "fit_times": [float(x) for x in grid],
        "fit": [float(v) for v in line],
        "peak_time": num(peak_column(var)),
        # with one harmonic the peak's height says no more than the amplitude
        "peak_value": num(_CURVE_VALUE) if harmonics > 1 and _CURVE_VALUE in var.columns else None,
        "amplitude": num("cosinor_amplitude"),
        "padj": num("cosinor_padj"),
    }


def peaks(adata, group: str = "periodic", query: str | None = None, label_cols=None) -> dict:
    """The shown genes' peak times in PEAK_BINS bins over one cycle."""
    import numpy as np

    e = _need(adata)
    tmin, tmax = float(e["params"]["tmin"]), float(e["params"]["tmax"])
    t = rows(adata, group, query, label_cols)[peak_column(adata.var)].to_numpy(dtype=float)
    counts = np.histogram(t[np.isfinite(t)], bins=PEAK_BINS, range=(tmin, tmax))[0]
    return {"t_range": [tmin, tmax], "counts": [int(c) for c in counts]}


def done(adata) -> str | None:
    """The toast after a run: "Periodic genes · 412 of 18,204 genes"."""
    e = entry(adata)
    if e is None:
        return None
    n = int(adata.var["periodic"].fillna(False).sum())
    if not n:
        return f"{TITLE} · none at adj. p {float(_scalar(e['params'].get('alpha', 0.05))):g}"
    return f"{TITLE} · {n:,} of {adata.n_vars:,} genes"
