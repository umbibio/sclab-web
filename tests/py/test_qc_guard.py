"""QC's guard through the rpc: filters that would leave no cells give the panel's reason "No cells left · loosen the
filters" (``qc_kept`` 0) and step.run refuses them before anything changes. Synthetic data only."""

from __future__ import annotations

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 120, 30


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


def _open(tmp_path, zeros: bool = False):
    rng = np.random.default_rng(0)
    c = rng.poisson(2.0, (N, G)).astype(np.float32)
    m = sp.csr_matrix(c)
    if zeros:  # explicit zeros stored: not positive genes
        m.data[::3] = 0
    a = ad.AnnData(m.copy(), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"Gene{i:03d}" for i in range(G)]))
    a.layers["counts"] = m
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    call("dataset.open", path=str(path), name="syn.h5ad")
    return c if not zeros else m.toarray()


@pytest.fixture(autouse=True)
def _reset():
    yield
    rpc.S.__init__()
    rpc._QC_STATS.clear()


def test_kept_matches_qc(tmp_path):
    c = _open(tmp_path)
    totals, genes = c.sum(1), (c > 0).sum(1)
    params = {"min_counts": int(np.median(totals)), "min_genes": 5, "min_cells": 0, "max_rank": 0}
    state = call("step.panel_state", step="qc", params=params)
    want = int(((totals >= params["min_counts"]) & (genes >= 5)).sum())
    assert 0 < state["qc_kept"] == want < N
    assert state["reason"] != rpc.QC_NO_CELLS
    call("step.run", step="qc", params=params)
    assert rpc.S.adata.n_obs == want


def test_explicit_zeros_are_not_genes(tmp_path):
    c = _open(tmp_path, zeros=True)
    genes = (c > 0).sum(1)
    state = call("step.panel_state", step="qc", params={"min_counts": 0, "min_genes": int(genes.max()), "max_rank": 0})
    assert state["qc_kept"] == int((genes >= genes.max()).sum())


@pytest.mark.parametrize("params", [{"min_counts": 10**9}, {"min_genes": G + 1}, {"min_counts": 0, "max_rank": 1}])
def test_no_cells_left(tmp_path, params):
    _open(tmp_path)
    state = call("step.panel_state", step="qc", params=params)
    assert state["qc_kept"] == 0
    assert state["reason"] == "No cells left · loosen the filters"
    n = len(rpc._session().processor.step_history)
    with pytest.raises(ValueError, match="No cells left · loosen the filters"):
        call("step.run", step="qc", params=params)
    assert rpc.S.adata.n_obs == N  # refused before anything changed
    assert len(rpc._session().processor.step_history) == n


def test_max_rank_keeps_the_top(tmp_path):
    _open(tmp_path)
    params = {"min_counts": 0, "min_genes": 0, "min_cells": 0, "max_rank": 11}  # min_cells 0: the ranks are exact
    state = call("step.panel_state", step="qc", params=params)
    assert 0 < state["qc_kept"] < N
    call("step.run", step="qc", params=params)
    assert rpc.S.adata.n_obs == state["qc_kept"]  # ties share their mean rank, as qc's


def test_other_steps_have_no_count(tmp_path):
    _open(tmp_path)
    assert "qc_kept" not in call("step.panel_state", step="preprocess")


def test_run_that_left_no_cells_fails(tmp_path, monkeypatch):
    """the check after the run: a QC that left 0 cells all the same is a failed run (the app restores)"""
    _open(tmp_path)
    monkeypatch.setattr(rpc, "qc_kept", lambda values: None)
    with pytest.raises(ValueError, match="No cells left · loosen the filters"):
        call("step.run", step="qc", params={"min_counts": 10**9})
