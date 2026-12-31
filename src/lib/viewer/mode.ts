// Viewer mode (docs/contracts/viewer.md): set once at startup (src/main.ts), before the app's state modules load, when
// the deploy has a viewer.json. The removed features are refused here, at the source, not only left out of the UI:
//   - the backend: only the read-only calls the viewer needs reach Python (VIEWER_CALLS; anything else rejects with
//     NotInViewer), and a dataset is staged only from the configuration's own addresses;
//   - no Jupyter kernel (backend/index.ts createFor, createBackend), no S3, no Files, no steps or History writes, no open
//     or save (all of them backend calls outside the list);
//   - the app's routes: no section but Analyze (state/ui.svelte.ts), no loader (state/datasets.svelte.ts add), no
//     `?demo` (state/examples.svelte.ts); `?open` and `?server` are read by the full app's root only (App.svelte), which
//     the viewer never mounts.
// No imports from the state modules: they import this one.
import { titleDiffers } from '../urlArgs';
import type { ViewerConfig, ViewerDataset } from './config';

/**
 * The backend calls a viewer makes: reading the configured dataset and drawing it. Everything that writes (steps,
 * History, columns, labels, pinned views in the file, browser storage copies, exports, S3, Files, packages, a kernel's
 * notebook) is left out.
 */
export const VIEWER_CALLS: ReadonlySet<string> = new Set([
  // the dataset (its own addresses only: see allows)
  'dataset.stage',
  'dataset.inspect',
  'dataset.open',
  'dataset.view',
  'dataset.summary',
  'dataset.bytes',
  // plots, genes, selection
  'plot.coords',
  'plot.color',
  'plot.presets',
  'genes.by_group',
  'genes.trend',
  'genes.code',
  'pca.variance',
  'pca.summary',
  'pca.loadings',
  'pca.enrichment',
  'selection.masks',
  'obs.table',
  'obs.value_counts',
  'obs.describe',
  'var.table',
  'var.label_info',
  'var.labels',
  'columns.list',
  'columns.categories',
  // results, read only
  'results.list',
  'results.views',
  'results.table',
  'result.table',
  'result.volcano',
  'result.dotplot',
  'periodic.profile',
  'periodic.peaks',
  // Code (read only) and the references
  'session.code',
  'citations.list',
  // About this dataset: the dataset's own info, read only
  'dataset_info.get',
  // the viewer tier's temporary analyses (SPEC §3.3): computed on a copy, kept in this page only, never written
  'viewer.temp_de',
  'viewer.layers',
  'viewer.load_method',
  'viewer.temp_score',
  'viewer.temp_discard',
]);

class ViewerMode {
  /** the deploy's viewer.json; null: the full app */
  config: ViewerConfig | null = null;
  /** `?embed=1`: the compact layout */
  embed = false;
  /** the dataset shown */
  dataset: ViewerDataset | null = null;
  /** the addresses datasets may be staged from (the configuration's, resolved) */
  private urls = new Set<string>();
  /** the viewer tier's dataset address (`#src=`, checked), once chosen; '' when none */
  src = '';
  /** the address is signed (viewer/signed.ts, SPEC §3.12): no link or embed carries it */
  signed = false;
  /** the address's `roles=…` part as written, which the address and Copy link keep ('' none) */
  roles = '';
  /** that address's file name, without .zarr / .h5ad */
  private srcName = '';

  get on(): boolean {
    return this.config !== null;
  }

  /** The viewer tier: any public dataset by its address (viewer.json `by_address`, SPEC §3.1). */
  get byAddress(): boolean {
    return !!this.config?.by_address;
  }

  /** The tier's dataset is `url` (checked by viewer/source.ts): Python may stage it, or `stage` (the address Python
   *  reads it from). `signed`: nothing shares it. `name`: its file name as the app gives it. */
  setSrc(url: string, o: { signed?: boolean; stage?: string[]; name?: string } = {}) {
    this.src = url;
    this.srcName = o.name ?? '';
    this.signed = !!o.signed;
    for (const u of [url, ...(o.stage ?? [])]) this.urls.add(u);
  }


  /** Viewer mode with `config`; `urls`: the datasets' resolved addresses. */
  set(config: ViewerConfig, urls: string[], embed: boolean) {
    this.config = config;
    this.urls = new Set(urls);
    this.embed = embed;
  }

  /** Back to the full app (tests). */
  clear() {
    this.config = null;
    this.dataset = null;
    this.embed = false;
    this.urls = new Set();
    this.src = '';
    this.signed = false;
    this.roles = '';
    this.srcName = '';
  }

  /** A backend call the viewer lets through: a listed method; a dataset staged only from a configured address. */
  allows(method: string, params: unknown): boolean {
    if (!VIEWER_CALLS.has(method)) return false;
    if (method === 'dataset.stage' || (method === 'dataset.view' && (params as { source?: unknown })?.source)) {
      const src = (params as { source?: { kind?: string; url?: string } })?.source;
      return src?.kind === 'url' && typeof src.url === 'string' && this.urls.has(src.url);
    }
    // dataset.open's one-shot form stages too
    if (method === 'dataset.open' && (params as { source?: unknown })?.source) return false;
    return true;
  }

  /** A link to the full viewer: the dataset named (`?dataset=<id>`), no `?embed`. */
  fullLink(href: string): string {
    const u = new URL(href);
    u.searchParams.delete('embed');
    // a signed address is carried nowhere (SPEC §3.12): not in the fragment, nor in the query (`?src=` with its own
    // `&`-parts)
    if (this.signed) {
      u.hash = '';
      u.search = '';
    }
    if (this.src) u.searchParams.delete('dataset');
    else if (this.dataset) u.searchParams.set('dataset', this.dataset.id);
    return u.toString();
  }

  /** What the fragment keeps besides a view link: `src=<address>` in the tier (a link's payload rides beside it,
   *  SPEC §3.1 "View links"), with `title=` when the dataset is shown under another name than the file's; ''
   *  otherwise. */
  srcFragment(): string {
    const shown = this.dataset?.title ?? '';
    const title = shown && this.srcName && titleDiffers(shown, this.srcName) ? `&title=${srcValue(shown)}` : '';
    // signed: as pasted (only the page's own address bar keeps it; no link is built, SPEC §3.12)
    const src = this.src ? `src=${this.signed ? this.src : srcValue(this.src)}${title}` : '';
    return [src, this.roles].filter(Boolean).join('&');
  }
}

/** An address as a fragment value: percent-encoded, `:` `/` `,` left as they are (the embed's short form). */
export const srcValue = (v: string) => encodeURIComponent(v).replace(/%3A/gi, ':').replace(/%2F/gi, '/').replace(/%2C/gi, ',');

export const viewerMode = new ViewerMode();
