# sclab step schema contract (draft)

Source: scLab Dev, 2026-12-01. Merged locally to sclab `develop`, not pushed. May change before the headless-core step.
Developer doc: `docs/developer-guide/custom-steps.md` in the sclab repo.

## Module
`sclab.dataset.processor.schema` (no ipywidgets import of its own; `import sclab` still pulls widgets until headless core lands).

## Param types
All take `name, label` first, plus `help, visible, enabled, omit_hidden`.

| Type | Extra fields |
|---|---|
| `Int` | default, min, max |
| `Float` | default, min, max, step |
| `Bool` | — |
| `Text` | default, placeholder |
| `Choice` | options, default, multiple, rows, select_new |
| `IntRange` | default, min, max |
| `Action` | name, label, help, enabled, tooltip, style (`"danger"`/`"info"`/`""`) — button after Run |

## Sources (dataset-dependent options/default/min/max)
Layers, ObsColumns, ObsValues(param), ObsmKeys, ObsmWidth(param), VarColumns, BatchValues, BatchKey, CountsLayer. Any other callable → `"dynamic"`.

## `schema.step_schema(StepCls)`
```json
{
  "name": "", "label": "", "short_label": "", "pipeline": true, "order": 10,
  "background": false, "run_label": "",
  "params": [{"type": "", "name": "", "label": "", "help": "", "visible": true,
              "enabled": true, "omit_hidden": false, "default": null, "...type fields": null}],
  "actions": [{"type": "Action", "name": "", "label": "", "help": "", "enabled": true,
               "tooltip": "", "style": ""}]
}
```
Source-backed fields appear as `{"source": "<Name>"}` or `{"source": "dynamic"}`. **Render from panel_state, not the static schema.**

## `step.panel_state(params=None)` → JSON
```json
{
  "params": {"<name>": {"value": null, "visible": true, "enabled": true,
                        "options": [["label", "value"]], "min": 0, "max": 1}},
  "reason": null, "warning": null, "error": null, "tool": null, "running": false,
  "actions": {"<name>": {"enabled": true, "tooltip": ""}}
}
```
`options`, `min`, `max` are optional.

## Resolution rules (same for every UI)
- A Source-backed default follows the dataset while the value still equals the previous default.
- A single choice that's no longer offered becomes null.
- Hidden `omit_hidden` params aren't sent.

## Steps
Pipeline (pipeline=True): QC 10, Preprocess 20, PCA 30, Integration 35, Neighbors 40, UMAP 50, Cluster 60.
Other: Attach Metadata 5, Transfer Metadata 45, Doublet Detection 70; analysis steps 1000.

Added by the app (Analysis): Periodic genes (`periodic_genes`, periodic-genes.md).

Short labels: Metadata, Transfer, Doublets, Gene Expr., Diff. Expr., Pseudotime; others fall back to the label.

Migrated: UMAP, Cluster, QC, Preprocess, PCA, Neighbors, Integration, Transfer Metadata, Doublet Detection (hidden Combine + Drop action).
Not migrated (widget-only): DE, Gene Expression, Attach Metadata, Guided Pseudotime.
Labels are current wording; help text mostly empty.

## Running
A run is the step's existing `run(**params)` (history + `to_code` unchanged). sclab-web RPC handlers call it via a headless core that doesn't exist yet; mirror this shape in the mock.
