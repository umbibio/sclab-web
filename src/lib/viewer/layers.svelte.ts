// The viewer tier's Layers (layouts/specs/viewer-first-slice.md §1): the page's picks of the layer gene plots and
// cell-level tests read and of the raw counts one, the facts they come from (`viewer.layers`, read once Python is
// ready) and the popover's state. The session's only: never written to the data, History or a link's setting.
import { untrack } from 'svelte';
import type { ViewerLayerFacts } from '../backend/protocol';
import { datasetLayer } from '../state/genes';
import { layerPick } from '../state/layerPick';
import { dataset } from '../state/dataset.svelte';
import { runtime } from '../state/runtime.svelte';
import { ui } from '../state/ui.svelte';
import type { LinkRole } from '../urlArgs';
import { kindOf, pickCounts, pickNames, pickPlot, roleMisfit, testsOnly, type Kind, type PickContext } from './layerPicks';
import { viewerMode } from './mode';
import { python } from './python.svelte';
import { VIEWER_TEXT as T } from './text';

/** What the reader says at first paint: the layers one gene can be read from without loading, and why there is no
 *  matrix at all (sclab's words; '' when there is one). */
export interface StoreLayers {
  readable: string[];
  noMatrix: string;
}

class ViewerLayers {
  facts = $state.raw<ViewerLayerFacts | null>(null);
  link = $state.raw<[string, LinkRole][]>([]);
  userPlot = $state<string | null>(null);
  userCounts = $state<string | null | undefined>(undefined);
  store = $state.raw<StoreLayers | null>(null);
  /** an analysis read the matrices into memory */
  loaded = $state(false);
  private readFailed = $state(false);
  open = $state(false);
  /** what opened the popover from elsewhere: the focus goes back to it */
  opener: HTMLElement | null = null;
  /** a layer a gene was drawn from before the kinds were read (not reactive: read when they arrive) */
  private used: string | null = null;
  private loading: Promise<void> | null = null;
  private seq = 0;

  private readonly context = $derived.by((): PickContext => {
    const s = dataset.summary;
    return {
      names: s ? [...(s.x_dtype !== 'none' ? ['X'] : []), ...s.layers] : [],
      facts: this.facts,
      failed: python.failed || this.readFailed,
      link: this.link,
      userPlot: this.userPlot,
      userCounts: this.userCounts,
      used: this.used,
      // view only: what the reader reads by gene, and once Python has said so what it does (a dense X, by column)
      readable: s?.lazy && !this.loaded && this.store ? [...this.store.readable, ...(this.facts?.by_gene ?? [])] : null,
    };
  });
  readonly plot = $derived(pickPlot(this.context));
  readonly counts = $derived(pickCounts(this.context));
  readonly names = $derived(pickNames(this.context));

  /** Why there is no matrix at all ('' when there is one). */
  get noMatrix(): string {
    return this.facts?.no_matrix ?? this.store?.noMatrix ?? '';
  }
  /** No pick yet and the kinds not read: no X and no link role (gene plots wait for Python). */
  get waiting(): boolean {
    return !this.facts && this.plot.layer === null && !this.noMatrix;
  }
  get pickContext(): PickContext {
    return this.context;
  }
  kind(name: string): Kind | null {
    return kindOf(this.context, name);
  }
  testsOnly(name: string | null): boolean {
    return testsOnly(this.context, name);
  }
  /** "tests only" as said on the page: once it is known what Python reads (or that it didn't start) */
  saysTestsOnly(name: string | null): boolean {
    return (!!this.facts || this.context.failed) && this.testsOnly(name);
  }
  misfit(name: string | null): string {
    return name ? roleMisfit(this.context, name) : '';
  }
  /** "<name> · <kind>", the name alone until the kind is known */
  option(name: string): string {
    const k = this.kind(name);
    return k ? `${name} · ${T.kinds[k]}` : name;
  }

  /** Why a gene can't be drawn from `layer` (a plot's own, else the pick): the two lines and whether Layers helps;
   *  null when it can. Until Python has said what it reads, a layer the reader can't is waited for, not refused. */
  block(layer: string | null | undefined): { title: string; why: string; button: boolean } | null {
    if (!viewerMode.on || this.noMatrix) return null;
    const lay = layer ?? this.plot.layer;
    if (!lay) return this.waiting ? { title: T.waitingPy, why: '', button: false } : { title: T.setLayersFirst, why: T.noXWhy, button: true };
    if (!this.testsOnly(lay)) return null;
    if (python.failed) return { title: T.needsPy, why: '', button: true };
    if (!this.facts && !this.readFailed) return { title: T.waitingPy, why: T.needsPyFor(lay), button: false };
    return { title: T.noCopyTitle, why: T.noCopyWhy(lay), button: true };
  }

  /** The popover, from a tab's "Layers" button or link: the tab brought to the front, the popover open. */
  openFrom(tab: 'plot' | 'analyze', opener: HTMLElement | null = null) {
    this.opener = opener;
    ui.openTab(tab);
    this.open = true;
    python.hint();
  }

  /** The link's roles (`roles=`, §1.6), and the layers it names that the dataset lacks (their pairs dropped). */
  setLink(pairs: [string, LinkRole][]): string[] {
    const s = dataset.summary;
    // adata.raw's row is only known with the kinds: "raw" is kept until then
    const has = (n: string) => !s || n === 'raw' || (n === 'X' ? s.x_dtype !== 'none' : s.layers.includes(n));
    this.link = pairs.filter(([n]) => has(n));
    return pairs.filter(([n]) => !has(n)).map(([n]) => n);
  }

  /** Read the kinds (Python ready); a second caller waits for the same read. */
  load(): Promise<void> {
    if (this.facts) return Promise.resolve();
    if (this.loading) return this.loading;
    const seq = this.seq;
    const p = runtime.backend.call('viewer.layers', {}).then(
      (facts) => {
        if (seq !== this.seq) return;
        if (facts?.layers) this.facts = facts;
        else this.readFailed = true;
      },
      () => {
        if (seq === this.seq) this.readFailed = true;
      },
    );
    this.loading = p.finally(() => {
      if (seq === this.seq) this.loading = null;
    });
    return this.loading;
  }

  noteUsed(layer: string) {
    if (!this.facts) this.used ??= layer;
  }

  /** Another dataset (or a new page): the picks and facts go. */
  reset() {
    this.seq++;
    this.facts = null;
    this.link = [];
    this.userPlot = null;
    this.userCounts = undefined;
    this.store = null;
    this.loaded = false;
    this.readFailed = false;
    this.open = false;
    this.used = null;
    this.loading = null;
  }
}

export const viewerLayers = new ViewerLayers();

layerPick.current = () => (viewerMode.on ? viewerLayers.plot.layer : null);
layerPick.options = () => {
  if (!viewerMode.on) return null;
  const xn = dataset.summary?.x_name;
  return viewerLayers.names.map((v) => ({ v, label: `${v === 'X' && xn ? `X · ${xn}` : v}${viewerLayers.saysTestsOnly(v) ? T.testsOnlySuffix : ''}` }));
};
layerPick.link = () => {
  if (!viewerMode.on) return null;
  const pick = viewerLayers.plot.layer;
  const own = viewerLayers.facts?.unscaled ?? datasetLayer(dataset.summary);
  return pick && pick !== own ? pick : null;
};
layerPick.used = (layer) => {
  if (viewerMode.on) viewerLayers.noteUsed(layer);
};

// the kinds, as soon as Python has the dataset
$effect.root(() => {
  $effect(() => {
    if (!viewerMode.on || !dataset.summary || !python.ready || viewerLayers.facts) return;
    untrack(() => void viewerLayers.load());
  });
});
