# Jobs and runners

Stage 1 design (2026-12-17). Status: draft for review by the user and scLab Dev. Nothing here is built. The agreed
design comes from discussions with the user on 2026-12-15. Every point marked **Proposal** fills a gap and is open to
change.

A **job** is one step run as an atomic computation with narrow, declared inputs and declared outputs. The app
**prepares** it (packages the step, its params and only the slices it reads), a **runner** turns the package into a
result anywhere (this kernel, a local process, a browser worker, a cluster), and the app **applies** the result
when it completes: validated, merged all or nothing, recorded in History at that moment.

## Contents

[Today](#today) · [Terms](#terms) · [1 Step I/O declaration](#1-step-io-declaration) ·
[2 Current steps](#2-current-steps-declared) · [3 Data versions](#3-data-versions) ·
[4 Job package](#4-job-package) · [5 Result package](#5-result-package-and-validation) ·
[6 Life cycle and store](#6-life-cycle-and-job-store) · [7 Staleness and apply](#7-staleness-and-apply) ·
[8 History](#8-history-replay-code) · [9 Runners](#9-runner-interface) · [10 UI](#10-ui-sketch) ·
[11 Pyodide](#11-pyodide-constraints) · [12 Security](#12-security) · [13 Stages](#13-stages) · [Plan](#plan) ·
[Requests to sclab](#requests-to-sclab) · [Open questions](#open-questions)

## Today

What a step run is now, and what this design keeps.

| Piece | Where | Today |
|---|---|---|
| Run | `steps.run` (`src/lib/state/steps.svelte.ts`) → `step.run` (`src/py/sclab_web/rpc.py`) → `Session.run` | In-process, one job at a time (`steps.busy`: `job.phase !== 'idle'`); the kernel's shell thread runs one call at a time, so the app waits for the step |
| Isolation | sclab `Step.compute` (`dataset/processor/step/_step.py`) | Background steps (PCA, Neighbors, UMAP, Cluster, DE, Doublets, scType) work on a shallow copy; `_apply_changes` copies what the copy set or deleted back to `adata`. A cancelled or failed run leaves the data unchanged. This is prepare/compute/apply in miniature, in one process |
| In-place steps | QC, Preprocess, Integration, Transfer Metadata (`gui/components/_transfer_metadata.py`) | Write into `adata` directly; QC and Preprocess are `NOT_TRANSACTIONAL` and restore after Cancel or a failure |
| Restore points | `saveRestorePoint` (`snapshot.save`) | Taken before `RESTORE_POINT` steps (PCA, Neighbors, UMAP, Cluster, Doublets, Integration, DE); Stop restarts Python and restores from one, else reopens and replays |
| Job card | `src/lib/ui/workspace/JobCard.svelte` | One card: installing, saving, running, cancelling, restoring; exports, loads and dataset switches are jobs too |
| History | sclab `_history.make_entry`, mirrored to `uns["sclab"]["history"]` | Recorded when the step ends: `step`, `params` (`resolved_params`), `status`, `time`, shapes, `versions`, `step_versions`, `slot` |
| Replay and code | `session.replay`, `Session.to_code` | Re-run the recorded params in order; `to_code(params)` per entry |
| Outside edits | `sclab_web/live.py` | `fingerprint` (shape, column signatures, array identity, a sample digest) before and after a notebook cell; a difference adds a "Changed outside the app" entry that replay stops at |
| Files | `sclab_web/files.py` | A file param is a content-addressed path `…/files/<sha256>/<name>`, so History and replay find it by its fingerprint |
| Plugins | `sclab_web.plugins` entry points (`docs/contracts/plugins.md`) | Loaded in each Python process before the first dataset |

The design keeps every one of these and builds on the split that exists:

- `Step.compute(fn)` runs the heavy part on a shallow copy (`_step.py:425`); `_apply_changes` (`_step.py:78`) merges the
  copy's writes and deletes. PCA, Neighbors, UMAP, Cluster, DE, scType and Doublet Detection go through it.
- **Prepare** = resolve the params and slice the reads. **Compute** = `execute`: the step run headless on the slice,
  diffing the work copy. **Apply** = `Session.apply`: `Step._run` with `compute` fed the job's outputs instead of
  calling the function, so History, the results registry, citations, events and follow-ups come for free.
- The writes-within test (section 1) uses the same diff `execute` takes.

A clean apply records the same History entry a run records today, so replay and the generated code don't change.

## Terms

| Term | Meaning |
|---|---|
| step I/O | a step's declared `reads` and `writes` (an `IO`), with templates resolved against the run's params |
| slice | one declared read or write: an obs column, an obsm key, an obsp graph, a layer, `X`, a var column, an uns key; optionally limited to a cell or gene subset |
| job package | the manifest plus the input slices, written by prepare |
| result package | the result manifest plus the output slices, written by the runner |
| runner | what turns a package into a result: in-kernel, local process, browser worker, a cluster plugin |
| data version | a stamp per data key that rises on every write (section 3) |
| apply | validate the result, merge it atomically through `Step._run`, record History |
| stale | a job whose inputs changed after prepare |

## 1. Step I/O declaration

**Proposal.** A class attribute `io` on sclab's `Step`, built from the types in `sclab.dataset.processor.schema`.
`step_schema()` (also in `schema.py`) carries it as JSON under `"io"`, and `Session.io(step, params)` resolves it to
concrete keys. The path type is `At`: `schema.Data` already exists as a Param type. The flags live inside `IO`, not on
`Step`; only `io_version` is a `Step` attribute.

```python
from sclab.dataset.processor.schema import IO, R, W, Param, At

class UMAP(Step):
    io = IO(
        reads=[R("obsp", "connectivities"),
               R("uns", "neighbors"),
               R("obsm", At("uns", "neighbors", "params", "use_rep"), optional=True)],
        writes=[W("obsm", "X_{n_components}Dumap")],
        per_cell=False,
        deterministic="env",
        seed="random_state",
    )
```

| Field | Type | Rules |
|---|---|---|
| `R(kind, key, *, cells=None, genes=None, cols=None, optional=False)` | a read | `kind` ∈ `X`, `layers`, `obs`, `var`, `obsm`, `varm`, `obsp`, `varp`, `uns`. `key` is a template (`"{use_rep}"`, `"{layer}"`) over the **resolved** params (`resolved_params`, so `counts_layer` and `batch_key` are available), or an `At(...)` path read from the dataset at prepare time. `cells` / `genes`: a param naming a bool obs / var column (`genes="{mask_var}"`) or a stored selection id; only those rows or columns are packaged. `cols`: a slice of obsm columns (`cols="{dims}"`). `optional`: packaged when present |
| `W(kind, key, *, optional=False)` | a write | Same templates. `optional`: may be absent from the result (e.g. Integration's anchor score, only with anchor flavors). A write's key is final at prepare: a step that picks a free key (DE's `key_added`) picks it then |
| `per_cell` | bool | Each cell's outputs depend only on that cell's inputs. Allows applying after cells were dropped (section 7, case 4). Default False |
| `reshapes` | `None`, `"obs"`, `"var"`, `"both"` | The step drops cells or genes, or rewrites `X`. Default None. Not a job in stages 2–4: it stays in-kernel (QC, Preprocess, Keep / Drop) |
| `deterministic` | `True`, `"env"`, `False` | `True`: the same bits anywhere; `"env"`: the same bits in the same environment (BLAS, threads, GPU); `False`: varies between runs |
| `seed` | param name or None | The param that seeds it (`random_state`); recorded, never left at None in a job |
| `follow_ups` | step names | Descriptive only. Doublet Detection → Combine Doublet Calls already runs from the step's end callback and is skipped on replay; the app must not run it again after apply |

Rules:

- **Reads are complete.** A runner gets only the declared slices. sclab tests each declaration by running the step
  headless (`execute`) on the minimal AnnData built from its reads (`sclab.jobs.slice`), diffing the work copy, and
  checking that what it writes is within `writes`. The same test cross-checks `writes` against the existing
  `Step.outputs` (results registry). A missing read fails that test, not a user's job.
- **`obs_names` always travel** (as a hash for remote runners, see section 12), and `var_names` whenever a
  var-aligned slice does. They align the result.
- The JSON form is plain data: `{"reads": [{"kind": "obsm", "key": "{use_rep}", "cols": "{dims}"}], "writes": [...],
  "per_cell": false, "reshapes": null, "deterministic": "env", "seed": "random_state", "follow_ups": []}`; an
  `At` path is `{"at": ["uns", "neighbors", "params", "use_rep"]}`.
- A step without `io` runs in-kernel only, as today. Plugins opt in the same way (`docs/contracts/plugins.md` gains a
  section when this lands).

## 2. Current steps, declared

Taken from the sclab sources (develop, 2026-12-17). Keys are resolved-param templates. "Job" means it can leave the
kernel from stage 2. Every step that cites also writes `uns["sclab"]["citations"]` (see section 3).

| Step (`name`) | Reads | Writes | per_cell | Det. / seed | Job |
|---|---|---|---|---|---|
| QC (`qc`) | `layers/{layer}` (counts) | obs `n_genes_by_counts`, `total_counts`, `n_genes`, `barcode_rank`; var `n_cells_by_counts`, `mean_counts`, `pct_dropout_by_counts`, `total_counts`, `n_cells` | — | True / — | No: `reshapes="both"` (min counts, genes, cells) |
| Preprocess (`preprocess`) | `layers/{layer}`, obs `{group_by}` | `X`, new layers, var HVG columns, obs metrics | — | env / — | No: `reshapes` (rewrites `X`, may subset genes) |
| PCA (`pca`) | `X` (genes=`{mask_var}`), obs `{batch_key}` when `reference_batch`, `layers/{counts_layer}` when reference-batch HVGs | obsm `X_pca`, varm `PCs`, uns `pca` | False | env / `random_state` | Yes |
| Integration (`integration`) | obsm `{use_rep}` or `X` (genes=`{mask_var}`), obs `{group_by}` | obsm `{use_rep or X}_{flavor}`, uns `{adjusted_basis}` (Seurat flavors), obs `{…}_anchor_score` (optional), uns `sclab/citations` | False | env / `random_state` | Yes, once it writes through `compute` (request 10) |
| Neighbors (`neighbors`) | obsm `{use_rep}` (cols=`{dims}`), obs `{batch_key}` when `group_by_batch` | obsp `connectivities`, `distances`; uns `neighbors` | False | env / `random_state` | Yes |
| UMAP (`umap`) | obsp `connectivities`, uns `neighbors`, obsm `At(uns.neighbors.params.use_rep)` (optional) | obsm `X_{n_components}Dumap` | False | env / `random_state` | Yes |
| Cluster / Leiden (`cluster`) | obsp `connectivities` | obs `leiden` | False | env / `random_state` | Yes |
| Differential Expression (`differential_expression`) | `layers/{layer}` or `X`, obs `{groupby}`, `{cell_identity}`, `{sample_key}` | uns `{key_added}` (picked free at prepare) | False | True / `random_state` (pseudobulk replicas) | Yes |
| Doublet Detection (`doublet_detection`) | `layers/{layer}`, obs `{clusters}` (scDblFinder) | obs `{flavor}_label`, `{flavor}_score`, `{flavor}_cluster` (optional) | False | env / `random_state` | Yes; `follow_ups=["combine_doublets"]` (descriptive); the R backend runs outside `compute`, in-kernel only |
| Transfer Metadata (`transfer_metadata`) | obs `{group_key}`, `{column}`; obsp `connectivities`, `distances` | obs `transferred_{column}`, `…_error`, `…_proportion` | False | True / — | Yes, once it writes through `compute` (request 10) |
| scType (`sctype`) | `X` or `layers/{layer}`, file `{markers_path}`, obs `{cluster_key}`; without clusters uns `{neighbors_key}` and obsp `At(uns.{neighbors_key}.connectivities_key)` | obs `{key_added}`, `{key_added}_noNA`, `{key_added}_score`; obsm `{key_added}_scores` (optional) | False (scales genes across cells) | True / — | Yes |
| CellTypist (plugin, label transfer by model) | `layers/{layer}`, obs `{over_clustering}`, file `{model}` | obs `{key_added}_label`, … | True without majority voting | env / — | Yes |

Notes:

- Neighbors has no `key_added`: every graph is `obsp/connectivities`, and UMAP, Cluster, Transfer Metadata and scType
  read that fixed key. A `key_added` needs a `neighbors_key` on each of them: hard, planned for 0.6 (request 11). Until
  then Neighbors offers only Overwrite or Keep (section 7).
- PCA with `mask_var="highly_variable"` packages only the HVG columns of `X`: about a tenth of the matrix.
- Few steps are truly per-cell. Most that look it (scType, cell-cycle scores) scale or pool across cells.

## 3. Data versions

Staleness is checked on a job's **inputs**, not on the whole dataset.

**Proposal: where.** `uns["sclab"]["data_versions"]`, stored as one JSON string, like the History:

```json
{"lineage": "3f9c2a71", "clock": 42,
 "keys": {"X": 3, "axis/obs": 17, "axis/var": 5, "layers/counts": 1, "obs/leiden": 40, "obsm/X_pca": 21,
          "obsp/connectivities": 33, "obsp/distances": 33, "uns/neighbors": 33, "obsm/X_2Dumap": 42}}
```

- The key is not `versions`, which every History entry already uses for package versions.
- One counter per dataset (`clock`). A write stamps the key with `++clock`, so a key that is deleted and recreated
  never gets an old stamp back. A deleted key leaves the table.
- `axis/obs` and `axis/var` stamp the cells and genes themselves: a Keep / Drop, QC filter or gene subset bumps the
  axis, not every obs-aligned key. A rewrite of a key's content bumps that key.
- `uns/sclab` (History, selections, views, results registry) is not tracked. Its `citations` key is written by
  Integration and any step that cites: it is excluded from stamping and merged on apply.
- `lineage`: random, made when the table is created. A job records it.

**Who bumps.** There is no single write choke point, so several places stamp:

| Writer | How |
|---|---|
| sclab steps via `compute`, and `Session.apply` | `_apply_changes` knows each key set or deleted: it stamps them (the same merge applies a job's outputs) |
| In-place steps and `Session` edits (column edits, `filter_rows`, Layer roles, merges) | `_sync_step_history`, after every History entry, diffs a cheap fingerprint (as `live.fingerprint`: identity, shape, dtype, column signature) before and after and stamps what changed |
| In-place mutation (Preprocess normalizing `X`) | Defeats an identity, shape and dtype fingerprint: steps with `reshapes` stamp every key they declare instead |
| A notebook on the app's kernel | `live.after_cell` already diffs fingerprints: it calls `Session.stamp(keys)` for the changed keys |
| Anything else (a plain script that reopens the file) | Not seen. Covered by the hash fallback below |

**Saved with the dataset.** h5ad, zarr, restore points and the moved `.h5ad` of a backend switch carry it in `uns`.

**Files without counters** (older sclab, outside tools): on open, the table is created with every present key at
stamp 1 and a new `lineage`. Nothing is written back until the next save.

**Hash fallback.** The package records a sha256 of each input slice (it writes them anyway). At apply, when the
job's `lineage` differs from the dataset's (it was reopened from a file without counters, replayed after a kernel
restart, or edited outside), the app hashes the current slices of the job's reads and compares. Equal: clean.
Otherwise: stale. Cost: a 20 MB obsm in milliseconds, a 1.6 GB `X` in a few seconds ("Checking inputs").

**Replay and restore.** A replay or a restore point brings back data that is the same but has new stamps. It keeps
the lineage when it reads one from the restore point, and gets a new one after a replay from source. Jobs then fall
back to hashes.

## 4. Job package

**Proposal.** A directory, one per job, zipped (stored, not deflated) only to cross a boundary that wants one file
(`<job-id>.sclabjob`).

```
j-7f3a9c2e/
  manifest.json          what to run, with what, against which versions
  inputs.zarr/           a minimal AnnData: exactly the declared reads, obs_names, var_names when needed
  files/<sha256>/<name>  File params (Files library entries, marker tables, models), by fingerprint
```

Why a minimal AnnData in zarr: steps' functions take an AnnData, so the runner reads `inputs.zarr` with
`anndata.read_zarr` and calls the same code, with no adapter per step. Categoricals, sparse matrices and dtypes
survive. Chunks can be streamed to object storage. Pyodide's anndata writes zarr already (web `.zarr` saves).
`npz` per slice was the alternative: lighter, but it loses categoricals and needs an adapter per kind.

```json
{
  "format": "sclab-job/1",
  "job_id": "j-7f3a9c2e",
  "created": "2026-12-17T10:15:42+01:00",
  "step": {"name": "umap", "description": "UMAP", "io_version": 1, "slot": null},
  "params": {"n_components": 2, "zero_center": false, "random_state": 0, "backend": "auto"},
  "context": {"counts_layer": "counts", "batch_key": "batch"},
  "software": {"sclab": "0.5.0.dev77", "sclab_web": "0.1.0-dev.46", "python": "3.13.2",
               "step_versions": {}, "env_hash": "sha256:91be…"},
  "dataset": {"name": "pbmc-12k", "lineage": "3f9c2a71", "n_obs": 11992, "n_vars": 33538,
              "obs_names_sha256": "c0ffee…", "var_names_sha256": null},
  "reads": [
    {"kind": "obsp", "key": "connectivities", "stamp": 33, "shape": [11992, 11992], "dtype": "float32",
     "sparse": "csr", "nnz": 312004, "bytes": 2544128, "sha256": "a1…"},
    {"kind": "uns", "key": "neighbors", "stamp": 33, "bytes": 412, "sha256": "b2…"},
    {"kind": "obsm", "key": "X_pca", "stamp": 21, "shape": [11992, 30], "dtype": "float32",
     "bytes": 1439040, "sha256": "c3…"}
  ],
  "writes": [{"kind": "obsm", "key": "X_2Dumap", "stamp": null}],
  "per_cell": false,
  "deterministic": "env",
  "limits": {"seconds": 3600, "memory_bytes": 4000000000},
  "estimate": {"memory_bytes": 310000000, "seconds_hint": 21.0, "basis": "~ 0.3 GB: 12k cells, 0.3M edges"},
  "inputs_bytes": 3983580
}
```

- `writes[].stamp`: the write's stamp at prepare (`null`: absent), for the output-conflict check.
- `params` are `resolved_params` at prepare; the runner may resolve more (`backend: "auto"` → `"native"`) and
  returns the params it ran with (section 5).
- `estimate` is sclab's `Session.estimate`; a runner refuses a package above its limits before queueing.
- No absolute paths, no URLs, no credentials (section 12).

**Sizes.** 100k cells × 30k genes, 2,000 nonzeros per cell, float32 data with int32 indices:

| Slice | Size |
|---|---|
| `X` or a counts layer (CSR) | ~1.6 GB |
| `X` on 2,000 HVGs | ~0.2–0.3 GB |
| obsm `X_pca`, 50 dims | 20 MB |
| obsp `connectivities` (k 20, symmetrized, ~3M nnz) | ~25 MB; `distances` ~16 MB |
| obs categorical column | 0.1–0.2 MB; float column 0.4 MB |
| obsm `X_2Dumap` | 0.8 MB |

| Job | In | Out |
|---|---|---|
| UMAP | ~45 MB (graph + PCA) | 0.8 MB |
| Leiden | ~25 MB | 0.2 MB |
| Neighbors | 20 MB | ~41 MB |
| PCA on HVGs | ~0.3 GB | 20 MB + 0.4 MB loadings |
| DE (Wilcoxon, a layer) | ~1.6 GB | a few MB |

Graph and embedding steps are cheap to ship; steps that read the matrix are not. A runner reports
`max_package_bytes`; the Run menu disables runners a package exceeds ("Package 1.6 GB · over this runner's 1 GB").

## 5. Result package and validation

```
j-7f3a9c2e.result/
  result.json
  outputs.zarr/          a minimal AnnData: the written slices, obs_names / var_names
  log.txt                the step's output (the job card's last line, the Log tab)
```

```json
{
  "format": "sclab-job-result/1",
  "job_id": "j-7f3a9c2e",
  "status": "succeeded",
  "error": null,
  "params": {"n_components": 2, "zero_center": false, "random_state": 0, "backend": "native"},
  "outputs": [{"kind": "obsm", "key": "X_2Dumap", "shape": [11992, 2], "dtype": "float32", "sha256": "d4…"}],
  "plot": {"data_key": "X_2Dumap"},
  "runner": {"id": "local", "label": "Local process", "env_hash": "sha256:91be…", "image": null,
             "versions": {"sclab": "0.5.0.dev77", "numpy": "2.3.1"}},
  "started": "2026-12-17T10:15:44+01:00", "ended": "2026-12-17T10:16:05+01:00",
  "peak_memory_bytes": 291000000
}
```

`status` is `succeeded` or `failed` (with `error` as `"Type: message"`, first line). A cancelled or lost job has no
result package.

**Validation (all before anything is written).** A failure refuses the whole result:
"Result refused · <rule>".

1. `format` known; `job_id` is the job's; the job is in `succeeded` and not applied or discarded yet.
2. Every non-optional declared write is present; nothing undeclared is present.
3. `obs_names` hash equals the manifest's (or, per-cell after a subset, the result's cells contain the dataset's: case 4).
4. Shapes: obs-aligned rows = `n_obs`; `obsp` is `n_obs × n_obs`; var-aligned rows = `n_vars`; obsm with no rows of
   NaN unless the step allows it.
5. Dtypes: numeric, bool, string or categorical; no object arrays, no pickles (`allow_pickle=False`); uns values
   plain JSON, arrays or data frames of those dtypes.
6. Size within `max_result_bytes` (default 4× the declared estimate, at least 1 GB).
7. `result.params` differ from the manifest's only in keys the step resolves at run time (sclab:
   `Step.runtime_params`, e.g. `backend`); anything else is refused, as a replay that records other params is.
8. Package paths are relative and stay inside the package (no `..`, no links).

**Apply (atomic).** One call, `job.apply`, which is `Session.apply`: `Step._run` with `compute` fed the job's outputs
instead of calling the step's function. So `_apply_changes` merges, stamps and keeps `uns["sclab"]["citations"]`, and
History, the results registry (`outputs()`), citations and the step's dataset events behave as for a run.

1. Validate; read outputs into memory (new objects, nothing assigned).
2. Staleness check (section 7) against the current stamps; ask when not clean.
3. Run `_run` with the outputs. It records the **prepare-time** `resolved_params` (they read the live `batch_key`,
   `counts_layer` and DE keys at prepare) and never calls `resolved_params` again. It does not run `follow_ups`: Doublet
   Detection's Combine runs from the step's end callback and is skipped on replay, so the app must not run it after apply.
4. Rollback is cheap: `_apply_changes` assigns references, so keeping the old references costs O(keys). An exception
   restores them all and removes the entry ("Apply failed · data unchanged").
5. The job becomes `applied`; the app refreshes panels, results and the plot (`plot` as a run's).

## 6. Life cycle and job store

```
            submit            start            ok
prepared ──────────▶ queued ──────▶ running ─────────▶ succeeded ──▶ applied
                       │               │  error             │
                       │ Cancel        ├──────▶ failed       ├──▶ discarded
                       ▼               │ Cancel              │
                   cancelled ◀─────────┘                     │
                       runner forgot it / heartbeat lost ──▶ lost
```

| State | Meaning | Ends |
|---|---|---|
| `queued` | submitted, waiting for the runner | `running`, `cancelled`, `lost` |
| `running` | the runner works on it | `succeeded`, `failed`, `cancelled`, `lost` |
| `succeeded` | result fetched into the store | `applied`, `discarded` (by the user) |
| `failed` | the step raised; error and log kept | `discarded`; Retry makes a new job |
| `cancelled` | Cancel took effect; the data was never touched | (final) |
| `lost` | the runner no longer knows it, or no heartbeat for `lost_after` (runner-reported, default 10 min) | Re-run makes a new job |

`applied` and `discarded` are final states of the store, not of the runner. Nothing touches the data before apply,
so Cancel, a failure and a lost job never need a restore point or a restore.

**Store (Proposal).**

| Backend | Where | Kept by |
|---|---|---|
| Kernel (setups 1, 3, 4) | `<root>/.sclab/jobs/<job-id>/` (the Jupyter root, where `.sclab/files` and `.sclab/uploads` already live) | the sclab-web server extension (it runs the runners and survives a kernel restart) |
| Browser | browser storage: `sclab-jobs/<job-id>/` | the page; a worker runner writes its result there |

Per job: the package, `job.json` (state, runner id, the runner's own id, timestamps, `dataset`: name, source,
lineage, live id), and the result once fetched. On dataset open, the app lists the store's jobs for that dataset
(same source and lineage, or same name and `obs_names` hash): "UMAP ready · Apply" survives a closed tab or a
kernel restart. Applied and discarded jobs are deleted after 7 days; the rest stay until applied, discarded or
removed in Settings → Jobs, which shows their size.

Concurrency: the in-kernel runner keeps today's one-at-a-time job. Detached runners run several, within each
runner's `max_concurrent`. Prepare and apply are short kernel calls; the kernel is free while a detached job runs.

## 7. Staleness and apply

At apply, the job's recorded stamps are compared with the dataset's, checked in this order:

| # | Condition | State | Actions | History |
|---|---|---|---|---|
| 4 | `axis/obs` changed (cells dropped) | Stale, unless `per_cell` | per-cell: Apply (to the cells left); else as case 3 | per-cell: normal entry, `cells_applied` noted |
| 3 | a read's stamp changed (or its hash, without lineage) | Stale | **Re-run** (params prefilled) · Discard · Apply anyway | Apply anyway: entry `stale: true`, row "From older inputs · not reproducible" |
| 2 | reads unchanged, a write's stamp changed (written meanwhile) | Output conflict | **Overwrite** · Keep current · Save under a new name (only with a key param) | normal entry (Save as: params carry the new key) |
| 1 | reads and writes unchanged | Clean | Apply (or auto-apply) | normal entry |

`axis/var` changed (genes dropped) is case 3 for a step that reads var-aligned slices, and ignored otherwise.

**Why History stays linear.** A clean apply means the job's inputs at apply time equal its inputs at prepare time.
Recording its entry at the apply position is then a faithful replay order, whatever ran in between. Case 2's
Overwrite keeps that too: it is a re-write of the outputs. Only Apply anyway breaks it, and it is marked.

**Save under a new name** is offered only for steps that have a key param (`key_added`, DE's `name`, scType's and
CellTypist's `key_added`): the app re-runs the apply with that param changed, so the entry records the new key. There is
no rename record: replay and `history_hash` use only step and params. Steps with fixed output names (UMAP `X_2Dumap`,
Neighbors) offer Overwrite or Keep.

**Downstream flags.** Every History entry records its read stamps (`inputs`, request 7). An entry is flagged when one
of its inputs was rewritten later: "Ran on the previous UMAP 2D". This is computed in the app from the History and
the current stamps. It also flags plain re-runs (PCA run again after Neighbors), which is correct.

## 8. History, replay, code

The entry is recorded at apply time with today's fields, plus (Proposal):

```json
{"step": "UMAP", "params": {...}, "status": "success", "time": "<apply time>",
 "job": {"id": "j-7f3a9c2e", "runner": "local", "runner_label": "Local process", "env_hash": "sha256:91be…",
         "image": null, "submitted": "…", "started": "…", "ended": "…", "seconds": 21.0},
 "inputs": {"obsp/connectivities": 33, "uns/neighbors": 33, "obsm/X_pca": 21}}
```

- `versions` are the runner's (from the result), so the script header says what really computed it.
- Replay runs every entry in-kernel by default and ignores `job` (**Proposal**; "Replay on runners" later). An entry
  with `deterministic: "env"` replayed in another environment may differ in the last bits, as today.
- `stale: true` entries replay on whatever inputs exist at that point: the replay warns "Replayed on current inputs".
- Code: `to_code(params)` unchanged; a comment line `# UMAP · Local process · job j-7f3a9c2e` above the block.
- `params` are the prepare-time `resolved_params`; apply records them as they are.
- History rows show the runner as a muted tag when it is not this kernel or this browser.
- The in-kernel runner records no `job` block: its entries look as they do today.

## 9. Runner interface

Discovered through the entry-point group `sclab_web.runners`, like `sclab_web.plugins`. Runners load in the
process that owns the job store: the sclab-web server extension (kernel setups) or the page (browser).

```python
from typing import Literal, Protocol
from dataclasses import dataclass

State = Literal["queued", "running", "succeeded", "failed", "cancelled", "lost"]

@dataclass(frozen=True)
class Capabilities:
    id: str                        # "local", "kernel", "browser", or a plugin's own
    label: str                     # "Local process", "Cluster (GPU, up to 8 h)"
    kind: Literal["kernel", "local", "browser", "remote"]
    max_seconds: int | None        # wall time per job
    max_memory_bytes: int | None
    max_package_bytes: int | None
    max_concurrent: int | None
    gpus: int = 0
    steps: frozenset[str] | None = None    # None: every step with `io`
    cancel: bool = True
    survives: Literal["call", "kernel", "server", "tab"] = "server"   # what the job outlives
    env: dict | None = None        # {"env_hash": ...} or {"image": "<digest>"}
    note: str = ""                 # one muted line for the Run menu ("Queue · ~10 min")

@dataclass
class Status:
    state: State
    progress: tuple[int, int] | None = None   # done, total
    label: str = ""                           # "Fitting path · 2 of 3"
    last_line: str = ""
    queue_position: int | None = None
    error: str | None = None
    started: str | None = None
    ended: str | None = None

class Runner(Protocol):
    def capabilities(self) -> Capabilities: ...
    def check(self, manifest: dict) -> str | None: ...           # why it can't take this job (limits, steps), or None
    def submit(self, package: str) -> str: ...                   # the runner's job id
    def status(self, job_id: str) -> Status: ...
    def cancel(self, job_id: str) -> None: ...
    def fetch_result(self, job_id: str, dest: str) -> None: ...  # writes the result package into dest
    def forget(self, job_id: str) -> None: ...                   # free the runner's copy
```

- Methods are synchronous and called off the server's event loop (a thread pool); `status` is polled (2 s while
  the app is watching, 30 s otherwise). A runner may push status instead (later).
- `check` runs before submit so the Run menu can disable a runner with its reason.
- The executable side is the same everywhere: `python -m sclab_web.jobrun <package> <result-dir>` builds the AnnData
  from `inputs.zarr` and calls `sclab.jobs.execute(manifest, adata)` (request 5), then writes the result.
- **Config** (kernel setups): Jupyter server settings, e.g. `c.SclabWeb.runners = {"local": {"max_concurrent": 2}}`
  plus whatever keys a plugin reads. The app sees only `runners.list` → `[{id, label, kind, limits, note}]`. A
  runner whose plugin fails to load is listed in Settings → Jobs as Failed with its error, as plugins are.
- **API** (kernel setups): REST handlers of the server extension under `sclab/api/jobs` (list, submit, status,
  cancel, discard), with the same auth as the rest of the server (token header or cookie and XSRF). Prepare and apply
  stay kernel comm calls (`job.prepare`, `job.apply`), since they read and write the dataset in the kernel.

**Public runners.**

| Runner | Stage | Survives | Notes |
|---|---|---|---|
| In-kernel (`kernel`) | 2 (refactor of today's path) | the call | No package on disk: slices passed as views, same validate and apply. Cancel = kernel interrupt, as today |
| Local process (`local`) | 2 | Cancel, a kernel restart, a closed tab | A subprocess of the server extension with the kernel's interpreter (`sys.executable`), its own process group, `nice`. Cancel = SIGTERM then SIGKILL to the group (as package installs). `env_hash` = sha256 of the sorted installed distributions |
| Browser worker (`browser`) | 4 | the call, not the tab | A second Pyodide worker with its own heap; package and result in browser storage |
| Fake (`fake`) | 2, tests only | — | Scripted states, delays, failures, results with chosen outputs (invalid ones included); runs the public tests in CI without sclab compute |

**Private deployment.** Cluster runners are plugins in a separate private repo: they implement `Runner`, register
under `sclab_web.runners`, read their settings from the Jupyter server config, and keep any account, queue or
storage detail server-side. How a package reaches the compute side (shared storage, a copy) is the plugin's
business. The app only shows the label and limits the server reports, e.g. "Cluster (GPU, up to 8 h)". This
repo never names a site, host, queue or account.

## 10. UI sketch

All strings are **proposals for the designer** (house style: fragments, " · ").

**Run.** Run stays one click on the step's default runner. Beside it a small menu (chevron), shown when more than
one runner is available:

```
Run on
  ● This kernel            ~20 s · 0.3 GB
  ○ Local process          keeps the app free
  ○ Cluster (GPU, up to 8 h)   Queue · ~10 min
  ─────────────
  Package 45 MB
```

- The choice is remembered per step. A runner that can't take it is greyed with its reason ("Package 1.6 GB · over
  this runner's 1 GB", "Not for this step").
- Running a step whose job is already in flight asks: "UMAP is running on Local process · Run another / Cancel it".

**Jobs.** The single job card stays for the in-kernel runner. Detached jobs get a tray in the top bar ("Jobs · 2")
listing cards:

| State | Card |
|---|---|
| queued | "UMAP · Cluster · Queued · 3rd" · Cancel |
| running | "UMAP · Local process · 1:12" · last line, bar when known · Cancel |
| succeeded | "UMAP ready · Apply" · Apply · Discard (the step chip shows a dot) |
| failed | "UMAP failed · <error>" · Retry · Log · Dismiss |
| cancelled | "UMAP canceled" (fades) |
| lost | "UMAP lost · the runner no longer has it" · Re-run · Dismiss |

A finished job also toasts: "UMAP ready · Apply". Dataset switcher rows with a ready job show "1 ready".

**Auto-apply setting.** Settings → Jobs → "When a job finishes": **Ask** · Apply if nothing changed. Only case 1 is
ever applied automatically; cases 2–4 always ask (open question 2).

**Dialogs.**

- Output conflict: "UMAP 2D changed since this job started" · "Keep current or replace it with this job's"
  · **Overwrite** · Keep current · Save as… (name field; only for steps with a key param).
- Stale: "Inputs changed · PCA ran again since this job started" · **Re-run** · Discard · Apply anyway
  (its tooltip: "From older inputs · not reproducible").
- Cells dropped: "1,200 cells dropped since this job started" · per-cell: "Applies to the 98,800 cells left" ·
  **Apply** · Discard; otherwise as Stale.
- Checking inputs by hash: "Checking inputs · 1.6 GB" (job card line).

**History.** A runner tag ("Local process") after the step; "From older inputs · not reproducible" (amber, as
outside edits); "Ran on the previous UMAP 2D" (muted) on flagged rows.

## 11. Pyodide constraints

- **2 GB heap bug** (Pyodide 314.0.7): a str, bytes or buffer above 2 GB of the wasm heap crosses to JS corrupted.
  Prepare never returns package bytes through a reply: it writes `inputs.zarr` to MEMFS, and the page copies the
  files to browser storage in chunks (the path `dispatch_to` and restore points already take). Apply reads the
  result from MEMFS the same way.
- **4 GB heap**: the package must not copy what it slices. Write slices chunk by chunk from the dataset's own
  arrays; a gene subset of `X` is written in row blocks.
- **Browser worker runner**: a second Pyodide instance (~0.3 GB to boot) with its own 4 GB heap. The main worker
  stays responsive and the job can use more memory than the main heap has free. Browser storage's synchronous access
  handles work only in workers, which this is. It dies with the tab: "lost" on the next open, Re-run offered.
- Packages from the browser to a kernel-side runner are out of scope (switch backend first).

## 12. Security

- A package carries only the declared slices, the resolved params, File params by fingerprint, and the manifest.
  Never the Jupyter token, S3 credentials or presigned URLs, environment variables, absolute paths or the History.
  Prepare refuses a param that looks like a credential or a signed URL (`scrub_urls`, `X-Amz-` checks, as for S3).
- `obs_names` (cell barcodes) go to local runners as they are. For `remote` runners the manifest carries a hash and
  the slices are positional (**Proposal**; config `send_names: true` to opt in).
- Runner credentials (accounts, keys, queues) live in the server's config and the plugin, never in the app, the
  package, History or logs. `runners.list` exposes labels and limits only.
- Results are data, never code: zarr without object dtypes, no pickles, JSON manifests checked against a schema,
  paths confined to the package (section 5).
- Runner plugins are trusted code installed by whoever runs the server. They load in the server process only, never
  in the kernel or the page. `SCLAB_WEB_NO_RUNNERS=1` skips them.
- JupyterHub: the store lives in the user's own server and root, so jobs are per user. Sharing jobs across users is
  out of scope (open question 3).

## 13. Stages

| Stage | Scope | Done when |
|---|---|---|
| 1 | This doc; sclab's I/O contract (requests below) | Reviewed by the user and scLab Dev; the Plan's batches A–D accepted |
| 2 | Data versions; prepare and apply; job store; in-kernel and local-process runners; fake runner; job tray, Apply, the three dialogs; History fields | A UMAP run on Local process survives Cancel of another step, a kernel restart and a closed tab, and applies cleanly; the four cases tested with the fake runner (`tests/py/test_jobs.py`, `test:jobs`); `check:kernel-jobs` on a real server |
| 3 | A cluster runner (private plugin) | The plugin's tests in its own repo; this repo only gains generic hooks it asked for |
| 4 | Browser worker runner; other backends | UMAP on a second Pyodide worker for a dataset near the main heap's limit |

## Plan

scLab Dev's batches. A–D are additive and could land before sclab 0.5.0, marked provisional.

| Batch | Scope | Requests |
|---|---|---|
| A | `IO`, `R`, `W`, `At` types, `io_version`, flags inside `IO`, `"io"` in `step_schema`, `Session.io` | 1, 2, 8 |
| B | Core declarations, `slice`, the writes-within test, Integration and Transfer Metadata onto `compute` | 3, 9, 10 |
| C | Data versions | 4 |
| D | `Session.apply` on `_run` / `compute`; History `job`, `inputs`, `stale`, `cells_applied` | 6, 7 |
| E (later) | The `write_inputs` / `execute` / `read_outputs` package format, 1–2 batches. Unchecked: zarr and numcodecs in Pyodide | 5 |
| 0.6 | Neighbors `key_added` | 11 |

Release split, **pending the user's decision**: E and `key_added` go in 0.6 unless the stage-2 local runner must ship
with 0.5.

## Requests to sclab

What scLab Dev would provide (names are proposals):

1. **`Step.io`** and the types `IO`, `R`, `W`, `At` in `sclab.dataset.processor.schema` (`Data` is taken);
   `step_schema()` (same file) emits `"io"`; `Session.io(step, params)` → the resolved reads and writes (concrete keys,
   `At` paths read, subsets).
2. **`Step.io_version`** (int, default 1), bumped when a step's outputs or their meaning change; recorded in jobs.
3. **Declarations for the core steps** (section 2), and a test per step that runs `execute` on `sclab.jobs.slice(adata,
   io)`, diffs the work copy and checks its writes are within `writes`; it cross-checks `writes` against `Step.outputs`
   and asserts generically that a resolved seed is never None (request 9).
4. **Data versions**: `uns["sclab"]["data_versions"]` (section 3), stamped in `_apply_changes` and, via a fingerprint
   diff, in `_sync_step_history` after every entry; steps with `reshapes` stamp every key they declare; `citations`
   excluded; created for files without one; `Session.data_versions()`; `Session.stamp(keys)` (trivial) for writers
   outside sclab (the live notebook hook).
5. **`sclab.jobs`** (batch E): `slice(adata, io) -> AnnData` (views, no copies where possible), `write_inputs(adata, io,
   path)`, `execute(manifest, adata) -> outputs` (the step run headless on the slice, diffing the work copy, with the
   manifest's `context`), `read_outputs(path)`.
6. **`Session.apply(step, params, outputs, *, slot=None, job=None)`**: `Step._run` with `compute` fed the outputs;
   records the prepare-time `resolved_params` and never calls `resolved_params`; keeps old references for O(keys)
   rollback; a typed error and no change on failure. Plus `Step.runtime_params` (the keys a run may resolve, e.g.
   `backend`).
7. **History fields** `job`, `inputs`, `stale`, `cells_applied` documented in `_history.py`; `inputs` recorded for every
   run, not only jobs; replay ignores `job`; codegen adds the runner comment. No `renamed`: it conflicts with replay and
   `history_hash`, which use only step and params.
8. **`per_cell`, `reshapes`, `deterministic`, `seed`, `follow_ups`** as fields of `IO`, not of `Step`. `follow_ups` is
   descriptive (Doublet Detection's Combine already runs from the end callback).
9. **Seeds never None in a job.** Holds already for Doublet Detection (`resolved_params` fills `default_seed`); it only
   needs the generic assert in request 3's test.
10. **Integration and Transfer Metadata through `compute`**, so their writes are isolated like the background steps'.
    Easy: Integration's stdout capture moves to `broker.jobs.output()`, as Doublet Detection does.
11. **Neighbors `key_added`** (0.6, hard): several graphs side by side. UMAP, Cluster, Transfer Metadata and scType read
    the fixed `obsp/connectivities`, so each needs a `neighbors_key`.

## Open questions

For the user:

1. **Main target**: a specific GPU cluster first, or general (local process and browser worker first, any cluster
   later)? This sets stage 3's priority and whether GPU limits and image digests matter early.
2. **Apply**: automatically when a job finishes cleanly, or always on click? (The sketch: Ask by default, auto-apply
   only for clean results.)
3. **Users**: single lab, or a multi-user JupyterHub from the start? This decides whether the job store and runner
   quotas need per-user accounting and whether jobs can be shared.

For the design:

4. Package format: a minimal AnnData in zarr (proposed) vs npz per slice. Zarr version (v2 as the web saves today, or
   v3)?
5. Replay: always in-kernel (proposed), or offer replaying long steps on their recorded runner?
6. Cell barcodes to remote runners: hashed by default (proposed) or sent as they are?
7. Retention: 7 days for applied and discarded jobs, unlimited for ready ones, or a size cap?
8. Store place: `<root>/.sclab/jobs/` for all datasets (proposed), or a `.sclab/jobs/` next to each dataset file
   (then where for URL and S3 datasets)?
9. Which steps get `per_cell=True` beyond plugin classifiers? Few current ones qualify.
10. Several live datasets in one kernel: a job applies only to the dataset it was prepared from (by lineage); should
    the tray show jobs of datasets that are not loaded?
11. Is a GPU result (`deterministic: "env"` on another environment) acceptable as reproducible, or should History mark
    runs whose environment differs from the replay's?
