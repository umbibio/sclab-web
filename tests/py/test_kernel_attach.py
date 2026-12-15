"""Running kernels on the kernel side: comm ownership (first wins, take over closes the old comm with a reason),
release before a shutdown from another tab, the status a silent execute reads (datasets, unsaved, owner, culling)."""

from __future__ import annotations

import json
import time

import numpy as np
import pytest

from conftest import CommClient


def _expr(kc, expr: str) -> dict:
    """A silent execute with one user expression (what another tab's probe sends); its JSON."""
    msg_id = kc.execute("", silent=True, store_history=False, user_expressions={"s": expr})
    while True:
        rep = kc.get_shell_msg(timeout=60)
        if rep["parent_header"].get("msg_id") == msg_id:
            break
    r = rep["content"]["user_expressions"]["s"]
    assert r["status"] == "ok", r
    return json.loads(r["data"]["text/plain"])


STATUS = "__import__('sclab_web.kernel').kernel.status_json()"
RELEASE = "__import__('sclab_web.kernel').kernel.release_json('shutdown')"


def _closed_with(kc, client: CommClient, timeout=10.0) -> dict | None:
    """Pump until `client`'s comm_close arrives; its data."""
    end = time.time() + timeout
    while time.time() < end:
        try:
            msg = kc.get_iopub_msg(timeout=0.3)
        except Exception:  # noqa: BLE001
            continue
        if msg["header"]["msg_type"] == "comm_close" and msg["content"].get("comm_id") == client.comm_id:
            CommClient.closed_ids.add(client.comm_id)
            return msg["content"].get("data") or {}
    return None


def _write(tmp_path, n=40, g=20):
    import anndata as ad
    import pandas as pd
    import scipy.sparse as sp

    rng = np.random.default_rng(1)
    X = sp.csr_matrix(rng.poisson(0.5, size=(n, g)).astype(np.float32))
    a = ad.AnnData(X, obs=pd.DataFrame(index=[f"c{i}" for i in range(n)]), var=pd.DataFrame(index=[f"g{i}" for i in range(g)]))
    p = tmp_path / f"syn{n}.h5ad"
    a.write_h5ad(p)
    return p


def test_status_empty_and_owner(kernel, comm):
    _, kc = kernel
    comm.call("dataset.close")
    s = _expr(kc, STATUS)
    assert s["protocol"] == 1 and s["owner"] is True
    assert isinstance(s["datasets"], list)
    assert "cull" in s


def test_take_over_closes_old_with_reason(kernel, comm):
    _, kc = kernel
    comm.drain(0.2)
    other = CommClient(kc, takeover=True)
    data = _closed_with(kc, comm)
    assert data == {"reason": "moved", "message": "This kernel moved to another tab"}
    assert other.call("env.info")["ok"] is True
    # the comm the other tab took is the owner now; a plain open is refused
    third = CommClient(kc, takeover=False)
    third.wait_event(lambda e: e["type"] == "refused")


def test_first_open_wins(kernel):
    """Two tabs open at once on a free kernel: the first comm_open wins, the second is refused."""
    _, kc = kernel
    owner = CommClient(kc, takeover=True)
    assert owner.call("env.info")["ok"] is True
    assert _expr(kc, RELEASE)["released"] is True  # free now
    assert _expr(kc, STATUS)["owner"] is False
    a = CommClient(kc, takeover=False)
    b = CommClient(kc, takeover=False)
    b.wait_event(lambda e: e["type"] == "refused")
    assert a.call("env.info")["ok"] is True
    assert not any(e["event"]["type"] == "refused" for e in a.events)


def test_release_before_shutdown(kernel):
    _, kc = kernel
    owner = CommClient(kc, takeover=True)
    assert owner.call("env.info")["ok"] is True
    assert _expr(kc, RELEASE) == {"released": True}
    assert _closed_with(kc, owner) == {"reason": "shutdown", "message": "Kernel shut down from another tab"}
    assert _expr(kc, RELEASE) == {"released": False}
    s = _expr(kc, STATUS)
    assert s["owner"] is False


def test_datasets_unsaved_and_live(tmp_path, kernel):
    _, kc = kernel
    c = CommClient(kc, takeover=True)
    c.call("dataset.close")
    p1 = _write(tmp_path, 40, 20)
    p2 = _write(tmp_path, 30, 20)
    r1 = c.call("dataset.open", {"path": str(p1), "name": "one.h5ad"}, timeout=120)
    assert r1["ok"], r1
    r2 = c.call("dataset.open", {"path": str(p2), "name": "two.h5ad"}, timeout=120)
    assert r2["ok"], r2
    s = _expr(kc, STATUS)
    by = {d["name"]: d for d in s["datasets"]}
    assert by["one.h5ad"]["n_obs"] == 40 and by["one.h5ad"]["n_vars"] == 20
    assert by["two.h5ad"]["unsaved"] is False and by["two.h5ad"]["base_hist"] == by["two.h5ad"]["done"]
    assert s["active"] == r2["result"]["live_id"]
    # a step: unsaved until marked saved
    sel = c.call("selection.store", {"indices": list(range(0, 30, 2))})["result"]["id"]
    run = c.call("step.run", {"step": "filter_rows", "params": {"mask": sel, "n": 15}}, timeout=300)
    assert run["ok"], run
    two = {d["name"]: d for d in _expr(kc, STATUS)["datasets"]}["two.h5ad"]
    assert two["unsaved"] is True and two["n_obs"] == 15
    assert c.call("dataset.mark_saved")["ok"]
    two = {d["name"]: d for d in _expr(kc, STATUS)["datasets"]}["two.h5ad"]
    assert two["unsaved"] is False and two["saved_hist"] == two["done"]
    # dataset.live carries the shape and the saved state (the app adopts them)
    live = c.call("dataset.live")["result"]
    assert {"n_obs", "n_vars", "unsaved", "base_hist", "saved_hist", "done"} <= set(live["datasets"][0])
    c.call("dataset.unload", {"ids": [d["id"] for d in live["datasets"]]})
    assert _expr(kc, STATUS)["datasets"] == []


def test_cull_env(monkeypatch):
    from sclab_web import kernel as k
    from sclab_web.server import cull_env

    class KM:
        cull_idle_timeout = 7200
        cull_interval = 300

    env: dict = {}
    assert cull_env(KM(), env) == {"idle": 7200, "interval": 300}
    assert env == {"SCLAB_WEB_CULL_IDLE": "7200", "SCLAB_WEB_CULL_INTERVAL": "300"}
    KM.cull_idle_timeout = 0
    assert cull_env(KM(), env) is None and env == {}
    monkeypatch.setenv("SCLAB_WEB_CULL_IDLE", "60")
    monkeypatch.setenv("SCLAB_WEB_CULL_INTERVAL", "30")
    assert k.cull() == {"idle": 60, "interval": 30}
    monkeypatch.delenv("SCLAB_WEB_CULL_IDLE")
    assert k.cull() is None


@pytest.fixture(autouse=True)
def _settle(kernel):
    yield
    _, kc = kernel
    while True:
        try:
            kc.get_iopub_msg(timeout=0.2)
        except Exception:  # noqa: BLE001
            break
