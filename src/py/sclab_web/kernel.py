"""The kernel side of sclab-web: a Jupyter comm that carries the RPC (docs/contracts/kernel-backends.md).

``register()`` (run once in the kernel, e.g. by the app's silent bootstrap ``import sclab_web.kernel as k; k.register()``)
registers the comm target ``"sclab_web"``. The web app opens a comm to it and sends:

    request  {"id": 7, "method": "plot.coords", "params": {...}}
    reply    {"id": 7, "ok": true, "result": ...}  or  {"id": 7, "ok": false, "error": {type, message, traceback?}}
             (the body ``rpc.dispatch`` builds; ``"buffers": [{name, dtype, n}]`` is added when the call left arrays,
             which travel as the message's binary buffers, in that order: the ones ``rpc.take_buffers`` returns)
    event    {"id": 7 | null, "event": {"type": "progress", label, done, total}}
             {"id": 7, "event": {"type": "log", "stream": "stdout" | "stderr", "text": "...\\n"}}
             {"id": null, "event": {"type": "memory", "used": rss_bytes, "limit": bytes}}

Calls run on the kernel's shell thread (one at a time, in order); the kernel's interrupt raises KeyboardInterrupt in
the running call, which is answered with the ``Cancelled`` error. This module uses only relative imports, so the app
can also load a copy of its own sources under another package name.
"""

from __future__ import annotations

import contextlib
import json
import os
import sys
from typing import Any

from . import rpc
from ._version import NPM_VERSION, __version__
from .pkgmgr import detect_package_manager

TARGET = "sclab_web"
PROTOCOL = 1

# Methods the browser-only parts of the app use (files staged in the page, OPFS snapshots, S3, installs): refused here
UNSUPPORTED = frozenset(
    {
        "dataset.export_h5ad",
        "dataset.export_zarr",
        "dataset.stage",
        "result.xlsx_write",
        "packages.install",
        "table.upload",
    }
)
UNSUPPORTED_PREFIXES = ("snapshot.", "s3.")


def hello() -> dict:
    """What the app checks after bootstrapping: the protocol, the versions and the environment's package manager.
    ``sclab_web`` is the npm-form version (compare with the app's own); ``sclab_web_pep440`` is the package's."""
    import sclab

    return {
        "protocol": PROTOCOL,
        "sclab_web": NPM_VERSION,
        "sclab_web_pep440": __version__,
        "sclab": sclab.__version__,
        "python": sys.version.split()[0],
        "package_manager": detect_package_manager(sys.prefix, os.environ),
    }


def hello_json() -> str:
    """hello() as JSON text (for an execute_request's user_expressions)."""
    return json.dumps(hello())


rpc.method("hello")(hello)


# ---------------------------------------------------------------- memory


def _cgroup_limit() -> int | None:
    for path in ("/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"):
        try:
            with open(path) as f:
                text = f.read().strip()
        except OSError:
            continue
        if text.isdigit() and int(text) < 2**60:  # "max" or a huge number: no limit
            return int(text)
    return None


def _host_memory() -> int | None:
    try:
        import psutil

        return int(psutil.virtual_memory().total)
    except Exception:  # noqa: BLE001
        return None


def memory_info() -> dict | None:
    """The kernel process's resident memory against the cgroup limit, else the host's memory."""
    try:
        import psutil

        used = int(psutil.Process().memory_info().rss)
    except Exception:  # noqa: BLE001
        return None
    cgroup = _cgroup_limit()
    host = _host_memory()
    limit = cgroup or host
    if not limit:
        return None
    if host:
        limit = min(limit, host)
    # what the limit is: the cgroup's (a container, a batch job) or the host's memory, shared with other programs
    source = "cgroup" if cgroup and (not host or cgroup <= host) else "host"
    return {"type": "memory", "used": used, "limit": int(limit), "source": source}


# ---------------------------------------------------------------- the comm


class _LogWriter:
    """A text stream that sends each finished line as a log event of the running request."""

    def __init__(self, bridge: "_Bridge", stream: str):
        self.bridge, self.stream, self.buf = bridge, stream, ""

    def write(self, text: str) -> int:
        self.buf += text
        if "\n" in self.buf:
            head, _, tail = self.buf.rpartition("\n")
            self.bridge.event({"type": "log", "stream": self.stream, "text": head + "\n"})
            self.buf = tail
        return len(text)

    def flush(self) -> None:
        if self.buf:
            self.bridge.event({"type": "log", "stream": self.stream, "text": self.buf})
            self.buf = ""

    def isatty(self) -> bool:
        return False


class _Bridge:
    def __init__(self):
        self.comm = None  # the one active comm
        self.current: Any = None  # id of the running request

    # -- sending
    def send(self, comm, data: dict, buffers: list | None = None) -> None:
        try:
            comm.send(data, buffers=buffers) if buffers else comm.send(data)
        except Exception as e:  # noqa: BLE001 - not JSON-able (NaN), closed, ...
            if "ok" not in data:
                return
            err = {"type": type(e).__name__, "message": f"The reply could not be sent: {e}"}
            with contextlib.suppress(Exception):
                comm.send({"id": data.get("id"), "ok": False, "error": err})

    def event(self, event: dict, id: Any = ..., comm=None) -> None:
        comm = comm or self.comm
        if comm is not None:
            self.send(comm, {"id": self.current if id is ... else id, "event": event})

    def progress(self, label, done=None, total=None) -> None:
        ev: dict = {"type": "progress", "label": str(label)}
        if done is not None:
            ev["done"] = int(done)
        if total is not None:
            ev["total"] = int(total)
        self.event(ev)

    def memory(self, comm) -> None:
        info = memory_info()
        if info:
            self.event(info, id=None, comm=comm)

    # -- comm callbacks
    def on_open(self, comm, msg) -> None:
        data = (msg.get("content") or {}).get("data") or {}
        old = self.comm
        if old is not None and not data.get("takeover"):
            self.send(comm, {"id": None, "event": {"type": "refused", "message": "Another tab is using this kernel"}})
            with contextlib.suppress(Exception):
                comm.close()
            return
        if old is not None:
            self.comm = None
            with contextlib.suppress(Exception):
                old.close()
        self.comm = comm
        comm.on_msg(lambda m: self.on_msg(comm, m))
        comm.on_close(lambda m: self.on_close(comm))
        self.memory(comm)

    def on_close(self, comm) -> None:
        if self.comm is comm:
            self.comm = None

    def on_msg(self, comm, msg) -> None:
        data = (msg.get("content") or {}).get("data") or {}
        rid = data.get("id")
        self.current = rid
        out = None
        buffers: list = []
        try:
            name = data.get("method")
            if not isinstance(name, str):
                raise ValueError("A request needs a method")
            if name in UNSUPPORTED or name.startswith(UNSUPPORTED_PREFIXES):
                raise _Unsupported(f"{name} is not available with a kernel")
            params = data.get("params")
            with contextlib.redirect_stdout(_LogWriter(self, "stdout")) as so, contextlib.redirect_stderr(
                _LogWriter(self, "stderr")
            ) as se:
                try:
                    out = json.loads(rpc.dispatch_sync(name, json.dumps(params if params is not None else {})))
                finally:
                    so.flush()
                    se.flush()
            items = rpc.take_buffers()
            if out.get("ok") and items:
                out["buffers"], buffers = [], []
                for key, arr in items:
                    out["buffers"].append({"name": key, "dtype": arr.dtype.str, "n": int(arr.size)})
                    buffers.append(memoryview(arr).cast("B") if arr.flags.c_contiguous and arr.size else arr.tobytes())
        except KeyboardInterrupt:
            out = {"ok": False, "error": {"type": "Cancelled", "message": "Canceled"}}
        except _Unsupported as e:
            out = {"ok": False, "error": {"type": "Unsupported", "message": str(e)}}
        except Exception as e:  # noqa: BLE001
            out = {"ok": False, "error": {"type": type(e).__name__, "message": str(e) or type(e).__name__}}
        finally:
            self.current = None
        self.send(comm, {"id": rid, **out}, buffers or None)
        self.memory(comm)


class _Unsupported(Exception):
    pass


_bridge = _Bridge()


def register() -> None:
    """Register the comm target in this kernel (safe to call again)."""
    from comm import get_comm_manager

    rpc.set_progress(_bridge.progress)
    rpc.S.environment = "kernel"  # packages: the kernel's own environment, read-only
    # re-registering replaces the target, so a second copy of the sources (a newer app) takes over
    get_comm_manager().register_target(TARGET, _bridge.on_open)
