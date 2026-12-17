"""Preprocess's panel (docs/contracts/feedback-2026-12-17-ui.md 4) through the rpc: ``n_batches`` is the number of values
of sclab's batch key (``processor.batch_values``), so "Group by" shows only above 1. Synthetic data only."""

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


def _open(tmp_path, batches: int | None):
    rng = np.random.default_rng(0)
    c = rng.poisson(1.0, (N, G)).astype(np.float32)
    a = ad.AnnData(sp.csr_matrix(c), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"Gene{i:03d}" for i in range(G)]))
    a.layers["counts"] = sp.csr_matrix(c)
    if batches is not None:  # sclab takes an obs column named "batch" as its batch key
        a.obs["batch"] = pd.Categorical([f"b{i % batches}" for i in range(N)])
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    call("dataset.open", path=str(path), name="syn.h5ad")


@pytest.fixture(autouse=True)
def _reset():
    yield
    rpc.S.__init__()


@pytest.mark.parametrize("batches, want", [(None, 0), (1, 1), (3, 3)])
def test_n_batches(tmp_path, batches, want):
    _open(tmp_path, batches)
    state = call("step.panel_state", step="preprocess")
    assert state["n_batches"] == want
    assert rpc._session().processor.condition("has_batches") == (want > 1)


def test_other_steps_have_no_count(tmp_path):
    _open(tmp_path, 2)
    assert "n_batches" not in call("step.panel_state", step="qc")
