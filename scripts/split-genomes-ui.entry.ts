// Entry for scripts/test-split-genomes-ui.mjs: Split genomes in Attach gene info (specs split-genomes.md), bundled for
// node as a server (SSR) build over the mock backend.
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { dsInfo } from '../src/lib/state/datasetInfo.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { openPending } from '../src/lib/state/session';
export { toasts } from '../src/lib/state/toasts.svelte';
export { genomeStore, genomeForm } from '../src/lib/state/genomes.svelte';
export { datasetOrg } from '../src/lib/state/organism.svelte';
export { geneLabels } from '../src/lib/state/geneLabels.svelte';
export { geneInfoUi } from '../src/lib/state/geneInfo.svelte';
export { geneInfoPanel } from '../src/lib/state/geneInfoPanel.svelte';
export { columns } from '../src/lib/state/columns.svelte';
export { enrichUi } from '../src/lib/state/geneSetSteps.svelte';
export { splitGenomes } from '../src/lib/state/splitGenomes.svelte';
export * as SG from '../src/lib/splitGenomes';
export { setGeneInfoUrl } from '../src/lib/geneIndex';
export { setMockPrefixes, setMockGeneLayout } from '../src/lib/backend/mock';
export { parseMockPrefixes } from '../src/lib/backend/mockGeneSwitch';
export { detectPrefixes } from '../src/lib/backend/mockSplitGenomes';
export { PRESETS } from '../src/lib/genomes';
export { glossaryEntry } from '../src/lib/glossary';
export { valueText } from '../src/lib/ui/workflows/valueText';
export { rowParams, rowParamSegments } from '../src/lib/ui/history/historyRows';
export { default as GeneInfoFields } from '../src/lib/ui/workspace/GeneInfoFields.svelte';
export { genomeCodes, genomeForCode } from '../src/lib/geneInfoGenomes';
export { geneInfoRuns, latestByGenome } from '../src/lib/state/geneInfoRecords';
