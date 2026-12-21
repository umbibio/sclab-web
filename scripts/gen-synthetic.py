# Synthetic scRNA-like data for the smokes and checks: 3,000 cells x 2,000 genes, Poisson counts with 5 groups, two
# samples. Random numbers only (seed 0), no real data. Default output /tmp/claude-1001/synthetic_3k.h5ad.
#   .venv-kernel/bin/python -I scripts/gen-synthetic.py [out.h5ad]
import os, sys

import anndata as ad
import numpy as np
import pandas as pd
import scipy.sparse as sp

rng = np.random.default_rng(0)
n, g, k = 3000, 2000, 5
grp = rng.integers(0, k, n)
base = rng.gamma(0.3, 1.0, g)
prog = rng.gamma(0.5, 2.0, (k, g)) * (rng.random((k, g)) < 0.05)
lib = rng.lognormal(7.5, 0.4, n)
mu = base + prog[grp]
mu = mu / mu.sum(1, keepdims=True) * lib[:, None]
X = sp.csr_matrix(rng.poisson(mu).astype(np.float32))
obs = pd.DataFrame({"sample": pd.Categorical(np.where(rng.random(n) < 0.5, "S1", "S2"))}, index=[f"cell{i:05d}" for i in range(n)])
var = pd.DataFrame(index=[f"Gene{j:04d}" for j in range(g)])
out = sys.argv[1] if len(sys.argv) > 1 else "/tmp/claude-1001/synthetic_3k.h5ad"
os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
ad.AnnData(X, obs=obs, var=var).write_h5ad(out)
print(out)
