// UMAP Dimensions (HANDOFF "UMAP 2D and 3D"): the panel's 2D and 3D checkboxes replace sclab's "N components". Checked
// dimensions run one after the other in one job, each one sclab run (n_components 2, then 3) on the same neighbors
// graph, each its own History entry (n_components an int, never a list). Pure.

export type UmapDim = '2D' | '3D';
export const UMAP_DIMS: UmapDim[] = ['2D', '3D'];

/** Run's reason (and the chip's) with none checked. */
export const UMAP_NONE = 'Choose 2D, 3D or both';

/** sclab's step name. */
export const UMAP_STEP = 'umap';

/** The dimension for sclab's n_components (2 or 3), null for anything else. */
export const dimOf = (n: unknown): UmapDim | null => (n === 2 ? '2D' : n === 3 ? '3D' : null);

/** n_components of a dimension. */
export const dimN = (d: UmapDim): number => (d === '3D' ? 3 : 2);

/** The checked dimensions in run order (2D, then 3D), whatever order they were checked in; unknown values drop out. */
export const normDims = (v: unknown): UmapDim[] => UMAP_DIMS.filter((d) => Array.isArray(v) && v.includes(d));

/** The dimensions a panel starts with: the one its n_components default names (the workflow's), else 2D. */
export const defaultDims = (n: unknown): UmapDim[] => [dimOf(n) ?? '2D'];

/** Job card line while several run: "UMAP 2D · 1 of 2". */
export const umapPart = (label: string, d: UmapDim, i: number, of: number): string => `${label} ${d} · ${i + 1} of ${of}`;

/** The job card's line with several presets, from a run's preset progress ("UMAP · tight", i of n): one counter over
 *  every dimension and preset, "UMAP 2D · tight · 2 of 6" (one dimension: "UMAP · tight · 2 of 3", 3D alone "UMAP 3D ·
 *  tight"). `dims`: the job's, `d` the one running. Null for other progress. */
export function umapProgress(label: string, done: number, total: number, dims: UmapDim[], d: UmapDim): { label: string; done: number; total: number } | null {
  const head = 'UMAP · ';
  const at = dims.indexOf(d);
  if (!label.startsWith(head) || at < 0) return null;
  const name = dims.length > 1 ? `UMAP ${d}` : d === '3D' ? 'UMAP 3D' : 'UMAP';
  return { label: `${name} · ${label.slice(head.length)}`, done: at * total + done, total: dims.length * total };
}

/** Toast tail: "" for 2D alone (as any step), " · 3D", " · 2D and 3D". */
export const doneTag = (dims: UmapDim[]): string => (dims.length === 2 ? ' · 2D and 3D' : dims[0] === '3D' ? ' · 3D' : '');

type Entry = { step?: string; params?: Record<string, unknown> | null; status?: string; slot?: string } | undefined;
const key = (s: string | undefined) => (s ?? '').trim().toLowerCase();

/** History entry `cur` is the second run of a UMAP job whose first run is `prev` (2D, then 3D, one slot, both ok). */
export function isUmapPair(prev: Entry, cur: Entry): boolean {
  if (!prev || !cur || key(prev.step) !== UMAP_STEP || key(cur.step) !== UMAP_STEP) return false;
  const ok = (e: NonNullable<Entry>) => !e.status || e.status === 'success';
  return ok(prev) && ok(cur) && prev.params?.n_components === 2 && cur.params?.n_components === 3 && (prev.slot ?? '') === (cur.slot ?? '');
}
