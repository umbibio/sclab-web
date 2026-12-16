// Entry for scripts/test-plot-views.mjs: the inspector's plot controls and the pinned views, bundled for node as a
// server (SSR) build, so that PlotControls renders to HTML with the same stores the views read.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { openPending } from '../src/lib/state/session';
export { plots, MAIN, freshControls } from '../src/lib/state/plots.svelte';
export { views } from '../src/lib/state/views.svelte';
export { default as PlotControls } from '../src/lib/ui/plot/PlotControls.svelte';
