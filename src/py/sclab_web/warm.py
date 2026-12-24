"""Warm-up of dataset.open's imports after boot, one module at a time, in the idle time before the first open.

The order is the open's own (npm run time:open), dependencies first, so each step imports one package's own modules
and a request waits at most for the step in progress. A module already in ``sys.modules`` costs nothing: an open
that runs mid-warm-up imports the rest itself and the later steps are no-ops. Quiet: a step's output and warnings are
dropped (nothing reaches the app's logs), a failed import is skipped.

The Pyodide worker runs ``step`` between requests (src/lib/backend/pyodide/warmup.ts); a kernel runs
``start_in_loop`` after env.info, one step per callback of the kernel's event loop (comm messages run in between)."""

from __future__ import annotations

import contextlib
import importlib
import io
import sys
import time
import warnings

#: the step that runs ``sclab.warm_imports("core")`` (not a module name)
CORE = "warm_imports(core)"

MODULES = (
    "gzip",
    "dateutil",
    "pytz",
    "pandas",
    "h5py",
    "yaml",
    "numcodecs",
    "zarr",
    "natsort",
    "pydantic",
    "pydantic_settings",
    "anndata",
    "sclab.io:read_adata",  # sclab dev76: `import sclab.io` is light, its readers load on first use
    "sclab.session",
    "sclab.workflows",
    "sclab.methods",
    CORE,  # whatever else sclab says building a Session imports
)

# the last start_in_loop: modules imported, seconds from start to end (None while running)
STATE: dict = {"started": False, "modules": 0, "seconds": None}


def step(name: str) -> float:
    """Import the module ``name`` quietly, or "module:attribute" (a lazy module's attribute: what it loads), or
    :data:`CORE`; the seconds it took (0 when it failed, or the module ``name`` was imported already)."""
    module, _, attr = name.partition(":")
    if name in sys.modules:
        return 0.0
    t0 = time.perf_counter()
    try:
        with (
            warnings.catch_warnings(),
            contextlib.redirect_stdout(io.StringIO()),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            warnings.simplefilter("ignore")
            if name == CORE:
                importlib.import_module("sclab").warm_imports("core")
            else:
                loaded = importlib.import_module(module)
                if attr:
                    getattr(loaded, attr)
    except (Exception, KeyboardInterrupt):  # noqa: BLE001 - optional or broken: the open reports it
        return 0.0
    return time.perf_counter() - t0


def start_in_loop() -> bool:
    """Kernel: the warm-up on the running event loop, a step per callback (once per process). False without a running
    loop or when started already."""
    import asyncio

    if STATE["started"]:
        return False
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return False
    STATE["started"] = True
    names = [n for n in MODULES if n not in sys.modules]
    t0 = time.perf_counter()

    def tick() -> None:
        while names:
            name = names.pop(0)
            if name not in sys.modules:
                step(name)
                STATE["modules"] += 1
                break
        if names:
            loop.call_soon(tick)
        else:
            STATE["seconds"] = time.perf_counter() - t0

    loop.call_soon(tick)
    return True
