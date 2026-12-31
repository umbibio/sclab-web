"""Keys with "/" (an obs column "genes/UMI", uns["spatial"]["lib/1"], an obsm key): HDF5 and Zarr take "/" as a path, so
anndata refuses to write them, and the whole dataset can't be saved. Such a dataset is written with those keys renamed
("/" as "%2F"; the keys "." and ".." too), each rename recorded in uns["sclab"]["web_escaped_keys"] (JSON: a list of
[path to the container, written name, original name]); a read puts the original names back. A dataset with no such key
is written as it is."""

from __future__ import annotations

import json
from collections.abc import Mapping

RECORD = "web_escaped_keys"
_DOTS = {".": "%2E", "..": "%2E%2E"}
_MAPPINGS = ("obsm", "varm", "obsp", "varp", "layers")


def renames(keys) -> dict:
    """{key: the name it is written under} for the keys of one container that can't be written; no two alike."""
    keys = list(keys)
    taken = set(keys)
    out = {}
    for k in keys:
        if not isinstance(k, str) or k in out or not ("/" in k or k in _DOTS):
            continue
        new = _DOTS.get(k) or k.replace("/", "%2F")
        while new in taken:
            new += "~"
        taken.add(new)
        out[k] = new
    return out


def rename_frame(df, names: dict):
    """``df`` with its columns and index name (both keys of the written group) renamed by ``names``."""
    index = df.index.name
    out = df.rename(columns=names)
    if index in names:
        out.index = out.index.rename(names[index])
    return out


def _walk(value, path: list, record: list):
    """``value`` (a mapping or a table) with the keys under it renamed, noted in ``record``; itself when none is."""
    import pandas as pd

    if isinstance(value, pd.DataFrame):
        names = renames([*value.columns, value.index.name])
        record.extend([path, new, old] for old, new in names.items())
        return rename_frame(value, names) if names else value
    if not isinstance(value, Mapping):
        return value
    items = [(k, v) for k, v in value.items() if k is not None]  # anndata >= 0.13: layers[None] is X
    names = renames(k for k, _ in items)
    record.extend([path, new, old] for old, new in names.items())
    before = len(record)
    out = {names.get(k, k): _walk(v, [*path, names.get(k, k)], record) for k, v in items}
    return out if names or len(record) > before else value


def _parts(adata) -> tuple[dict, list]:
    """The containers of ``adata`` as they are written, and the renames."""
    record: list = []
    parts = {name: _walk(getattr(adata, name), [name], record) for name in ("uns", "obs", "var", *_MAPPINGS)}
    if adata.raw is not None:
        parts["raw.var"] = _walk(adata.raw.var, ["raw.var"], record)
        parts["raw.varm"] = _walk(adata.raw.varm, ["raw.varm"], record)
    return parts, record


def writable(adata):
    """``adata`` as anndata can write it: itself, or, when a key can't be written, a new AnnData sharing its arrays with
    the keys renamed and the renames recorded. ``adata`` keeps its names."""
    if not _parts(adata)[1]:
        return adata
    from anndata import AnnData

    # as anndata's write does to the object it is given: here the one in memory, not only the renamed one
    adata.strings_to_categoricals()
    if adata.raw is not None:
        adata.strings_to_categoricals(adata.raw.var)
    parts, record = _parts(adata)
    uns = dict(parts["uns"])
    uns["sclab"] = {**(uns.get("sclab") or {}), RECORD: json.dumps(record)}
    maps = {name: {k: v for k, v in parts[name].items() if k is not None} for name in _MAPPINGS}
    out = AnnData(X=adata.X, obs=parts["obs"], var=parts["var"], uns=uns, **maps)
    if adata.raw is not None:
        out.raw = AnnData(X=adata.raw.X, var=parts["raw.var"], varm=dict(parts["raw.varm"]))
    return out


def _container(adata, path: list):
    node = getattr(adata.raw, path[0][4:]) if path[0].startswith("raw.") else getattr(adata, path[0])
    for key in path[1:]:
        node = node[key]
    return node


def _rename_in_place(node, names: dict) -> bool:
    """``names`` ({written: original}) applied to a table or a mapping, keeping its order; False if one isn't there."""
    import pandas as pd

    if isinstance(node, pd.DataFrame):
        if node.index.name in names:
            node.index.name = names[node.index.name]
        node.rename(columns=names, inplace=True)
        return True
    keys = [k for k in node.keys() if k is not None]
    if any(k in names for k in keys):
        items = [(k, node[k]) for k in keys]
        for k in keys:
            del node[k]
        for k, v in items:
            node[names.get(k, k)] = v
    return set(names) <= set(keys)


def restore(adata):
    """The original names back in an AnnData just read (in place; returns it). The layers of a lazy read aren't there
    yet: their renames stay recorded, for a call once loaded."""
    sclab = adata.uns.get("sclab")
    if not isinstance(sclab, Mapping) or RECORD not in sclab:
        return adata
    try:
        raw = sclab[RECORD]
        raw = raw.decode() if isinstance(raw, bytes) else str(raw.item() if hasattr(raw, "item") else raw)
        by_path: dict[tuple, dict] = {}
        for path, new, old in json.loads(raw):
            by_path.setdefault(tuple(path), {})[new] = old
    except (ValueError, TypeError) as e:  # not ours to read: the names stay as written
        print(f"slash_keys: {type(e).__name__}: {e}")
        return adata
    left = []
    # deepest first: the paths name the containers as written
    for path, names in sorted(by_path.items(), key=lambda item: -len(item[0])):
        try:
            done = _rename_in_place(_container(adata, list(path)), names)
        except (KeyError, AttributeError):  # dropped since it was written
            done = True
        if not done and path == ("layers",):
            left += [[list(path), new, old] for new, old in names.items()]
    sclab = adata.uns["sclab"]
    if left:
        sclab[RECORD] = json.dumps(left)
    else:
        del sclab[RECORD]
        if not sclab:
            del adata.uns["sclab"]
    return adata
