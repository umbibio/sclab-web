// Gene search shortcuts (HANDOFF "Gene search in the plot area", Shortcuts): a device preference across datasets
// (localStorage `sclab.geneShortcuts`), shown right of the plot state text while a gene colors a cell plot or a Genes
// tab has a gene. A body opens (or, on a Genes tab, switches to) a Genes tab; the edit menu changes the kind and the
// columns; + adds, Remove deletes, drag or Alt+Arrow reorders. The list logic lives in genes.ts (scPick, scMove, ...).
import { dataset } from './dataset.svelte';
import { catColumns, modKey, nValues, scLoad, scMatches, scMissing, scMove, scPick, scSave, scTitle, type Shortcut, type ShortcutKind } from './genes';
import { plots } from './plots.svelte';

const store = () => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

class GeneShortcuts {
  list = $state<Shortcut[]>(scLoad(store()));
  /** the polite live region's message ("Shortcut added", "Moved to position 2 of 4") */
  live = $state('');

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
    const cats = catColumns(dataset.summary);
    const c = plots.shownControls?.color ?? '';
    return cats.includes(c) ? c : (cats[0] ?? 'leiden');
  }

  /** A choice in a submenu: `target` the shortcut ('' for the + menu: the first choice adds one). Returns its id. */
  pick(target: string, kind: ShortcutKind, field: 'col' | 'split', col: string): string | null {
    const r = scPick(this.list, target, kind, field, col, this.defCat(), (c) => nValues(dataset.summary, c));
    if (!r) return null;
    this.set(r.list, r.live);
    return r.id;
  }

  remove(id: string) {
    if (!this.list.some((x) => x.id === id)) return;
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

  /** The first column of `sc` the open data lacks ('' when all are there). */
  missing(sc: Shortcut): string {
    return scMissing(sc, (dataset.summary?.obs ?? []).map((o) => o.name));
  }

  /** Pressed: the current Genes tab shows this shortcut (none on cell plots). */
  pressed(sc: Shortcut): boolean {
    const t = plots.active;
    return t?.kind === 'genes' && !this.missing(sc) && scMatches(sc, t);
  }

  title(sc: Shortcut, platform = typeof navigator === 'undefined' ? '' : navigator.platform): string {
    return scTitle(sc, this.missing(sc), plots.active?.kind === 'genes', plots.geneNow, modKey(platform));
  }

  /** A body's click (`newTab`: Cmd/Ctrl). A shortcut with a missing column does nothing. */
  go(sc: Shortcut, newTab: boolean): string | null {
    if (this.missing(sc)) return null;
    return plots.goShortcut(sc, plots.geneNow, newTab, (t) => scMatches(sc, t));
  }
}

export const geneShortcuts = new GeneShortcuts();
