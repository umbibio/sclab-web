# Synthetic data for scripts/check-attach-big.mjs (Attach Metadata with a big table): a 10x raw h5 of all droplets
# (default 500,000 barcodes, 5,000 cell-like, 33,538 genes; about 43 MB) and a per-barcode BAM-QC-like table,
# bam_qc_per_barcode.csv.gz (default 1.7 M rows x 15 columns, about 34 MB), listing those barcodes among others in
# random order. Random data only. Needs numpy, pandas and h5py (e.g. .venv-kernel/bin/python).
#   python scripts/gen-attach-big.py <dir> [rows=1700000] [droplets=500000]
import gzip
import sys
import time

import h5py
import numpy as np
import pandas as pd

out = sys.argv[1]
n_rows = int(sys.argv[2]) if len(sys.argv) > 2 else 1_700_000
n_bc_h5 = int(sys.argv[3]) if len(sys.argv) > 3 else 500_000
rng = np.random.default_rng(7)
t = time.time()
codes = np.unique(rng.integers(0, 4**16, size=int(n_rows * 1.05), dtype=np.int64))[:n_rows]
rng.shuffle(codes)
assert len(codes) == n_rows
lut = np.frombuffer(b"ACGT", dtype=np.uint8)
digits = (codes[:, None] >> (2 * np.arange(15, -1, -1))) & 3
raw = np.empty((n_rows, 18), dtype=np.uint8)
raw[:, :16] = lut[digits]
raw[:, 16:] = np.frombuffer(b"-1", dtype=np.uint8)
bc_s = raw.view("S18").ravel()
bc = bc_s.astype(str)
print("barcodes", round(time.time() - t, 1))
n_genes = 33538
n_cells = 5_000
umis = np.concatenate([rng.integers(500, 5000, n_cells), rng.integers(1, 30, n_bc_h5 - n_cells)])
nnz_per = (umis * 0.6).astype(np.int64) + 1
indptr = np.concatenate([[0], np.cumsum(nnz_per)]).astype(np.int64)
nnz = int(indptr[-1])
indices = rng.integers(0, n_genes, nnz).astype(np.int32)
data = rng.integers(1, 4, nnz).astype(np.int32)
with h5py.File(f"{out}/synthetic_raw_feature_bc_matrix.h5", "w") as f:
    m = f.create_group("matrix")
    m.create_dataset("barcodes", data=bc_s[:n_bc_h5], compression="gzip")
    m.create_dataset("data", data=data, compression="gzip")
    m.create_dataset("indices", data=indices, compression="gzip")
    m.create_dataset("indptr", data=indptr, compression="gzip")
    m.create_dataset("shape", data=np.array([n_genes, n_bc_h5], dtype=np.int32))
    ft = m.create_group("features")
    ft.create_dataset("id", data=np.array([f"ENSG{i:011d}" for i in range(n_genes)], dtype="S15"), compression="gzip")
    ft.create_dataset("name", data=np.array([f"GENE{i}" for i in range(n_genes)], dtype="S12"), compression="gzip")
    ft.create_dataset("feature_type", data=np.array([b"Gene Expression"] * n_genes, dtype="S15"), compression="gzip")
    ft.create_dataset("genome", data=np.array([b"GRCh38"] * n_genes, dtype="S6"), compression="gzip")
    ft.create_dataset("_all_tag_keys", data=np.array([b"genome"], dtype="S6"))
    f.attrs["filetype"] = "matrix"
    f.attrs["library_ids"] = np.array([b"lib"])
    f.attrs["chemistry_description"] = "Single Cell 3' v3"
    f.attrs["version"] = 2
print("h5", round(time.time() - t, 1), "nnz", nnz)
i = np.arange(n_rows)
reads = np.where(i < n_cells, rng.integers(5_000, 200_000, n_rows), rng.geometric(0.05, n_rows))
df = pd.DataFrame({
    "barcode": bc,
    "n_reads": reads,
    "n_umi": (reads * rng.uniform(0.3, 0.7, n_rows)).astype(int),
    "n_dup": (reads * rng.uniform(0.1, 0.5, n_rows)).astype(int),
    "frac_mapped": rng.uniform(0.80, 0.99, n_rows).round(2),
    "frac_exonic": (rng.binomial(reads, rng.uniform(0.3, 0.8, n_rows)) / reads).round(3),
    "frac_intronic": (rng.binomial(reads, rng.uniform(0.05, 0.4, n_rows)) / reads).round(3),
    "frac_intergenic": (rng.binomial(reads, rng.uniform(0.0, 0.1, n_rows)) / reads).round(3),
    "frac_antisense": (rng.binomial(reads, rng.uniform(0.0, 0.05, n_rows)) / reads).round(3),
    "mito_reads": (reads * rng.uniform(0, 0.1, n_rows)).astype(int),
    "mean_mapq": rng.integers(40, 61, n_rows),
    "gc_content": (rng.binomial(reads, rng.uniform(0.35, 0.55, n_rows)) / reads).round(3),
    "is_cell": i < n_cells,
    "cell_call": np.where(i < n_cells, "cell", np.where(reads > 30, "ambiguous", "empty")),
    "chemistry": "SC3Pv3",
})
df = df.sample(frac=1, random_state=1)
with gzip.open(f"{out}/bam_qc_per_barcode.csv.gz", "wt", compresslevel=6) as g:
    df.to_csv(g, index=False)
print("csv", round(time.time() - t, 1))
