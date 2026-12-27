// A map that keeps its most recently used entries within a byte cap (the oldest go first). An entry larger than the
// cap on its own is kept until the next one comes in.

export class ByteLru<K, V> {
  private map = new Map<K, { v: V; n: number }>();
  /** bytes held, by `size` */
  bytes = 0;
  constructor(
    readonly maxBytes: number,
    private readonly size: (v: V) => number,
  ) {}
  get count() {
    return this.map.size;
  }
  has(k: K) {
    return this.map.has(k);
  }
  /** The value, marked as the most recently used. */
  get(k: K): V | undefined {
    const e = this.map.get(k);
    if (!e) return undefined;
    this.map.delete(k);
    this.map.set(k, e);
    return e.v;
  }
  set(k: K, v: V) {
    this.delete(k);
    const n = Math.max(0, this.size(v));
    this.map.set(k, { v, n });
    this.bytes += n;
    for (const [old, e] of this.map) {
      if (this.bytes <= this.maxBytes || old === k) break;
      this.map.delete(old);
      this.bytes -= e.n;
    }
  }
  delete(k: K) {
    const e = this.map.get(k);
    if (!e) return;
    this.map.delete(k);
    this.bytes -= e.n;
  }
}
