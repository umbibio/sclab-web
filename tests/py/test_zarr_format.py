"""Zarr stores whose name doesn't end in .zarr (sclab dev103's ``format="zarr"``): the app passes ``format="zarr"`` when
it knows the source is a Zarr store (the URL tab's or ``?open``'s check found one), and dataset.inspect, dataset.view,
dataset.open, dataset.start_over, merge.add_input and the kernel's dataset.fetch_url read it as one. A local folder is
read for real; a URL through sclab's own readers with the address mapped to the same folder (native Python reads a Zarr
URL through fsspec, not in the dev env; the Pyodide path is `URL=1 npm run smoke:zarr`). Synthetic stores in tmp_path."""

from __future__ import annotations

import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 200, 30
URL = "https://data.example.org/datasets/atlas-v2/"


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def fail(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert not r["ok"], r
    return r["error"]


@pytest.fixture(autouse=True)
def clean():
    call("dataset.close")
    yield
    call("dataset.close")


def _adata():
    rng = np.random.default_rng(0)
    c = sp.random(N, G, density=0.3, format="csr", dtype=np.float32, random_state=0)
    c.data = np.ceil(c.data * 20)
    obs = pd.DataFrame({"grp": pd.Categorical(rng.choice(["A", "B"], N))}, index=[f"c{i}" for i in range(N)])
    a = ad.AnnData(X=c.copy(), obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(G)]), layers={"counts": c})
    a.obsm["X_umap"] = rng.normal(size=(N, 2)).astype(np.float32)
    return a


@pytest.fixture
def store(tmp_path):
    """A web Zarr store in a folder named without .zarr."""
    from sclab.io import write_web_zarr

    path = str(tmp_path / "atlas-v2")
    write_web_zarr(_adata(), path)
    return path


def test_local_folder_without_suffix(store):
    info = call("dataset.inspect", path=store, format="zarr")
    assert (info["format"], info["n_obs"], info["n_vars"]) == ("zarr", N, G)
    assert call("dataset.inspect", path=store)["format"] != "zarr"  # not told: a folder is a 10x mtx folder

    v = call("dataset.view", path=store, name="atlas-v2", format="zarr")
    assert (v["lazy"], v["n_obs"], v["n_vars"], v["name"]) == (True, N, G, "atlas-v2")
    assert call("dataset.load")["lazy"] is False

    o = call("dataset.open", path=store, name="atlas-v2", format="zarr")
    assert (o["lazy"], o["n_obs"], o["n_vars"]) == (False, N, G)
    s = call("dataset.start_over", path=store, keep=["grp"], format="zarr")
    assert (s["n_obs"], s["n_vars"]) == (N, G)

    m = call("merge.add_input", key="in1", path=store, format="zarr")
    assert (m["n_obs"], m["n_vars"]) == (N, G)
    call("merge.release")


def test_view_reads_a_store_without_being_told(store):
    # dataset.view is for Zarr stores only: format="zarr" whatever the name, sent or not
    v = call("dataset.view", path=store, name="atlas-v2")
    assert (v["lazy"], v["n_obs"]) == (True, N)


def test_other_formats_refused(store):
    for m, p in (("dataset.inspect", {}), ("dataset.view", {"name": "x"}), ("dataset.open", {"name": "x"})):
        e = fail(m, path=store, format="h5ad", **p)
        assert e["type"] == "ValueError" and "format must be None or 'zarr'" in e["message"], (m, e)


@pytest.fixture
def url_store(store, monkeypatch):
    """sclab's readers with ``URL`` mapped to ``store`` (same kwargs): read_adata of the address works only when
    format="zarr" is passed (the folder has no .zarr either). Calls are recorded."""
    import sclab.io as io

    real_read, real_open = io.read_adata, io.open_zarr
    seen = []

    def local(p):
        return store if str(p) == URL else p

    def read_adata(path, *a, **kw):
        seen.append(("read_adata", str(path), kw.get("format")))
        return real_read(local(path), *a, **kw)

    def open_zarr(path, *a, **kw):
        seen.append(("open_zarr", str(path), None))
        return real_open(local(path), *a, **kw)

    monkeypatch.setattr(io, "read_adata", read_adata)
    monkeypatch.setattr(io, "open_zarr", open_zarr)
    return seen


def test_url_without_suffix(url_store):
    info = call("dataset.inspect", path=URL, format="zarr")
    assert (info["format"], info["n_obs"], info["bytes"]) == ("zarr", N, 0)  # a URL: no size on disk

    v = call("dataset.view", path=URL, name="atlas-v2", format="zarr")
    assert (v["lazy"], v["n_obs"], v["name"]) == (True, N, "atlas-v2")
    reads = [s for s in url_store if s[0] == "read_adata"]
    assert reads and all(r == ("read_adata", URL, "zarr") for r in reads), reads
    assert call("dataset.load")["lazy"] is False

    url_store.clear()
    call("dataset.open", path=URL, name="atlas-v2", format="zarr")
    assert ("read_adata", URL, "zarr") in url_store


def test_kernel_fetch_url_keeps_a_store_in_place():
    from sclab_web import kernel as k

    st = k.fetch_url(URL, trusted=True, format="zarr")
    assert st == {"path": URL, "name": "atlas-v2", "bytes": 0, "format": "zarr"}
    dot = "https://data.example.org/a.zarr"
    assert k.fetch_url(dot, trusted=True) == {"path": dot, "name": "a.zarr", "bytes": 0, "format": "zarr"}
    with pytest.raises(k.HTTPError, match="Could not download atlas-v2: "):
        k.fetch_url(URL, format="zarr")  # a link's store: read in place, its redirects unchecked: refused
