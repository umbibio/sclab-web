// Entry for scripts/test-start-over-ui.mjs: Start over (its dialog, the dataset menu's and History's Start over…, History's
// group "Before start over") with the stores it touches, bundled for node as a server (SSR) build over the mock backend.
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { startOver, StartOverForm } from '../src/lib/state/startOver.svelte';
export { SO_TEXT, SO_FILTER_ABOVE, STARTED_OVER, startOverText } from '../src/lib/state/startOver';
export { MOCK_SUMMARY } from '../src/lib/backend/mock';
export { default as StartOverDialog } from '../src/lib/ui/workspace/StartOverDialog.svelte';
export { datasetsPage } from '../src/lib/state/datasetsPage.svelte';
export { default as DatasetsPage } from '../src/lib/ui/datasets/DatasetsPage.svelte';
export { default as HistoryTab } from '../src/lib/ui/history/HistoryTab.svelte';
export { default as DataPage } from '../src/lib/ui/history/DataPage.svelte';
