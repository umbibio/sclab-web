// The published dataset viewer (docs/contracts/url-args-viewer-ui.md §3–4, docs/contracts/viewer.md): which dataset
// shows, opening it in the browser, the left column's actions (Copy citation, Figures, Code) and the embed's links.
// The dataset is chosen by `?dataset=<id>` (kept in the address: Copy link carries it), else by the name a view link
// in the fragment names, else the first. Another dataset is a page of its own (the switcher loads it), so a page only
// ever holds one. It opens like an example: staged by URL, read without the size check, its generated code reading the
// data's download address (code_url, else the address it was loaded from). View only throughout (ui.viewOnly).
import { datasetFileName, datasetUrl, doiUrl, figureFragment, type ViewerDataset, type ViewerFigure } from './config';
import { viewerMode } from './mode';
import { chooseSrc, H5AD_MAX_BYTES, headSize, rolesOf, signedSearchSrc, srcOf, titleOf, type SrcChoice } from './source';
import { viewerLayers, type StoreLayers } from './layers.svelte';
import { appAddress, appLink, rolesValue } from './openInApp';
import type { Kind } from './layerPicks';
import type { Summary } from '../../../packages/anndata-zarr/src/index';
import { addQuery, redactSigned } from './signed';
import { captureMeta, type ZarrMeta } from './fetchGuard';
import type { DatasetSource } from '../backend/protocol';
import { JsReader } from './jsReader';
import { LazyBackend } from './lazyBackend';
import { python } from './python.svelte';
import { openDataset, type Failure } from '../../embed/session';
import { EMBED_TEXT } from '../../embed/text';
import { devFetch, DEV_FIXTURE_HOST } from '../../embed/devFixtures';
import type { FetchLike } from '../../../packages/anndata-zarr/src/index';
import { plotDrawn } from '../plot/firstDraw';
import { parseTitle, URL_ARGS_TEXT } from '../urlArgs';
import { fmtSize } from '../nb';
import { geneLabels } from '../state/geneLabels.svelte';
import type { DatasetSummary } from '../backend/protocol';
import { baseName } from '../download';
import { code } from '../state/code.svelte';
import { dataset } from '../state/dataset.svelte';
import { datasets } from '../state/datasets.svelte';
import { plotData } from '../state/plotData.svelte';
import { plots } from '../state/plots.svelte';
import { results } from '../state/results.svelte';
import { runtime, toErrorInfo } from '../state/runtime.svelte';
import { tables } from '../state/tables.svelte';
import { tips } from '../state/tips.svelte';
import { toasts } from '../state/toasts.svelte';
import { ui } from '../state/ui.svelte';
import { decodeFragment, linkName, sameName, VIEW_LINK_TEXT } from '../state/viewLink';
import { datasetFingerprint, viewLinks, type LinkState } from '../state/viewLinks.svelte';
import { views } from '../state/views.svelte';
import { workflows } from '../state/workflows.svelte';

export { VIEWER_TEXT } from './text';
import { VIEWER_TEXT } from './text';

/** The app's base URL (where index.html and viewer.json are served), absolute. */
export function appBase(): string {
  try {
    return new URL(import.meta.env.BASE_URL || './', document.baseURI).href;
  } catch {
    return typeof location !== 'undefined' ? location.href : 'http://localhost/';
  }
}

const firstLine = (e: unknown) => {
  const info = toErrorInfo(e);
  // a signed address never shows its query (SPEC §3.12)
  return redactSigned(info.message.split('\n')[0] || info.type);
};

/** The name the app gives a dataset (the switcher's, a view link's `d.n`). */
export const appName = (d: ViewerDataset) => baseName(datasetFileName(d));

/** sclab's words (peek_sclab `x["reason"]`), before Python says them itself */
const NO_MATRIX_PREVIEW = "No expression matrix · preview written without one (write_web_zarr x='none')";
const NO_MATRIX = 'No expression matrix · the file has no X and no layers';

class Viewer {
  /** the dataset shown */
  ds = $state.raw<ViewerDataset | null>(null);
  /** boot: Python starts · loading: the dataset is read · ready · failed: the dataset couldn't open (`error`) */
  phase = $state<'boot' | 'loading' | 'ready' | 'failed'>('boot');
  error = $state<string | null>(null);
  /** the left column shows (collapsible) */
  leftOpen = $state(true);
  aboutOpen = $state(false);
  codeOpen = $state(false);
  /** embed: the inspector, behind Controls */
  controlsOpen = $state(false);
  /** the open dataset's fingerprint (view links), once known */
  fp = $state('');
  /** the viewer tier: the dataset by address (`#src=`), once chosen */
  src = $state.raw<Extract<SrcChoice, { kind: 'zarr' | 'h5ad' }> | null>(null);
  private linkRoles: ReturnType<typeof rolesOf> = { pairs: null, bad: false, fragment: '' };
  /** the .h5ad asked for is over the cap (its refusal offers Open in sclab) */
  tooLarge = $state(false);
  /** the full app's address as built (VITE_SCLAB_APP_URL; '': no "Open in sclab") */
  appUrl = appAddress(import.meta.env.VITE_SCLAB_APP_URL);
  /** a plot has drawn: a view can be carried */
  everDrawn = false;
  /** the plot or Genes tab last in front ('' the main plot) */
  private lastPlot = '';

  constructor() {
    plotDrawn.on(() => (this.everDrawn = true));
    $effect.root(() => {
      $effect(() => {
        const a = plots.active;
        if (!a) this.lastPlot = '';
        else if (a.kind === 'color' || a.kind === 'genes') this.lastPlot = a.id;
      });
    });
  }
  /** a Zarr by address: the root metadata the reader read and validated (Python is shown this, fetchGuard.ts) */
  private meta: ZarrMeta | null = null;
  /** a Zarr by address: the layout shows from the first paint (the plots read in JavaScript, Python later) */
  firstPaint = $state(false);
  /** the first plot has drawn (the plot area's loading line goes) */
  drawn = $state(false);
  /** the loading line has shown 5 s: "Still loading" */
  slow = $state(false);
  /** an .h5ad by address: "Open this dataset?" (its size, or the cap's refusal) */
  ask = $state<{ name: string; host: string; url: string; size: string; refused: string; title?: string } | null>(null);
  /** a failure that Retry can't fix (blocked, unsupported, too large) */
  final = $state(false);
  /** an .h5ad by address: its size is being asked (before "Open this dataset?") */
  checking = $state(false);

  get datasets(): ViewerDataset[] {
    return viewerMode.config?.datasets ?? [];
  }

  /** `?dataset=<id>`, else the dataset a view link in the fragment names, else the first. An unknown id: the first,
   *  with a toast. */
  pick(loc: Pick<Location, 'search' | 'hash'>): ViewerDataset {
    const list = this.datasets;
    const id = new URLSearchParams(loc.search).get('dataset');
    if (id) {
      const hit = list.find((d) => d.id === id);
      if (hit) return hit;
      toasts.push('warning', VIEWER_TEXT.noDataset(id));
    }
    const link = decodeFragment(loc.hash);
    if (link?.ok) {
      const hit = list.find((d) => sameName(appName(d), link.link.name));
      if (hit) return hit;
    }
    return list[0];
  }

  select(d: ViewerDataset) {
    this.ds = d;
    viewerMode.dataset = d;
  }

  /** Startup: the dataset chosen, the view link read (it applies once the dataset is open), Python started, then the
   *  dataset opened. */
  async start(loc: Pick<Location, 'search' | 'hash'> = location): Promise<void> {
    viewerLayers.reset();
    this.linkRoles = rolesOf(loc.hash, loc.search);
    viewerMode.roles = this.linkRoles.fragment;
    if (viewerMode.byAddress) {
      // a signed address in the query: into the fragment before anything is read (SPEC §3.12)
      const moved = signedSearchSrc(loc.hash, loc.search);
      if (moved) {
        if (typeof history !== 'undefined' && typeof location !== 'undefined') history.replaceState(history.state, '', `${location.pathname}${moved.search}${moved.hash}`);
        loc = moved;
      }
      const c = chooseSrc(srcOf(loc.hash, loc.search), viewerMode.config?.blocked_hosts ?? [], titleOf(loc.hash, loc.search));
      if (c.kind !== 'none') return this.startSrc(c);
      // no address: the configuration's datasets, Python as today
      this.lazy()?.usePython();
      if (!this.datasets.length) return this.fail(EMBED_TEXT.noSrc.join(' · '), true);
    }
    this.select(this.pick(loc));
    viewLinks.start();
    tips.suppressed = true; // no first-visit tips in the viewer or embed
    ui.setViewOnly(true);
    try {
      await runtime.boot();
    } catch {
      await runtime.whenReady(); // the boot screen shows the failure; its Retry starts Python again
    }
    await this.open();
  }

  /** The link's `roles=` on the open dataset (viewer-first-slice.md §1.6), before anything is drawn: its pairs for
   *  layers it has; the others and an invalid value are said once (with a view link's own names). */
  private applyRoles() {
    const { pairs, bad } = this.linkRoles;
    const missing = pairs ? viewerLayers.setLink(pairs) : [];
    if (missing.length) {
      if (viewLinks.pending) viewLinks.alsoMissing = missing;
      else toasts.push('warning', URL_ARGS_TEXT.notInDataset(missing));
    }
    if (bad) toasts.push('warning', URL_ARGS_TEXT.ignored(['roles']));
    this.linkRoles = { ...this.linkRoles, bad: false }; // once
  }

  /** Read the dataset (stage by its address, no size check), then show it. The tier's address in Python (an .h5ad, a
   *  store over the reader's cell cap): staged as what it is (a Zarr with format "zarr" and its name, never downloaded),
   *  guarded in the worker (pySource), and written for the Code script without a signature. */
  async open(): Promise<boolean> {
    const d = this.ds;
    if (!d || this.phase === 'loading') return false;
    this.phase = 'loading';
    this.error = null;
    const c = this.src;
    const url = c ? c.url : datasetUrl(d, appBase());
    try {
      await runtime.whenReady();
      await dataset.prepare(c ? pySource(c, this.meta) : { kind: 'url', url, name: datasetFileName(d) });
      const p = dataset.pending;
      if (!p) throw new Error('nothing staged');
      if (p.info.format === 'zarr') await dataset.openView(await workflows.refFor());
      else await dataset.openPending(null, await workflows.refFor(), undefined, { source: c ? c.shown : (d.code_url ?? url), max_barcodes: null });
      code.reset();
      results.reset();
      tables.reset();
      plots.reset();
      plotData.reset();
      await datasets.opened(null);
      await results.reload();
      await views.load();
      dataset.pending = null;
      ui.setViewOnly(true);
      ui.section = 'analyze';
      this.applyRoles();
      ui.screen = 'workspace';
      // the tier's address: About's cells × genes, now known
      const sum = dataset.summary;
      if (c && sum) this.select(srcDataset(c, sum.n_obs, sum.n_vars));
      this.phase = 'ready';
      if (c) void this.recordedTitle();
    } catch (e) {
      dataset.pending = null;
      dataset.error = null;
      // a download's refusal (LinkUnreachable) is a whole sentence, the host only
      this.error = toErrorInfo(e).type === 'LinkUnreachable' ? firstLine(e) : VIEWER_TEXT.cantOpen(d.title, firstLine(e));
      this.phase = 'failed';
      return false;
    }
    this.fp = await datasetFingerprint(datasets.current).catch(() => '');
    // a link naming another file than this one (no other dataset can open here): applied to this one
    const p = viewLinks.pending;
    const rec = datasets.current;
    if (p && rec && !sameName(rec.name, p.name)) void viewLinks.applyPending(true);
    return true;
  }

  /** The tier's backend (backend/index.ts makes one when viewer.json says by_address). */
  lazy(): LazyBackend | null {
    return runtime.backend instanceof LazyBackend ? runtime.backend : null;
  }

  private fail(text: string, final: boolean) {
    this.error = text;
    this.final = final;
    this.firstPaint = false;
    this.phase = 'failed';
  }

  /** The tier's dataset by address (SPEC §3.1): checked (source.ts), then a Zarr opens in JavaScript at once, an
   *  .h5ad is asked first. */
  private async startSrc(choice: SrcChoice): Promise<void> {
    let c = choice;
    tips.suppressed = true;
    ui.setViewOnly(true);
    if (c.kind === 'refused') return this.fail(c.text, true);
    if (c.kind === 'none') return;
    // a configured dataset asked for by its address: viewer.json's title over the link's
    const address = c.shown;
    const listed = c.title ? this.datasets.find((d) => d.url && sameAddress(d.url, address)) : undefined;
    if (listed) c = { ...c, title: listed.title };
    this.src = c;
    // the address as given (Copy link's `src`, unless signed); Python may stage it at its address for Python
    viewerMode.setSrc(c.kind === 'zarr' ? addQuery(c.url, c.query) : c.url, { signed: c.signed, stage: [pyAddress(c.url)], name: c.name });
    this.select(srcDataset(c, 0, 0));
    // once the address and its name are known: reading a view link clears the fragment but for `src=` and `title=`
    viewLinks.start();
    if (c.kind === 'h5ad') return this.askH5ad(c);
    return this.openZarr(c);
  }

  /** A Zarr by address: the embed's reader opens it (checks 2-5), the layout shows, the plots draw in JavaScript;
   *  Python starts later (python.svelte.ts). A store over the reader's cell cap: Python reads it (today's flow). */
  private async openZarr(c: Extract<SrcChoice, { kind: 'zarr' }>): Promise<void> {
    const b = this.lazy();
    if (!b) return this.fail(VIEWER_TEXT.unsupported, true);
    this.phase = 'loading';
    this.error = null;
    this.final = false;
    this.firstPaint = true;
    this.drawn = false;
    this.slow = false;
    // the first plot drew, or its read failed (the plot shows its error): the loading line goes
    const offs = [plotDrawn.on(() => settle()), plotDrawn.onFail(() => settle())];
    const off = () => offs.forEach((f) => f());
    const settle = () => {
      this.drawn = true;
      off();
    };
    const slowT = setTimeout(() => (this.slow = !this.drawn), 5000);
    // the root metadata the reader validates is kept: Python is shown it, never the host's again (fetchGuard.ts)
    const kept = captureMeta(queryFetch(c.query) ?? ((u, i) => fetch(u, i)), c.url);
    this.meta = null;
    const r = await openDataset(c.url, c.host, { blocked: viewerMode.config?.blocked_hosts ?? [], fetch: kept.fetch });
    this.meta = kept.meta();
    if (!r.ok) {
      clearTimeout(slowT);
      off();
      if (r.fail.code === 'too-large') {
        // any size: Python reads it lazily, as today's viewer opens a Zarr
        this.firstPaint = false;
        b.usePython();
        this.phase = 'boot';
        return this.bootAndOpen();
      }
      const t = failText(r.fail);
      return this.fail(t.text, t.final);
    }
    const js = new JsReader(r.ds, c.url, c.name);
    viewerLayers.store = storeLayers(js.s);
    b.useZarr(js, pyAddress, { query: c.query, meta: this.meta, blocked: blockedHosts() });
    if (python.lazy !== b) {
      python.attach(b);
      python.onReady(() => this.pythonArrived());
    }
    this.select(srcDataset(c, js.s.nObs, js.s.nVars));
    try {
      await runtime.boot(); // at once: nothing to start
      await dataset.prepare(pySource(c, this.meta));
      await dataset.openView(await workflows.refFor());
      code.reset();
      results.reset();
      tables.reset();
      plots.reset();
      plotData.reset();
      await datasets.opened(null);
      await views.load();
      dataset.pending = null;
      ui.setViewOnly(true);
      ui.section = 'analyze';
      this.applyRoles();
      ui.screen = 'workspace';
      this.phase = 'ready';
    } catch (e) {
      clearTimeout(slowT);
      off();
      dataset.pending = null;
      dataset.error = null;
      return this.fail(VIEWER_TEXT.cantOpen(c.name, firstLine(e)), false);
    }
    // stored results: Python's (listed when it is ready; nothing waits for them here)
    void results.reload();
    this.fp = await datasetFingerprint(datasets.current).catch(() => '');
    const p = viewLinks.pending;
    const rec = datasets.current;
    if (p && rec && !sameName(rec.name, p.name)) void viewLinks.applyPending(true);
  }

  /** Python opened the store: what only it reads fills in (History, labels, layers, results, dataset info), the
   *  reader's columns and embeddings stay, and nothing drawn is read again (plotData.carry). */
  pythonArrived() {
    const b = this.lazy();
    const js = dataset.summary;
    const py = b?.state.summary;
    if (!b || !js || !py || !b.js) return;
    dataset.summary = mergeSummary(js, py);
    void results.reload();
    void geneLabels.refresh(true);
    void this.recordedTitle();
  }

  /** A title the data records (its dataset info, which Python reads) wins over the link's `title=`. */
  private async recordedTitle(): Promise<void> {
    const c = this.src;
    if (!c?.title) return;
    try {
      const d = await runtime.backend.call('dataset_info.get', { by: null, columns: [] });
      const title = typeof d.info.title === 'string' ? parseTitle(d.info.title) : null;
      if (title && this.src === c && this.ds) this.select({ ...this.ds, title });
    } catch {
      // not read: the link's title stays
    }
  }

  /** An .h5ad by address: its size first (over the cap: refused), then "Open this dataset?". */
  private async askH5ad(c: Extract<SrcChoice, { kind: 'h5ad' }>): Promise<void> {
    this.phase = 'boot';
    this.checking = true;
    const h = await headSize(c.url, devFetch(), viewerMode.config?.blocked_hosts ?? []).finally(() => (this.checking = false));
    if (!h.ok) return this.fail(URL_ARGS_TEXT.cantReach(c.host, h.detail), !!h.final);
    this.tooLarge = h.bytes > H5AD_MAX_BYTES;
    const refused = h.bytes > H5AD_MAX_BYTES ? VIEWER_TEXT.tooLargeFile(fmtSize(h.bytes), fmtSize(H5AD_MAX_BYTES)) : '';
    this.ask = { name: `${c.name}.h5ad`, host: c.host, url: c.shown, size: h.bytes > 0 ? fmtSize(h.bytes) : URL_ARGS_TEXT.sizeUnknown, refused, ...(c.title ? { title: c.title } : {}) };
  }

  /** "Open this dataset?" answered: Open boots Python and reads it (today's flow); Cancel leaves the page empty. */
  async answer(open: boolean): Promise<void> {
    const a = this.ask;
    this.ask = null;
    if (!a) return;
    if (!open || a.refused) return this.fail(a.refused || VIEWER_TEXT.notOpened, !!a.refused);
    this.lazy()?.usePython();
    return this.bootAndOpen();
  }

  private async bootAndOpen(): Promise<void> {
    try {
      await runtime.boot();
    } catch {
      await runtime.whenReady();
    }
    await this.open();
  }

  /** Retry on the failure screen: the address again (a Zarr's checks start over), else the dataset. */
  retry(): Promise<unknown> {
    const c = this.src;
    const mode = this.lazy()?.mode;
    if (c?.kind === 'zarr' && mode !== 'python') return this.openZarr(c);
    if (c?.kind === 'h5ad' && mode !== 'python') return this.askH5ad(c);
    return this.open();
  }

  /** The switcher: another dataset is its own page (`?dataset=<id>`). */
  switchTo(id: string) {
    if (id === this.ds?.id || !this.datasets.some((d) => d.id === id)) return;
    const u = new URL(location.href);
    u.hash = '';
    u.searchParams.set('dataset', id);
    location.assign(u.toString());
  }

  /** Figures: the curated view in a new plot tab (its label in the toast). */
  async openFigure(f: ViewerFigure): Promise<void> {
    const frag = figureFragment(f.view);
    const d = frag ? decodeFragment(frag) : null;
    const rec = datasets.current;
    if (!d || !d.ok) {
      toasts.push('error', d && !d.ok && d.why === 'newer' ? VIEW_LINK_TEXT.newer : VIEW_LINK_TEXT.bad);
      return;
    }
    if (!rec || !viewLinks.ready) return;
    viewLinks.pending = { ...d.link, name: linkName(rec.name), fp: '' };
    await viewLinks.applyPending(true, f.label);
  }

  async copyCitation(): Promise<void> {
    const c = this.ds?.citation;
    if (!c) return;
    const text = c.doi ? `${c.full} ${doiUrl(c.doi)}` : c.full;
    try {
      await navigator.clipboard.writeText(text);
      toasts.push('success', VIEWER_TEXT.citationCopied);
    } catch {
      toasts.push('error', VIEWER_TEXT.cantCopy);
    }
  }

  /** What Copy link and Open full view take from the tab in view: a Genes tab's settings, else a plot's controls. */
  linkState(): LinkState {
    const a = plots.active;
    if (a?.kind === 'genes') return { kind: 'genes', tab: a };
    return { kind: 'plot', controls: plots.shownControls ?? plots.mainControls };
  }

  // ---------------------------------------------------------------- Open in sclab (viewer-first-slice.md §4)

  /** The dataset's full address ('' none). */
  private openAddress(): string {
    if (this.src) return this.src.url;
    const d = this.ds;
    return d && (d.url || d.file) ? datasetUrl(d, appBase()) : '';
  }

  /** The button's address now: the dataset, the layer roles and (once a plot has drawn) the view in front. '' when
   *  there is no button or it is off (a signed address is passed to no other page). */
  appHref(): string {
    const open = this.openAddress();
    if (!this.appUrl || !open || viewerMode.signed) return '';
    const fits = (layer: string | null, kind: Kind) => !!layer && viewerLayers.kind(layer) === kind;
    const { plot, counts } = viewerLayers;
    const roles = rolesValue(
      [
        { layer: plot.layer, fits: fits(plot.layer, 'lognorm'), role: 'lognorm' },
        { layer: counts.layer, fits: fits(counts.layer, 'counts'), role: 'counts' },
      ],
      viewerLayers.link,
    );
    const state = this.everDrawn && this.phase === 'ready' ? this.carriedState() : null;
    const views = state ? [true, false].map((withSel) => viewLinks.encode(state, withSel, this.fp)?.frag ?? null) : [];
    return appLink({ app: this.appUrl, open, title: !this.src || this.src.title ? this.ds?.title : undefined, roles, views });
  }

  /** The view carried: the plot or Genes tab last in front, without temporary columns (null: nothing of it can be). */
  private carriedState(): LinkState | null {
    const temp = (name: string | null | undefined) => !!name && !!this.lazy()?.js?.temp.has(name);
    const tab = plots.tabs.find((t) => t.id === this.lastPlot);
    if (tab?.kind === 'genes') return temp(tab.x) ? null : { kind: 'genes', tab: temp(tab.split) ? { ...tab, split: '' } : tab };
    const c = tab?.kind === 'color' ? tab.controls : plots.mainControls;
    if (c.data_key === 'metadata' && (temp(c.selected_axes_1) || temp(c.selected_axes_2))) return null;
    if (c.n_dimensions === '1D' && c.dist?.v.startsWith('obs:') && temp(c.dist.v.slice(4))) return null;
    return { kind: 'plot', controls: { ...c, ...(temp(c.color) ? { color: null } : {}) } };
  }

  /** Embed's "Open full view ↗": the full viewer's link with the view in it (the selection when it is a rule). */
  fullViewHref(): string {
    const built = viewLinks.build(this.linkState(), true, this.fp);
    return built?.url ?? viewerMode.fullLink(location.href);
  }
}

export const viewer = new Viewer();

/** What the reader says of the layers before Python: those one gene reads from without loading, and no matrix at all. */
function storeLayers(s: Summary): StoreLayers {
  const readable = [...(s.genes === 'gene-major' || s.genes === 'cell-ordered' ? ['X'] : []), ...s.layers];
  const none = s.x.kind === 'none' && !s.layerNames.length;
  return { readable, noMatrix: none ? (s.preview?.x === 'none' ? NO_MATRIX_PREVIEW : NO_MATRIX) : '' };
}

/** Whether two addresses name the same file or store (as URLs, trailing slashes aside). */
function sameAddress(a: string, b: string): boolean {
  const norm = (v: string) => {
    try {
      return new URL(v).href.replace(/\/+$/, '');
    } catch {
      return v;
    }
  };
  return norm(a) === norm(b);
}

/** The tier's dataset as the viewer shows one: its name and address (About shows these until Python fills in). */
function srcDataset(c: Extract<SrcChoice, { kind: 'zarr' | 'h5ad' }>, cells: number, genes: number): ViewerDataset {
  return {
    id: 'src',
    title: c.title ?? c.name,
    description_md: '',
    cells,
    genes,
    url: c.shown,
    citation: { short: '', full: '', doi: '' },
    data_links: [],
    figures: [],
  };
}

/** What Python reads the store from: the address; on the dev server, the fixture the address stands for (the
 *  worker's fetch too: an .h5ad's download). */
export function pyAddress(url: string): string {
  if (import.meta.env.DEV && url.startsWith(DEV_FIXTURE_HOST) && typeof location !== 'undefined') return `${location.origin}/@fixtures/${url.slice(DEV_FIXTURE_HOST.length)}`;
  return url;
}

/** The deploy's blocked hosts (a copy: it crosses to the worker, whose guard checks a redirect's final address). */
const blockedHosts = () => [...(viewerMode.config?.blocked_hosts ?? [])];

/** The tier's address as Python stages it: a Zarr with format "zarr" and its `.zarr` name, read in place (never a
 *  download), its query added by the worker's guard to each request; an .h5ad downloaded under the viewer's cap. Both
 *  guarded (viewer/fetchGuard.ts: a redirect only from a listed host, no cookies or referrer, bytes capped). */
export function pySource(c: Extract<SrcChoice, { kind: 'zarr' | 'h5ad' }>, meta: ZarrMeta | null = null): DatasetSource {
  if (c.kind === 'zarr') return { kind: 'url', url: pyAddress(c.url), name: `${c.name}.zarr`, format: 'zarr', viewer: { query: c.query, meta, blocked: blockedHosts() } };
  return { kind: 'url', url: pyAddress(c.url), name: `${c.name}.h5ad`, viewer: { maxBytes: H5AD_MAX_BYTES, blocked: blockedHosts() } };
}

/** The reader's fetch: a store's query (a signature, `?download=1`) added to each request; the dev fixtures mapped. */
function queryFetch(query: string): FetchLike | undefined {
  const dev = devFetch();
  if (!query) return dev;
  const f: FetchLike = dev ?? ((u, i) => fetch(u, i));
  return (u, i) => f(addQuery(u, query), i);
}

/** The reader's summary with what only Python knows (History, layers, var columns, labels, uns keys); the reader's
 *  columns (Python's details on each) and embeddings stay. Keeps the reader's data id: nothing is read again. */
export function mergeSummary(js: DatasetSummary, py: DatasetSummary): DatasetSummary {
  const byName = new Map(py.obs.map((c) => [c.name, c]));
  const next: DatasetSummary = {
    ...py,
    name: js.name,
    n_obs: js.n_obs,
    n_vars: js.n_vars,
    obs: js.obs.map((c) => ({ ...c, ...(byName.get(c.name) ?? {}) })),
    obsm: js.obsm,
    x_dtype: js.x_dtype,
    lazy: true,
  };
  plotData.carry(js, next);
  return next;
}

/** An embed failure (checks 2-4) in the viewer's words: whether Retry can help. */
function failText(f: Failure): { text: string; final: boolean } {
  const E = EMBED_TEXT;
  switch (f.code) {
    case 'unreachable':
      // a redirect that isn't followed: asking again changes nothing
      return { text: URL_ARGS_TEXT.cantReach(f.host, f.redirect ?? E.unreachable), final: !!f.redirect };
    case 'timeout':
      return { text: URL_ARGS_TEXT.cantReach(f.host, E.timeout(8)), final: false };
    case 'http':
      return { text: URL_ARGS_TEXT.cantReach(f.host, E.http(f.status ?? 0)), final: false };
    case 'blocked':
      return { text: VIEWER_TEXT.blockedHost(f.host), final: true };
    case 'not-anndata':
      return { text: E.notAnnData.join(' · '), final: true };
    case 'not-zarr':
      // no Zarr at the address (a .csv, a page): neither Zarr nor .h5ad (SPEC §3.1)
      return { text: f.consolidated === false ? URL_ARGS_TEXT.noConsolidated : VIEWER_TEXT.unsupported, final: true };
    default:
      return { text: VIEWER_TEXT.unsupported, final: true };
  }
}
