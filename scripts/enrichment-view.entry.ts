// Entry for scripts/test-enrichment-view.mjs: the Enrichment results view (state/enrichment.ts helpers, the
// enrichmentView store, EnrichmentView, EnrichmentCompact, the plot tab) over the mock backend, bundled for node as a
// server (SSR) build.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { results } from '../src/lib/state/results.svelte';
export { plots } from '../src/lib/state/plots.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { openPending } from '../src/lib/state/session';
export * from '../src/lib/state/enrichment';
export * as N from '../src/lib/enrichmentNames';
export { enrichmentViews, openEnrichment } from '../src/lib/state/enrichmentView.svelte';
export { qRampColor } from '../src/lib/plot/colormaps';
export { mockEnrichmentRun, mockEnrichmentReset } from '../src/lib/backend/mockEnrichment';
export { default as EnrichmentView } from '../src/lib/ui/results/EnrichmentView.svelte';
export { default as EnrichmentCompact } from '../src/lib/ui/results/EnrichmentCompact.svelte';
export { default as PlotArea } from '../src/lib/ui/workspace/PlotArea.svelte';
export { default as EnrichmentFigure } from '../src/lib/ui/results/EnrichmentFigure.svelte';
