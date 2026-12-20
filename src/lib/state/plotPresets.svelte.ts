// Plot presets (sclab dev76 `Session.plot_presets`; docs/contracts/sclab-dev76-ui.md §5): named plot states plugins
// offer while they apply to the data ("Spatial (tissue)" with an X_spatial embedding). Applying one replaces the cell plot
// in view's settings as a run's plot would (plots.controlsWith: data, color, axes, markers), with "Applied <label>" and
// Undo; with Cmd/Ctrl it opens in a new tab instead. The menu's button shows the preset's label while the plot still
// matches it. Presets are not saved Views: applying one saves nothing. The list reloads with the results (results.reload).
import type { PlotPreset } from '../backend';
import { log } from './log.svelte';
import { isModClick } from '../util/keys';
import { plots, type PlotSnapshot } from './plots.svelte';
import { runtime } from './runtime.svelte';
import { toasts } from './toasts.svelte';

/** The strings (spec 2026-12-16). */
export const PRESETS_TEXT = {
  button: 'Presets',
  applied: (label: string) => `Applied ${label}`,
  undo: 'Undo',
};

class PlotPresets {
  /** the presets that apply to the open dataset ([] before sclab dev76, or none applies: the button is hidden) */
  list = $state.raw<PlotPreset[]>([]);
  /** the preset applied last and the plot it went to (the button's label while the plot matches it) */
  applied = $state<{ name: string; id: string } | null>(null);
  /** the menu (PresetsMenu) is open */
  menu = $state(false);
  private undoSnap: PlotSnapshot | null = null;
  private seq = 0;

  /** Fetch the list. Never throws (a failed call is in the log; the list stays). */
  async reload() {
    const n = ++this.seq;
    try {
      const list = await runtime.backend.call('plot.presets', {});
      if (n !== this.seq) return;
      this.list = list;
      if (this.applied && !list.some((p) => p.name === this.applied!.name)) this.applied = null;
    } catch {
      // logged; the list stays
    }
  }

  clear() {
    this.seq++;
    this.menu = false;
    this.list = [];
    this.applied = null;
    this.undoSnap = null;
  }

  find(name: string): PlotPreset | undefined {
    return this.list.find((p) => p.name === name);
  }

  /** The cell plot in view already shows preset `name` (applying it would change nothing). */
  matches(name: string): boolean {
    const p = this.find(name);
    const shown = plots.shownControls;
    if (!p || !shown) return false;
    return JSON.stringify(plots.controlsWith(shown, p.plot)) === JSON.stringify(shown);
  }

  /** The button's label: the preset applied last while the plot in view still matches it, else "Presets". */
  get label(): string {
    const a = this.applied;
    const p = a && plots.shownId === a.id ? this.find(a.name) : undefined;
    return p && this.matches(p.name) ? p.label : PRESETS_TEXT.button;
  }

  /** Apply preset `name` to the cell plot in view ("Applied <label>" with Undo), or with `newTab` (Cmd/Ctrl) open it in a
   *  new tab. False when there is no such preset or no cell plot in view (a result figure). */
  apply(name: string, o: { newTab?: boolean; toast?: boolean } = {}): boolean {
    const p = this.find(name);
    const base = plots.shownControls;
    if (!p || !base) return false;
    const next = plots.controlsWith(base, p.plot);
    if (o.newTab) {
      const id = plots.openControls(next);
      this.applied = { name, id };
      this.undoSnap = null;
    } else {
      const id = plots.shownId!;
      this.undoSnap = plots.snapshot(id);
      if (!plots.setShown(next)) return false;
      this.applied = { name, id };
      if (o.toast !== false) toasts.push('success', PRESETS_TEXT.applied(p.label), { label: PRESETS_TEXT.undo, run: () => void this.undo() });
    }
    log.event(`Plot preset · ${p.label}${o.newTab ? ' · new tab' : ''}`);
    return true;
  }

  /** A click on a preset in the menu: Mod (⌘ on a Mac, Ctrl elsewhere; never Ctrl on a Mac) opens it in a new tab (as the gene shortcuts do), else it replaces the
   *  plot in view's settings. */
  pick(name: string, e: { ctrlKey?: boolean; metaKey?: boolean } = {}): boolean {
    this.menu = false;
    return this.apply(name, { newTab: isModClick(e) });
  }

  /** Undo the last apply (in place): the plot as it was. False when there is nothing to undo or its tab is gone. */
  undo(): boolean {
    const snap = this.undoSnap;
    this.undoSnap = null;
    if (!snap) return false;
    this.applied = null;
    return plots.restoreShown(snap);
  }
}

export const plotPresets = new PlotPresets();
