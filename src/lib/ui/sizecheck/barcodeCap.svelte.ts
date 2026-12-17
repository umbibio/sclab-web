// The size check's Barcodes control (designer 2026-12-17): "Top by counts" | "All", the slider and the field. The
// live value follows the drag and the typing; the committed one (the verdict, Open's max_barcodes) changes on the
// slider's release, a key, or TYPE_DEBOUNCE_MS after typing stops. Remembered per file for this page session only
// (no storage): another file starts at the default (All, for a file of at most the default cap).
import { fmtInt } from '../../state/clock.svelte';
import { DEFAULT_MAX_BARCODES } from '../../sizing';
import { capFromPos, capPos, capStops, clampCap, parseCap, snapCap, stepCap, TYPE_DEBOUNCE_MS } from './barcodes';

export type CapMode = 'top' | 'all';
export type CapKey = 'next' | 'prev' | 'first' | 'last';

export class BarcodeCap {
  readonly total: number;
  readonly stops: number[];
  mode = $state<CapMode>('top');
  /** the field's and the thumb's value, live */
  value = $state(0);
  /** what the verdict and Open use */
  committed = $state(0);
  /** the field's text (exact while typing, "20,000" otherwise) */
  text = $state('');
  /** the thumb is held: the value bubble shows */
  dragging = $state(false);
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(total: number) {
    this.total = total;
    this.stops = capStops(total);
    this.#reset();
  }

  /** the thumb's position, 0 – 1 (log scale) */
  get pos(): number {
    return capPos(this.value, this.total);
  }
  /** max_barcodes to send: null for All, or when the cap keeps every barcode */
  get maxBarcodes(): number | null {
    return this.mode === 'all' || this.committed >= this.total ? null : this.committed;
  }

  setMode(m: CapMode) {
    this.#cancel();
    this.dragging = false;
    if (m === 'top' && this.mode === 'all' && this.value >= this.total) this.#top();
    this.mode = m;
  }
  /** the slider moved to `pos` (0 – 1): the nearest stop, live; the verdict waits for release() */
  drag(pos: number) {
    this.#cancel();
    this.dragging = true;
    this.#show(snapCap(capFromPos(pos, this.total), this.stops));
  }
  /** the thumb let go: commit; the last stop switches to All */
  release() {
    if (!this.dragging) return;
    this.dragging = false;
    this.#commitSlider();
  }
  /** an arrow, Home or End on the slider: the next stop, committed at once; true when it switched to All */
  key(to: CapKey): boolean {
    this.#cancel();
    this.dragging = false;
    this.#show(stepCap(this.value, this.stops, to));
    this.#commitSlider();
    return this.mode === 'all';
  }
  /** typing in the field: exact, clamped; the slider follows; the verdict TYPE_DEBOUNCE_MS after the last key */
  type(text: string) {
    this.text = text;
    const n = parseCap(text);
    if (n == null) return;
    this.value = clampCap(n, this.total);
    this.#cancel();
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.committed = this.value;
    }, TYPE_DEBOUNCE_MS);
  }
  /** the field's change (Enter, leaving it): commit now, show the value formatted */
  flush() {
    this.#cancel();
    this.committed = this.value;
    this.text = fmtInt(this.value);
  }

  #show(v: number) {
    this.value = v;
    this.text = fmtInt(v);
  }
  #commitSlider() {
    this.committed = this.value;
    if (this.value >= this.total) this.mode = 'all';
  }
  /** a new file: Top at the default cap; All when the file has no more barcodes than that (Top at the total is All) */
  #reset() {
    if (this.total <= DEFAULT_MAX_BARCODES) {
      this.mode = 'all';
      this.#show(this.total);
      this.committed = this.total;
    } else {
      this.mode = 'top';
      this.#top();
    }
  }
  /** the value Top starts from when the value is the total: the default cap, else (a file of at most the default) the
   *  largest 1-2-5 stop below the total */
  #top() {
    const below = this.stops.length > 1 ? this.stops[this.stops.length - 2] : this.total;
    const v = this.total > DEFAULT_MAX_BARCODES ? DEFAULT_MAX_BARCODES : below;
    this.#show(v);
    this.committed = v;
  }
  #cancel() {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }
}

const remembered = new Map<string, BarcodeCap>();

/** The control for a file (`key`: its name, size and barcodes), remembered for this page session: back at the size
 *  check (after an error, the same file again) it keeps the last choice; another file starts at the default. */
export function barcodeCap(key: string, total: number): BarcodeCap {
  const k = `${key}|${total}`;
  let c = remembered.get(k);
  if (!c) remembered.set(k, (c = new BarcodeCap(total)));
  return c;
}
