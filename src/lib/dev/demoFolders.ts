// The dev server's stand-in folders for the This computer tab (`?folders=<mode>`, dev builds only; never in a
// production build): a synthetic in-memory tree (dev/fakeFolders.ts) behind the folder picker and the folder store, so
// the tab can be seen and shot without touching the real file system. Modes:
//   demo     two folders added: lab-data (listed: folders, .h5ad, 10x .h5, a Zarr store, a 10x mtx folder, two
//            prefixed mtx sets, a Maybe 10x mtx folder, greyed files, the storage folder sclab/) and run-2
//   empty    no folder yet (Add folder… gives lab-data)
//   prompt   lab-data needs permission again (Not connected · Allow access); a request grants it
//   denied   the same, and the request is declined (Access to lab-data was denied)
//   gone     lab-data moved or deleted (Folder not found · Choose folder…)
//   big      one folder of 12,000 files
import { fakeTree, type FakeDir, type FakeRoot } from './fakeFolders';
import { memoryFolderStore, type SavedFolder } from '../storage/localFolders';

const h5adBytes = (n: number) => {
  // the HDF5 signature, then zeros: the header check finds no length to hold it to
  const b = new Uint8Array(n);
  b.set([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]);
  return b;
};

/** lab-data: every kind of row (synthetic names and bytes). */
export function labData(root?: FakeRoot): FakeDir {
  const zarr = { 'zarr.json': '{"zarr_format":3,"node_type":"group","consolidated_metadata":{"metadata":{},"kind":"inline"}}', X: { 'zarr.json': '{}', c: { '0': 64 } } };
  return fakeTree(
    'lab-data',
    {
      'pbmc-3k.h5ad': h5adBytes(48_000),
      'pbmc-10k.h5ad': h5adBytes(120_000),
      'filtered_feature_bc_matrix.h5': h5adBytes(64_000),
      'atlas.zarr': zarr,
      'lung-store': zarr,
      'sample-a': { 'matrix.mtx.gz': 9_000, 'features.tsv.gz': 1_200, 'barcodes.tsv.gz': 800 },
      'sample-b': { 'counts.mtx': 9_000, 'barcodes.tsv': 800, 'notes.txt': 'synthetic' },
      geo: { 'GSM1_matrix.mtx.gz': 9_000, 'GSM1_features.tsv.gz': 1_200, 'GSM1_barcodes.tsv.gz': 800, 'GSM2_matrix.mtx.gz': 7_000, 'GSM2_features.tsv.gz': 1_100, 'GSM2_barcodes.tsv.gz': 700 },
      runs: { 'run-1.h5ad': h5adBytes(20_000), 'run-2.h5ad': h5adBytes(22_000) },
      sclab: { 'sclab-storage.json': '{"v":1,"created":"2026-12-01T00:00:00.000Z"}', datasets: {} },
      'pbmc.h5ad.gz': 30_000,
      'README.txt': 'synthetic',
      'metadata.csv': 'barcode,group\n',
      '.hidden': 'x',
    },
    root,
  );
}

function run2(): FakeDir {
  return fakeTree('run-2', { 'heart.h5ad': h5adBytes(30_000), 'notes.txt': 'synthetic' });
}

function big(): FakeDir {
  const spec: Record<string, number> = {};
  for (let i = 1; i <= 12_000; i++) spec[`cell-${i}.${i % 50 === 0 ? 'h5ad' : 'csv'}`] = 100 + ((i * 7919) % 100_000);
  return fakeTree('big-folder', spec);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Install the stand-ins (before the app's modules load: the picker's first tab reads the folder picker). */
export function installDemoFolders(mode: string) {
  const g = globalThis as any;
  const lab = labData({ perm: mode === 'prompt' || mode === 'denied' ? 'prompt' : 'granted', answer: mode === 'denied' ? 'denied' : 'granted', requests: 0 });
  if (mode === 'gone') lab.gone = true;
  const t = Date.now();
  const saved = (id: string, h: FakeDir, ago: number): SavedFolder => ({ id, handle: h as unknown as FileSystemDirectoryHandle, name: h.name, added: t - ago, used: t - ago });
  const init: SavedFolder[] =
    mode === 'empty'
      ? []
      : mode === 'big'
        ? [saved('lf-0000000000000000000b', big(), 1000)]
        : [saved('lf-0000000000000000000a', lab, 1000), ...(mode === 'demo' ? [saved('lf-00000000000000000002', run2(), 86_400_000 * 3)] : [])];
  g.__sclabFolderStore = memoryFolderStore(init);
  // demo: lab-data's sclab/ is the storage folder (Settings › Storage), its row off and tagged Storage folder
  if (mode === 'demo') g.__sclabDemoStorage = lab;
  // Add folder…: lab-data first, then run-2, then a fresh copy each time
  const queue = [labData(), run2()];
  g.__sclabPickFolder = async () => queue.shift() ?? labData();
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** After the app's modules load (`demo`): Settings › Storage's folder is lab-data's sclab/ (browser storage stays
 *  active: nothing is written there). Use with ?backend=mock. */
export async function afterDemoModules() {
  const g = globalThis as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const lab = g.__sclabDemoStorage as FakeDir | undefined;
  if (!lab) return;
  const sclab = lab.kids.get('sclab') as FakeDir;
  const { storagePlace } = await import('../state/storagePlace.svelte');
  const v = { picked: lab as unknown as FileSystemDirectoryHandle, dir: sclab as unknown as FileSystemDirectoryHandle, name: 'lab-data', key: '2026-12-01T00:00:00.000Z', active: 'browser' as const };
  storagePlace.store = { get: async () => v, set: async () => {} };
}
