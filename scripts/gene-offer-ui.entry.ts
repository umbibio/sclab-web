// Entry for scripts/test-gene-offer-ui.mjs: the gene info offer (the IDs note, Add gene info, hosted tables;
// docs/contracts/gene-info.md §3) over the mock backend, bundled for node as a server (SSR) build.
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { openPending } from '../src/lib/state/session';
export { plots } from '../src/lib/state/plots.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { files } from '../src/lib/state/files.svelte';
export { geneLabels } from '../src/lib/state/geneLabels.svelte';
export { geneInfoUi, GENE_INFO_STEP } from '../src/lib/state/geneInfo.svelte';
export { geneOffer } from '../src/lib/state/geneOffer.svelte';
export { setGeneCatalogUrl, GENE_OFFER_TEXT, hostedSources } from '../src/lib/geneCatalog';
export { setMockGeneLayout } from '../src/lib/backend/mock';
export { default as GeneInfoNote } from '../src/lib/ui/geneinfo/GeneInfoNote.svelte';
export { default as AddGeneInfoDialog } from '../src/lib/ui/geneinfo/AddGeneInfoDialog.svelte';
export { default as GenesPlot } from '../src/lib/ui/plot/GenesPlot.svelte';
export { default as FrameTab } from '../src/lib/ui/history/FrameTab.svelte';
