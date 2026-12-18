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
  // Code (read only) and the references
  'session.code',
  'citations.list',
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

  get on(): boolean {
    return this.config !== null;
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
    if (this.dataset) u.searchParams.set('dataset', this.dataset.id);
    return u.toString();
  }
}

export const viewerMode = new ViewerMode();
