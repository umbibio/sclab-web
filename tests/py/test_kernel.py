"""The comm protocol against a real CPython kernel."""

from __future__ import annotations

import json
import time

import numpy as np

from conftest import CommClient, run_code


def test_env_info(comm):
    r = comm.call("env.info")
    assert r["ok"] is True
    assert r["result"]["sclab"] and r["result"]["python"]
    assert r["result"]["pyodide"] is None


def test_hello(comm):
    r = comm.call("hello")
    assert r["ok"] is True
    h = r["result"]
    assert h["protocol"] == 1
    assert set(h) >= {"protocol", "sclab_web", "sclab", "python", "package_manager"}
    assert h["package_manager"]["kind"] in ("uv", "pip", "conda", "pixi", "none")


def test_hello_user_expression(kernel):
    _, kc = kernel
    msg_id = kc.execute("1", store_history=False, user_expressions={"h": "__import__('sclab_web.kernel').kernel.hello_json()"})
    while True:
        rep = kc.get_shell_msg(timeout=60)
        if rep["parent_header"].get("msg_id") == msg_id:
            break
    text = rep["content"]["user_expressions"]["h"]["data"]["text/plain"]
    assert json.loads(eval(text))["protocol"] == 1


def test_reply_shape_and_errors(comm):
    r = comm.call("no.such.method")
    assert r["ok"] is False and r["error"]["type"] == "NotImplementedError"
    r = comm.call("test.boom")
    assert r["ok"] is False and r["error"]["type"] == "KeyError" and "traceback" in r["error"]
    # a dataset call without a dataset: an error reply, not a dead comm
    r = comm.call("dataset.summary")
    assert r["ok"] is False
    assert comm.call("env.info")["ok"] is True


def test_unsupported(comm):
    for m in ("snapshot.read", "dataset.export_h5ad", "s3.list", "packages.offer"):
        r = comm.call(m)
        assert r["ok"] is False and r["error"]["type"] == "Unsupported", m


def test_packages_plan_and_refusals(comm):
    """packages.plan / packages.install over the comm (nothing is installed here: tests/py/test_pkginstall.py installs
    into throwaway venvs): the plan of a feature, PEP 508 checks before anything runs."""
    r = comm.call("packages.plan", {"feature": "scrublet"})
    assert r["ok"] is True, r
    p = r["result"]
    assert p["feature"] == "scrublet" and p["packages"] == ["scrublet"]
    assert p["kind"] in ("uv", "pip", "conda", "pixi", "none")
    assert "scrublet" in p["command"] and "argv" not in p
    assert set(p["target"]) == {"path", "how"}
    for bad in (["-r", "x"], ["--index-url=http://x"], ["a b"], ["x\n-e y"], ["/abs/path"], [""]):
        r = comm.call("packages.install", {"packages": bad})
        assert r["ok"] is False and r["error"]["type"] == "BadRequirement", bad
    r = comm.call("packages.plan", {"feature": "R"})
    assert r["ok"] is False and r["error"]["type"] == "BadRequirement"


def test_events(comm):
    rid = comm.request("test.chatter")
    r = comm.reply(rid)
    assert r["ok"] is True
    comm.drain(0.3)
    ev = [e for e in comm.events if e["id"] == rid]
    logs = [(e["event"]["stream"], e["event"]["text"]) for e in ev if e["event"]["type"] == "log"]
    assert ("stdout", "hello out\n") in logs
    assert ("stderr", "hello err\n") in logs
    assert ("stdout", "no newline") in logs  # flushed at the end of the request
    prog = [e["event"] for e in ev if e["event"]["type"] == "progress"]
    assert prog == [
        {"type": "progress", "label": "Working", "done": 1, "total": 2},
        {"type": "progress", "label": "Working", "done": 2, "total": 2},
    ]
    mem = [e for e in comm.events if e["event"]["type"] == "memory"]
    assert mem and mem[-1]["id"] is None
    assert 0 < mem[-1]["event"]["used"] < mem[-1]["event"]["limit"]
    # what the limit is: the cgroup's, or the host's memory (shared)
    assert mem[-1]["event"]["source"] in ("cgroup", "host")


def test_packages_list_is_the_kernel_environment(comm):
    """packages.list in a kernel: sclab's optional features that steps use, with the kernel's versions; nothing to
    download; the main packages as the core (no packages.offer in a kernel)."""
    r = comm.call("packages.list")
    assert r["ok"] is True, r
    res = r["result"]
    assert res["pyodide"] is None
    assert res["features"], "sclab's optional features are listed"
    for f in res["features"]:
        assert f["bytes"] == 0 and f["used_by"], f
        assert isinstance(f["installed"], bool)
        # the app installs it, except R's bridge (rpy2 / anndata2ri: their command to copy)
        assert f["installable"] is not any(p["name"] in ("rpy2", "anndata2ri") for p in f["packages"]), f
        assert all(p["name"] for p in f["packages"])
    core = {c["name"]: c["version"] for c in res["core"]}
    assert core["sclab"] and core["numpy"]


def test_buffers(comm):
    r = comm.call("test.arrays")
    assert r["ok"] is True and r["result"] == {"n": 4}
    assert r["buffers"] == [{"name": "x", "dtype": "<f4", "n": 4}, {"name": "c", "dtype": "|u1", "n": 3}]
    bufs = r["_buffers"]
    assert len(bufs) == 2
    assert np.frombuffer(bufs[0], dtype="<f4").tolist() == [0, 1, 2, 3]
    assert bytes(bufs[1]) == bytes([1, 2, 3])
    # taken: the next call carries none
    assert "buffers" not in comm.call("env.info")


def test_interrupt_cancels(kernel, comm):
    km, _ = kernel
    rid = comm.request("test.sleep", {"seconds": 60})
    time.sleep(1.0)
    t0 = time.time()
    km.interrupt_kernel()
    r = comm.reply(rid, timeout=20)
    assert time.time() - t0 < 10
    assert r["ok"] is False and r["error"]["type"] == "Cancelled"
    # the kernel is still alive and answers
    assert comm.call("env.info")["ok"] is True


def test_requests_run_in_order(comm):
    a = comm.request("test.sleep", {"seconds": 0.5})
    b = comm.request("env.info")
    comm.reply(b)
    assert a in comm.replies  # a finished first


def test_second_comm_refused_unless_takeover(kernel, comm):
    _, kc = kernel
    second = CommClient(kc, takeover=False)
    second.wait_event(lambda e: e["type"] == "refused")
    end = time.time() + 5
    while not second.closed and time.time() < end:
        second.pump(0.3)
    assert second.closed
    assert comm.call("env.info")["ok"] is True
    # takeover: the new comm works, the old one is closed
    third = CommClient(kc, takeover=True)
    assert third.call("env.info")["ok"] is True
    end = time.time() + 5
    while not comm.closed and time.time() < end:
        comm.pump(0.3)
    assert comm.closed


def test_open_dataset_synthetic(tmp_path, comm):
    """dataset.open / summary on a small synthetic h5ad, through the comm."""
    import anndata as ad
    import pandas as pd
    import scipy.sparse as sp

    rng = np.random.default_rng(0)
    X = sp.csr_matrix(rng.poisson(0.5, size=(60, 30)).astype(np.float32))
    a = ad.AnnData(X, obs=pd.DataFrame(index=[f"c{i}" for i in range(60)]), var=pd.DataFrame(index=[f"g{i}" for i in range(30)]))
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    r = comm.call("dataset.open", {"path": str(path), "name": "syn.h5ad"}, timeout=120)
    assert r["ok"] is True, r
    assert r["result"]["n_obs"] == 60 and r["result"]["n_vars"] == 30
    assert comm.call("dataset.summary")["ok"] is True
