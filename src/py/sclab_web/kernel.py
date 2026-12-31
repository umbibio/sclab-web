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
import ipaddress
import json
import os
import re
import socket
import sys
import time
from typing import Any

from . import files, genomes, live, rpc, serverfiles, slash_keys, warm
from ._version import NPM_VERSION, __version__
from .pkgmgr import detect_package_manager

TARGET = "sclab_web"
PROTOCOL = 1

# Methods the browser-only parts of the app use (files staged in the page, OPFS snapshots, S3): refused here. Package
# installs run the environment's own manager (pkginstall, registered by register()).
UNSUPPORTED = frozenset(
    {
        "dataset.export_h5ad",
        "dataset.export_zarr",
        "dataset.stage",
        # the browser host's: in a kernel it would replace the features packages.install may install (pkginstall)
        "packages.offer",
        "result.xlsx_write",
    }
)
UNSUPPORTED_PREFIXES = ("snapshot.", "s3.")
# ... except the kernel's half of S3: transfers through URLs the browser presigned (the credentials stay in the browser)
KERNEL_S3 = frozenset({"s3.put_object", "s3.put_parts"})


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
        "root": os.path.abspath(_root()),
        "home": os.path.expanduser("~"),
        "cull": cull(),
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


def _remove(p: str) -> bool:
    """Delete a temp file or folder, and a download's partial file next to it; False if nothing was there."""
    import shutil

    gone = False
    for q in (p, p + ".part"):
        if os.path.isdir(q) and not os.path.islink(q):
            shutil.rmtree(q, ignore_errors=True)
            gone = True
        elif os.path.lexists(q):
            with contextlib.suppress(OSError):
                os.remove(q)
                gone = True
    return gone


def _cleanup() -> None:
    for p in list(_TEMP):
        _remove(p)
        _TEMP.discard(p)
    with contextlib.suppress(OSError):
        os.rmdir(os.path.join(_root(), TEMP_DIR))  # only when empty: other kernels' files stay


@rpc.method("dataset.save_temp")
def save_temp():
    """Write the open dataset (every result, History and stored selections: all in the AnnData) to a temp .h5ad for
    the other backend, gzip-compressed as the browser's export. A Zarr opened in view only is loaded first.
    ``{path, bytes, name, source, max_barcodes, source_format, seconds}``: the contents path the browser downloads (dataset.read_file),
    and the dataset's origin for the other side's dataset.open."""
    import time

    S = rpc.S
    if rpc._lazy_store() is not None:
        rpc.dataset_load()
    rpc._need_loaded()
    t0 = time.perf_counter()
    rel, p = _new_temp(".h5ad")
    try:
        slash_keys.writable(S.adata).write_h5ad(p, compression="gzip")
    except BaseException:
        with contextlib.suppress(OSError):
            os.remove(p)
        raise
    return {"path": rel, "bytes": os.path.getsize(p), "name": S.name, "source": S.source, "max_barcodes": S.max_barcodes,
            "source_format": S.source_format, "seconds": round(time.perf_counter() - t0, 2)}


@rpc.method("dataset.drop_temp")
def drop_temp(path: str):
    """Delete a temp file or folder (``path``: its contents path) once the other side has it, with a download's partial
    file. ``{deleted}``."""
    p = _temp_abs(path)
    _TEMP.discard(p)
    return {"deleted": _remove(p)}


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


# ---------------------------------------------------------------- saving to the server's files (kernel only)
# The Export dialog's "Server files" destination: the kernel writes the open dataset straight to a path under the root
# (.h5ad gzip, or a web .zarr folder as Save to S3 writes it). The write goes to a hidden sibling first and takes the
# name only when complete, so a failed or canceled write leaves the old file as it was; Replace swaps the old one out
# after. An Excel export with a kernel is written to a temp file the browser downloads (result.xlsx_temp).


class DiskFull(OSError):
    """The server's disk (or quota) is full: nothing was written."""


_NOSPACE = re.compile(r"no space left|disk quota|ENOSPC|EDQUOT|errno = 28\b|errno = 122\b", re.I)
_NOSPACE_ERRNO = (28, 122)  # ENOSPC, EDQUOT (Linux)


def _tree_bytes(p: str) -> int:
    if os.path.isfile(p):
        return int(os.path.getsize(p))
    total = 0
    for d, _, files in os.walk(p):
        for f in files:
            with contextlib.suppress(OSError):
                total += os.path.getsize(os.path.join(d, f))
    return total


def _rm_tree(p: str) -> None:
    import shutil

    if os.path.isdir(p) and not os.path.islink(p):
        shutil.rmtree(p, ignore_errors=True)
    elif os.path.lexists(p):
        with contextlib.suppress(OSError):
            os.remove(p)


@rpc.method("dataset.save_server")
def save_server(path: str, fmt: str = "h5ad", replace: bool = False):
    """Write the open dataset to ``path`` (a contents path under the root, ending in .h5ad or .zarr as ``fmt``): a
    gzip .h5ad (as the browser's export) or a web .zarr folder (sclab.io.write_web_zarr, as Save to S3). The folder is
    made if needed. FileExistsError when the name is taken and ``replace`` is false; ValueError for a path outside the
    root; PermissionError when the folder is read only; DiskFull when the disk is. ``{path, bytes, seconds}``."""
    import uuid

    S = rpc.S
    fmt = "zarr" if str(fmt) == "zarr" else "h5ad"
    rel = str(path)
    p = _inside_root(rel)
    name = os.path.basename(p)
    if not name.lower().endswith(f".{fmt}") or len(name) <= len(fmt) + 1:
        raise ValueError(f"Not a .{fmt} name: {name}")
    if os.path.realpath(p) == os.path.realpath(_root()):
        raise ValueError("Not a file name")
    if os.path.lexists(p) and not replace:
        raise FileExistsError(f"Already exists: {rel}")
    if rpc._lazy_store() is not None:
        rpc.dataset_load()
    rpc._need_loaded()
    folder = os.path.dirname(p)
    t0 = time.perf_counter()
    tmp = os.path.join(folder, f".part-{uuid.uuid4().hex[:8]}.{name}")  # hidden; ends in the format's extension
    old = None
    try:
        os.makedirs(folder, exist_ok=True)
        _TEMP.add(os.path.realpath(tmp))
        if fmt == "zarr":
            from sclab.io import write_web_zarr

            os.mkdir(tmp)  # the folder's permission shows here, before the write
            os.rmdir(tmp)
            write_web_zarr(slash_keys.writable(S.adata), tmp)
        else:
            with open(tmp, "wb"):
                pass
            slash_keys.writable(S.adata).write_h5ad(tmp, compression="gzip")
        if os.path.lexists(p):
            old = os.path.join(folder, f".old-{uuid.uuid4().hex[:8]}.{name}")
            os.replace(p, old)
        os.replace(tmp, p)
    except BaseException as e:
        _rm_tree(tmp)
        if old and not os.path.lexists(p):
            with contextlib.suppress(OSError):
                os.replace(old, p)
            old = None
        if isinstance(e, OSError) and not isinstance(e, (PermissionError, FileExistsError)) and (e.errno in _NOSPACE_ERRNO or _NOSPACE.search(str(e))):
            raise DiskFull("Disk full on the server · free space, then retry") from None
        raise
    finally:
        _TEMP.discard(os.path.realpath(tmp))
    if old:
        _rm_tree(old)
    return {"path": os.path.relpath(p, os.path.abspath(_root())).replace(os.sep, "/"), "bytes": _tree_bytes(p),
            "seconds": round(time.perf_counter() - t0, 2)}


@rpc.method("result.xlsx_temp")
def xlsx_temp(key: str):
    """Result ``key`` as .xlsx in a temp file for the browser to download (dataset.read_file, then dataset.drop_temp).
    ``{path, bytes, filename}``."""
    rel, p = _new_temp(".xlsx")
    try:
        out = rpc.result_xlsx_write(key, p)
    except BaseException:
        _remove(p)
        _TEMP.discard(os.path.realpath(p))
        raise
    return {"path": rel, "bytes": int(os.path.getsize(p)), "filename": out["filename"]}


# ---------------------------------------------------------------- Attach Metadata's tables (kernel only)
# The step's ``path`` on a kernel is the absolute path the kernel opens (the History's code view replays it on this
# machine; the History row shows it relative to the root). A table is picked from the server's files
# (table.server_file) or comes from this browser or a URL (table.adopt: a temp file moved to UPLOAD_DIR). Whatever path
# a table call carries must resolve inside the server's root (symlinks followed): _inside_root, applied to
# table.preview and to the calls of every step with a File param (_table_guard; session.replay: _replay_guard).

UPLOAD_DIR = ".sclab/uploads"
_COMPOUND = (".csv.gz", ".tsv.gz", ".txt.gz")


def _inside_root(path: str) -> str:
    """The absolute path of ``path`` (a contents path, or an absolute one) when it is inside the server's root, else
    ValueError: ``..`` and a symlink that leads out of the root both resolve before the check. The path returned
    is not resolved (the root's own name stays in it)."""
    p = str(path)
    if not p or "://" in p or "\x00" in p:
        raise ValueError(f"Not a file on the server: {path}")
    root = os.path.realpath(_root())
    joined = os.path.abspath(os.path.join(_root(), p))
    real = os.path.realpath(joined)
    if os.path.commonpath([root, real]) != root:
        raise ValueError("Outside the server's folder")
    return joined


def _staged_table(abs_path: str) -> dict:
    """``{path, rel, name, bytes}`` of a table file inside the root: ``path`` as the kernel opens it, ``rel`` its contents path."""
    root = os.path.abspath(_root())
    return {
        "path": abs_path,
        "rel": os.path.relpath(abs_path, root).replace(os.sep, "/"),
        "name": os.path.basename(abs_path),
        "bytes": int(os.path.getsize(abs_path)),
    }


@rpc.method("table.server_file")
def table_server_file(path: str):
    """A table file picked in the server files (``path``: its contents path), nothing copied. ``{path, rel, name,
    bytes}``. FileNotFoundError when it isn't a file there, ValueError when it leads outside the root."""
    p = _inside_root(path)
    if not os.path.isfile(p):
        raise FileNotFoundError(f"No such file on the server: {path}")
    return _staged_table(p)


@rpc.method("table.adopt")
def table_adopt(path: str, name: str):
    """Keep a table that came from this browser (or a URL the kernel downloaded) in UPLOAD_DIR under the root, as
    ``name`` ("<name> (2)" before the extension when that is taken): the temp file ``path`` (a contents path in
    TEMP_DIR) is moved there, so the History can replay it. ``{path, rel, name, bytes}``."""
    src = _temp_abs(path)
    if not os.path.isfile(src):
        raise FileNotFoundError(f"No such file on the server: {path}")
    base = os.path.basename(str(name).replace("\\", "/")) or "table.csv"
    folder = os.path.join(_root(), UPLOAD_DIR)
    os.makedirs(folder, exist_ok=True)
    ext = next((base[-len(c) :] for c in _COMPOUND if base.lower().endswith(c)), None) or os.path.splitext(base)[1]
    stem = base[: len(base) - len(ext)]
    target, n = os.path.join(folder, base), 1
    while os.path.lexists(target):
        n += 1
        target = os.path.join(folder, f"{stem} ({n}){ext}")
    os.replace(src, target)
    _TEMP.discard(src)
    return _staged_table(os.path.abspath(target))


def _file_guard(path: str) -> str:
    """The path a step's File param may read: a registered resource's file in sclab's cache (rpc.resource_path: exactly
    such a file, nothing else there), else inside the root (_inside_root)."""
    return rpc.resource_path(path) or _inside_root(files.localize(path))


def _table_guard(fn, direct: bool = False):
    """A handler of a call that reads a step's file: its path must be inside the root (_inside_root), and what is read
    is the absolute path that was checked (a contents path is made absolute: the step records that one). ``direct``:
    ``path`` is a parameter of the call (table.preview); else the call is a step's (panel, run, action), and every File
    param of the step (sclab's schema.File: Attach Metadata's ``path``, scType's ``markers_path``, a plugin's;
    rpc.file_params) counts: a step without one passes."""

    def handler(*a, **kw):
        # a library path (files.py; the browser's after a move) reads this kernel's copy of the same fingerprint
        if direct:
            path = kw.get("path")
            if isinstance(path, str) and path:
                kw["path"] = _file_guard(path)
        else:
            params = kw.get("params") or {}
            checked = {
                p.name: _file_guard(params[p.name])
                for p in rpc.file_params(kw.get("step"))
                if isinstance(params.get(p.name), str) and params[p.name]
            }
            if checked:
                kw["params"] = {**params, **checked}
        return fn(*a, **kw)

    handler.__doc__ = fn.__doc__
    return handler


def _replay_guard(fn):
    """session.replay: every File param of the entries to replay (rpc.file_params) inside the root, or a registered
    resource's file (a run's ``<prefix>_resource``: this machine's copy, rpc.resource_local), else ValueError before
    anything runs. The other recorded paths stay as they are (sclab compares them with what the replay records)."""

    def handler(*a, **kw):
        entries = [rpc.resource_local(e) for e in kw.get("entries") or []]
        for e in entries:
            params = e.get("params") if isinstance(e, dict) else None
            if not isinstance(params, dict):
                continue
            for p in rpc.file_params(e.get("step")):
                if isinstance(params.get(p.name), str) and params[p.name]:
                    _file_guard(params[p.name])
        if "entries" in kw:
            kw["entries"] = entries
        return fn(*a, **kw)

    handler.__doc__ = fn.__doc__
    return handler


def _resources_get(name: str, staged=None):
    """resources.get on a kernel: sclab downloads into its cache; ``staged`` (the Pyodide worker's own download, a path
    to move into the cache) is refused, as a client must not name files on the server to move."""
    if staged is not None:
        raise ValueError("Not on a kernel: the kernel downloads resources itself")
    return rpc.resources_get(name)


def _url_name(url: str) -> str:
    from urllib.parse import unquote, urlsplit

    return unquote(urlsplit(url).path.rstrip("/").rsplit("/", 1)[-1]) or "dataset"


# ---------------------------------------------------------------- downloads and S3 transfers (kernel only)
# With a kernel, files move between a bucket and the kernel machine; the browser keeps the S3 credentials and hands
# the kernel presigned URLs (SigV4 query auth: a GET to download, PUTs of a whole object or of multipart parts to
# upload). Such a URL is a secret too (whoever holds it reads or writes that object until it expires), so none goes
# into an error, a log line or a result here: errors name the host or the URL without its query, and every error reply
# of the comm is scrubbed once more (scrub_error). The upload never reads a file outside TEMP_DIR.

_URL_QUERY = re.compile(r"((?:https?|s3)://[^\s?#'\"<>]+)[?#][^\s'\"<>]*", re.I)
_AMZ_PARAM = re.compile(r"(X-Amz-[A-Za-z-]+)(=|%3D)[^&\s'\"<>]*", re.I)
_KEY = re.compile(r"[0-9a-f]{8,64}")
_TRANSIENT = frozenset({"InternalError", "ServiceUnavailable", "SlowDown", "RequestTimeout", "RequestTimeoutException"})
PUT_RETRIES = 3  # attempts after the first, for a dropped connection or a transient 5xx (as the browser's uploads)


def scrub_urls(text: Any) -> str:
    """``text`` with every URL's query string and fragment cut, and any X-Amz-* query value that is left emptied."""
    return _AMZ_PARAM.sub(r"\1\2…", _URL_QUERY.sub(r"\1", str(text)))


def scrub_error(err: dict) -> dict:
    """An error reply's message and traceback through scrub_urls."""
    out = dict(err)
    for k in ("message", "traceback"):
        if isinstance(out.get(k), str):
            out[k] = scrub_urls(out[k])
    return out


class Unreachable(Exception):
    """No answer from a host (refused, no route, a name not resolved, a timeout, a dropped connection)."""


class LinkExpired(Exception):
    """A presigned URL ran out of time (S3: 403 AccessDenied "Request has expired"): the browser signs a new one."""


class HTTPError(Exception):
    """A refused download, in the app's words: "Can't download <name> · <detail>". The raw text ("Could not download
    <url or name>: <reason>") is a note: in the traceback, so in the app's log only."""


def _host(url: str) -> str:
    """"s3.example.org", or "127.0.0.1:9000" with a port (never the userinfo)."""
    from urllib.parse import urlsplit

    u = urlsplit(url)
    try:
        port = u.port
    except ValueError:
        port = None
    return f"{u.hostname}:{port}" if u.hostname and port else (u.hostname or "the server")


def _plain(url: str) -> str:
    return scrub_urls(str(url).split("?", 1)[0].split("#", 1)[0])


def _check_url(url: str) -> None:
    if not re.match(r"https?://", str(url), re.I):
        raise ValueError(f"Not an http(s) URL: {_plain(url)}")


# ---------------------------------------------------------------- which URLs the kernel reads
# A URL can come from somebody else (a shared link), and this machine reaches addresses that person can't (the LAN,
# loopback, a cloud's metadata service). So a URL and every redirect hop are checked, in one of two modes:
#  - strict (the default): the URL and each hop name a public address.
#  - trusted (the user typed or picked the URL in the app): any address (a MinIO on the LAN or 127.0.0.1), but a
#    public URL does not redirect to a private one. Never send ``trusted`` for a URL that came in a link.
# In both: http(s) only, never from https to http, at most MAX_REDIRECTS hops.
# Strict is what a link's URL gets, and it follows a redirect only when the URL itself is https on a listed host
# (REDIRECT_HOSTS, as the app's urlArgs.ts); then every hop must be https, name a public host the app's reader doesn't
# block (address.ts) and resolve to public addresses. A hop's address (a signed CDN query) goes into no message.
# DNS rebinding: a name is resolved for the check and again to connect, and may answer differently; so the address
# actually connected to is checked too, before the request is sent. Through the environment's proxy the proxy resolves
# the name, so only the first check applies.
# Not covered: a .zarr URL is read in place by zarr's own HTTP store, which follows redirects itself (strict: refused).
# The browser backend (pyodide/worker.ts download) needs none of this: its fetch runs as the user's own browser.

MAX_REDIRECTS = 5
# The same lists as the app's (tests/py/test_url_redirects.py compares them): src/lib/urlArgs.ts REDIRECT_HOSTS, and
# packages/anndata-zarr/src/address.ts PRIVATE_SUFFIXES and DEFAULT_BLOCKED (there: why each is blocked).
REDIRECT_HOSTS = ("huggingface.co", "figshare.com", "zenodo.org", "github.com")
_PRIVATE_SUFFIXES = (
    "localhost", "local", "localdomain", "internal", "intranet", "lan", "home", "home.arpa", "corp", "private", "test",
    "example", "invalid", "onion", "alt", "arpa",
)  # fmt: skip
_BLOCKED_HOSTS = (
    "nip.io", "sslip.io", "xip.io", "traefik.me", "localtest.me", "lvh.me", "localho.st", "lacolhost.com",
    "localhost.direct", "local.gd", "backname.io", "1u.ms", "rbndr.us", "svc",
)  # fmt: skip
_NAT64 = ipaddress.ip_network("64:ff9b::/96")
_PRIVATE = "private address refused"
_PRIVATE_HOP = "redirect to a private address refused"
_UNLISTED_HOP = "redirect refused · only some hosts may redirect"
_BLOCKED_HOP = "redirect to a blocked address refused"
_DOWNGRADE = "redirect from https to http refused"
_SCHEME_HOP = "redirect to a non-http(s) URL refused"
_TOO_MANY = "too many redirects"
_ZARR_UNCHECKED = "a .zarr is read in place, its redirects unchecked: refused"
# what the app shows for each (the browser's words for a link's redirects: urlArgs.ts redirects, redirectBlocked)
_TO_BLOCKED = "Redirects to a blocked address"
_DETAILS = {
    _PRIVATE: "Private address blocked",
    _PRIVATE_HOP: _TO_BLOCKED,
    _BLOCKED_HOP: _TO_BLOCKED,
    _DOWNGRADE: _TO_BLOCKED,
    _SCHEME_HOP: _TO_BLOCKED,
    _UNLISTED_HOP: "Redirects elsewhere · use the direct address",
    _TOO_MANY: "Too many redirects",
    _ZARR_UNCHECKED: "Zarr links don't open on a Jupyter kernel",
}


def _public_address(ip: str) -> bool:
    """Is ``ip`` an address of the public internet: not private, loopback, link-local (169.254.169.254), shared
    (100.64/10), multicast, reserved or unspecified. An IPv6 address that carries an IPv4 one is judged by that."""
    a = ipaddress.ip_address(ip.split("%", 1)[0])
    if a.version == 6:
        v4 = a.ipv4_mapped or a.sixtofour or (ipaddress.IPv4Address(a.packed[-4:]) if a in _NAT64 else None)
        a = v4 or a
    return a.is_global and not (a.is_multicast or a.is_reserved or a.is_unspecified)


def _is_public(url: str) -> bool | None:
    """Whether every address of ``url``'s host is public; None when the name can't be resolved."""
    from urllib.parse import urlsplit
    from urllib.request import Request

    try:
        u = urlsplit("//" + Request(url).host)  # the host as urllib will connect to it
        found = socket.getaddrinfo(u.hostname, u.port or 80, type=socket.SOCK_STREAM)
    except (OSError, ValueError):
        return None
    return bool(found) and all(_public_address(i[4][0]) for i in found)


def _under(host: str, names: tuple) -> bool:
    """``host`` is one of ``names``, or a subdomain of one."""
    return any(host == n or host.endswith("." + n) for n in names)


def _may_redirect(url: str) -> bool:
    """Whether a link's redirect from ``url`` is followed: https on a listed host."""
    from urllib.parse import urlsplit

    try:
        u = urlsplit(url)
        return u.scheme.lower() == "https" and _public_name(url) and _under(u.hostname or "", REDIRECT_HOSTS)
    except ValueError:
        return False


def _public_name(url: str) -> bool:
    """address.ts's rule for a host name (no IP literal, localhost, single label, private suffix, blocked service,
    user or password), on the host as urllib will connect to it."""
    from urllib.parse import urlsplit
    from urllib.request import Request

    try:
        u = urlsplit("//" + Request(url).host)
        host = (u.hostname or "").removesuffix(".")
    except ValueError:
        return False
    if u.username is not None or u.password is not None or not re.fullmatch(r"[a-z0-9.-]+", host):
        return False
    labels = host.split(".")
    if len(labels) < 2 or not all(labels) or re.fullmatch(r"[0-9]+|0x[0-9a-f]*", labels[-1]):
        return False
    return not _under(host, _PRIVATE_SUFFIXES) and not _under(host, _BLOCKED_HOSTS)


def _http_error(url: str, detail: str, raw: str) -> HTTPError:
    e = HTTPError(f"Can't download {_url_name(url)} · {detail}")
    e.add_note(raw)
    return e


def _refused(url: str, reason: str, then: str = "") -> HTTPError:
    """A URL or a redirect refused; ``reason`` (source.probe's, and the log's): _DETAILS says it in the app's words,
    ``then`` what the user can do."""
    e = _http_error(url, _DETAILS[reason] + then, f"Could not download {_url_name(url)}: {reason}")
    e.reason = reason
    return e


def _open(req, timeout: float, trusted: bool):
    """urlopen of ``req`` with the checks above. Raises HTTPError (refused) or Unreachable, else as urlopen."""
    from functools import partial
    from http.client import HTTPConnection, HTTPException, HTTPSConnection
    from urllib.error import HTTPError as UrlHTTPError
    from urllib.error import URLError
    from urllib.parse import urlsplit
    from urllib.request import HTTPHandler, HTTPRedirectHandler, HTTPSHandler, build_opener

    url = req.full_url
    _check_url(url)
    public_only = trusted is not True
    hops = 0
    origin_public = None  # where a trusted URL itself connected (not through a proxy)

    def require_public(target: str, reason: str) -> None:
        found = _is_public(target)
        if found is False:
            raise _refused(url, reason)
        if found is None and trusted is not True:
            raise Unreachable(f"The kernel can't reach {_host(url if hops else target)}")

    def checked(base, proxied: bool):
        class Connection(base):
            def connect(self):
                nonlocal origin_public
                super().connect()
                if proxied:
                    return
                public = _public_address(self.sock.getpeername()[0])
                if public_only and not public:
                    self.close()
                    raise _refused(url, _PRIVATE_HOP if hops else _PRIVATE)
                if not hops:
                    origin_public = public

        return Connection

    def proxied(r) -> bool:
        return bool(r.has_proxy() or r._tunnel_host)

    class Plain(HTTPHandler):
        def http_open(self, r):
            return self.do_open(checked(HTTPConnection, proxied(r)), r)

    class Secure(HTTPSHandler):
        def https_open(self, r):
            return self.do_open(partial(checked(HTTPSConnection, proxied(r)), context=self._context), r)

    class Redirects(HTTPRedirectHandler):
        max_repeats = max_redirections = MAX_REDIRECTS + 1  # a loop is counted here, not by urllib

        def redirect_request(self, r, fp, code, msg, headers, newurl):
            nonlocal hops, public_only
            hops += 1
            if hops > MAX_REDIRECTS:
                raise _refused(url, _TOO_MANY)
            scheme = urlsplit(newurl).scheme.lower()
            if scheme not in ("http", "https"):
                raise _refused(url, _SCHEME_HOP)
            if scheme == "http" and urlsplit(r.full_url).scheme.lower() == "https":
                raise _refused(url, _DOWNGRADE)
            if trusted is not True and not _may_redirect(url):
                raise _refused(url, _UNLISTED_HOP)
            if not public_only:  # trusted: private is refused only for a URL that is public itself
                public_only = origin_public if origin_public is not None else _is_public(url) is not False
            if public_only:
                require_public(newurl, _PRIVATE_HOP)
            if trusted is not True and not _public_name(newurl):  # https: the listed URL is, and no hop downgrades
                raise _refused(url, _BLOCKED_HOP)
            return super().redirect_request(r, fp, code, msg, headers, newurl)

    if public_only:
        require_public(url, _PRIVATE)
    try:
        return build_opener(Redirects, Plain, Secure).open(req, timeout=timeout)
    except UrlHTTPError:
        raise  # an answer's status
    except (URLError, OSError, ValueError, HTTPException):
        if hops and trusted is not True:  # its words may quote the hop's address
            raise Unreachable(f"The kernel can't reach {_host(url)}") from None
        raise


def _refusal(e) -> tuple[int, str | None, bool]:
    """An error answer's status, S3 code, and whether it says a presigned URL expired."""
    try:
        body = e.read(16384)
    except Exception:  # noqa: BLE001
        body = b""
    return _refusal_of(int(e.code), body)


def _refusal_of(status: int, body: bytes) -> tuple[int, str | None, bool]:
    text = body[:16384].decode("utf-8", "replace")
    m = re.search(r"<Code>([^<]*)</Code>", text)
    return status, (m.group(1) if m else None), status == 403 and "request has expired" in text.lower()


def _total_of(r, have: int) -> int | None:
    rng = r.headers.get("Content-Range") or ""
    tail = rng.rsplit("/", 1)[-1] if "/" in rng else ""
    if tail.isdigit():
        return int(tail)
    n = int(r.headers.get("Content-Length") or 0)
    return have + n if n else None


def _get(url: str, part: str, on_bytes, trusted: bool = False) -> int:
    """GET ``url`` into ``part``; a partial file already there is continued with a Range request (a server that
    ignores Range sends it whole again). ``on_bytes(have, total)`` per chunk. Returns the size. Raises LinkExpired,
    HTTPError or Unreachable, with no query string in the message. ``trusted``: see _open."""
    from http.client import HTTPException
    from urllib.error import HTTPError as UrlHTTPError
    from urllib.error import URLError
    from urllib.request import Request

    _check_url(url)
    have = os.path.getsize(part) if os.path.exists(part) else 0
    headers = {"User-Agent": "sclab-web", **({"Range": f"bytes={have}-"} if have else {})}
    try:
        r = _open(Request(url, headers=headers), 60, trusted)
    except UrlHTTPError as e:
        status, _code, expired = _refusal(e)
        if status == 416 and have:
            return have  # the partial file was complete
        if expired:
            raise LinkExpired("Download link expired") from None
        raise _http_error(url, f"HTTP {status}", f"Could not download {_plain(url)}: HTTP {status}") from None
    except ValueError:
        raise ValueError(f"Not a URL: {_plain(url)}") from None
    except (URLError, OSError, HTTPException):
        raise Unreachable(f"The kernel can't reach {_host(url)}") from None
    with r:
        if have and r.status != 206:
            have = 0
        total = _total_of(r, have)
        with open(part, "ab" if have else "wb") as f:
            while True:
                try:
                    chunk = r.read(1 << 20)
                except (OSError, HTTPException):
                    raise Unreachable(f"The kernel can't reach {_host(url)}") from None
                if not chunk:
                    break
                f.write(chunk)
                have += len(chunk)
                on_bytes(have, total)
    if total is not None and have < total:
        # the connection closed early (http.client returns the short read without an error)
        raise Unreachable(f"The kernel can't reach {_host(url)}")
    return have


def _temp_target(key: str | None, suffix: str) -> tuple[str, str]:
    """(contents path, absolute path) of a new temp file or folder: named by ``key`` (the browser's id for this
    download, so a second try after the link expired continues it), else a new name."""
    if key is None:
        return _new_temp(suffix)
    if not _KEY.fullmatch(str(key)):
        raise ValueError("Bad temp key")
    rel = f"{TEMP_DIR}/{key}{suffix}"
    os.makedirs(os.path.join(_root(), TEMP_DIR), exist_ok=True)
    p = os.path.join(_root(), rel)
    _TEMP.add(os.path.realpath(p))
    return rel, p


@rpc.method("dataset.fetch_url")
def fetch_url(
    url: str,
    name: str | None = None,
    key: str | None = None,
    trusted: bool = False,
    format: str | None = None,
    browser: bool = True,
):
    """Download a URL's file to a temp file on the kernel machine (progress "Downloading" in bytes): the staged file
    dataset.open reads. ``url`` may be presigned (S3 with credentials kept in the browser): ``name`` then comes from
    the browser. A .zarr URL is not downloaded: sclab reads it in place (dataset.view). Cancel (KeyboardInterrupt) and
    a failure delete the partial file, except LinkExpired: the browser signs the URL again and calls with the same
    ``key``, and the download continues where it stopped. ``trusted``: the user typed or picked the URL in the app
    (_open); without it only public addresses are read, and no .zarr (its reads can't be checked). ``format`` "zarr": a
    Zarr store whatever its name (the app found one at the address), read in place as a .zarr; staged with its format.
    ``browser`` False: the page has no Python in this browser (served by the extension), so a refusal doesn't offer it."""
    name = name or _url_name(url)
    if format == "zarr" or name.lower().endswith(".zarr") or url.rstrip("/").lower().endswith(".zarr"):
        if trusted is not True:
            raise _refused(url, _ZARR_UNCHECKED, " · use Python in this browser" if browser else "")
        return {"path": url, "name": name, "bytes": 0, "format": "zarr"}
    # a plugin's type keeps its whole suffix (".foo.gz"): sclab picks the reader by it
    found = rpc.plugin_reader(name)
    suffix = found[1] if found is not None else os.path.splitext(name)[1] or ".h5ad"
    rel, p = _temp_target(key, suffix)
    prog = rpc.S.progress
    try:
        n = _get(url, p + ".part", lambda have, total: prog is not None and prog("Downloading", have, total), trusted)
        os.replace(p + ".part", p)
    except LinkExpired:
        raise
    except BaseException:
        _remove(p)
        _TEMP.discard(os.path.realpath(p))
        raise
    return {"path": rel, "name": name, "bytes": n}


@rpc.method("dataset.fetch_files")
def fetch_files(files: list, name: str, key: str | None = None, trusted: bool = False):
    """Download a folder's files (a 10x mtx folder: ``files`` = ``[{name, url, bytes?}]``, each under the name sclab
    reads) into one temp folder; ``url`` may be presigned. Progress "Downloading" over all files (a total when every
    size is known). ``{path, name, bytes}``. Failures as dataset.fetch_url: LinkExpired keeps the files done and the
    partial one for the next call with the same ``key``. ``trusted``: as dataset.fetch_url."""
    rel, d = _temp_target(key, "")
    os.makedirs(d, exist_ok=True)
    sizes = [f.get("bytes") for f in files]
    total = sum(int(b) for b in sizes) if sizes and all(sizes) else None
    prog = rpc.S.progress
    before = 0
    try:
        for f in files:
            fname = os.path.basename(str(f["name"]).replace("\\", "/")) or "file"
            dest = os.path.join(d, fname)
            if os.path.isfile(dest):
                before += os.path.getsize(dest)
                continue
            base = before
            n = _get(str(f["url"]), dest + ".part", lambda have, _t: prog is not None and prog("Downloading", base + have, total), trusted)
            os.replace(dest + ".part", dest)
            before += n
    except LinkExpired:
        raise
    except BaseException:
        _remove(d)
        _TEMP.discard(os.path.realpath(d))
        raise
    return {"path": rel, "name": name, "bytes": before}


@rpc.method("source.probe")
def source_probe(url: str, timeout: float = 4.0, trusted: bool = False):
    """Can the kernel read ``url`` (plain or presigned)? A HEAD request (a GET of the first byte where HEAD is
    refused), at most ``timeout`` seconds. ``{ok, status, bytes, reason}``; never raises for a network error or a
    refused URL. ``trusted``: as dataset.fetch_url."""
    from urllib.error import HTTPError as UrlHTTPError
    from urllib.error import URLError
    from urllib.request import Request

    probe = url.rstrip("/") + "/zarr.json" if url.rstrip("/").lower().endswith(".zarr") else url
    attempts = [Request(probe, method="HEAD"), Request(probe, headers={"Range": "bytes=0-0"})]
    reason = ""
    for i, req in enumerate(attempts):
        req.add_header("User-Agent", "sclab-web")
        try:
            with _open(req, float(timeout), trusted) as r:
                rng = r.headers.get("Content-Range") or ""
                n = int(rng.rsplit("/", 1)[-1]) if "/" in rng and rng.rsplit("/", 1)[-1].isdigit() else int(r.headers.get("Content-Length") or 0)
                return {"ok": True, "status": int(r.status), "bytes": n or None, "reason": ""}
        except UrlHTTPError as e:
            if i == 0 and e.code in (403, 405, 501):
                continue  # HEAD refused (or a URL presigned for GET): try a ranged GET
            return {"ok": False, "status": int(e.code), "bytes": None, "reason": f"HTTP {e.code}"}
        except HTTPError as e:
            reason = e.reason
            break
        except (URLError, OSError, ValueError, Unreachable) as e:
            reason = scrub_urls(str(getattr(e, "reason", "") or e) or type(e).__name__)
            break
    return {"ok": False, "status": None, "bytes": None, "reason": reason}


class _Progress:
    """Progress events "Uploading": ``base`` bytes done before this call, plus what is sent, of ``total``; at most
    every 0.1 s."""

    def __init__(self, base: int, total: int):
        self.done, self.total, self.at = int(base), int(total), 0.0

    def __call__(self, n: int) -> None:
        self.done += n
        now = time.monotonic()
        if now - self.at >= 0.1:
            self.flush(now)

    def flush(self, now: float | None = None) -> None:
        self.at = time.monotonic() if now is None else now
        prog = rpc.S.progress
        if prog is not None:
            prog("Uploading", max(0, self.done), self.total)


class _Slice:
    """``length`` bytes of an open file from ``offset``, as a request body read in blocks; ``sent(n)`` per block."""

    def __init__(self, f, offset: int, length: int, sent):
        f.seek(offset)
        self.f, self.left, self.sent = f, length, sent

    def read(self, n: int = -1) -> bytes:
        if self.left <= 0:
            return b""
        b = self.f.read(self.left if n is None or n < 0 else min(n, self.left))
        self.left -= len(b)
        self.sent(len(b))
        return b


def _connection(url: str, timeout: float):
    """(connection, request target, extra headers) for ``url``: through the proxy the environment names, unless
    no_proxy covers the host, as urllib does (an https URL tunnels through it with CONNECT)."""
    import base64
    from http.client import HTTPConnection, HTTPSConnection
    from urllib.parse import unquote, urlsplit
    from urllib.request import getproxies, proxy_bypass

    u = urlsplit(url)
    https = u.scheme.lower() == "https"
    host = u.hostname or ""
    port = u.port or (443 if https else 80)
    path = (u.path or "/") + (f"?{u.query}" if u.query else "")
    proxy = None if proxy_bypass(host) else getproxies().get(u.scheme.lower())
    if not proxy:
        return (HTTPSConnection if https else HTTPConnection)(host, port, timeout=timeout), path, {}
    p = urlsplit(proxy if "://" in proxy else f"http://{proxy}")
    auth = {}
    if p.username:
        cred = base64.b64encode(f"{unquote(p.username)}:{unquote(p.password or '')}".encode()).decode()
        auth = {"Proxy-Authorization": f"Basic {cred}"}
    if https:
        conn = HTTPSConnection(p.hostname, p.port or 80, timeout=timeout)
        conn.set_tunnel(host, port, headers=auth)
        return conn, path, {}
    return HTTPConnection(p.hostname, p.port or 80, timeout=timeout), url, auth


def _send_put(url: str, path: str, offset: int, length: int, headers: dict, count) -> tuple[int, Any, bytes]:
    """One PUT of a slice of ``path``: (status, headers, body). A server that answers before the body is all sent (an
    expired link, a refusal) and closes the connection is still heard: its answer is read. OSError or HTTPException
    when there is no answer."""
    from http.client import HTTPException

    conn, target, extra = _connection(url, 120)
    try:
        conn.putrequest("PUT", target, skip_accept_encoding=True)
        for k, v in {**headers, **extra}.items():
            conn.putheader(k, v)
        conn.endheaders()
        try:
            with open(path, "rb") as f:
                body = _Slice(f, offset, length, count)
                while chunk := body.read(1 << 20):
                    conn.send(chunk)
        except OSError as sending:
            try:
                r = conn.getresponse()
            except (OSError, HTTPException):
                raise sending from None
        else:
            r = conn.getresponse()
        return int(r.status), r.headers, r.read()
    finally:
        conn.close()


def _put(url: str, path: str, offset: int, length: int, content_type: str, sent) -> dict:
    """PUT a slice of ``path`` to ``url`` (presigned), retried PUT_RETRIES times after a dropped connection or a
    transient 5xx. ``{"etag"}`` or ``{"failed": {status, code, kind}}``: kind "expired" (the link ran out), "network"
    (no answer, every time) or "refused" (any other error answer: the browser maps its status and code)."""
    from http.client import HTTPException

    _check_url(url)
    last: dict = {"status": None, "code": None, "kind": "network"}
    for i in range(1 + PUT_RETRIES):
        if i:
            time.sleep(0.5 * 2 ** (i - 1))
        moved = [0]

        def count(n: int) -> None:
            moved[0] += n
            sent(n)

        headers = {"Content-Length": str(length), "Content-Type": content_type, "User-Agent": "sclab-web"}
        try:
            status, rh, body = _send_put(url, path, offset, length, headers, count)
        except ValueError:
            raise ValueError(f"Not a URL: {_plain(url)}") from None
        except (OSError, HTTPException):
            sent(-moved[0])
            last = {"status": None, "code": None, "kind": "network"}
            continue
        if 200 <= status < 300:
            return {"etag": rh.get("ETag")}
        sent(-moved[0])
        status, code, expired = _refusal_of(status, body)
        if expired:
            return {"failed": {"status": status, "code": code, "kind": "expired"}}
        if status >= 500 and status != 507 and (not code or code in _TRANSIENT or status == 503):
            last = {"status": status, "code": code, "kind": "network"}
            continue
        return {"failed": {"status": status, "code": code, "kind": "refused"}}
    return {"failed": last}


@rpc.method("s3.put_object")
def put_object(path: str, url: str, content_type: str = "application/octet-stream", base: int = 0, total: int | None = None):
    """Save to S3, a whole object: PUT the temp file ``path`` (a contents path in TEMP_DIR) to ``url``, presigned by
    the browser. Progress "Uploading" (``base`` + sent, of ``total``). ``{"etag"}`` or ``{"failed": …}`` (_put)."""
    p = _temp_abs(path)
    size = os.path.getsize(p)
    prog = _Progress(base, total or size)
    out = _put(url, p, 0, size, content_type, prog)
    prog.flush()
    return out


@rpc.method("s3.put_parts")
def put_parts(path: str, part_size: int, parts: list, base: int = 0, total: int | None = None):
    """Save to S3, a batch of a multipart upload the browser started: part ``n`` is bytes ``(n-1)·part_size`` of the
    temp file ``path``, PUT to its presigned UploadPart ``url``, in order. ``{"parts": [{n, etag}], "failed": None |
    {n, status, code, kind}}``: the parts done before a failure count. Progress "Uploading" as s3.put_object."""
    p = _temp_abs(path)
    size = os.path.getsize(p)
    part_size = int(part_size)
    prog = _Progress(base, total or size)
    done: list = []
    for item in parts:
        n = int(item["n"])
        off = (n - 1) * part_size
        if n < 1 or off >= max(size, 1):
            raise ValueError(f"No part {n} in a file of {size} bytes")
        r = _put(str(item["url"]), p, off, min(part_size, size - off), "application/octet-stream", prog)
        if "failed" in r:
            prog.flush()
            return {"parts": done, "failed": {**r["failed"], "n": n}}
        done.append({"n": n, "etag": r["etag"]})
    prog.flush()
    return {"parts": done, "failed": None}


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


def _spawner_limit() -> int | None:
    """The memory limit a JupyterHub spawner gave this server (``Spawner.mem_limit`` as ``MEM_LIMIT``, bytes; the kernel
    inherits it). Used when no cgroup limit is found: KubeSpawner and DockerSpawner enforce it in the container's
    cgroup, which is read first; SystemdSpawner's unit cgroup is not this process's root cgroup, so its limit comes
    from here."""
    text = os.environ.get("MEM_LIMIT", "").strip()
    return int(text) if text.isdigit() and 0 < int(text) < 2**60 else None


def _host_memory() -> int | None:
    try:
        import psutil

        return int(psutil.virtual_memory().total)
    except Exception:  # noqa: BLE001
        return None


def memory_info() -> dict | None:
    """The kernel process's resident memory against the cgroup limit, else a JupyterHub spawner's MEM_LIMIT, else the
    host's memory."""
    try:
        import psutil

        used = int(psutil.Process().memory_info().rss)
    except Exception:  # noqa: BLE001
        return None
    # a limit (source 'cgroup': the meter says "memory limit", not the shared host's memory)
    cgroup = _cgroup_limit() or _spawner_limit()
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


# Why the kernel closed the app's comm (the comm_close's data): another tab took the kernel over, or another tab shut it
# down. The app shows its own words for each reason; ``message`` is for older apps.
MOVED = {"reason": "moved", "message": "This kernel moved to another tab"}
SHUTDOWN = {"reason": "shutdown", "message": "Kernel shut down from another tab"}
REFUSED = "Another tab is using this kernel"


class _Bridge:
    """The app's comm: one at a time (one tab owns the kernel). A comm_open while another is open is refused unless it
    asks to take over (``{"takeover": true}``): then the old one is closed with MOVED. The check and the change are one
    step under ``lock`` (comm_opens arrive on the shell thread one at a time; the lock also covers ``release`` from a
    silent execute), so of two tabs opening at once the first wins and the second is refused."""

    def __init__(self):
        import threading

        self.comm = None  # the one active comm
        self.current: Any = None  # id of the running request
        self.lock = threading.Lock()

    # -- sending
    def send(self, comm, data: dict, buffers: list | None = None) -> None:
        try:
            comm.send(data, buffers=buffers) if buffers else comm.send(data)
        except Exception as e:  # noqa: BLE001 - not JSON-able (NaN), closed, ...
            if "ok" not in data:
                return
            err = {"type": type(e).__name__, "message": f"Can't send the reply · {e}"}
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
        with self.lock:
            old = self.comm
            refused = old is not None and not data.get("takeover")
            if not refused:
                self.comm = comm
        if refused:
            self.send(comm, {"id": None, "event": {"type": "refused", "message": REFUSED}})
            with contextlib.suppress(Exception):
                comm.close()
            return
        if old is not None and old is not comm:
            with contextlib.suppress(Exception):
                old.close(data=MOVED)
        comm.on_msg(lambda m: self.on_msg(comm, m))
        comm.on_close(lambda m: self.on_close(comm))
        self.memory(comm)

    def on_close(self, comm) -> None:
        with self.lock:
            if self.comm is comm:
                self.comm = None

    def release(self, data: dict) -> bool:
        """Close the app's comm with ``data`` (SHUTDOWN: another tab is about to shut the kernel down). True if a tab
        had it."""
        with self.lock:
            old, self.comm = self.comm, None
        if old is None:
            return False
        with contextlib.suppress(Exception):
            old.close(data=data)
        return True

    def on_msg(self, comm, msg) -> None:
        data = (msg.get("content") or {}).get("data") or {}
        rid = data.get("id")
        self.current = rid
        name = None
        out = None
        buffers: list = []
        try:
            name = data.get("method")
            if not isinstance(name, str):
                raise ValueError("A request needs a method")
            if name in UNSUPPORTED or (name.startswith(UNSUPPORTED_PREFIXES) and name not in KERNEL_S3):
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
            live.app_called()
            with contextlib.suppress(Exception):
                _track(name if isinstance(name, str) else "")
        if out and not out.get("ok") and isinstance(out.get("error"), dict):
            out["error"] = scrub_error(out["error"])
        self.send(comm, {"id": rid, **out}, buffers or None)
        self.memory(comm)
        if name == "env.info":
            # connected: dataset.open's imports in the loop's idle time, a module per callback (warm.py)
            warm.start_in_loop()


class _Unsupported(Exception):
    pass


_bridge = _Bridge()


# ---------------------------------------------------------------- what this kernel holds (Running kernels)
# Another tab lists the server's kernels and asks each idle one what it holds with a silent execute (no History, no
# output): ``status_json()``, through PROBE in the app (src/lib/backend/kernel/running.ts). Nothing here changes state.
# Unsaved = History steps since the last save (the app's "Modified"): the History length when the dataset came into
# memory (-1 for a merge: unsaved until exported) and at the app's last export (dataset.mark_saved), per live slot.

_MARKS: dict = {}  # live id -> [slot, base, saved]


def _done(slot) -> int:
    """History entries that changed the data (as the app counts them: cancelled and failed runs changed nothing)."""
    adata = None if slot.session is None else slot.session.adata
    if adata is None:
        return 0
    try:
        from sclab import read_step_history

        return sum(1 for e in read_step_history(adata) if not e.get("status") or e.get("status") == "success")
    except Exception:  # noqa: BLE001 - a malformed history
        return 0


def _track(method: str) -> None:
    """After each app call: a slot new in memory gets its base (a reopen replaces the slot: a new base)."""
    S = rpc.S
    for key in [k for k in _MARKS if k not in S.datasets]:
        del _MARKS[key]
    for key, slot in S.datasets.items():
        m = _MARKS.get(key)
        if m is None or m[0] is not slot:
            # a merge, a duplicate: unsaved until exported
            _MARKS[key] = [slot, -1 if method in ("merge.create", "dataset.duplicate") else _done(slot), None]


@rpc.method("dataset.mark_saved")
def mark_saved():
    """The app exported the active dataset (its "Saved"): no unsaved History steps from here."""
    S = rpc.S
    if S.active in S.datasets:
        _track("")
        _MARKS[S.active][2] = _done(S.datasets[S.active])
    return {}


def _unsaved(key: str, slot) -> tuple[int, int | None, int]:
    """(base, saved, done) of a live slot; base -1: unknown or a merge (unsaved until exported)."""
    m = _MARKS.get(key)
    done = _done(slot)
    if m is None or m[0] is not slot:
        return -1, None, done
    return m[1], m[2], done


def datasets_info() -> list:
    """The live datasets: ``[{id, name, n_obs, n_vars, bytes, done, base_hist, saved_hist, unsaved}]``."""
    out = []
    for key, slot in list(rpc.S.datasets.items()):
        if slot.session is None:
            continue
        adata = slot.session.adata
        base, saved, done = _unsaved(key, slot)
        out.append({
            "id": key,
            "name": slot.name or "dataset",
            "n_obs": int(adata.n_obs) if adata is not None else 0,
            "n_vars": int(adata.n_vars) if adata is not None else 0,
            "bytes": rpc._slot_bytes(slot),
            "done": done,
            "base_hist": base,
            "saved_hist": saved,
            "unsaved": done != (saved if saved is not None else base),
        })
    return out


def _dataset_live(fn):
    """dataset.live with each dataset's shape and saved state (the app adopts the datasets a reattached kernel holds)."""

    def handler(*a, **kw):
        out = fn(*a, **kw)
        info = {d["id"]: d for d in datasets_info()}
        for d in out.get("datasets", []):
            extra = info.get(d.get("id"))
            if extra:
                d.update({k: extra[k] for k in ("n_obs", "n_vars", "done", "base_hist", "saved_hist", "unsaved")})
        return out

    handler.__doc__ = fn.__doc__
    return handler


def cull() -> dict | None:
    """The server's idle-kernel culling, as sclab_web.server put it in the environment kernels inherit:
    ``{idle, interval}`` in seconds; None when off or unknown."""
    try:
        idle = int(os.environ.get("SCLAB_WEB_CULL_IDLE") or 0)
        interval = int(os.environ.get("SCLAB_WEB_CULL_INTERVAL") or 0)
    except ValueError:
        return None
    return {"idle": idle, "interval": interval} if idle > 0 else None


def status() -> dict:
    """What another tab's Running kernels shows: is a tab using this kernel (``owner``), the datasets, the active one
    (the last one used), memory in use, culling."""
    info = memory_info() or {}
    return {
        "protocol": PROTOCOL,
        "sclab_web": NPM_VERSION,
        "owner": _bridge.comm is not None,
        "active": rpc.S.active,
        "datasets": datasets_info(),
        "memory": info.get("used"),
        "cull": cull(),
    }


class _Json:
    """A value whose text/plain (repr) is its JSON: a user expression's result the app parses as it is."""

    def __init__(self, text: str):
        self.text = text

    def __repr__(self) -> str:
        return self.text


def status_json() -> _Json:
    return _Json(json.dumps(status()))


def release_json(reason: str = "shutdown") -> _Json:
    """Close the app's comm before another tab shuts this kernel down: that tab reads "Kernel shut down from another
    tab"."""
    return _Json(json.dumps({"released": _bridge.release(SHUTDOWN if reason == "shutdown" else MOVED)}))


_atexit_set: list = []
# when register() ran last (time.monotonic()): sclab_web.live finds the package the app uses by it
_REGISTERED: list = [0.0]


# ---------------------------------------------------------------- a notebook on this kernel (sclab_web.live)


@rpc.method("live.check")
def live_check():
    """Changes made outside the app (a notebook's cells) not reported yet: History rows added. ``{found: [{id, name,
    changes}]}``."""
    return {"found": live.after_cell(rpc) if _current() else []}


@rpc.method("live.notebook")
def live_notebook(name: str | None = None):
    """The notebook the app opened on this kernel (its file name): named in History rows of changes made there."""
    live._NOTEBOOK[0] = str(name) if name else None
    return {}


def _current() -> bool:
    """This package is the one the app registered last (an older copy's state is not the app's)."""
    best = max((getattr(m, "_REGISTERED", [0.0])[0] for n, m in list(sys.modules.items()) if m is not None and n.endswith(".kernel") and (n == "sclab_web.kernel" or n.startswith("_sclab_web_app_"))), default=0.0)
    return _REGISTERED[0] > 0 and _REGISTERED[0] >= best


def _pre_cell(*_a) -> None:
    if _current():
        with contextlib.suppress(Exception):
            live.before_cell(rpc)


def _post_cell(*_a) -> None:
    if _current():
        try:
            live.after_cell(rpc)
        except Exception as e:  # noqa: BLE001 - never break the notebook's cell
            print(f"sclab-web: could not check the data · {type(e).__name__}: {e}", file=sys.stderr)


def _session_code(fn):
    """session.code with each "Changed outside the app" row as a comment line (live.code_lines)."""

    def handler(*a, **kw):
        out = fn(*a, **kw)
        adata = rpc.S.adata
        if adata is not None and isinstance(out, dict) and isinstance(out.get("code"), str):
            from sclab import read_step_history

            out["code"] = live.code_lines(out["code"], read_step_history(adata))
        return out

    handler.__doc__ = fn.__doc__
    return handler


def _cell_hooks() -> None:
    """IPython's pre_run_cell / post_run_cell (a notebook's cells; the app's own code runs silent, without them)."""
    try:
        from IPython import get_ipython
    except ImportError:
        return
    ip = get_ipython()
    if ip is None:
        return
    for name, fn in (("pre_run_cell", _pre_cell), ("post_run_cell", _post_cell)):
        if fn not in ip.events.callbacks.get(name, []):
            ip.events.register(name, fn)


def _register_installs() -> None:
    """packages.plan / packages.install through the environment's own manager (pkginstall), and the features the app
    offers to install (steps' "Install and run", Settings → Packages)."""
    from . import pkginstall

    rpc.HANDLERS["packages.plan"] = pkginstall.rpc_plan
    rpc.HANDLERS["packages.install"] = pkginstall.rpc_install
    try:
        rpc.S.installable = pkginstall.offerable()
    except Exception:  # noqa: BLE001 - an sclab without features(): nothing offered
        rpc.S.installable = {}


def register(root: str | None = None) -> None:
    """Register the comm target in this kernel (safe to call again). ``root``: the folder contents paths are relative
    to (default: the kernel's working directory, the server's root_dir)."""
    import atexit

    from comm import get_comm_manager

    _ROOT[0] = root or _ROOT[0] or os.getcwd()
    rpc.HANDLERS["dataset.open"] = _rooted(rpc.dataset_open, track=True)
    rpc.HANDLERS["dataset.view"] = _rooted(rpc.dataset_view)
    rpc.HANDLERS["dataset.inspect"] = _rooted(rpc.dataset_inspect)
    rpc.HANDLERS["table.preview"] = _table_guard(rpc.table_preview, direct=True)
    for name in ("gene_table.scan", "gene_table.preview", "gene_table.make"):  # a library or server GFF / GTF
        rpc.HANDLERS[name] = _table_guard(getattr(rpc, name.replace(".", "_")), direct=True)
    for name, fn in (("step.panel_state", rpc.step_panel_state), ("step.run", rpc.step_run), ("step.action", rpc.step_action)):
        rpc.HANDLERS[name] = _table_guard(fn)
    rpc.HANDLERS["session.replay"] = _replay_guard(rpc.session_replay)
    rpc.HANDLERS["resources.get"] = _resources_get
    files.install_kernel(_root, _temp_abs, _inside_root)  # the Files library under <root>/.sclab/files
    serverfiles.install(_root, _inside_root)  # the Files panel's Server group: move, rename, delete, organism tags
    genomes.install(_root)  # the Genomes page's file <root>/.sclab/genomes.json (genomes.saved / genomes.save)
    if not _atexit_set:
        atexit.register(_cleanup)
        _atexit_set.append(True)
    rpc.set_progress(_bridge.progress)
    rpc.S.environment = "kernel"  # packages: the kernel's own environment
    _register_installs()
    rpc.HANDLERS["session.code"] = _session_code(rpc.session_code)
    rpc.HANDLERS["dataset.live"] = _dataset_live(rpc.dataset_live)
    live._EVENT[0] = lambda ev: _bridge.event(ev, id=None)
    _REGISTERED[0] = time.monotonic()
    _cell_hooks()
    # re-registering replaces the target, so a second copy of the sources (a newer app) takes over
    get_comm_manager().register_target(TARGET, _bridge.on_open)
