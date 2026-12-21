// Entry for scripts/test-table-export-ui.mjs: Export table (the Cells and Genes tabs' Export…, its dialog and state) with the
// stores it touches, bundled for node as a server (SSR) build over the mock backend.
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { tables } from '../src/lib/state/tables.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { tableExport, TableExportForm, TX_TEXT, TX_FILTER_ABOVE, samplesSummary } from '../src/lib/state/tableExport.svelte';
export { MOCK_SUMMARY } from '../src/lib/backend/mock';
export { default as TableExportDialog } from '../src/lib/ui/history/TableExportDialog.svelte';
export { default as FrameTools } from '../src/lib/ui/history/FrameTools.svelte';
