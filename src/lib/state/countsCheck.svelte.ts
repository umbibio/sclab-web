// The counts layer's caveat (sclab dev76 `dataset.counts_warning`; docs/contracts/sclab-dev76-ui.md §2): the layer used
// as raw counts (chosen, or stored with the data) doesn't look like raw counts. The summary carries it (rpc
// counts_note) and the steps that read the counts layer carry it in their panel (PanelState.counts_warning). The
// dataset header's "Check counts" tag shows until the user picks another Raw counts layer (the caveat goes, or names
// another layer) or keeps this one ("Keep" in Layer roles): kept for this layer and reason, for the session.
import type { CountsWarning } from '../backend';
import { dataset } from './dataset.svelte';
import { ROLES_STEP } from './expression';
import { steps } from './steps.svelte';
import { ui } from './ui.svelte';

/** The strings (spec 2026-12-16). */
export const COUNTS_TEXT = {
  /** "Layer counts doesn't look like raw counts · not whole numbers": the layer name in monospace in the UI */
  line: (w: CountsWarning) => w.text,
  layerRoles: 'Layer roles',
  tag: 'Check counts',
  keep: 'Keep',
};

/** The line in parts, for the layer name in monospace: "Layer ", "counts", " doesn't look like raw counts · not whole
 *  numbers" (sclab's "(…)" already " · <reason>": rpc counts_note). */
export function countsParts(w: CountsWarning): { head: string; layer: string; tail: string } {
  const head = 'Layer ';
  return w.text.startsWith(`${head}${w.layer} `)
    ? { head, layer: w.layer, tail: w.text.slice(head.length + w.layer.length) }
    : { head: '', layer: '', tail: w.text };
}

/** Layer roles' Detected cell of the counts layer: its detected kind with the caveat's reason ("Scaled or other · not
 *  whole numbers"), in the amber conflict style. */
export const countsDetected = (label: string, w: CountsWarning) => `${label} · ${w.reason}`;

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

  /** The step Layer roles (the header tag, the panel's link): false when the row has no such step. */
  openRoles(): boolean {
    const key = steps.items.find((i) => i.step.name === ROLES_STEP)?.key;
    if (!key) return false;
    ui.goto('analyze');
    steps.pick(key);
    return true;
  }

  /** "Keep": the user confirms the current counts layer; the tag goes (the panels' line stays: it is sclab's). */
  keep() {
    const w = this.warning;
    if (w && this.tag) this.kept = [...this.kept, keyOf(dataset.summary!.name, w)];
  }
}

export const countsCheck = new CountsCheck();
