// Entry for scripts/test-dataset-switcher-ui.mjs: the dataset switcher, the Datasets page and the Unload / Remove asks
// (docs/contracts/dataset-switcher.md) with their stores and the mock backend, bundled for node as a server (SSR) build
// so the components render to HTML with the same stores.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets, DS_ACT_TEXT } from '../src/lib/state/datasets.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { datasetsPage } from '../src/lib/state/datasetsPage.svelte';
export { memoryPage } from '../src/lib/state/memoryPage.svelte';
export { s3save } from '../src/lib/state/s3save.svelte';
export { DS_TEXT } from '../src/lib/pages';
export { menuStep } from '../src/lib/menuKeys';
export { default as DatasetMenu } from '../src/lib/ui/workspace/DatasetMenu.svelte';
export { default as DatasetDialog } from '../src/lib/ui/workspace/DatasetDialog.svelte';
export { default as DatasetsPage } from '../src/lib/ui/datasets/DatasetsPage.svelte';
