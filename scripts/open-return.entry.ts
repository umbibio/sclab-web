// Entry for scripts/test-open-return.mjs: the workspace (Datasets page, loader) with its stores and the mock backend,
// bundled for node as a server (SSR) build.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { datasetsPage } from '../src/lib/state/datasetsPage.svelte';
export { default as Workspace } from '../src/lib/ui/workspace/Workspace.svelte';
export { default as DatasetMenu } from '../src/lib/ui/workspace/DatasetMenu.svelte';
export { default as DatasetsPage } from '../src/lib/ui/datasets/DatasetsPage.svelte';
