// Shareable view links, phase 1 (docs/contracts/view-links.md): a plot tab's or a Genes tab's state, the dataset's name
// and a short fingerprint, and the selection when it is a rule, in the address's fragment ("#v=1&view=<base64url JSON>").
// This module is pure: the format (encode, decode with every field checked), the link's address and the fingerprint's
// input. Opening and copying are in viewLinks.svelte.ts.
//
// Never in a link: a path, a URL, a server address, a cell mask. The address is the app's own (a pinned one stays
// pinned) without its fragment and without the query's kernel address or token.
import type { HistoryEntry } from '../backend';
import { shortText } from '../urlArgs';
import type { SclabFilter, SclabSelection, SclabShape } from '../plot/select';
import { SCALES } from '../plot/scale';
import type { DistSpec, GeneSpec, PlotControls } from './plots.svelte';
import type { GenesOpts } from './genes';

/** The newest format version: a link with a higher one asks for a newer sclab-web. A link says 2 only when its
 *  selection leaves cells out ("not"), so a reader that would drop it refuses the link; else 1. */
export const LINK_V = 2;
/** "not" nested deeper than this is unreadable */
const NOT_MAX = 16;

/** A link longer than this (characters of the fragment) leaves the selection out. */
export const LINK_MAX = 32000;

/** Characters of the readable `name=` beside the payload (more are cut with "…"). */
export const LINK_NAME_MAX = 60;

export const VIEW_LINK_TEXT = {
  copy: 'Copy link to this view',
  copyRow: 'Copy link',
  copied: 'Link copied',
  copiedMask: 'Link copied · selection left out (cell mask)',
  copiedLong: 'Link copied · selection left out (too long)',
  blocked: "Can't copy · clipboard blocked",
  opened: 'Opened linked view',
  replaced: 'selection replaced',
  differs: 'file differs from the linked one',
  missing: (names: string[]) => `not in this dataset: ${names.join(', ')}`,
  newer: 'This link needs a newer sclab-web · reload to update',
  bad: "Can't read this link",
  bannerNone: (name: string) => `Link to a view of ${name} · open it to apply`,
  bannerOther: (name: string) => `Link to a view of ${name} · a different dataset is open`,
  applyHere: 'Apply here',
  open: 'Open…',
  openExample: 'Open example',
  dismiss: 'Dismiss',
  undo: 'Undo',
};

export type LinkKind = 'plot' | 'genes';

/** A Genes tab's settings in a link (`o`: the display options that differ from the defaults, fit and period always). */
export interface LinkGenes {
  gene: string;
  layer: string | null;
  x: string;
  split: string;
  cells: 'all' | 'selection';
  o: Partial<GenesOpts>;
}

/** The selection as a rule: sclab's filters (one per obs column), at most one box or lasso, and the selection of the same
 *  kind it leaves out. */
export interface LinkSel {
  filters: Record<string, SclabFilter>;
  shape: SclabShape | null;
  not?: SclabSelection;
}

export interface ViewLinkData {
  kind: LinkKind;
  /** the dataset's display name and the first 8 hex characters of its fingerprint ('' unknown) */
  name: string;
  fp: string;
  /** the name as shown, when it isn't `name` (a title): written in the readable `name=` only, never read back */
  label?: string;
  /** plot: the controls that differ from a fresh plot's */
  plot?: Partial<PlotControls>;
  genes?: LinkGenes;
  sel?: LinkSel | null;
}

export type Decoded = { ok: true; link: ViewLinkData } | { ok: false; why: 'newer' | 'bad' };

// ---------------------------------------------------------------- base64url

function b64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(s: string): string {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('not base64url');
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(pad);
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

// ---------------------------------------------------------------- checks

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const strOrNull = (v: unknown): v is string | null => v === null || isStr(v);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => isStr(v) && (list as readonly string[]).includes(v);
const pair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(isNum);

const COLORMAPS = ['viridis', 'Oryel', 'twilight'] as const;
const DIMS = ['1D', '2D', '3D'] as const;

/** Whether a name is safe to carry: not a URL and not a path (a column or gene name never is one). */
const notPathLike = (s: string) => !/:\/\//.test(s);

/** Copy `src[k]` into `out[k]` when `ok` accepts it. */
function take<T extends Obj>(out: T, src: Obj, k: string, ok: (v: unknown) => boolean) {
  if (k in src && ok(src[k])) (out as Obj)[k] = src[k];
}

const geneSpecOk = (v: unknown): v is GeneSpec =>
  isObj(v) && isStr(v.gene) && v.gene !== '' && strOrNull(v.layer) && (v.colorscale === null || v.colorscale === undefined || oneOf(v.colorscale, COLORMAPS));

function distIn(v: unknown): DistSpec | null {
  if (!isObj(v) || !isStr(v.v)) return null;
  const d: Obj = { v: v.v };
  take(d, v, 'layer', strOrNull);
  take(d, v, 'hist', (x) => oneOf(x, ['hist', 'density']));
  take(d, v, 'bins', isStr);
  take(d, v, 'group', strOrNull);
  take(d, v, 'gkind', (x) => oneOf(x, ['violin', 'strip']));
  take(d, v, 'scale', (x) => x === null || oneOf(x, SCALES));
  take(d, v, 'color', isStr);
  take(d, v, 'color_layer', strOrNull);
  take(d, v, 'colormap', (x) => x === null || oneOf(x, COLORMAPS));
  take(d, v, 'color_scale', (x) => x === null || oneOf(x, SCALES));
  take(d, v, 'split', strOrNull);
  return { layer: null, hist: 'hist', bins: 'auto', group: null, gkind: 'violin', ...d } as DistSpec;
}

/** A link's plot controls: the known ones with the right types (others dropped). Sessions read their tabs with it. */
export function plotIn(v: unknown): Partial<PlotControls> | null {
  if (!isObj(v)) return null;
  const c: Obj = {};
  for (const k of ['data_key', 'selected_axes_1', 'selected_axes_2', 'selected_axes_3']) take(c, v, k, isStr);
  take(c, v, 'n_dimensions', (x) => oneOf(x, DIMS));
  take(c, v, 'scale_1', (x) => oneOf(x, SCALES));
  take(c, v, 'scale_2', (x) => oneOf(x, SCALES));
  take(c, v, 'scale_color', (x) => oneOf(x, SCALES));
  take(c, v, 'color', strOrNull);
  take(c, v, 'gene', (x) => x === null || geneSpecOk(x));
  if (isObj(c.gene)) c.gene = { gene: c.gene.gene, layer: c.gene.layer, colorscale: c.gene.colorscale ?? null };
  take(c, v, 'colorscale', (x) => x === null || oneOf(x, COLORMAPS));
  take(c, v, 'marker_size', (x) => isNum(x) && x >= 0.1 && x <= 5);
  take(c, v, 'marker_opacity', (x) => isNum(x) && x >= 0 && x <= 1);
  for (const k of ['aspect_equal', 'enable_hover_info', 'emphasize_values', 'labels_on_plot', 'high_on_top']) take(c, v, k, isBool);
  if ('dist' in v) {
    const d = v.dist === null ? null : distIn(v.dist);
    if (d || v.dist === null) c.dist = d;
  }
  return c as Partial<PlotControls>;
}

const OPT_CHECK: Record<keyof GenesOpts, (v: unknown) => boolean> = {
  mark: (x) => oneOf(x, ['violin', 'strip']),
  box: isBool,
  whisk: (x) => oneOf(x, ['tukey', 'pct']),
  points: isBool,
  width: (x) => oneOf(x, ['pct', 'equal']),
  cellsAs: (x) => oneOf(x, ['points', 'density']),
  bins: (x) => isNum(x) && x >= 1 && x <= 1000 && Number.isInteger(x),
  binMode: (x) => oneOf(x, ['width', 'quantile']),
  fit: (x) => oneOf(x, ['none', 'loess', 'spline']),
  smooth: (x) => isNum(x) && x >= 0 && x <= 1,
  roughness: (x) => isNum(x) && x > 0,
  period: (x) => x === null || (isNum(x) && x > 0),
  band: isBool,
  yscale: (x) => oneOf(x, SCALES),
};

/** A link's Genes tab settings, checked (sessions read their Genes tabs with it); null: unreadable. */
export function genesIn(v: unknown): LinkGenes | null {
  if (!isObj(v) || !isStr(v.gene) || !strOrNull(v.layer) || !isStr(v.x) || !isStr(v.split)) return null;
  const o: Obj = {};
  if (isObj(v.o)) for (const k of Object.keys(OPT_CHECK) as (keyof GenesOpts)[]) take(o, v.o, k, OPT_CHECK[k]);
  return { gene: v.gene, layer: v.layer, x: v.x, split: v.split, cells: v.cells === 'selection' ? 'selection' : 'all', o: o as Partial<GenesOpts> };
}

const litOk = (x: unknown) => isStr(x) || isNum(x) || isBool(x);

function filterIn(v: unknown): SclabFilter | null {
  if (!isObj(v)) return null;
  // `na` is a modifier of isin, not an op
  const { na, ...ops } = v;
  if (na !== undefined && !(isBool(na) && 'isin' in ops)) return null;
  const keys = Object.keys(ops);
  if (keys.length !== 1) return null;
  const k = keys[0];
  const x = v[k];
  if ((k === 'isin' || k === 'not_in') && Array.isArray(x) && x.every(litOk)) return { [k]: x, ...(na && { na }) } as SclabFilter;
  if ((k === 'isna' || k === 'notna') && x === true) return { [k]: x } as SclabFilter;
  if (k === 'between' && pair(x)) return { between: [x[0], x[1]] };
  if ((k === 'ge' || k === 'le') && isNum(x)) return { [k]: x } as SclabFilter;
  return null;
}

function shapeIn(v: unknown): SclabShape | null {
  if (!isObj(v)) return null;
  const basis = v.basis;
  if (basis !== undefined && !isStr(basis)) return null;
  const dims = v.dims;
  const dimsOk = Array.isArray(dims) && dims.length === 2 && (basis !== undefined ? dims.every((d) => isNum(d) && Number.isInteger(d) && d >= 0) : dims.every(isStr));
  if (!dimsOk) return null;
  const base = { ...(basis !== undefined ? { basis } : {}), dims: [dims[0], dims[1]] as [number, number] | [string, string] };
  if (v.type === 'box' && pair(v.x) && pair(v.y)) return { type: 'box', ...base, x: [v.x[0], v.x[1]], y: [v.y[0], v.y[1]] };
  if (v.type === 'lasso' && Array.isArray(v.polygon) && v.polygon.length >= 3 && v.polygon.every(pair)) return { type: 'lasso', ...base, polygon: v.polygon.map((p: [number, number]) => [p[0], p[1]]) };
  return null;
}

function selIn(v: unknown, depth = 0): LinkSel | null {
  if (!isObj(v) || depth > NOT_MAX) return null;
  const filters: Record<string, SclabFilter> = {};
  if (v.f !== undefined) {
    if (!isObj(v.f)) return null;
    for (const [col, f] of Object.entries(v.f)) {
      const g = filterIn(f);
      if (!g) return null;
      filters[col] = g;
    }
  }
  const shape = v.sh === undefined || v.sh === null ? null : shapeIn(v.sh);
  if (v.sh && !shape) return null;
  let not: SclabSelection | undefined;
  if (v.not !== undefined && v.not !== null) {
    const inner = selIn(v.not, depth + 1);
    if (!inner) return null;
    // as sclab takes it: without the empty keys
    not = { ...(Object.keys(inner.filters).length && { filters: inner.filters }), ...(inner.shape && { shape: inner.shape }), ...(inner.not && { not: inner.not }) };
  }
  if (!shape && !not && !Object.keys(filters).length) return null;
  return { filters, shape, ...(not && { not }) };
}

// ---------------------------------------------------------------- encode, decode

/** 7 significant digits: a shape drawn on screen is far coarser (and its link shorter). */
const sig = (x: number) => Number(x.toPrecision(7));

function shapeOut(sh: SclabShape): Obj {
  const base = { type: sh.type, ...(sh.basis !== undefined ? { basis: sh.basis } : {}), dims: sh.dims };
  if (sh.type === 'box') return { ...base, x: sh.x.map(sig), y: sh.y.map(sig) };
  return { ...base, polygon: sh.polygon.map(([a, b]) => [sig(a), sig(b)]) };
}

/** The selection in the payload: `f`, `sh`, `not`, the empty ones left out. */
function selOut(sel: SclabSelection): Obj {
  return { ...(Object.keys(sel.filters ?? {}).length ? { f: sel.filters } : {}), ...(sel.shape ? { sh: shapeOut(sel.shape) } : {}), ...(sel.not ? { not: selOut(sel.not) } : {}) };
}

/** The display name a link carries: no folder, no " (2)" the app adds to a second copy. */
export function linkName(name: string): string {
  return name.replace(/^.*[\\/]/, '').replace(/\s\(\d+\)$/, '');
}

/** Whether the dataset `name` (as the switcher lists it) is the one a link names. */
export const sameName = (name: string, linked: string) => linkName(name) === linked;

/** The readable `name=` before `view=`, for people only (the decoder reads the payload): '' when there is no name, or
 *  it holds an address (never in a link). */
function nameParam(name: string): string {
  const t = notPathLike(name) ? shortText(name, LINK_NAME_MAX) : '';
  return t ? `&name=${encodeURIComponent(t)}` : '';
}

/** A view link beside the viewer tier's address: `src` (with its `title`) first, then `name`, `v`, `view`. */
export function besideSrc(src: string, fragment: string): string {
  if (!src) return fragment;
  const parts = fragment.split('&');
  const isName = (p: string) => p.startsWith('name=');
  return [src, ...parts.filter(isName), ...parts.filter((p) => !isName(p))].join('&');
}

/** The fragment (without "#"): "v=1&name=<the dataset's name>&view=<base64url of the JSON>". */
export function encodeFragment(l: ViewLinkData): string {
  const p: Obj = { k: l.kind, d: { n: linkName(l.name), ...(l.fp ? { f: l.fp.slice(0, 8) } : {}) } };
  if (l.kind === 'plot') p.s = l.plot ?? {};
  else p.s = l.genes;
  const sel = l.sel ? selOut(l.sel) : {};
  if (Object.keys(sel).length) p.sel = sel;
  return `v=${sel.not ? LINK_V : 1}${nameParam(l.label ?? linkName(l.name))}&view=${b64url(JSON.stringify(p))}`;
}

/** Whether a fragment (with or without "#") is a view link: it has `view=`. */
export function isLinkFragment(hash: string): boolean {
  const h = hash.replace(/^#/, '');
  return new URLSearchParams(h).has('view');
}

/** Read a fragment: null when it is not a view link; `newer` for a version above LINK_V; `bad` for anything unreadable. */
export function decodeFragment(hash: string): Decoded | null {
  const h = hash.replace(/^#/, '');
  if (!h || !isLinkFragment(h)) return null;
  const q = new URLSearchParams(h);
  const vs = q.get('v') ?? '';
  if (!/^\d{1,6}$/.test(vs)) return { ok: false, why: 'bad' };
  const v = Number(vs);
  if (v > LINK_V) return { ok: false, why: 'newer' };
  if (v < 1) return { ok: false, why: 'bad' };
  let p: unknown;
  try {
    p = JSON.parse(unb64url(q.get('view') ?? ''));
  } catch {
    return { ok: false, why: 'bad' };
  }
  if (!isObj(p) || !oneOf(p.k, ['plot', 'genes']) || !isObj(p.d) || !isStr(p.d.n) || !p.d.n.trim() || !notPathLike(p.d.n)) return { ok: false, why: 'bad' };
  const fp = isStr(p.d.f) && /^[0-9a-f]{8}$/.test(p.d.f) ? p.d.f : '';
  const link: ViewLinkData = { kind: p.k, name: linkName(p.d.n), fp };
  if (p.k === 'plot') {
    const c = plotIn(p.s ?? {});
    if (!c) return { ok: false, why: 'bad' };
    link.plot = c;
  } else {
    const g = genesIn(p.s);
    if (!g) return { ok: false, why: 'bad' };
    link.genes = g;
  }
  if (p.sel !== undefined && p.sel !== null) {
    const s = selIn(p.sel);
    if (!s) return { ok: false, why: 'bad' };
    link.sel = s;
  }
  return { ok: true, link };
}

/** Query parameters that name a server, carry a secret or tie the address to this browser (a session): never in a
 *  link. */
const PRIVATE_PARAMS = ['kernel', 'token', 'session'];

/** The link: the app's address as it is (a pinned one stays pinned) without its fragment and the private query
 *  parameters, then "#" and the fragment. `demo`: the example dataset it was copied on ("?demo=<id>"). */
export function linkUrl(href: string, fragment: string, demo?: string | null): string {
  const u = new URL(href);
  u.hash = '';
  for (const k of PRIVATE_PARAMS) u.searchParams.delete(k);
  // an example dataset's link opens the example first (`?demo=<id>`); any other link has none
  u.searchParams.delete('demo');
  if (demo) u.searchParams.set('demo', demo);
  return `${u.toString().replace(/#$/, '')}#${fragment}`;
}

/** The address without the fragment, for history.replaceState (path and query as they are). */
export function cleanAddress(loc: { pathname: string; search: string }): string {
  return `${loc.pathname}${loc.search}`;
}

// ---------------------------------------------------------------- what a tab's state puts in a link

/** `c` less what a fresh plot has (`fresh`): only what differs goes into the link. */
export function plotDiff(c: PlotControls, fresh: PlotControls): Partial<PlotControls> {
  const out: Obj = {};
  for (const [k, v] of Object.entries(c)) {
    if (k === 'log_axes_3') continue;
    if (JSON.stringify(v) === JSON.stringify((fresh as unknown as Obj)[k])) continue;
    if (k === 'dist' && isObj(v)) out[k] = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
    else out[k] = v;
  }
  return out as Partial<PlotControls>;
}

/** A Genes tab's options less the defaults (`def`); fit and period always (a new tab picks them by X otherwise). */
export function genesOptsDiff(o: GenesOpts, def: GenesOpts): Partial<GenesOpts> {
  const out: Obj = {};
  for (const [k, v] of Object.entries(o)) if (k === 'fit' || k === 'period' || JSON.stringify(v) !== JSON.stringify((def as unknown as Obj)[k])) out[k] = v;
  return out as Partial<GenesOpts>;
}

// ---------------------------------------------------------------- the fingerprint

/** What the dataset's fingerprint is computed from: the file's size, its cells × genes when opened and the History it
 *  was opened with (step and time). Null when unknown (a merge, a dataset adopted from a kernel). The same file gives
 *  the same text in any browser or kernel; reading the file again for a hash would mean loading it. */
export function fingerprintInput(bytes: number | null | undefined, openShape: [number, number] | null | undefined, history: HistoryEntry[], openHistLen: number): string | null {
  if (!isNum(bytes) || !openShape) return null;
  const hist = history.slice(0, Math.max(0, openHistLen)).map((h) => [h.step, h.time ?? null]);
  return JSON.stringify({ bytes, shape: openShape, history: hist });
}
