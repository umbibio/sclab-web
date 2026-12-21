// Entry for scripts/test-dev76-ui.mjs: the UI of sclab dev76's features (R methods, the counts caveat, built-in
// resources, plot presets; docs/contracts/sclab-dev76-ui.md §1, 2, 4, 5) with their stores and the mock backend, bundled
// for node as a server (SSR) build, so that the components render to HTML with the same stores.
export { render } from 'svelte/server';
export { rMethods, R_TEXT } from '../src/lib/state/rMethods.svelte';
export { countsCheck, COUNTS_TEXT } from '../src/lib/state/countsCheck.svelte';
export { resources } from '../src/lib/state/resources.svelte';
export { plotPresets, PRESETS_TEXT } from '../src/lib/state/plotPresets.svelte';
export { plots, MAIN } from '../src/lib/state/plots.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { detMethods } from '../src/lib/state/detMethods.svelte';
export { results } from '../src/lib/state/results.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { citations } from '../src/lib/state/citations.svelte';
export { FileFieldState } from '../src/lib/state/files.svelte';
export { rowParamSegments } from '../src/lib/ui/history/historyRows';
export * as F from '../src/lib/files';
export { openPending } from '../src/lib/state/session';
export { default as BackendSection } from '../src/lib/ui/settings/BackendSection.svelte';
export { default as Toasts } from '../src/lib/ui/workspace/Toasts.svelte';
export { default as NeedsLoad } from '../src/lib/ui/workspace/NeedsLoad.svelte';
export { default as StepPanel } from '../src/lib/ui/workspace/StepPanel.svelte';
export { default as TopBar } from '../src/lib/ui/workspace/TopBar.svelte';
export { ROLES_STEP } from '../src/lib/state/expression';
export { default as FilePicker } from '../src/lib/ui/files/FilePicker.svelte';
export { default as PlotControls } from '../src/lib/ui/plot/PlotControls.svelte';
export { views } from '../src/lib/state/views.svelte';
