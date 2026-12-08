// Entry for scripts/test-umap-dims.mjs: UMAP Dimensions (2D, 3D; two runs in one job, two History entries as a pair, the
// plot after them), bundled for node.
export * as U from '../src/lib/state/umapDims';
export * as P from '../src/lib/state/stepPlot';
export { fromSclab } from '../src/lib/sizing';
export { BackendError } from '../src/lib/backend';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { plots, MAIN } from '../src/lib/state/plots.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { openPending } from '../src/lib/state/session';
export { historyRows } from '../src/lib/ui/history/historyRows';
