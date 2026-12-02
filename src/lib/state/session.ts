// Moves between picker and workspace: open after the size check, cancel a read, leave a dataset.
import { code } from './code.svelte';
import { dataset } from './dataset.svelte';
import { plotData } from './plotData.svelte';
import { plots } from './plots.svelte';
import { results } from './results.svelte';
import { runtime } from './runtime.svelte';
import { steps } from './steps.svelte';
import { tables } from './tables.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';
import { views } from './views.svelte';
import { workflows } from './workflows.svelte';

/** Size check Open: read the file, load the steps, enter the workspace. Errors show in the dialog. `keepHvg`: the size
 *  check's "Keep only HVGs" was checked: Preprocess starts with it on (a value the user set). */
export async function openPending(maxBarcodes: number | null, keepHvg = false) {
  try {
    // the workflow chosen in the app (Standard by default), never one stored in the file
    await dataset.openPending(maxBarcodes, workflows.ref);
    if (dataset.pending) dataset.pending.phase = 'preparing';
    steps.reset();
    code.reset();
    results.reset();
    tables.reset();
    plots.reset();
    plotData.reset();
    await steps.load();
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
  try {
    await dataset.openView(workflows.ref);
    if (dataset.pending) dataset.pending.phase = 'preparing';
    steps.reset();
    code.reset();
    results.reset();
    tables.reset();
    plots.reset();
    plotData.reset();
    await steps.load();
    await views.load();
    dataset.pending = null;
    ui.section = 'analyze';
    ui.setViewOnly(true);
    ui.screen = 'workspace';
  } catch (e) {
    dataset.failPending(e);
  }
}

/** Cancel while reading: Python cannot stop mid-read, so restart it. Back to the picker. */
export function cancelReading() {
  dataset.pending = null;
  runtime.retry();
}

/** Top bar dataset name: back to the picker. The caller confirms first if steps ran. */
export function leaveDataset() {
  steps.reset();
  code.reset();
  results.reset();
  tables.reset();
  plots.reset();
  plotData.reset();
  views.reset();
  toasts.clearShown();
  dataset.close();
  ui.closeCatalog();
  ui.closePeek();
  ui.screen = 'picker';
}
