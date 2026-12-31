// Entry for scripts/test-dataset-info-ui.mjs: the Datasets page with its Info sub-page (docs/contracts/dataset-info.md),
// the Export dialog, the History rows, their stores and the mock backend, bundled for node as a server (SSR) build so the
// components render to HTML with the same stores.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { datasetsPage } from '../src/lib/state/datasetsPage.svelte';
export { dsInfo } from '../src/lib/state/datasetInfo.svelte';
export { s3save } from '../src/lib/state/s3save.svelte';
export { INFO_TEXT } from '../src/lib/datasetInfo';
export { GLOSSARY, glossaryEntry } from '../src/lib/glossary';
export { historyRows } from '../src/lib/ui/history/historyRows';
export { default as DatasetsPage } from '../src/lib/ui/datasets/DatasetsPage.svelte';
export { default as ExportDialog } from '../src/lib/ui/workspace/ExportDialog.svelte';
export { speciesField } from '../src/lib/state/speciesField.svelte';
export { genomeStore } from '../src/lib/state/genomes.svelte';
export { records } from '../src/lib/state/records.svelte';
export { matchSpecies, SHORT_LIST } from '../src/lib/references';
export { lookupSpecies, LookupError, NCBI_SUGGEST, readSuggest } from '../src/lib/taxonomy';
export { default as InfoTab } from '../src/lib/ui/datasets/InfoTab.svelte';
