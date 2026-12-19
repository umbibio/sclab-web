"""Settings › Memory through the rpc: memory.report (the datasets in memory, restore point files, the module's caches;
a kernel's RSS and limit), memory.drop_restore_points and memory.clear_caches. Synthetic data only."""

from __future__ import annotations

import os
import time

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 300, 40


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


@pytest.fixture()
def opened(tmp_path):
    rng = np.random.default_rng(0)
    c = rng.poisson(1.0, (N, G)).astype(np.float32)
    log = np.log1p(c).astype(np.float32)
    a = ad.AnnData(sp.csr_matrix(log), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]),
                   var=pd.DataFrame(index=[f"Gene{i:03d}" for i in range(G)]))
    a.layers["counts"] = sp.csr_matrix(c)
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    call("dataset.open", path=str(path), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"}, analyze="X")
    yield path
    call("dataset.close")


@pytest.fixture()
def snaps(tmp_path, monkeypatch):
    d = tmp_path / "snap"
    d.mkdir()
    monkeypatch.setattr(rpc, "RESTORE_DIRS", [str(d)])
    return d


def _write(d, name, size, age):
    p = d / f"{name}.h5ad"
    p.write_bytes(b"x" * size)
    t = time.time() - age
    os.utime(p, (t, t))
    return p


def test_report_browser_shape(opened, snaps):
    r = call("memory.report")
    assert r["environment"] == "browser"
    # the browser worker fills the total and the limit
    assert r["used"] is None and r["limit"] is None
    assert len(r["datasets"]) == 1
    d = r["datasets"][0]
    assert d["name"] == "syn.h5ad" and d["active"] is True
    assert d["bytes"] == call("dataset.bytes")["bytes"] > 0
    assert r["restore"] == {"count": 0, "bytes": 0, "items": []}
    assert r["caches"]["bytes"] == 0


def test_report_without_dataset(snaps):
    call("dataset.close")
    r = call("memory.report")
    assert r["datasets"] == []
    assert r["caches"]["bytes"] == 0


def test_restore_points_counted_and_dropped_but_latest(snaps):
    _write(snaps, "before-1-QC", 1000, 30)
    _write(snaps, "before-2-PCA", 2000, 20)
    latest = _write(snaps, "before-3-UMAP", 3000, 10)
    (snaps / "notes.txt").write_text("not a restore point")
    r = call("memory.report")["restore"]
    assert r["count"] == 3 and r["bytes"] == 6000
    assert [i["id"] for i in r["items"]] == ["before-1-QC", "before-2-PCA", "before-3-UMAP"]
    out = call("memory.drop_restore_points")
    assert out == {"dropped": 2, "freed": 3000}
    assert sorted(os.listdir(snaps)) == ["before-3-UMAP.h5ad", "notes.txt"]
    assert latest.exists()
    r = call("memory.report")["restore"]
    assert r["count"] == 1 and r["bytes"] == 3000
    # nothing more to drop
    assert call("memory.drop_restore_points") == {"dropped": 0, "freed": 0}
    # all (the browser worker keeps a newer one in browser storage)
    assert call("memory.drop_restore_points", keep_latest=False) == {"dropped": 1, "freed": 3000}
    assert call("memory.report")["restore"]["count"] == 0


def test_missing_restore_dir(monkeypatch, tmp_path):
    monkeypatch.setattr(rpc, "RESTORE_DIRS", [str(tmp_path / "nope")])
    assert call("memory.report")["restore"]["count"] == 0
    assert call("memory.drop_restore_points") == {"dropped": 0, "freed": 0}


def test_caches_measured_and_cleared(opened, snaps):
    # the dot plot's per-cell totals and a searched table fill the caches
    X = rpc.S.adata.layers["counts"]
    rpc._cell_totals(X)
    call("obs.table", query="c1")
    n = call("memory.report")["caches"]["bytes"]
    assert n >= N * 8  # float64 totals at least
    out = call("memory.clear_caches")
    assert out["freed"] == n
    assert call("memory.report")["caches"]["bytes"] == 0
    assert rpc._TOTALS == {} and rpc._index_text == {}
    # cleared caches are rebuilt on use
    rpc._cell_totals(X)
    assert call("memory.report")["caches"]["bytes"] > 0
    call("memory.clear_caches")


def test_kernel_report(opened, snaps, monkeypatch):
    monkeypatch.setattr(rpc.State, "environment", "kernel")
    from sclab_web import kernel

    monkeypatch.setattr(kernel, "memory_info", lambda: {"type": "memory", "used": 5_000_000_000, "limit": 64_000_000_000, "source": "cgroup"})
    r = call("memory.report")
    assert r["environment"] == "kernel"
    assert (r["used"], r["limit"], r["source"], r["estimate"]) == (5_000_000_000, 64_000_000_000, "cgroup", False)


def test_kernel_report_estimate_without_psutil(opened, snaps, monkeypatch):
    monkeypatch.setattr(rpc.State, "environment", "kernel")
    from sclab_web import kernel

    monkeypatch.setattr(kernel, "memory_info", lambda: None)
    r = call("memory.report")
    assert r["estimate"] is True and r["limit"] is None
    assert r["used"] == sum(d["bytes"] for d in r["datasets"]) + r["caches"]["bytes"] > 0


def test_kernel_real_memory_info(opened, snaps, monkeypatch):
    """The real measure: this process's RSS, a limit above it."""
    pytest.importorskip("psutil")
    monkeypatch.setattr(rpc.State, "environment", "kernel")
    r = call("memory.report")
    assert r["estimate"] is False
    assert 0 < r["used"] < r["limit"]
    assert r["source"] in ("cgroup", "host")
