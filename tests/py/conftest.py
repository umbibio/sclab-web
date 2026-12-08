"""Fixtures: a real Jupyter kernel (jupyter_client) with sclab_web.kernel registered, and a comm client for it."""

from __future__ import annotations

import queue
import time
import uuid

import pytest
from jupyter_client.manager import KernelManager


class CommClient:
    """Speaks the sclab_web comm protocol over a kernel client's channels (what the web app does over the websocket)."""

    closed_ids: set = set()

    @property
    def closed(self) -> bool:
        return self.comm_id in CommClient.closed_ids

    def __init__(self, kc, takeover: bool = False):
        self.kc = kc
        self.comm_id = uuid.uuid4().hex
        self.events: list[dict] = []
        self.replies: dict = {}
        self.pending: list[dict] = []  # every comm message received, in order
        self._open(takeover)

    def _send(self, msg_type: str, content: dict, buffers=None):
        msg = self.kc.session.msg(msg_type, content)
        self.kc.shell_channel.send(msg)

    def _open(self, takeover: bool):
        data = {"takeover": True} if takeover else {}
        self._send("comm_open", {"comm_id": self.comm_id, "target_name": "sclab_web", "data": data})

    def request(self, method: str, params: dict | None = None, id=None) -> int:
        id = id if id is not None else len(self.replies) + len(self.pending) + 1000
        self._send("comm_msg", {"comm_id": self.comm_id, "data": {"id": id, "method": method, "params": params or {}}})
        return id

    def pump(self, timeout: float = 1.0) -> bool:
        """Read one iopub message of this comm; True if one was handled."""
        try:
            msg = self.kc.get_iopub_msg(timeout=timeout)
        except queue.Empty:
            return False
        t, content = msg["header"]["msg_type"], msg["content"]
        if t == "comm_close":
            CommClient.closed_ids.add(content.get("comm_id"))  # shared: another client's pump may read it
        if t == "comm_msg" and content.get("comm_id") == self.comm_id:
            data = dict(content["data"])
            data["_buffers"] = msg.get("buffers", [])
            self.pending.append(data)
            if "event" in data:
                self.events.append(data)
            else:
                self.replies[data["id"]] = data
        return True

    def reply(self, id, timeout: float = 60.0) -> dict:
        end = time.time() + timeout
        while id not in self.replies:
            if time.time() > end:
                raise TimeoutError(f"no reply to {id}; got {self.pending}")
            self.pump(0.5)
        return self.replies[id]

    def call(self, method: str, params: dict | None = None, timeout: float = 60.0) -> dict:
        return self.reply(self.request(method, params), timeout)

    def wait_event(self, pred, timeout: float = 10.0) -> dict:
        end = time.time() + timeout
        while True:
            for e in self.events:
                if pred(e["event"]):
                    return e
            if time.time() > end:
                raise TimeoutError(f"no matching event; got {self.events}")
            self.pump(0.5)

    def drain(self, quiet: float = 0.5):
        while self.pump(quiet):
            pass


def run_code(kc, code: str, timeout: float = 120.0) -> dict:
    """execute_request, wait for the execute_reply."""
    msg_id = kc.execute(code, store_history=False)
    end = time.time() + timeout
    while True:
        reply = kc.get_shell_msg(timeout=max(0.1, end - time.time()))
        if reply["parent_header"].get("msg_id") == msg_id:
            return reply["content"]


TEST_METHODS = '''
import time
from sclab_web import rpc

@rpc.method("test.sleep")
def _sleep(seconds=30):
    time.sleep(seconds)
    return {"slept": seconds}

@rpc.method("test.chatter")
def _chatter():
    print("hello out")
    import sys
    print("hello err", file=sys.stderr)
    rpc.S.progress("Working", 1, 2)
    rpc.S.progress("Working", 2, 2)
    print("no newline", end="")
    return {"done": True}

@rpc.method("test.arrays")
def _arrays():
    import numpy as np
    rpc._BUFFERS["x"] = np.arange(4, dtype=np.float32)
    rpc._BUFFERS["c"] = np.array([1, 2, 3], dtype=np.uint8)
    return {"n": 4}

@rpc.method("test.boom")
def _boom():
    raise KeyError("nope")
'''


@pytest.fixture(scope="module")
def kernel():
    km = KernelManager(kernel_name="python3")
    km.start_kernel()
    kc = km.client()
    kc.start_channels()
    kc.wait_for_ready(timeout=120)
    content = run_code(kc, "import sclab_web.kernel as k; k.register()\n" + TEST_METHODS)
    assert content["status"] == "ok", content
    yield km, kc
    kc.stop_channels()
    km.shutdown_kernel(now=True)


@pytest.fixture()
def comm(kernel):
    km, kc = kernel
    c = CommClient(kc, takeover=True)
    c.drain(0.3)
    yield c
    c.drain(0.1)
