# Plugins: steps from third-party packages

A plugin is a Python package that adds one or more steps to sclab-web. Its author ships it on their own; sclab knows
nothing about it. sclab-web finds it through a Python entry point and shows each of its steps like sclab's own: listed
in All steps, the same panel, Run, History, generated code and results.

Worked example: [`examples/plugins/sclab-celltypist`](../../examples/plugins/sclab-celltypist) (CellTypist; one
step, ~250 lines including the generated code).

## Versions

| | |
|---|---|
| sclab | `>=0.5.0.dev65` (headless `Session`, `panel_state`, `register_step`, public `codegen` helpers and `Missing`) |
| sclab-web | after `0.1.0-dev.30` (`env.info` lists `plugins`) |
| Python | `>=3.12` |

Declare `sclab>=0.5.0.dev65` in your package's dependencies. Don't depend on sclab-web: the same step runs in sclab's
notebook dashboard and in a plain `sclab.session.Session`.

## 1. The entry point

```toml
# pyproject.toml
[project.entry-points."sclab_web.plugins"]
celltypist = "sclab_celltypist"              # a module: importing it registers the steps
# celltypist = "sclab_celltypist:register"   # or a function, called with no arguments
```

sclab-web loads every entry point of the group `sclab_web.plugins` once per Python process, before it builds the first
dataset's steps (at boot, `env.info`). Both backends do it: a Jupyter kernel (the kernel's environment) and Pyodide
(packages in the browser's site-packages, as micropip installs them; the browser build bundles none today).

The name on the left is the plugin's name in sclab-web; the distribution's name and version are read from its
metadata.

## 2. Registering a step

Subclass `sclab.dataset.processor.step.ProcessorStepBase` and register it with
`sclab.methods.register_step(category, ...)`:

```python
from sclab.dataset.processor import schema
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.methods import register_step


@register_step("Annotation", short_label="CellTypist")
class CellTypist(ProcessorStepBase):
    name = "celltypist"          # the protocol key (step.run, panel_state)
    description = "CellTypist"   # the key in History and the code: keep it stable across versions
    packages = ("celltypist",)   # their versions go into History and the script header
    background = True            # the notebook runs it as a job (function is a generator using self.compute)
    params = [...]
```

| Attribute | |
|---|---|
| `name`, `description` | unique among all steps (sclab's and other plugins'). `register_step` raises `ValueError` on a clash: the plugin is refused |
| `title` | the name shown, when it differs from `description` |
| `category` (via `register_step`) | the group in All steps. `"Processing"`, `"Analysis"`, `"Annotation"` (sclab's scType is there too), or your own: shown capitalized as given |
| `short_label` | ≤ 14 characters, for compact lists |
| `order` | sort key within the category; sclab's pipeline uses 10, 20, ... 80 |
| `pipeline` | leave False: the pipeline strip is sclab's core steps |
| `params` | the panel (section 3). A step without `params` is notebook-only: listed as unavailable |
| `actions` | buttons next to Run (`schema.Action`), each calling the method of its name |
| `lazy_ok` | True if it runs before X is loaded (reads obs/obsm only) |
| `packages` | distributions whose versions History records with each run (`step_versions`) and the script header lists; your own package's is recorded without listing it |
| `estimate(params, n_obs, n_vars)` | optional classmethod: rough `{"memory_bytes", "seconds_hint", "basis"}` for the panel's estimate; None for no model. Must be cheap |

## 3. Params: the panel

The app renders `params` generically (`schema.step_schema`, see [step-schema.md](step-schema.md)): `Int`, `Float`
(slider with min and max), `Bool` (switch), `Text`, `Choice` (select, or multi-select with `multiple=True`),
`IntRange`. `Data` has no control (values the UI builds itself, sclab's own steps only).

Options, defaults, `visible`, `enabled` and `label` may be functions of the dataset state, `fn(step, params)`, wrapped
in `schema.Source(fn, "Name")` (or plain callables for `visible`/`enabled`). sclab's ready-made sources: `Layers`,
`ObsColumns`, `ObsValues`, `ObsmKeys`, `VarColumns`, `BatchKey`, `CountsLayer`, ... They run on every panel refresh:
keep them cheap (no network on every call, no heavy imports).

```python
schema.Choice("model", "Model", schema.Source(model_options, "CellTypistModels"),
              schema.Source(default_model, "CellTypistDefaultModel")),
schema.Bool("majority_voting", "Majority voting", False),
schema.Choice("over_clustering", "Clusters", schema.Source(cluster_options, "CellTypistClusters"), None,
              enabled=lambda step, params: bool(params.get("majority_voting"))),
schema.Text("key_added", "Column prefix", "celltypist"),
```

Option labels can say more than the value (`{"Immune_All_High.pkl · downloads on first run": "Immune_All_High.pkl"}`). The UI style
is terse fragments joined by " · ", no sentences.

## 4. Panel state and reasons

| Method | Shown as | Rules |
|---|---|---|
| `validate(params) -> str \| None` | why Run is disabled, under Run | cheap; may read the data (`self.parent.dataset.adata`) |
| `unavailable(params) -> str \| None` | the step greyed out, with the text | a missing package; must not read the data (History replay checks it up front). Call `super()` |
| `warning(params) -> str \| None` | a caveat under Run | does not block |
| `tool(params) -> str` | a muted line under Run | `"Python · celltypist.annotate"` |

`params` are the merged values the run would get. Examples from CellTypist: `"No model downloaded · connect to the
internet to get one"`, `"Needs raw counts or log-normalized data · see Layer roles"`, `"counts_x_log1p isn't log1p of
10,000 counts per cell · choose raw counts instead"`, `"Column prefix required"`.

**Links in a reason.** A reason that ends in one of these phrases shows them as a link in the step panel (the list is
`src/lib/state/reasonLinks.ts`):

| Ends with | Opens |
|---|---|
| `see Layer roles` | the Layer roles step |
| `install it in Settings → Packages` | Settings, Packages |

**A missing package.** Return sclab's `Missing(text, needs)` (`from sclab import Missing`) from `unavailable`, with the pip names
in `needs`: `Missing("Needs celltypist", ["celltypist"])`. sclab-web appends ` · install it in Settings → Packages` to
the reason of any plugin step that does this (so in a notebook the text stays plain), and Settings → Packages →
Plugins lists the missing names under the plugin, with the install command to copy when the backend is a kernel. A
plain string gets no link.

Step context: `self.parent.dataset.adata`, `self.parent.dataset.counts_layer` (the counts layer, `"counts"` by
default; sclab's Preprocess keeps `counts_normt_log1p`: library size to 10,000 then log1p), `self.parent.batch_key`,
`self.broker.publish(...)`.

## 5. Run

```python
def function(self, model=None, layer=None, majority_voting=False, over_clustering=None, key_added="celltypist",
             normalize=None):
    yield from self.compute(annotate, model=model, layer=layer, ...)   # background: work on a shallow copy
    self.broker.publish("dset_metadata_change", self.parent.dataset.metadata, f"{key_added}_label")
```

The keyword arguments are the params, by name. With `background = True`, `function` is a generator doing its work
through `self.compute(fn, ...)`: `fn(adata_copy, ...)` sets obs columns, layers, obsm ... and sclab applies them when it
returns (a failed or cancelled run leaves the data unchanged). Write outputs with dtypes the app can color by:
categorical (`astype("category")`) for labels, float for scores.

`outputs(params, adata)` (a staticmethod) lists what a run made, for the Results list:
`[{"kind": "obs_columns", "location": {"obs": [...]}, "title": "..."}]`.

A run or an action can ask for a plot (sclab `>=0.5.0.dev75`): publish `ctrl_value_change_request` with plot controls
(`sclab.workflows.PLOT_KEYS`), e.g. `self.broker.publish("ctrl_value_change_request", data_key="metadata",
selected_axes_1="rank_bin", selected_axes_2="mean_clip_frac")`. The app shows it on the main plot after the run (two
numeric columns: a scatter; a categorical and a numeric column: violins). A plot-only action records no History entry.

Workflows: register them on import with `sclab.methods.register_workflow(files("my_plugin.workflows") / "qc.toml")`
(sclab `>=0.5.0.dev75`). The workflow picker lists them under "From plugins", with your plugin's package name.
The app keeps the chosen workflow (with its name and your plugin's), not the dataset: on a backend that doesn't list it
(the browser, another kernel; `workflow.list`, which works with no dataset open), a dataset opened, restored or
activated there gets Standard, a warning says `<workflow> needs <plugin> · using Standard` once per backend switch, and
History keeps your steps' runs. The choice stays and applies again where your plugin is installed. Python falls back to
Standard on its own for a key it lacks (rpc `_host_workflow`, `workflow.list` `missing`). The Workflows page still lists
your workflow there, with Use this workflow off: `<plugin> isn't installed in this backend`.

## 6. History

Every run is recorded as `{"step": description, "params": resolved_params(params), ...}` in
`adata.uns["sclab"]["history"]`, with `"step_versions"`: the versions of the step's `packages` and of your
distribution (when installed; not with `pip install -e`). `resolved_params` defaults to the params plus `function`'s defaults; override it
(calling `super()`) to record implicit inputs resolved at run time (CellTypist records `normalize`: whether its input was
the counts layer). Replaying History calls `function` with the recorded params, and fails if the run records other
params than the replayed ones: record what the run actually used. A data-independent `replay_problem(params)` refuses a
replay up front when the params would be substituted here.

## 7. Generated code

`to_code(params) -> str | None` returns the code for one History entry; sclab puts it under a `# <description>` line
after the load line. It must run in a plain notebook with only your method's own packages: start the block with plain
`import x` / `from x import y` lines, one per line with no blank line between them (sclab moves them to the script's
top, once each), and don't import your plugin unless users are meant to depend on it. A `layer` param equal to the
counts layer arrives as the variable name `counts_layer`, which the script defines: render values with `literal()` /
`call()` from `sclab.dataset.processor.codegen` (also `Name`, `ADATA`) so it stays unquoted. Return None for a step that does not change the data.

## 8. Availability

| Backend | |
|---|---|
| Jupyter kernel | install your package into the kernel's environment (from a terminal, or the app: below), then reload the plugins or restart the kernel |
| Browser (Pyodide) | only if your package and all its dependencies have Pyodide (wasm) builds or are pure Python, and the build bundles it (below): the hosted app bundles none |

CellTypist is kernel only: it needs scanpy (numba, llvmlite) and leidenalg, which have no Pyodide 314 builds.

### Installing on a kernel from the app

`packages.plan` / `packages.install` with `{packages: [requirement]}` (the protocol; the UI is not built yet), into the
kernel's environment with its own package manager (kernel-backends.md, "Package installs"). One requirement per call:

| Form | |
|---|---|
| `name`, `name>=1,<2`, `name[extra]` | PEP 508; `name @ url` with an `https:`, `git+https:` or `file:` URL |
| `git+https://host/repo[@ref][#egg=name&subdirectory=dir]` | |
| `https://…/x-1.0-py3-none-any.whl`, `…/x-1.0.tar.gz` | a wheel or source archive (`.zip`, `.tar.bz2` … too) |
| `./folder`, `/abs/folder`, `~/folder`, `file:///…`, a local wheel or archive | relative paths start at the server's root folder |
| `-e ./folder` | editable: you edit the folder, then reload |

`-e` (before a folder) is the only option: no `--index-url`, no other flag, no `http:` or `git+ssh:`. A URL has no
spaces, quotes, backticks, `<`, `>` or backslashes (percent-encode them), and `#egg=` is a package name. The same URL
rule holds for a requirement one of sclab's features names. pixi takes names and `name @ url` only: a path's name comes
from its `pyproject.toml` or file name, a URL's from a wheel or `name-version` file name or `#egg=`; otherwise the plan
refuses (`unsupported`).

**Redacted**: in a URL, the `user:password@` part shows as `***@` and the query string as `?***`, in the plan's
`command` and `packages`, the progress label, the log lines and error messages (a query the manager prints without its
host too). Nothing else is: not the host, the path, the revision or the `#fragment`, so don't put a secret there. The
manager gets the URL as typed, and may record it (pixi in its manifest, pip and uv in the installed package's
`direct_url.json`).

git, when the manager runs it, fetches over `https` only, submodules included (a local path only where the manager
names it itself, never as a submodule): `GIT_CONFIG_PARAMETERS` sets `protocol.*.allow` (replacing an inherited one),
and `GIT_ALLOW_PROTOCOL` and `GIT_CONFIG_COUNT` / `KEY_*` / `VALUE_*` are removed from the manager's environment. One
way to widen this remains: a remote helper the server user's git config allows by name (`protocol.<helper>.allow`, with
`git-remote-<helper>` on the PATH) can still be used.

A custom requirement runs that package's code with the kernel's rights. A server's admin turns these installs off with
`SCLAB_WEB_NO_CUSTOM_INSTALLS=1` in the kernels' environment (a JupyterHub: the spawner's environment): `env.info`
says `custom_installs: false`, plan refuses with `disabled`, nothing runs. sclab's own features still install (a kernel
takes their packages from sclab itself: `packages.offer`, the browser host's, fails there with `Unsupported`), and
reload still works. It is not a security boundary: whoever can run code in the kernel can run pip there.

A successful custom install reloads the plugins, and its result says what arrived: `dist: {name, version, editable,
entry_points, steps, error}` (`entry_points` [] means the package has no plugin) and `reload` (below). `restart` lists
the other changed packages the kernel had imported already, and a plugin's own when it has compiled modules.

### Reloading on a kernel

`plugins.reload` (no params; kernel only) loads the plugins again without restarting:

1. takes out what each registered with sclab (steps, workflows, readers, citations, resources, plot presets, viewers,
   and the code generators of its steps), with sclab's public `unregister` calls;
2. drops its modules from `sys.modules`: the packages its distribution installed, the entry point's, and, for an
   editable install, whatever was imported from its folder. Never sclab's, sclab-web's or the standard library's; of a
   package other distributions share (a namespace), only its own files; compiled modules stay;
3. discovers the entry points again (new installs show up, uninstalled ones are gone) and loads them;
4. rebuilds every step of every dataset in memory (`Session.refresh_steps`, sclab dev110): panel values go back to
   their defaults (the app sends the open dataset's changed ones again). Data and History stay; a dataset on a
   plugin's workflow takes its new version.

Result: `{plugins, n_plugins, n_steps, n_failed, failed: [{name, package, error}], steps_added, steps_removed,
steps_changed, readers}`, each step `{name, title, category, description, plugin, package}`; changed means another
schema, version or source. It fails with type `Busy` while a step or an install runs. The kernel's interrupt is held off
and dropped while it runs (a half-done reload would leave steps half built): a plugin whose import hangs needs a kernel
restart. With an sclab whose registries can't be read, plugins still load and reload, but their readers, workflows and
other registrations (but steps and code generators) are not taken out first. History keeps the runs of a
removed step; replaying one fails ("not a step of this dashboard", nothing applied).

Left until a restart: a code generator registered for a name that is not one of the plugin's steps, and a citation
registered after the plugin loaded (on a first run, say).

What a reload does not renew: a library your plugin imports (edit your plugin's own modules, or restart), objects a
notebook in the kernel holds, a package installed by a custom `.pth` mechanism other than `pip install -e`'s. Keep
state in your modules (not in another package's globals) so that a reload starts it over.

### Extra wheels in a self-hosted browser build

```bash
npm run build:pyodide -- --extra-wheel dist/my_plugin-1.0-py3-none-any.whl     # repeat for more
SCLAB_EXTRA_WHEELS=/path/a.whl,/path/b.whl npm run build:pyodide
```

The wheels are copied into `public/pyodide/`, listed with their sha256 in `sclab-lock.json` (and in `manifest.json`
`extra_wheels`) and loaded at boot, so their plugins are found like any installed one. Only `py3-none-any` wheels and
Pyodide / Emscripten wasm ones are accepted. Their dependencies come from the Pyodide distribution or PyPI (pure
Python) at build time; don't depend on sclab-web. To check the bundle: `npm run smoke:plugins` (another folder:
`SCLAB_PYODIDE_DIR=…`).

Settings → Packages → Plugins lists every plugin found: its steps, its version, Loaded or Failed with the error, and
the packages its steps miss (`needs`, see section 4). With none installed it reads "No plugins installed".

A plugin's steps carry a marker: a small muted puzzle piece after the label in the step row and in All steps (tooltip
`Plugin · sclab-celltypist 0.1.0`), and the same text as a muted line under the step panel's title. The app reads which
steps belong to which plugin from `env.info` `plugins[].steps`; History rows have no marker.

## 9. When a plugin fails

A plugin never stops the app:

- An entry point that raises (an import error, any exception): Failed · `<error>` in Settings, the traceback in the Log
  (the output of the boot's `env.info` call). Steps it registered before failing are taken out
  (`sclab.methods.unregister_step`).
- A step whose `name` or `description` another step has (sclab's, or a plugin loaded before; `register_step` raises),
  or whose schema is not plain JSON: the plugin is refused, with the reason (`Step name already used · QC`).
- A step constructor that raises: sclab lists the step as unavailable with the reason `Type: message`.
- A source, `validate` or `function` that raises: that step's panel or run shows the error; the others are untouched.
- `SCLAB_WEB_NO_PLUGINS=1` in the kernel's environment skips loading plugins (one that hangs or crashes Python).

## 10. Testing a plugin

Test the step through sclab's headless `Session`, which is what sclab-web drives (no sclab-web needed):

```python
import sclab_celltypist                     # registers the step, as the entry point does
from sclab.session import Session

s = Session(adata)
assert s.panel_state("celltypist")["reason"] is None
entry = s.run("celltypist", {"majority_voting": True, "over_clustering": "group"})
assert entry["status"] == "success"
code = s.to_code()                          # run it on a fresh copy: the same columns
```

See `examples/plugins/sclab-celltypist/tests/test_step.py` (a model trained on synthetic data: no download). To check
discovery and the RPC layer too, install sclab-web and your plugin into a throwaway environment:

```bash
node scripts/kernel-env.mjs --venv $TMPDIR/venv-plugin            # sclab at the pinned ref + sclab-web, editable
uv pip install --python $TMPDIR/venv-plugin/bin/python -e examples/plugins/sclab-celltypist "numpy<2.4" "numba<0.63"
$TMPDIR/venv-plugin/bin/python -m pytest tests/py/test_plugins.py tests/py/test_plugin_celltypist.py
(cd examples/plugins/sclab-celltypist && $TMPDIR/venv-plugin/bin/python -m pytest)
```

`numpy<2.4`: kernel-env allows pre-releases and numba releases up to 0.62 don't support numpy 2.4+ (scanpy then fails
on import). `test_plugin_celltypist.py` downloads CellTypist's default model (set `$CELLTYPIST_FOLDER` to keep it);
offline it trains a small one. sclab-web's own fake-plugin tests (`tests/py/test_plugins.py`) put a dist-info folder
with `entry_points.txt` on `sys.path`: the same discovery as an installed package. `npm run smoke:plugins` checks
discovery in Pyodide.

## Requests for sclab

All done in sclab 0.5.0.dev65 (the pin is dev66); sclab-web dropped its workarounds.

1. ~~Public codegen helpers~~: `sclab.dataset.processor.codegen` (`call`, `literal`, `Name`, `ADATA`).
2. ~~Reject duplicate step names at registration~~: `register_step` raises `ValueError`, re-registering the same class
   replaces it; `sclab.methods.unregister_step`.
3. ~~Any constructor error as unavailable~~: "Type: message".
4. ~~Plugin versions in History~~: `Step.packages`, History's `step_versions`, the script header.
5. ~~Estimate hook~~: `Step.estimate(params, n_obs, n_vars)`.
6. ~~`Missing` public~~: `sclab.Missing`.
7. ~~Import hoisting~~: the `import` lines a block starts with move to the script's top.

Open (pin dev110): a public list of the registered result viewers, for reload (it reads `viewers._registered`, the one
private name left: tests/py/test_sclab_public.py).
