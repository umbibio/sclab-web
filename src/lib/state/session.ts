// Moves between picker and workspace: open after the size check, cancel a read. The first dataset of the page opens
// from the full-page picker (the size check shows the phases). Any later one opens from the loader inside the
// workspace (the switcher's "Open dataset…", or no dataset after Close): datasets.openFromLoader runs it as one job and
// leaves the current dataset first (written to browser storage if it changed).
import { code } from './code.svelte';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { plotData } from './plotData.svelte';
import { plots } from './plots.svelte';
import { results } from './results.svelte';
import { runtime } from './runtime.svelte';
import { steps } from './steps.svelte';
import { tables } from './tables.svelte';
import { ui } from './ui.svelte';
import { views } from './views.svelte';
import { workflows } from './workflows.svelte';

/** Size check Open: read the file, load the steps, enter the workspace. Errors show in the dialog. `keepHvg`: the size
 *  check's "Keep only HVGs" was checked: Preprocess starts with it on (a value the user set). */
export async function openPending(maxBarcodes: number | null, keepHvg = false) {
  if (ui.screen === 'workspace') return datasets.openFromLoader({ view: false, maxBarcodes, keepHvg });
  try {
    const reuse = datasets.reusableFor(dataset.pending?.source);
    await leaveCurrent();
    // the workflow chosen in the app (Standard by default), never one stored in the file
    await dataset.openPending(maxBarcodes, await workflows.refFor());
    if (dataset.pending) dataset.pending.phase = 'preparing';
    steps.reset();
    code.reset();
    results.reset();
    tables.reset();
    plots.reset();
    plotData.reset();
    await datasets.opened(reuse);
    await steps.load();
    plots.applyWorkflowPlot(workflows.active?.plot); // the workflow's [plot], as far as the data has it
    if (keepHvg) await steps.keepOnlyHvgs();
    await views.load();
    dataset.pending = null;
    ui.section = 'analyze';
    ui.setViewOnly(false);
    ui.screen = 'workspace';
  } catch (e) {
    dataset.failPending(e);
  }
}

/** A Zarr after Continue: open it lazily, enter the workspace in view only (HANDOFF "View only": a Zarr that fits can be
 *  loaded later, a too large one stays view only). Errors show in the dialog. */
export async function openView() {
  if (ui.screen === 'workspace') return datasets.openFromLoader({ view: true, maxBarcodes: null, keepHvg: false });
  try {
    const reuse = datasets.reusableFor(dataset.pending?.source);
    await leaveCurrent();
    await dataset.openView(await workflows.refFor());
    if (dataset.pending) dataset.pending.phase = 'preparing';
    steps.reset();
    code.reset();
    results.reset();
    tables.reset();
    plots.reset();
    plotData.reset();
    await datasets.opened(reuse);
    await steps.load();
    plots.applyWorkflowPlot(workflows.active?.plot); // the workflow's [plot], as far as the data has it
    await views.load();
    dataset.pending = null;
    ui.section = 'analyze';
    ui.setViewOnly(true);
    ui.screen = 'workspace';
  } catch (e) {
    dataset.failPending(e);
  }
}

/** The current dataset (if any) leaves memory before the new one is read: "Saving <name> to browser storage" in the
 *  dialog while it is written. A failure leaves it current and shows in the dialog. */
async function leaveCurrent() {
  const p = dataset.pending;
  await datasets.beforeOpen((line) => {
    if (p) Object.assign(p, { phase: 'reading', startedAt: Date.now(), lastLine: line });
  });
}

/** Cancel while reading: Python cannot stop mid-read, so restart it. Back to the picker. */
export function cancelReading() {
  dataset.pending = null;
  runtime.retry();
}
