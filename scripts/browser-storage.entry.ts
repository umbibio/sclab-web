// Entry for scripts/test-browser-storage.mjs: the browser copies' records and listing (storage/copies.ts), the backing
// states and error mapping (storage/backing.ts) and persistent storage, bundled for node.
export * as C from '../src/lib/storage/copies';
export * as B from '../src/lib/storage/backing';
export { requestPersistent, storagePersist } from '../src/lib/state/storagePersist.svelte';
