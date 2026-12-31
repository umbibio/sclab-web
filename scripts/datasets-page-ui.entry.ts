// Entry for scripts/test-datasets-page-ui.mjs: the Datasets page (list, dataset view, column picker), the records store
// and the lineage record helpers, with the stores and the mock backend, bundled as a server (SSR) build so the components
// render to HTML with the same stores.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets, copyId } from '../src/lib/state/datasets.svelte';
export { datasetsPage, TABS } from '../src/lib/state/datasetsPage.svelte';
export { records, RECORDS_KEY } from '../src/lib/state/records.svelte';
export { browserCopies } from '../src/lib/state/browserCopies.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { s3connect } from '../src/lib/state/s3connect.svelte';
export { dsInfo } from '../src/lib/state/datasetInfo.svelte';
export { startOver } from '../src/lib/state/startOver.svelte';
export { SO_TEXT } from '../src/lib/state/startOver';
export { default as StartOverDialog } from '../src/lib/ui/workspace/StartOverDialog.svelte';
export { openPending, openView } from '../src/lib/state/session';
export { exportRecords, parseRecords, migrateCopies, sectionOf, entrySource, differsFromRaw, RECORDS_FILE } from '../src/lib/storage/records';
export { placeholder, duplicateOf, LINEAGE_SCHEMA } from '../src/lib/lineage';
export { default as DatasetsPage } from '../src/lib/ui/datasets/DatasetsPage.svelte';
export { default as ColumnPicker } from '../src/lib/ui/datasets/ColumnPicker.svelte';
export { speciesField } from '../src/lib/state/speciesField.svelte';
export { genomeStore } from '../src/lib/state/genomes.svelte';
