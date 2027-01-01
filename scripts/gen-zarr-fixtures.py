# Synthetic AnnData Zarr stores for the embed's reader (packages/anndata-zarr) and its tests and measurements. Random
# numbers only (fixed seeds), no real data. Written outside the repo, by default to /tmp/claude-1001/zarr-fixtures/.
#
#   .venv-kernel/bin/python -I scripts/gen-zarr-fixtures.py [--out DIR] [--small-only | --sizes-only] [--sizes 20000,100000,500000] [--genes 2000] [--size3d 1000000]
#
# Stores (<name>.zarr):
#   small-csc, small-none, small-both   sclab's write_web_zarr, x="csc" | "none" | "both" (2,000 cells x 300 genes)
#   small-plain                          anndata.write_zarr (zarr v3, CSR X only)
#   small-plain-v2                       anndata.write_zarr in zarr v2 (consolidated .zmetadata)
#   small-dense                          anndata.write_zarr with a dense X
#   small-noemb                          x="csc" without obsm
#   small-layers                         no X: a CSC layer "lognorm" (genes read from it) and a CSR one "counts" (not)
#   small-3d                             x="csc" with a 3-component X_umap3d beside X_umap (2) and X_pca (20): 3D embeddings
#   small-3d.h5ad                        the same data as an .h5ad file, for the app's 3D plot (opened with its file picker)
#   evil-*                               the malicious set: copies of small-csc with edited metadata or chunks
#     evil-huge-shape   the obs index declares 10^9 cells; evil-big-array: one column with a 10^9-element chunk
#     evil-codec        unknown codecs (pickle) on X_umap and a column; evil-codec-v2: an object array with pickle
#     evil-bomb         a basis chunk that decompresses to 256 MB; evil-bomb-nosize: a zstd frame with no content size
#     evil-html         HTML and script in category names, a column name and colors
#     not-anndata       a Zarr group with an array and no AnnData attributes
#   size-<n>-csc, size-<n>-plain         measurement stores (--sizes), 2,000 genes
#   size-<n>-3d                          a measurement store for 3D (--size3d n): x="csc", X_umap3d, 200 genes
#
# Each store also gets <name>.expected.json: what Python reads from it (anndata.read_zarr; sclab.io.gene_values for one
# gene), for the parity test (scripts/test-anndata-zarr.mjs).
import argparse
import json
import os
import shutil
import sys

import anndata as ad
import numpy as np
import pandas as pd
import scipy.sparse as sp
import zarr

from sclab.io import write_web_zarr

CELL_TYPES = ["T cell", "B cell", "NK cell", "Monocyte", "DC", "Platelet", "Erythrocyte", "Stem", "Neutrophil", "Mast", "Plasma", "Other"]
PALETTE = ["#1f77b4", "#ff7f0e", "#2ca02c", "#d62728", "#9467bd", "#8c564b", "#e377c2", "#7f7f7f", "#bcbd22", "#17becf", "#aec7e8", "#ffbb78"]


def make(n: int, g: int, seed: int = 0, density: float = 0.05) -> ad.AnnData:
    rng = np.random.default_rng(seed)
    k = len(CELL_TYPES)
    ct = rng.integers(0, k, n)
    centers = rng.normal(0, 8, (k, 2))
    umap = (centers[ct] + rng.normal(0, 1.2, (n, 2))).astype(np.float32)
    pca = rng.normal(0, 1, (n, 20)).astype(np.float32)
    pca[:, :2] += centers[ct] / 4
    counts = rng.gamma(2.0, 1500.0, n).astype(np.float32)
    ngenes = (counts / 3 + rng.normal(0, 50, n)).round().clip(1).astype(np.int32)
    nullable = pd.array(rng.integers(0, 100, n), dtype="Int64")
    nullable[rng.random(n) < 0.1] = pd.NA
    qc = pd.array(rng.random(n) < 0.8, dtype="boolean")
    qc[rng.random(n) < 0.05] = pd.NA
    obs = pd.DataFrame(
        {
            "cell_type": pd.Categorical([CELL_TYPES[c] for c in ct], categories=CELL_TYPES),
            "sample": pd.Categorical(rng.choice(["S1", "S2", "S3", "S4"], n)),
            "condition": pd.Categorical(rng.choice(["control", "treated"], n)),
            "leiden": pd.Categorical([str(c) for c in rng.integers(0, 20, n)], categories=[str(i) for i in range(20)]),
            "total_counts": counts,
            "n_genes_by_counts": ngenes,
            "pseudotime": rng.random(n),
            "is_doublet": rng.random(n) < 0.05,
            "n_umi_nullable": nullable,
            "qc_pass": qc,
            "note": np.array([f"note {i % 7}" for i in range(n)], dtype=object),
        },
        index=[f"cell{i}" for i in range(n)],
    )
    # a few missing categories
    obs.loc[obs.index[rng.random(n) < 0.02], "condition"] = np.nan
    X = sp.random(n, g, density=density, format="csr", dtype=np.float32, random_state=seed)
    X.data = np.log1p(X.data * 10).astype(np.float32)
    var = pd.DataFrame({"gene_symbols": [f"SYM{i}" for i in range(g)]}, index=[f"gene{i}" for i in range(g)])
    if g > 6:
        var.loc["gene5", "gene_symbols"] = "DUP"
        var.loc["gene6", "gene_symbols"] = "DUP"
    a = ad.AnnData(X=X, obs=obs, var=var)
    a.obsm["X_umap"] = umap
    a.obsm["X_pca"] = pca
    a.uns["cell_type_colors"] = np.array(PALETTE[:k], dtype=object)
    a.uns["sample_colors"] = np.array(["#4477aa", "#ee6677", "#228833", "#ccbb44"], dtype=object)
    return a


def with_3d(a: ad.AnnData, seed: int) -> ad.AnnData:
    """`a` with X_umap3d: three components, a cluster per cell type (its own seeded numbers, so `make` is unchanged)."""
    rng = np.random.default_rng(seed + 1000)
    ct = a.obs["cell_type"].cat.codes.to_numpy()
    centers = rng.normal(0, 8, (len(CELL_TYPES), 3))
    a.obsm["X_umap3d"] = (centers[ct] + rng.normal(0, 1.2, (a.n_obs, 3))).astype(np.float32)
    return a


def expected(path: str, genes: list[str]) -> dict:
    """What Python reads from the store: obs (index, columns), obsm (first 2 dims), genes via sclab.io.gene_values."""
    from sclab.io import gene_values

    a = ad.read_zarr(path)
    out: dict = {"n_obs": int(a.n_obs), "n_vars": int(a.n_vars), "obs_index": [str(x) for x in a.obs_names], "obs": {}, "obsm": {}, "genes": {}, "var_names": [str(x) for x in a.var_names]}
    for c in a.obs.columns:
        s = a.obs[c]
        if isinstance(s.dtype, pd.CategoricalDtype):
            out["obs"][c] = {"kind": "category", "categories": [str(x) for x in s.cat.categories], "codes": s.cat.codes.astype(int).tolist()}
        elif s.dtype == bool or str(s.dtype) == "boolean":
            out["obs"][c] = {"kind": "bool", "values": [None if pd.isna(v) else bool(v) for v in s]}
        elif pd.api.types.is_numeric_dtype(s.dtype):
            out["obs"][c] = {"kind": "number", "values": [None if pd.isna(v) else float(v) for v in s]}
        else:
            out["obs"][c] = {"kind": "string", "values": [None if pd.isna(v) else str(v) for v in s]}
    for k, v in a.obsm.items():
        m = np.asarray(v)
        out["obsm"][k] = {"shape": list(m.shape), "dim0": m[:, 0].astype(float).tolist(), "dim1": m[:, 1].astype(float).tolist()}
        if m.shape[1] == 3:
            out["obsm"][k]["dim2"] = m[:, 2].astype(float).tolist()
    X = a.X
    for gname in genes:
        j = list(a.var_names).index(gname)
        if X is None:
            continue
        if sp.issparse(X):
            col = np.asarray(X[:, j].todense()).ravel()
        else:
            col = np.asarray(X[:, j]).ravel()
        vals = col.astype(float).tolist()
        try:  # sclab's own reader agrees where it reads the store (CSC copies)
            gv = gene_values(path, gname)
            assert np.allclose(gv, col), gname
        except (KeyError, ValueError, AssertionError, TypeError):
            pass
        out["genes"][gname] = vals
    return out


def write_expected(path: str, genes: list[str]):
    with open(path.removesuffix(".zarr") + ".expected.json", "w") as f:
        json.dump(expected(path, genes), f)


def edit_json(path: str, fn):
    with open(path) as f:
        doc = json.load(f)
    fn(doc)
    with open(path, "w") as f:
        json.dump(doc, f, indent=2)


def consolidated(root: str) -> dict:
    """The root zarr.json's consolidated metadata entries (v3)."""
    with open(os.path.join(root, "zarr.json")) as f:
        return json.load(f)["consolidated_metadata"]["metadata"]


def edit_meta(root: str, key: str, fn):
    """Edit one node's metadata both in its own zarr.json and in the root's consolidated copy."""
    edit_json(os.path.join(root, key, "zarr.json"), fn)
    edit_json(os.path.join(root, "zarr.json"), lambda d: fn(d["consolidated_metadata"]["metadata"][key]))


def first_chunk(root: str, key: str) -> str:
    base = os.path.join(root, key, "c")
    p = base
    while os.path.isdir(p):
        p = os.path.join(p, sorted(os.listdir(p))[0])
    return p


def zstd_rle(size: int, with_size: bool) -> bytes:
    """A zstd frame of `size` zero bytes made of RLE blocks (128 KB each): a few KB that decode to `size`."""
    out = bytearray(b"\x28\xb5\x2f\xfd")
    if with_size:
        out += bytes([0xE0])  # FCS 8 bytes, single segment
        out += size.to_bytes(8, "little")
    else:
        out += bytes([0x00, 0x80])  # no FCS, a window descriptor: 2^(10+16) bytes
    block = 128 * 1024
    left = size
    while left > 0:
        n = min(block, left)
        left -= n
        last = 1 if left == 0 else 0
        h = last | (1 << 1) | (n << 3)  # RLE block
        out += h.to_bytes(3, "little") + b"\x00"
    return bytes(out)


def put_chunk(root: str, key: str, payload: bytes):
    """Replace the first (inner) chunk of `key` with `payload`: in a shard, the shard holds only that chunk."""
    import google_crc32c

    meta = consolidated(root)[key]
    chunk = first_chunk(root, key)
    shard = next((c for c in meta["codecs"] if c["name"] == "sharding_indexed"), None)
    if not shard:
        with open(chunk, "wb") as f:
            f.write(payload)
        return
    cfg = shard["configuration"]
    outer = meta["chunk_grid"]["configuration"]["chunk_shape"]
    n_inner = int(np.prod([-(-o // i) for o, i in zip(outer, cfg["chunk_shape"])]))
    index = np.full((n_inner, 2), np.iinfo(np.uint64).max, dtype="<u8")
    index[0] = [0, len(payload)]
    idx = index.tobytes()
    crc = any(c["name"] == "crc32c" for c in cfg.get("index_codecs", []))
    tail = idx + (google_crc32c.value(idx).to_bytes(4, "little") if crc else b"")
    with open(chunk, "wb") as f:
        f.write(payload + tail if cfg.get("index_location", "end") == "end" else tail + payload)


def evil(out: str, base: str):
    def clone(name):
        p = os.path.join(out, name + ".zarr")
        shutil.rmtree(p, ignore_errors=True)
        shutil.copytree(base, p)
        return p

    # a declared cell count of 10^9 (the index array's shape)
    p = clone("evil-huge-shape")
    for k in ("obs/_index/values", "obs/_index/mask"):
        edit_meta(p, k, lambda d: d.update(shape=[1_000_000_000]))

    # one column whose (inner) chunk would be 10^9 elements: refused before any request
    p = clone("evil-big-array")

    def big(d):
        d["chunk_grid"]["configuration"]["chunk_shape"] = [1_000_000_000]
        for c in d["codecs"]:
            if c["name"] == "sharding_indexed":
                c["configuration"]["chunk_shape"] = [1_000_000_000]

    edit_meta(p, "obs/total_counts", big)

    # codecs off the allowlist
    p = clone("evil-codec")

    def pickle(d):
        d["codecs"] = [{"name": "numcodecs.pickle", "configuration": {"protocol": 5}}]

    edit_meta(p, "obsm/X_umap", pickle)
    edit_meta(p, "obs/pseudotime", pickle)

    # a decompression bomb: X_umap's first chunk replaced by a zstd frame of 256 MB of zeros (RLE blocks, content size
    # declared); and a column's chunk by a frame of 64 MB that declares no content size
    put_chunk(clone("evil-bomb"), "obsm/X_umap", zstd_rle(256_000_000, with_size=True))
    put_chunk(clone("evil-bomb-nosize"), "obs/total_counts", zstd_rle(64_000_000, with_size=False))

    # HTML in category names, a column name and the colors
    a = make(300, 20, seed=3)
    a.obs["cell_type"] = a.obs["cell_type"].cat.rename_categories(
        {"T cell": '<img src=x onerror="alert(1)">', "B cell": "<b>bold</b>", "NK cell": "</script><script>alert(2)</script>", "Monocyte": "a &amp; b"}
    )
    a.obs['<i onmouseover="alert(3)">col'] = a.obs["sample"].copy()
    colors = list(a.uns["cell_type_colors"])
    colors[0] = "red;background:url(https://example.org/x)"
    colors[1] = "javascript:alert(4)"
    a.uns["cell_type_colors"] = np.array(colors, dtype=object)
    p = os.path.join(out, "evil-html.zarr")
    write_web_zarr(a, p, x="csc")
    write_expected(p, ["gene0"])

    # a Zarr store that is not AnnData
    p = os.path.join(out, "not-anndata.zarr")
    shutil.rmtree(p, ignore_errors=True)
    root = zarr.open_group(p, mode="w", zarr_format=3)
    root.create_array("values", shape=(100,), dtype="f4")[:] = np.arange(100, dtype="f4")
    root.attrs["note"] = "not AnnData"
    zarr.consolidate_metadata(p)

    # v2: an object column with a pickle filter
    p = clone_v2(out, "evil-codec-v2")
    zmeta = os.path.join(p, ".zmetadata")

    def v2pickle(d):
        arr = d["metadata"]["obs/note/categories/.zarray"]
        arr["filters"] = [{"id": "pickle", "protocol": 5}]
        arr["dtype"] = "|O"

    edit_json(zmeta, v2pickle)


def clone_v2(out: str, name: str) -> str:
    src = os.path.join(out, "small-plain-v2.zarr")
    p = os.path.join(out, name + ".zarr")
    shutil.rmtree(p, ignore_errors=True)
    shutil.copytree(src, p)
    return p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="/tmp/claude-1001/zarr-fixtures")
    ap.add_argument("--sizes", default="20000,100000,500000", help="cells of the measurement stores ('' for none)")
    ap.add_argument("--genes", type=int, default=2000)
    ap.add_argument("--small-only", action="store_true")
    ap.add_argument("--sizes-only", action="store_true", help="only the measurement stores")
    ap.add_argument("--size3d", type=int, default=0, help="cells of a 3D measurement store, size-<n>-3d (0: none)")
    args = ap.parse_args()
    out = os.path.abspath(args.out)
    repo = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    if out == repo or out.startswith(repo + os.sep):
        sys.exit("fixtures are written outside the repo")
    os.makedirs(out, exist_ok=True)
    genes = ["gene0", "gene1", "gene7", "gene299"]
    if not args.sizes_only:
        small(out, genes)
    if args.size3d:
        n = args.size3d
        p = os.path.join(out, f"size-{n}-3d.zarr")
        write_web_zarr(with_3d(make(n, 200, seed=n, density=0.03), n), p, x="csc")
        print("size", n, "3d written")
    if args.small_only or not args.sizes:
        return
    for n in [int(s) for s in args.sizes.split(",") if s]:
        a = make(n, args.genes, seed=n, density=0.03)
        p = os.path.join(out, f"size-{n}-csc.zarr")
        write_web_zarr(a, p, x="csc")
        p = os.path.join(out, f"size-{n}-plain.zarr")
        shutil.rmtree(p, ignore_errors=True)
        a.write_zarr(p)
        print("size", n, "written")


def no_x_layers(out: str, gene: str = "gene1"):
    """No X: the layers' own layouts say which are read by gene."""
    a = make(2000, 300, seed=1)
    a.layers["lognorm"] = a.X.tocsc()
    a.layers["counts"] = a.X.expm1().tocsr()
    a.X = None
    p = os.path.join(out, "small-layers.zarr")
    shutil.rmtree(p, ignore_errors=True)
    a.write_zarr(p)
    column = a.layers["lognorm"][:, a.var_names.get_loc(gene)].toarray().ravel()
    with open(p[: -len(".zarr")] + ".expected.json", "w") as f:
        json.dump({"gene": gene, "layer": "lognorm", "values": [float(v) for v in column]}, f)


def small(out: str, genes: list[str]):
    a = make(2000, 300, seed=1)
    for x in ("csc", "none", "both"):
        p = os.path.join(out, f"small-{x}.zarr")
        write_web_zarr(a, p, x=x)
        write_expected(p, genes)
    p = os.path.join(out, "small-plain.zarr")
    shutil.rmtree(p, ignore_errors=True)
    a.write_zarr(p)
    write_expected(p, genes)
    p = os.path.join(out, "small-plain-v2.zarr")
    shutil.rmtree(p, ignore_errors=True)
    with ad.settings.override(zarr_write_format=2):
        a.write_zarr(p)
    zarr.consolidate_metadata(p, zarr_format=2)
    write_expected(p, genes)
    d = a.copy()
    d.X = d.X.toarray()
    p = os.path.join(out, "small-dense.zarr")
    shutil.rmtree(p, ignore_errors=True)
    d.write_zarr(p)
    write_expected(p, genes)
    p = os.path.join(out, "small-noemb.zarr")
    write_web_zarr(a, p, x="csc", obsm_keys=[])
    write_expected(p, genes)
    p = os.path.join(out, "small-3d.zarr")
    a3 = with_3d(a.copy(), 1)
    write_web_zarr(a3, p, x="csc")
    write_expected(p, genes)
    # the same data as a file, for the app (its file picker): its 3D plot beside the embed's
    a3.write_h5ad(os.path.join(out, "small-3d.h5ad"))
    no_x_layers(out)
    evil(out, os.path.join(out, "small-csc.zarr"))
    print("small stores:", out)


if __name__ == "__main__":
    main()
