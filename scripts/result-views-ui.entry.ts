// Entry for scripts/test-result-views-ui.mjs: the Results tab's viewers (sclab dev76 result views) and their links,
// bundled for node as a server (SSR) build, so that the components render to HTML with the same stores.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { results } from '../src/lib/state/results.svelte';
export { resultViews, VIEWS_TEXT, MAX_ROWS } from '../src/lib/state/resultViews.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { openViews } from '../src/lib/ui/results/actions';
export { renderMarkdown, safeUrl } from '../src/lib/ui/results/views/markdown';
export { FIGURE_HEIGHT, FIGURE_TEXT, figureConfig, figureHeight, figureLayout, imageName } from '../src/lib/ui/results/views/figure';
export { JUMP_AFTER, PANE_TEXT, jumpList, paneSections, entryIcon } from '../src/lib/ui/results/views/registry';
export { windowOf, FIRST_ROWS } from '../src/lib/ui/results/views/virtual';
export { default as ResultsPage } from '../src/lib/ui/results/ResultsPage.svelte';
export { default as ViewsPane } from '../src/lib/ui/results/views/ViewsPane.svelte';
export { default as ViewTable } from '../src/lib/ui/results/views/ViewTable.svelte';
export { default as ViewFigure } from '../src/lib/ui/results/views/ViewFigure.svelte';
export { default as ViewMarkdown } from '../src/lib/ui/results/views/ViewMarkdown.svelte';
export { default as HistoryTab } from '../src/lib/ui/history/HistoryTab.svelte';
export { default as StepPanel } from '../src/lib/ui/workspace/StepPanel.svelte';
