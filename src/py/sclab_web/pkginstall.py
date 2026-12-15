"""Package installs into a Jupyter kernel's own environment (kernel only; docs/contracts/kernel-backends.md).

``packages.plan`` says what an install would run and where, or why it can't (nothing runs); ``packages.install`` runs
it: the environment's own manager as a subprocess (never a shell) targeting the kernel's interpreter, its output
streamed line by line as ``log`` events of the call (credentials in URLs stripped), Cancel (the kernel's interrupt)
ending the whole process tree. Routes by ``pkgmgr.detect_package_manager``:

    uv     uv pip install --python <python> …
    conda  <python> -m pip install …            (pip into the conda env: what the app's copyable command does)
    pixi   pixi add --pypi --manifest-path <project>/pixi.toml …   (edits the project's manifest)
    pip    <python> -m pip install …
    user   <python> -m pip install --user …     (the environment is read-only, pip's user site is on)

Refusals (no subprocess): ``external`` (a system Python, PEP 668), ``readonly`` (the environment isn't writable by
this user and there is no user site), ``readonly-user`` (… but ``user: true`` installs into the user site), ``none``
(no manager found; ``reason``). Requirements must be PEP 508 strings; anything else is refused before anything runs.

The planning and running functions take every input as a parameter (tests point them at a throwaway venv); the RPC
handlers fill them from this interpreter. Only relative imports (the app may load a copy under another package name).
"""

from __future__ import annotations

import os
import re
import shlex
import signal
import subprocess
import sys
import time
from typing import Callable, Iterable, Mapping

INSTALL_TIMEOUT = 30 * 60  # seconds a whole install may take
IDLE_TIMEOUT = 10 * 60  # seconds without a line of output
KILL_GRACE = 5.0  # seconds between SIGTERM and SIGKILL of the process group
MAX_LINES = 5000  # output lines kept for the error message
MAX_REQ = 300

# variables a subprocess must not inherit: Jupyter's and the Hub's tokens
_SECRET_ENV = ("JUPYTER_TOKEN", "JUPYTERHUB_API_TOKEN", "JPY_API_TOKEN", "JUPYTERHUB_OAUTH_ACCESS_TOKEN")
# quiet, non-interactive, no colours: one line per message
_QUIET_ENV = {
    "PIP_NO_INPUT": "1",
    "PIP_DISABLE_PIP_VERSION_CHECK": "1",
    "PIP_PROGRESS_BAR": "off",
    "UV_NO_PROGRESS": "1",
    "NO_COLOR": "1",
    "CLICOLOR": "0",
    "PYTHONUNBUFFERED": "1",
    "TERM": "dumb",
}

_USERINFO = re.compile(r"\b([a-z][a-z0-9+.-]*://)[^/\s@'\"<>]+@", re.I)
_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
_NAME = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$")
# PEP 508 without the packaging library: name [extras] (specifiers | @ url) (; marker)
_REQ_RE = re.compile(
    r"^\s*[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?\s*(?:\[\s*[A-Za-z0-9._-]+(?:\s*,\s*[A-Za-z0-9._-]+)*\s*\])?\s*"
    r"(?:(?:\(?\s*(?:===|==|!=|~=|<=|>=|<|>)\s*[A-Za-z0-9.*+!_-]+\s*(?:,\s*(?:===|==|!=|~=|<=|>=|<|>)\s*[A-Za-z0-9.*+!_-]+\s*)*\)?)"
    r"|(?:@\s*\S+))?\s*(?:;\s*[^;]+)?$"
)


class InstallFailed(RuntimeError):
    """The manager ran and failed: the message is its last error line."""


class InstallRefused(RuntimeError):
    """packages.install where packages.plan refuses (no subprocess ran)."""


class BadRequirement(ValueError):
    pass


# ---------------------------------------------------------------- text


def strip_credentials(text: str) -> str:
    """``https://user:pass@host/…`` -> ``https://***@host/…`` (any scheme), and no terminal colour codes."""
    return _USERINFO.sub(r"\1***@", _ANSI.sub("", str(text)))


def canon(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def requirement(spec: str) -> tuple[str, str]:
    """``(spec, canonical name)`` of a PEP 508 requirement string; BadRequirement otherwise. An option (``-r x``,
    ``--index-url``), a path, several requirements or control characters are never one."""
    s = str(spec).strip() if isinstance(spec, str) else ""
    if not s or len(s) > MAX_REQ or s.startswith("-") or any(c in s for c in "\n\r\t\0") or not s[0].isalnum():
        raise BadRequirement(f"Not a package requirement: {strip_credentials(str(spec))[:80]!r}")
    try:
        from packaging.requirements import InvalidRequirement, Requirement
    except ImportError:  # no packaging library: the grammar's common forms
        if not _REQ_RE.match(s):
            raise BadRequirement(f"Not a package requirement: {strip_credentials(s)[:80]!r}") from None
        return s, canon(re.match(r"[A-Za-z0-9._-]+", s).group(0))
    try:
        r = Requirement(s)
    except InvalidRequirement:
        raise BadRequirement(f"Not a package requirement: {strip_credentials(s)[:80]!r}") from None
    return s, canon(r.name)


def _short(path: str, home: str | None, root: str | None) -> str:
    """A path as the app shows it: relative to the server root when under it, else ``~/…`` under home, else as is."""
    p = os.path.normpath(path)
    for base, pre in ((root, ""), (home, "~/")):
        if base:
            b = os.path.normpath(base)
            if p == b:
                return "." if not pre else "~"
            if p.startswith(b.rstrip(os.sep) + os.sep):
                return pre + os.path.relpath(p, b)
    return p


def _shell(arg: str, home: str | None) -> str:
    """One argument as a POSIX shell word; a path under home as ``~/…`` (the tilde unquoted, so it expands)."""
    if home and os.path.isabs(arg):
        h = os.path.normpath(home).rstrip(os.sep) + os.sep
        if arg.startswith(h):
            return "~/" + shlex.quote(arg[len(h):])
    return shlex.quote(arg)


def display(argv: list[str], home: str | None, tool: str | None = None) -> str:
    """The command a person can copy and run: ``argv`` as shell words, ``tool`` (the manager's name, "uv") first
    instead of its absolute path."""
    return strip_credentials(" ".join([tool or _shell(argv[0], home)] + [_shell(a, home) for a in argv[1:]]))


# ---------------------------------------------------------------- the plan


def _writable(path: str | None) -> bool:
    """Can this user write there (the nearest existing folder, for one not made yet)?"""
    if not path:
        return False
    p = os.path.abspath(path)
    while not os.path.exists(p):
        parent = os.path.dirname(p)
        if parent == p:
            return False
        p = parent
    return os.access(p, os.W_OK | os.X_OK)


def _pixi_project(prefix: str) -> tuple[str, str] | None:
    """(project folder, manifest) of a pixi environment ``<project>/.pixi/envs/<env>``: pixi.toml, else pyproject.toml."""
    parts = os.path.normpath(prefix).split(os.sep)
    for i in range(len(parts) - 1, 0, -1):
        if parts[i] == ".pixi" and i + 1 < len(parts) and parts[i + 1] == "envs":
            project = os.sep.join(parts[:i]) or os.sep
            for name in ("pixi.toml", "pyproject.toml"):
                m = os.path.join(project, name)
                if os.path.isfile(m):
                    return project, m
            return project, os.path.join(project, "pixi.toml")
    return None


def plan(
    packages: Iterable[str],
    *,
    manager: Mapping,
    python: str,
    prefix: str,
    purelib: str,
    scripts: str | None = None,
    upgrade: bool = False,
    user: bool = False,
    home: str | None = None,
    root: str | None = None,
    user_base: str | None = None,
    user_site: bool = False,
    has_pip: bool = True,
    externally_managed: bool = False,
) -> dict:
    """What installing ``packages`` (PEP 508 strings; BadRequirement for any other) into this environment runs.

    ``manager``: detect_package_manager's answer; ``python``: the kernel's interpreter; ``prefix``: its sys.prefix;
    ``purelib``/``scripts``: where packages and their commands go (sysconfig); ``user``: install into the user site
    (``user_base``: site.getuserbase(); ``user_site``: site.ENABLE_USER_SITE); ``has_pip``: ``python -m pip`` works;
    ``home``/``root``: to show paths (``~/…``, relative to the server root).

    ``{ok, packages, kind, route, refusal, reason, argv, cwd, command, tool, target: {path, how}, manifest, project,
    user}``. ``ok`` false: ``refusal`` says why ('external' | 'readonly' | 'readonly-user' | 'none') and nothing may
    run; ``command`` is still the command to copy (``argv`` the one that would run). ``user``: when the environment is
    read-only but the user site works, the plan with ``user: true`` (its command and target).
    """
    reqs = [requirement(p)[0] for p in packages]
    if not reqs:
        raise BadRequirement("No packages to install")
    kind = str(manager.get("kind") or "none")
    exe = manager.get("exe")
    up = ["--upgrade"] if upgrade else []
    out: dict = {
        "ok": True,
        "packages": reqs,
        "kind": kind,
        "route": kind,
        "refusal": None,
        "reason": manager.get("reason"),
        "cwd": None,
        "manifest": None,
        "project": None,
        "user": None,
    }

    def user_plan() -> dict:
        argv = [python, "-m", "pip", "install", "--user", *up, *reqs]
        base = user_base or (os.path.join(home, ".local") if home else "~/.local")
        return {"argv": argv, "command": display(argv, home), "tool": "pip install", "target": {"path": _short(base, home, None), "how": "pip --user"}}

    if user:
        if externally_managed:
            return {**out, **user_plan(), "ok": False, "route": None, "refusal": "external"}
        if not (has_pip and user_site):
            return {**out, **user_plan(), "ok": False, "route": None, "refusal": "readonly"}
        return {**out, **user_plan(), "route": "user"}

    target = {"path": _short(prefix, home, root), "how": kind}
    if kind == "uv":
        argv = [str(exe), "pip", "install", "--python", python, *up, *reqs]
        out.update(argv=argv, command=display(argv, home, "uv"), tool="uv pip install")
    elif kind in ("conda", "pip"):
        argv = [python, "-m", "pip", "install", *up, *reqs]
        out.update(argv=argv, command=display(argv, home), tool="pip install")
        if kind == "conda":
            target["how"] = "conda, with pip"
    elif kind == "pixi":
        project, manifest = _pixi_project(prefix) or (os.path.dirname(prefix), os.path.join(os.path.dirname(prefix), "pixi.toml"))
        # pixi add pins what it adds in the manifest and installs it (no --upgrade: add updates an existing pin)
        argv = [str(exe), "add", "--pypi", "--manifest-path", manifest, *reqs]
        out.update(argv=argv, command=display(argv, home, "pixi"), tool="pixi add", cwd=project, manifest=_short(manifest, home, None), project=_short(project, home, None))
    else:
        argv = ["python", "-m", "pip", "install", *up, *reqs]
        out.update(argv=argv, command=display(argv, home), tool="pip install")
    out["target"] = target

    if externally_managed:
        return {**out, "ok": False, "route": None, "refusal": "external"}
    if kind == "none":
        return {**out, "ok": False, "route": None, "refusal": "none"}
    writable = _writable(purelib) and (scripts is None or not os.path.exists(scripts) or _writable(scripts))
    if kind == "pixi":
        writable = writable and _writable(out["cwd"]) and (not os.path.exists(os.path.join(out["cwd"], "pixi.lock")) or _writable(os.path.join(out["cwd"], "pixi.lock")))
    if not writable:
        if has_pip and user_site and kind != "pixi":
            u = user_plan()
            return {**out, "ok": False, "route": None, "refusal": "readonly-user", "user": {"command": u["command"], "target": u["target"], "tool": u["tool"]}}
        return {**out, "ok": False, "route": None, "refusal": "readonly"}
    return out


def this_environment() -> dict:
    """plan()'s environment parameters for this interpreter (the kernel's)."""
    import site
    import sysconfig

    from .pkgmgr import _externally_managed, _pip_importable, detect_package_manager
    from pathlib import Path

    paths = sysconfig.get_paths()
    try:
        user_base = site.getuserbase()
    except Exception:  # noqa: BLE001
        user_base = None
    return {
        "manager": detect_package_manager(sys.prefix, os.environ),
        "python": sys.executable,
        "prefix": sys.prefix,
        "purelib": paths.get("purelib") or sys.prefix,
        "scripts": paths.get("scripts"),
        "home": os.path.expanduser("~"),
        "user_base": user_base,
        "user_site": bool(site.ENABLE_USER_SITE),
        "has_pip": _pip_importable(),
        "externally_managed": _externally_managed(Path(sys.prefix)),
    }


# ---------------------------------------------------------------- running it


def child_env(base: Mapping[str, str] | None = None) -> dict:
    env = dict(os.environ if base is None else base)
    for k in _SECRET_ENV:
        env.pop(k, None)
    env.update(_QUIET_ENV)
    return env


def _kill_tree(proc: subprocess.Popen) -> None:
    """End the process group the manager leads (started in a session of its own): SIGTERM, then SIGKILL."""

    def send(sig) -> None:
        try:
            if os.name == "posix":
                os.killpg(proc.pid, sig)
            elif sig == signal.SIGTERM:
                proc.terminate()
            else:
                proc.kill()
        except OSError:  # gone already
            pass

    send(signal.SIGTERM)
    try:
        proc.wait(KILL_GRACE)
    except subprocess.TimeoutExpired:
        pass
    # the group may outlive its leader (a build backend pip started): SIGKILL whatever is left
    send(signal.SIGKILL if os.name == "posix" else signal.SIGTERM)
    try:
        proc.wait(KILL_GRACE)
    except subprocess.TimeoutExpired:
        pass


def run(
    argv: list[str],
    on_line: Callable[[str], None],
    *,
    cwd: str | None = None,
    env: Mapping[str, str] | None = None,
    timeout: float = INSTALL_TIMEOUT,
    idle_timeout: float = IDLE_TIMEOUT,
) -> tuple[int, list[str]]:
    """Run ``argv`` (no shell), each output line (stdout and stderr together, credentials stripped) to ``on_line`` as
    it comes. ``(exit code, lines)``. A KeyboardInterrupt (Cancel) or a timeout ends the process group and is raised
    again (TimeoutError for the timeouts)."""
    import queue
    import threading

    proc = subprocess.Popen(
        argv,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        cwd=cwd,
        env=child_env(env),
        start_new_session=(os.name == "posix"),
        bufsize=0,
    )
    q: queue.Queue = queue.Queue()

    def pump() -> None:
        try:
            for raw in iter(proc.stdout.readline, b""):
                q.put(raw)
        finally:
            q.put(None)

    threading.Thread(target=pump, name="sclab-web-install-output", daemon=True).start()
    lines: list[str] = []
    start = last = time.monotonic()
    try:
        while True:
            try:
                raw = q.get(timeout=0.2)
            except queue.Empty:
                now = time.monotonic()
                if now - start > timeout or now - last > idle_timeout:
                    raise TimeoutError(f"The install took too long · stopped after {int(now - start)} s") from None
                continue
            if raw is None:
                break
            last = time.monotonic()
            # a progress bar redraws with \r: its last state
            text = strip_credentials(raw.decode("utf-8", "replace").rstrip("\r\n").split("\r")[-1]).rstrip()
            if not text:
                continue
            lines.append(text)
            if len(lines) > MAX_LINES:
                del lines[: len(lines) - MAX_LINES]
            on_line(text)
        code = proc.wait()
    except BaseException:
        _kill_tree(proc)
        raise
    finally:
        if proc.stdout:
            proc.stdout.close()
    return code, lines


_ERR = re.compile(r"\berror\b|\bfailed\b|×|✗|^\s*╰─▶", re.I)


def last_error(lines: list[str], code: int) -> str:
    """The line to show for a failed install: the last one that names an error, else the last line."""
    for line in reversed(lines):
        if _ERR.search(line):
            return line.strip().lstrip("×✗╰─▶ ").strip() or line.strip()
    return lines[-1].strip() if lines else f"exit code {code}"


# ---------------------------------------------------------------- what changed


def distributions() -> dict[str, str]:
    """Installed distributions of this interpreter: canonical name -> version."""
    import importlib
    from importlib import metadata

    importlib.invalidate_caches()
    out: dict[str, str] = {}
    for d in metadata.distributions():
        try:
            name = d.metadata["Name"]
        except Exception:  # noqa: BLE001
            continue
        if name:
            out.setdefault(canon(name), d.version)
    return out


def _top_levels() -> dict[str, set[str]]:
    """canonical distribution name -> its top-level import names."""
    from importlib import metadata

    out: dict[str, set[str]] = {}
    try:
        for mod, dists in metadata.packages_distributions().items():
            for d in dists:
                out.setdefault(canon(d), set()).add(mod)
    except Exception:  # noqa: BLE001
        pass
    return out


def needs_restart(before: Mapping[str, str], after: Mapping[str, str], modules: Iterable[str] | None = None, tops: Mapping[str, set] | None = None) -> list[str]:
    """Distributions the install changed (a new version, or new) whose modules this process has imported already: the
    running kernel keeps the old code until it restarts."""
    loaded = set(sys.modules if modules is None else modules)
    tops = _top_levels() if tops is None else tops
    changed = [d for d, v in after.items() if before.get(d) != v]
    return sorted(d for d in changed if any(m in loaded for m in (tops.get(d) or {d.replace("-", "_")})))


def _add_user_site() -> None:
    """After an install into the user site: make it importable in this process (it may not have existed at start)."""
    import site

    try:
        p = site.getusersitepackages()
    except Exception:  # noqa: BLE001
        return
    if p and os.path.isdir(p) and p not in sys.path:
        site.addsitedir(p)


def install(
    the_plan: dict,
    on_line: Callable[[str], None],
    *,
    env: Mapping[str, str] | None = None,
    timeout: float = INSTALL_TIMEOUT,
    idle_timeout: float = IDLE_TIMEOUT,
    snapshot: Callable[[], dict] = distributions,
) -> dict:
    """Run a plan that is ``ok``. ``{packages, route, command, restart: [dist], changed: {dist: version}, seconds}``;
    InstallFailed (the last error line) when the manager fails; InstallRefused for a refused plan."""
    if not the_plan.get("ok"):
        raise InstallRefused(the_plan.get("refusal") or "refused")
    before = snapshot()
    t0 = time.monotonic()
    code, lines = run(the_plan["argv"], on_line, cwd=the_plan.get("cwd"), env=env, timeout=timeout, idle_timeout=idle_timeout)
    if code != 0:
        raise InstallFailed(strip_credentials(last_error(lines, code)))
    if the_plan.get("route") == "user":
        _add_user_site()
    after = snapshot()
    return {
        "packages": the_plan["packages"],
        "route": the_plan["route"],
        "command": the_plan["command"],
        "changed": {d: v for d, v in after.items() if before.get(d) != v},
        "restart": needs_restart(before, after),
        "seconds": round(time.monotonic() - t0, 2),
    }


# ---------------------------------------------------------------- RPC (kernel.register adds these)

# why rpc_install refuses, in the words of the app's install dialog (packages.svelte.ts refusalText)
_REFUSALS = {
    "external": "this Python is managed by the system · use a virtual environment or ask the administrator",
    "readonly": "the environment is read-only · ask the administrator to add it",
    "readonly-user": "the environment is read-only · install into your home folder instead",
    "none": "no package manager found · install it from a terminal",
}

# features whose packages pip can't make work alone (they need R): their commands are shown, never run from the app
NOT_FROM_APP = frozenset({"rpy2", "anndata2ri"})


def offerable() -> dict:
    """The features the app may install into the kernel (rpc.S.installable): sclab's optional features whose packages
    are all pip-installable on their own (R's bridge needs R)."""
    from sclab._compat import FEATURES

    return {
        name: {"packages": list(f.pip), "bytes": 0}
        for name, f in FEATURES.items()
        if f.pip and not (set(f.pip) & NOT_FROM_APP)
    }


def _feature_packages(feature: str) -> list[str]:
    """A feature's pip names that are missing here (all of them when none is)."""
    from . import rpc

    info = rpc.S.installable.get(feature)
    if info is None:
        raise BadRequirement(f"{feature} can't be installed from the app")
    pips = list(info.get("packages") or [])
    missing = [p for p in pips if rpc._version(p) is None]
    return missing or pips


def _resolve(feature: str | None, packages: list | None) -> list[str]:
    if packages:
        if not isinstance(packages, list):
            raise BadRequirement("packages must be a list")
        return list(packages)
    if feature:
        return _feature_packages(str(feature))
    raise BadRequirement("No packages to install")


def rpc_plan(feature: str | None = None, packages: list | None = None, upgrade: bool = False, user: bool = False) -> dict:
    """packages.plan: what packages.install with the same params would run, or why it can't (nothing runs)."""
    from . import kernel

    reqs = _resolve(feature, packages)
    p = plan(reqs, upgrade=bool(upgrade), user=bool(user), root=kernel._root(), **this_environment())
    p.pop("argv", None)
    p.pop("cwd", None)
    return {**p, "packages": [strip_credentials(r) for r in p["packages"]], "feature": feature}


def rpc_install(feature: str | None = None, packages: list | None = None, upgrade: bool = False, user: bool = False) -> dict:
    """packages.install in a kernel: run the plan, the manager's output as this call's log events; then, for a
    feature, rebuild the session so its steps become available (rpc.packages_installed). ``{feature, installed: true,
    packages, route, command, changed, restart, version, seconds}``: ``restart`` lists what was imported already (a
    kernel restart makes it take effect); ``version`` is the feature's own package's version now."""
    from . import kernel, rpc

    reqs = _resolve(feature, packages)
    p = plan(reqs, upgrade=bool(upgrade), user=bool(user), root=kernel._root(), **this_environment())
    if not p["ok"]:
        raise InstallRefused(f"Can't install here · {_REFUSALS.get(p['refusal'], p['refusal'])}")
    prog = rpc.S.progress
    if prog is not None:
        prog(strip_credentials(f"Installing {feature or ', '.join(reqs)}"))

    def line(text: str) -> None:
        sys.stdout.write(text + "\n")  # the call's stdout: a log event per line (kernel._LogWriter)

    out = install(p, line)
    sys.stdout.flush()
    version = None
    if feature:
        rpc.packages_installed(str(feature))
        pips = list((rpc.S.installable.get(feature) or {}).get("packages") or [])
        own = next((n for n in pips if canon(n) == canon(feature)), pips[0] if pips else None)
        version = rpc._version(own) if own else None
    return {"feature": feature, "installed": True, "version": version, **out, "packages": [strip_credentials(r) for r in out["packages"]]}
