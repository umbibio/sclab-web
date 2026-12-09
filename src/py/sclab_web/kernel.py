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


# ---------------------------------------------------------------- server files, temp files (kernel only)
# Paths from the app are Jupyter contents paths ("data/pbmc.h5ad"): relative to the server's root_dir, which is the
# kernel's working directory (the app starts its kernel with path "", so Jupyter runs it there). Switching backend with
# a dataset open moves it as a temporary .h5ad in TEMP_DIR under that root (not hidden: Jupyter's contents API refuses
# hidden paths): the kernel writes it there for the browser to download through the comm (dataset.save_temp, then
# dataset.read_file in pieces), or the browser uploads it there for the kernel to open. Every temp file this kernel wrote or opened is deleted by dataset.drop_temp and, at the
# latest, when the kernel shuts down.

TEMP_DIR = "sclab-web-tmp"
_ROOT: list = [None]  # the root the contents paths are relative to (register() takes the kernel's working directory)
_TEMP: set = set()  # absolute paths of the temp files to delete at shutdown


def _root() -> str:
    return _ROOT[0] or os.getcwd()


def _temp_abs(path: str) -> str:
    """The absolute path of contents path ``path``, which must be a file directly in TEMP_DIR."""
    base = os.path.realpath(os.path.join(_root(), TEMP_DIR))
    p = os.path.realpath(os.path.join(_root(), str(path)))
    if os.path.dirname(p) != base:
        raise ValueError(f"Not a temp file: {path}")
    return p


def _new_temp(suffix: str) -> tuple[str, str]:
    """A new temp file's (contents path, absolute path); the folder is made if needed."""
    import uuid

    rel = f"{TEMP_DIR}/{uuid.uuid4().hex}{suffix}"
    os.makedirs(os.path.join(_root(), TEMP_DIR), exist_ok=True)
    p = os.path.join(_root(), rel)
    _TEMP.add(os.path.realpath(p))
    return rel, p


def _cleanup() -> None:
    for p in list(_TEMP):
        with contextlib.suppress(OSError):
            os.remove(p)
        _TEMP.discard(p)
    with contextlib.suppress(OSError):
        os.rmdir(os.path.join(_root(), TEMP_DIR))  # only when empty: other kernels' files stay


@rpc.method("dataset.save_temp")
def save_temp():
    """Write the open dataset (every result, History and stored selections: all in the AnnData) to a temp .h5ad for
    the other backend, gzip-compressed as the browser's export. A Zarr opened in view only is loaded first.
    ``{path, bytes, name, source, max_barcodes, seconds}``: the contents path the browser downloads (dataset.read_file),
    and the dataset's origin for the other side's dataset.open."""
    import time

    S = rpc.S
    if rpc._lazy_store() is not None:
        rpc.dataset_load()
    rpc._need_loaded()
    t0 = time.perf_counter()
    rel, p = _new_temp(".h5ad")
    try:
        S.adata.write_h5ad(p, compression="gzip")
    except BaseException:
        with contextlib.suppress(OSError):
            os.remove(p)
        raise
    return {"path": rel, "bytes": os.path.getsize(p), "name": S.name, "source": S.source, "max_barcodes": S.max_barcodes,
            "seconds": round(time.perf_counter() - t0, 2)}


@rpc.method("dataset.drop_temp")
def drop_temp(path: str):
    """Delete a temp file (``path``: its contents path) once the other side has it. ``{deleted}``."""
    p = _temp_abs(path)
    _TEMP.discard(p)
    try:
        os.remove(p)
    except FileNotFoundError:
        return {"deleted": False}
    return {"deleted": True}


READ_MAX = 64 * 2**20  # the most one dataset.read_file answers


@rpc.method("dataset.read_file")
def read_file(path: str, offset: int = 0, length: int = 8 * 2**20):
    """Up to ``length`` bytes (at most READ_MAX) of a file under the server root (``path``: its contents path) from
    ``offset``, for the browser: the backend switch's download of a temp .h5ad or a server source. The bytes travel as
    the reply's binary buffer ``data`` (uint8); ``{size, offset, n}``: the file's size, where they start, how many.
    Through the comm, not Jupyter's /files/: a cross-origin page can only reach that with the token in its URL."""
    import numpy as np

    root = os.path.abspath(_root())
    p = os.path.abspath(os.path.join(root, str(path)))
    if "://" in str(path) or os.path.isabs(str(path)) or os.path.commonpath([root, p]) != root:
        raise ValueError(f"Not a file on the server: {path}")
    if not os.path.isfile(p):
        raise FileNotFoundError(f"No such file on the server: {path}")
    offset, length = max(0, int(offset)), max(0, min(int(length), READ_MAX))
    with open(p, "rb") as f:
        size = os.fstat(f.fileno()).st_size
        f.seek(offset)
        chunk = f.read(length)
    if chunk:
        rpc._BUFFERS["data"] = np.frombuffer(chunk, dtype=np.uint8)
    return {"size": int(size), "offset": offset, "n": len(chunk)}


@rpc.method("dataset.server_file")
def server_file(path: str):
    """A file or folder on the server (``path``: its contents path) as a staged file: ``{path, name, bytes}``,
    nothing copied. FileNotFoundError when it isn't there."""
    p = _server_path(path)
    if not os.path.exists(p):
        raise FileNotFoundError(f"No such file on the server: {path}")
    size = os.path.getsize(p) if os.path.isfile(p) else 0
    return {"path": str(path), "name": os.path.basename(str(path).rstrip("/")), "bytes": int(size)}


def _url_name(url: str) -> str:
    from urllib.parse import unquote, urlsplit

    return unquote(urlsplit(url).path.rstrip("/").rsplit("/", 1)[-1]) or "dataset"


@rpc.method("dataset.fetch_url")
def fetch_url(url: str, name: str | None = None):
    """Download a URL's file to a temp file on the kernel machine (progress "Downloading" in bytes): the staged file
    dataset.open reads. A .zarr URL is not downloaded: sclab reads it in place (dataset.view). Cancel
    (KeyboardInterrupt) deletes the partial file."""
    from urllib.request import Request, urlopen

    name = name or _url_name(url)
    if name.lower().endswith(".zarr") or url.rstrip("/").lower().endswith(".zarr"):
        return {"path": url, "name": name, "bytes": 0}
    suffix = os.path.splitext(name)[1] or ".h5ad"
    rel, p = _new_temp(suffix)
    done = 0
    try:
        with urlopen(Request(url, headers={"User-Agent": "sclab-web"}), timeout=60) as r, open(p, "wb") as f:
            total = int(r.headers.get("Content-Length") or 0) or None
            prog = rpc.S.progress
            while True:
                chunk = r.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)
                done += len(chunk)
                if prog is not None:
                    prog("Downloading", done, total)
    except BaseException:
        _TEMP.discard(os.path.realpath(p))
        with contextlib.suppress(OSError):
            os.remove(p)
        raise
    return {"path": rel, "name": name, "bytes": done}


@rpc.method("source.probe")
def source_probe(url: str, timeout: float = 4.0):
    """Can the kernel read ``url``? A HEAD request (a GET of the first byte where HEAD is refused), at most
    ``timeout`` seconds. ``{ok, status, bytes, reason}``; never raises for a network error."""
    from urllib.error import HTTPError, URLError
    from urllib.request import Request, urlopen

    probe = url.rstrip("/") + "/zarr.json" if url.rstrip("/").lower().endswith(".zarr") else url
    attempts = [Request(probe, method="HEAD"), Request(probe, headers={"Range": "bytes=0-0"})]
    reason = ""
    for i, req in enumerate(attempts):
        req.add_header("User-Agent", "sclab-web")
        try:
            with urlopen(req, timeout=float(timeout)) as r:
                rng = r.headers.get("Content-Range") or ""
                n = int(rng.rsplit("/", 1)[-1]) if "/" in rng and rng.rsplit("/", 1)[-1].isdigit() else int(r.headers.get("Content-Length") or 0)
                return {"ok": True, "status": int(r.status), "bytes": n or None, "reason": ""}
        except HTTPError as e:
            if i == 0 and e.code in (403, 405, 501):
                continue  # HEAD refused: try a ranged GET
            return {"ok": False, "status": int(e.code), "bytes": None, "reason": f"HTTP {e.code}"}
        except (URLError, OSError, ValueError) as e:
            reason = str(getattr(e, "reason", "") or e) or type(e).__name__
            break
    return {"ok": False, "status": None, "bytes": None, "reason": reason}


def _server_path(path: str) -> str:
    """A contents path ("data/pbmc.h5ad") as a path on this machine: relative to the root. An absolute path and a URL
    stay as they are."""
    p = str(path)
    if "://" in p or os.path.isabs(p):
        return p
    return os.path.join(_root(), p)


def _rooted(fn, track: bool = False):
    """A handler whose ``path`` is a contents path (dataset.inspect, dataset.open, dataset.view). ``track``: an uploaded
    temp file it opens stays in the shutdown list until dataset.drop_temp."""

    def handler(path: str, *a, **kw):
        if track:
            with contextlib.suppress(ValueError):
                _TEMP.add(_temp_abs(path))
        return fn(_server_path(path), *a, **kw)

    handler.__doc__ = fn.__doc__
    return handler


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


_atexit_set: list = []


def register(root: str | None = None) -> None:
    """Register the comm target in this kernel (safe to call again). ``root``: the folder contents paths are relative
    to (default: the kernel's working directory, the server's root_dir)."""
    import atexit

    from comm import get_comm_manager

    _ROOT[0] = root or _ROOT[0] or os.getcwd()
    rpc.HANDLERS["dataset.open"] = _rooted(rpc.dataset_open, track=True)
    rpc.HANDLERS["dataset.view"] = _rooted(rpc.dataset_view)
    rpc.HANDLERS["dataset.inspect"] = _rooted(rpc.dataset_inspect)
    if not _atexit_set:
        atexit.register(_cleanup)
        _atexit_set.append(True)
    rpc.set_progress(_bridge.progress)
    rpc.S.environment = "kernel"  # packages: the kernel's own environment, read-only
    # re-registering replaces the target, so a second copy of the sources (a newer app) takes over
    get_comm_manager().register_target(TARGET, _bridge.on_open)
