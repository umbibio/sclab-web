# Synthetic scRNA-like data for the smokes and checks: 3,000 cells x 2,000 genes, Poisson counts in 6 cell types,
# obs cell_type (type0..type5) and batch (b1, b2), genes gene0..gene1999. Random numbers only (seed 0), no real data.
# Default output /tmp/claude-1001/synthetic_3k.h5ad.
#   .venv-kernel/bin/python -I scripts/gen-synthetic.py [out.h5ad]
import os, sys

import anndata as ad
import numpy as np
import pandas as pd
import scipy.sparse as sp

rng = np.random.default_rng(0)
n, g, k = 3000, 2000, 6
ct = rng.integers(0, k, n)
base = rng.gamma(0.6, 1.0, (k, g))
X = rng.poisson(base[ct] * rng.uniform(0.5, 1.5, (n, 1))).astype(np.float32)
obs = pd.DataFrame(
    {"cell_type": pd.Categorical([f"type{c}" for c in ct]), "batch": pd.Categorical(rng.choice(["b1", "b2"], n))},
    index=[f"cell{i}" for i in range(n)],
)
a = ad.AnnData(X=sp.csr_matrix(X), obs=obs)
a.var_names = [f"gene{i}" for i in range(g)]
out = sys.argv[1] if len(sys.argv) > 1 else "/tmp/claude-1001/synthetic_3k.h5ad"
os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
a.write_h5ad(out)
print(out)
