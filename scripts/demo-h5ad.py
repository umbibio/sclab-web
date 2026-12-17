"""A 10x filtered_gene_bc_matrices tarball -> a gzip-compressed .h5ad, raw counts, no processing (scripts/build-demo.mjs).

What scanpy's read_10x_mtx(var_names="gene_symbols") gives: X cells x genes, CSR float32; var_names the gene symbols
made unique; var["gene_ids"] the Ensembl ids (and var["feature_types"] for a v3 features.tsv). The tarball is read in
memory, never extracted. Run with -I.

    python -I scripts/demo-h5ad.py <tarball> <out.h5ad>
prints {"cells": n, "genes": m} as JSON.
"""

from __future__ import annotations

import gzip
import io
import json
import sys
import tarfile

import anndata as ad
import numpy as np
import pandas as pd
import scipy.io
import scipy.sparse as sp


def read_tar(src: str) -> ad.AnnData:
    with tarfile.open(src, "r:*") as t:
        members = [m for m in t.getmembers() if m.isfile()]

        def member(*names: str) -> bytes:
            hits = [m for m in members if m.name.rsplit("/", 1)[-1] in names]
            if len(hits) != 1:
                raise SystemExit(f"{src}: want one of {names}, found {[m.name for m in hits]}")
            data = t.extractfile(hits[0]).read()
            return gzip.decompress(data) if hits[0].name.endswith(".gz") else data

        X = sp.csr_matrix(scipy.io.mmread(io.BytesIO(member("matrix.mtx", "matrix.mtx.gz"))).T, dtype=np.float32)
        genes = pd.read_csv(io.BytesIO(member("genes.tsv", "features.tsv", "genes.tsv.gz", "features.tsv.gz")), sep="\t", header=None, dtype=str)
        barcodes = pd.read_csv(io.BytesIO(member("barcodes.tsv", "barcodes.tsv.gz")), sep="\t", header=None, dtype=str)
    var = pd.DataFrame({"gene_ids": genes[0].to_numpy()}, index=ad.utils.make_index_unique(pd.Index(genes[1].to_numpy())))
    if genes.shape[1] > 2:
        var["feature_types"] = genes[2].to_numpy()
    obs = pd.DataFrame(index=pd.Index(barcodes[0].to_numpy()))
    if X.shape != (len(obs), len(var)):
        raise SystemExit(f"{src}: matrix {X.shape} vs {len(obs)} barcodes x {len(var)} genes")
    return ad.AnnData(X, obs=obs, var=var)


def main() -> None:
    src, out = sys.argv[1], sys.argv[2]
    a = read_tar(src)
    a.write_h5ad(out, compression="gzip")
    print(json.dumps({"cells": int(a.n_obs), "genes": int(a.n_vars)}))


if __name__ == "__main__":
    main()
