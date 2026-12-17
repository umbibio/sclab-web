// Entry for scripts/test-view-links-ui.mjs: view links in the app (copy, the banner, opening a link) with the stores
// and the components they touch, bundled for node as a server (SSR) build over the mock backend.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { picker } from '../src/lib/state/picker.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { views } from '../src/lib/state/views.svelte';
export { plotData } from '../src/lib/state/plotData.svelte';
export { openPending } from '../src/lib/state/session';
export { plots, MAIN, freshControls, autoDataKey } from '../src/lib/state/plots.svelte';
export { selection, toFilterParams, modeOf } from '../src/lib/state/selection.svelte';
export { viewLinks, datasetFingerprint } from '../src/lib/state/viewLinks.svelte';
export { VIEW_LINK_TEXT, LINK_MAX, encodeFragment, decodeFragment } from '../src/lib/state/viewLink';
export { default as ViewLinkBanner } from '../src/lib/ui/workspace/ViewLinkBanner.svelte';
export { default as GenesPlot } from '../src/lib/ui/plot/GenesPlot.svelte';
export { default as ViewsPanel } from '../src/lib/ui/views/ViewsPanel.svelte';
export { default as PlotArea } from '../src/lib/ui/workspace/PlotArea.svelte';
