// The current cell selection (HANDOFF "Selection UI"): ONE selection = the drawn parts AND the filter cards, shared by
// the chip above the plot, the Select tab and the plots. Parts come from the plots, in drawing order across views: a
// lasso or box on a 2D plot, a range dragged on a 1D plot, a group's label clicked on a grouped 1D plot (its category);
// a plain drag replaces the parts, Shift adds (union), Alt subtracts, Ctrl/⌘ intersects (HANDOFF "Selection
// modifiers"). Filter cards (one per obs column: categories with counts, a boolean, a number range) come from the
// Select tab's Add filter and stay when the parts are replaced. The cells are computed here (masks over the obs order:
// the parts' cells as drawn, each active card from the column's values through plot.color); `current` is the record
// Keep / Drop and Label send (toFilterParams: as code, or as a stored mask).
// The selection belongs to the cells it was made on: a dataset switch or a step that changes n_obs (QC, subsample,
// Keep / Drop, a replay to another shape) clears it. A shape edit that leaves no cells clears it too.
import { untrack } from 'svelte';
import type { ObsDescribed, ObsKind, PlotColor } from '../backend';
import {
  andMask,
  cardActive,
  cardFilter,
  cardMask,
  cardText,
  combine,
  countMask,
  numDp,
  type ActiveFilter,
  type ColType,
  type FilterCard,
  type SelOp,
  type SelShape,
  type Selection,
} from '../plot/select';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { plotData } from './plotData.svelte';
import { runtime } from './runtime.svelte';
import { steps } from './steps.svelte';

export {
  fullText,
  maskReason,
  modeOf,
  partsOf,
  shapeWord,
  summaryOf,
  toFilterParams,
  type ActiveFilter,
  type CatsShape,
  type FilterCard,
  type RangeShape,
  type SclabFilter,
  type SclabShape,
  type SelShape,
  type Selection,
} from '../plot/select';

/** The cells a selection belongs to: the current dataset and its number of cells. */
function cellsKey(): string {
  const s = dataset.summary;
  return s ? `${datasets.currentId ?? ''}|${s.n_obs}` : '';
}

/** What the user made, with the parts' cells (the cards' cells follow the data). */
export interface SelModel {
  key: string;
  total: number;
  /** the drawn parts in drawing order (2D shapes, 1D ranges, 1D categories) and their cells combined (null: none) */
  shapes: SelShape[];
  shapeMask: Uint8Array | null;
  cards: FilterCard[];
}

/** What a drawn part did (for the plot's live message): its op, the cells selected before and after. */
export interface Applied {
  op: SelOp;
  before: number;
  after: number;
}

/** An obs column as a filter can use it. */
export interface FilterColumn {
  name: string;
  t: ColType;
  kind: ObsKind;
  dtype: string;
  /** categories and booleans: distinct values, when known */
  nValues: number | null;
  /** numbers: finite min and max, when known */
  range: [number, number] | null;
}

export const typeOf = (kind: ObsKind): ColType => (kind === 'numeric' ? 'num' : kind === 'bool' ? 'bool' : 'cat');

/** Columns used last (Add filter's Recent), newest first. */
const RECENT_MAX = 6;

class SelectionStore {
  private model = $state.raw<SelModel | null>(null);
  /** column values (plot.color) of the cards, per dataset state */
  private cols = $state.raw<{ id: number; key: string; data: Record<string, PlotColor>; failed: Record<string, string>; prev: Record<string, PlotColor> }>({
    id: 0,
    key: '',
    data: {},
    failed: {},
    prev: {},
  });
  private inflight = new Set<string>();
  /** obs.describe per dataset state (Add filter's ranges and value counts) */
  private described = $state.raw<{ id: number; cols: ObsDescribed[] } | null>(null);
  private describing = 0;
  recent = $state<string[]>([]);

  /** The model, if it belongs to the cells shown now (inactive cards included). */
  get live(): SelModel | null {
    const m = this.model;
    return m && m.key === cellsKey() && m.total === dataset.summary?.n_obs ? m : null;
  }

  /** The obs columns now, by name. */
  private obsByName = $derived(new Map((dataset.summary?.obs ?? []).map((o) => [o.name, o])));

  /** Values of `column` for the dataset state shown (undefined: not fetched yet). After a step that keeps the cells
   *  (Label, a rerun), the values read before stand in until the new ones come, so the selection doesn't flicker. */
  dataOf(column: string): PlotColor | undefined {
    const c = this.cols;
    if (c.key !== cellsKey()) return undefined;
    const d = c.data[column] ?? c.prev[column];
    const n = d ? (d.kind === 'numeric' ? d.values.length : d.codes.length) : -1;
    return d && n === dataset.summary?.n_obs ? d : undefined;
  }

  /** Why `column`'s values could not be read ('' none). */
  failedOf(column: string): string {
    return this.cols.id === plotData.dataId() ? (this.cols.failed[column] ?? '') : '';
  }

  /** The card's column is gone (a step removed it): "Column removed · filter dropped". */
  gone(column: string): boolean {
    return !this.obsByName.has(column);
  }

  /** Decimals of a number column. */
  dpOf(column: string, range: [number, number] | null | undefined): number {
    return numDp(range, this.obsByName.get(column)?.dtype ?? '');
  }

  /** The selection: the parts AND the active cards, null while nothing narrows it. */
  private computed = $derived.by((): Selection | null => {
    const m = this.live;
    if (!m) return null;
    let mask: Uint8Array | null = m.shapeMask;
    const filters: ActiveFilter[] = [];
    for (const c of m.cards) {
      if (this.gone(c.column)) continue;
      const d = this.dataOf(c.column);
      const cm = cardMask(c, d);
      const f = cardFilter(c, d);
      if (!cm || !f || cm.length !== m.total) continue;
      filters.push({ column: c.column, filter: f, text: cardText(c, d, this.dpOf(c.column, d?.kind === 'numeric' ? d.range : null)) });
      mask = mask ? andMask(mask, cm) : cm;
    }
    if (!mask) return null;
    return { key: m.key, total: m.total, mask, count: countMask(mask), shapes: m.shapes, filters };
  });

  /** The selection, if anything narrows it (a part, a card with values ticked or bounds moved). */
  get current(): Selection | null {
    return this.computed;
  }

  /** A card's column values are still coming: the count may change. */
  get pending(): boolean {
    const m = this.live;
    return !!m && m.cards.some((c) => !this.gone(c.column) && !this.dataOf(c.column) && !this.failedOf(c.column));
  }

  /** Apply a drawn part's cells (`cells`: its mask over all cells) with its op: 'set' replaces the parts, 'add' joins
   *  them (as 'set' without parts), 'sub' takes it away, 'and' keeps the cells in both (as 'set' without parts); the
   *  filter cards stay. Subtract or intersect with nothing selected does nothing (null). Parts that leave no cells
   *  clear the selection. Returns the op used and the selected cells before and after. */
  apply(shape: SelShape, cells: Uint8Array): Applied | null {
    const key = cellsKey();
    const total = dataset.summary?.n_obs ?? 0;
    if (!key || cells.length !== total) return null;
    const cur = this.current;
    const before = cur?.count ?? 0;
    if ((shape.op === 'sub' || shape.op === 'and') && !cur) return null;
    const base = this.live ?? { key, total, shapes: [], shapeMask: null, cards: [] };
    const has = base.shapes.length > 0 && !!base.shapeMask;
    const op: SelOp = has ? shape.op : shape.op === 'sub' ? 'sub' : 'set';
    // subtracting with filters only: all cells minus the part
    const from = has ? base.shapeMask : op === 'sub' ? new Uint8Array(total).fill(1) : null;
    const shapeMask = combine(from, cells, op);
    if (!countMask(shapeMask)) {
      this.model = null;
      return { op, before, after: 0 };
    }
    const s = { ...shape, op };
    this.model = { ...base, key, total, shapes: op === 'set' || !has ? [s] : [...base.shapes, s], shapeMask };
    return { op, before, after: this.current?.count ?? 0 };
  }

  /** Replace the model (an empty one is no selection). */
  private set(m: Omit<SelModel, 'key' | 'total'>) {
    const key = cellsKey();
    const total = dataset.summary?.n_obs ?? 0;
    this.model = key && (m.shapes.length || m.cards.length) ? { ...m, key, total } : null;
  }

  private base(): Omit<SelModel, 'key' | 'total'> {
    return this.live ?? { shapes: [], shapeMask: null, cards: [] };
  }

  /** Edit the cards (fn gets a copy). */
  private editCards(fn: (cards: FilterCard[]) => FilterCard[]) {
    const b = this.base();
    this.set({ ...b, cards: fn(b.cards.map((c) => ({ ...c }) as FilterCard)) });
  }

  /** The obs column `name` as a filter column (null: not an obs column). */
  column(name: string): FilterColumn | null {
    const o = this.obsByName.get(name);
    if (!o) return null;
    const d = this.described?.id === plotData.dataId() ? this.described.cols.find((c) => c.name === name) : undefined;
    const data = this.dataOf(name);
    const t = typeOf(o.kind);
    const range = t === 'num' ? (data?.kind === 'numeric' ? data.range : (d?.range ?? null)) : null;
    const nValues = t === 'bool' ? 2 : t === 'cat' ? (data?.kind === 'categorical' ? data.categories.length : (d?.n_values ?? o.n_categories ?? null)) : null;
    return { name, t, kind: o.kind, dtype: o.dtype, nValues, range };
  }

  /** Every obs column as a filter column, in obs order. */
  get columns(): FilterColumn[] {
    return (dataset.summary?.obs ?? []).map((o) => this.column(o.name)!);
  }

  /** Add a card for `name` (open; nothing ticked, bounds at the ends: inactive until edited). */
  addFilter(name: string) {
    const c = this.column(name);
    if (!c) return;
    this.recent = [name, ...this.recent.filter((n) => n !== name)].slice(0, RECENT_MAX);
    this.editCards((cards) => {
      if (cards.some((x) => x.column === name)) return cards;
      return [...cards, c.t === 'num' ? { column: name, t: 'num', lo: null, hi: null, open: true } : { column: name, t: c.t, values: [], open: true }];
    });
  }

  removeFilter(name: string) {
    this.editCards((cards) => cards.filter((c) => c.column !== name));
  }

  toggleOpen(name: string) {
    this.editCards((cards) => cards.map((c) => (c.column === name ? { ...c, open: !c.open } : c)));
  }

  /** Tick or untick one value of a category or boolean card. */
  toggleValue(name: string, value: string) {
    this.editCards((cards) =>
      cards.map((c) => {
        if (c.column !== name || c.t === 'num') return c;
        return { ...c, values: c.values.includes(value) ? c.values.filter((v) => v !== value) : [...c.values, value] };
      }),
    );
  }

  /** All or None of a category or boolean card. */
  setAll(name: string, all: boolean) {
    const d = this.dataOf(name);
    const cats = d?.kind === 'categorical' ? d.categories : [];
    this.editCards((cards) => cards.map((c) => (c.column === name && c.t !== 'num' ? { ...c, values: all ? [...cats] : [] } : c)));
  }

  /** Move a number card's bound (rounded to the column's decimals, kept within the range and the other bound). */
  setBound(name: string, which: 'lo' | 'hi', value: number) {
    const d = this.dataOf(name);
    const range = d?.kind === 'numeric' ? d.range : null;
    if (!range || !Number.isFinite(value)) return;
    const q = 10 ** this.dpOf(name, range);
    const x = Math.round(value * q) / q;
    this.editCards((cards) =>
      cards.map((c) => {
        if (c.column !== name || c.t !== 'num') return c;
        const lo = c.lo ?? range[0];
        const hi = c.hi ?? range[1];
        return which === 'lo' ? { ...c, lo: Math.min(Math.max(x, range[0]), hi) } : { ...c, hi: Math.max(Math.min(x, range[1]), lo) };
      }),
    );
  }

  /** Remove the drawn parts (the filter cards stay). */
  removeShapes() {
    this.set({ ...this.base(), shapes: [], shapeMask: null });
  }

  clear() {
    this.model = null;
  }

  /** The model as it is now (a linked view's Undo puts it back); null: none. */
  snapshot(): SelModel | null {
    return this.live;
  }

  /** Put a snapshot back, if it belongs to the cells shown now (null: no selection). */
  restore(m: SelModel | null) {
    if (!m) this.model = null;
    else if (m.key === cellsKey() && m.total === dataset.summary?.n_obs) this.model = m;
  }

  /** Replace the selection with filter cards and drawn parts (each with its cells, combined in order): a linked view's
   *  rule. False when the cells are not the ones shown. */
  replace(cards: FilterCard[], parts: { part: SelShape; cells: Uint8Array }[]): boolean {
    const key = cellsKey();
    const total = dataset.summary?.n_obs ?? 0;
    if (!key || parts.some((p) => p.cells.length !== total)) return false;
    let mask: Uint8Array | null = null;
    const shapes: SelShape[] = [];
    for (const { part, cells } of parts) {
      const op: SelOp = mask ? part.op : part.op === 'sub' ? 'sub' : 'set';
      const from = mask ?? (op === 'sub' ? new Uint8Array(total).fill(1) : null);
      mask = combine(from, cells, op);
      shapes.push({ ...part, op });
    }
    this.set({ shapes, shapeMask: mask, cards });
    return true;
  }

  /** a selection on other cells goes (dataset switch, n_obs changed) */
  drop(key: string) {
    if (this.model && this.model.key !== key) this.model = null;
  }

  /** Fetch the values of `columns` for dataset state `id` (plot.color, shared with the plots' cache). */
  fetch(id: number, columns: string[]) {
    if (this.cols.id !== id) {
      const key = cellsKey();
      // the previous state's values stand in while the same cells' new ones come
      const prev = this.cols.key === key ? (Object.keys(this.cols.data).length ? this.cols.data : this.cols.prev) : {};
      this.cols = { id, key, data: {}, failed: {}, prev };
      this.inflight.clear();
    }
    for (const col of columns) {
      if (this.cols.data[col] || this.cols.failed[col] || this.inflight.has(col)) continue;
      this.inflight.add(col);
      plotData.color(id, { column: col }).then(
        (d) => {
          this.inflight.delete(col);
          if (this.cols.id === id) this.cols = { ...this.cols, data: { ...this.cols.data, [col]: d } };
        },
        (e: unknown) => {
          this.inflight.delete(col);
          const msg = (e instanceof Error ? e.message : String(e)).split('\n')[0];
          if (this.cols.id === id) this.cols = { ...this.cols, failed: { ...this.cols.failed, [col]: msg } };
        },
      );
    }
  }

  /** Read the obs columns' ranges and value counts once per dataset state (Add filter). An older backend without
   *  obs.describe: the list shows what the summary knows. */
  async describe() {
    const id = plotData.dataId();
    if (!id || this.described?.id === id || this.describing === id || steps.busy) return;
    this.describing = id;
    try {
      const r = await runtime.backend.call('obs.describe', {});
      if (plotData.dataId() === id) this.described = { id, cols: r.columns };
    } catch {
      // the meta stays what the summary knows
    } finally {
      if (this.describing === id) this.describing = 0;
    }
  }
}

export const selection = new SelectionStore();

$effect.root(() => {
  $effect(() => {
    const k = cellsKey();
    untrack(() => selection.drop(k));
  });
  // the cards' column values, for the dataset state shown (Python is busy while a step runs: after it)
  $effect(() => {
    const id = plotData.dataId();
    const m = selection.live;
    const want = m ? m.cards.map((c) => c.column).filter((c) => !selection.gone(c)) : [];
    if (!id || !want.length || steps.busy) return;
    untrack(() => selection.fetch(id, want));
  });
});

/** Whether a card counts (for the Select tab): active with its data known. */
export function isActive(card: FilterCard): boolean {
  return !selection.gone(card.column) && cardActive(card, selection.dataOf(card.column));
}
