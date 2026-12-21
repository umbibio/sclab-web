// Entry for scripts/test-doublet-multi.mjs: Doublet detection's Methods (docs/contracts/doublet-multi.md) with the mock
// backend, bundled for node as a server (SSR) build, so that the components render to HTML with the same stores.
export { render } from 'svelte/server';
export * as D from '../src/lib/state/doubletMulti';
export * as P from '../src/lib/state/stepPlot';
export { BackendError } from '../src/lib/backend';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { detMethods } from '../src/lib/state/detMethods.svelte';
export { queue } from '../src/lib/state/queue.svelte';
export { plots } from '../src/lib/state/plots.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { lastRun } from '../src/lib/state/lastRun';
export { openPending } from '../src/lib/state/session';
export { historyRows } from '../src/lib/ui/history/historyRows';
export { default as StepPanel } from '../src/lib/ui/workspace/StepPanel.svelte';
export { default as StepStrip } from '../src/lib/ui/workspace/StepStrip.svelte';
export { default as TopBar } from '../src/lib/ui/workspace/TopBar.svelte';
export { default as HistoryTab } from '../src/lib/ui/history/HistoryTab.svelte';
