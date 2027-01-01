// Shareable view links (docs/contracts/view-links.md; the format: viewLink.ts). Copy link (the plot tab's and the Genes
// tab's toolbar, a pinned view's card) puts the app's address with a "#v=1&view=…" fragment on the clipboard. Opening
// one: the fragment is read once at startup (and on hashchange), the address bar is cleaned (history.replaceState),
// and the view opens in a NEW plot or Genes tab as soon as a dataset of the linked name is open; until then a banner at
// the top of the main area offers Open… (and Apply here while another dataset is open) and Dismiss. Fields the dataset
// lacks are left out and named in one toast; a selection rule replaces the selection (Undo). Nothing runs steps or opens
// data by itself: the link only reads what the open dataset has (its columns, genes, coordinates). A link copied on an
// example dataset carries "?demo=<id>" (state/examples.svelte.ts reads it first and opens the example; the link waits
// for it, and its banner offers "Open example" in place of Open…).
import { untrack } from 'svelte';
import type { PlotColor } from '../backend';
import { catLabel } from '../plot/scaleText';
import {
  andMask,
  cellsInShape,
  combine,
  filterCells,
  filterText,
  invertMask,
  modeOf,
  selectionOf,
  toFilterParams,
  valsText,
  type ActiveFilter,
  type CatsShape,
  type FilterCard,
  type NotShape,
  type SclabSelection,
  type SclabShape,
  type SelShape,
} from '../plot/select';
import { sha256Hex } from '../storage/sigv4';
import { dataset } from './dataset.svelte';
import { datasets, type DsRecord } from './datasets.svelte';
import { catColumns, numColumns, OPTS_DEF, type GenesOpts } from './genes';
import { picker } from './picker.svelte';
import { plotData } from './plotData.svelte';
import {
  autoDataKey,
  axisIndex,
  axisKey,
  basisName,
  colorColumns,
  defaultAxes,
  embeddings,
  freshControls,
  groupColumns,
  numericColumns,
  plots,
  resolveDims,
  varParts,
  widthOf,
  type GenesTab,
  type PlotControls,
} from './plots.svelte';
import { runtime } from './runtime.svelte';
import { selection } from './selection.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';
import { controlsOf, genesFigOf, views } from './views.svelte';
import { viewerMode } from '../viewer/mode';
import { VIEWER_TEXT } from '../viewer/text';
import {
  besideSrc,
  cleanAddress,
  decodeFragment,
  encodeFragment,
  fingerprintInput,
  genesOptsDiff,
  LINK_MAX,
  linkName,
  linkUrl,
  plotDiff,
  sameName,
  VIEW_LINK_TEXT as T,
  type LinkGenes,
  type LinkSel,
  type ViewLinkData,
} from './viewLink';
import { layerPick, linkedControls, linkLayer } from './layerPick';

/** What a copy takes: a plot tab's controls or a Genes tab's settings. */
export type LinkState = { kind: 'plot'; controls: PlotControls } | { kind: 'genes'; tab: Pick<GenesTab, 'gene' | 'layer' | 'x' | 'split' | 'cells' | 'o'> };

export interface LinkBanner {
  text: string;
  /** another dataset is open: Apply here is offered */
  other: boolean;
}

const fpCache = new Map<string, string>();

/** The first 8 hex characters of the dataset's fingerprint (SHA-256 of fingerprintInput); '' when unknown. */
export async function datasetFingerprint(rec: DsRecord | undefined): Promise<string> {
  const s = dataset.summary;
  if (!rec || !s) return '';
  const input = fingerprintInput(rec.info?.bytes, rec.openShape, s.history, rec.openHistLen);
  if (!input) return '';
  let fp = fpCache.get(input);
  if (fp === undefined) {
    fp = (await sha256Hex(input)).slice(0, 8);
    fpCache.set(input, fp);
  }
  return fp;
}

/** The selection as a link's rule: the rule, `mask` (it is a cell mask: left out) or null (none). */
function selRule(): LinkSel | 'mask' | null {
  const sel = selection.current;
  if (!sel) return null;
  if (modeOf(sel) !== 'code') return 'mask';
  const p = toFilterParams(sel);
  return 'mask' in p ? 'mask' : p;
}

/** A gene as the open data names it (exact, else the one match ignoring case); null when it has none. A failed read
 *  counts as there (the plot says what is wrong). */
async function geneHere(gene: string): Promise<string | null> {
  try {
    const page = await runtime.backend.call('var.table', { query: gene, limit: 200, columns: [] });
    const names = page.rows.map((r) => String(r[0]));
    if (names.includes(gene)) return gene;
    const ci = names.filter((n) => n.toLowerCase() === gene.toLowerCase());
    if (ci.length === 1) return ci[0];
    return page.total > page.rows.length ? gene : null;
  } catch {
    return gene;
  }
}

class ViewLinks {
  /** the viewer's `roles=` names the data lacks: said with the waiting link's own (one toast) */
  alsoMissing: string[] = [];
  /** a link waiting for its dataset (the banner); null: none */
  pending = $state<ViewLinkData | null>(null);
  /** a link being applied (its reads) */
  applying = $state(false);
  /** the example the waiting link came with (`?demo=<id>#v=1&view=…`, a link copied on an example): the banner's
   *  button opens it ("Open example") */
  demo = $state<string | null>(null);
  /** an example is opening (state/examples.svelte.ts): a waiting link holds, no banner, until it is open */
  hold = $state(false);

  /** The banner at the top of the main area while a link waits: no dataset open, or another one. */
  get banner(): LinkBanner | null {
    const p = this.pending;
    if (!p || this.hold) return null;
    const rec = ui.screen === 'workspace' && !datasets.none ? datasets.current : undefined;
    if (!rec) return { text: T.bannerNone(p.name), other: false };
    if (sameName(rec.name, p.name)) return null; // it applies (see the effect below)
    return { text: T.bannerOther(p.name), other: true };
  }

  // ---------------------------------------------------------------- reading a link

  /** Read the address's fragment (startup, hashchange): a view link waits for its dataset (or applies at once), the
   *  address bar is cleaned; a newer version or an unreadable one says so. Not a view link: nothing happens. */
  read(hash: string = typeof location !== 'undefined' ? location.hash : '') {
    const d = decodeFragment(hash);
    if (!d) return;
    this.clean();
    if (!d.ok) {
      toasts.push(d.why === 'newer' ? 'warning' : 'error', d.why === 'newer' ? T.newer : T.bad);
      return;
    }
    this.pending = d.link;
    this.demo = null;
  }

  /** The address without the fragment (no reload, no history entry). */
  private clean() {
    if (typeof history === 'undefined' || typeof location === 'undefined') return;
    try {
      // the viewer tier keeps its dataset's address (`#src=…`): a reload opens the same data
      const keep = viewerMode.on ? viewerMode.srcFragment() : '';
      history.replaceState(history.state, '', `${cleanAddress(location)}${keep ? `#${keep}` : ''}`);
    } catch {
      // a sandboxed page: the fragment stays, it was read
    }
  }

  /** Startup: read the fragment once, then on every hashchange. */
  start() {
    this.read();
    if (typeof window !== 'undefined') window.addEventListener('hashchange', () => this.read());
  }

  dismiss() {
    this.pending = null;
    this.demo = null;
  }

  /** The banner's Open…: the usual open dialog (Open dataset… with a dataset open; the loader's file source else). */
  openDialog() {
    if (ui.screen === 'workspace' && !datasets.none) {
      datasets.add();
      return;
    }
    picker.tab = runtime.backend.kind === 'kernel' ? 'server' : 'local';
  }

  /** Apply here: the link on the dataset open now (another name). */
  applyHere() {
    void this.applyPending(true);
  }

  /** The dataset open now can take a link: the workspace shows it, nothing is opening, switching or restoring. */
  get ready(): boolean {
    return ui.screen === 'workspace' && !!dataset.summary && !dataset.pending && !datasets.loader && !!datasets.current && !steps.job.dataset && steps.job.phase !== 'restoring';
  }

  /** The waiting link applies when the dataset open now has its name and can take it (the effect below calls this on
   *  every change of those); the promise of the apply, else null. */
  maybeApply(): Promise<void> | null {
    const p = this.pending;
    const rec = datasets.current;
    if (!p || !rec || !this.ready || this.applying || this.hold || !sameName(rec.name, p.name)) return null;
    return untrack(() => this.applyPending(false));
  }

  /** Apply the waiting link to the dataset open now. `here`: Apply here (another name: no fingerprint check). `opened`:
   *  the toast's first words (the viewer's Figures: the figure's label) instead of "Opened linked view". */
  async applyPending(here = false, opened?: string): Promise<void> {
    const link = this.pending;
    if (!link || !this.ready || this.applying) return;
    this.pending = null;
    this.demo = null;
    this.applying = true;
    try {
      await this.apply(link, here, opened);
    } finally {
      this.applying = false;
    }
  }

  /** Open the link's view in a new tab, its selection rule as the selection; one toast says what was left out. */
  private async apply(link: ViewLinkData, here: boolean, opened: string = T.opened) {
    const s = dataset.summary;
    const rec = datasets.current;
    if (!s || !rec) return;
    const id = plotData.dataId();
    const miss: string[] = this.alsoMissing;
    this.alsoMissing = [];
    const missing = (name: string) => {
      if (name && !miss.includes(name)) miss.push(name);
    };
    const layerHere = (l: string | null | undefined): string | null => {
      if (l == null || l === 'X' || s.layers.includes(l) || layerPick.options?.()?.some((o) => o.v === l)) return l ?? null;
      missing(l);
      return null;
    };

    // the selection's columns and coordinates, checked before anything changes
    const sel = link.sel ? await this.selParts(link.sel, missing) : null;

    if (link.kind === 'plot') {
      const c = await this.plotHere(link.plot ?? {}, missing, layerHere);
      plots.openLinked({ kind: 'color', controls: c, highlight: [] });
    } else {
      const g = link.genes!;
      const gene = g.gene ? await geneHere(g.gene) : '';
      if (gene === null) missing(g.gene);
      const cols = [...catColumns(s), ...numColumns(s)];
      // '' : X to choose; a column the data lacks: the default X
      const x = g.x && !cols.includes(g.x) ? (missing(g.x), undefined) : g.x;
      const split = g.split && !catColumns(s).includes(g.split) ? (missing(g.split), '') : g.split;
      const t = plots.genesTab({ gene: gene ?? '', layer: layerHere(g.layer), x, split, cells: g.cells, o: g.o });
      plots.openLinked({ ...t, fitHand: true });
    }
    ui.section = 'analyze';

    let replaced: ReturnType<typeof selection.snapshot> | undefined;
    if (sel && plotData.dataId() === id) {
      const before = selection.current ? selection.snapshot() : null;
      if (selection.replace(sel.cards, sel.parts) && before) replaced = before;
    }

    const fpDiffers = !here && !!link.fp && sameName(rec.name, link.name) && await datasetFingerprint(rec).then((fp) => !!fp && fp !== link.fp);
    const text = [opened, ...(replaced ? [T.replaced] : []), ...(fpDiffers ? [T.differs] : []), ...(miss.length ? [T.missing(miss)] : [])].join(' · ');
    const back = replaced;
    toasts.push(miss.length || fpDiffers ? 'warning' : 'success', text, back ? { label: T.undo, run: () => selection.restore(back) } : null);
  }

  /** A session's cell plot (a tab or the main plot) on the open data (state/sessions.svelte.ts): as a link's, what the
   *  data lacks named in `missing` and left at a fresh plot's. */
  async controlsHere(p: Partial<PlotControls>, missing: (n: string) => void): Promise<PlotControls> {
    return this.plotHere(p, missing, (l) => this.layerIn(l, missing));
  }

  /** A session's Genes tab on the open data: its gene, layer, X and Split by checked as a link's. */
  async genesHere(g: LinkGenes, missing: (n: string) => void): Promise<Omit<GenesTab, 'id'>> {
    const s = dataset.summary;
    const gene = g.gene ? await geneHere(g.gene) : '';
    if (gene === null) missing(g.gene);
    const cols = [...catColumns(s), ...numColumns(s)];
    const x = g.x && !cols.includes(g.x) ? (missing(g.x), undefined) : g.x;
    const split = g.split && !catColumns(s).includes(g.split) ? (missing(g.split), '') : g.split;
    return { ...plots.genesTab({ gene: gene ?? '', layer: this.layerIn(g.layer, missing), x, split, cells: g.cells, o: g.o }), fitHand: true };
  }

  private layerIn(l: string | null | undefined, missing: (n: string) => void): string | null {
    const s = dataset.summary;
    if (l == null || l === 'X' || s?.layers.includes(l) || layerPick.options?.()?.some((o) => o.v === l)) return l ?? null;
    missing(l);
    return null;
  }

  /** The link's plot controls on the open data: what it lacks named (`missing`) and left at a fresh plot's. */
  private async plotHere(p: Partial<PlotControls>, missing: (n: string) => void, layerHere: (l: string | null | undefined) => string | null): Promise<PlotControls> {
    const s = dataset.summary;
    let c: PlotControls = { ...freshControls(), ...p };
    const num = numericColumns(s);
    // the basis and its axes
    if (c.data_key !== 'metadata' && !embeddings(s).some((o) => o.key === c.data_key)) {
      missing(c.data_key);
      const k = autoDataKey(s);
      const ax = defaultAxes(s, k);
      c = { ...c, data_key: k, selected_axes_1: ax[0], selected_axes_2: ax[1], selected_axes_3: '', scale_1: 'linear', scale_2: 'linear' };
    } else if (c.data_key === 'metadata') {
      const def = defaultAxes(s, 'metadata');
      if (!num.includes(c.selected_axes_1)) {
        missing(c.selected_axes_1);
        c = { ...c, selected_axes_1: def[0], scale_1: 'linear' };
      }
      if (!num.includes(c.selected_axes_2)) {
        missing(c.selected_axes_2);
        c = { ...c, selected_axes_2: def[1] !== c.selected_axes_1 ? def[1] : def[0], scale_2: 'linear' };
      }
    } else {
      const w = widthOf(s, c.data_key);
      const keys: ('selected_axes_1' | 'selected_axes_2' | 'selected_axes_3')[] = ['selected_axes_1', 'selected_axes_2', ...(c.n_dimensions === '3D' ? (['selected_axes_3'] as const) : [])];
      keys.forEach((k, i) => {
        if (axisIndex(c.data_key, c[k], w) < 0) {
          missing(c[k]);
          c = { ...c, [k]: axisKey(c.data_key, i) };
        }
      });
    }
    // the color
    if (c.color && !colorColumns(s).includes(c.color)) {
      missing(c.color);
      c = { ...c, color: null };
    }
    if (c.gene) {
      const g = await geneHere(c.gene.gene);
      if (g === null) {
        missing(c.gene.gene);
        c = { ...c, gene: null };
      } else c = { ...c, gene: { ...c.gene, gene: g, layer: layerHere(c.gene.layer) } };
    }
    // 1D
    if (c.dist) {
      const d = { ...c.dist };
      const v = varParts(d.v);
      if (v?.t === 'obs' && !num.includes(v.name)) {
        missing(v.name);
        d.v = '';
      } else if (v?.t === 'gene') {
        const g = await geneHere(v.name);
        if (g === null) {
          missing(v.name);
          d.v = '';
        } else d.v = `gene:${g}`;
      } else if (v?.t === 'comp' && (c.data_key === 'metadata' || axisIndex(c.data_key, v.name, widthOf(s, c.data_key)) < 0)) {
        missing(v.name);
        d.v = '';
      }
      d.layer = layerHere(d.layer);
      const groups = groupColumns(s);
      if (d.group && !groups.includes(d.group)) {
        missing(d.group);
        d.group = null;
      }
      if (d.split && !groups.includes(d.split)) {
        missing(d.split);
        d.split = null;
      }
      const col = d.color ?? '';
      if (col.startsWith('obs:') && !colorColumns(s).includes(col.slice(4))) {
        missing(col.slice(4));
        d.color = 'group';
      } else if (col.startsWith('gene:')) {
        const g = await geneHere(col.slice(5));
        if (g === null) {
          missing(col.slice(5));
          d.color = 'group';
        } else d.color = `gene:${g}`;
      }
      if (d.color_layer !== undefined) d.color_layer = layerHere(d.color_layer);
      c = { ...c, dist: d };
    }
    return resolveDims(c, s);
  }

  /** The selection rule as filter cards and drawn parts with their cells; null (and its columns named) when the data
   *  lacks a column or the basis, or its values can't be read. */
  private async selParts(rule: LinkSel, missing: (n: string) => void): Promise<{ cards: FilterCard[]; parts: { part: SelShape; cells: Uint8Array }[] } | null> {
    const s = dataset.summary;
    const id = plotData.dataId();
    if (!s || !id) return null;
    const obs = new Map(s.obs.map((o) => [o.name, o]));
    const gone: string[] = [];
    for (let r: SclabSelection | undefined = rule; r; r = r.not) {
      for (const [col, f] of Object.entries(r.filters ?? {})) {
        const o = obs.get(col);
        const numeric = o?.kind === 'numeric';
        const values = 'isin' in f || 'not_in' in f || 'isna' in f || 'notna' in f;
        if (!o || numeric === values) gone.push(col);
      }
      const sh = r.shape;
      if (!sh) continue;
      if (sh.basis !== undefined) {
        const w = widthOf(s, sh.basis);
        if (!w || (sh.dims as number[]).some((d) => d >= w)) gone.push(sh.basis);
      } else for (const d of sh.dims as string[]) if (obs.get(d)?.kind !== 'numeric') gone.push(d);
    }
    if (gone.length) {
      gone.forEach(missing);
      return null;
    }
    try {
      return await this.ruleParts(rule, id, new Set(s.obs.filter((o) => o.kind === 'bool').map((o) => o.name)));
    } catch {
      missing('selection');
      return null;
    }
  }

  /** One level of a rule (its columns checked); its "not" as the "Not (…)" part Invert makes. */
  private async ruleParts(rule: SclabSelection, id: number, bools: ReadonlySet<string>): Promise<{ cards: FilterCard[]; parts: { part: SelShape; cells: Uint8Array }[] }> {
    const cards: FilterCard[] = [];
    const parts: { part: SelShape; cells: Uint8Array }[] = [];
    const sh = rule.shape;
    if (sh) {
      const pos = await plotData.positions(id, { data_key: sh.basis ?? 'metadata', x: sh.dims[0], y: sh.dims[1], scale: ['linear', 'linear'] });
      const raw = { x: pos.x, y: pos.y };
      const on = sh.basis !== undefined ? basisName(sh.basis) : (sh.dims as string[]).join(' × ');
      parts.push({ part: { op: 'set', shape: sh as SclabShape, on, exact: true }, cells: cellsInShape(sh, raw, raw, ['linear', 'linear']) });
    }
    for (const [col, f] of Object.entries(rule.filters ?? {})) {
      const bool = bools.has(col);
      const lit = (v: string | number | boolean) => (typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v));
      if ('isin' in f && !f.na) cards.push({ column: col, t: bool ? 'bool' : 'cat', values: f.isin.map(lit), open: false });
      else if ('between' in f) cards.push({ column: col, t: 'num', lo: f.between[0], hi: f.between[1], open: false });
      else if ('ge' in f) cards.push({ column: col, t: 'num', lo: f.ge, hi: null, open: false });
      else if ('le' in f) cards.push({ column: col, t: 'num', lo: null, hi: f.le, open: false });
      else {
        // no card says the missing values: a category part. not_in (they stay) and notna are subtracted ones
        const sub = 'not_in' in f || 'notna' in f;
        const data: PlotColor = await plotData.color(id, { column: col });
        if (data.kind !== 'categorical') throw new Error(col);
        const values = 'not_in' in f ? f.not_in.map(lit) : 'isin' in f ? f.isin.map(lit) : [];
        const missing = 'isna' in f || 'notna' in f || 'isin' in f;
        const cells = filterCells(data, sub ? ('not_in' in f ? { isin: values } : { isna: true }) : f);
        const text = valsText(col, values.map((v) => catLabel(v, data.n_na > 0)), missing);
        const shape: CatsShape = { type: 'cats', column: col, values, ...(bool && { bool }), ...(missing && { missing }), text };
        parts.push({ part: { op: sub ? 'sub' : 'and', shape, on: col, exact: true }, cells });
      }
    }
    if (rule.not) parts.push(await this.notRulePart(rule.not, id, bools));
    return { cards, parts };
  }

  /** A rule's "not": its parts and cards folded into one "Not (…)" part (a second Invert puts them back), its cells
   *  every one the rule under it doesn't pick. */
  private async notRulePart(rule: SclabSelection, id: number, bools: ReadonlySet<string>): Promise<{ part: SelShape; cells: Uint8Array }> {
    const inner = await this.ruleParts(rule, id, bools);
    let shapeMask: Uint8Array | null = null;
    const shapes: SelShape[] = [];
    for (const { part, cells } of inner.parts) {
      const op = shapeMask ? part.op : part.op === 'sub' ? 'sub' : 'set';
      shapeMask = combine(shapeMask ?? (op === 'sub' ? new Uint8Array(cells.length).fill(1) : null), cells, op);
      shapes.push({ ...part, op });
    }
    let picked = shapeMask;
    const filters: ActiveFilter[] = [];
    for (const { column } of inner.cards) {
      const filter = rule.filters![column];
      const cells = filterCells(await plotData.color(id, { column }), filter);
      picked = picked ? andMask(picked, cells) : cells;
      filters.push({ column, filter, text: filterText(column, filter) });
    }
    if (!picked) throw new Error('empty "not"');
    const on = [...new Set(shapes.map((p) => p.on))].join(', ');
    const form = { filters: {}, shape: null, on: null, not: selectionOf(rule) };
    const shape: NotShape = { type: 'not', parts: shapes, filters, form, was: { shapes, shapeMask, cards: inner.cards } };
    return { part: { op: 'and', shape, on, exact: true }, cells: invertMask(picked) };
  }

  // ---------------------------------------------------------------- copying a link

  /** The link of a tab's state (`withSel`: the selection too, when it is a rule): on the clipboard, with its toast. */
  /** Why Copy link is off ('' = it isn't): the viewer tier's signed address is never in a link (SPEC §3.12). */
  get off(): string {
    return viewerMode.signed ? VIEWER_TEXT.cantLinkSigned : '';
  }

  async copy(state: LinkState, withSel = true): Promise<boolean> {
    if (this.off) return false;
    const rec = datasets.current;
    if (!rec || !dataset.summary) return false;
    const built = this.build(state, withSel, await datasetFingerprint(rec));
    if (!built) return false;
    try {
      await navigator.clipboard.writeText(built.url);
    } catch {
      toasts.push('error', T.blocked);
      return false;
    }
    toasts.push('success', built.left === 'mask' ? T.copiedMask : built.left === 'long' ? T.copiedLong : T.copied);
    return true;
  }

  /** The link of a tab's state on the open dataset (`fp`: its fingerprint, '' unknown) and what it leaves out; null
   *  with no dataset. In the viewer: the full viewer's link (its dataset named, no `?embed`). */
  build(state: LinkState, withSel: boolean, fp: string): { url: string; left: '' | 'mask' | 'long' } | null {
    const made = this.encode(state, withSel, fp);
    if (!made) return null;
    const { frag, left } = made;
    // an example dataset: "?demo=<id>#…", opening it loads the example first
    // the viewer tier: the dataset's address beside the payload (`#src=…&name=…&v=1&view=…`)
    const src = viewerMode.on ? viewerMode.srcFragment() : '';
    const url = linkUrl(viewerMode.on ? viewerMode.fullLink(location.href) : location.href, besideSrc(src, frag), viewerMode.on ? null : dataset.summary?.example?.id);
    return { url, left };
  }

  /** The state as a link's fragment (`v=1&name=…&view=…`) and what it leaves out; null with no dataset (or a signed one). */
  encode(state: LinkState, withSel: boolean, fp: string): { frag: string; left: '' | 'mask' | 'long' } | null {
    const rec = datasets.current;
    if (!rec || !dataset.summary || viewerMode.signed) return null;
    const rule = withSel ? selRule() : null;
    const link: ViewLinkData = { kind: state.kind, name: linkName(rec.name), fp, sel: rule && rule !== 'mask' ? rule : null };
    // the viewer shows a configured or titled dataset under its title: the readable `name=` says that
    const title = viewerMode.on ? viewerMode.dataset?.title : undefined;
    if (title) link.label = title;
    if (state.kind === 'plot') link.plot = plotDiff(linkedControls(state.controls), freshControls());
    else {
      const t = state.tab;
      link.genes = { gene: t.gene, layer: linkLayer(t.layer), x: t.x, split: t.split, cells: t.cells, o: genesOptsDiff(t.o, OPTS_DEF) } satisfies LinkGenes;
    }
    let left: '' | 'mask' | 'long' = rule === 'mask' ? 'mask' : '';
    let frag = encodeFragment(link);
    if (frag.length > LINK_MAX && link.sel) {
      link.sel = null;
      left = 'long';
      frag = encodeFragment(link);
    }
    return { frag, left };
  }

  /** Copy link of a pinned view (the Views tab): its state as Restore opens it, without the selection. */
  copyView(viewId: string): Promise<boolean> {
    const v = views.view(viewId);
    if (!v) return Promise.resolve(false);
    const f = genesFigOf(v.spec);
    if (f) return this.copy({ kind: 'genes', tab: { gene: f.gene, layer: f.layer, x: f.x, split: f.split, cells: 'all', o: f.o as GenesOpts } }, false);
    return this.copy({ kind: 'plot', controls: controlsOf(v.spec) }, false);
  }
}

export const viewLinks = new ViewLinks();

// a waiting link applies as soon as a dataset of its name is open (and nothing is opening or switching)
$effect.root(() => {
  $effect(() => {
    void viewLinks.maybeApply();
  });
});
