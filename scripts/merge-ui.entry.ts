// Entry for scripts/test-merge-ui.mjs: the Merge datasets dialog and the stores behind it, with the mock backend,
// bundled for node as a server (SSR) build so the dialog renders to HTML with the same stores.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { openPending } from '../src/lib/state/session';
export { default as MergeDialog } from '../src/lib/ui/workspace/MergeDialog.svelte';
