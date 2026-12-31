// Entry for scripts/test-gene-info-records.mjs: Attach gene info's records per genome in History, Info › Alignment ›
// Gene info, About and the replay's "isn't in Files" stop (specs gene-aliases.md §6, §7), bundled for node as a
// server (SSR) build over the mock backend.
export { render } from 'svelte/server';
export { runtime } from '../src/lib/state/runtime.svelte';
export { dataset } from '../src/lib/state/dataset.svelte';
export { steps } from '../src/lib/state/steps.svelte';
export { openPending } from '../src/lib/state/session';
export { toasts } from '../src/lib/state/toasts.svelte';
export { genomeStore } from '../src/lib/state/genomes.svelte';
export * from '../src/lib/state/geneInfoRecords';
export { genomeShort } from '../src/lib/geneInfoGenomes';
export { rowParams, rowParamSegments } from '../src/lib/ui/history/historyRows';
export { segmentsText, replayRefusal, aliasRefusal } from '../src/lib/files';
export { writesOf } from '../src/lib/state/views.svelte';
export { REPLAY_DL_TEXT, replayDownloaders, replayDownloadFor, replayGoOn, offerDownload } from '../src/lib/state/replayDownload';
export { default as GeneInfoRow } from '../src/lib/ui/datasets/GeneInfoRow.svelte';
