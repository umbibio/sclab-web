// Entry for scripts/test-tips-targets.mjs: the first-visit tips' targets in the rendered UI (SSR over the mock backend).
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { plots } from '../src/lib/state/plots.svelte';
export { results } from '../src/lib/state/results.svelte';
export { openPending } from '../src/lib/state/session';
export { workflows } from '../src/lib/state/workflows.svelte';
export { TIPS } from '../src/lib/state/tips.svelte';
export { default as Workspace } from '../src/lib/ui/workspace/Workspace.svelte';
