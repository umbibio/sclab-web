// Entry for scripts/test-genomes-ui.mjs: the Genomes page, a reference library (docs/contracts/genomes.md), its store, the rail that reaches it, the
// genome pickers that end with "Add genome…" (the Genomes… dialog, Dataset info's genome field), their stores and the
// mock backend, bundled for node as a server (SSR) build so the components render to HTML with the same stores.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { files } from '../src/lib/state/files.svelte';
export { filesPanel } from '../src/lib/state/filesPanel.svelte';
export { filesPage } from '../src/lib/state/filesPage.svelte';
export { datasetsPage } from '../src/lib/state/datasetsPage.svelte';
export { dsInfo } from '../src/lib/state/datasetInfo.svelte';
export { geneInfoUi } from '../src/lib/state/geneInfo.svelte';
export { genomeStore, genomeForm, patternCounts } from '../src/lib/state/genomes.svelte';
export { genomesPage } from '../src/lib/state/genomesPage.svelte';
export { library } from '../src/lib/state/references.svelte';
export { REF_TEXT } from '../src/lib/references';
export { datasetOrg } from '../src/lib/state/organism.svelte';
export { GENOMES_TEXT, PRESETS, mergeNewer, emptyDoc } from '../src/lib/genomes';
export { GLOSSARY, glossaryEntry } from '../src/lib/glossary';
export { default as Rail } from '../src/lib/ui/workspace/Rail.svelte';
export { default as GenomesPage } from '../src/lib/ui/genomes/GenomesPage.svelte';
export { default as GenomeFormDialog } from '../src/lib/ui/genomes/GenomeFormDialog.svelte';
export { default as GenomesDialog } from '../src/lib/ui/files/GenomesDialog.svelte';
export { default as FilesPage } from '../src/lib/ui/files/FilesPage.svelte';
export { default as InfoDatasetTab } from '../src/lib/ui/datasets/InfoDatasetTab.svelte';
