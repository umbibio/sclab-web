// Entry for scripts/test-umap-grid.mjs: the debug UMAP explorer (?debug=umap) with the stores and the components it
// touches, bundled for node as a server (SSR) build over the mock backend.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { openPending } from '../src/lib/state/session';
export { debugFlags, parseFlags } from '../src/lib/state/debugFlags.svelte';
export * as UG from '../src/lib/state/umapGrid.svelte';
export { figureSize } from '../src/lib/plot/umapGridDraw';
export { encode } from '../src/lib/plot/encode';
export { default as TopBar } from '../src/lib/ui/workspace/TopBar.svelte';
export { default as Workspace } from '../src/lib/ui/workspace/Workspace.svelte';
export { default as UmapExplorer } from '../src/lib/ui/debug/UmapExplorer.svelte';
