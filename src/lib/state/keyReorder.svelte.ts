// One keyboard reorder per list (util/reorder.ts has the pattern): the item picked up, its live message, and the drop
// applied through the list's own move. The gene shortcuts, the queue's cards and the Workflows slots each hold one.
import { grabSlot, reorderBlur, reorderKey, type Grab, type ReorderAxis, type ReorderStep } from '../util/reorder';

export class KeyReorder {
  /** the item picked up (indexes), null when none */
  grab = $state<Grab | null>(null);
  /** its identity (a shortcut's id, a step's key, a slot's index) */
  id = $state<string | null>(null);
  /** the polite live region's message */
  live = $state('');

  constructor(
    private axis: ReorderAxis,
    /** where messages go (default: `live`) */
    private say: ((text: string) => void) | null = null,
  ) {}

  private announce(text: string) {
    if (!text) return;
    if (this.say) this.say(text);
    else this.live = text;
  }

  /** A key on item `id` (at `index` of `count`, named `label`). `drop(from, to)` applies a drop that moves; it may
   *  return a refusal to announce instead ("UMAP needs Neighbors first"). null: not this pattern's key. */
  onKey(
    id: string,
    e: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; repeat?: boolean },
    o: { index: number; count: number; label: string },
    drop: (from: number, to: number) => string | void,
  ): ReorderStep | null {
    const r = reorderKey(this.id === id ? this.grab : null, e, { ...o, axis: this.axis });
    if (!r) return null;
    this.grab = r.grab;
    this.id = r.grab ? id : null;
    let say = r.say;
    if (r.kind === 'drop' && r.to !== r.from) say = drop(r.from, r.to) || say;
    this.announce(say);
    return r;
  }

  /** Focus left item `id`: a grab of it is cancelled. */
  blur(id: string, o: { count: number; label: string }) {
    if (this.id !== id) return;
    const r = reorderBlur(this.grab, o);
    this.grab = null;
    this.id = null;
    if (r) this.announce(r.say);
  }

  /** Drop everything (the list changed under the grab). */
  reset() {
    this.grab = null;
    this.id = null;
  }

  /** The slot the drop mark sits before (0..count), -1: none. */
  get slot(): number {
    return grabSlot(this.grab);
  }
}
