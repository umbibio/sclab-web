// The counts layer's caveat (sclab dev76 `dataset.counts_warning`; docs/contracts/sclab-dev76-ui.md §2): the layer used
// as raw counts (chosen, or stored with the data) doesn't look like raw counts. The summary carries it (rpc
// counts_note) and the steps that read the counts layer carry it in their panel (PanelState.counts_warning). The
// dataset header's "Check counts" tag shows until the user picks another Raw counts layer (the caveat goes, or names
// another layer) or keeps this one ("Keep" in Layer roles): kept for this layer and reason, for the session.
import type { CountsWarning } from '../backend';
import { dataset } from './dataset.svelte';

/** The strings (spec 2026-12-16). */
export const COUNTS_TEXT = {
  /** "Layer counts doesn't look like raw counts · not whole numbers": the layer name in monospace in the UI */
  line: (w: CountsWarning) => w.text,
  layerRoles: 'Layer roles',
  tag: 'Check counts',
  keep: 'Keep',
};

const keyOf = (name: string, w: CountsWarning) => `${name}\u0000${w.layer}\u0000${w.reason}`;

class CountsCheck {
  /** the caveats the user kept ("Keep"), by dataset name, layer and reason */
  private kept = $state<string[]>([]);

  /** The open dataset's caveat (null: none, or an sclab before dev76). */
  get warning(): CountsWarning | null {
    return dataset.summary?.counts_warning ?? null;
  }

  /** The header's "Check counts" tag: a caveat not kept. */
  get tag(): boolean {
    const w = this.warning;
    return !!w && !this.kept.includes(keyOf(dataset.summary!.name, w));
  }

  /** "Keep": the user confirms the current counts layer; the tag goes (the panels' line stays: it is sclab's). */
  keep() {
    const w = this.warning;
    if (w && this.tag) this.kept = [...this.kept, keyOf(dataset.summary!.name, w)];
  }
}

export const countsCheck = new CountsCheck();
