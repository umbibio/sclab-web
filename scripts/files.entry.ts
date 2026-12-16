// Entry for scripts/test-files.mjs: the Files library (storage/library.ts), its pure helpers (files.ts), its state
// (state/files.svelte.ts: Settings → Files, Add file, the file field, the History hooks) and the mock backend, bundled
// for node.
export * as F from '../src/lib/files';
export { FileLibrary, LibraryError, memoryDir, opfsDir, sha256Hex } from '../src/lib/storage/library';
export { AddFile, carryFiles, checkEntryFiles, FileFieldState, fileRecords, files, freeName, historyFileText, historyFiles, usedFiles } from '../src/lib/state/files.svelte';
export { historyRows, rowParamSegments, rowParams } from '../src/lib/ui/history/historyRows';
export { MockBackend } from '../src/lib/backend/mock';
export { tableRows } from '../src/lib/storage/s3conn';
export { runtime } from '../src/lib/state/runtime.svelte';
export { toasts } from '../src/lib/state/toasts.svelte';
export { ui } from '../src/lib/state/ui.svelte';
export { fmtCell, KINDS } from '../src/lib/state/resultKinds';
export { sctypeDefaultCluster } from '../src/lib/state/sctype';
export { results } from '../src/lib/state/results.svelte';
