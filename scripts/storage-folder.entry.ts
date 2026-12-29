// Entry for scripts/test-storage-folder.mjs: storage in a folder on this computer (storage/place.ts, folderCopies.ts,
// moves.ts, library.ts's flat layout), its state (state/storagePlace.svelte.ts) with the Datasets page's rows and the
// mock backend, and the Settings row rendered to HTML, bundled as a server (SSR) build.
export { render } from 'svelte/server';
export * as P from '../src/lib/storage/place';
export * as FC from '../src/lib/storage/folderCopies';
export * as MV from '../src/lib/storage/moves';
export { FileLibrary, opfsDir } from '../src/lib/storage/library';
export { makeRecord, writeRecord, listCopiesIn, BROWSER_TEXT } from '../src/lib/storage/copies';
export { BACKING_TEXT } from '../src/lib/storage/backing';
export { DSP_TEXT, readEntry } from '../src/lib/storage/records';
export { storagePlace, PLACE_TEXT } from '../src/lib/state/storagePlace.svelte';
export { browserCopies } from '../src/lib/state/browserCopies.svelte';
export { datasetsPage } from '../src/lib/state/datasetsPage.svelte';
export { records } from '../src/lib/state/records.svelte';
export { runtime } from '../src/lib/state/runtime.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { default as StoragePlaceRow } from '../src/lib/ui/settings/StoragePlaceRow.svelte';
export { default as PlaceBand } from '../src/lib/ui/datasets/PlaceBand.svelte';
export { default as PlaceDialogs } from '../src/lib/ui/datasets/PlaceDialogs.svelte';
export { sizeText } from '../src/lib/memory';
export { freeStored, checkEntry } from '../src/lib/storage/library';
export { freeName } from '../src/lib/files';
export { storageLock, StorageLock, usesStorage } from '../src/lib/storage/lock';
export { placeSize } from '../src/lib/state/storagePlace.svelte';
export { datasets } from '../src/lib/state/datasets.svelte';
export { toErrorInfo } from '../src/lib/state/runtime.svelte';
export { default as PlaceStrip } from '../src/lib/ui/datasets/PlaceStrip.svelte';
export { default as StoredDatasets } from '../src/lib/ui/picker/StoredDatasets.svelte';
export { default as DatasetView } from '../src/lib/ui/datasets/DatasetView.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { files, browserLibFiles } from '../src/lib/state/files.svelte';
export { PyodideBackend } from '../src/lib/backend/pyodide/client';
export { default as StorageSection } from '../src/lib/ui/settings/StorageSection.svelte';
export { default as DatasetsPage } from '../src/lib/ui/datasets/DatasetsPage.svelte';
