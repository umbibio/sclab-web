// Entry for scripts/test-gene-aliases-ui.mjs: Attach gene info's genome blocks, hosted releases, dropped files and runs
// per genome (specs gene-aliases.md), bundled for node as a server (SSR) build over the mock backend.
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { dsInfo } from '../src/lib/state/datasetInfo.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { openPending } from '../src/lib/state/session';
export { toasts } from '../src/lib/state/toasts.svelte';
export { files } from '../src/lib/state/files.svelte';
export { library } from '../src/lib/state/references.svelte';
export { genomeStore } from '../src/lib/state/genomes.svelte';
export { datasetOrg } from '../src/lib/state/organism.svelte';
export { geneLabels } from '../src/lib/state/geneLabels.svelte';
export { geneInfoUi } from '../src/lib/state/geneInfo.svelte';
export { geneOffer } from '../src/lib/state/geneOffer.svelte';
export { geneInfoPanel } from '../src/lib/state/geneInfoPanel.svelte';
export { GI_TEXT, GENE_INFO_STEP } from '../src/lib/state/geneInfoStep';
export { geneInfoRuns, latestByGenome } from '../src/lib/state/geneInfoRecords';
export { setGeneInfoUrl, parseIndex } from '../src/lib/geneIndex';
export { setMockGeneLayout, MOCK_SUMMARY } from '../src/lib/backend/mock';
export { MOCK_HOST_PARASITE } from '../src/lib/backend/mockGeneSwitch';
export { valueText } from '../src/lib/ui/workflows/valueText';
export { default as GeneInfoFields } from '../src/lib/ui/workspace/GeneInfoFields.svelte';
export { default as StepPanel } from '../src/lib/ui/workspace/StepPanel.svelte';
export { resourceSize } from '../src/lib/files';
