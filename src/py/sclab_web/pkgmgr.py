"""Which package manager owns the kernel's Python environment (detection only; nothing is installed).

Later installs into a kernel must go through the environment's own tool: ``pixi add``, ``mamba``/``conda install``,
``uv pip install --python <exe>`` or ``python -m pip install``. ``detect_package_manager`` is pure (every input is a
parameter) so it can be tested on temp prefix layouts.
"""

from __future__ import annotations

import glob
import os
import shutil
import sys
from pathlib import Path
from typing import Callable, Mapping


def _result(kind: str, exe: str | None, prefix: str, reason: str | None = None) -> dict:
    out = {"kind": kind, "exe": exe, "prefix": prefix}
    if reason:
        out["reason"] = reason
    return out


def _in_pixi_env(prefix: Path) -> bool:
    parts = prefix.parts
    return any(a == ".pixi" and b == "envs" for a, b in zip(parts, parts[1:]))


def _uv_venv(prefix: Path) -> bool:
    """A venv made by uv: its pyvenv.cfg has a ``uv = <version>`` line."""
    try:
        text = (prefix / "pyvenv.cfg").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return False
    for line in text.splitlines():
        key, sep, _ = line.partition("=")
        if sep and key.strip().lower() == "uv":
            return True
    return False


def _externally_managed(prefix: Path) -> bool:
    """PEP 668 marker, in the prefix or in its Python's standard library folder (a system Python)."""
    if (prefix / "EXTERNALLY-MANAGED").exists():
        return True
    return bool(glob.glob(str(prefix / "lib" / "python3*" / "EXTERNALLY-MANAGED")))


def _pip_importable() -> bool:
    import importlib.util

    try:
        return importlib.util.find_spec("pip") is not None
    except (ImportError, ValueError):
        return False


def detect_package_manager(
    prefix: str | os.PathLike | None = None,
    env: Mapping[str, str] | None = None,
    which: Callable[[str], str | None] = shutil.which,
    has_pip: Callable[[], bool] = _pip_importable,
) -> dict:
    """``{"kind": "uv" | "conda" | "pixi" | "pip" | "none", "exe": str | None, "prefix": str, "reason"?: str}``.

    ``prefix``: the kernel interpreter's ``sys.prefix``; ``env``: environment variables (``os.environ``);
    ``which``: executable lookup on PATH; ``has_pip``: whether ``python -m pip`` imports.
    Order: pixi, conda, uv, then pip; ``none`` (with a ``reason``) when the environment's tool can't be used.
    ``exe`` is the tool's path (pip: the interpreter, run as ``-m pip``).
    """
    prefix = str(sys.prefix if prefix is None else prefix)
    env = os.environ if env is None else env
    p = Path(prefix)

    if _in_pixi_env(p):
        exe = which("pixi")
        if exe:
            return _result("pixi", exe, prefix)
        return _result("none", None, prefix, "pixi environment, pixi not on PATH")

    if (p / "conda-meta").is_dir():
        for var, names in (("MAMBA_EXE", ("mamba", "micromamba")), ("CONDA_EXE", ("conda",))):
            exe = env.get(var)
            if exe and os.path.isfile(exe):
                return _result("conda", exe, prefix)
            for name in names:
                exe = which(name)
                if exe:
                    return _result("conda", exe, prefix)
        return _result("none", None, prefix, "conda environment, no conda, mamba or micromamba found")

    if _uv_venv(p):
        exe = which("uv")
        if exe:
            return _result("uv", exe, prefix)
        if has_pip():
            return _result("pip", sys.executable, prefix)
        return _result("none", None, prefix, "uv environment, uv not on PATH")

    if _externally_managed(p):
        return _result("none", None, prefix, "system Python (externally managed): use a virtual environment")
    if has_pip():
        return _result("pip", sys.executable, prefix)
    return _result("none", None, prefix, "pip not installed")
