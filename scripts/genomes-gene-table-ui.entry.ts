// Entry for scripts/test-genomes-gene-table-ui.mjs: the Genomes genes view (specs genomes-gene-table.md), its state, the
// mock switches that seed it, the pure rules and the mock backend, bundled for node as a server (SSR) build so the page
// renders to HTML with the same stores.
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { files } from '../src/lib/state/files.svelte';
export { genomeStore } from '../src/lib/state/genomes.svelte';
export { genomesPage } from '../src/lib/state/genomesPage.svelte';
export { library } from '../src/lib/state/references.svelte';
export { GenesView, TermsView, geneAliases } from '../src/lib/state/genesView.svelte';
export { seedGenesView, startGenesViewMock } from '../src/lib/state/genesViewMock';
export { REF_TEXT } from '../src/lib/references';
export * as rules from '../src/lib/genesView';
export { default as GenomesPage } from '../src/lib/ui/genomes/GenomesPage.svelte';
export { rowToggles } from '../src/lib/ui/common/DataGrid.svelte';
