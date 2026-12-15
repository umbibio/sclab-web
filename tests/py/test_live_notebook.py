"""A notebook on the app's kernel (sclab_web.live): adata / session / datasets / note read the app's RPC state, and a
notebook cell that changes a dataset adds the History row "Changed outside the app" (with what changed), tells the app
(an ``outside`` event) and turns into a comment line in the generated code; the app's own calls are never reported.
Synthetic data only."""

from __future__ import annotations

import ast
import time

import numpy as np
import pytest

from sclab_web import live

from conftest import CommClient, run_code


def _adata(n_obs=40, n_vars=20, seed=0):
    import anndata as ad
    import pandas as pd
    import scipy.sparse as sp

    rng = np.random.default_rng(seed)
    X = sp.csr_matrix(rng.poisson(1.0, size=(n_obs, n_vars)).astype(np.float32))
    obs = pd.DataFrame({"group": pd.Categorical(["a", "b"] * (n_obs // 2))}, index=[f"c{i}" for i in range(n_obs)])
    return ad.AnnData(X, obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(n_vars)]))


# ---------------------------------------------------------------- fingerprint and diff (no kernel)


def test_fingerprint_same_when_nothing_changed():
    a = _adata()
    assert live.fingerprint(a) == live.fingerprint(a)


def test_diff_names_what_changed():
    a = _adata()
    old = live.fingerprint(a)
    a.obs["cluster2"] = "x"
    a.obs["score"] = 1.0
    a.obsm["X_new"] = np.zeros((a.n_obs, 2))
    new = live.fingerprint(a)
    assert new != old
    assert live.diff(old, new) == "obs +2 columns (cluster2, score) · obsm +X_new · X unchanged"


def test_diff_x_replaced_and_changed_in_place():
    a = _adata()
    old = live.fingerprint(a)
    a.X = a.X.copy()  # same values, another object
    assert live.diff(old, live.fingerprint(a)).endswith("X changed")
    old = live.fingerprint(a)
    a.X.data[:3] += 5  # in place, within the sample
    assert live.diff(old, live.fingerprint(a)) == "X changed"


def test_diff_column_values_removed_keys_and_shape():
    a = _adata()
    a.layers["counts"] = a.X.copy()
    old = live.fingerprint(a)
    a.obs["group"] = a.obs["group"].cat.rename_categories(["A", "B"])
    del a.layers["counts"]
    a.uns["note"] = "hi"
    assert live.diff(old, live.fingerprint(a)) == "obs changed (group) · layers −counts · uns +note · X unchanged"
    b = a[:10].copy()
    assert live.diff(live.fingerprint(a), live.fingerprint(b)).startswith("shape 40 × 20 → 10 × 20 · ")


def test_diff_changed_keys_and_removed_columns():
    a = _adata()
    a.obs["a"] = 1.0
    a.obs["b"] = 2.0
    a.obsm["X_umap"] = np.zeros((a.n_obs, 2))
    old = live.fingerprint(a)
    del a.obs["a"], a.obs["b"]
    a.obsm["X_umap"] = np.ones((a.n_obs, 2))
    a.X = a.X.copy()
    assert live.diff(old, live.fingerprint(a)) == "obs −2 columns (a, b) · obsm changed (X_umap) · X changed"


def test_no_dataset_messages():
    from types import SimpleNamespace

    empty = SimpleNamespace(S=SimpleNamespace(active=None, session=None, datasets={}))
    with pytest.raises(RuntimeError, match="^No dataset is open in the app$"):
        live._slot(empty, None)
    with pytest.raises(LookupError, match="^No dataset named 'nope' in the app$"):
        live._slot(empty, "nope")


def test_code_lines():
    code = "x = 1\n\n# Changed outside the app: no code available for this step\n\n# Changed outside the app: no code available for this step\n"
    hist = [
        {"step": live.OUTSIDE, "params": {"changes": "X changed", "notebook": "p-live.ipynb"}, "status": "success"},
        {"step": live.OUTSIDE, "params": {"changes": "X changed"}, "status": "success"},
    ]
    out = live.code_lines(code, hist)
    assert "# Changed outside the app (p-live.ipynb) · not recorded" in out
    assert out.count("· not recorded") == 2 and "no code available" not in out


def test_not_attached(monkeypatch):
    import sys

    for n, m in list(sys.modules.items()):
        if m is not None and n.endswith(".kernel") and hasattr(m, "_REGISTERED"):
            monkeypatch.setattr(m, "_REGISTERED", [0.0])
    with pytest.raises(RuntimeError, match="This kernel isn't connected to the sclab app"):
        live.adata()


# ---------------------------------------------------------------- in a real kernel, through the comm


def _value(kc, expr: str):
    """A Python expression's value in the kernel (through user_expressions: a cell, as a notebook's)."""
    msg_id = kc.execute("pass", store_history=False, user_expressions={"v": expr})
    end = time.time() + 60
    while True:
        reply = kc.get_shell_msg(timeout=max(0.1, end - time.time()))
        if reply["parent_header"].get("msg_id") == msg_id:
            r = reply["content"]["user_expressions"]["v"]
            assert r["status"] == "ok", r
            return ast.literal_eval(r["data"]["text/plain"])


@pytest.fixture(scope="module")
def opened(kernel, tmp_path_factory):
    km, kc = kernel
    path = tmp_path_factory.mktemp("live") / "pbmc-12k.h5ad"
    _adata(60, 30).write_h5ad(path)
    c = CommClient(kc, takeover=True)
    c.drain(0.3)
    r = c.call("dataset.open", {"path": str(path), "name": "pbmc-12k"}, timeout=120)
    assert r["ok"], r
    assert run_code(kc, "MUT = '''\nfrom sclab_web import rpc\n@rpc.method('test.app_change')\ndef _m():\n    rpc.S.adata.obs['by_app'] = 1\n    return {}\n'''\nexec(MUT)")["status"] == "ok"
    yield c


def _history(comm):
    r = comm.call("dataset.summary")
    assert r["ok"], r
    return r["result"]["history"]


def test_live_reads_the_app_state(kernel, opened):
    km, kc = kernel
    ds = _value(kc, "__import__('sclab_web').live.datasets()")
    assert len(ds) == 1 and ds[0]["name"] == "pbmc-12k" and ds[0]["active"] is True and ds[0]["n_obs"] == 60
    assert _value(kc, "__import__('sclab_web.live').live.adata() is __import__('sclab_web.rpc').rpc.S.adata") is True
    assert _value(kc, "__import__('sclab_web.live').live.session() is __import__('sclab_web.rpc').rpc.S.session") is True
    assert _value(kc, f"__import__('sclab_web.live').live.adata({ds[0]['id']!r}).n_vars") == 30
    assert _value(kc, "__import__('sclab_web.live').live.adata('pbmc-12k').n_obs") == 60


def test_cell_change_is_recorded_and_reported(kernel, opened):
    km, kc = kernel
    comm = opened
    assert comm.call("live.notebook", {"name": "pbmc-12k-live.ipynb"})["ok"]
    n = len(_history(comm))
    code = "from sclab_web import live\nadata = live.adata()\nadata.obs['cluster2'] = 'x'\nadata.obs['score'] = 1.0\nimport numpy as np\nadata.obsm['X_new'] = np.zeros((adata.n_obs, 2))"
    assert run_code(kc, code)["status"] == "ok"
    ev = comm.wait_event(lambda e: e.get("type") == "outside")["event"]
    assert ev["changes"] == "obs +2 columns (cluster2, score) · obsm +X_new · X unchanged" and ev["name"] == "pbmc-12k"
    hist = _history(comm)
    assert len(hist) == n + 1
    e = hist[-1]
    assert e["step"] == "Changed outside the app" and e["status"] == "success"
    assert e["params"] == {"changes": ev["changes"], "notebook": "pbmc-12k-live.ipynb"}
    # the generated code: a comment line, not sclab's "no code available"
    code = comm.call("session.code")["result"]["code"]
    assert "# Changed outside the app (pbmc-12k-live.ipynb) · not recorded" in code
    # a cell that changes nothing adds nothing; neither does the app's check
    assert run_code(kc, "x = 1")["status"] == "ok"
    assert comm.call("live.check")["result"] == {"found": []}
    assert len(_history(comm)) == n + 1


def test_app_changes_are_not_reported(kernel, opened):
    km, kc = kernel
    comm = opened
    assert run_code(kc, "y = 2")["status"] == "ok"  # fingerprints taken
    n = len(_history(comm))
    comm.events.clear()
    assert comm.call("test.app_change")["ok"]  # the app's own change
    assert run_code(kc, "z = 3")["status"] == "ok"  # a cell after it: fingerprints taken again first
    assert comm.call("live.check")["result"] == {"found": []}
    comm.drain(0.3)
    assert not [e for e in comm.events if e["event"].get("type") == "outside"]
    assert len(_history(comm)) == n


def test_note(kernel, opened):
    km, kc = kernel
    comm = opened
    n = len(_history(comm))
    assert run_code(kc, "from sclab_web import live\nlive.adata().obs['hand'] = 0\nlive.note('scores by hand')")["status"] == "ok"
    hist = _history(comm)
    assert len(hist) == n + 1  # the note's row carries the change: no second row after the cell
    p = hist[-1]["params"]
    assert p["note"] == "scores by hand" and p["changes"] == "obs +1 column (hand) · X unchanged"


def test_roles_pending(kernel, opened, tmp_path):
    """A dataset waiting for its layer roles (view only, nothing to analyze yet): live.adata() says so."""
    km, kc = kernel
    comm = opened
    a = _adata(40, 20, seed=3)
    a.layers["lognorm"] = a.X.copy()
    path = tmp_path / "later.h5ad"
    a.write_h5ad(path)
    r = comm.call("dataset.open", {"path": str(path), "name": "later", "roles": {"X": "ignore", "lognorm": "lognorm"}, "analyze": None}, timeout=120)
    assert r["ok"] and r["result"]["roles_pending"] is True, r
    msg_id = kc.execute("from sclab_web import live\nlive.adata()", store_history=False)
    while True:
        reply = kc.get_shell_msg(timeout=60)
        if reply["parent_header"].get("msg_id") == msg_id:
            break
    assert reply["content"]["status"] == "error" and reply["content"]["evalue"] == "Set layer roles first"
    assert _value(kc, "[d['name'] for d in __import__('sclab_web.live').live.datasets()]") == ["pbmc-12k", "later"]
