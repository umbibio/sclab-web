// Entry for scripts/test-browser-copies-ui.mjs: the Datasets page's "In this browser" section, the lost copy and missing
// file states and their Load and Merge errors, with the stores and the mock backend, bundled as a server (SSR) build so
// the components render to HTML with the same stores.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets, copyId } from '../src/lib/state/datasets.svelte';
export { datasetsPage } from '../src/lib/state/datasetsPage.svelte';
export { browserCopies, savedText } from '../src/lib/state/browserCopies.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { openPending } from '../src/lib/state/session';
export { default as DatasetDialog } from '../src/lib/ui/workspace/DatasetDialog.svelte';
export { default as MergeDialog } from '../src/lib/ui/workspace/MergeDialog.svelte';
export { default as DatasetsPage } from '../src/lib/ui/datasets/DatasetsPage.svelte';
export { default as BrowserCopies } from '../src/lib/ui/datasets/BrowserCopies.svelte';
export { default as StorageSection } from '../src/lib/ui/settings/StorageSection.svelte';
export { sizeText } from '../src/lib/memory';
