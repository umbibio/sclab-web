"""Plugins: third-party packages that add steps to the app (docs/contracts/plugins.md).

A plugin is a Python distribution with an entry point in the group ``sclab_web.plugins``::

    [project.entry-points."sclab_web.plugins"]
    celltypist = "sclab_celltypist"             # a module: importing it registers its steps
    # celltypist = "sclab_celltypist:register"  # or a function, called with no arguments

Loading it registers its steps with sclab's public API (``sclab.methods.register_sclab_method`` on a subclass of
``sclab.dataset.processor.step.ProcessorStepBase``): sclab knows nothing about the plugin, and its steps are listed,
run, recorded and turned into code as sclab's own. :func:`load` loads every entry point once per process, before the
first Session builds its steps (rpc calls it from env.info, which both hosts call at boot, and before each Session).

A broken plugin does not break the app: an entry point that raises, a step whose name or description another step has,
or a step whose schema is not plain data is reported (:func:`info`: ``error``; the traceback on stderr, which the app's
Log shows) and what it registered is taken out of sclab's registry. A step constructor that raises something other
than ImportError (sclab lists only those as unavailable; any other would stop every Session from building) is made to
raise :class:`PluginError`, an ImportError: the step is listed as unavailable with the error as its reason.

``SCLAB_WEB_NO_PLUGINS=1`` skips loading them (a plugin that hangs or crashes Python on import).

Kept free of JS/Pyodide imports: the same code runs in the browser (packages installed with micropip carry their
entry points too) and in a Jupyter kernel.
"""

from __future__ import annotations

import functools
import json
import os
import sys
import traceback

GROUP = "sclab_web.plugins"

# the steps every ProcessorCore adds itself (the history's and the codegen's names): a plugin step can't take them
_RESERVED = {"filter_rows", "apply_label", "drop_columns", "add_column", "set_categories", "load", "merge"}

# appended to the reason of a plugin step that is unavailable for a missing package (a sclab Missing, which carries the
# pip names it needs): the app links the words to Settings → Packages (state/reasonLinks.ts), which lists the command
INSTALL_HINT = "install it in Settings → Packages"

_plugins: list[dict] | None = None  # the plugins loaded, once per process (see load)
_classes: dict[str, list] = {}  # "<package>:<entry point>" -> the step classes it registered


class PluginError(ImportError):
    """A plugin step that failed to build. An ImportError, so that sclab lists the step as unavailable (with this as
    its reason) instead of failing the whole Session."""


def _registered() -> list:
    """Every step class sclab has registered (LazyStep entries unloaded)."""
    from sclab._methods_registry import get_sclab_methods

    return [m for methods in get_sclab_methods(load=False).values() for m in methods]


def _unregister(steps: list) -> None:
    """Take ``steps`` out of sclab's registry (a plugin that failed half way, or a step that can't be listed).
    sclab has no public way to: its registry dict is changed in place."""
    from sclab._methods_registry import methods_registry

    ids = {id(s) for s in steps}
    for category, methods in list(methods_registry.items()):
        methods[:] = [m for m in methods if id(m) not in ids]
        if not methods:
            del methods_registry[category]


def _reserved() -> set:
    try:
        from sclab.dataset.processor._column_edit import EDITS

        return _RESERVED | set(EDITS)
    except ImportError:
        return set(_RESERVED)


def _problem(step, taken: set) -> str | None:
    """Why ``step`` can't be listed next to the others, or None. Raises if its schema can't be built."""
    from sclab.dataset.processor.schema import step_schema

    name, description = getattr(step, "name", None), getattr(step, "description", None)
    if not isinstance(name, str) or not name or not isinstance(description, str) or not description:
        return "Step has no name or description"
    for key in (name, description):
        if key in taken:
            return f"Step name already used · {key}"
    if getattr(step, "params", None) is not None:  # notebook-only steps (no params) are listed as unavailable
        json.dumps(step_schema(step))
    return None


def _guard(step, plugin: str) -> None:
    """Make the step's constructor raise PluginError for anything but an ImportError (see the module doc), and its
    ``unavailable`` reason for a missing package end with :data:`INSTALL_HINT`."""
    if not isinstance(step, type) or "_sclab_web_guarded" in vars(step):  # a LazyStep: built in a notebook only
        return
    unavailable = step.unavailable

    @functools.wraps(unavailable)
    def with_hint(self, params):
        reason = unavailable(self, params)
        needs = getattr(reason, "needs", None)
        if reason and needs and INSTALL_HINT not in reason:
            from sclab._compat import Missing

            return Missing(f"{reason} · {INSTALL_HINT}", needs)
        return reason

    step.unavailable = with_hint
    init = step.__init__

    @functools.wraps(init)
    def __init__(self, *args, **kwargs):
        try:
            init(self, *args, **kwargs)
        except ImportError:
            raise
        except Exception as e:
            raise PluginError(f"{plugin} · {type(e).__name__}: {e}") from e

    step.__init__ = __init__
    step._sclab_web_guarded = True


def _step_info(step) -> dict:
    from sclab.dataset.processor.schema import step_category, step_title

    return {"name": step.name, "title": step_title(step), "category": step_category(step)}


def _first_line(e: BaseException) -> str:
    return f"{type(e).__name__}: {e}".strip().split("\n")[0][:200]


def _module_of(step) -> str:
    path = getattr(step, "path", None)  # a LazyStep: "module:Class"
    return path.partition(":")[0] if isinstance(path, str) else getattr(step, "__module__", "") or ""


def _load_one(ep) -> dict:
    dist = getattr(ep, "dist", None)
    package = getattr(dist, "name", None) or None
    out = {"name": ep.name, "package": package, "version": getattr(dist, "version", None), "steps": [], "error": None}
    label = package or ep.name
    ids = {id(s) for s in _registered()}
    new: list = []
    try:
        obj = ep.load()
        if callable(obj) and not isinstance(obj, type):
            obj()
        # what loading it registered; and the steps of its package registered before (imported earlier, e.g. in a
        # notebook in the kernel): theirs too
        root = ep.module.split(".")[0]
        root = None if root == "sclab" else root  # never sclab's own steps
        claimed = {id(s) for steps in _classes.values() for s in steps}
        new = [
            s
            for s in _registered()
            if id(s) not in ids or (id(s) not in claimed and _module_of(s).split(".")[0] == root)
        ]
        taken = _reserved() | {k for s in _registered() if s not in new for k in (s.name, s.description)}
        for step in new:
            if reason := _problem(step, taken):
                raise ValueError(reason)
            taken.update({step.name, step.description})
        for step in new:
            _guard(step, label)
        out["steps"] = [_step_info(s) for s in new]
        _classes[f"{label}:{ep.name}"] = new
    except (Exception, SystemExit) as e:  # noqa: BLE001 - any failure of a third-party package is reported, not raised
        _unregister(new or [s for s in _registered() if id(s) not in ids])
        out["error"] = _first_line(e)
        print(f"Plugin {label} failed · {out['error']}", file=sys.stderr)
        traceback.print_exc(file=sys.stderr)
    return out


def load() -> list[dict]:
    """Load every ``sclab_web.plugins`` entry point (once per process; later calls return the same list). Per plugin:
    ``name`` (the entry point's), ``package`` and ``version`` (its distribution's), ``steps`` (``name``, ``title``,
    ``category`` of each step it registered) and ``error`` (None, or why it was not loaded). :func:`info` adds ``needs``."""
    global _plugins
    if _plugins is not None:
        return _plugins
    _plugins = []
    if os.environ.get("SCLAB_WEB_NO_PLUGINS"):
        return _plugins
    from importlib.metadata import entry_points

    try:
        eps = sorted(entry_points(group=GROUP), key=lambda ep: (ep.name, ep.value))
    except Exception as e:  # noqa: BLE001 - broken metadata of some installed distribution
        print(f"Plugins not loaded · {_first_line(e)}", file=sys.stderr)
        return _plugins
    for ep in eps:
        _plugins.append(_load_one(ep))
    return _plugins


def _needs(plugin: dict, label: str) -> list[str]:
    """The pip names the plugin's steps miss (the ``needs`` of a sclab ``Missing`` as their ``unavailable`` returns it
    for default params, which must not depend on the data), in order, once: what Settings → Packages offers to copy."""
    out: list[str] = []
    for step in _classes.get(f"{label}:{plugin['name']}", []):
        if not isinstance(step, type):
            continue
        try:
            reason = step.unavailable(object.__new__(step), {})
        except Exception:  # noqa: BLE001 - a step that needs its constructor's state: nothing to say
            continue
        out += [n for n in getattr(reason, "needs", None) or [] if n not in out]
    return out


def info() -> list[dict]:
    """:func:`load`'s list, as plain data (copies), with ``needs``: the packages its steps miss (see :func:`_needs`;
    checked on every call, installing one shows up at once)."""
    return [
        {**p, "steps": [dict(s) for s in p["steps"]], "needs": _needs(p, p["package"] or p["name"])}
        for p in load()
    ]


def reset() -> None:
    """Unregister the plugins' steps, forget them and drop their packages from ``sys.modules``, so that the next
    :func:`load` imports them again and their steps are registered again (tests). Sessions built before keep their
    steps."""
    global _plugins
    roots = set()
    for steps in _classes.values():
        roots |= {_module_of(step).partition(".")[0] for step in steps} - {"", "sclab"}
        _unregister(steps)
    for name in [m for m in sys.modules if m.partition(".")[0] in roots]:
        del sys.modules[name]
    _classes.clear()
    _plugins = None
