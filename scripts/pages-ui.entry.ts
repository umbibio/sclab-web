// Entry for scripts/test-pages-ui.mjs: the Datasets and Files pages (docs/contracts/datasets-files-pages.md), the nav
// that reaches them (the left panel, the rail), their stores and the stores they act through, with the mock backend,
// bundled for node as a server (SSR) build so the components render to HTML with the same stores.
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
export { memoryPage } from '../src/lib/state/memoryPage.svelte';
export { leftPanel } from '../src/lib/state/leftPanel.svelte';
export { geneInfoUi } from '../src/lib/state/geneInfo.svelte';
export { NAV_TEXT, DS_TEXT, FP_TEXT } from '../src/lib/pages';
export { GLOSSARY, glossaryEntry } from '../src/lib/glossary';
export { sizeText, usageText } from '../src/lib/memory';
export { default as LeftPanel } from '../src/lib/ui/panel/LeftPanel.svelte';
export { default as FilesPanel } from '../src/lib/ui/panel/FilesPanel.svelte';
export { default as Rail } from '../src/lib/ui/workspace/Rail.svelte';
export { default as DatasetsPage } from '../src/lib/ui/datasets/DatasetsPage.svelte';
export { default as FilesPage } from '../src/lib/ui/files/FilesPage.svelte';
