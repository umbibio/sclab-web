"""References for the Citations tab, and which History row used each one.

sclab records the reference keys of the methods a dataset ran in ``adata.uns["sclab"]["citations"]``: one ordered list
for the whole dataset (``sclab._citations.record_citations``). It does not say which step recorded a key, and a key
recorded twice is recorded once. So around each step (``step.run``, ``step.action``, each step of
``session.replay``) the list is set aside and emptied: what the step leaves in it are exactly its keys. The list is
then put back with them added, in sclab's order, as sclab would have left it, and the step's keys go in our own note,
``adata.uns["sclab"]["web_citations"]`` (a JSON string, as sclab's history, so it survives h5ad, Zarr, snapshots and
backend moves), under the step's History index with the entry's step and time (an entry that no longer matches, after
a restore or a replay, is ignored).

Methods derive from the note: a key shows while a step of the current History used it. Keys recorded before the note
existed (an older file, the dashboard) are listed with no step (``legacy``). A merged dataset's note carries its
parents' attributions under their names (``parents``).

If an entry of sclab's History carries ``citations`` itself (a later sclab), those are used for it instead.

The same record holds the names History shows for the alt-preset UMAPs the entry's params name (``names``: {obsm key:
name}), as they read when it ran: a 2D copy is "UMAP 2D · tight" only while there is a 3D UMAP beside it.

An example dataset of the deploy (the app's ``?demo=`` and Example datasets) is marked in
``adata.uns["sclab"]["web_example"]`` (a JSON string: id, name, source, source_url, license, license_url, citation):
the dataset's Example tag and its credit, and the Data reference listed first. Marking it again replaces the mark (one
reference, however often it is reopened).
"""

from __future__ import annotations

import json
import re
import sys
from contextlib import contextmanager

UNS_KEY = "sclab"
CITATIONS_KEY = "citations"  # sclab's list
NOTE_KEY = "web_citations"  # ours
EXAMPLE_KEY = "web_example"  # ours: the example dataset it is
EXAMPLE_FIELDS = ("id", "name", "source", "source_url", "license", "license_url", "citation")
# recorded by sclab for any dataset (sclab, anndata) or by nearly every step (scanpy): no Used by, always listed
DEFAULTS = ("sclab", "anndata", "scanpy")
FORMATS = ("bibtex", "ris", "text")
_UMAP_COPY = re.compile(r"X_([23])Dumap_(tightest|tight|default|loose|loosest|custom)(?![A-Za-z])")
# Keys a step cites beyond what sclab records for it, by step (sclab's name, e.g. "guided_pseudotime"). Guided
# Pseudotime is sclab's own method: until its paper is out it cites sclab's Zenodo record. Replace "sclab" with the
# paper's key once sclab knows it. A default key here gets a Used by line with these steps.
EXTRA: dict[str, tuple[str, ...]] = {
    "guided_pseudotime": ("sclab",),
}


# ---------------------------------------------------------------- uns


def _uns(adata) -> dict:
    u = adata.uns.get(UNS_KEY) if hasattr(adata.uns, "get") else None
    return u if isinstance(u, dict) else {}


def _keys(adata) -> list[str] | None:
    """sclab's list (None when absent). An array after an h5ad round trip, a str if one key."""
    v = _uns(adata).get(CITATIONS_KEY)
    if v is None:
        return None
    if isinstance(v, str):
        v = [v]
    return [str(k) for k in v]


def _replace(adata, **changes) -> None:
    """Set keys of uns["sclab"] (None removes one). The dict is replaced, not modified, as sclab does it (its
    dashboard's shallow copies stay independent)."""
    u = dict(_uns(adata))
    for k, v in changes.items():
        if v is None:
            u.pop(k, None)
        else:
            u[k] = v
    adata.uns[UNS_KEY] = u


def _add(keys: list[str], new) -> list[str]:
    return keys + [k for k in dict.fromkeys(new) if k not in keys]


def read_note(adata) -> dict:
    raw = _uns(adata).get(NOTE_KEY)
    try:
        note = json.loads(raw) if isinstance(raw, str) and raw else {}
    except ValueError:
        note = {}
    note = note if isinstance(note, dict) else {}
    if not isinstance(note.get("steps"), dict):
        note["steps"] = {}
    return note


def write_note(adata, note: dict) -> None:
    _replace(adata, **{NOTE_KEY: json.dumps(note, separators=(",", ":"))})


def has_note(adata) -> bool:
    return isinstance(_uns(adata).get(NOTE_KEY), str)


# ---------------------------------------------------------------- embedding names


def embedding_names(params, three: bool) -> dict:
    """The names of the alt-preset UMAPs ``params`` names, by key (``three``: the data has a 3D UMAP), as the app's
    basisName writes them."""
    text = json.dumps(params or {}, default=str)
    return {m[0]: f"UMAP{' 3D' if m[1] == '3' else ' 2D' if three else ''} · {m[2]}" for m in _UMAP_COPY.finditer(text)}


def _record(steps: dict, i: int, entry: dict) -> dict | None:
    """The note's record of History entry ``i`` (None: none, or one that describes another run)."""
    s = steps.get(str(i))
    if not isinstance(s, dict) or s.get("step") != entry.get("step"):
        return None
    if s.get("time") and entry.get("time") and s["time"] != entry["time"]:
        return None
    return s


def history_names(adata, history: list) -> list[dict | None]:
    """Per History entry, the names recorded when it ran (None: none, the app derives them)."""
    steps = read_note(adata)["steps"]
    return [(_record(steps, i, e) or {}).get("names") for i, e in enumerate(history)]


# ---------------------------------------------------------------- example dataset


def example(adata) -> dict | None:
    """The example dataset ``adata`` is (its fields, EXAMPLE_FIELDS), None when it isn't one."""
    raw = _uns(adata).get(EXAMPLE_KEY)
    try:
        ex = json.loads(raw) if isinstance(raw, str) and raw else None
    except ValueError:
        return None
    if not isinstance(ex, dict) or not all(isinstance(ex.get(k), str) and ex[k] for k in EXAMPLE_FIELDS):
        return None
    return {k: ex[k] for k in EXAMPLE_FIELDS}


def set_example(adata, fields: dict) -> dict:
    """Mark ``adata`` as an example dataset (replaces an earlier mark). Every field of EXAMPLE_FIELDS, non-empty."""
    ex = {k: str(fields.get(k) or "").strip() for k in EXAMPLE_FIELDS}
    missing = [k for k, v in ex.items() if not v]
    if missing:
        raise ValueError(f"example: missing {', '.join(missing)}")
    _replace(adata, **{EXAMPLE_KEY: json.dumps(ex, separators=(",", ":"))})
    return ex


def _year(text: str) -> int | None:
    m = re.search(r"\b(19|20)\d\d\b", text)
    return int(m.group(0)) if m else None


def _data_entry(ex: dict) -> dict:
    """The example's reference (the Data section): its citation as given, a BibTeX @misc and an RIS DATA record."""
    year = _year(ex["citation"])
    bib = {"title": "{" + ex["name"] + "}", "howpublished": ex["source"], "year": str(year) if year else None, "url": ex["source_url"], "note": ex["citation"]}
    bibtex = "@misc{" + ex["id"] + ",\n" + ",\n".join(f"  {k} = {{{v}}}" for k, v in bib.items() if v) + "\n}"
    tags = [("TY", "DATA"), ("TI", ex["name"]), ("PB", ex["source"]), ("PY", str(year) if year else None), ("UR", ex["source_url"]), ("N1", ex["citation"])]
    ris = "\n".join(f"{t}  - {v}" for t, v in tags if v) + "\nER  - "
    return {
        "key": f"data-{ex['id']}",
        "kind": "dataset",
        "section": "data",
        "text": ex["citation"],
        "bibtex": bibtex,
        "ris": ris,
        "doi": None,
        "url": ex["source_url"],
        "year": year,
        "title": ex["name"],
        "authors_short": ex["source"],
        "used_by": [],
        "legacy": False,
    }


# ---------------------------------------------------------------- attribution


def _step_key(step) -> str:
    return str(step or "").strip().lower().replace(" ", "_")


def _ok(entry) -> bool:
    return isinstance(entry, dict) and (entry.get("status") or "success") == "success"


class Tracker:
    """Collects the keys sclab records while one step runs (see the module doc). ``session``: sclab's Session."""

    def __init__(self, session):
        self.session = session
        self.saved: list[str] | None = None
        self.start: int | None = None
        self.three = False  # a 3D UMAP in the data before the step

    def _adata(self):
        return self.session.adata

    def _history(self) -> list:
        return self.session.processor.step_history

    def begin(self) -> None:
        try:
            adata = self._adata()
            self.saved = _keys(adata)
            self.start = len(self._history())
            self.three = any(str(k).startswith("X_3Dumap") for k in getattr(adata, "obsm", {}))
            # the first step with a note: keys already recorded by steps run before (an older file) have no step
            had_steps = any(_ok(e) and e.get("step") != "load" for e in self._history())
            self.legacy = None if has_note(adata) else (list(self.saved or []) if had_steps else [])
            _replace(adata, **{CITATIONS_KEY: []})
        except Exception as e:  # noqa: BLE001 - the bookkeeping never stops a step
            print(f"citations: {type(e).__name__}: {e}", file=sys.stderr)
            self.start = None

    def end(self) -> None:
        if self.start is None:
            return
        try:
            self._end()
        except Exception as e:  # noqa: BLE001
            print(f"citations: {type(e).__name__}: {e}", file=sys.stderr)
        self.start = None

    def _end(self) -> None:
        adata = self._adata()
        got = _keys(adata) or []
        merged = _add(self.saved or [], got)
        _replace(adata, **{CITATIONS_KEY: merged if merged or self.saved is not None else None})
        hist = self._history()
        note = read_note(adata)
        steps = note["steps"]
        for k in [k for k in steps if not k.isdigit() or int(k) >= self.start]:  # past the end: a run they no longer describe
            del steps[k]
        if len(hist) > self.start and _ok(hist[self.start]):
            e = hist[self.start]
            names = embedding_names(e.get("params"), self.three)
            steps[str(self.start)] = {"step": e.get("step"), "time": e.get("time"), "keys": got, **({"names": names} if names else {})}
        if self.legacy is not None and "legacy" not in note:
            note["legacy"] = self.legacy
        write_note(adata, note)


@contextmanager
def tracking(session):
    """Around one step run or action."""
    t = Tracker(session)
    t.begin()
    try:
        yield
    finally:
        t.end()


@contextmanager
def replaying(session):
    """Around ``session.replay(entries, on_step=...)``: yields the ``on_step`` callback, which closes the previous
    step's record and opens the next one's (sclab calls it before each step it applies)."""
    t = Tracker(session)

    def on_step(i, n, entry):
        t.end()
        t.begin()

    try:
        yield on_step
    finally:
        t.end()


# ---------------------------------------------------------------- merge


def option(step: str | None, params: dict | None) -> str | None:
    """What distinguishes a step's run in its chip (the method or flavor it used), from its History params."""
    p = params if isinstance(params, dict) else {}
    k = _step_key(step)
    if k == "preprocess":
        m = p.get("hvg_methods")
        m = [m] if isinstance(m, str) else [str(x) for x in (m or []) if x]
        return "HVG " + " + ".join(m) if m else None
    if k in ("doublet_detection", "integration"):
        v = p.get("flavor")
        return str(v) if v else None
    if k == "differential_expression":
        v = p.get("method")
        return str(v) if v else None
    if k == "neighbors" and p.get("group_by_batch") and p.get("batch_key"):
        return "bbknn"
    return None


def _history(adata) -> list[dict]:
    from sclab import read_step_history

    try:
        return read_step_history(adata)
    except Exception:  # noqa: BLE001 - a malformed history lists no attributions
        return []


def _own_uses(adata) -> list[tuple[int, dict, list[str]]]:
    """(History index, entry, keys) of the successful entries that recorded keys: the defaults dropped (sclab records
    them for every step), the step's EXTRA added."""
    hist = _history(adata)
    steps = read_note(adata)["steps"]
    out = []
    for i, e in enumerate(hist):
        if not _ok(e):
            continue
        native = e.get("citations")
        if isinstance(native, (list, tuple)):  # sclab records them with the entry: prefer those
            keys = [str(k) for k in native]
        else:
            s = _record(steps, i, e)
            if s is None:
                continue
            keys = [str(k) for k in s.get("keys") or []]
        keys = _add([k for k in keys if k not in DEFAULTS], EXTRA.get(_step_key(e.get("step")), ()))
        if keys:
            out.append((i, e, keys))
    return out


def _legacy(adata) -> list[str]:
    """Keys from before the note: all of sclab's list for a dataset without a note, else what the note set aside."""
    if not has_note(adata):
        own = _own_uses(adata)  # a later sclab's entries may name them
        named = {k for _, _, ks in own for k in ks}
        return [k for k in (_keys(adata) or []) if k not in named]
    note = read_note(adata)
    return [str(k) for k in note.get("legacy") or []]


def parent_record(name: str, adata) -> dict:
    """What a merge keeps of one parent: its attributions (with their step, slot and option), its legacy keys and
    its own parents, under ``name``."""
    uses = [
        {"step": e.get("step"), "slot": e.get("slot"), "slot_label": e.get("slot_label"), "option": option(e.get("step"), e.get("params")), "keys": keys}
        for _, e, keys in _own_uses(adata)
    ]
    note = read_note(adata)
    return {"name": str(name), "uses": uses, "legacy": _legacy(adata), "parents": note.get("parents") or []}


def set_parents(adata, parents: list[dict]) -> None:
    note = read_note(adata)
    note["parents"] = parents
    note.setdefault("legacy", [])
    write_note(adata, note)


# ---------------------------------------------------------------- list


def _flat_parents(parents: list, prefix: str = "") -> list[tuple[str, dict]]:
    out = []
    for p in parents or []:
        if not isinstance(p, dict):
            continue
        name = f"{prefix}{p.get('name', '')}"
        out += _flat_parents(p.get("parents") or [], f"{name} · ")
        out.append((name, p))
    return out


def collect(adata, temporary=()) -> list[dict]:
    """The references to list, in order: Methods (first use in History; a merge's parents first; then keys with no
    step) then Software (sclab, anndata, scanpy, then A-Z). Each: key, section, order, used_by, legacy.
    ``temporary``: ``(name, keys)`` of the viewer's temporary analyses (in no History; ``used_by`` says so)."""
    from sclab import citation

    uses: dict[str, list[dict]] = {}
    first: dict[str, tuple] = {}
    parents = _flat_parents(read_note(adata).get("parents") or [])
    for pi, (name, p) in enumerate(parents):
        for j, u in enumerate(p.get("uses") or []):
            for k in u.get("keys") or []:
                first.setdefault(k, (0, pi, j))
                uses.setdefault(k, []).append({"index": None, "parent": name, "step": u.get("step"), "slot": u.get("slot"), "slot_label": u.get("slot_label"), "option": u.get("option")})
        for k in p.get("legacy") or []:
            first.setdefault(k, (2, pi, 0))
    for i, e, keys in _own_uses(adata):
        for k in keys:
            first.setdefault(k, (1, i, 0))
            uses.setdefault(k, []).append({"index": i, "parent": None, "step": e.get("step"), "slot": e.get("slot"), "slot_label": e.get("slot_label"), "option": option(e.get("step"), e.get("params"))})
    for t, (name, keys) in enumerate(temporary):
        for k in keys:
            first.setdefault(k, (1.5, t, 0))
            uses.setdefault(k, []).append({"index": None, "parent": None, "step": name, "slot": None, "slot_label": None, "option": None, "temporary": True})
    legacy = _legacy(adata)
    for j, k in enumerate(legacy):
        first.setdefault(k, (2, len(parents), j))
    for j, k in enumerate(DEFAULTS):
        first.setdefault(k, (3, 0, j))

    out = []
    for k, order in first.items():
        try:
            d = citation(k, format="dict")
        except KeyError:  # e.g. a dataset saved by a newer sclab
            continue
        software = d.get("kind") == "software" or k in DEFAULTS
        out.append({"key": k, "dict": d, "section": "software" if software else "methods", "order": order,
                    "used_by": _dedupe(uses.get(k, [])),
                    "legacy": k in legacy})
    methods = sorted((e for e in out if e["section"] == "methods"), key=lambda e: e["order"])
    soft = [e for e in out if e["section"] == "software"]
    head = [e for k in DEFAULTS for e in soft if e["key"] == k]
    rest = sorted((e for e in soft if e["key"] not in DEFAULTS), key=lambda e: citation(e["key"]).casefold())
    return methods + head + rest


def _dedupe(items: list[dict]) -> list[dict]:
    seen, out = set(), []
    for u in items:
        k = (u["parent"], u["index"], u["step"])
        if k not in seen:
            seen.add(k)
            out.append(u)
    return out


def listing(adata, hosted: dict | None = None, temporary=()) -> dict:
    from sclab import citation

    entries = []
    for c in collect(adata, temporary):
        d, k = c["dict"], c["key"]
        authors = d.get("authors") or []
        entries.append({
            "key": k,
            "kind": d.get("kind") or "article",
            "section": c["section"],
            "text": citation(k, format="text"),
            "bibtex": citation(k, format="bibtex"),
            "ris": citation(k, format="ris"),
            "doi": d.get("doi") or None,
            "url": d.get("url") or None,
            "year": d.get("year"),
            "title": d.get("title") or "",
            "authors_short": str(authors[0]).split(",")[0] if authors else "",
            "used_by": c["used_by"],
            "legacy": c["legacy"],
        })
    steps = {(u["parent"], u["index"]) for e in entries for u in e["used_by"]}
    from . import gene_info

    refs = gene_info.data_refs(adata, hosted)  # hosted gene tables (by file fingerprint)
    entries[0:0] = refs
    steps |= {(u["parent"], u["index"]) for e in refs for u in e["used_by"]}
    if ex := example(adata):
        entries.insert(0, _data_entry(ex))
    return {"entries": entries, "count": len(entries), "steps": len(steps)}


def export(adata, format: str, hosted: dict | None = None, temporary=()) -> str:
    if format not in FORMATS:
        raise ValueError(f"format must be one of {FORMATS}, got {format!r}")
    from sclab import citation

    from . import gene_info

    ex = example(adata)
    data = [_data_entry(ex)[format]] if ex else []
    data += [r[format] for r in gene_info.data_refs(adata, hosted)]
    return "\n\n".join(data + [citation(c["key"], format=format) for c in collect(adata, temporary)]) + "\n"
