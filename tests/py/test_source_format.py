"""The generated script reads a Zarr store whose name lacks .zarr (sclab dev104's ``source_format``): a dataset opened
as Zarr builds its Session with ``source_format="zarr"``, so session.code's load line carries ``format="zarr"`` when the
name doesn't say it (a .zarr name or an h5ad: none). The format stays with the source through every path that builds
the Session again: start over, a restore point, a dataset's browser copy (snapshot.read with its own source), the move
to the other backend (dataset.origin → dataset.open's origin), Duplicate (kernel), a History replay; a merge has no
source. The script's load line runs against the store. Synthetic stores in tmp_path."""

from __future__ import annotations

import ast
import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import rpc

N, G = 200, 30


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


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


def _store(tmp_path, name):
    from sclab.io import write_web_zarr

    path = str(tmp_path / name)
    write_web_zarr(_adata(), path)
    return path


@pytest.fixture
def store(tmp_path):
    """A web Zarr store in a folder named without .zarr."""
    return _store(tmp_path, "atlas-v2")


def _code() -> str:
    return call("session.code")["code"]


def _load_call(code: str) -> ast.Call:
    """The script's load line (``adata = sclab.io.read_adata(...)``, maybe wrapped over lines) as parsed."""
    for node in ast.parse(code).body:
        if isinstance(node, ast.Assign) and isinstance(node.value, ast.Call) and ast.unparse(node.value.func) == "sclab.io.read_adata":
            return node.value
    raise AssertionError(f"no load line in:\n{code}")


def _load_args(code: str) -> tuple[list, dict]:
    c = _load_call(code)
    return [ast.literal_eval(a) for a in c.args], {k.arg: ast.literal_eval(k.value) for k in c.keywords}


def _zarr_kw(code: str) -> str | None:
    return _load_args(code)[1].get("format")


def _run_load_line(code: str, cwd, monkeypatch):
    """Run the generated script's load line where the store is (its source is the store's name)."""
    import sclab

    tree = ast.Module(body=[ast.Assign(targets=[ast.Name("adata", ast.Store())], value=_load_call(code))], type_ignores=[])
    ns = {"sclab": sclab}
    monkeypatch.chdir(cwd)
    exec(compile(ast.fix_missing_locations(tree), "<load line>", "exec"), ns)
    return ns["adata"]


def test_view_and_open_carry_the_format(store, tmp_path, monkeypatch):
    call("dataset.view", path=store, name="atlas-v2", format="zarr")
    code = _code()
    assert _load_args(code) == (["atlas-v2"], {"format": "zarr"})
    a = _run_load_line(code, tmp_path, monkeypatch)
    assert a.shape == (N, G)

    call("dataset.open", path=store, name="atlas-v2", format="zarr")
    assert _load_args(_code()) == (["atlas-v2"], {"format": "zarr"})
    # the script's load line reads the store; without format= it would not (no suffix: not a Zarr to read_adata)
    assert _run_load_line(_code(), tmp_path, monkeypatch).shape == (N, G)
    with pytest.raises(Exception):
        _run_load_line(_code().replace(', format="zarr"', ""), tmp_path, monkeypatch)


def test_view_without_being_told(store):
    call("dataset.view", path=store, name="atlas-v2")  # dataset.view reads Zarr stores only
    assert _zarr_kw(_code()) == "zarr"


def test_dot_zarr_name_gets_no_format(tmp_path, monkeypatch):
    path = _store(tmp_path, "atlas.zarr")
    call("dataset.view", path=path, name="atlas.zarr")
    code = _code()
    assert _load_args(code) == (["atlas.zarr"], {}) and "format=" not in code
    assert _run_load_line(code, tmp_path, monkeypatch).shape == (N, G)
    call("dataset.open", path=path, name="atlas.zarr")
    assert "format=" not in _code()


def test_h5ad_gets_no_format(tmp_path):
    p = tmp_path / "syn.h5ad"
    _adata().write_h5ad(p)
    call("dataset.open", path=str(p), name="syn.h5ad")
    assert _load_args(_code()) == (["syn.h5ad"], {})
    assert call("dataset.origin")["source_format"] is None


def test_start_over_restore_point_and_replay_keep_it(store, tmp_path):
    call("dataset.view", path=store, name="atlas-v2", format="zarr")
    call("dataset.load")
    call("step.run", step="qc", params={})
    assert _zarr_kw(_code()) == "zarr"
    entries = rpc.summary()["history"]

    snap = str(tmp_path / "rp.h5ad")
    call("snapshot.write", path=snap)
    call("snapshot.read", path=snap)  # a restore point keeps the name, source and format
    assert _load_args(_code()) == (["atlas-v2"], {"format": "zarr"})

    call("dataset.start_over", path=store, keep=["grp"], format="zarr")
    assert _load_args(_code()) == (["atlas-v2"], {"format": "zarr"})

    # a reopen of the source and a replay of its History
    call("dataset.open", path=store, name="atlas-v2", format="zarr", replace=True)
    call("session.replay", entries=entries)
    code = _code()
    assert _load_args(code) == (["atlas-v2"], {"format": "zarr"}) and "qc" in code.lower()


def test_browser_copy_gets_its_own(store, tmp_path):
    p = tmp_path / "other.h5ad"
    _adata().write_h5ad(p)
    call("dataset.open", path=str(p), name="other.h5ad")
    snap = str(tmp_path / "copy.h5ad")
    call("snapshot.write", path=snap)
    # a dataset's browser copy: its own source and format
    call("snapshot.read", path=snap, name="atlas-v2", source="atlas-v2", source_format="zarr", max_barcodes=None)
    assert _load_args(_code()) == (["atlas-v2"], {"format": "zarr"})
    # a source sent without a format: none (it is the source's, not the open dataset's)
    call("snapshot.read", path=snap, name="x", source="x.h5ad", max_barcodes=None)
    assert _load_args(_code()) == (["x.h5ad"], {})


def test_moved_to_the_other_backend(store, tmp_path):
    call("dataset.view", path=store, name="atlas-v2", format="zarr")
    call("dataset.load")
    origin = call("dataset.origin")
    assert origin == {"name": "atlas-v2", "source": "atlas-v2", "max_barcodes": None, "source_format": "zarr"}
    tmp = str(tmp_path / "moved.h5ad")
    call("snapshot.write", path=tmp)
    call("dataset.close")
    o = {k: origin[k] for k in ("source", "max_barcodes", "source_format")}
    call("dataset.open", path=tmp, name="atlas-v2", origin=o)
    assert _load_args(_code()) == (["atlas-v2"], {"format": "zarr"})
    assert call("dataset.origin")["source_format"] == "zarr"


def test_kernel_save_temp_carries_it(store, monkeypatch, tmp_path):
    from sclab_web import kernel as k

    monkeypatch.setattr(k, "_new_temp", lambda suffix: ("t.h5ad", str(tmp_path / "t.h5ad")))
    call("dataset.view", path=store, name="atlas-v2", format="zarr")
    out = k.save_temp()
    assert (out["source"], out["source_format"]) == ("atlas-v2", "zarr")


def test_duplicate_and_merge(store, tmp_path):
    env = rpc.S.environment
    rpc.S.environment = "kernel"
    try:
        call("dataset.view", path=store, name="atlas-v2", format="zarr")
        call("dataset.load")
        first = rpc.S.active
        dup = call("dataset.duplicate", name="copy")
        call("dataset.activate", id=dup["id"])
        assert _load_args(_code()) == (["atlas-v2"], {"format": "zarr"})
        call("dataset.activate", id=first)
        call("merge.add_input", key="a", path=store, format="zarr")
        call("merge.add_input", key="b", path=store, format="zarr")
        call("merge.create", inputs=[{"key": "a", "value": "A"}, {"key": "b", "value": "B"}], label="batch", name="merged")
        assert "format=" not in _code()  # a merge has no source
        assert call("dataset.origin")["source_format"] is None
    finally:
        call("dataset.unload", ids=list(rpc.S.datasets))
        rpc.S.environment = env
