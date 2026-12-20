// Gene search shortcuts (HANDOFF "Gene search in the plot area", Shortcuts): a device preference across datasets
// (localStorage `sclab.geneShortcuts`), shown right of the plot state text while a gene colors a cell plot or a Genes
// tab has a gene. A body opens (or, on a Genes tab, switches to) a Genes tab; the edit menu changes the kind and the
// columns and plots at once (`edit`: the body's action with the new settings, in place on a Genes tab, never a new tab;
// Violin / Strip picks wait 200 ms so quick picks plot the last one only); + adds, Remove deletes (and does not plot),
// a drag or the keyboard (util/reorder: Space, ← →, Space) reorders. The list logic lives in genes.ts (scPick, scMove, ...).
import { dataset } from './dataset.svelte';
import { nValues, scLabel, scLoad, scMatches, scMissing, scMove, scPick, scSave, scTitle, type Shortcut, type ShortcutKind } from './genes';
import { KeyReorder } from './keyReorder.svelte';
import { plots } from './plots.svelte';
import { isMac, modLabel } from '../util/keys';
import { geneLabels } from './geneLabels.svelte';

const store = () => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

class GeneShortcuts {
  list = $state<Shortcut[]>(scLoad(store()));
  /** the polite live region's message ("Shortcut added", "Moved to position 2 of 4", "Violins by leiden, position 2 of 4") */
  live = $state('');
  /** the keyboard reorder (a body focused: Space picks it up, ← → move it, Space or Enter drops it, Esc cancels) */
  readonly kbd = new KeyReorder('x', (t) => (this.live = t));

  private set(list: Shortcut[], live = '') {
    this.list = list;
    scSave(store(), list);
    this.live = live;
  }

  /** Re-read the saved list (tests; another window's change). */
  reload() {
    this.list = scLoad(store());
  }

  /** Group by for a new violin or strip: the plot's color column when it is a category, else the first category. */
  defCat(): string {
    return plots.defaultCat() || 'leiden';
  }

  /** A choice in a submenu: `target` the shortcut ('' for the + menu: the first choice adds one). Returns its id. */
  pick(target: string, kind: ShortcutKind, field: 'col' | 'split', col: string): string | null {
    const r = scPick(this.list, target, kind, field, col, this.defCat(), (c) => nValues(dataset.summary, c));
    if (!r) return null;
    this.set(r.list, r.live);
    return r.id;
  }

  /** ms a Violin / Strip pick waits before it plots (a later pick replaces it); tests set it. */
  plotDelay = 200;
  private plotTimer: ReturnType<typeof setTimeout> | undefined;
  private plotId = '';

  private cancelPlot() {
    clearTimeout(this.plotTimer);
    this.plotTimer = undefined;
    this.plotId = '';
  }

  /** Plot the pending pick now (the shortcut as it is at this moment; a removed one plots nothing). */
  flushPlot() {
    const id = this.plotId;
    this.cancelPlot();
    const sc = this.list.find((x) => x.id === id);
    if (sc) this.go(sc, false);
  }

  /** A choice in the edit menu: `pick`, then the body's action with the new settings (never a new tab). `now` (a
   *  Trend's apply) plots at once, else the plot waits `plotDelay` and only the last pick plots. Returns the id. */
  edit(target: string, kind: ShortcutKind, field: 'col' | 'split', col: string, now = false): string | null {
    const id = this.pick(target, kind, field, col);
    if (!id) return null;
    clearTimeout(this.plotTimer);
    this.plotId = id;
    if (now) this.flushPlot();
    else this.plotTimer = setTimeout(() => this.flushPlot(), this.plotDelay);
    return id;
  }

  remove(id: string) {
    if (!this.list.some((x) => x.id === id)) return;
    if (this.plotId === id) this.cancelPlot();
    this.set(
      this.list.filter((x) => x.id !== id),
      'Shortcut removed',
    );
  }

  /** Move shortcut `id` to index `to`: "Moved to position 2 of 4". */
  move(id: string, to: number): boolean {
    const out = scMove(this.list, id, to);
    if (!out) return false;
    this.set(out, `Moved to position ${to + 1} of ${out.length}`);
    return true;
  }

  /** A key on shortcut `id`'s body for the keyboard reorder: true if it was the pattern's (the caller prevents its
   *  default). The drop moves the shortcut. */
  reorderKey(id: string, e: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; repeat?: boolean }): boolean {
    const i = this.list.findIndex((x) => x.id === id);
    if (i < 0) return false;
    return !!this.kbd.onKey(id, e, { index: i, count: this.list.length, label: scLabel(this.list[i]) }, (_from, to) => {
      this.move(id, to);
    });
  }

  /** The first column of `sc` the open data lacks ('' when all are there). */
  missing(sc: Shortcut): string {
    return scMissing(sc, (dataset.summary?.obs ?? []).map((o) => o.name));
  }

  /** Pressed: the current Genes tab shows this shortcut (none on cell plots). */
  pressed(sc: Shortcut): boolean {
    const t = plots.active;
    return t?.kind === 'genes' && !this.missing(sc) && scMatches(sc, t);
  }

  /** A body's tooltip: "Violin of CD3E by leiden · Ctrl+click opens a new tab" (⌘ on a Mac, as the tips detect it). */
  title(sc: Shortcut, mac = isMac()): string {
    return scTitle(sc, this.missing(sc), geneLabels.short(plots.geneNow), modLabel(mac));
  }

  /** A body's click (`newTab`: Cmd/Ctrl). A shortcut with a missing column does nothing. */
  go(sc: Shortcut, newTab: boolean): string | null {
    if (this.missing(sc)) return null;
    return plots.goShortcut(sc, plots.geneNow, newTab, (t) => scMatches(sc, t));
  }
}

export const geneShortcuts = new GeneShortcuts();
