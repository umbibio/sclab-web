"""result.volcano (sclab_web.rpc): non-finite values left out, and ``off`` marks the logFCs that stand for infinite ones
(a mean of 0 in one group: scanpy's pseudo-count makes them about ±25 to ±35), for the figure's range."""

from __future__ import annotations

import numpy as np
import pandas as pd

from sclab_web import rpc


def test_off_marks_a_zero_mean(monkeypatch):
    rows = pd.DataFrame({
        "gene": ["A", "B", "C", "D", "E"],
        "logFC": [4.2, -31.9, np.nan, -2.0, 28.4],
        "score": [9.0, -3.0, 1.0, -1.0, 2.0],
        "padj": [1e-20, 1e-4, 0.5, 0.01, 1e-6],
        "mean_cnd": [3.0, 0.0, 1.0, 0.5, 2.0],
        "mean_ref": [0.4, 1.2, 1.0, 1.1, 0.0],
    })
    monkeypatch.setattr(rpc, "_de_rows", lambda *a, **k: rows)
    v = rpc.result_volcano("de", "0_vs_rest")
    assert v["genes"] == ["A", "B", "D", "E"] and v["y_kind"] == "padj"
    assert v["off"] == [1, 3]  # B (none in the group) and E (none in the rest), as indexes of the points returned


def test_no_means_no_off(monkeypatch):
    rows = pd.DataFrame({"gene": ["A", "B"], "logFC": [1.0, -2.0], "score": [1.0, 2.0], "padj": [np.nan, np.nan]})
    monkeypatch.setattr(rpc, "_de_rows", lambda *a, **k: rows)
    v = rpc.result_volcano("de", "0_vs_rest")
    assert v["y_kind"] == "score" and v["off"] == []
