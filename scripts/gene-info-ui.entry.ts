// Entry for scripts/test-gene-info-ui.mjs: Attach gene info's panel, its History row and the gene names it picks up
// (docs/contracts/gene-info.md §1), bundled for node as a server (SSR) build over the mock backend.
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { openPending } from '../src/lib/state/session';
export { toasts } from '../src/lib/state/toasts.svelte';
export { files, FileFieldState } from '../src/lib/state/files.svelte';
export { geneLabels } from '../src/lib/state/geneLabels.svelte';
export { geneInfoUi } from '../src/lib/state/geneInfo.svelte';
export { GI_TEXT, GENE_INFO_STEP, matchLine, namesPickup, geneInfoSegments, isGeneInfo } from '../src/lib/state/geneInfoStep';
export { rowParams } from '../src/lib/ui/history/historyRows';
export { setMockGeneLayout, MOCK_SUMMARY } from '../src/lib/backend/mock';
export { default as GeneInfoFields } from '../src/lib/ui/workspace/GeneInfoFields.svelte';
export { default as FilePicker } from '../src/lib/ui/files/FilePicker.svelte';
export { default as StepPanel } from '../src/lib/ui/workspace/StepPanel.svelte';
