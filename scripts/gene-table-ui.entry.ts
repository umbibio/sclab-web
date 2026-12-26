// Entry for scripts/test-gene-table-ui.mjs: Make gene table (its state, the dialog), the Files page's Make gene table… button and
// details lines, with the mock backend, bundled for node as a server (SSR) build so the components render to HTML with
// the same stores.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { openPending } from '../src/lib/state/session';
export { files } from '../src/lib/state/files.svelte';
export { filesPage } from '../src/lib/state/filesPage.svelte';
export { filesPanel, isGffName, makeSourceOf, makeSources } from '../src/lib/state/filesPanel.svelte';
export { genomeStore, genomeForm } from '../src/lib/state/genomes.svelte';
export { geneInfoUi } from '../src/lib/state/geneInfo.svelte';
export { geneTable, GENE_TABLE_TEXT, GENE_TABLE_LIMITS, defaultTableName, DESCRIPTION } from '../src/lib/state/geneTable.svelte';
export { gffScan, gffTable } from '../src/lib/backend/mockGeneInfo';
export { FILES_TEXT, descColumn, previewColumns, textPreview } from '../src/lib/files';
export { FP_TEXT } from '../src/lib/pages';
export { default as FilesPage } from '../src/lib/ui/files/FilesPage.svelte';
export { default as MakeGeneTableDialog } from '../src/lib/ui/geneinfo/MakeGeneTableDialog.svelte';
export { default as GeneInfoDialogs } from '../src/lib/ui/geneinfo/GeneInfoDialogs.svelte';
export { default as PreviewView } from '../src/lib/ui/files/PreviewView.svelte';
