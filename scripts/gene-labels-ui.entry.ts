// Entry for scripts/test-gene-labels-ui.mjs: the gene label stores and the components that show genes, bundled for node
// as a server (SSR) build over the mock backend (docs/contracts/gene-names.md).
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { openPending } from '../src/lib/state/session';
export { plots, MAIN } from '../src/lib/state/plots.svelte';
export { views } from '../src/lib/state/views.svelte';
export { results, GENE_ID_COL, GENE_DESC_COL } from '../src/lib/state/results.svelte';
export { geneLabels } from '../src/lib/state/geneLabels.svelte';
export { geneSearch } from '../src/lib/state/geneSearch.svelte';
export { geneShortcuts } from '../src/lib/state/geneShortcuts.svelte';
export { rowParams } from '../src/lib/ui/history/historyRows';
export { setMockGeneLayout, MOCK_SUMMARY } from '../src/lib/backend/mock';
export { default as GeneSearch } from '../src/lib/ui/plot/GeneSearch.svelte';
export { default as GeneHitText } from '../src/lib/ui/common/GeneHitText.svelte';
export { default as GenesPlot } from '../src/lib/ui/plot/GenesPlot.svelte';
export { default as GeneShortcuts } from '../src/lib/ui/plot/GeneShortcuts.svelte';
export { default as PlotControls } from '../src/lib/ui/plot/PlotControls.svelte';
export { default as ResultTable } from '../src/lib/ui/results/ResultTable.svelte';
export { default as GeneLabelsBar } from '../src/lib/ui/history/GeneLabelsBar.svelte';
