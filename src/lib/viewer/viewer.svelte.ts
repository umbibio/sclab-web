// The published dataset viewer (docs/contracts/url-args-viewer-ui.md §3–4, docs/contracts/viewer.md): which dataset
// shows, opening it in the browser, the left column's actions (Copy citation, Figures, Code) and the embed's links.
// The dataset is chosen by `?dataset=<id>` (kept in the address: Copy link carries it), else by the name a view link
// in the fragment names, else the first. Another dataset is a page of its own (the switcher loads it), so a page only
// ever holds one. It opens like an example: staged by URL, read without the size check, its generated code reading the
// data's download address (code_url, else the address it was loaded from). View only throughout (ui.viewOnly).
import { datasetFileName, datasetUrl, doiUrl, figureFragment, type ViewerDataset, type ViewerFigure } from './config';
import { viewerMode } from './mode';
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
  return info.message.split('\n')[0] || info.type;
};

/** The name the app gives a dataset (the switcher's, a view link's `d.n`). */
export const appName = (d: ViewerDataset) => baseName(datasetFileName(d));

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

  /** Read the dataset (stage by its address, no size check), then show it. */
  async open(): Promise<boolean> {
    const d = this.ds;
    if (!d || this.phase === 'loading') return false;
    this.phase = 'loading';
    this.error = null;
    const url = datasetUrl(d, appBase());
    try {
      await runtime.whenReady();
      await dataset.prepare({ kind: 'url', url, name: datasetFileName(d) });
      const p = dataset.pending;
      if (!p) throw new Error('nothing staged');
      if (p.info.format === 'zarr') await dataset.openView(workflows.ref);
      else await dataset.openPending(null, workflows.ref, undefined, { source: d.code_url ?? url, max_barcodes: null });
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
      ui.screen = 'workspace';
      this.phase = 'ready';
    } catch (e) {
      dataset.pending = null;
      dataset.error = null;
      this.error = VIEWER_TEXT.cantOpen(d.title, firstLine(e));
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

  /** Embed's "Open full view ↗": the full viewer's link with the view in it (the selection when it is a rule). */
  fullViewHref(): string {
    const built = viewLinks.build(this.linkState(), true, this.fp);
    return built?.url ?? viewerMode.fullLink(location.href);
  }
}

export const viewer = new Viewer();
