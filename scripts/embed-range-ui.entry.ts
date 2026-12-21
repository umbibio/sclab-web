// Entry for scripts/test-embed-range-ui.mjs: range filters on embedding coordinates (docs/contracts/range-filters.md):
// the selection store, the Select tab's components, the Keep / Drop slot's filters and what they drive over the mock
// backend, bundled for node as a server (SSR) build.
export { render } from 'svelte/server';
export { selection } from '../src/lib/state/selection.svelte';
export { selectRun } from '../src/lib/state/selectRun.svelte';
export { fieldErrors } from '../src/lib/state/fieldErrors.svelte';
export { plotData } from '../src/lib/state/plotData.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { MOCK_SUMMARY } from '../src/lib/backend/mock';
export { historyRows } from '../src/lib/ui/history/historyRows';
export { andMask, bandRange, countMask, inBox, inRange, toFilterParams, modeOf, maskReason, summaryOf, fullText } from '../src/lib/plot/select';
export * from '../src/lib/plot/embedRange';
export * from '../src/lib/state/keepDrop';
export { default as SelectPanel } from '../src/lib/ui/select/SelectPanel.svelte';
export { default as FilterCardView } from '../src/lib/ui/select/FilterCardView.svelte';
export { default as AddFilter } from '../src/lib/ui/select/AddFilter.svelte';
export { default as KeepDropFilters } from '../src/lib/ui/workspace/KeepDropFilters.svelte';
export { default as SelectionChip } from '../src/lib/ui/plot/SelectionChip.svelte';
