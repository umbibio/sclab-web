# Start over (designer spec, 2026-12-17)

Strings are verbatim (sentence case, no trailing periods). Code: src/py/sclab_web/start_over.py, rpc.py
(`start_over.columns`, `dataset.start_over`, the replay of "Started over"), src/lib/state/startOver.ts (strings),
startOver.svelte.ts (form and job), steps.svelte.ts (`BeforeGroup`, `restoreBefore`), ui/workspace/StartOverDialog.svelte,
ui/history/HistoryTab.svelte. Tests: tests/py/test_start_over.py, scripts/test-start-over-ui.mjs and scripts/test-start-over-reload.mjs (`npm run
test:start-over-ui`), scripts/smoke-start-over.mjs (`npm run smoke:start-over`, the browser's Python).

## 1. Where
- "Start over…" in the dataset's ⋯ on the Datasets page (the row's and the dataset view's), after Duplicate (current
  dataset only; docs/contracts/datasets-page.md); a quiet text button "Start over…" in the History tab's header. Both
  open the same dialog.
- Off (with the reason as tooltip) while a job runs, for a merge ("The original file isn't available"), and in view only ("Load into
  memory first").

## 2. Dialog
- Title "Start over from the original file?". Body "pbmc-12k reopens as first opened · 8,057 × 18,210": the dataset's
  name and its shape when first opened.
- "Cell columns": segmented "Keep some" | "Clear all", default Keep some. Shown only when there are columns to choose.
- Keep some: a checklist of the obs columns added or changed since open, in two groups, each with All / None:
  - "Yours", checked: labels (`apply_label`), attached metadata, added columns and edited / renamed categories
    (`add_column`, `set_categories`), "Changed outside the app";
  - "From steps", unchecked: everything a step wrote (leiden, scores, doublet calls, QC metrics).
  - Grouping: the last successful History entry since open that wrote the column (sclab's results registry, else the
    entry's own params). A new column nobody claims goes to From steps, or to Yours after a "Changed outside the app".
  - A filter field ("Filter columns") above 12 columns; All / None act on the columns it shows. "No matching columns".
  - Summary "Keeps 3 columns".
- "1,240 dropped cells come back · kept columns are empty for them": when the dataset has fewer cells than at open (a
  Keep / Drop or another filter) and at least one column is kept.
- Muted footer "You can go back from History until you close the dataset". Buttons Cancel and "Start over" (primary).

## 3. Running it
- One dataset job "Starting over" (Cancel), line "Reopening pbmc-12k.h5ad".
- The source is copied again (as Restore does), then read beside the open dataset with the same barcode cap and
  expression choice; the kept columns are joined on by barcode. Only then does it replace the open dataset (same slot,
  same kernel id). Any failure before that leaves the dataset exactly as it was; memory peaks at open dataset + original.
- Re-join: cells not in the kept data are missing. Categoricals keep their categories and order, no "NA" category; int
  and bool become nullable (Int64 / boolean); floats get NaN, strings NA. A kept column of the same name as one in the
  file replaces it.
- Toast "Started over · 3 columns kept". The dataset becomes Modified (closing asks as usual). Steps go back to not run;
  the workflow stays.

## 4. History
- The new History is the file's own rows, then one entry "Started over" with params "kept leiden_named, condition, notes"
  or "cleared all columns". This is what is saved and exported.
- The earlier History stays for the session at the bottom of History in the collapsed group "Before start over" (tooltip
  "Not saved with the dataset"). Each successful row after the file's own has "Restore": back to that row (its restore
  point if it still holds, else reopen the source and replay), the start over undone, toast "Start over undone". The
  group goes when the dataset is closed or removed, or after a Restore from it.
- Replay of "Started over" (Restore, Stop, a kernel or browser Python restart, backend switch) joins the kept columns
  again: from Python's memory, else from their file. dataset.start_over writes them (an HDF5 data frame, dtypes as they
  are) to `~/.cache/sclab-web/start-over/<id>.h5` (`$SCLAB_WEB_START_OVER_DIR`) before it lands; can't write it: no
  start over. A kernel keeps the file on its disk; in the browser the worker copies it to browser storage
  (`sclab-start-over`) and back to Python before a replay. Files older than 30 days go.
- Neither there (no browser storage, the file deleted, a backend switch that falls back to replay on the other side):
  the replay stops at "Started over" with "Can't replay Started over · its kept columns are no longer stored" (a
  warning toast after a restore; the switch's error), then "… later steps lost".

## 5. Errors
- Source gone: "Can't reopen pbmc-12k.h5ad · the original file isn't available" with "Open…" (the open dialog).
- Anything else: "Can't start over · <detail>" ("canceled" when interrupted). The dataset is unchanged either way.

## Decisions
- "Original" = the dataset's source, as Restore reopens it: the file or URL it was opened from (examples reopen their
  URL). A merge has no source: Start over is off.
- After a reload, a dataset loaded from its stored copy or adopted from a kernel (linked to its records entry by the
  lineage id its data carries) takes its entry's source back, with what a read of it gave when opened (`sourceRead`:
  the file's own History length, barcode cap, shape): only a source this backend can read again (storage/records.ts
  `restageSource`): a server file on a kernel of the same server, a plain URL, an S3 object (.h5ad, .h5) in a bucket
  connected here with its key. A file or folder from this computer, a server file in the browser or from another
  server, a 10x folder or Zarr in a bucket, an entry from before `sourceRead`: no source, Start over off ("The original
  file isn't available").
- The kept columns' file is not part of the dataset or its export. Restore points were not used for this: a kernel has
  none.
