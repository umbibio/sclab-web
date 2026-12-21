# Doublet detection: several methods in one run

Designer spec, as approved. The panel's Flavor select becomes a Methods group; one run covers every checked method.
Follows UMAP's 2D / 3D checkboxes (commit fbfaf35: sequential runs in one job, one History entry each, shown as a pair).

## Spec (verbatim)

- Layout: label "Methods", then three stacked checkboxes. Each has the method name and a muted one-line note:
  - "scrublet · fast, Python"
  - "doubletdetection · slower, Python"
  - "scDblFinder · needs R"
  - An unavailable method has its checkbox disabled, with the existing install offer inline ("Install…").
- Default: scrublet checked if available, otherwise the first available method. Remember the last choice per dataset.
- None checked: Run is disabled, "Choose at least one method".
- Per-method options: one collapsible section per checked method, titled "scrublet options", and so on.
  - With one method checked, its section is open. With several, they're collapsed.
  - A header shows "· 2 changed" when some options differ from the defaults.
  - Unchecked methods show no section.
- Progress strip: "Running · scrublet · 1 of 2 · 0:42". The job chip reads "Doublet detection · 1 of 2".
- One fails: continue with the remaining methods. They're independent, which matches the queue rule that independent steps still run.
  - Keep the finished results. The strip shows "Failed · doubletdetection · <first line>", with Details. The other methods' results stand.
  - All fail: the usual failed state.
- After the run, the plot colors by the label column of the last method that finished, e.g. `scrublet_label`.
- History:
  - One entry per method: "Doublet detection · scrublet".
  - They're grouped as a pair or trio, like UMAP 2D/3D, with the group label "Doublet detection · scrublet, doubletdetection".
  - Combine calls stays as is.

## Correction (one string)

scDblFinder does NOT always need R. sclab runs it in Python when pyscdblfinder and igraph are installed (feature
"scDblFinder-py"; sclab tools/doublet_detection/_scdblfinder.py, backend auto), and R otherwise when use_r is set.
The note reflects what will run here:

- "scDblFinder · Python" when the Python backend is available
- "scDblFinder · R" when only R is
- "scDblFinder · Python or R" when neither is (Install… offers scDblFinder-py)

## Behaviour notes (build)

- Each method is one ordinary single-method `step.run` (`flavor` a string); History entries are the entries sclab writes,
  so every entry replays as a normal single-method run and histories from before this change replay unchanged.
  Workflows and recipes that set `flavor` keep working (that method is checked, the others are not).
- The several methods are one job and one queue item.
- Cancel and Stop keep the methods that finished; the rest do not run.
- Combine calls is untouched (sclab combines after each detection run, as before).

- Toasts (designer, 2026-12-21): "Doublet detection · doubletdetection failed · scrublet done"; stopped in a later method: "Doublet detection · doubletdetection stopped · scrublet done".
