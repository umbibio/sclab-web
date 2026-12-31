// Entry for scripts/test-open-folders.mjs: the Open page's This computer tab (spec open-folders.md) with its stores, the
// mock backend and the Datasets page, bundled for node as a server (SSR) build. Imported once per page load.
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { datasetsPage } from '../src/lib/state/datasetsPage.svelte';
export { records } from '../src/lib/state/records.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { log } from '../src/lib/state/log.svelte';
export { picker, browserTab } from '../src/lib/state/picker.svelte';
export { localFolders, FOLDERS_TEXT } from '../src/lib/state/localFolders.svelte';
export { storagePlace, PLACE_TEXT } from '../src/lib/state/storagePlace.svelte';
export { startOver } from '../src/lib/state/startOver.svelte';
export { SO_TEXT } from '../src/lib/state/startOver';
export { openPending } from '../src/lib/state/session';
export { openSelected } from '../src/lib/ui/picker/SelectedData.svelte';
export { default as Picker } from '../src/lib/ui/picker/Picker.svelte';
export { default as FoldersSource } from '../src/lib/ui/picker/FoldersSource.svelte';
export { SESSION_TEXT, readSession, writeSession } from '../src/lib/sessions';
export * as folderLib from '../src/lib/storage/localFolders';
export * as recordsLib from '../src/lib/storage/records';
export { fakeTree, FakeDir } from '../src/lib/dev/fakeFolders';
export { default as SizeCheck } from '../src/lib/ui/sizecheck/SizeCheck.svelte';
