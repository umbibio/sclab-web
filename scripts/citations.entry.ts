// Entry for scripts/test-citations.mjs: the Citations tab and History with its References lines, bundled for node as a
// server (SSR) build, so that the components render to HTML with the same stores.
export { render } from 'svelte/server';
export { citations, CIT, refLink, splitAtYear } from '../src/lib/state/citations.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { default as CitationsTab } from '../src/lib/ui/history/CitationsTab.svelte';
export { default as HistoryTab } from '../src/lib/ui/history/HistoryTab.svelte';
export { default as DataPage } from '../src/lib/ui/history/DataPage.svelte';
