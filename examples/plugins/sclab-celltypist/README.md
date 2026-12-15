# sclab-celltypist

[CellTypist](https://www.celltypist.org) cell type annotation as a sclab step. An example of a sclab-web plugin,
written as a third-party developer would: sclab and sclab-web know nothing about it.

```sh
pip install sclab-celltypist        # into the Jupyter kernel's environment
```

Restart the kernel: **CellTypist** is listed under *Annotation* in All steps, with the same panel, Run, History and
generated code as sclab's own steps. Settings → Packages → Plugins lists it. Kernel only: celltypist needs scanpy
and leidenalg, which have no Pyodide builds.

| Param | |
|---|---|
| Model | celltypist's model list; downloaded on first use (`~/.celltypist`, or `$CELLTYPIST_FOLDER`). Offline: the downloaded models only |
| Input | the counts layer (normalized to 10,000 per cell and log1p by the step), or a layer already like that (sclab's `counts_normt_log1p`, all genes) |
| Majority voting, Clusters | refine labels per cluster: an obs column, or Auto (CellTypist's over-clustering) |
| Column prefix | obs columns `<prefix>_label`, `<prefix>_conf` and, with voting, `<prefix>_majority` |

## For plugin authors

What makes it a plugin, all in this folder:

- `pyproject.toml`: the entry point
  ```toml
  [project.entry-points."sclab_web.plugins"]
  celltypist = "sclab_celltypist"
  ```
  sclab-web imports the module at startup; importing it registers the step.
- `src/sclab_celltypist/_step.py`: a `ProcessorStepBase` subclass registered with
  `sclab.methods.register_sclab_method("Annotation")`: `params` (the panel), `validate` (why Run is disabled),
  `unavailable` (a missing package), `function` (the run), `resolved_params` (what History records), `to_code` (the
  generated code), `outputs` (the results).
- `tests/test_step.py`: the step on synthetic data through sclab's headless `Session`, with a small model trained
  on the spot (no download).

```sh
pip install -e ".[test]" && pytest
```

The full contract: [docs/contracts/plugins.md](../../../docs/contracts/plugins.md).
