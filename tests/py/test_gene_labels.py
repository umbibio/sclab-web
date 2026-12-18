"""var.label_info / var.labels / var.label_save (sclab_web.rpc; docs/contracts/gene-names.md): the numbers the label
rules read, the label columns' values once per dataset (descriptions factorized), and the saved choice in uns."""

from __future__ import annotations

import json
from types import SimpleNamespace

import anndata as ad
import numpy as np
import pandas as pd
import pytest

from sclab_web import rpc


@pytest.fixture()
def adata():
    g = 6
    ids = [f"TGME49_23346{i}" for i in range(g)]
    a = ad.AnnData(X=np.zeros((3, g), dtype=np.float32), obs=pd.DataFrame(index=["c0", "c1", "c2"]))
    a.var_names = ids
    a.var["symbol"] = ["SAG1", "GRA1", None, "SAG1", "", ids[5]]
    a.var["description"] = pd.Categorical(["surface antigen", "dense granule", "hypothetical protein", "surface antigen", "hypothetical protein", None])
    a.var["gene_id"] = ids  # the same as var_names: doesn't count
    a.var["means"] = np.arange(g, dtype=float)
    a.var["hv"] = [True] * g
    rpc.S.session = SimpleNamespace(adata=a, bytes_to_load=None)
    yield a
    rpc.S.session = None


def test_label_info(adata):
    r = json.loads(json.dumps(rpc.var_label_info()))
    assert r["n"] == 6 and r["sample"] == list(adata.var_names) and r["saved"] is None
    cols = {c["name"]: c for c in r["columns"]}
    assert set(cols) == {"symbol", "description", "gene_id"}  # text columns only (no numbers, no bools)
    assert cols["symbol"]["filled"] == pytest.approx(4 / 6) and cols["symbol"]["differs"] == pytest.approx(3 / 6)
    assert cols["description"]["filled"] == pytest.approx(5 / 6) and cols["gene_id"]["differs"] == 0
    # sclab's gene_id_kind decides (dev79): locus tags are ids
    assert r["id_kind"]["kind"] == "id" and r["id_kind"]["pattern"] == "locus tags" and r["id_kind"]["share"] == 1.0


def test_labels_values(adata):
    r = json.loads(json.dumps(rpc.var_labels(names="symbol", descs="description", alt=None)))
    assert r["ids"] == list(adata.var_names)
    assert r["names"] == ["SAG1", "GRA1", None, "SAG1", None, adata.var_names[5]] and r["alt"] is None
    d = r["descriptions"]
    assert [d["values"][c] if c >= 0 else None for c in d["codes"]] == ["surface antigen", "dense granule", "hypothetical protein", "surface antigen", "hypothetical protein", None]
    assert len(d["values"]) == 3  # repeats sent once
    none = rpc.var_labels(names="nope", descs=None)
    assert none["names"] is None and none["descriptions"] is None


def test_label_save(adata):
    rpc.var_label_save(names=None, descs="description")
    assert json.loads(adata.uns["sclab"]["gene_labels"]) == {"names": None, "descs": "description"}
    assert rpc.var_label_info()["saved"] == {"names": None, "descs": "description"}
    rpc.var_label_save(auto=True)
    assert "gene_labels" not in adata.uns["sclab"] and rpc.var_label_info()["saved"] is None


def test_label_methods_registered():
    assert {"var.label_info", "var.labels", "var.label_save"} <= set(rpc.HANDLERS)
