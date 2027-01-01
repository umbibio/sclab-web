// Gene search shortcuts (HANDOFF "Gene search in the plot area", Shortcuts): a device preference across datasets
// (localStorage `sclab.geneShortcuts`), shown right of the plot state text while a gene colors a cell plot or a Genes
// tab has a gene. A body opens (or, on a Genes tab, switches to) a Genes tab; the edit menu changes the kind and the
// columns and plots at once (`edit`: the body's action with the new settings, in place on a Genes tab, never a new tab;
// Violin / Strip picks wait 200 ms so quick picks plot the last one only); + adds, Remove deletes (and does not plot),
// a drag or the keyboard (util/reorder: Space, ← →, Space) reorders. The list logic lives in genes.ts (scPick, scMove, ...).
import { dataset } from './dataset.svelte';
import { catColumns, nValues, SC_MAX, scLabel, scLoad, scMatches, scMissing, scMove, scNewId, scPick, scSave, scShown, scTitle, type Shortcut, type ShortcutKind } from './genes';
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

  /** The shortcuts as the open dataset shows them (genes.ts scShown); `list` is what is saved. */
  get shown(): Shortcut[] {
    const s = dataset.summary;
    return s ? scShown(this.list, s.obs.map((o) => o.name), catColumns(s)) : this.list;
  }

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
    // from the shortcut as shown; only the one picked is written to the saved list
    const r = scPick(this.shown, target, kind, field, col, this.defCat(), (c) => nValues(dataset.summary, c));
    if (!r) return null;
    const next = r.list.find((x) => x.id === r.id)!;
    if (this.list.some((x) => x.id === target)) {
      this.set(this.list.map((x) => (x.id === target ? next : x)), r.live);
      return target;
    }
    if (this.list.length >= SC_MAX) return null;
    const id = scNewId(this.list);
    this.set([...this.list, { ...next, id }], r.live);
    return id;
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
    const sc = this.shown.find((x) => x.id === id);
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

  /** Move shortcut `id` to index `to` of those shown: "Moved to position 2 of 4". */
  move(id: string, to: number): boolean {
    const shown = this.shown;
    const at = this.list.findIndex((x) => x.id === shown[to]?.id);
    const out = at < 0 ? null : scMove(this.list, id, at);
    if (!out) return false;
    this.set(out, `Moved to position ${to + 1} of ${shown.length}`);
    return true;
  }

  /** A key on shortcut `id`'s body for the keyboard reorder: true if it was the pattern's (the caller prevents its
   *  default). The drop moves the shortcut. */
  reorderKey(id: string, e: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; repeat?: boolean }): boolean {
    const shown = this.shown;
    const i = shown.findIndex((x) => x.id === id);
    if (i < 0) return false;
    return !!this.kbd.onKey(id, e, { index: i, count: shown.length, label: scLabel(shown[i]) }, (_from, to) => {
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
