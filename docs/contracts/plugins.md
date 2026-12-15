# Plugins: steps from third-party packages

A plugin is a Python package that adds one or more steps to sclab-web. Its author ships it on their own; sclab knows
nothing about it. sclab-web finds it through a Python entry point and shows each of its steps like sclab's own: listed
in All steps, the same panel, Run, History, generated code and results.

Worked example: [`examples/plugins/sclab-celltypist`](../../examples/plugins/sclab-celltypist) (CellTypist; one
step, ~250 lines including the generated code).

## Versions

| | |
|---|---|
| sclab | `>=0.5.0.dev62` (headless `Session`, `panel_state`, `register_sclab_method(..., short_label=)`) |
| sclab-web | after `0.1.0-dev.30` (`env.info` lists `plugins`) |
| Python | `>=3.12` |

Declare `sclab>=0.5.0.dev62` in your package's dependencies. Don't depend on sclab-web: the same step runs in sclab's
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
`sclab.methods.register_sclab_method(category, ...)`:

```python
from sclab.dataset.processor import schema
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.methods import register_sclab_method


@register_sclab_method("Annotation", short_label="CellTypist")
class CellTypist(ProcessorStepBase):
    name = "celltypist"          # the protocol key (step.run, panel_state)
    description = "CellTypist"   # the key in History and the code: keep it stable across versions
    background = True            # the notebook runs it as a job (function is a generator using self.compute)
    params = [...]
```

| Attribute | |
|---|---|
| `name`, `description` | unique among all steps (sclab's and other plugins'). A clash refuses the plugin |
| `title` | the name shown, when it differs from `description` |
| `category` (via `register_sclab_method`) | the group in All steps. `"Processing"`, `"Analysis"`, or your own (`"Annotation"`): shown capitalized as given |
| `short_label` | ≤ 14 characters, for compact lists |
| `order` | sort key within the category; sclab's pipeline uses 10, 20, ... 80 |
| `pipeline` | leave False: the pipeline strip is sclab's core steps |
| `params` | the panel (section 3). A step without `params` is notebook-only: listed as unavailable |
| `actions` | buttons next to Run (`schema.Action`), each calling the method of its name |
| `lazy_ok` | True if it runs before X is loaded (reads obs/obsm only) |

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

**A missing package.** Return sclab's `Missing(text, needs)` (`sclab._compat`) from `unavailable`, with the pip names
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

## 6. History

Every run is recorded as `{"step": description, "params": resolved_params(params), ...}` in
`adata.uns["sclab"]["history"]`. `resolved_params` defaults to the params plus `function`'s defaults; override it
(calling `super()`) to record implicit inputs resolved at run time (CellTypist records `normalize`: whether its input was
the counts layer). Replaying History calls `function` with the recorded params, and fails if the run records other
params than the replayed ones: record what the run actually used. A data-independent `replay_problem(params)` refuses a
replay up front when the params would be substituted here.

## 7. Generated code

`to_code(params) -> str | None` returns the code for one History entry; sclab puts it under a `# <description>` line
after the load line. It must run in a plain notebook with only your method's own packages: import them in the block
itself (sclab hoists only `numpy`, `pandas`, `scanpy as sc` and `sclab.*` imports), and don't import your plugin unless
users are meant to depend on it. A `layer` param equal to the counts layer arrives as the variable name
`counts_layer`, which the script defines: render values with `literal()` / `call()` from
`sclab.dataset.processor._codegen` so it stays unquoted. Return None for a step that does not change the data.

## 8. Availability

| Backend | |
|---|---|
| Jupyter kernel | `pip install` your package into the kernel's environment and restart the kernel |
| Browser (Pyodide) | only if your package and all its dependencies have Pyodide (wasm) builds, and the build bundles it: not available to users today |

CellTypist is kernel only: it needs scanpy (numba, llvmlite) and leidenalg, which have no Pyodide 314 builds.

Settings → Packages → Plugins lists every plugin found: its steps, its version, Loaded or Failed with the error, and
the packages its steps miss (`needs`, see section 4). With none installed it reads "No plugins installed".

A plugin's steps carry a marker: a small muted puzzle piece after the label in the step row and in All steps (tooltip
`Plugin · sclab-celltypist 0.1.0`), and the same text as a muted line under the step panel's title. The app reads which
steps belong to which plugin from `env.info` `plugins[].steps`; History rows have no marker.

## 9. When a plugin fails

A plugin never stops the app:

- An entry point that raises (an import error, any exception): Failed · `<error>` in Settings, the traceback in the Log
  (the output of the boot's `env.info` call). Steps it registered before failing are taken out.
- A step whose `name` or `description` another step has (sclab's, or a plugin loaded before), or whose schema is not
  plain JSON: the plugin is refused, with the reason (`Step name already used · QC`).
- A step constructor that raises: the step is listed as unavailable, the error as its reason.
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

What a plugin needs from sclab that is private today or missing. sclab-web works around each one; none blocks the
CellTypist plugin.

1. **Public codegen helpers.** `call`, `literal`, `Name` and `ADATA` live in `sclab.dataset.processor._codegen`. A
   plugin needs them to render `counts_layer` unquoted (the CellTypist plugin imports the private module). Ask: export
   them, e.g. `sclab.dataset.processor.codegen`.
2. **Reject duplicate step names at registration.** `register_sclab_method` appends; a second step with a taken
   `description` makes every `ProcessorCore` fail (`AssertionError: Step X already exists`), i.e. no dataset opens.
   sclab-web checks after loading and takes the step out of `methods_registry` (private). Ask: raise `ValueError` in
   `register_sclab_method`, and an `unregister` (or idempotent re-registration of the same class).
3. **Any constructor error as unavailable.** `ProcessorCore._instantiate` catches only `ImportError`; any other
   exception in a step's `__init__` stops the Session. sclab-web wraps plugin step constructors to raise an
   `ImportError` subclass. Ask: catch `Exception` there for registered steps.
4. **Plugin versions in History.** Entries record `sclab`, `scanpy`, `anndata` versions only, and the script header
   prints those. Ask: a step attribute (e.g. `packages = ("celltypist",)`) whose versions are recorded with each entry,
   plus the plugin's own distribution.
5. **Estimate hook.** `Session.estimate` and `panel_state()["estimate"]` use models keyed by sclab's step names; a
   plugin step gets "no model". Ask: an optional `estimate(params, adata) -> dict` on the step class.
6. **`Missing` public.** A step's `unavailable` can return `sclab._compat.Missing(text, needs)` so `panel_state` lists
   the pip packages to install (`needs`); it is private (the CellTypist plugin imports it). Ask: export it.
7. **Import hoisting.** The script hoists only numpy, pandas, scanpy and `sclab.*` imports; a plugin repeats its imports
   in each block. Ask (minor): hoist the `import` lines a block starts with.
