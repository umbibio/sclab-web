// The embed's parameters (SPEC.md §2.8): read from the fragment, the query as a fallback (the fragment wins), from a
// host's `set` message, and from a view link's payload (`v` + `view`, read first; the short names override it).
// Every value is checked like a URL parameter: a known name, a string, a bounded length, an enum where there is one.
// Pure (no DOM): tested by scripts/test-embed.mjs.
import { decodeFragment, encodeFragment, LINK_V, type ViewLinkData } from '../lib/state/viewLink';
import { parseTitle } from '../lib/urlArgs';
import type { DistSpec, PlotControls } from '../lib/state/plots.svelte';
import type { GenesOpts } from '../lib/state/genes';
import { GENES_MAX } from './config';
import { parseCam, fmtCam, CAM_DEFAULT } from './cam';

export const PLOTS = ['embedding', 'scatter', 'hist', 'density', 'violin', 'violins', 'strip', 'trend', 'dots'] as const;
export type Plot = (typeof PLOTS)[number];
/** every plot type is drawn (step 2 added the gene plots) */
export const DRAWN: readonly Plot[] = PLOTS;
/** plots of genes only (SPEC §2.3): not there for a labels-only copy, off for a store by cell over the gene cap */
export const GENE_PLOTS: readonly Plot[] = ['violins', 'trend', 'dots'];

/** The short names, in the order the embed writes them. */
export const KEYS = ['src', 'full', 'plot', 'basis', 'dims', 'cam', 'intro', 'color', 'gene', 'genes', 'x', 'y', 'group', 'split', 'fit', 'layer', 'title', 'start', 'frame'] as const;
export type Key = (typeof KEYS)[number];
export type Params = Partial<Record<Key, string>>;

/** The longest value of each kind (characters). */
const MAX_ADDRESS = 2048;
const MAX_NAME = 256;
const ENUMS: Partial<Record<Key, readonly string[]>> = { plot: PLOTS, fit: ['loess', 'none', 'spline'], start: ['visible', 'now'], frame: ['inline', 'modal'] };

/** One value, or undefined when it can't be one: control characters out, bounded, enums exact. */
export function cleanValue(k: Key, raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  // the displayed name, as `?open`'s (plain text, capped)
  if (k === 'title') return parseTitle(raw) ?? undefined;
  // eslint-disable-next-line no-control-regex
  let v = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!v) return undefined;
  // `plot=box`: the earlier name of Violins by group, kept working
  if (k === 'plot' && v === 'box') v = 'violins';
  const en = ENUMS[k];
  if (en) return en.includes(v) ? v : undefined;
  if (k === 'src' || k === 'full') return v.length <= MAX_ADDRESS ? v : undefined;
  if (k === 'dims') {
    // two or three components, each from 1, none twice (the basis's own count is checked against the data: resolve.ts)
    const m = /^(\d{1,4}),(\d{1,4})(?:,(\d{1,4}))?$/.exec(v);
    if (!m) return undefined;
    const d = [m[1], m[2], m[3]].filter((x) => x !== undefined).map(Number);
    return d.every((x) => x >= 1) && new Set(d).size === d.length ? d.join(',') : undefined;
  }
  if (k === 'cam') {
    // azimuth, elevation (degrees), zoom: plain numbers, clamped into the camera's limits (cam.ts)
    const c = v.length <= 40 ? parseCam(v) : null;
    return c ? fmtCam(c) : undefined;
  }
  if (k === 'intro') {
    // 0 or 1; 1 is the default and never written (only `intro=0` is kept)
    return v === '0' ? '0' : undefined;
  }
  if (k === 'genes') {
    const list = v
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && s.length <= MAX_NAME);
    v = [...new Set(list)].slice(0, GENES_MAX).join(',');
    return v || undefined;
  }
  return v.length <= MAX_NAME ? v : undefined;
}

/** The known names of a record, each cleaned; anything else is dropped. */
export function cleanParams(o: unknown): Params {
  const out: Params = {};
  if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
  for (const k of KEYS) {
    if (!Object.prototype.hasOwnProperty.call(o, k)) continue;
    const v = cleanValue(k, (o as Record<string, unknown>)[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

const fromSearch = (s: string): Record<string, string> => {
  const out: Record<string, string> = {};
  try {
    for (const [k, v] of new URLSearchParams(s.replace(/^[#?]/, ''))) if (!(k in out)) out[k] = v;
  } catch {
    /* unreadable: nothing */
  }
  return out;
};

export interface Read {
  params: Params;
  /** the view link's payload, when one was given and read (kept for Explore: its selection is passed on) */
  link: ViewLinkData | null;
  /** `v`/`view` given but unreadable or newer */
  badLink: boolean;
}

/** The parameters of an address: the fragment, the query for what the fragment lacks; a view link's payload first,
 *  then the short names over it. */
export function readParams(hash: string, search: string): Read {
  const f = fromSearch(hash);
  const q = fromSearch(search);
  const short = { ...cleanParams(q), ...cleanParams(f) };
  const linkSrc = 'view' in f ? hash : 'view' in q ? search : '';
  let link: ViewLinkData | null = null;
  let badLink = false;
  if (linkSrc) {
    const d = decodeFragment(linkSrc.replace(/^[#?]/, ''));
    if (d?.ok) link = d.link;
    else badLink = true;
  }
  return { params: { ...(link ? fromLink(link) : {}), ...short }, link, badLink };
}

const enc = (v: string) => encodeURIComponent(v).replace(/%3A/gi, ':').replace(/%2F/gi, '/').replace(/%2C/gi, ',');

/** The short form: `src=…&plot=…`, names in KEYS order, `:`, `/` and `,` left as they are. */
export function serialize(p: Params): string {
  return KEYS.filter((k) => p[k] !== undefined && p[k] !== '')
    .map((k) => `${k}=${enc(p[k]!)}`)
    .join('&');
}

// ---- view links (view-links.md): payload ↔ short names ----

/** sclab's component name → its index from 1 ("X_UMAP 2" of X_umap → 2). */
function compIndex(dataKey: string, axis: string | undefined): number | null {
  if (!axis) return null;
  const m = /^(.*) (\d+)$/.exec(axis);
  if (!m || m[1].toUpperCase() !== dataKey.toUpperCase()) return null;
  return +m[2];
}

/** The short names a payload says (plot kind; a Genes tab is a Trend along its X, which resolve.ts turns into a Violins by group
 *  by it when X is a category column). */
export function fromLink(l: ViewLinkData): Params {
  const p: Params = {};
  if (l.kind === 'genes' && l.genes) {
    p.gene = l.genes.gene;
    if (l.genes.layer) p.layer = l.genes.layer;
    p.plot = 'trend';
    if (l.genes.x) p.x = l.genes.x;
    if (l.genes.split) p.split = l.genes.split;
    const fit = l.genes.o.fit;
    if (fit) p.fit = fit;
    return cleanParams(p);
  }
  const c = l.plot ?? {};
  const dk = c.data_key;
  if (c.n_dimensions === '1D' && c.dist) {
    const d = c.dist;
    const [kind, name] = [d.v.slice(0, d.v.indexOf(':')), d.v.slice(d.v.indexOf(':') + 1)];
    if (kind === 'gene') {
      p.gene = name;
      if (d.layer) p.layer = d.layer;
    } else if (kind === 'obs') p.x = name;
    if (d.group) {
      p.group = d.group;
      p.plot = d.gkind === 'strip' ? 'strip' : 'violin';
      if (d.split) p.split = d.split;
    } else p.plot = d.hist === 'density' ? 'density' : 'hist';
    if (kind === 'gene' && !d.group) p.plot = 'violin';
    return cleanParams(p);
  }
  if (dk === 'metadata') {
    p.plot = 'scatter';
    if (c.selected_axes_1) p.x = c.selected_axes_1;
    if (c.selected_axes_2) p.y = c.selected_axes_2;
  } else if (dk) {
    p.plot = 'embedding';
    p.basis = dk;
    const a = compIndex(dk, c.selected_axes_1);
    const b = compIndex(dk, c.selected_axes_2);
    // always said: a basis of 3 or more components opens in 3D unless the view says 2D (the app's 3D axes default to
    // the first three, as its own links read them). The payload has no camera (view-links.md): `cam` goes beside it.
    if (c.n_dimensions === '3D') {
      const z = compIndex(dk, c.selected_axes_3);
      p.dims = a && b && z && new Set([a, b, z]).size === 3 ? `${a},${b},${z}` : '1,2,3';
    } else p.dims = a && b && a !== b ? `${a},${b}` : '1,2';
  }
  if (c.gene) {
    p.gene = c.gene.gene;
    if (c.gene.layer) p.layer = c.gene.layer;
  } else if (c.color) p.color = c.color;
  return cleanParams(p);
}

/** What the embed shows, resolved against the data (resolve.ts). */
export interface Shown {
  plot: Plot;
  basis: string | null;
  /** the basis's components shown: two, or three for 3D (SPEC §2.11) */
  dims: [number, number] | [number, number, number];
  /** the basis's number of components (0: no embedding shown) */
  comps: number;
  color: string | null;
  gene: string | null;
  genes: string[];
  x: string | null;
  y: string | null;
  group: string | null;
  split: string | null;
  fit: 'loess' | 'none';
  layer: string | null;
}

/** A basis's default components: 1, 2, 3 (3D) for three or more, PCA included, else 1, 2 (SPEC §2.11). */
export const defaultDims = (comps: number): [number, number] | [number, number, number] => (comps >= 3 ? [1, 2, 3] : [1, 2]);

/** Whether the view has the 2D | 3D switch (§2.11): an embedding of a basis with 3 or more components. */
export const hasDimsSwitch = (s: Shown | null | undefined): boolean => !!s && s.plot === 'embedding' && s.comps >= 3;

/** `dims` after the switch is set to `d`: 3D is components 1, 2, 3, 2D is 1, 2, each left out where it is the basis's
 *  default (other components stay a link parameter: there is no control for them). */
export function dimsParam(s: Shown, d: '2D' | '3D'): string | undefined {
  const want = d === '3D' ? '1,2,3' : '1,2';
  return want === defaultDims(s.comps).join(',') ? undefined : want;
}

/** What new params change (Embed apply): nothing (the view shown: a host echoing `view` back as `set` gets no answer,
 *  so the two can't loop), the camera only, the source, or the view. */
export function changeOf(next: Params, cur: Params): 'none' | 'cam' | 'src' | 'view' {
  if (next.src !== cur.src) return 'src';
  if (serialize(next) === serialize(cur)) return 'none';
  return serialize({ ...next, cam: undefined }) === serialize({ ...cur, cam: undefined }) ? 'cam' : 'view';
}

/** The components drawn: the view's, or 1 and 2 when it asks for 3D where 3D can't be drawn (no WebGL, a lost context). */
export const drawnDims = (s: Shown, can3d: boolean): [number, number] | [number, number, number] => (s.dims.length === 3 && !can3d ? [1, 2] : s.dims);

/** The short names of a shown view (no defaults written but the plot type). */
export function shownParams(s: Shown, base: Params): Params {
  const p: Params = { src: base.src, full: base.full, plot: s.plot };
  if (s.plot === 'embedding') {
    if (s.basis) p.basis = s.basis;
    if (s.dims.join(',') !== defaultDims(s.comps).join(',')) p.dims = s.dims.join(',');
    // the camera as it is now (the embed keeps `base.cam` current), unless it is the default
    if (s.dims.length === 3 && base.cam && base.cam !== fmtCam(CAM_DEFAULT)) p.cam = base.cam;
  }
  if (base.intro === '0') p.intro = '0';
  if (s.gene) p.gene = s.gene;
  else if (s.color && (s.plot === 'embedding' || s.plot === 'scatter')) p.color = s.color;
  if (s.genes.length && s.plot === 'dots') p.genes = s.genes.join(',');
  if (s.x && !(s.gene && ['violin', 'strip', 'violins'].includes(s.plot)) && s.plot !== 'dots') p.x = s.x;
  if (s.y && s.plot === 'scatter') p.y = s.y;
  if (s.group) p.group = s.group;
  if (s.split) p.split = s.split;
  if (s.plot === 'trend' && s.fit !== 'loess') p.fit = s.fit;
  if (s.layer) p.layer = s.layer;
  if (base.title) p.title = base.title;
  return cleanParams(p);
}

/** The Genes tab's options a Violins by group or Trend is drawn with (draw.ts GENES_OPTS: a new tab's), as a link carries them:
 *  fit and period always (view-links.md: a new tab picks them by X otherwise). */
const genesO = (fit: 'loess' | 'none'): Partial<GenesOpts> => ({ fit, period: null });

/** The view as a view link (the incoming payload's selection passed on unchanged), for Explore and the `view` message.
 *  Violins by group and Trend are the app's Genes tab (kind genes: a gene by a category, or along a number). A dot plot has no link
 *  kind in v1 (SPEC §7): the first gene by the same group, as a Violins by group. */
export function shownLink(s: Shown, name: string, from: ViewLinkData | null): ViewLinkData {
  const sel = from?.sel ?? null;
  const first = s.gene ?? (s.plot === 'dots' ? (s.genes[0] ?? null) : null);
  if ((s.plot === 'violins' || s.plot === 'dots') && first && s.group)
    return { kind: 'genes', name, fp: '', genes: { gene: first, layer: s.layer, x: s.group, split: s.plot === 'violins' ? (s.split ?? '') : '', cells: 'all', o: genesO('none') }, sel };
  if (s.plot === 'trend' && first && s.x) return { kind: 'genes', name, fp: '', genes: { gene: first, layer: s.layer, x: s.x, split: '', cells: 'all', o: genesO(s.fit) }, sel };
  const c: Partial<PlotControls> = {};
  const g = first;
  if (s.plot === 'embedding' || s.plot === 'scatter') {
    c.data_key = s.plot === 'scatter' ? 'metadata' : (s.basis ?? '');
    if (s.plot === 'scatter') {
      c.selected_axes_1 = s.x ?? '';
      c.selected_axes_2 = s.y ?? '';
    } else {
      c.selected_axes_1 = `${c.data_key.toUpperCase()} ${s.dims[0]}`;
      c.selected_axes_2 = `${c.data_key.toUpperCase()} ${s.dims[1]}`;
      // 3D: the app's Dimensions and Z (the camera stays outside the payload: view-links.md)
      if (s.dims.length === 3) {
        c.n_dimensions = '3D';
        c.selected_axes_3 = `${c.data_key.toUpperCase()} ${s.dims[2]}`;
      }
    }
    if (g) c.gene = { gene: g, layer: s.layer, colorscale: null };
    else if (s.color) c.color = s.color;
  } else {
    const v = g && s.plot !== 'hist' && s.plot !== 'density' ? `gene:${g}` : `obs:${s.x ?? ''}`;
    const grouped = ['violin', 'strip', 'violins', 'dots', 'trend'].includes(s.plot) || (s.plot === 'density' && !!s.group);
    const d: DistSpec = {
      v,
      layer: v.startsWith('gene:') ? s.layer : null,
      hist: s.plot === 'density' ? 'density' : 'hist',
      bins: 'auto',
      group: grouped ? s.group : null,
      gkind: s.plot === 'strip' ? 'strip' : 'violin',
      scale: null,
    };
    if (s.split && grouped) d.split = s.split;
    c.n_dimensions = '1D';
    c.dist = d;
  }
  return { kind: 'plot', name, fp: '', plot: c, sel };
}

/** `v=1&name=<dataset>&view=<payload>` of a shown view; `title`: the name it is shown under, when one was given. */
export const linkFragment = (s: Shown, name: string, from: ViewLinkData | null, title?: string) => encodeFragment({ ...shownLink(s, name, from), ...(title ? { label: title } : {}) });

/** Whether the short form says everything the payload would (no selection to pass on). */
export const shortSays = (from: ViewLinkData | null) => !from?.sel;

export { LINK_V };
