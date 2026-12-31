// Entry for scripts/test-shortcuts-ui.mjs: the keyboard shortcuts list in the app (the "?" dialog, the step catalog's
// item, Settings › Keyboard), the plot's selection mode menu and legend, and the Workflows slot strip's keyboard
// reorder, with the mock backend, bundled for node as a server (SSR) build.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { workflows } from '../src/lib/state/workflows.svelte';
export { editor } from '../src/lib/state/editor.svelte';
export { plots, MAIN } from '../src/lib/state/plots.svelte';
export { selection } from '../src/lib/state/selection.svelte';
export { selMode } from '../src/lib/state/selMode.svelte';
export { plotData } from '../src/lib/state/plotData.svelte';
export { shortcutsDialog, openShortcuts } from '../src/lib/state/shortcuts.svelte';
export { SHORTCUTS_TEXT } from '../src/lib/util/shortcuts';
export { legendPick, SEL_MODE_TEXT } from '../src/lib/plot/selKeys';
export { default as ShortcutsDialog } from '../src/lib/ui/common/ShortcutsDialog.svelte';
export { default as SettingsPage } from '../src/lib/ui/settings/SettingsPage.svelte';
export { default as StepCatalog } from '../src/lib/ui/workspace/StepCatalog.svelte';
export { default as CellPlot } from '../src/lib/ui/plot/CellPlot.svelte';
export { default as SelectionChip } from '../src/lib/ui/plot/SelectionChip.svelte';
export { default as SlotStrip } from '../src/lib/ui/workflows/SlotStrip.svelte';
export { default as WorkflowsPage } from '../src/lib/ui/workflows/WorkflowsPage.svelte';
export { default as Rail } from '../src/lib/ui/workspace/Rail.svelte';
// the "C" key: the plot bar's Color button and the Color column picker; Settings › Keyboard "Single-key shortcuts"
export { default as PlotArea } from '../src/lib/ui/workspace/PlotArea.svelte';
export { colorPick, plotColorable } from '../src/lib/state/colorPick.svelte';
export { keyPrefs, SINGLE_KEYS_OFF } from '../src/lib/state/shortcuts.svelte';
export { geneSearch } from '../src/lib/state/geneSearch.svelte';
export { pseudotime } from '../src/lib/state/pseudotime.svelte';
export { colorKeyOk, isInvertKey, plotKeyBlocked } from '../src/lib/util/keys';
export { pickKey } from '../src/lib/plot/colorPick';
export { default as SelectPanel } from '../src/lib/ui/select/SelectPanel.svelte';
