// Entry for scripts/test-pca-ui.mjs: the PCA view's texts, stores and components (docs/contracts/pca-tools.md), bundled
// for node as a server (SSR) build, so that the components render to HTML with the same stores.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { results } from '../src/lib/state/results.svelte';
export { plots, basisName, componentName } from '../src/lib/state/plots.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { pcaViews, openPca, writeLock } from '../src/lib/state/pcaView.svelte';
export * from '../src/lib/pcs';
export { axisLabel } from '../src/lib/plot/embedRange';
export { nameEnrichmentResults } from '../src/lib/enrichmentNames';
export { kindOf } from '../src/lib/state/resultKinds';
export { rowParams } from '../src/lib/ui/history/historyRows';
export { default as PcaView } from '../src/lib/ui/results/PcaView.svelte';
export { default as PcaCompact } from '../src/lib/ui/results/PcaCompact.svelte';
export { default as PcaGeneSetsBlock } from '../src/lib/ui/results/PcaGeneSetsBlock.svelte';
export { default as PcStepNotes } from '../src/lib/ui/workspace/PcStepNotes.svelte';
