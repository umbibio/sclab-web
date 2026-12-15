// JupyterLab next to the app (the local app, same origin only: docs/contracts/kernel-backends.md "JupyterLab"). The
// server extension's profile says where the server serves Lab (`lab`, a path); the app opens Lab's pages in a new tab
// with no token in any URL (the same origin's cookie login carries the auth). A cross-origin kernel has no `lab`: its
// Lab pages would need the token in the URL.
//
// A notebook on the app's kernel: the notebook file is written next to the dataset through the contents API
// (`<dataset>-live.ipynb`, "-2", "-3" when taken), then a session binds its path to the app's kernel id
// (POST api/sessions {path, type: 'notebook', kernel: {id}}). JupyterLab, opening a notebook, looks for a running
// session with its path and connects to that session's kernel instead of starting one: the notebook runs in the app's
// kernel. Its first cell reads the app's data (sclab_web.live).
import { encodePath } from './contents';

/** A REST call of the kernel connection (JupyterConnection.rest): null for 204, or 404 with `missingOk`. */
export type Rest = <T>(method: string, path: string, body?: unknown, missingOk?: boolean) => Promise<T | null>;

/** The notebook's first cell. */
export const LIVE_CELL = 'from sclab_web import live\nadata = live.adata()';

/** "data/pbmc-12k.h5ad" -> "data"; "pbmc.h5ad" -> "" (the root) */
export function folderOf(path: string): string {
  const parts = path.replace(/\/+$/, '').split('/').filter(Boolean);
  return parts.slice(0, -1).join('/');
}

/** A dataset's name without its file extension: "pbmc-12k.h5ad" -> "pbmc-12k", "pbmc.zarr/" -> "pbmc". */
export function baseName(name: string): string {
  const last = name.replace(/\/+$/, '').split('/').pop() || 'dataset';
  return last.replace(/\.(h5ad|zarr|h5|hdf5|loom|mtx(\.gz)?|tar(\.gz)?)$/i, '') || 'dataset';
}

/** Lab's page of a folder or file under the server root: `/lab/tree/data/My%20file.ipynb` (`/lab/tree` for the root). */
export function labTreeUrl(lab: string, path: string): string {
  const p = encodePath(path);
  return `${lab.replace(/\/+$/, '')}/tree${p ? `/${p}` : ''}`;
}

/** The new notebook (nbformat 4.5): one code cell, the kernel's spec in its metadata (Lab names the kernel by it). */
export function liveNotebook(kernelName: string, dataset: string): Record<string, unknown> {
  return {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      kernelspec: { name: kernelName, display_name: 'Python 3 (ipykernel)', language: 'python' },
      language_info: { name: 'python' },
      // which dataset the app had open: for people reading the file later (the kernel binding is the session's)
      sclab_web: { dataset },
    },
    cells: [{ cell_type: 'code', id: 'sclab-live', metadata: {}, execution_count: null, outputs: [], source: LIVE_CELL }],
  };
}

/** `<dir>/<base>-live.ipynb`, else "-live-2", "-live-3", … : the first name not taken (GET api/contents: 404). */
export async function freeNotebookPath(rest: Rest, dir: string, base: string, tries = 50): Promise<string> {
  for (let i = 1; i <= tries; i++) {
    const name = `${base}-live${i > 1 ? `-${i}` : ''}.ipynb`;
    const path = dir ? `${dir}/${name}` : name;
    const there = await rest('GET', `api/contents/${encodePath(path)}?content=0`, undefined, true);
    if (!there) return path;
  }
  throw new Error(`No free name for ${base}-live.ipynb`);
}

interface SessionModel {
  id: string;
  path: string;
  name?: string;
  type?: string;
  kernel?: { id: string } | null;
}

export interface LiveNotebook {
  /** contents path */
  path: string;
  /** file name */
  name: string;
}

const nameOf = (path: string) => path.split('/').pop() ?? path;

/** Write a new notebook next to the dataset and bind it to kernel `kernelId` (a session). Never overwrites a file. */
export async function createLiveNotebook(
  rest: Rest,
  o: { dir: string; base: string; kernelId: string; kernelName: string; dataset: string },
): Promise<LiveNotebook> {
  const path = await freeNotebookPath(rest, o.dir, o.base);
  await rest('PUT', `api/contents/${encodePath(path)}`, { type: 'notebook', format: 'json', content: liveNotebook(o.kernelName, o.dataset) });
  const s = await rest<SessionModel>('POST', 'api/sessions', { path, name: nameOf(path), type: 'notebook', kernel: { id: o.kernelId } });
  if (s?.kernel?.id !== o.kernelId) throw new Error(`The notebook didn't get the app's kernel`);
  return { path, name: nameOf(path) };
}

/** The notebooks whose session uses kernel `kernelId` (opened from the app, or attached in Lab). */
export async function notebookSessions(rest: Rest, kernelId: string): Promise<LiveNotebook[]> {
  const list = (await rest<SessionModel[]>('GET', 'api/sessions')) ?? [];
  return list.filter((s) => s.kernel?.id === kernelId && (s.type ?? 'notebook') === 'notebook' && /\.ipynb$/i.test(s.path)).map((s) => ({ path: s.path, name: nameOf(s.path) }));
}
