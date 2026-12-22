"""Combine calls' panel after an .h5ad round trip: uns["doublet"]["params"]["methods"] comes back as a numpy array."""

import numpy as np
import pandas as pd
import pytest

from sclab_web import rpc


class _S:
    pass


@pytest.mark.parametrize(
    "methods, want",
    [
        (np.array(["scrublet", "scdblfinder"]), ["scrublet", "scdblfinder"]),
        (["scrublet"], ["scrublet"]),
        ("scrublet", ["scrublet"]),
        (np.str_("scrublet"), ["scrublet"]),
        (None, []),
    ],
)
def test_adapt_combine_methods(monkeypatch, methods, want):
    import anndata as ad

    a = ad.AnnData(np.zeros((3, 2), dtype=np.float32))
    a.obs["doublet_label"] = pd.Categorical(["singlet", "doublet", "singlet"])
    params = {"rule": "any"}
    if methods is not None:
        params["methods"] = methods
    a.uns["doublet"] = {"params": params}
    s = _S()
    s.adata = a
    monkeypatch.setattr(rpc, "S", s)
    state = {}
    rpc._adapt_combine(state)
    assert state["n_doublets"] == 1
    assert state["combined"] == {"rule": "any", "methods": want}
