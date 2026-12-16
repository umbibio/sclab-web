// Show on plot of a Keep / Drop slot (designer's spec 2026-12-15): off by default, opening the panel changes nothing.
// On: the main plot (2D) draws the cells the run would leave as usual and the rest grey and small, as the selection
// does (withUse), and its hint reads "Preview · 71 cells stay". The mask comes from rpc's plot.keep_mask (sclab's
// selection_mask on the slot's filters, the same cells its count and its run use). It never touches the user's
// selection; it turns off when the slot's panel closes, when the slot runs, and with other data.
import { log } from './log.svelte';
import { plotData } from './plotData.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { ui } from './ui.svelte';

interface Preview {
  key: string;
  mask: Uint8Array;
  kept: number;
  /** the data the mask is for (plotData.dataId) */
  dataId: number;
}

/** The item's panel is in view: the Step tab of the Analyze section shows it (docked, or peeked when collapsed). */
export function panelOpen(key: string): boolean {
  return !!key && ui.section === 'analyze' && ui.tab === 'step' && steps.sel === key && (!ui.inspCollapsed || ui.peek === 'step');
}

class KeepDropPreview {
  private cur = $state.raw<Preview | null>(null);
  /** the mask is being fetched for this item key */
  pending = $state('');
  private seq = 0;

  constructor() {
    // a run of the slot ends its preview (the data changed: the mask no longer fits)
    steps.ranHooks.push((key) => {
      if (this.cur?.key === key) this.off();
    });
    // the slot's panel answered (an edit of its filters: sclab dev75 keeps it): the mask follows the values
    steps.panelHooks.push((key) => {
      if (this.cur?.key === key) void this.fetch(key);
    });
  }

  /** The toggle of `key`'s panel is on. */
  isOn(key: string): boolean {
    return this.cur?.key === key || this.pending === key;
  }

  /** What the main plot shows now, null: nothing (off, the panel not in view, or other data). */
  get active(): { mask: Uint8Array; kept: number } | null {
    const p = this.cur;
    if (!p || !panelOpen(p.key) || p.dataId !== plotData.dataId()) return null;
    return p;
  }

  off() {
    this.seq++;
    this.cur = null;
    this.pending = '';
  }

  /** Show on plot: on (fetch the mask) or off. */
  async toggle(key: string) {
    if (this.isOn(key)) return this.off();
    this.cur = null;
    return this.fetch(key);
  }

  /** The mask of `key`'s slot for its current values (kept on screen until the new one arrives). */
  private async fetch(key: string) {
    const it = steps.item(key);
    if (!it?.slot) return;
    const n = ++this.seq;
    this.pending = key;
    const dataId = plotData.dataId();
    try {
      const r = await runtime.backend.call('plot.keep_mask', { slot: it.slot });
      if (n !== this.seq) return;
      this.cur = { key, mask: r.mask, kept: r.kept, dataId };
    } catch (e) {
      if (n !== this.seq) return;
      const info = toErrorInfo(e);
      log.event(`${steps.label(key)} · preview · ${info.type}: ${info.message.split('\n')[0]}`);
    } finally {
      if (n === this.seq) this.pending = '';
    }
  }
}

export const keepDropPreview = new KeepDropPreview();
