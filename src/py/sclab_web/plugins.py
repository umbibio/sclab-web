"""Plugins: third-party packages that add steps to the app (docs/contracts/plugins.md).

A plugin is a Python distribution with an entry point in the group ``sclab_web.plugins``::

    [project.entry-points."sclab_web.plugins"]
    celltypist = "sclab_celltypist"             # a module: importing it registers its steps
    # celltypist = "sclab_celltypist:register"  # or a function, called with no arguments

Loading it registers its steps with sclab's public API (``sclab.methods.register_step`` on a subclass of
``sclab.dataset.processor.step.ProcessorStepBase``): sclab knows nothing about the plugin, and its steps are listed,
run, recorded and turned into code as sclab's own. :func:`load` loads every entry point once per process, before the
first Session builds its steps (rpc calls it from env.info, which both hosts call at boot, and before each Session).

A broken plugin does not break the app: an entry point that raises, a step whose name or description another step has
(sclab's ``register_step`` refuses it; sclab-web also refuses the names of the built-in column edits), or a step whose
schema is not plain data is reported (:func:`info`: ``error``; the traceback on stderr, which the app's Log shows) and
what it registered is taken out of sclab's registry (``sclab.methods.unregister_step``). A step whose constructor
raises is listed by sclab as unavailable with the reason "Type: message".

``SCLAB_WEB_NO_PLUGINS=1`` skips loading them (a plugin that hangs or crashes Python on import).

:func:`reload` (plugins.reload, kernel only) loads them again without a restart: what each registered with sclab is
taken out, its modules are dropped from ``sys.modules`` and the entry points are discovered anew, so a plugin installed,
removed or edited since (``pip install -e``) shows up.

Kept free of JS/Pyodide imports: the same code runs in the browser (packages installed with micropip carry their
entry points too) and in a Jupyter kernel.
"""

from __future__ import annotations

import functools
import hashlib
import importlib
import importlib.machinery
import importlib.util
import json
import linecache
import os
import re
import site
import sys
import traceback
from importlib import metadata
from urllib.parse import urlsplit
from urllib.request import url2pathname

GROUP = "sclab_web.plugins"

# History entries that are not steps: a plugin step can't take these names either (nor sclab's reserved steps')
_ENTRIES = {"load", "merge"}

# appended to the reason of a plugin step that is unavailable for a missing package (a sclab Missing, which carries the
# pip names it needs): the app links the words to Settings → Packages (state/reasonLinks.ts), which lists the command
INSTALL_HINT = "install it in Settings → Packages"

_plugins: list[dict] | None = None  # the plugins loaded, once per process (see load)
_classes: dict[str, list] = {}  # "<package>:<entry point>" -> the step classes it registered
# the same keys -> what a reload undoes: {"prefixes": its module names, "dirs": an editable install's folder,
# "registered": [(registry, key, the entry before, its entry)], "descriptions": of its steps (their code generators),
# "digest": of its sources when loaded}
_records: dict[str, dict] = {}
_MISSING = object()


def _registered() -> list:
    """Every step class sclab has registered (LazyStep entries unloaded)."""
    from sclab.methods import registered_steps

    return [m for methods in registered_steps(load=False).values() for m in methods]


def _unregister(steps: list) -> None:
    """Take ``steps`` out of sclab's registry (a plugin that failed half way, or a step that can't be listed)."""
    from sclab.methods import unregister_step

    for step in steps:
        try:  # a class by its path; a LazyStep (not imported) by its name, unique in the registry
            unregister_step(step if isinstance(step, type) else step.name)
        except KeyError:  # not (or no longer) registered
            pass


def _reserved() -> set:
    """The names no plugin step can take: the steps every Session adds itself, and :data:`_ENTRIES`."""
    from sclab.methods import list_steps

    return _ENTRIES | {s["name"] for s in list_steps() if s["reserved"]}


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


def _guard(step) -> None:
    """Make the step's ``unavailable`` reason for a missing package end with :data:`INSTALL_HINT`."""
    if not isinstance(step, type) or "_sclab_web_guarded" in vars(step):  # a LazyStep: built in a notebook only
        return
    unavailable = step.unavailable

    @functools.wraps(unavailable)
    def with_hint(self, params):
        reason = unavailable(self, params)
        needs = getattr(reason, "needs", None)
        if reason and needs and INSTALL_HINT not in reason:
            from sclab import Missing

            return Missing(f"{reason} · {INSTALL_HINT}", needs)
        return reason

    step.unavailable = with_hint
    step._sclab_web_guarded = True


def _step_info(step) -> dict:
    from sclab.dataset.processor.schema import step_category, step_title

    return {"name": step.name, "title": step_title(step), "category": step_category(step)}


# sclab's register_step refusing a step whose name or description another class has
_TAKEN = re.compile(r"the (?:name|description) '(.+?)' is already registered by")


def _first_line(e: BaseException) -> str:
    if isinstance(e, ValueError) and (m := _TAKEN.search(str(e))):
        return f"ValueError: Step name already used · {m.group(1)}"
    return f"{type(e).__name__}: {e}".strip().split("\n")[0][:200]


def _module_of(step) -> str:
    path = getattr(step, "path", None)  # a LazyStep: "module:Class"
    return path.partition(":")[0] if isinstance(path, str) else getattr(step, "__module__", "") or ""


# ---------------------------------------------------------------- what is a plugin's (for reload)


def _registries() -> dict[str, dict]:
    """sclab's registries (besides the steps') a plugin writes to on import: name -> {key: entry}, copies, from sclab's
    public listings. Result viewers have none: sclab's own dict, only read. Code generators have none either: a reload
    takes out those of the plugin's steps (:func:`_unregister_codegen`)."""
    from sclab import citations, plot_presets, resources, workflows
    from sclab.dataset.processor import viewers
    from sclab.io import readers

    def registered(kind: str) -> dict:
        return {r["suffix"]: r for r in readers(kind) if r["plugin"] != "sclab"}

    return {
        "reader": registered("adata"),
        "table_reader": registered("table"),
        "resource": {r["name"]: r for r in resources.available()},
        "plot_preset": {p["name"]: p for p in plot_presets.available()},
        "citation": citations.registered(),
        "workflow": {k: (wf.to_toml(), wf.plugin) for k, wf in workflows.builtin().items() if wf.plugin},
        "viewer": dict(viewers._registered),
    }


def _owner(registry: str, value) -> str:
    """The module (or package) a registry entry comes from, '' when it can't be told."""
    if registry in ("reader", "table_reader", "resource", "plot_preset"):
        out = value["plugin"]
    elif registry == "workflow":
        out = value[1]
    elif registry == "viewer":
        out = getattr(value.fn, "__module__", "")
    else:  # citation: sclab's listing doesn't say
        out = ""
    return out if isinstance(out, str) else ""


def _delete(registry: str, key) -> None:
    from sclab import citations, plot_presets, resources, workflows
    from sclab.io import unregister_reader
    from sclab.methods import unregister_viewer

    if registry in ("reader", "table_reader"):
        unregister_reader(key, kind="adata" if registry == "reader" else "table")
    elif registry == "resource":
        resources.unregister(key)
    elif registry == "plot_preset":
        plot_presets.unregister(key)
    elif registry == "citation":
        citations.unregister(key)  # the reference too
    elif registry == "workflow":
        workflows.unregister(key)
    else:  # viewer: (step, name)
        unregister_viewer(*key)


def _unregister_codegen(descriptions) -> None:
    """Take out the code generators registered for the steps ``descriptions`` (sclab's own stay, or come back)."""
    from sclab.dataset.processor.codegen import unregister_step_codegen

    for description in descriptions:
        try:
            unregister_step_codegen(description)
        except KeyError:  # none, or sclab's
            pass


def _protected(module: str) -> bool:
    """Never dropped: sclab's, sclab-web's (under whatever name the app loaded it) and the standard library's."""
    root = module.partition(".")[0]
    return root in ("sclab", "sclab_web", __name__.partition(".")[0], "__main__", "__mp_main__") or root in sys.stdlib_module_names


def _under(module: str, prefixes) -> bool:
    return any(module == p or module.startswith(p + ".") for p in prefixes)


def _canon(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def _editable_dir(dist) -> str | None:
    """The project folder of an editable install (direct_url.json, PEP 610), else None."""
    try:
        data = json.loads(dist.read_text("direct_url.json") or "null")
        if data["dir_info"]["editable"]:
            return os.path.realpath(url2pathname(urlsplit(data["url"]).path))
    except Exception:  # noqa: BLE001 - not a direct install, or not editable
        pass
    return None


def entry_point_names(distribution: str) -> list[str]:
    """The plugin entry points the installed ``distribution`` declares."""
    try:
        eps = metadata.distribution(distribution).entry_points
    except metadata.PackageNotFoundError:
        return []
    return sorted(ep.name for ep in eps if ep.group == GROUP)


def distribution_info(distribution: str) -> dict:
    """``{name, version, editable, entry_points}`` of an installed distribution."""
    d = metadata.distribution(distribution)
    return {
        "name": d.metadata["Name"],
        "version": d.version,
        "editable": _editable_dir(d) is not None,
        "entry_points": entry_point_names(distribution),
    }


def _shipped(dist) -> set[str]:
    """The module names of the files the distribution installed (none of an editable install's sources)."""
    out = set()
    for f in (dist.files if dist is not None else None) or []:
        parts = f.parts
        if parts[0] == ".." or parts[0].endswith((".dist-info", ".egg-info", ".data")) or "__pycache__" in parts:
            continue
        if not f.name.endswith((".py", *importlib.machinery.EXTENSION_SUFFIXES)):
            continue
        stem = f.name.partition(".")[0]
        names = parts[:-1] if stem == "__init__" else (*parts[:-1], stem)
        if names and all(n.isidentifier() for n in names) and not names[0].startswith("__editable__"):
            out.add(".".join(names))
    return out


def _prefixes(ep, providers: dict) -> set[str]:
    """The module names (each with its submodules) that are the plugin's: its distribution's packages and the entry
    point's; of a package other distributions put modules in too (a namespace), only its own part."""
    dist = getattr(ep, "dist", None)
    shipped = _shipped(dist)
    top = (dist.read_text("top_level.txt") or "").split() if dist is not None else []
    mine = {m.partition(".")[0] for m in shipped} | {t for t in top if t.isidentifier()}
    own = _canon(getattr(dist, "name", "") or "")
    entry_root = ep.module.partition(".")[0]
    out: set[str] = set()
    for root in mine | {entry_root}:
        if _protected(root):
            continue
        shared = {_canon(d) for d in providers.get(root, [])} - {own}
        module = sys.modules.get(root)
        namespace = module is not None and getattr(module, "__file__", None) is None and hasattr(module, "__path__")
        if not (shared or namespace):
            out.add(root)
            continue
        out.update(m for m in shipped if m != root and _under(m, {root}))
        # the entry point's module there: only the plugin's own (or a distribution that lists no files)
        listed = bool(dist is not None and dist.files)
        if root == entry_root and (not listed or ep.module in shipped):
            top_package = ep.module
            if namespace:  # down to its first package with a file
                parts = ep.module.split(".")
                names = (".".join(parts[: i + 1]) for i in range(len(parts)))
                top_package = next((n for n in names if getattr(sys.modules.get(n), "__file__", None)), ep.module)
            out.add(top_package if not listed or top_package in shipped else ep.module)
    return {p for p in out if not _protected(p)}


def _in_dirs(module, dirs) -> bool:
    path = getattr(module, "__file__", None)
    if not dirs or not isinstance(path, str):
        return False
    path = os.path.realpath(path)
    for d in dirs:
        # (a virtual environment inside the project folder is not the project)
        if path.startswith(d + os.sep) and not {"site-packages", "dist-packages"} & set(path[len(d):].split(os.sep)):
            return True
    return False


def _modules(record: dict) -> list[str]:
    """The imported modules that are the plugin's."""
    return [
        n
        for n, m in list(sys.modules.items())
        if not _protected(n) and (_under(n, record["prefixes"]) or _in_dirs(m, record["dirs"]))
    ]


def _digest(record: dict) -> str:
    h = hashlib.sha256()
    for name in sorted(_modules(record)):
        path = getattr(sys.modules.get(name), "__file__", None)
        if isinstance(path, str) and path.endswith(".py"):
            try:
                with open(path, "rb") as f:
                    h.update(name.encode() + b"\0" + f.read())
            except OSError:
                pass
    return h.hexdigest()


def _snapshot() -> dict | None:
    """The registries (:func:`_registries`), or None when this sclab's can't be read: the plugins load all the same,
    and a reload then leaves their other registrations in place."""
    try:
        return _registries()
    except Exception as e:  # noqa: BLE001 - sclab's internals changed
        print(f"Plugin reload: registrations not tracked · {_first_line(e)}", file=sys.stderr)
        return None


def _record(ep, providers: dict, before: dict | None) -> dict:
    """What loading ``ep`` added: its modules, and what it registered (``before``: the registries' copies, see
    :func:`_snapshot`)."""
    after = _snapshot() if before is not None else None
    registered = [
        (kind, key, before[kind].get(key, _MISSING), value)
        for kind, registry in (after or {}).items()
        for key, value in registry.items()
        if before[kind].get(key, _MISSING) != value
    ]
    try:
        dist = getattr(ep, "dist", None)
        folder = _editable_dir(dist) if dist is not None else None
        record = {"prefixes": _prefixes(ep, providers), "dirs": [folder] if folder else [], "registered": registered}
    except Exception:  # noqa: BLE001 - broken metadata
        record = {"prefixes": set() if _protected(ep.module) else {ep.module}, "dirs": [], "registered": registered}
    record["digest"] = _digest(record)
    return record


def _load_one(ep, providers: dict) -> dict:
    dist = getattr(ep, "dist", None)
    package = getattr(dist, "name", None) or None
    out = {"name": ep.name, "package": package, "version": getattr(dist, "version", None), "steps": [], "error": None,
           "editable": dist is not None and _editable_dir(dist) is not None}
    label = package or ep.name
    ids = {id(s) for s in _registered()}
    before = _snapshot()
    new: list = []
    try:
        obj = ep.load()
        if callable(obj) and not isinstance(obj, type):
            obj()
        # what loading it registered; and the steps of its package registered before (imported earlier, e.g. in a
        # notebook in the kernel): theirs too
        root = ep.module.split(".")[0]
        root = None if _protected(root) else root  # never sclab's own steps, nor sclab-web's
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
            _guard(step)
        out["steps"] = [_step_info(s) for s in new]
        _classes[f"{label}:{ep.name}"] = new
    except (Exception, SystemExit) as e:  # noqa: BLE001 - any failure of a third-party package is reported, not raised
        new = new or [s for s in _registered() if id(s) not in ids]
        _unregister(new)
        out["error"] = _first_line(e)
        print(f"Plugin {label} failed · {out['error']}", file=sys.stderr)
        traceback.print_exc(file=sys.stderr)
    record = _records[f"{label}:{ep.name}"] = _record(ep, providers, before)
    record["descriptions"] = {d for s in new if isinstance(d := getattr(s, "description", None), str)}
    return out


def load() -> list[dict]:
    """Load every ``sclab_web.plugins`` entry point (once per process; later calls return the same list). Per plugin:
    ``name`` (the entry point's), ``package`` and ``version`` (its distribution's), ``steps`` (``name``, ``title``,
    ``category`` of each step it registered), ``error`` (None, or why it was not loaded) and ``editable`` (installed
    with ``pip install -e``). :func:`info` adds ``needs``."""
    global _plugins
    if _plugins is not None:
        return _plugins
    _plugins = []
    if os.environ.get("SCLAB_WEB_NO_PLUGINS"):
        return _plugins
    try:
        eps = sorted(metadata.entry_points(group=GROUP), key=lambda ep: (ep.name, ep.value))
        providers = metadata.packages_distributions() if eps else {}
    except Exception as e:  # noqa: BLE001 - broken metadata of some installed distribution
        print(f"Plugins not loaded · {_first_line(e)}", file=sys.stderr)
        return _plugins
    for ep in eps:
        _add_editable_path(ep)
        _plugins.append(_load_one(ep, providers))
    return _plugins


def _add_editable_path(ep) -> None:
    """An editable install made since this Python started: its .pth file (read at startup only) puts its sources on the
    import path."""
    try:
        dist = ep.dist
        if dist is None or _editable_dir(dist) is None or importlib.util.find_spec(ep.module.partition(".")[0]):
            return
        for f in dist.files or []:
            if len(f.parts) == 1 and f.name.endswith(".pth"):
                site.addpackage(str(f.locate().parent), f.name, None)
    except Exception as e:  # noqa: BLE001 - the import then says what is missing
        print(f"Plugin {ep.name} · {_first_line(e)}", file=sys.stderr)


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


def _unregister_others(record: dict) -> None:
    """Take a plugin's registrations besides its steps out of sclab (its readers, workflows, …)."""
    try:
        for kind, k, previous, value in reversed(record["registered"]):
            current = _registries()[kind]
            if k in current and current[k] == value:
                if previous is _MISSING:
                    _delete(kind, k)
                elif kind == "viewer":  # it took another's place (the others refuse that): give it back
                    from sclab.methods import register_viewer

                    register_viewer(previous.step, previous.fn, name=previous.name, label=previous.label,
                                    plugin=previous.plugin)
        for kind, registry in _registries().items():
            for k, value in registry.items():
                owner = _owner(kind, value)
                if owner and not _protected(owner) and _under(owner, record["prefixes"]):
                    _delete(kind, k)
    except Exception as e:  # noqa: BLE001 - sclab's internals changed: the reload goes on
        print(f"Plugin reload: registrations not taken out · {_first_line(e)}", file=sys.stderr)


def _unload() -> list[str]:
    """Take every plugin out: its steps and other registrations out of sclab, its modules out of ``sys.modules``
    (compiled ones stay: Python can't load them twice). Returns the modules kept."""
    global _plugins
    kept: set[str] = set()
    extensions = tuple(importlib.machinery.EXTENSION_SUFFIXES)
    for key in reversed(list(_records)):
        record = _records[key]
        steps = list(_classes.get(key, []))
        # steps registered after the plugin loaded (on a first run, say)
        steps += [s for s in _registered() if s not in steps and not _protected(_module_of(s)) and _under(_module_of(s), record["prefixes"])]
        _unregister(steps)
        _unregister_codegen(record["descriptions"] | {s.description for s in steps})
        _unregister_others(record)
    names = set()
    for record in _records.values():
        names.update(_modules(record))
    dirs = [d for record in _records.values() for d in record["dirs"]]
    for name in sorted(names, reverse=True):  # submodules first
        module = sys.modules.get(name)
        if str(getattr(module, "__file__", "")).endswith(extensions):
            kept.add(name)
            continue
        if _in_dirs(module, dirs) and (cached := getattr(module, "__cached__", None)):
            try:  # an edit within the same second, to the same size, would otherwise load the old code
                os.remove(cached)
            except OSError:
                pass
        sys.modules.pop(name, None)
        parent, _, child = name.rpartition(".")
        if (p := sys.modules.get(parent)) is not None and vars(p).get(child) is module:
            delattr(p, child)
    _classes.clear()
    _records.clear()
    _plugins = None
    return sorted(kept)


def _step_refs() -> dict[str, tuple[dict, tuple]]:
    """Each plugin step by name: ``({name, title, category, description, plugin, package}, what changes with it)``."""
    from sclab.dataset.processor.schema import step_schema

    out = {}
    for p in _plugins or []:
        key = f"{p['package'] or p['name']}:{p['name']}"
        for step in _classes.get(key, []):
            try:
                shape = json.dumps(step_schema(step), sort_keys=True)
            except Exception:  # noqa: BLE001 - a notebook-only step
                shape = ""
            ref = {**_step_info(step), "description": step.description, "plugin": p["name"], "package": p["package"]}
            out[step.name] = (ref, (shape, p["version"], _records[key]["digest"]))
    return out


def reload() -> dict:
    """Load the plugins again (module doc; a Session built before keeps its steps until rpc refreshes them). Returns
    ``{steps_added, steps_removed, steps_changed}``, each ``[{name, title, category, description, plugin,
    package}]``."""
    before = _step_refs()
    kept = _unload()
    importlib.invalidate_caches()  # packages installed since
    linecache.checkcache()  # tracebacks show the sources as they are now
    load()
    for name in kept:
        parent, _, child = name.rpartition(".")
        if (p := sys.modules.get(parent)) is not None and child not in vars(p) and name in sys.modules:
            setattr(p, child, sys.modules[name])
    after = _step_refs()
    return {
        "steps_added": [ref for name, (ref, _) in after.items() if name not in before],
        "steps_removed": [ref for name, (ref, _) in before.items() if name not in after],
        "steps_changed": [ref for name, (ref, mark) in after.items() if name in before and before[name][1] != mark],
    }


def reset() -> None:
    """Take the plugins out, so that the next :func:`load` imports them again and their steps are registered again
    (tests). Sessions built before keep their steps."""
    _unload()
