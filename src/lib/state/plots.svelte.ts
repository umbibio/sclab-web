// Plot state until the real plot lands (PlotPlaceholder shows it): what the main plot is colored by, and the plot tabs
// (HANDOFF "Plot tabs"). The first tab is the main plot and can't be closed; its name follows what it shows. Expanding
// a result figure opens its own tab ("Volcano · 3 vs rest"), and each tab keeps its own state. Clicking a gene colors
// the main plot by it; Cmd/Ctrl+click opens a new tab ("UMAP · CD3E") in the background. An obs column likewise
// ("UMAP · leiden"), except that a plain click colors the current plot tab (the main one unless a colored tab is open).
import { dataset } from './dataset.svelte';
import { groupLabel } from './resultKinds';

export const MAIN = 'main';

/** What a plot is colored by: a gene, or an obs column. */
export type ColorBy = { gene: string; column?: undefined } | { column: string; gene?: undefined };

/** The color's name: the gene or the column. */
export const colorName = (c: ColorBy) => c.gene ?? c.column;

/** A scatter tab colored by a gene or an obs column ("UMAP · CD3E", "UMAP · leiden"). */
export interface ColorTab {
  id: string;
  kind: 'color';
  color: ColorBy;
  /** the embedding the main plot showed when the tab was opened (obsm key, '' = metadata) */
  basis: string;
}

export interface VolcanoTab {
  id: string;
  kind: 'volcano';
  key: string;
  group: string;
  identity: string | null;
  /** the gene last clicked here (ringed) */
  gene: string | null;
}

export type PlotTab = ColorTab | VolcanoTab;

/** "X_umap" -> "UMAP", "X_pca_harmony" -> "PCA harmony", '' -> "Metadata" */
export function basisName(basis: string): string {
  if (!basis) return 'Metadata';
  const b = basis.replace(/^X_?/, '');
  const [first, ...rest] = b.split('_');
  return [first.toUpperCase(), ...rest].join(' ');
}

type NewTab = Omit<ColorTab, 'id'> | Omit<VolcanoTab, 'id'>;

const tabKey = (t: NewTab) =>
  t.kind === 'color'
    ? `color|${t.basis}|${t.color.gene !== undefined ? `g:${t.color.gene}` : `c:${t.color.column}`}`
    : `volcano|${t.key}|${t.group}|${t.identity ?? ''}`;

class Plots {
  tabs = $state<PlotTab[]>([]);
  /** MAIN or a tab id */
  current = $state<string>(MAIN);
  /** What the main plot is colored by: a gene, or an obs column (a click in Observations). */
  colorBy = $state<ColorBy | null>(null);
  private seq = 0;

  /** The embedding the main plot shows: UMAP when there is one, else the first, else metadata. */
  get basis(): string {
    const obsm = dataset.summary?.obsm ?? [];
    return (obsm.find((o) => o.key === 'X_umap') ?? obsm[0])?.key ?? '';
  }

  /** Name of the main tab: what it shows. */
  get mainLabel(): string {
    return basisName(this.basis);
  }

  label(t: PlotTab): string {
    if (t.kind === 'color') return `${basisName(t.basis)} · ${colorName(t.color)}`;
    return `Volcano · ${groupLabel(t.group)}${t.identity !== null ? ` · ${t.identity}` : ''}`;
  }

  get active(): PlotTab | null {
    return this.tabs.find((t) => t.id === this.current) ?? null;
  }

  focus(id: string) {
    if (id === MAIN || this.tabs.some((t) => t.id === id)) this.current = id;
  }

  /** Open a tab, or focus the open one with the same identity. `background`: add it without switching. */
  private open(t: NewTab, background: boolean) {
    const k = tabKey(t);
    const hit = this.tabs.find((x) => tabKey(x) === k);
    if (hit) {
      if (!background) this.current = hit.id;
      return;
    }
    const id = `p${++this.seq}`;
    this.tabs = [...this.tabs, { ...t, id }];
    if (!background) this.current = id;
  }

  /** Click on a gene: color the main plot by it and show it; with `newTab` (Cmd/Ctrl+click) a background tab. */
  pickGene(gene: string, newTab = false) {
    if (newTab) {
      this.open({ kind: 'color', color: { gene }, basis: this.basis }, true);
      return;
    }
    this.colorBy = { gene };
    this.current = MAIN;
  }

  /** Click on an obs column: color the current tab by it when that is a colored tab, else the main plot, and show it;
   *  with `newTab` (Cmd/Ctrl+click) a background tab ("UMAP · leiden"). */
  pickColumn(column: string, newTab = false) {
    if (newTab) {
      this.open({ kind: 'color', color: { column }, basis: this.basis }, true);
      return;
    }
    const cur = this.active;
    if (cur?.kind === 'color') {
      const next = { ...cur, color: { column } };
      const same = this.tabs.find((t) => t.id !== cur.id && tabKey(t) === tabKey(next));
      if (same) this.current = same.id; // already open: show that one
      else cur.color = { column };
      return;
    }
    this.colorBy = { column };
    this.current = MAIN;
  }

  /** Expand a result figure into its own tab and show it. */
  openVolcano(key: string, group: string, identity: string | null) {
    this.open({ kind: 'volcano', key, group, identity, gene: null }, false);
  }

  /** A click on a volcano tab's gene: the tab rings it, then it behaves like a table click. */
  pickGeneFromTab(id: string, gene: string, newTab = false) {
    const t = this.tabs.find((x) => x.id === id);
    if (t?.kind === 'volcano') t.gene = gene;
    this.pickGene(gene, newTab);
  }

  clearColor() {
    this.colorBy = null;
  }

  /** Close a tab; closing the current one moves to its left neighbour (the main plot at the end of the line). */
  close(id: string) {
    const i = this.tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    this.tabs = this.tabs.filter((t) => t.id !== id);
    if (this.current === id) this.current = i > 0 ? this.tabs[i - 1].id : MAIN;
  }

  /** Close the tabs the predicate rejects (their result or group is gone). */
  keepOnly(keep: (t: PlotTab) => boolean) {
    for (const t of [...this.tabs]) if (!keep(t)) this.close(t.id);
  }

  reset() {
    this.tabs = [];
    this.current = MAIN;
    this.colorBy = null;
  }
}

export const plots = new Plots();
