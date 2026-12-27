// Entry for scripts/test-start-page-ui.mjs: the start page with nothing open (docs/contracts/start-page.md): the
// workspace's frame with the rail, the Picker's Stored in this browser, the Datasets, Files pages and Make gene table,
// with their stores and the mock backend, bundled for node as a server (SSR) build.
export { render } from 'svelte/server';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { datasetsPage } from '../src/lib/state/datasetsPage.svelte';
export { records } from '../src/lib/state/records.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { files } from '../src/lib/state/files.svelte';
export { filesPage } from '../src/lib/state/filesPage.svelte';
export { geneInfoUi } from '../src/lib/state/geneInfo.svelte';
export { geneTable } from '../src/lib/state/geneTable.svelte';
export { examples } from '../src/lib/state/examples.svelte';
export { pageKey } from '../src/lib/state/tips.svelte';
export { START_TEXT, STORED_MAX, storedList, storedFacts } from '../src/lib/startPage';
export { dayText } from '../src/lib/storage/records';
export { default as Workspace } from '../src/lib/ui/workspace/Workspace.svelte';
export { default as Rail } from '../src/lib/ui/workspace/Rail.svelte';
export { default as Picker } from '../src/lib/ui/picker/Picker.svelte';
export { openSelected } from '../src/lib/ui/picker/SelectedData.svelte';
export { picker } from '../src/lib/state/picker.svelte';
export { default as DatasetsPage } from '../src/lib/ui/datasets/DatasetsPage.svelte';
export { default as FilesPage } from '../src/lib/ui/files/FilesPage.svelte';
export { default as MakeGeneTableDialog } from '../src/lib/ui/geneinfo/MakeGeneTableDialog.svelte';
