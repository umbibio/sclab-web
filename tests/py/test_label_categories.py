"""Label… with a new key, through the rpc as the app sends it: add_column with every category (the other cells' value in
it, or none), then apply_label on the selection; the unused levels in the column, the saved .h5ad and the code. And an
inverted selection's code form (not_in, which the missing values pass). Synthetic data only."""

from __future__ import annotations

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 90, 20

# 30 "0", 30 "1", 30 without a value
VALUES = (["0"] * 30) + (["1"] * 30) + ([None] * 30)


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


@pytest.fixture()
def opened(tmp_path):
    rng = np.random.default_rng(0)
    c = rng.poisson(1.0, (N, G)).astype(np.float32)
    a = ad.AnnData(sp.csr_matrix(np.log1p(c)), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"Gene{i:03d}" for i in range(G)]))
    a.layers["counts"] = sp.csr_matrix(c)
    a.obs["leiden"] = pd.Categorical(VALUES)
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    a.write_h5ad(tmp_path / "source.h5ad")  # opening may move the file: the code's input
    call("dataset.open", path=str(path), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"}, analyze="X")
    yield tmp_path / "source.h5ad"
    rpc.S.__init__()


@pytest.mark.parametrize("other", [None, "other"])
def test_new_key_keeps_every_category(opened, tmp_path, other):
    cats = ["T", "B", "NK", "other"]
    picked = {"leiden": {"isin": ["0"]}}
    call("step.run", step="add_column",
         params={"axis": "obs", "column": "ct", "dtype": "category", "value": other, "categories": cats, "ordered": False})
    call("step.run", step="apply_label", params={"column": "ct", "label": "T", "filters": picked, "n": 30})

    color = call("plot.color", column="ct")
    assert list(color["categories"]) == cats
    assert list(color["counts"]) == [30, 0, 0, 60 if other else 0]
    assert color["n_na"] == (0 if other else 60)

    adata = rpc.S.session.adata
    path = tmp_path / "saved.h5ad"
    adata.write_h5ad(path)
    assert list(ad.read_h5ad(path).obs["ct"].cat.categories) == cats

    # the code makes the same column (run from the steps' part, on the data as it was)
    ns = {"adata": ad.read_h5ad(opened)}
    code = rpc.S.session.to_code()
    exec("import numpy as np\nimport pandas as pd\n" + code[code.index("# add_column"):], ns)
    pd.testing.assert_series_equal(ns["adata"].obs["ct"], adata.obs["ct"], check_names=False)


def test_inverted_category_filter(opened):
    # "Not (1 filter)" of leiden = 0: the other category and the cells without a value
    r = call("selection.count", filters={"leiden": {"not_in": ["0"]}})
    assert r["selected"] == 60
