// The size check's barcode cap for a raw 10x .h5 (designer 2026-12-17): a log-scale slider from 1,000 to the file's
// total that snaps to 1-2-5 stops (1,000, 2,000, 5,000, 10,000, …) with the total as the last stop, and a field whose
// typed values are exact (clamped to 1 – total). Pure math, no imports: loads bare in node tests.

/** the slider's first stop */
export const MIN_STOP = 1000;
/** the verdict recomputes this long after typing stops */
export const TYPE_DEBOUNCE_MS = 300;

/** 1,000, 2,000, 5,000, 10,000, … below `total`, then `total` itself (the last stop). A file of 1,000 barcodes or
 *  fewer: the total alone. */
export function capStops(total: number): number[] {
  const out: number[] = [];
  for (let d = MIN_STOP; d < total; d *= 10)
    for (const m of [1, 2, 5]) if (m * d < total) out.push(m * d);
  out.push(total);
  return out;
}

/** The slider position (0 – 1, log scale between MIN_STOP and `total`) of `value`; below MIN_STOP: 0. Below MIN_STOP
 *  (a typed 500) the thumb stays at the left end; the field shows the exact value and the slider's aria-valuetext says
 *  it (SizeCheck.svelte), so the slider keeps one scale from 1,000. */
export function capPos(value: number, total: number): number {
  if (total <= MIN_STOP) return 1;
  const p = Math.log(value / MIN_STOP) / Math.log(total / MIN_STOP);
  return Math.min(1, Math.max(0, Number.isFinite(p) ? p : 0));
}

/** The value at slider position `pos` (0 – 1, log scale), not snapped. */
export function capFromPos(pos: number, total: number): number {
  if (total <= MIN_STOP) return total;
  const p = Math.min(1, Math.max(0, pos));
  return MIN_STOP * (total / MIN_STOP) ** p;
}

/** The stop nearest to `value` on the log scale. */
export function snapCap(value: number, stops: number[]): number {
  const lv = Math.log(Math.max(value, 1));
  let best = stops[0];
  for (const s of stops) if (Math.abs(Math.log(s) - lv) < Math.abs(Math.log(best) - lv)) best = s;
  return best;
}

/** A typed value, exact: rounded, clamped to 1 – `total`. */
export function clampCap(n: number, total: number): number {
  return Math.min(total, Math.max(1, Math.round(n)));
}

/** "20,000", "20000", "20 000" → 20000; null when not a number. */
export function parseCap(text: string): number | null {
  const t = text.replace(/[\s,_\u00a0\u202f]/g, '');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

/** The keyboard's steps: the next stop above `value`, the one below, the first or the last. */
export function stepCap(value: number, stops: number[], to: 'next' | 'prev' | 'first' | 'last'): number {
  if (to === 'first') return stops[0];
  if (to === 'last') return stops[stops.length - 1];
  if (to === 'next') return stops.find((s) => s > value) ?? stops[stops.length - 1];
  return [...stops].reverse().find((s) => s < value) ?? stops[0];
}
