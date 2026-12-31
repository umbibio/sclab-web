// Entry for scripts/test-gene-ids.mjs: renamed and ambiguous gene ids (specs gene-aliases.md §3-4), the pure rules and
// the stores and components that show them, bundled for node as a server (SSR) build over the mock backend.
export { render } from 'svelte/server';
export * as L from '../src/lib/state/geneLabels';
export { statusChoice, statusOfValue, statusValue } from '../src/lib/state/geneIdFilter';
export { geneIdLabels } from '../src/lib/backend/mockGeneIdLabels';
export { runtime } from '../src/lib/state/runtime.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { results, GENE_CUR_COL } from '../src/lib/state/results.svelte';
export { tables, showGenesWithStatus } from '../src/lib/state/tables.svelte';
export { geneLabels } from '../src/lib/state/geneLabels.svelte';
export { geneSearch } from '../src/lib/state/geneSearch.svelte';
export { writesOf } from '../src/lib/state/views.svelte';
export { setMockGeneLayout, MOCK_SUMMARY } from '../src/lib/backend/mock';
export { default as GeneHitText } from '../src/lib/ui/common/GeneHitText.svelte';
export { default as GeneIdMark } from '../src/lib/ui/common/GeneIdMark.svelte';
export { default as FrameTab } from '../src/lib/ui/history/FrameTab.svelte';
export { default as FrameTools } from '../src/lib/ui/history/FrameTools.svelte';
export { default as ResultTable } from '../src/lib/ui/results/ResultTable.svelte';
